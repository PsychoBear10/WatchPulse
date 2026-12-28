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

/**
 * Parses pre-public release stage weight so `-c` < `-b` < `-a` < stable release (0).
 * User nomenclature: c = Third last, b = Second last, a = Last version before public release.
 */
export function getPreReleaseStageWeight(raw: string): number {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const match = /^\d+\.\d+\.\d+(?:-?([a-z]+))$/i.exec(clean);
  if (!match || !match[1]) return 0;
  const tag = match[1].toLowerCase();
  if (tag === 'c') return -3;
  if (tag === 'b') return -2;
  if (tag === 'a') return -1;
  return -4;
}

export function compareVersions(a: string, b: string): number {
  const va = parseVersionTuple(a);
  const vb = parseVersionTuple(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < 3; i += 1) {
    if (va[i] > vb[i]) return 1;
    if (va[i] < vb[i]) return -1;
  }
  const wa = getPreReleaseStageWeight(a);
  const wb = getPreReleaseStageWeight(b);
  if (wa > wb) return 1;
  if (wa < wb) return -1;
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

export interface ReleaseAssetCandidate {
  name?: string;
  browser_download_url?: string;
}

export function selectReleaseDownloadAssets(
  assets: ReleaseAssetCandidate[],
  buildType: 'portable' | 'installed'
): {
  downloadUrl?: string;
  setupDownloadUrl?: string;
  portableDownloadUrl?: string;
} {
  const safeAssets = (Array.isArray(assets) ? assets : []).filter(
    (a) =>
      typeof a?.name === 'string' &&
      typeof a?.browser_download_url === 'string' &&
      isAllowedGitHubWatchPulseUrl(a.browser_download_url)
  );

  const portableAsset = safeAssets.find((a) => /portable.*\.exe$/i.test(a.name!));
  const setupAsset =
    safeAssets.find((a) => /setup.*\.exe$/i.test(a.name!)) ||
    safeAssets.find(
      (a) => /\.exe$/i.test(a.name!) && !/portable/i.test(a.name!)
    );

  const portableDownloadUrl = portableAsset?.browser_download_url;
  const setupDownloadUrl = setupAsset?.browser_download_url;
  const downloadUrl =
    buildType === 'portable'
      ? portableDownloadUrl || setupDownloadUrl
      : setupDownloadUrl || portableDownloadUrl;

  return {
    downloadUrl,
    setupDownloadUrl,
    portableDownloadUrl,
  };
}

export function truncateMarkdownOnLineBoundary(raw: string, maxChars = 4000): string {
  const clean = raw.replace(/\r\n/g, '\n').trim();
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  const trimmed =
    lastNewline > maxChars * 0.6 ? slice.slice(0, lastNewline).trimEnd() : slice.trimEnd();
  return `${trimmed}\n\n...`;
}
