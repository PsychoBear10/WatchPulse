/**
 * Pure SSRF-safe sliding URL allowlist and HLS manifest rewriting helpers for live relay.
 */

export const CHATURBATE_RELAY_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Referer: 'https://chaturbate.com/',
  Origin: 'https://chaturbate.com',
  Accept: '*/*',
} as const;

export const LL_HLS_RELOAD_PARAMS = ['_HLS_msn', '_HLS_part', '_HLS_skip'] as const;

function isPrivateOrReservedIpv4Octets(a: number, b: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a >= 224) return true; // multicast & reserved/broadcast
  return false;
}

function isBlockedRelayHostname(rawHostname: string): boolean {
  const host = rawHostname.replace(/^\[|\]$/g, '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Canonical dotted IPv4 check (Node URL already normalizes hex/octal/integer IPv4 to dotted quad)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map((part) => Number.parseInt(part, 10));
    if (octets.some((n) => n < 0 || n > 255)) return true;
    return isPrivateOrReservedIpv4Octets(octets[0], octets[1]);
  }

  // Integer / hex-only bare hostnames if not normalized by URL parser
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) {
    return true;
  }

  // IPv6 loopback, unspecified, ULA (fc00::/7), link-local (fe80::/10), and IPv4-mapped (::ffff:...)
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (/^(?:0{1,4}:){7}0{0,3}[01]$/.test(host)) return true;
    const mappedHex = /(?:^|:)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      const lo = Number.parseInt(mappedHex[2], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      const c = (lo >> 8) & 0xff;
      const d = lo & 0xff;
      if (!Number.isNaN(c) && !Number.isNaN(d) && isPrivateOrReservedIpv4Octets(a, b)) {
        return true;
      }
    }
    const mappedDot = /(?:^|:)ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (mappedDot) {
      const octets = mappedDot.slice(1).map((part) => Number.parseInt(part, 10));
      if (isPrivateOrReservedIpv4Octets(octets[0], octets[1])) return true;
    }
    const firstHextet = host.split(':')[0] || '';
    if (/^(?:fc|fd)[0-9a-f]{0,2}$/.test(firstHextet)) return true;
    if (/^fe[89ab][0-9a-f]?$/.test(firstHextet)) return true;
  }

  return false;
}

export function isSafeHttpOrHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    if (isBlockedRelayHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isHlsManifestUrl(rawUrl: string): boolean {
  return /\.m3u8(?:[?#]|$)/i.test(rawUrl);
}

/**
 * Maintains an SSRF-safe per-session URL allowlist that pins initial playlists,
 * child playlists, and #EXT-X-MAP init segments permanently while keeping dynamic
 * rolling media segments bounded in FIFO order for arbitrarily long DVR sessions.
 */
export class SlidingUrlAllowlist {
  private readonly pinnedUrls = new Set<string>();
  private readonly dynamicUrls = new Set<string>();
  private readonly dynamicQueue: string[] = [];
  private readonly maxDynamic: number;

  constructor(maxDynamic = 4000) {
    this.maxDynamic = Math.max(32, maxDynamic);
  }

  allow(rawUrl: string, pin = false): boolean {
    if (!isSafeHttpOrHttpsUrl(rawUrl)) return false;
    if (pin || isHlsManifestUrl(rawUrl)) {
      this.pinnedUrls.add(rawUrl);
      if (this.dynamicUrls.has(rawUrl)) {
        this.dynamicUrls.delete(rawUrl);
      }
      return true;
    }
    if (this.pinnedUrls.has(rawUrl) || this.dynamicUrls.has(rawUrl)) {
      return true;
    }
    this.dynamicUrls.add(rawUrl);
    this.dynamicQueue.push(rawUrl);
    while (this.dynamicQueue.length > this.maxDynamic) {
      const oldest = this.dynamicQueue.shift();
      if (oldest !== undefined) {
        this.dynamicUrls.delete(oldest);
      }
    }
    return true;
  }

  has(rawUrl: string): boolean {
    return this.pinnedUrls.has(rawUrl) || this.dynamicUrls.has(rawUrl);
  }

  size(): number {
    return this.pinnedUrls.size + this.dynamicUrls.size;
  }
}

export function mergeLlHlsQueryParams(
  baseTargetUrl: string,
  incomingSearchParams: URLSearchParams
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseTargetUrl);
  } catch {
    return baseTargetUrl;
  }
  let changed = false;
  for (const key of LL_HLS_RELOAD_PARAMS) {
    const val = incomingSearchParams.get(key);
    if (val !== null && val.length > 0 && !parsed.searchParams.has(key)) {
      parsed.searchParams.set(key, val);
      changed = true;
    }
  }
  return changed ? parsed.toString() : baseTargetUrl;
}

/**
 * Rewrites every manifest reference (#EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-KEY, #EXT-X-PART,
 * variant streams, and media segments) into local relay URLs while pinning init maps and
 * child playlists.
 */
export function rewriteHlsPlaylistForRelay(
  manifestText: string,
  baseUrl: string,
  registerUrl: (absUrl: string, pin: boolean) => string
): string {
  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        const shouldPinTagUri =
          trimmed.startsWith('#EXT-X-MAP:') ||
          trimmed.startsWith('#EXT-X-MEDIA:') ||
          trimmed.startsWith('#EXT-X-KEY:');
        return line.replace(/URI="([^"]+)"/gi, (_match, rawUri) => {
          try {
            const abs = new URL(rawUri, baseUrl).toString();
            if (!isSafeHttpOrHttpsUrl(abs)) {
              return `URI="${rawUri}"`;
            }
            const pin = shouldPinTagUri || isHlsManifestUrl(abs);
            return `URI="${registerUrl(abs, pin)}"`;
          } catch {
            return `URI="${rawUri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).toString();
        if (!isSafeHttpOrHttpsUrl(abs)) {
          return line;
        }
        const pin = isHlsManifestUrl(abs);
        return registerUrl(abs, pin);
      } catch {
        return line;
      }
    })
    .join('\n');
}
