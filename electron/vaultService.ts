import { app } from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  generateStoryboardStrip,
  probeMediaFile,
  trimMp4Clip,
} from './ffmpegUtils';
import {
  FfmpegStatus,
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
  VaultSnapshotItem,
  ViewerTimelinePoint,
} from './types';

export interface RecordingSidecarMeta {
  id: string;
  username: string;
  createdAt: string;
  isClip: boolean;
  isRecovered: boolean;
  isStarred: boolean;
  durationSec?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
  sizeBytes?: number;
  storyboardFileName?: string;
  markers: VaultMarker[];
  viewerPeak?: number;
  viewerTimeline?: ViewerTimelinePoint[];
  sourceShowType?: string;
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

export function sanitizeVaultSegment(username: string): string {
  const clean = String(username || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '_');
  return clean || 'unknown_model';
}

export function buildVaultMediaUrl(filePath: string): string {
  return `local-media://vault?path=${encodeURIComponent(path.resolve(filePath))}`;
}

export function isPathInsideRoot(candidatePath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedChild = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedChild);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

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

export async function getVaultDiskStats(
  vaultRoot: string
): Promise<{ vaultBytesUsed: number; freeDiskBytes: number }> {
  await fs.mkdir(vaultRoot, { recursive: true });

  let freeDiskBytes = 0;
  try {
    const statFs = await fs.statfs(vaultRoot);
    freeDiskBytes = Number(statFs.bavail) * Number(statFs.bsize);
  } catch {
    freeDiskBytes = 0;
  }

  let vaultBytesUsed = 0;
  const walk = async (dir: string, depth = 0): Promise<void> => {
    if (depth > 5) return;
    let entries: fsSync.Dirent[] = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = await fs.stat(fullPath);
          vaultBytesUsed += st.size;
        } catch {
          // ignore race condition
        }
      }
    }
  };
  await walk(vaultRoot, 0);

  return { vaultBytesUsed, freeDiskBytes };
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

export async function writeSidecarMeta<T>(mediaFilePath: string, data: T): Promise<void> {
  const sidecarPath = getSidecarPath(mediaFilePath);
  await fs.mkdir(path.dirname(sidecarPath), { recursive: true });
  await fs.writeFile(sidecarPath, JSON.stringify(data, null, 2), 'utf8');
}

export async function listVaultOverview(
  vaultRoot: string,
  primaryThumbnailByUsername: Map<string, string>,
  filterUsername?: string
): Promise<VaultOverviewData> {
  const { vaultBytesUsed, freeDiskBytes } = await getVaultDiskStats(vaultRoot);
  const recordings: VaultRecordingItem[] = [];
  const snapshots: VaultSnapshotItem[] = [];

  let userFolders: fsSync.Dirent[] = [];
  try {
    userFolders = await fs.readdir(vaultRoot, { withFileTypes: true });
  } catch {
    userFolders = [];
  }

  const targetSafe = filterUsername ? sanitizeVaultSegment(filterUsername) : null;

  for (const folder of userFolders) {
    if (!folder.isDirectory()) continue;
    if (folder.name.startsWith('_') || folder.name.startsWith('.')) continue;
    if (targetSafe && folder.name !== targetSafe) continue;

    const username = folder.name;
    const dirs = getModelVaultDirs(vaultRoot, username);

    const scanVideos = async (dir: string, defaultClip: boolean) => {
      let files: fsSync.Dirent[] = [];
      try {
        files = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const file of files) {
        if (!file.isFile()) continue;
        const ext = path.extname(file.name).toLowerCase();
        if (ext !== '.mp4' && ext !== '.mkv' && ext !== '.webm') continue;

        const fullPath = path.join(dir, file.name);
        let st: fsSync.Stats;
        try {
          st = await fs.stat(fullPath);
        } catch {
          continue;
        }
        const meta = await readSidecarMeta<RecordingSidecarMeta>(fullPath);
        const storyboardPath = meta?.storyboardFileName
          ? path.join(dirs.storyboardsDir, meta.storyboardFileName)
          : undefined;
        const storyboardUrl =
          storyboardPath && fsSync.existsSync(storyboardPath)
            ? buildVaultMediaUrl(storyboardPath)
            : undefined;

        recordings.push({
          id: meta?.id || `rec_${crypto.createHash('md5').update(fullPath).digest('hex').slice(0, 12)}`,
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
          storyboardUrl,
          markers: Array.isArray(meta?.markers) ? meta!.markers : [],
          viewerPeak: meta?.viewerPeak,
          viewerTimeline: meta?.viewerTimeline,
          sourceShowType: meta?.sourceShowType,
        });
      }
    };

    await scanVideos(dirs.recordingsDir, false);
    await scanVideos(dirs.clipsDir, true);

    // Scan snapshots
    let snapFiles: fsSync.Dirent[] = [];
    try {
      snapFiles = await fs.readdir(dirs.snapshotsDir, { withFileTypes: true });
    } catch {
      snapFiles = [];
    }

    const currentPrimary = primaryThumbnailByUsername.get(username) || '';
    for (const file of snapFiles) {
      if (!file.isFile()) continue;
      const ext = path.extname(file.name).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) continue;

      const fullPath = path.join(dirs.snapshotsDir, file.name);
      let st: fsSync.Stats;
      try {
        st = await fs.stat(fullPath);
      } catch {
        continue;
      }
      const meta = await readSidecarMeta<SnapshotSidecarMeta>(fullPath);
      const mediaUrl = buildVaultMediaUrl(fullPath);

      snapshots.push({
        id: meta?.id || `snap_${crypto.createHash('md5').update(fullPath).digest('hex').slice(0, 12)}`,
        username,
        fileName: file.name,
        filePath: fullPath,
        mediaUrl,
        createdAt: meta?.createdAt || st.birthtime.toISOString(),
        sizeBytes: st.size,
        isStarred: Boolean(meta?.isStarred),
        isPrimary: Boolean(
          currentPrimary &&
            (currentPrimary === mediaUrl ||
              decodeURIComponent(currentPrimary).includes(path.resolve(fullPath)))
        ),
        source: meta?.source || 'auto',
      });
    }
  }

  recordings.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  snapshots.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  return {
    vaultFolder: vaultRoot,
    vaultBytesUsed,
    freeDiskBytes,
    recordings,
    snapshots,
  };
}

export async function toggleVaultItemStar(
  filePath: string,
  vaultRoot: string,
  kind: 'recording' | 'snapshot'
): Promise<boolean> {
  if (!isPathInsideRoot(filePath, vaultRoot)) return false;
  if (!fsSync.existsSync(filePath)) return false;

  if (kind === 'recording') {
    const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
    const nextStar = !(existing?.isStarred ?? false);
    const username = path.basename(path.dirname(path.dirname(filePath)));
    const st = await fs.stat(filePath);
    await writeSidecarMeta<RecordingSidecarMeta>(filePath, {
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
}

export async function addManualMarkerToRecording(
  filePath: string,
  vaultRoot: string,
  offsetSec: number,
  label: string
): Promise<VaultMarker | null> {
  if (!isPathInsideRoot(filePath, vaultRoot) || !fsSync.existsSync(filePath)) {
    return null;
  }
  const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
  const username = path.basename(path.dirname(path.dirname(filePath)));
  const st = await fs.stat(filePath);
  const marker: VaultMarker = {
    id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    offsetSec: Math.max(0, Math.round(offsetSec * 10) / 10),
    label: label.trim() || 'Bookmark',
    kind: 'manual',
    createdAt: new Date().toISOString(),
  };
  const nextMarkers = [...(existing?.markers ?? []), marker].sort(
    (a, b) => a.offsetSec - b.offsetSec
  );
  await writeSidecarMeta<RecordingSidecarMeta>(filePath, {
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
    markers: nextMarkers,
    viewerPeak: existing?.viewerPeak,
    viewerTimeline: existing?.viewerTimeline,
    sourceShowType: existing?.sourceShowType,
  });
  return marker;
}

export async function removeMarkerFromRecording(
  filePath: string,
  vaultRoot: string,
  markerId: string
): Promise<boolean> {
  if (!isPathInsideRoot(filePath, vaultRoot)) return false;
  const existing = await readSidecarMeta<RecordingSidecarMeta>(filePath);
  if (!existing) return false;
  existing.markers = (existing.markers || []).filter((m) => m.id !== markerId);
  await writeSidecarMeta(filePath, existing);
  return true;
}

export async function trimVaultRecordingToClip(params: {
  vaultRoot: string;
  ffmpeg: FfmpegStatus;
  filePath: string;
  startSec: number;
  endSec: number;
  label?: string;
  deleteOriginal?: boolean;
  generateStoryboard?: boolean;
}): Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }> {
  const { vaultRoot, ffmpeg, filePath, startSec, endSec, label, deleteOriginal } = params;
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
  const clipFileName = `${tsSlug}_clip${labelSlug}.mp4`;
  const destPath = path.join(dirs.clipsDir, clipFileName);

  const trimRes = await trimMp4Clip(ffmpeg, filePath, startSec, endSec, destPath);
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
    if (meta?.storyboardFileName) {
      const username = meta.username || path.basename(path.dirname(path.dirname(filePath)));
      const dirs = getModelVaultDirs(vaultRoot, username);
      const sbPath = path.join(dirs.storyboardsDir, meta.storyboardFileName);
      if (isPathInsideRoot(sbPath, vaultRoot)) {
        await fs.unlink(sbPath).catch(() => {});
      }
    }
    await fs.unlink(filePath).catch(() => {});
    await fs.unlink(getSidecarPath(filePath)).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function pruneOldestUnstarredRecordings(
  vaultRoot: string,
  bytesNeeded: number
): Promise<number> {
  const overview = await listVaultOverview(vaultRoot, new Map());
  const candidates = overview.recordings
    .filter((r) => !r.isStarred)
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  let freed = 0;
  for (const item of candidates) {
    if (freed >= bytesNeeded) break;
    const ok = await deleteVaultMediaFile(item.filePath, vaultRoot);
    if (ok) {
      freed += item.sizeBytes;
    }
  }
  return freed;
}
