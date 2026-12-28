import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isSystemOrHiddenVaultDir, sanitizeVaultSegment } from './snapshotRetention';
import { HygieneSweepResult, VaultRecordingItem } from './types';

export interface VaultQuotaPolicy {
  defaultMinProtectedRecordings?: number;
  perModelQuota?: Record<string, number>;
}

export function getProtectedRecordingIds(
  items: VaultRecordingItem[],
  quotaPolicy?: VaultQuotaPolicy
): Set<string> {
  const protectedIds = new Set<string>();
  const defaultQuota = Math.max(0, Math.round(quotaPolicy?.defaultMinProtectedRecordings ?? 0));
  const perModel = quotaPolicy?.perModelQuota ?? {};

  const byModel = new Map<string, VaultRecordingItem[]>();
  for (const item of items) {
    if (item.isStarred) continue;
    const uname = sanitizeVaultSegment(item.username);
    const list = byModel.get(uname);
    if (list) list.push(item);
    else byModel.set(uname, [item]);
  }

  for (const [uname, modelItems] of byModel.entries()) {
    const rawQuota = perModel[uname];
    const quota = Math.max(
      0,
      Math.round(
        typeof rawQuota === 'number' && Number.isFinite(rawQuota) ? rawQuota : defaultQuota
      )
    );
    if (quota <= 0) continue;

    // Shield the newest N unstarred recordings per model (full recordings first, then newest clips if fewer than N full recordings).
    const newestFirst = [...modelItems].sort((a, b) => {
      if (Boolean(a.isClip) !== Boolean(b.isClip)) {
        return a.isClip ? 1 : -1;
      }
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });
    for (let i = 0; i < Math.min(quota, newestFirst.length); i++) {
      protectedIds.add(newestFirst[i].id);
    }
  }

  return protectedIds;
}

export function sortAutoPruneCandidates(
  items: VaultRecordingItem[],
  quotaPolicy?: VaultQuotaPolicy
): VaultRecordingItem[] {
  const protectedIds = getProtectedRecordingIds(items, quotaPolicy);
  const priorityBucket = (item: VaultRecordingItem): number => {
    if (!item.isClip && item.backedUpToCloud) return 0; // 1. Backed-up full recordings first
    if (!item.isClip) return 1;                          // 2. Unbacked full recordings
    if (item.backedUpToCloud) return 2;                  // 3. Backed-up highlight clips
    return 3;                                            // 4. Unbacked highlight clips last
  };
  return [...items]
    .filter((r) => !r.isStarred && !protectedIds.has(r.id))
    .sort((a, b) => {
      const bucketDiff = priorityBucket(a) - priorityBucket(b);
      if (bucketDiff !== 0) return bucketDiff;
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });
}

/**
 * Vault Hygiene Sweep: removes orphaned .meta.json sidecar files and .strip.jpg
 * storyboards whose parent media files no longer exist, plus stale dead .staging/*.recording.ts
 * files older than 7 days (never touching actively recording staging paths).
 */
export async function runVaultHygieneSweep(
  vaultRoot: string,
  activeStagingPaths: Set<string> = new Set(),
  staleStagingAgeMs = 7 * 24 * 60 * 60 * 1000
): Promise<HygieneSweepResult> {
  const result: HygieneSweepResult = {
    removedSidecars: 0,
    removedStoryboards: 0,
    removedStagingFiles: 0,
    freedBytes: 0,
  };
  await fs.mkdir(vaultRoot, { recursive: true }).catch(() => {});
  const rootEntries = await fs.readdir(vaultRoot, { withFileTypes: true }).catch(() => []);
  const nowMs = Date.now();
  const normalizedActive = new Set(Array.from(activeStagingPaths, (p) => path.resolve(p)));

  for (const entry of rootEntries) {
    if (!entry.isDirectory() || isSystemOrHiddenVaultDir(entry.name)) continue;
    const baseDir = path.join(vaultRoot, entry.name);
    const recordingsDir = path.join(baseDir, 'recordings');
    const clipsDir = path.join(baseDir, 'clips');
    const snapshotsDir = path.join(baseDir, 'snapshots');
    const storyboardsDir = path.join(baseDir, '.storyboards');
    const stagingDir = path.join(baseDir, '.staging');

    // 1. Clean orphaned .meta.json files in recordings, clips, snapshots, and root
    const metaScanDirs = [recordingsDir, clipsDir, snapshotsDir, baseDir];
    const validRecordingNames = new Set<string>();
    for (const dir of metaScanDirs) {
      const files = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      const fileSet = new Set(files.filter((f) => f.isFile()).map((f) => f.name));
      for (const f of files) {
        if (!f.isFile()) continue;
        if ((dir === recordingsDir || dir === clipsDir) && /\.(mp4|mkv|webm)$/i.test(f.name)) {
          validRecordingNames.add(f.name);
        }
        if (f.name.endsWith('.meta.json')) {
          const parentName = f.name.slice(0, -'.meta.json'.length);
          if (!fileSet.has(parentName)) {
            const fp = path.join(dir, f.name);
            const st = await fs.stat(fp).catch(() => null);
            await fs.unlink(fp).catch(() => {});
            result.removedSidecars += 1;
            result.freedBytes += st?.size ?? 0;
          }
        }
      }
    }

    // 2. Clean orphaned .strip.jpg storyboards whose video no longer exists (keep vodthumb_*)
    const sbFiles = await fs.readdir(storyboardsDir, { withFileTypes: true }).catch(() => []);
    for (const f of sbFiles) {
      if (!f.isFile()) continue;
      if (f.name.endsWith('.strip.jpg')) {
        const videoName = f.name.slice(0, -'.strip.jpg'.length);
        if (!validRecordingNames.has(videoName)) {
          const fp = path.join(storyboardsDir, f.name);
          const st = await fs.stat(fp).catch(() => null);
          await fs.unlink(fp).catch(() => {});
          result.removedStoryboards += 1;
          result.freedBytes += st?.size ?? 0;
        }
      }
    }

    // 3. Clean stale dead .staging/*.recording.ts temp files >= 7d old
    const stFiles = await fs.readdir(stagingDir, { withFileTypes: true }).catch(() => []);
    for (const f of stFiles) {
      if (!f.isFile() || !f.name.endsWith('.recording.ts')) continue;
      const fp = path.resolve(path.join(stagingDir, f.name));
      if (normalizedActive.has(fp)) continue;
      const st = await fs.stat(fp).catch(() => null);
      if (st && nowMs - st.mtimeMs >= staleStagingAgeMs) {
        await fs.unlink(fp).catch(() => {});
        await fs.unlink(`${fp}.meta.json`).catch(() => {});
        result.removedStagingFiles += 1;
        result.freedBytes += st.size;
      }
    }
  }

  return result;
}

async function computeDirSizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await computeDirSizeBytes(full);
    } else if (entry.isFile()) {
      const st = await fs.stat(full).catch(() => null);
      total += st?.size ?? 0;
    }
  }
  return total;
}

/**
 * Safely deletes a single model's Vault folder (<vaultRoot>/<sanitizedUsername>)
 * when the model is permanently purged from Recycling Bin or expires automatically.
 */
export async function deleteModelVaultFolder(
  username: string,
  vaultRoot: string
): Promise<{ deleted: boolean; freedBytes: number }> {
  const segment = sanitizeVaultSegment(username);
  if (!segment || segment === 'unknown_model' || isSystemOrHiddenVaultDir(segment)) {
    return { deleted: false, freedBytes: 0 };
  }
  const resolvedRoot = path.resolve(vaultRoot);
  const targetDir = path.resolve(path.join(resolvedRoot, segment));
  const rel = path.relative(resolvedRoot, targetDir);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { deleted: false, freedBytes: 0 };
  }

  const st = await fs.stat(targetDir).catch(() => null);
  if (!st || !st.isDirectory()) {
    return { deleted: false, freedBytes: 0 };
  }

  const freedBytes = await computeDirSizeBytes(targetDir);
  await fs.rm(targetDir, { recursive: true, force: true });
  return { deleted: true, freedBytes };
}
