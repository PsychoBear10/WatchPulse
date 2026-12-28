import { net } from 'electron';
import * as crypto from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable, pipeline } from 'node:stream';
import { diagLog } from './diagnosticLogger';
import {
  CHATURBATE_RELAY_HEADERS,
  SlidingUrlAllowlist,
  isHlsManifestUrl,
  isSafeHttpOrHttpsUrl,
  mergeLlHlsQueryParams,
  rewriteHlsPlaylistForRelay,
} from './hlsRelayHelpers';

export type RelayFetcher = (input: string, init?: RequestInit) => Promise<Response>;

interface RelaySession {
  token: string;
  allowlist: SlidingUrlAllowlist;
  lastTouchedAt: number;
  fetcher?: RelayFetcher;
  idleEvictMs?: number;
}

export interface RegisterRelayOptions {
  fetcher?: RelayFetcher;
  idleEvictMs?: number;
}

export interface RegisteredRelayHandle {
  token: string;
  mapUrl: (upstreamUrl: string, pin?: boolean) => string;
  unregister: () => void;
}

/**
 * Localhost loopback HLS relay powered by Chromium's net.fetch stack so FFmpeg DVR
 * and snapshot capture can read Chaturbate CDN edges (such as *.live.mmcdn.com)
 * that block FFmpeg's direct GnuTLS client with HTTP 403 Forbidden.
 */
export class LiveHlsRelay {
  private server: http.Server | null = null;
  private port = 0;
  private startPromise: Promise<number> | null = null;
  private readonly sessions = new Map<string, RelaySession>();
  private reaperTimer: NodeJS.Timeout | null = null;

  private ensureReaper(): void {
    if (this.reaperTimer) return;
    this.reaperTimer = setInterval(() => {
      const now = Date.now();
      for (const [tok, sess] of this.sessions.entries()) {
        if (sess.idleEvictMs && now - sess.lastTouchedAt > sess.idleEvictMs) {
          this.sessions.delete(tok);
        }
      }
    }, 30_000);
    this.reaperTimer.unref?.();
  }

  async ensureStarted(): Promise<number> {
    if (this.server && this.port > 0) return this.port;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      const srv = http.createServer(async (req, res) => {
        const ac = new AbortController();
        const timeoutTimer = setTimeout(() => ac.abort(), 30_000);
        res.on('close', () => {
          clearTimeout(timeoutTimer);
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
          const rawTargetUrl = parsedReq.searchParams.get('u') || '';
          const session = this.sessions.get(token);
          if (!session) {
            res.writeHead(403);
            res.end('Relay session not found');
            return;
          }

          session.lastTouchedAt = Date.now();
          if (!isSafeHttpOrHttpsUrl(rawTargetUrl) || !session.allowlist.has(rawTargetUrl)) {
            res.writeHead(403);
            res.end('Blocked unapproved relay URL');
            return;
          }

          const upstreamUrl = mergeLlHlsQueryParams(rawTargetUrl, parsedReq.searchParams);
          const reqHeaders: Record<string, string> = { ...CHATURBATE_RELAY_HEADERS };
          if (req.headers.range) {
            reqHeaders.Range = String(req.headers.range);
          }

          const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
          const fetchImpl = session.fetcher ?? (net.fetch as unknown as RelayFetcher);
          const upstream = await fetchImpl(upstreamUrl, {
            method,
            headers: reqHeaders,
            redirect: 'follow',
            signal: ac.signal,
          });
          clearTimeout(timeoutTimer);

          if (!upstream.ok) {
            diagLog.warn('hls-relay', 'Upstream non-OK response', {
              status: upstream.status,
              url: rawTargetUrl,
            });
          }

          if (upstream.url && isSafeHttpOrHttpsUrl(upstream.url) && upstream.url !== rawTargetUrl) {
            session.allowlist.allow(upstream.url, isHlsManifestUrl(upstream.url));
          }

          const contentType = upstream.headers.get('content-type') || '';
          const isPlaylist =
            upstream.ok &&
            method !== 'HEAD' &&
            (isHlsManifestUrl(rawTargetUrl) || contentType.toLowerCase().includes('mpegurl'));

          if (isPlaylist) {
            const manifestText = await upstream.text();
            const baseUrl = upstream.url || rawTargetUrl;
            const rewritten = rewriteHlsPlaylistForRelay(manifestText, baseUrl, (abs, pin) => {
              session.allowlist.allow(abs, pin);
              return this.buildRelayUrl(token, abs);
            });
            res.writeHead(upstream.status, {
              'Content-Type': contentType || 'application/vnd.apple.mpegurl',
              'Cache-Control': 'no-store',
            });
            res.end(rewritten);
            return;
          }

          const forwardHeaders: Record<string, string> = {
            'Content-Type': contentType || 'application/octet-stream',
          };
          const cl = upstream.headers.get('content-length');
          const cr = upstream.headers.get('content-range');
          const ar = upstream.headers.get('accept-ranges');
          if (cl) forwardHeaders['Content-Length'] = cl;
          if (cr) forwardHeaders['Content-Range'] = cr;
          if (ar) forwardHeaders['Accept-Ranges'] = ar;

          res.writeHead(upstream.status, forwardHeaders);
          if (method === 'HEAD' || !upstream.body) {
            res.end();
            return;
          }

          const nodeReadable = Readable.fromWeb(
            upstream.body as unknown as import('node:stream/web').ReadableStream
          );
          let chunkIdleTimer: NodeJS.Timeout | null = null;
          const resetChunkIdle = () => {
            if (chunkIdleTimer) clearTimeout(chunkIdleTimer);
            chunkIdleTimer = setTimeout(() => {
              ac.abort();
              try {
                nodeReadable.destroy(new Error('Upstream relay stream stalled'));
              } catch {
                // ignore
              }
            }, 18_000);
          };
          resetChunkIdle();
          nodeReadable.on('data', resetChunkIdle);
          pipeline(nodeReadable, res, () => {
            if (chunkIdleTimer) clearTimeout(chunkIdleTimer);
          });
        } catch {
          clearTimeout(timeoutTimer);
          if (!res.headersSent) {
            res.writeHead(502);
          }
          if (!res.writableEnded) {
            res.end('Upstream relay failure');
          }
        }
      });

      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(0, '127.0.0.1', () => {
          srv.removeListener('error', reject);
          resolve();
        });
      });

      // Avoid keeping the event loop alive solely for this idle relay
      srv.unref();
      const addr = srv.address() as AddressInfo | null;
      this.server = srv;
      this.port = addr?.port ?? 0;
      return this.port;
    })().finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  private buildRelayUrl(token: string, upstreamUrl: string): string {
    return `http://127.0.0.1:${this.port}/stream?token=${encodeURIComponent(token)}&u=${encodeURIComponent(upstreamUrl)}`;
  }

  async registerStream(
    initialUrls: string[],
    options?: RegisterRelayOptions
  ): Promise<RegisteredRelayHandle> {
    await this.ensureStarted();
    this.ensureReaper();
    const token = crypto.randomBytes(16).toString('hex');
    const allowlist = new SlidingUrlAllowlist(4000);
    for (const raw of initialUrls) {
      if (raw) {
        allowlist.allow(raw, true);
      }
    }
    this.sessions.set(token, {
      token,
      allowlist,
      lastTouchedAt: Date.now(),
      fetcher: options?.fetcher,
      idleEvictMs: options?.idleEvictMs,
    });

    return {
      token,
      mapUrl: (upstreamUrl: string, pin = true) => {
        if (!allowlist.allow(upstreamUrl, pin)) {
          return upstreamUrl;
        }
        return this.buildRelayUrl(token, upstreamUrl);
      },
      unregister: () => {
        this.unregister(token);
      },
    };
  }

  unregister(token?: string): void {
    if (!token) return;
    this.sessions.delete(token);
  }

  dispose(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    this.sessions.clear();
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.port = 0;
    }
  }
}

export const liveHlsRelay = new LiveHlsRelay();
