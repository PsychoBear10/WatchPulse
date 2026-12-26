declare const __APP_VERSION__: string | undefined;

export const FALLBACK_APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
    ? __APP_VERSION__
    : '5.1.1';

/** Formats a SemVer string such as "4.0.7" or "5.0.9-b" into WatchPulse badge format ("v4.07" / "v5.09b"). */
export function formatWatchPulseVersionBadge(rawVersion?: string | null): string {
  const clean = String(rawVersion || FALLBACK_APP_VERSION)
    .trim()
    .replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-?([a-z0-9]+))?$/i.exec(clean);
  if (match && match[2] === '0' && match[3].length === 1) {
    const suffix = match[4] ? match[4].toLowerCase() : '';
    return `v${match[1]}.0${match[3]}${suffix}`;
  }
  if (match && match[4]) {
    return `v${match[1]}.${match[2]}.${match[3]}${match[4].toLowerCase()}`;
  }
  return `v${clean}`;
}
