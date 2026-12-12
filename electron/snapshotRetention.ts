import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

interface SnapshotCapMeta {
  isStarred?: boolean;
}

function buildVaultMediaUrlLocal(filePath: string): string {
  return `local-media://vault?path=${encodeURIComponent(path.resolve(filePath))}`;
}

export function sanitizeVaultSegment(username: string): string {
  const clean = String(username || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '_');
  return clean || 'unknown_model';
}

export function isSystemOrHiddenVaultDir(dirName: string): boolean {
  if (dirName.startsWith('.')) return true;
  const upper = dirName.toUpperCase();
  return upper === 'SYSTEM VOLUME INFORMATION' || upper === '$RECYCLE.BIN';
}

function normalizeComparablePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function matchesVaultMediaUrl(
  candidateUrl: string,
  targetFullPath: string,
  canonicalMediaUrl?: string
): boolean {
  if (!candidateUrl) return false;
  if (canonicalMediaUrl && candidateUrl === canonicalMediaUrl) {
    return true;
  }
  const normalizedTarget = normalizeComparablePath(targetFullPath);
  try {
    if (candidateUrl.startsWith('local-media://')) {
      const parsed = new URL(candidateUrl);
      const rawPath = parsed.searchParams.get('path');
      if (rawPath) {
        return normalizeComparablePath(rawPath) === normalizedTarget;
      }
    }
  } catch {
    // fallback below
  }
  try {
    const decoded = decodeURIComponent(candidateUrl);
    return process.platform === 'win32'
      ? decoded.toLowerCase().includes(normalizedTarget)
      : decoded.includes(normalizedTarget);
  } catch {
    return false;
  }
}

const retentionQueues = new Map<string, Promise<unknown>>();

function serializeRetention<T>(snapshotsDir: string, fn: () => Promise<T>): Promise<T> {
  const key = normalizeComparablePath(snapshotsDir);
  const prev = retentionQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.catch(() => {});
  retentionQueues.set(key, tail);
  void tail.finally(() => {
    if (retentionQueues.get(key) === tail) {
      retentionQueues.delete(key);
    }
  });
  return next;
}

/**
 * Rolling FIFO snapshot retention per model.
 * Pinned and starred snapshots are NEVER counted toward `cap` and NEVER deleted.
 */
export async function enforceSnapshotPerModelCap(
  snapshotsDir: string,
  cap: number,
  pinnedThumbUrl = ''
): Promise<number> {
  if (cap <= 0) return 0;
  return serializeRetention(snapshotsDir, async () => {
    let entries: fsSync.Dirent[] = [];
    try {
      entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
    } catch {
      return 0;
    }

    const removable: Array<{ fullPath: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) continue;
      const fullPath = path.join(snapshotsDir, entry.name);
      const mediaUrl = buildVaultMediaUrlLocal(fullPath);
      const st = await fs.stat(fullPath).catch(() => null);
      if (!st) continue;

      let meta: SnapshotCapMeta | null = null;
      try {
        const raw = await fs.readFile(`${fullPath}.meta.json`, 'utf8');
        meta = JSON.parse(raw) as SnapshotCapMeta;
      } catch {
        meta = null;
      }

      const matchesPinned = matchesVaultMediaUrl(pinnedThumbUrl, fullPath, mediaUrl);

      // Pinned and starred snapshots do not count toward the limit and are never deleted.
      if (meta?.isStarred || matchesPinned) {
        continue;
      }
      removable.push({ fullPath, mtimeMs: st.mtimeMs });
    }

    if (removable.length <= cap) return 0;
    removable.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const excess = removable.length - cap;
    let deleted = 0;
    for (let i = 0; i < excess; i += 1) {
      const target = removable[i];
      try {
        await fs.unlink(target.fullPath);
        await fs.unlink(`${target.fullPath}.meta.json`).catch(() => {});
        deleted += 1;
      } catch {
        // ignore
      }
    }
    return deleted;
  });
}
