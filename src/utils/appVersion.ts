declare const __APP_VERSION__: string | undefined;

export const FALLBACK_APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
    ? __APP_VERSION__
    : '4.0.7';

/** Formats a SemVer string such as "4.0.7" into WatchPulse badge format ("v4.07"). */
export function formatWatchPulseVersionBadge(rawVersion?: string | null): string {
  const clean = String(rawVersion || FALLBACK_APP_VERSION)
    .trim()
    .replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(clean);
  if (match && match[2] === '0' && match[3].length === 1) {
    return `v${match[1]}.0${match[3]}`;
  }
  return `v${clean}`;
}
