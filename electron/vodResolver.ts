import { BrowserWindow, net, session } from 'electron';
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import { STREAM_BROWSER_UA } from './ffmpegUtils';
import { ExternalVodResolveResult } from './types';

interface ProxyEntry {
  url: string;
  headers: Record<string, string>;
  allowedUrls: Set<string>;
  cookieHost: string;
  createdAt: number;
}

type SniffHeaderHandler = (
  details: Electron.OnBeforeSendHeadersListenerDetails,
  callback: (beforeSendResponse: Electron.BeforeSendResponse) => void
) => void;

const sharedSniffHandlers = new Map<number, SniffHeaderHandler>();
let sharedSniffSession: Electron.Session | null = null;

function getSharedSniffSession(): Electron.Session {
  if (!sharedSniffSession) {
    sharedSniffSession = session.fromPartition('vod-sniff-shared', { cache: false });
    sharedSniffSession.webRequest.onBeforeSendHeaders((details, callback) => {
      const handler =
        typeof details.webContentsId === 'number'
          ? sharedSniffHandlers.get(details.webContentsId)
          : undefined;
      if (handler) {
        handler(details, callback);
      } else {
        callback({ requestHeaders: details.requestHeaders });
      }
    });
  }
  return sharedSniffSession;
}

function isCookieAllowedForHost(entryCookieHost: string, targetUrl: string): boolean {
  if (!entryCookieHost) return false;
  try {
    const targetHost = new URL(targetUrl).hostname.toLowerCase();
    return targetHost === entryCookieHost || targetHost.endsWith(`.${entryCookieHost}`);
  } catch {
    return false;
  }
}

const STREAM_URL_RE = /\.(m3u8|mp4|webm|m4v|mov|ts|m4s)(?:[?#]|$)/i;
const DIRECT_VIDEO_EXT_RE = /\.(mp4|webm|m4v|mov)(?:[?#]|$)/i;
const HLS_URL_RE = /\.m3u8(?:[?#]|$)/i;
const AD_OR_NOISE_RE =
  /(doubleclick|googlesyndication|googletagmanager|analytics|favicon|\.js(?:[?#]|$)|\.css(?:[?#]|$)|\.png(?:[?#]|$)|\.jpg(?:[?#]|$)|\.gif(?:[?#]|$)|\.woff)/i;

function normalizeHeaders(raw: Record<string, string> | undefined, pageUrl: string): Record<string, string> {
  const out: Record<string, string> = {
    'User-Agent': STREAM_BROWSER_UA,
  };
  let origin = '';
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    // ignore
  }
  if (origin) {
    out.Referer = pageUrl;
    out.Origin = origin;
  }
  if (raw) {
    for (const [k, v] of Object.entries(raw)) {
      if (!v) continue;
      const lower = k.toLowerCase();
      if (lower === 'referer') out.Referer = v;
      else if (lower === 'origin') out.Origin = v;
      else if (lower === 'user-agent') out['User-Agent'] = v;
      else if (lower === 'cookie') out.Cookie = v;
    }
  }
  return out;
}

class ExternalVodProxy {
  private server: http.Server | null = null;
  private port = 0;
  private startPromise: Promise<number> | null = null;
  private entries = new Map<string, ProxyEntry>();

  private pruneExpired(): void {
    const cutoff = Date.now() - 1000 * 60 * 60 * 4;
    for (const [token, entry] of this.entries.entries()) {
      if (entry.createdAt < cutoff) {
        this.entries.delete(token);
      }
    }
  }

  async ensureStarted(): Promise<number> {
    if (this.server && this.port > 0) return this.port;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      const srv = http.createServer(async (req, res) => {
        const corsHeaders: Record<string, string> = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
          'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
        };

        if (req.method === 'OPTIONS') {
          res.writeHead(204, corsHeaders);
          res.end();
          return;
        }

        const ac = new AbortController();
        const fetchTimeout = setTimeout(() => ac.abort(), 45_000);
        res.on('close', () => {
          if (!res.writableEnded) {
            ac.abort();
          }
        });

        try {
          const parsedReq = new URL(req.url || '/', 'http://127.0.0.1');
          if (parsedReq.pathname !== '/stream') {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const token = parsedReq.searchParams.get('token') || '';
          const overrideUrl = parsedReq.searchParams.get('u');
          const entry = this.entries.get(token);
          if (!entry) {
            res.writeHead(403);
            res.end('Stream token expired');
            return;
          }

          const targetUrl = overrideUrl || entry.url;
          if (!/^https?:\/\//i.test(targetUrl) || !entry.allowedUrls.has(targetUrl)) {
            res.writeHead(403);
            res.end('Blocked unapproved proxy URL');
            return;
          }

          const reqHeaders: Record<string, string> = { ...entry.headers };
          if (!isCookieAllowedForHost(entry.cookieHost, targetUrl)) {
            delete reqHeaders.Cookie;
          }
          if (req.headers.range) {
            reqHeaders.Range = String(req.headers.range);
          }

          const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
          const upstream = await net.fetch(targetUrl, {
            method,
            headers: reqHeaders,
            redirect: 'follow',
            signal: ac.signal,
          });
          clearTimeout(fetchTimeout);

          const contentType = upstream.headers.get('content-type') || '';
          const isPlaylist =
            upstream.ok &&
            method !== 'HEAD' &&
            (HLS_URL_RE.test(targetUrl) || contentType.toLowerCase().includes('mpegurl'));

          if (isPlaylist) {
            const text = await upstream.text();
            const baseUrl = upstream.url || targetUrl;
            const registerChildUrl = (abs: string) => {
              if (entry.allowedUrls.size < 10_000) {
                entry.allowedUrls.add(abs);
              }
              return `http://127.0.0.1:${this.port}/stream?token=${encodeURIComponent(token)}&u=${encodeURIComponent(abs)}`;
            };

            const rewritten = text
              .split(/\r?\n/)
              .map((line) => {
                const trimmed = line.trim();
                if (!trimmed) return line;
                if (trimmed.startsWith('#')) {
                  return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                    try {
                      const abs = new URL(uri, baseUrl).toString();
                      if (!/^https?:\/\//i.test(abs)) {
                        return `URI="${uri}"`;
                      }
                      return `URI="${registerChildUrl(abs)}"`;
                    } catch {
                      return `URI="${uri}"`;
                    }
                  });
                }
                try {
                  const abs = new URL(trimmed, baseUrl).toString();
                  if (!/^https?:\/\//i.test(abs)) {
                    return line;
                  }
                  return registerChildUrl(abs);
                } catch {
                  return line;
                }
              })
              .join('\n');

            res.writeHead(upstream.status, {
              ...corsHeaders,
              'Content-Type': 'application/vnd.apple.mpegurl',
              'Cache-Control': 'no-cache',
            });
            res.end(rewritten);
            return;
          }

          const respHeaders: Record<string, string> = {
            ...corsHeaders,
            'Content-Type': contentType || 'application/octet-stream',
          };
          const contentEncoding = upstream.headers.get('content-encoding');
          const contentLen = upstream.headers.get('content-length');
          const contentRange = upstream.headers.get('content-range');
          const acceptRanges = upstream.headers.get('accept-ranges');
          // net.fetch transparently decompresses encoded responses, so only forward Content-Length when identity-encoded
          if (contentLen && !contentEncoding) respHeaders['Content-Length'] = contentLen;
          if (contentRange) respHeaders['Content-Range'] = contentRange;
          if (acceptRanges) respHeaders['Accept-Ranges'] = acceptRanges;

          res.writeHead(upstream.status, respHeaders);
          if (method === 'HEAD') {
            res.end();
            return;
          }
          if (upstream.body) {
            const nodeStream = Readable.fromWeb(
              upstream.body as Parameters<typeof Readable.fromWeb>[0]
            );
            res.on('close', () => {
              if (!res.writableEnded) {
                ac.abort();
                nodeStream.destroy();
              }
            });
            pipeline(nodeStream, res, () => {});
          } else {
            res.end();
          }
        } catch {
          clearTimeout(fetchTimeout);
          if (!res.headersSent) {
            res.writeHead(502);
          }
          if (!res.writableEnded) {
            res.end();
          }
        }
      });

      this.server = srv;
      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
          const addr = srv.address() as AddressInfo | null;
          this.port = addr?.port || 0;
          resolve();
        });
      });

      return this.port;
    })().catch((err) => {
      try {
        this.server?.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.port = 0;
      this.startPromise = null;
      throw err;
    });

    return this.startPromise;
  }

  async registerStream(url: string, headers: Record<string, string>): Promise<string> {
    this.pruneExpired();
    const port = await this.ensureStarted();
    const token = crypto.randomBytes(12).toString('hex');
    let cookieHost = '';
    try {
      cookieHost = new URL(url).hostname.toLowerCase();
    } catch {
      cookieHost = '';
    }
    this.entries.set(token, {
      url,
      headers,
      allowedUrls: new Set([url]),
      cookieHost,
      createdAt: Date.now(),
    });
    return `http://127.0.0.1:${port}/stream?token=${encodeURIComponent(token)}`;
  }

  close(): void {
    try {
      this.server?.close();
    } catch {
      // ignore
    }
    this.server = null;
    this.port = 0;
    this.startPromise = null;
  }
}

export const externalVodProxy = new ExternalVodProxy();

export function normalizeMegaEmbedUrlMain(rawInput: string): string | null {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  const iframeSrc = /<iframe\b/i.test(trimmed)
    ? (trimmed.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] ||
        trimmed.match(/\bsrc\s*=\s*([^\s>]+)/i)?.[1] ||
        trimmed)
    : trimmed;
  try {
    const parsed = new URL(iframeSrc);
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'mega.nz' &&
      !host.endsWith('.mega.nz') &&
      host !== 'mega.co.nz' &&
      !host.endsWith('.mega.co.nz')
    ) {
      return null;
    }
    const hash = parsed.hash || '';
    if (hash.startsWith('#!')) {
      const legacyParts = hash.slice(2).split('!');
      if (legacyParts[0]) {
        const key = legacyParts[1] ? `#${legacyParts[1].trim()}` : '';
        return `https://mega.nz/embed/${legacyParts[0].trim()}${key}`;
      }
    }
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length >= 2 && (segs[0].toLowerCase() === 'file' || segs[0].toLowerCase() === 'embed')) {
      const cleanHash = hash || (segs[2] ? `#${segs[2].trim()}` : '');
      return `https://mega.nz/embed/${segs[1].trim()}${cleanHash}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function resolveExternalVodStream(
  rawUrl: string
): Promise<ExternalVodResolveResult> {
  const inputUrl = String(rawUrl || '').trim();
  if (!inputUrl || !/^https?:\/\//i.test(inputUrl)) {
    return { ok: false, error: 'Enter a valid http:// or https:// link.' };
  }

  // 0. Mega.nz / Embed fast path: bypass 13s HTTP stream sniffer and load cleanly inside <webview>
  const megaEmbedUrl = normalizeMegaEmbedUrlMain(inputUrl);
  if (megaEmbedUrl) {
    return {
      ok: true,
      streamUrl: megaEmbedUrl,
      rawStreamUrl: megaEmbedUrl,
      streamType: 'webview',
    };
  }

  // 1. Direct media extension fast path
  if (HLS_URL_RE.test(inputUrl) || DIRECT_VIDEO_EXT_RE.test(inputUrl)) {
    const hdrs = normalizeHeaders(undefined, inputUrl);
    const proxyUrl = await externalVodProxy.registerStream(inputUrl, hdrs);
    return {
      ok: true,
      streamUrl: proxyUrl,
      rawStreamUrl: inputUrl,
      streamType: HLS_URL_RE.test(inputUrl) ? 'hls' : 'mp4',
      headers: hdrs,
    };
  }

  // 2. HTTP header sniff fast path
  try {
    const headAc = new AbortController();
    const headTimer = setTimeout(() => headAc.abort(), 8000);
    const headRes = await net
      .fetch(inputUrl, {
        method: 'HEAD',
        headers: { 'User-Agent': STREAM_BROWSER_UA },
        redirect: 'follow',
        signal: headAc.signal,
      })
      .finally(() => clearTimeout(headTimer));
    const ctype = (headRes.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('mpegurl') || ctype.startsWith('video/')) {
      const finalUrl = headRes.url || inputUrl;
      const hdrs = normalizeHeaders(undefined, finalUrl);
      const proxyUrl = await externalVodProxy.registerStream(finalUrl, hdrs);
      return {
        ok: true,
        streamUrl: proxyUrl,
        rawStreamUrl: finalUrl,
        streamType: ctype.includes('mpegurl') ? 'hls' : 'mp4',
        headers: hdrs,
      };
    }
  } catch {
    // Some hosts block HEAD or inspect full page — proceed to BrowserWindow sniffer
  }

  // 3. Hidden shared-partition BrowserWindow network + DOM <video> sniffer
  const ses = getSharedSniffSession();

  return new Promise<ExternalVodResolveResult>((resolve) => {
    let settled = false;
    let bestHls: { url: string; headers: Record<string, string> } | null = null;
    let bestMp4: { url: string; headers: Record<string, string> } | null = null;
    let capturedPosterUrl: string | undefined;
    let win: BrowserWindow | null = null;
    let wcId: number | null = null;

    const cleanup = () => {
      if (wcId !== null) {
        sharedSniffHandlers.delete(wcId);
        wcId = null;
      }
      if (win && !win.isDestroyed()) {
        try {
          win.destroy();
        } catch {
          // ignore
        }
      }
      win = null;
    };

    const finishWith = async (picked: { url: string; headers: Record<string, string>; type: 'hls' | 'mp4' } | null, errorMsg?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearTimeout(settleTimer);
      cleanup();

      if (!picked) {
        resolve({
          ok: false,
          streamType: 'webview',
          error:
            errorMsg ||
            'Could not extract a direct video stream from this page. You can still play it using the Embedded Page Player or open externally.',
        });
        return;
      }

      const headers = normalizeHeaders(picked.headers, inputUrl);
      try {
        const cookies = await ses.cookies.get({ url: picked.url });
        if (cookies.length > 0 && !headers.Cookie) {
          headers.Cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
        }
      } catch {
        // ignore
      }

      const proxyUrl = await externalVodProxy.registerStream(picked.url, headers);
      resolve({
        ok: true,
        streamUrl: proxyUrl,
        rawStreamUrl: picked.url,
        streamType: picked.type,
        headers,
        posterUrl: capturedPosterUrl,
      });
    };

    let settleTimer: NodeJS.Timeout | undefined;
    const hardTimer = setTimeout(() => {
      if (bestHls) {
        void finishWith({ ...bestHls, type: 'hls' });
      } else if (bestMp4) {
        void finishWith({ ...bestMp4, type: 'mp4' });
      } else {
        void finishWith(null);
      }
    }, 13_000);

    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 720,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.webContents.setAudioMuted(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

    wcId = win.webContents.id;
    sharedSniffHandlers.set(wcId, (details, callback) => {
      const url = details.url || '';
      if (
        !settled &&
        /^https?:\/\//i.test(url) &&
        !AD_OR_NOISE_RE.test(url) &&
        STREAM_URL_RE.test(url)
      ) {
        const capHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(details.requestHeaders || {})) {
          if (typeof v === 'string') capHeaders[k] = v;
        }
        if (HLS_URL_RE.test(url)) {
          if (!bestHls || url.toLowerCase().includes('master') || url.toLowerCase().includes('playlist')) {
            bestHls = { url, headers: capHeaders };
            clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
              if (bestHls) void finishWith({ ...bestHls, type: 'hls' });
            }, 900);
          }
        } else if (DIRECT_VIDEO_EXT_RE.test(url) && !bestMp4) {
          bestMp4 = { url, headers: capHeaders };
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            if (bestHls) void finishWith({ ...bestHls, type: 'hls' });
            else if (bestMp4) void finishWith({ ...bestMp4, type: 'mp4' });
          }, 1200);
        }
      }
      callback({ requestHeaders: details.requestHeaders });
    });

    win.webContents.on('did-finish-load', async () => {
      if (settled || !win || win.isDestroyed()) return;
      try {
        // Trigger play + extract rendered <video>/<source> and poster/og:image metadata
        const probe = (await win.webContents.executeJavaScript(
          `(() => {
            let src = '';
            let poster = '';
            const vids = Array.from(document.querySelectorAll('video, video source'));
            for (const el of vids) {
              const s = el.currentSrc || el.src || el.getAttribute('src');
              if (s && /^https?:\\/\\//i.test(s) && !src) src = s;
              const p = el.getAttribute && el.getAttribute('poster');
              if (p && !poster) poster = p;
            }
            if (!poster) {
              const meta = document.querySelector('meta[property="og:image"], meta[name="twitter:image"], meta[property="og:image:url"]');
              if (meta) poster = meta.getAttribute('content') || '';
            }
            if (poster && !/^https?:\\/\\//i.test(poster)) {
              try { poster = new URL(poster, window.location.href).toString(); } catch { poster = ''; }
            }
            const firstVid = document.querySelector('video');
            if (firstVid && typeof firstVid.play === 'function') {
              firstVid.muted = true;
              firstVid.play().catch(() => {});
            }
            return { src, poster };
          })()`,
          true
        )) as { src?: string; poster?: string };
        if (probe?.poster && /^https?:\/\//i.test(probe.poster)) {
          capturedPosterUrl = capturedPosterUrl || probe.poster;
        }
        const domSrc = probe?.src || '';
        if (domSrc && !settled) {
          if (HLS_URL_RE.test(domSrc)) {
            bestHls = bestHls || { url: domSrc, headers: {} };
          } else {
            bestMp4 = bestMp4 || { url: domSrc, headers: {} };
          }
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => {
            if (bestHls) void finishWith({ ...bestHls, type: 'hls' });
            else if (bestMp4) void finishWith({ ...bestMp4, type: 'mp4' });
          }, 1200);
        }
      } catch {
        // ignore DOM probe error
      }
    });

    win.webContents.on('did-fail-load', (_e, code, desc) => {
      if (code === -3) return; // ERR_ABORTED on redirects
      if (!bestHls && !bestMp4) {
        void finishWith(null, `Failed to load URL (${desc || code}).`);
      }
    });

    void win.loadURL(inputUrl, { userAgent: STREAM_BROWSER_UA }).catch((err) => {
      if (!bestHls && !bestMp4) {
        void finishWith(null, err instanceof Error ? err.message : 'Failed to open URL.');
      }
    });
  });
}
