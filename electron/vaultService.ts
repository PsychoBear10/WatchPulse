import { app, BrowserWindow, net, session } from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS,
  HLS_FFMPEG_PERMISSIVE_ARGS,
  STREAM_BROWSER_UA,
  captureSingleFrameFromMedia,
  generateStoryboardStrip,
  getStoryboardTileCount,
  probeMediaFile,
  runFfmpegCommand,
  trimMp4Clip,
} from './ffmpegUtils';
import {
  ExternalVodThumbnailResult,
  FfmpegStatus,
  HygieneSweepResult,
  RenameVaultItemResult,
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
  VaultSnapshotItem,
  ViewerTimelinePoint,
} from './types';
import {
  deleteModelVaultFolder as deleteModelVaultFolderCore,
  runVaultHygieneSweep as runVaultHygieneSweepCore,
  sortAutoPruneCandidates,
} from './vaultPruneHelpers';
import {
  normalizeMegaEmbedUrlMain,
  resolveExternalVodStream,
} from './vodResolver';
import {
  isSystemOrHiddenVaultDir,
  sanitizeVaultSegment,
} from './snapshotRetention';
import { diagLog } from './diagnosticLogger';
export { sanitizeVaultSegment };

export const STORYBOARD_FORMAT_VERSION = 3;

export interface RecordingSidecarMeta {
  id: string;
  username: string;
  createdAt: string;
  isClip: boolean;
  isRecovered: boolean;
  isStarred: boolean;
  backedUpToCloud?: boolean;
  backedUpUrl?: string;
  backedUpAt?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  sizeBytes?: number;
  storyboardFileName?: string;
  storyboardVersion?: number;
  markers: VaultMarker[];
  viewerPeak?: number;
  viewerTimeline?: ViewerTimelinePoint[];
  sourceShowType?: string;
}

/**
 * Lightweight JPEG SOF header reader so existing stretched storyboards
 * can be detected and regenerated cleanly without extra binary invocations.
 */
async function readJpegDimensions(
  filePath: string
): Promise<{ width: number; height: number } | null> {
  try {
    const fd = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(65536);
      const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
      if (bytesRead < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
      let offset = 2;
      while (offset + 1 < bytesRead) {
        if (buf[offset] !== 0xff) break;
        while (offset + 1 < bytesRead && buf[offset + 1] === 0xff) {
          offset += 1;
        }
        if (offset + 1 >= bytesRead) break;
        const marker = buf[offset + 1];
        if (marker === 0xd9 || marker === 0xda) {
          break;
        }
        if (
          marker === 0x00 ||
          marker === 0xd8 ||
          marker === 0x01 ||
          (marker >= 0xd0 && marker <= 0xd7)
        ) {
          offset += 2;
          continue;
        }
        if (offset + 4 > bytesRead) break;
        const segLen = buf.readUInt16BE(offset + 2);
        if (segLen < 2 || offset + 2 + segLen > bytesRead) break;
        const isSof =
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf);
        if (isSof && offset + 9 <= bytesRead) {
          const height = buf.readUInt16BE(offset + 5);
          const width = buf.readUInt16BE(offset + 7);
          if (width > 0 && height > 0) return { width, height };
        }
        offset += 2 + segLen;
      }
      return null;
    } finally {
      await fd.close();
    }
  } catch {
    return null;
  }
}

export interface SnapshotSidecarMeta {
  id: string;
  username: string;
  createdAt: string;
  isStarred: boolean;
  source: 'auto' | 'manual' | 'dvr';
  hash?: string;
}

export function getDefaultVaultFolder(): string {
  try {
    return path.join(app.getPath('videos'), 'WatchPulse Vault');
  } catch {
    return path.join(app.getPath('userData'), 'WatchPulse Vault');
  }
}

export function resolveVaultRoot(configuredFolder?: string): string {
  const trimmed = (configuredFolder || '').trim();
  return path.resolve(trimmed || getDefaultVaultFolder());
}

export function buildVaultMediaUrl(filePath: string): string {
  return `local-media://vault?path=${encodeURIComponent(path.resolve(filePath))}`;
}

/**
 * Formats a Date in local time as `DD-MM-YY (HH-MM)` for default Vault recordings.
 */
export function formatLocalRecordingBaseName(date: Date = new Date()): string {
  const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');
  const dd = pad2(date.getDate());
  const mm = pad2(date.getMonth() + 1);
  const yy = pad2(date.getFullYear() % 100);
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${dd}-${mm}-${yy} (${hh}-${min})`;
}

/**
 * Returns a non-colliding file path in `dir`, appending ` (2)`, ` (3)`, etc. when needed.
 */
export function resolveUniqueMp4Path(
  dir: string,
  baseName: string,
  suffix = '',
  ext = '.mp4'
): string {
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  const first = path.join(dir, `${baseName}${suffix}${cleanExt}`);
  if (!fsSync.existsSync(first)) return first;
  for (let idx = 2; idx < 1000; idx++) {
    const candidate = path.join(dir, `${baseName}${suffix} (${idx})${cleanExt}`);
    if (!fsSync.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${baseName}${suffix}_${Date.now()}${cleanExt}`);
}

import { isPathInsideRoot } from './pathSafety';
export { isPathInsideRoot } from './pathSafety';

export function getModelVaultDirs(vaultRoot: string, username: string) {
  const safeUser = sanitizeVaultSegment(username);
  const baseDir = path.join(vaultRoot, safeUser);
  return {
    baseDir,
    recordingsDir: path.join(baseDir, 'recordings'),
    clipsDir: path.join(baseDir, 'clips'),
    snapshotsDir: path.join(baseDir, 'snapshots'),
    stagingDir: path.join(baseDir, '.staging'),
    storyboardsDir: path.join(baseDir, '.storyboards'),
  };
}

async function runBoundedPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runWorker = async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

const inFlightVaultScans = new Map<string, Promise<VaultOverviewData>>();

async function sumDirectoryBytes(dir: string, depth = 0): Promise<number> {
  if (depth > 5) return 0;
  let entries: fsSync.Dirent[] = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  const sizes = await runBoundedPool(entries, 12, async (entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sumDirectoryBytes(fullPath, depth + 1);
    }
    if (entry.isFile()) {
      try {
        const st = await fs.stat(fullPath);
        return st.size;
      } catch {
        return 0;
      }
    }
    return 0;
  });
  let total = 0;
  for (const s of sizes) total += s;
  return total;
}

export async function getVaultDiskStats(
  vaultRoot: string
): Promise<{ vaultBytesUsed: number; freeDiskBytes: number; totalDiskBytes: number }> {
  await fs.mkdir(vaultRoot, { recursive: true });

  const [statFsResult, vaultBytesUsed] = await Promise.all([
    fs.statfs(vaultRoot).catch(() => null),
    sumDirectoryBytes(vaultRoot, 0),
  ]);

  let freeDiskBytes = 0;
  let totalDiskBytes = 0;
  if (statFsResult) {
    const bsize = Number(statFsResult.bsize);
    freeDiskBytes = Number(statFsResult.bavail) * bsize;
    totalDiskBytes = Number(statFsResult.blocks) * bsize;
  }

  return { vaultBytesUsed, freeDiskBytes, totalDiskBytes };
}

function getSidecarPath(mediaFilePath: string): string {
  return `${mediaFilePath}.meta.json`;
}

export async function readSidecarMeta<T>(mediaFilePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(getSidecarPath(mediaFilePath), 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const sidecarWriteQueues = new Map<string, Promise<unknown>>();
const sidecarRmwQueues = new Map<string, Promise<unknown>>();

function serializeWithQueueMap<T>(
  queueMap: Map<string, Promise<unknown>>,
  mediaFilePath: string,
  fn: () => Promise<T>
): Promise<T> {
  const key =
    process.platform === 'win32'
      ? path.resolve(mediaFilePath).toLowerCase()
      : path.resolve(mediaFilePath);
  const prev = queueMap.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  const tail = next.catch(() => {});
  queueMap.set(key, tail);
  void tail.finally(() => {
    if (queueMap.get(key) === tail) {
      queueMap.delete(key);
    }
  });
  return next;
}

function serializeSidecarOp<T>(mediaFilePath: string, fn: () => Promise<T>): Promise<T> {
  return serializeWithQueueMap(sidecarWriteQueues, mediaFilePath, fn);
}

function withSidecarRmwLock<T>(mediaFilePath: string, fn: () => Promise<T>): Promise<T> {
  return serializeWithQueueMap(sidecarRmwQueues, mediaFilePath, fn);
}

function matchesVaultMediaPath(candidateUrl: string, targetFullPath: string, canonicalMediaUrl: string): boolean {
  if (!candidateUrl) return false;
  if (candidateUrl === canonicalMediaUrl) return true;
  const resolvedTarget = path.resolve(targetFullPath);
  const comparableTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
  try {
    if (candidateUrl.startsWith('local-media://')) {
      const parsed = new URL(candidateUrl);
      const rawPath = parsed.searchParams.get('path');
      if (rawPath) {
        const resolvedCandidate = path.resolve(rawPath);
        const comparableCandidate =
          process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
        return comparableCandidate === comparableTarget;
      }
    }
  } catch {
    // fallback below
  }
  try {
    const decoded = decodeURIComponent(candidateUrl);
    return process.platform === 'win32'
      ? decoded.toLowerCase().includes(comparableTarget)
      : decoded.includes(comparableTarget);
  } catch {
    return false;
  }
}

export async function writeSidecarMeta<T>(mediaFilePath: string, data: T): Promise<void> {
  return serializeSidecarOp(mediaFilePath, async () => {
    const sidecarPath = getSidecarPath(mediaFilePath);
    await fs.mkdir(path.dirname(sidecarPath), { recursive: true });
    const tempPath = `${sidecarPath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tempPath, sidecarPath).catch(async (err) => {
      await fs.rm(tempPath, { force: true }).catch(() => {});
      throw err;
    });
  });
}

export async function listVaultOverview(
  vaultRoot: string,
  primaryThumbnailByUsername: Map<string, string>,
  filterUsername?: string
): Promise<VaultOverviewData> {
  const coalescedKey = `${path.resolve(vaultRoot)}::${filterUsername ? sanitizeVaultSegment(filterUsername) : '*'}`;
  const existingScan = inFlightVaultScans.get(coalescedKey);
  if (existingScan) {
    return existingScan;
  }

  const runScan = async (): Promise<VaultOverviewData> => {
    await fs.mkdir(vaultRoot, { recursive: true });

    const [statFsResult, rootEntries] = await Promise.all([
      fs.statfs(vaultRoot).catch(() => null),
      fs.readdir(vaultRoot, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
    ]);

    let freeDiskBytes = 0;
    let totalDiskBytes = 0;
    if (statFsResult) {
      const bsize = Number(statFsResult.bsize);
      freeDiskBytes = Number(statFsResult.bavail) * bsize;
      totalDiskBytes = Number(statFsResult.blocks) * bsize;
    }

    const recordings: VaultRecordingItem[] = [];
    const snapshots: VaultSnapshotItem[] = [];
    const targetSafe = filterUsername ? sanitizeVaultSegment(filterUsername) : null;

    const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm']);
    const SNAP_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

    const folderByteTotals = await runBoundedPool(rootEntries, 10, async (entry) => {
      const entryPath = path.join(vaultRoot, entry.name);
      if (entry.isFile()) {
        const st = await fs.stat(entryPath).catch(() => null);
        return st ? st.size : 0;
      }
      if (!entry.isDirectory()) return 0;

      // Skip indexing internal dot folders (.staging, .storyboards) and Windows OS system folders,
      // while NEVER skipping underscore-prefixed model usernames (e.g. `_username`).
      if (isSystemOrHiddenVaultDir(entry.name)) {
        return targetSafe ? 0 : sumDirectoryBytes(entryPath, 1);
      }

      const safeFolderName = sanitizeVaultSegment(entry.name);
      if (targetSafe && safeFolderName !== targetSafe && entry.name.toLowerCase() !== targetSafe) {
        return 0;
      }

      const username = safeFolderName;
      const baseDir = entryPath;
      const recordingsDir = path.join(baseDir, 'recordings');
      const clipsDir = path.join(baseDir, 'clips');
      const snapshotsDir = path.join(baseDir, 'snapshots');
      const stagingDir = path.join(baseDir, '.staging');
      const storyboardsDir = path.join(baseDir, '.storyboards');

      const [baseEntries, recEntries, clipEntries, snapEntries, storyboardEntries, stagingBytes] =
        await Promise.all([
          fs.readdir(baseDir, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
          fs.readdir(recordingsDir, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
          fs.readdir(clipsDir, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
          fs.readdir(snapshotsDir, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
          fs.readdir(storyboardsDir, { withFileTypes: true }).catch(() => [] as fsSync.Dirent[]),
          targetSafe ? Promise.resolve(0) : sumDirectoryBytes(stagingDir, 2),
        ]);

      const storyboardSet = new Set(storyboardEntries.map((f) => f.name));
      let modelBytes = stagingBytes;

      // Measure storyboard & sidecar/misc files without separate walk
      const extraStatTargets: string[] = [];
      for (const f of storyboardEntries) {
        if (f.isFile()) extraStatTargets.push(path.join(storyboardsDir, f.name));
      }
      const looseSnapCandidates: fsSync.Dirent[] = [];
      for (const f of baseEntries) {
        if (f.isFile()) {
          const ext = path.extname(f.name).toLowerCase();
          if (SNAP_EXTS.has(ext) && !f.name.endsWith('.strip.jpg')) {
            looseSnapCandidates.push(f);
          } else {
            extraStatTargets.push(path.join(baseDir, f.name));
          }
        } else if (
          f.isDirectory() &&
          !['recordings', 'clips', 'snapshots', '.staging', '.storyboards'].includes(f.name)
        ) {
          modelBytes += await sumDirectoryBytes(path.join(baseDir, f.name), 2);
        }
      }

      const scanVideoGroup = async (dir: string, entries: fsSync.Dirent[], defaultClip: boolean) => {
        const videoFiles: fsSync.Dirent[] = [];
        for (const file of entries) {
          if (!file.isFile()) continue;
          const fullPath = path.join(dir, file.name);
          const ext = path.extname(file.name).toLowerCase();
          if (VIDEO_EXTS.has(ext)) {
            videoFiles.push(file);
          } else {
            extraStatTargets.push(fullPath);
          }
        }

        await runBoundedPool(videoFiles, 12, async (file) => {
          const fullPath = path.join(dir, file.name);
          const [st, meta] = await Promise.all([
            fs.stat(fullPath).catch(() => null),
            readSidecarMeta<RecordingSidecarMeta>(fullPath),
          ]);
          if (!st) return;
          modelBytes += st.size;

          const storyboardUrl =
            meta?.storyboardFileName && storyboardSet.has(meta.storyboardFileName)
              ? buildVaultMediaUrl(path.join(storyboardsDir, meta.storyboardFileName))
              : undefined;

          recordings.push({
            id:
              meta?.id ||
              `rec_${crypto.createHash('md5').update(fullPath).digest('hex').slice(0, 12)}`,
            username,
            fileName: file.name,
            filePath: fullPath,
            mediaUrl: buildVaultMediaUrl(fullPath),
            createdAt: meta?.createdAt || st.birthtime.toISOString(),
            durationSec: meta?.durationSec ?? 0,
            sizeBytes: meta?.sizeBytes ?? st.size,
            width: meta?.width,
            height: meta?.height,
            hasAudio: meta?.hasAudio ?? true,
            isClip: meta?.isClip ?? defaultClip,
            isRecovered: meta?.isRecovered ?? file.name.includes('_recovered'),
            isStarred: Boolean(meta?.isStarred),
            backedUpToCloud: Boolean(meta?.backedUpToCloud),
            backedUpUrl: meta?.backedUpUrl,
            backedUpAt: meta?.backedUpAt,
            storyboardUrl,
            markers: Array.isArray(meta?.markers) ? meta!.markers : [],
            viewerPeak: meta?.viewerPeak,
            viewerTimeline: meta?.viewerTimeline,
            sourceShowType: meta?.sourceShowType,
          });
        });
      };

      const scanSnapshotGroup = async (dir: string, entries: fsSync.Dirent[]) => {
        const snapFiles: fsSync.Dirent[] = [];
        for (const file of entries) {
          if (!file.isFile()) continue;
          const fullPath = path.join(dir, file.name);
          const ext = path.extname(file.name).toLowerCase();
          if (SNAP_EXTS.has(ext) && !file.name.endsWith('.strip.jpg')) {
            snapFiles.push(file);
          } else {
            extraStatTargets.push(fullPath);
          }
        }

        const currentPrimary =
          primaryThumbnailByUsername.get(username) ||
          primaryThumbnailByUsername.get(entry.name.toLowerCase()) ||
          primaryThumbnailByUsername.get(entry.name) ||
          '';

        await runBoundedPool(snapFiles, 12, async (file) => {
          const fullPath = path.join(dir, file.name);
          const [st, meta] = await Promise.all([
            fs.stat(fullPath).catch(() => null),
            readSidecarMeta<SnapshotSidecarMeta>(fullPath),
          ]);
          if (!st) return;
          modelBytes += st.size;
          const mediaUrl = buildVaultMediaUrl(fullPath);

          snapshots.push({
            id:
              meta?.id ||
              `snap_${crypto.createHash('md5').update(fullPath).digest('hex').slice(0, 12)}`,
            username,
            fileName: file.name,
            filePath: fullPath,
            mediaUrl,
            createdAt: meta?.createdAt || st.birthtime.toISOString(),
            sizeBytes: st.size,
            isStarred: Boolean(meta?.isStarred),
            isPrimary: matchesVaultMediaPath(currentPrimary, fullPath, mediaUrl),
            source: meta?.source || 'auto',
          });
        });
      };

      await Promise.all([
        scanVideoGroup(recordingsDir, recEntries, false),
        scanVideoGroup(clipsDir, clipEntries, true),
        scanSnapshotGroup(snapshotsDir, snapEntries),
        looseSnapCandidates.length > 0
          ? scanSnapshotGroup(baseDir, looseSnapCandidates)
          : Promise.resolve(),
      ]);

      if (!targetSafe && extraStatTargets.length > 0) {
        const extraSizes = await runBoundedPool(extraStatTargets, 16, async (fp) => {
          const st = await fs.stat(fp).catch(() => null);
          return st ? st.size : 0;
        });
        for (const s of extraSizes) modelBytes += s;
      }

      return modelBytes;
    });

    let vaultBytesUsed = 0;
    for (const bytes of folderByteTotals) vaultBytesUsed += bytes;

    recordings.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    snapshots.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    return {
      vaultFolder: vaultRoot,
      vaultBytesUsed,
      freeDiskBytes,
      totalDiskBytes,
      recordings,
      snapshots,
    };
  };

  const scanPromise = runScan().finally(() => {
    if (inFlightVaultScans.get(coalescedKey) === scanPromise) {
      inFlightVaultScans.delete(coalescedKey);
    }
  });
  inFlightVaultScans.set(coalescedKey, scanPromise);
  return scanPromise;
}

export async function toggleVaultItemStar(
  filePath: string,
  vaultRoot: string,
  kind: 'recording' | 'snapshot'
): Promise<boolean> {
  if (!isPathInsideRoot(filePath, vaultRoot)) return false;
  if (!fsSync.existsSync(filePath)) return false;

  return withSidecarRmwLock(filePath, async () => {
    if (!fsSync.existsSync(filePath)) return false;
    if (kind === 'recording') {
      const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
      const nextStar = !(existing?.isStarred ?? false);
      const username = path.basename(path.dirname(path.dirname(filePath)));
      const st = await fs.stat(filePath);
      await writeSidecarMeta<RecordingSidecarMeta>(filePath, {
        ...(existing || {}),
        id: existing?.id || `rec_${Date.now()}`,
        username: existing?.username || username,
        createdAt: existing?.createdAt || st.birthtime.toISOString(),
        isClip: existing?.isClip ?? false,
        isRecovered: existing?.isRecovered ?? false,
        isStarred: nextStar,
        durationSec: existing?.durationSec,
        width: existing?.width,
        height: existing?.height,
        hasAudio: existing?.hasAudio ?? true,
        sizeBytes: existing?.sizeBytes ?? st.size,
        storyboardFileName: existing?.storyboardFileName,
        storyboardVersion: existing?.storyboardVersion,
        markers: existing?.markers ?? [],
        viewerPeak: existing?.viewerPeak,
        viewerTimeline: existing?.viewerTimeline,
        sourceShowType: existing?.sourceShowType,
      });
      return nextStar;
    }

    const existing = await readSidecarMeta<SnapshotSidecarMeta>(filePath);
    const nextStar = !(existing?.isStarred ?? false);
    const username = path.basename(path.dirname(path.dirname(filePath)));
    const st = await fs.stat(filePath);
    await writeSidecarMeta<SnapshotSidecarMeta>(filePath, {
      id: existing?.id || `snap_${Date.now()}`,
      username: existing?.username || username,
      createdAt: existing?.createdAt || st.birthtime.toISOString(),
      isStarred: nextStar,
      source: existing?.source || 'auto',
      hash: existing?.hash,
    });
    return nextStar;
  });
}

export async function addManualMarkerToRecording(
  filePath: string,
  vaultRoot: string,
  offsetSec: number,
  label: string,
  description?: string,
  endSec?: number
): Promise<VaultMarker | null> {
  if (!isPathInsideRoot(filePath, vaultRoot) || !fsSync.existsSync(filePath)) {
    return null;
  }
  return withSidecarRmwLock(filePath, async () => {
    if (!fsSync.existsSync(filePath)) return null;
    const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
    const username = path.basename(path.dirname(path.dirname(filePath)));
    const st = await fs.stat(filePath);
    const cleanDesc = (description || '').trim();
    const cleanStart = Math.max(0, Math.round(offsetSec * 10) / 10);
    const cleanEnd =
      typeof endSec === 'number' && Number.isFinite(endSec) && endSec > cleanStart
        ? Math.round(endSec * 10) / 10
        : undefined;
    const marker: VaultMarker = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      offsetSec: cleanStart,
      ...(cleanEnd !== undefined ? { endSec: cleanEnd } : {}),
      label: label.trim() || `Chapter ${(existing?.markers?.length ?? 0) + 1}`,
      ...(cleanDesc ? { description: cleanDesc } : {}),
      kind: 'manual',
      createdAt: new Date().toISOString(),
    };
    const nextMarkers = [...(existing?.markers ?? []), marker].sort(
      (a, b) => a.offsetSec - b.offsetSec
    );
    await writeSidecarMeta<RecordingSidecarMeta>(filePath, {
      ...(existing || {}),
      id: existing?.id || `rec_${Date.now()}`,
      username: existing?.username || username,
      createdAt: existing?.createdAt || st.birthtime.toISOString(),
      isClip: existing?.isClip ?? false,
      isRecovered: existing?.isRecovered ?? false,
      isStarred: existing?.isStarred ?? false,
      durationSec: existing?.durationSec,
      width: existing?.width,
      height: existing?.height,
      hasAudio: existing?.hasAudio ?? true,
      sizeBytes: existing?.sizeBytes ?? st.size,
      storyboardFileName: existing?.storyboardFileName,
      storyboardVersion: existing?.storyboardVersion,
      markers: nextMarkers,
      viewerPeak: existing?.viewerPeak,
      viewerTimeline: existing?.viewerTimeline,
      sourceShowType: existing?.sourceShowType,
    });
    return marker;
  });
}

export async function updateMarkerInRecording(
  filePath: string,
  vaultRoot: string,
  markerId: string,
  label: string,
  description?: string,
  offsetSec?: number,
  endSec?: number | null
): Promise<VaultMarker | null> {
  if (!isPathInsideRoot(filePath, vaultRoot) || !fsSync.existsSync(filePath)) {
    return null;
  }
  return withSidecarRmwLock(filePath, async () => {
    const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
    if (!existing) return null;
    let updated: VaultMarker | null = null;
    const cleanDesc = (description ?? '').trim();
    const nextMarkers = (existing.markers || [])
      .map((m) => {
        if (m.id !== markerId) return m;
        const nextStart =
          typeof offsetSec === 'number' && Number.isFinite(offsetSec)
            ? Math.max(0, Math.round(offsetSec * 10) / 10)
            : m.offsetSec;
        let nextEnd = m.endSec;
        if (endSec === null) {
          nextEnd = undefined;
        } else if (typeof endSec === 'number' && Number.isFinite(endSec)) {
          nextEnd = endSec > nextStart ? Math.round(endSec * 10) / 10 : undefined;
        } else if (nextEnd !== undefined && nextEnd <= nextStart) {
          nextEnd = undefined;
        }
        updated = {
          ...m,
          label: label.trim() || m.label,
          description: cleanDesc || undefined,
          offsetSec: nextStart,
          endSec: nextEnd,
        };
        return updated;
      })
      .sort((a, b) => a.offsetSec - b.offsetSec);
    if (!updated) return null;
    await writeSidecarMeta<RecordingSidecarMeta>(filePath, {
      ...existing,
      markers: nextMarkers,
    });
    return updated;
  });
}

export async function markRecordingCloudBackup(params: {
  filePath: string;
  vaultRoot: string;
  backedUp: boolean;
  cloudUrl?: string;
}): Promise<boolean> {
  if (!isPathInsideRoot(params.filePath, params.vaultRoot) || !fsSync.existsSync(params.filePath)) {
    return false;
  }
  return withSidecarRmwLock(params.filePath, async () => {
    if (!fsSync.existsSync(params.filePath)) return false;
    const existing = await readSidecarMeta<RecordingSidecarMeta>(params.filePath);
    const username = path.basename(path.dirname(path.dirname(params.filePath)));
    const st = await fs.stat(params.filePath);
    const nextMeta: RecordingSidecarMeta = {
      ...(existing || {}),
      id: existing?.id || `rec_${Date.now()}`,
      username: existing?.username || username,
      createdAt: existing?.createdAt || st.birthtime.toISOString(),
      isClip: existing?.isClip ?? false,
      isRecovered: existing?.isRecovered ?? false,
      isStarred: existing?.isStarred ?? false,
      sizeBytes: existing?.sizeBytes ?? st.size,
      markers: existing?.markers ?? [],
      backedUpToCloud: params.backedUp,
      backedUpUrl: params.backedUp
        ? params.cloudUrl?.trim() || existing?.backedUpUrl
        : undefined,
      backedUpAt: params.backedUp ? new Date().toISOString() : undefined,
    };
    await writeSidecarMeta<RecordingSidecarMeta>(params.filePath, nextMeta);
    return true;
  });
}

export async function removeMarkerFromRecording(
  filePath: string,
  vaultRoot: string,
  markerId: string
): Promise<boolean> {
  if (!isPathInsideRoot(filePath, vaultRoot)) return false;
  return withSidecarRmwLock(filePath, async () => {
    const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
    if (!existing) return false;
    existing.markers = (existing.markers || []).filter((m) => m.id !== markerId);
    await writeSidecarMeta(filePath, existing);
    return true;
  });
}

export async function trimVaultRecordingToClip(params: {
  vaultRoot: string;
  ffmpeg: FfmpegStatus;
  filePath: string;
  startSec: number;
  endSec: number;
  label?: string;
  deleteOriginal?: boolean;
  frameAccurate?: boolean;
  generateStoryboard?: boolean;
}): Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }> {
  const {
    vaultRoot,
    ffmpeg,
    filePath,
    startSec,
    endSec,
    label,
    deleteOriginal,
    frameAccurate = false,
  } = params;
  if (!isPathInsideRoot(filePath, vaultRoot) || !fsSync.existsSync(filePath)) {
    return { ok: false, error: 'Source recording not found in Vault.' };
  }
  if (!ffmpeg.available) {
    return { ok: false, error: 'FFmpeg is required to export clips.' };
  }
  if (endSec <= startSec + 0.4) {
    return { ok: false, error: 'Clip duration must be at least 0.5 seconds.' };
  }

  const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
  const username = existing?.username || path.basename(path.dirname(path.dirname(filePath)));
  const dirs = getModelVaultDirs(vaultRoot, username);
  await fs.mkdir(dirs.clipsDir, { recursive: true });

  const tsSlug = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  const labelSlug = label
    ? '_' + label.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28)
    : '';
  const destPath = resolveUniqueMp4Path(dirs.clipsDir, `${tsSlug}_clip`, labelSlug);
  const clipFileName = path.basename(destPath);

  const trimRes = await trimMp4Clip(
    ffmpeg,
    filePath,
    startSec,
    endSec,
    destPath,
    frameAccurate
  );
  if (!trimRes.ok) {
    return { ok: false, error: trimRes.error || 'Clip export failed.' };
  }

  const probe = await probeMediaFile(ffmpeg, destPath);
  const storyboardName = `${clipFileName}.strip.jpg`;
  const storyboardPath = path.join(dirs.storyboardsDir, storyboardName);
  let hasStoryboard = false;
  if (params.generateStoryboard !== false) {
    hasStoryboard = await generateStoryboardStrip(
      ffmpeg,
      destPath,
      probe.durationSec,
      storyboardPath
    );
  }

  const clipMeta: RecordingSidecarMeta = {
    id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    username,
    createdAt: new Date().toISOString(),
    isClip: true,
    isRecovered: false,
    isStarred: false,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    hasAudio: probe.hasAudio,
    sizeBytes: probe.sizeBytes,
    storyboardFileName: hasStoryboard ? storyboardName : undefined,
    storyboardVersion: hasStoryboard ? STORYBOARD_FORMAT_VERSION : undefined,
    markers: [],
  };
  await writeSidecarMeta(destPath, clipMeta);

  if (deleteOriginal) {
    await deleteVaultMediaFile(filePath, vaultRoot);
  }

  return {
    ok: true,
    clip: {
      id: clipMeta.id,
      username,
      fileName: clipFileName,
      filePath: destPath,
      mediaUrl: buildVaultMediaUrl(destPath),
      createdAt: clipMeta.createdAt,
      durationSec: probe.durationSec,
      sizeBytes: probe.sizeBytes,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      isClip: true,
      isRecovered: false,
      isStarred: false,
      storyboardUrl: hasStoryboard ? buildVaultMediaUrl(storyboardPath) : undefined,
      markers: [],
    },
  };
}

export async function deleteVaultMediaFile(
  filePath: string,
  vaultRoot: string
): Promise<boolean> {
  if (!isPathInsideRoot(filePath, vaultRoot)) return false;
  try {
    const meta = await readSidecarMeta<RecordingSidecarMeta>(filePath);

    // Always delete the media file first (retrying briefly for Windows EBUSY/EPERM locks).
    // Never delete sidecars or storyboards if the main media file cannot be deleted.
    if (fsSync.existsSync(filePath)) {
      let unlinked = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await fs.unlink(filePath);
          unlinked = true;
          break;
        } catch (err: unknown) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === 'ENOENT') {
            unlinked = true;
            break;
          }
          if ((code === 'EBUSY' || code === 'EPERM') && attempt < 4) {
            await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
            continue;
          }
          return false;
        }
      }
      if (!unlinked || fsSync.existsSync(filePath)) {
        return false;
      }
    }

    if (meta?.storyboardFileName) {
      const username = meta.username || path.basename(path.dirname(path.dirname(filePath)));
      const dirs = getModelVaultDirs(vaultRoot, username);
      const sbPath = path.join(dirs.storyboardsDir, meta.storyboardFileName);
      if (isPathInsideRoot(sbPath, vaultRoot)) {
        await fs.unlink(sbPath).catch(() => {});
      }
    }
    await fs.unlink(getSidecarPath(filePath)).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export { sortAutoPruneCandidates };

export async function pruneOldestUnstarredRecordings(
  vaultRoot: string,
  bytesNeeded: number
): Promise<number> {
  const overview = await listVaultOverview(vaultRoot, new Map());
  const candidates = sortAutoPruneCandidates(overview.recordings);

  let freed = 0;
  for (const item of candidates) {
    if (freed >= bytesNeeded) break;
    const ok = await deleteVaultMediaFile(item.filePath, vaultRoot);
    if (ok) {
      freed += item.sizeBytes;
      diagLog.info('vault', 'Auto-pruned recording to reclaim disk space', {
        username: item.username,
        fileName: item.fileName,
        isClip: item.isClip,
        backedUpToCloud: Boolean(item.backedUpToCloud),
        sizeBytes: item.sizeBytes,
      });
    }
  }
  return freed;
}

export function sanitizeEditableClipName(rawName: string): string {
  const stripped = String(rawName || '')
    .trim()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.slice(0, 96);
}

export async function renameVaultClipFile(
  filePath: string,
  vaultRoot: string,
  newName: string
): Promise<RenameVaultItemResult> {
  if (!isPathInsideRoot(filePath, vaultRoot) || !fsSync.existsSync(filePath)) {
    return { ok: false, error: 'Video file was not found in Vault.' };
  }
  const cleanBase = sanitizeEditableClipName(newName);
  if (!cleanBase) {
    return { ok: false, error: 'Enter a valid video name.' };
  }

  const ext = path.extname(filePath) || '.mp4';
  const dir = path.dirname(filePath);
  const nextFileName = `${cleanBase}${ext}`;
  const nextPath = path.join(dir, nextFileName);

  if (!isPathInsideRoot(nextPath, vaultRoot)) {
    return { ok: false, error: 'Invalid target filename.' };
  }
  if (path.resolve(nextPath).toLowerCase() === path.resolve(filePath).toLowerCase()) {
    // Allow case-only rename on Windows via exact check
    if (path.basename(filePath) === nextFileName) {
      return {
        ok: true,
        fileName: nextFileName,
        filePath,
        mediaUrl: buildVaultMediaUrl(filePath),
      };
    }
  } else if (fsSync.existsSync(nextPath)) {
    return {
      ok: false,
      error: `A file named "${nextFileName}" already exists in this folder.`,
    };
  }

  try {
    await fs.rename(filePath, nextPath);
    const oldMetaPath = getSidecarPath(filePath);
    const newMetaPath = getSidecarPath(nextPath);
    if (fsSync.existsSync(oldMetaPath)) {
      if (fsSync.existsSync(newMetaPath) && oldMetaPath.toLowerCase() !== newMetaPath.toLowerCase()) {
        await fs.rm(newMetaPath, { force: true }).catch(() => {});
      }
      await fs.rename(oldMetaPath, newMetaPath);
    }
    const existingMeta = await readSidecarMeta<RecordingSidecarMeta>(nextPath);
    if (existingMeta?.storyboardFileName) {
      const username =
        existingMeta.username || path.basename(path.dirname(path.dirname(nextPath)));
      const dirs = getModelVaultDirs(vaultRoot, username);
      const oldSbPath = path.join(dirs.storyboardsDir, existingMeta.storyboardFileName);
      const nextSbName = `${nextFileName}.strip.jpg`;
      const nextSbPath = path.join(dirs.storyboardsDir, nextSbName);
      if (
        fsSync.existsSync(oldSbPath) &&
        isPathInsideRoot(oldSbPath, vaultRoot) &&
        isPathInsideRoot(nextSbPath, vaultRoot)
      ) {
        if (fsSync.existsSync(nextSbPath) && oldSbPath.toLowerCase() !== nextSbPath.toLowerCase()) {
          await fs.rm(nextSbPath, { force: true }).catch(() => {});
        }
        try {
          await fs.rename(oldSbPath, nextSbPath);
          await writeSidecarMeta(nextPath, {
            ...existingMeta,
            storyboardFileName: nextSbName,
          });
        } catch {
          // Keep original storyboardFileName if storyboard rename could not complete
        }
      }
    }
    return {
      ok: true,
      fileName: nextFileName,
      filePath: nextPath,
      mediaUrl: buildVaultMediaUrl(nextPath),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Rename failed.',
    };
  }
}

export async function downloadExternalVodToVault(params: {
  vaultRoot: string;
  ffmpeg: FfmpegStatus;
  username: string;
  urlOrPath: string;
  title?: string;
  headers?: Record<string, string>;
  generateStoryboard?: boolean;
}): Promise<{ ok: boolean; item?: VaultRecordingItem; error?: string }> {
  const { vaultRoot, ffmpeg, username, urlOrPath, title, headers } = params;
  const safeUser = sanitizeVaultSegment(username);
  const dirs = getModelVaultDirs(vaultRoot, safeUser);
  await fs.mkdir(dirs.recordingsDir, { recursive: true });

  const tsSlug = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  const titleSlug = title
    ? '_' + sanitizeEditableClipName(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)
    : '';
  const destPath = resolveUniqueMp4Path(dirs.recordingsDir, `${tsSlug}_vod`, titleSlug);
  const destFileName = path.basename(destPath);

  // Local path copy option
  if (!/^https?:\/\//i.test(urlOrPath)) {
    let cleanedLocal = urlOrPath.trim();
    if (
      (cleanedLocal.startsWith('"') && cleanedLocal.endsWith('"')) ||
      (cleanedLocal.startsWith("'") && cleanedLocal.endsWith("'"))
    ) {
      cleanedLocal = cleanedLocal.slice(1, -1).trim();
    }
    if (/^file:\/\//i.test(cleanedLocal)) {
      try {
        cleanedLocal = new URL(cleanedLocal).pathname;
        if (/^\/[a-zA-Z]:/.test(cleanedLocal)) cleanedLocal = cleanedLocal.slice(1);
        cleanedLocal = decodeURIComponent(cleanedLocal);
      } catch {
        // keep cleanedLocal as-is
      }
    }
    const resolvedLocal = path.resolve(cleanedLocal);
    if (!fsSync.existsSync(resolvedLocal)) {
      return { ok: false, error: 'Local file does not exist.' };
    }
    const ext = path.extname(resolvedLocal).toLowerCase();
    const supportedVaultExts = new Set(['.mp4', '.mkv', '.webm']);
    const targetExt = supportedVaultExts.has(ext) ? ext : '.mp4';
    const copyDest = resolveUniqueMp4Path(dirs.recordingsDir, `${tsSlug}_vod`, titleSlug, targetExt);
    const copyName = path.basename(copyDest);

    if (supportedVaultExts.has(ext)) {
      await fs.copyFile(resolvedLocal, copyDest);
    } else if (ffmpeg.available && ffmpeg.ffmpegPath) {
      const remuxRes = await runFfmpegCommand(
        ffmpeg.ffmpegPath,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'warning',
          '-i',
          resolvedLocal,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          copyDest,
        ],
        600_000
      );
      if (!remuxRes.ok || !fsSync.existsSync(copyDest)) {
        const transcodeRes = await runFfmpegCommand(
          ffmpeg.ffmpegPath,
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'warning',
            '-i',
            resolvedLocal,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '20',
            '-c:a',
            'aac',
            '-b:a',
            '160k',
            '-movflags',
            '+faststart',
            copyDest,
          ],
          900_000
        );
        if (!transcodeRes.ok || !fsSync.existsSync(copyDest)) {
          await fs.unlink(copyDest).catch(() => {});
          return {
            ok: false,
            error: transcodeRes.stderr || `Could not convert local ${ext || 'video'} file into MP4.`,
          };
        }
      }
    } else {
      return {
        ok: false,
        error: `FFmpeg is required to import ${ext || 'non-MP4'} local video files into Vault.`,
      };
    }
    const probe = ffmpeg.available
      ? await probeMediaFile(ffmpeg, copyDest)
      : { durationSec: 0, hasAudio: true, sizeBytes: (await fs.stat(copyDest)).size };
    const storyboardName = `${copyName}.strip.jpg`;
    const storyboardPath = path.join(dirs.storyboardsDir, storyboardName);
    const hasStoryboard =
      ffmpeg.available && params.generateStoryboard !== false
        ? await generateStoryboardStrip(ffmpeg, copyDest, probe.durationSec, storyboardPath)
        : false;
    const meta: RecordingSidecarMeta = {
      id: `vod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      username: safeUser,
      createdAt: new Date().toISOString(),
      isClip: false,
      isRecovered: false,
      isStarred: false,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      sizeBytes: probe.sizeBytes,
      storyboardFileName: hasStoryboard ? storyboardName : undefined,
      storyboardVersion: hasStoryboard ? STORYBOARD_FORMAT_VERSION : undefined,
      markers: [],
      sourceShowType: 'external_vod',
    };
    await writeSidecarMeta(copyDest, meta);
    return {
      ok: true,
      item: {
        id: meta.id,
        username: safeUser,
        fileName: copyName,
        filePath: copyDest,
        mediaUrl: buildVaultMediaUrl(copyDest),
        createdAt: meta.createdAt,
        durationSec: probe.durationSec,
        sizeBytes: probe.sizeBytes,
        width: probe.width,
        height: probe.height,
        hasAudio: probe.hasAudio,
        isClip: false,
        isRecovered: false,
        isStarred: false,
        storyboardUrl: hasStoryboard ? buildVaultMediaUrl(storyboardPath) : undefined,
        markers: [],
        sourceShowType: 'external_vod',
      },
    };
  }

  if (!ffmpeg.available || !ffmpeg.ffmpegPath) {
    return { ok: false, error: 'FFmpeg is required to download online streams to Vault.' };
  }

  const hdrLines = Object.entries(headers || {})
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}: ${v}`)
    .join('\r\n');
  const ffmpegHeaders = hdrLines ? `${hdrLines}\r\n` : '';
  const ua = headers?.['User-Agent'] || STREAM_BROWSER_UA;

  const buildDownloadArgs = (permissiveArgs: string[], withBsf: boolean): string[] => [
    '-y',
    '-hide_banner',
    '-loglevel',
    'warning',
    ...permissiveArgs,
    '-user_agent',
    ua,
    ...(ffmpegHeaders ? ['-headers', ffmpegHeaders] : []),
    '-rw_timeout',
    '20000000',
    '-i',
    urlOrPath,
    '-c',
    'copy',
    ...(withBsf ? ['-bsf:a', 'aac_adtstoasc'] : []),
    '-avoid_negative_ts',
    'make_zero',
    '-movflags',
    '+faststart',
    destPath,
  ];

  let res = await runFfmpegCommand(
    ffmpeg.ffmpegPath,
    buildDownloadArgs(HLS_FFMPEG_PERMISSIVE_ARGS, true),
    1_800_000
  );
  if (!res.ok && /Unrecognized option|Option not found/i.test(res.stderr)) {
    res = await runFfmpegCommand(
      ffmpeg.ffmpegPath,
      buildDownloadArgs(HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, true),
      1_800_000
    );
  }
  if (!res.ok || !fsSync.existsSync(destPath)) {
    res = await runFfmpegCommand(
      ffmpeg.ffmpegPath,
      buildDownloadArgs(HLS_FFMPEG_PERMISSIVE_ARGS, false),
      1_800_000
    );
  }
  if (!res.ok && /Unrecognized option|Option not found/i.test(res.stderr)) {
    res = await runFfmpegCommand(
      ffmpeg.ffmpegPath,
      buildDownloadArgs(HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, false),
      1_800_000
    );
  }
  if (!res.ok || !fsSync.existsSync(destPath)) {
    await fs.unlink(destPath).catch(() => {});
    return { ok: false, error: res.stderr || 'Failed to download stream.' };
  }

  const probe = await probeMediaFile(ffmpeg, destPath);
  const storyboardName = `${destFileName}.strip.jpg`;
  const storyboardPath = path.join(dirs.storyboardsDir, storyboardName);
  const hasStoryboard =
    params.generateStoryboard !== false
      ? await generateStoryboardStrip(ffmpeg, destPath, probe.durationSec, storyboardPath)
      : false;

  const meta: RecordingSidecarMeta = {
    id: `vod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    username: safeUser,
    createdAt: new Date().toISOString(),
    isClip: false,
    isRecovered: false,
    isStarred: false,
    durationSec: probe.durationSec,
    width: probe.width,
    height: probe.height,
    hasAudio: probe.hasAudio,
    sizeBytes: probe.sizeBytes,
    storyboardFileName: hasStoryboard ? storyboardName : undefined,
    storyboardVersion: hasStoryboard ? STORYBOARD_FORMAT_VERSION : undefined,
    markers: [],
    sourceShowType: 'external_vod',
  };
  await writeSidecarMeta(destPath, meta);

  return {
    ok: true,
    item: {
      id: meta.id,
      username: safeUser,
      fileName: destFileName,
      filePath: destPath,
      mediaUrl: buildVaultMediaUrl(destPath),
      createdAt: meta.createdAt,
      durationSec: probe.durationSec,
      sizeBytes: probe.sizeBytes,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      isClip: false,
      isRecovered: false,
      isStarred: false,
      storyboardUrl: hasStoryboard ? buildVaultMediaUrl(storyboardPath) : undefined,
      markers: [],
      sourceShowType: 'external_vod',
    },
  };
}

const attemptedBackfillFailures = new Map<string, number>();
const completedBackfillPaths = new Set<string>();
let backfillRunning = false;

/**
 * Generates missing storyboards & repairs legacy/stretched (>480p or non-16:9)
 * storyboards silently in the background.
 */
export async function backfillMissingVaultStoryboards(params: {
  vaultRoot: string;
  ffmpeg: FfmpegStatus;
  onUpdated: (generatedCount: number) => void;
}): Promise<void> {
  if (backfillRunning || !params.ffmpeg.available) return;
  backfillRunning = true;
  try {
    const overview = await listVaultOverview(params.vaultRoot, new Map());
    const candidates = overview.recordings.filter(
      (r) =>
        !completedBackfillPaths.has(r.filePath) &&
        (attemptedBackfillFailures.get(r.filePath) ?? 0) < 2
    );
    if (candidates.length === 0) return;

    let generated = 0;
    for (const item of candidates) {
      if (!fsSync.existsSync(item.filePath)) {
        completedBackfillPaths.add(item.filePath);
        continue;
      }
      const existing = await readSidecarMeta<RecordingSidecarMeta>(item.filePath);
      const dirs = getModelVaultDirs(params.vaultRoot, item.username);
      const sbName = existing?.storyboardFileName || `${item.fileName}.strip.jpg`;
      const sbPath = path.join(dirs.storyboardsDir, sbName);
      const hasFile = fsSync.existsSync(sbPath);

      let needsRegenerate = !hasFile || !item.storyboardUrl;
      if (!needsRegenerate && existing?.storyboardVersion !== STORYBOARD_FORMAT_VERSION) {
        const dims = await readJpegDimensions(sbPath);
        const dur = item.durationSec || existing?.durationSec || 0;
        const expectedCols = getStoryboardTileCount(dur);
        const isCurrentStrip =
          dims &&
          ((dims.width === expectedCols * 320 && dims.height === 180) ||
            (dur < 3 && dims.width === 640 && dims.height === 360));
        if (!isCurrentStrip) {
          needsRegenerate = true;
        }
      }

      if (!needsRegenerate) {
        completedBackfillPaths.add(item.filePath);
        if (existing && existing.storyboardVersion !== STORYBOARD_FORMAT_VERSION) {
          await withSidecarRmwLock(item.filePath, async () => {
            const latestExisting = await readSidecarMeta<RecordingSidecarMeta>(item.filePath);
            if (fsSync.existsSync(item.filePath)) {
              await writeSidecarMeta(item.filePath, {
                ...(latestExisting || existing),
                storyboardVersion: STORYBOARD_FORMAT_VERSION,
              });
            }
          });
        }
        continue;
      }

      await fs.mkdir(dirs.storyboardsDir, { recursive: true });
      const probe =
        item.durationSec > 0
          ? {
              durationSec: item.durationSec,
              width: item.width,
              height: item.height,
              hasAudio: item.hasAudio,
              sizeBytes: item.sizeBytes,
            }
          : await probeMediaFile(params.ffmpeg, item.filePath);

      const ok = await generateStoryboardStrip(
        params.ffmpeg,
        item.filePath,
        probe.durationSec,
        sbPath
      );
      // Verify file was not deleted or renamed while FFmpeg ran
      if (!fsSync.existsSync(item.filePath)) {
        if (ok) {
          await fs.unlink(sbPath).catch(() => {});
        }
        completedBackfillPaths.add(item.filePath);
        continue;
      }
      if (ok) {
        completedBackfillPaths.add(item.filePath);
        attemptedBackfillFailures.delete(item.filePath);
        const latestExisting = await readSidecarMeta<RecordingSidecarMeta>(item.filePath);
        const nextMeta: RecordingSidecarMeta = {
          ...(latestExisting || existing || {}),
          id: latestExisting?.id || existing?.id || item.id,
          username: latestExisting?.username || existing?.username || item.username,
          createdAt: latestExisting?.createdAt || existing?.createdAt || item.createdAt,
          isClip: latestExisting?.isClip ?? existing?.isClip ?? item.isClip,
          isRecovered: latestExisting?.isRecovered ?? existing?.isRecovered ?? item.isRecovered,
          isStarred: latestExisting?.isStarred ?? existing?.isStarred ?? item.isStarred,
          durationSec: probe.durationSec || latestExisting?.durationSec || existing?.durationSec,
          width: probe.width ?? latestExisting?.width ?? existing?.width,
          height: probe.height ?? latestExisting?.height ?? existing?.height,
          hasAudio: probe.hasAudio ?? latestExisting?.hasAudio ?? existing?.hasAudio,
          sizeBytes: probe.sizeBytes || latestExisting?.sizeBytes || existing?.sizeBytes,
          storyboardFileName: sbName,
          storyboardVersion: STORYBOARD_FORMAT_VERSION,
          markers: latestExisting?.markers ?? existing?.markers ?? item.markers ?? [],
          viewerPeak: latestExisting?.viewerPeak ?? existing?.viewerPeak,
          viewerTimeline: latestExisting?.viewerTimeline ?? existing?.viewerTimeline,
          sourceShowType:
            latestExisting?.sourceShowType || existing?.sourceShowType || item.sourceShowType,
        };
        await writeSidecarMeta(item.filePath, nextMeta);
        generated += 1;
      } else {
        attemptedBackfillFailures.set(
          item.filePath,
          (attemptedBackfillFailures.get(item.filePath) ?? 0) + 1
        );
      }
    }

    if (generated > 0) {
      params.onUpdated(generated);
    }
  } finally {
    backfillRunning = false;
  }
}

let megaThumbQueue: Promise<void> = Promise.resolve();

const MEGA_THUMB_INSPECT_SCRIPT = `(() => {
  try {
    const errEl = document.querySelector('.error-txt, .link-unavailable, [class*="error-msg"]');
    const bodyText = (document.body?.innerText || '').toLowerCase();
    if (
      (errEl && getComputedStyle(errEl).display !== 'none' && (errEl.textContent || '').trim().length > 10) ||
      bodyText.includes('no longer available') ||
      bodyText.includes('decryption key') ||
      bodyText.includes('file could not be found')
    ) {
      return { status: 'error' };
    }

    const toJpegDataUrl = (source, sw, sh) => {
      const c = document.createElement('canvas');
      const scale = Math.min(1, 640 / sw);
      c.width = Math.max(160, Math.round(sw * scale));
      c.height = Math.max(90, Math.round(sh * scale));
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, c.width, c.height);
      const url = c.toDataURL('image/jpeg', 0.9);
      return url && url.length > 4000 ? url : null;
    };

    for (const v of Array.from(document.querySelectorAll('video'))) {
      if (v.readyState >= 2 && v.videoWidth >= 160 && v.videoHeight >= 90) {
        try {
          const dataUrl = toJpegDataUrl(v, v.videoWidth, v.videoHeight);
          if (dataUrl) return { status: 'ready', dataUrl };
        } catch {}
      }
    }

    for (const img of Array.from(document.querySelectorAll('img'))) {
      if (!img.complete || img.naturalWidth < 160 || img.naturalHeight < 90) continue;
      const rect = img.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) continue;
      try {
        const dataUrl = toJpegDataUrl(img, img.naturalWidth, img.naturalHeight);
        if (dataUrl) return { status: 'ready', dataUrl };
      } catch {
        return { status: 'capture' };
      }
    }

    const spinner = document.querySelector('.loading-spinner, .spinner, #loading, [class*="loading-"]');
    const spinnerVisible = Boolean(
      spinner &&
        getComputedStyle(spinner).display !== 'none' &&
        getComputedStyle(spinner).visibility !== 'hidden' &&
        getComputedStyle(spinner).opacity !== '0'
    );
    if (!spinnerVisible) {
      const bigCanvas = Array.from(document.querySelectorAll('canvas')).find((cv) => {
        const r = cv.getBoundingClientRect();
        return r.width >= 200 && r.height >= 120;
      });
      if (bigCanvas) {
        try {
          const dataUrl = bigCanvas.toDataURL('image/jpeg', 0.9);
          if (dataUrl && dataUrl.length > 4000) return { status: 'ready', dataUrl };
        } catch {
          return { status: 'capture' };
        }
      }
      const bgPreview = Array.from(
        document.querySelectorAll('.poster, [class*="poster"], [class*="thumb"], [class*="preview"], video, .video-player, #video, .play-video-button, [class*="player"]')
      ).find((el) => {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width >= 200 && r.height >= 120;
      });
      if (bgPreview) {
        return { status: 'capture' };
      }
    }
    return { status: 'pending' };
  } catch {
    return { status: 'pending' };
  }
})()`;

/**
 * Loads a Mega.nz embed URL inside a serialized, muted offscreen BrowserWindow
 * so Mega's client-side JS decrypts the preview poster/frame into a cached JPEG.
 */
function captureMegaEmbedThumbnail(
  embedUrl: string,
  destPath: string
): Promise<boolean> {
  const runCapture = async (): Promise<boolean> => {
    let win: BrowserWindow | null = null;
    try {
      const ses = session.fromPartition('persist:live-preview');
      win = new BrowserWindow({
        show: false,
        width: 640,
        height: 360,
        backgroundColor: '#000000',
        webPreferences: {
          session: ses,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      win.webContents.setAudioMuted(true);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

      let mainLoadFailed = false;
      win.webContents.on(
        'did-fail-load',
        (_ev, errorCode, _desc, _url, isMainFrame) => {
          if (errorCode !== -3 && isMainFrame) {
            mainLoadFailed = true;
          }
        }
      );

      await win.loadURL(embedUrl, { userAgent: STREAM_BROWSER_UA });

      const deadline = Date.now() + 13_000;
      let captureCandidateSince = 0;

      while (Date.now() < deadline && !mainLoadFailed && !win.isDestroyed()) {
        const res = (await win.webContents
          .executeJavaScript(MEGA_THUMB_INSPECT_SCRIPT)
          .catch(() => ({ status: 'pending' }))) as {
          status?: string;
          dataUrl?: string;
        };

        if (res?.status === 'error') {
          return false;
        }
        if (res?.status === 'ready' && res.dataUrl) {
          const b64 = res.dataUrl.split(',')[1];
          if (b64) {
            const buf = Buffer.from(b64, 'base64');
            if (buf.length > 2048) {
              await fs.writeFile(destPath, buf);
              return true;
            }
          }
        }
        if (res?.status === 'capture') {
          if (captureCandidateSince === 0) {
            captureCandidateSince = Date.now();
          } else if (Date.now() - captureCandidateSince >= 1500) {
            const shot = await win.webContents.capturePage();
            const jpg = shot.toJPEG(90);
            if (jpg.length > 2500) {
              await fs.writeFile(destPath, jpg);
              return true;
            }
            captureCandidateSince = Date.now();
          }
        }

        await new Promise((r) => setTimeout(r, 400));
      }

      if (!mainLoadFailed && !win.isDestroyed() && captureCandidateSince > 0) {
        const shot = await win.webContents.capturePage();
        const jpg = shot.toJPEG(90);
        if (jpg.length > 2500) {
          await fs.writeFile(destPath, jpg);
          return true;
        }
      }
      return false;
    } catch {
      return false;
    } finally {
      if (win && !win.isDestroyed()) {
        win.destroy();
      }
    }
  };

  const job = megaThumbQueue.then(runCapture, runCapture);
  megaThumbQueue = job.then(
    () => undefined,
    () => undefined
  );
  return job;
}

export async function pullExternalVodThumbnail(params: {
  vaultRoot: string;
  ffmpeg: FfmpegStatus;
  username: string;
  entryId: string;
  urlOrPath: string;
}): Promise<ExternalVodThumbnailResult> {
  const cleanUser = sanitizeVaultSegment(params.username);
  const dirs = getModelVaultDirs(params.vaultRoot, cleanUser);
  await fs.mkdir(dirs.storyboardsDir, { recursive: true });

  const keyHash = crypto
    .createHash('md5')
    .update(`${params.entryId}|${params.urlOrPath}`)
    .digest('hex')
    .slice(0, 14);
  const destPath = path.join(dirs.storyboardsDir, `vodthumb_${keyHash}.jpg`);

  if (fsSync.existsSync(destPath)) {
    const st = await fs.stat(destPath).catch(() => null);
    if (st && st.size > 1024) {
      return { ok: true, mediaUrl: buildVaultMediaUrl(destPath) };
    }
  }

  const raw = String(params.urlOrPath || '').trim();
  if (!/^https?:\/\//i.test(raw)) {
    // Local file path
    const cleanedPath = raw.replace(/^["']|["']$/g, '').trim();
    const resolved = path.resolve(cleanedPath);
    if (!fsSync.existsSync(resolved)) {
      return { ok: false, error: 'Local file not found.' };
    }
    if (!params.ffmpeg.available) {
      return { ok: false, error: 'FFmpeg unavailable.' };
    }
    const ok = await captureSingleFrameFromMedia(params.ffmpeg, resolved, destPath);
    return ok && fsSync.existsSync(destPath)
      ? { ok: true, mediaUrl: buildVaultMediaUrl(destPath) }
      : { ok: false, error: 'Could not extract video frame.' };
  }

  // Mega links use client-side E2EE inside browser JS — extract poster/frame in muted offscreen BrowserWindow
  const megaEmbedUrl = normalizeMegaEmbedUrlMain(raw);
  if (megaEmbedUrl) {
    const ok = await captureMegaEmbedThumbnail(megaEmbedUrl, destPath);
    return ok && fsSync.existsSync(destPath)
      ? { ok: true, mediaUrl: buildVaultMediaUrl(destPath) }
      : { ok: false, error: 'Could not extract Mega.nz preview thumbnail.' };
  }

  // Online link: resolve stream & optional posterUrl first
  const resolved = await resolveExternalVodStream(raw);
  if (resolved.posterUrl) {
    try {
      const imgRes = await net.fetch(resolved.posterUrl, {
        headers: {
          'User-Agent': STREAM_BROWSER_UA,
          Referer: raw,
        },
        redirect: 'follow',
      });
      if (imgRes.ok) {
        const buf = Buffer.from(await imgRes.arrayBuffer());
        if (buf.length > 1024) {
          await fs.writeFile(destPath, buf);
          return { ok: true, mediaUrl: buildVaultMediaUrl(destPath) };
        }
      }
    } catch {
      // fall through to FFmpeg frame capture
    }
  }

  const targetStream = resolved.rawStreamUrl || (resolved.ok ? resolved.streamUrl : '');
  if (targetStream && params.ffmpeg.available) {
    const ok = await captureSingleFrameFromMedia(
      params.ffmpeg,
      targetStream,
      destPath,
      resolved.headers
    );
    if (ok && fsSync.existsSync(destPath)) {
      return { ok: true, mediaUrl: buildVaultMediaUrl(destPath) };
    }
  }

  return { ok: false, error: resolved.error || 'Could not pull thumbnail.' };
}

export async function runVaultHygieneSweep(
  vaultRoot: string,
  activeStagingPaths: Set<string> = new Set(),
  staleStagingAgeMs = 7 * 24 * 60 * 60 * 1000
): Promise<HygieneSweepResult> {
  const result = await runVaultHygieneSweepCore(vaultRoot, activeStagingPaths, staleStagingAgeMs);
  diagLog.info('vault', 'Completed Vault Hygiene Sweep', result);
  return result;
}

export async function deleteModelVaultFolder(
  username: string,
  vaultRoot: string
): Promise<{ deleted: boolean; freedBytes: number }> {
  const result = await deleteModelVaultFolderCore(username, vaultRoot);
  if (result.deleted) {
    diagLog.info('vault', 'Deleted model Vault folder after permanent trash prune', {
      username,
      freedBytes: result.freedBytes,
    });
  }
  return result;
}
