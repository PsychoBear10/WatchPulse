import { app, net } from 'electron';
import { diagLog } from './diagnosticLogger';
import { detectBuildType } from './telemetryHelpers';
import { GitHubUpdateCheckResult } from './types';
import {
  GITHUB_LATEST_API_URL,
  GITHUB_PACKAGE_JSON_RAW_URL,
  GITHUB_RELEASES_URL,
  compareVersions,
  isAllowedGitHubWatchPulseUrl,
  selectReleaseDownloadAssets,
  truncateMarkdownOnLineBoundary,
} from './updateHelpers';

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubLatestReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubReleaseAsset[];
}

let cachedResult: GitHubUpdateCheckResult | null = null;
let inFlightCheck: Promise<GitHubUpdateCheckResult> | null = null;
let lastCheckedMs = 0;

export function getCachedUpdateInfo(): GitHubUpdateCheckResult | null {
  return cachedResult;
}

export async function checkGitHubForUpdates(manual = false): Promise<GitHubUpdateCheckResult> {
  const now = Date.now();
  if (!manual && cachedResult && now - lastCheckedMs < 30 * 60 * 1000) {
    return cachedResult;
  }
  if (inFlightCheck) {
    return inFlightCheck;
  }

  const run = async (): Promise<GitHubUpdateCheckResult> => {
    const currentVersion = app.getVersion();
    const buildType = detectBuildType({
      portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
      portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
    });
    const checkedAt = new Date().toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);

    try {
      const apiRes = await net.fetch(GITHUB_LATEST_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `WatchPulse/${currentVersion}`,
        },
        signal: controller.signal,
      });

      if (apiRes.ok) {
        const rel = (await apiRes.json()) as GitHubLatestReleasePayload;
        const latestTag = String(rel.tag_name || rel.name || '').trim();
        const releaseUrl =
          typeof rel.html_url === 'string' && isAllowedGitHubWatchPulseUrl(rel.html_url)
            ? rel.html_url
            : GITHUB_RELEASES_URL;
        const assets = Array.isArray(rel.assets) ? rel.assets : [];
        const picked = selectReleaseDownloadAssets(assets, buildType);

        const cleanLatest = latestTag.replace(/^v/i, '') || currentVersion;
        const hasUpdate =
          !rel.draft && !rel.prerelease && compareVersions(cleanLatest, currentVersion) > 0;

        const result: GitHubUpdateCheckResult = {
          hasUpdate,
          currentVersion,
          latestVersion: cleanLatest,
          buildType,
          releaseTitle: typeof rel.name === 'string' ? rel.name : undefined,
          releaseNotes:
            typeof rel.body === 'string'
              ? truncateMarkdownOnLineBoundary(rel.body, 4000)
              : undefined,
          releaseUrl,
          downloadUrl: picked.downloadUrl,
          setupDownloadUrl: picked.setupDownloadUrl,
          portableDownloadUrl: picked.portableDownloadUrl,
          publishedAt: rel.published_at,
          checkedAt,
        };
        cachedResult = result;
        lastCheckedMs = Date.now();
        diagLog.info('updater', 'GitHub release check complete', {
          currentVersion,
          latestVersion: result.latestVersion,
          buildType,
          hasUpdate: result.hasUpdate,
        });
        return result;
      }

      // Fallback when repo has commits/package updates but no published GitHub Release yet
      if (apiRes.status === 404) {
        const pkgRes = await net.fetch(GITHUB_PACKAGE_JSON_RAW_URL, {
          headers: { 'User-Agent': `WatchPulse/${currentVersion}` },
          signal: controller.signal,
        });
        if (pkgRes.ok) {
          const pkg = (await pkgRes.json()) as { version?: string };
          const repoVer = String(pkg.version || '').trim();
          const hasUpdate = Boolean(repoVer && compareVersions(repoVer, currentVersion) > 0);
          const result: GitHubUpdateCheckResult = {
            hasUpdate,
            currentVersion,
            latestVersion: repoVer || currentVersion,
            buildType,
            releaseUrl: GITHUB_RELEASES_URL,
            checkedAt,
          };
          cachedResult = result;
          lastCheckedMs = Date.now();
          return result;
        }
      }

      const failRes: GitHubUpdateCheckResult = {
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        buildType,
        releaseUrl: GITHUB_RELEASES_URL,
        checkedAt,
        error: `GitHub returned HTTP ${apiRes.status}`,
      };
      diagLog.warn('updater', 'GitHub update check non-OK', { status: apiRes.status });
      return failRes;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      diagLog.warn('updater', 'GitHub update check failed', { error: msg });
      return {
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        buildType,
        releaseUrl: GITHUB_RELEASES_URL,
        checkedAt,
        error: msg,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  inFlightCheck = run().finally(() => {
    inFlightCheck = null;
  });
  return inFlightCheck;
}
