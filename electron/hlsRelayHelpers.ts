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

export function isSafeHttpOrHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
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
