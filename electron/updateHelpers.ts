export const GITHUB_REPO_OWNER = 'PsychoBear10';
export const GITHUB_REPO_NAME = 'WatchPulse';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const GITHUB_LATEST_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const GITHUB_PACKAGE_JSON_RAW_URL = `https://raw.githubusercontent.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/main/package.json`;

/**
 * Parses semver tags like "v4.1.1", "4.1.0", or legacy 2-part display tags like "v4.09" -> [4, 0, 9].
 */
export function parseVersionTuple(raw: string): [number, number, number] | null {
  const trimmed = String(raw || '').trim().replace(/^v/i, '');
  if (!trimmed) return null;
  const threePart = trimmed.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (threePart) {
    return [
      Number.parseInt(threePart[1], 10),
      Number.parseInt(threePart[2], 10),
      Number.parseInt(threePart[3], 10),
    ];
  }
  const twoPart = trimmed.match(/^(\d+)\.(\d+)$/);
  if (twoPart) {
    const major = Number.parseInt(twoPart[1], 10);
    const minorRaw = twoPart[2];
    if (minorRaw.length === 2 && minorRaw.startsWith('0')) {
      return [major, 0, Number.parseInt(minorRaw, 10)];
    }
    return [major, Number.parseInt(minorRaw, 10), 0];
  }
  return null;
}

export function compareVersions(a: string, b: string): number {
  const va = parseVersionTuple(a);
  const vb = parseVersionTuple(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  return 0;
}

export function isAllowedGitHubWatchPulseUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (host === 'github.com') {
      return u.pathname.toLowerCase().startsWith(`/${GITHUB_REPO_OWNER.toLowerCase()}/${GITHUB_REPO_NAME.toLowerCase()}`);
    }
    if (host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
