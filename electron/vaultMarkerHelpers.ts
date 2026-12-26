import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isPathInsideRoot } from './pathSafety';
import { VaultMarker, ViewerTimelinePoint } from './types';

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

export function getSidecarPath(mediaFilePath: string): string {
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

export function withSidecarRmwLock<T>(mediaFilePath: string, fn: () => Promise<T>): Promise<T> {
  return serializeWithQueueMap(sidecarRmwQueues, mediaFilePath, fn);
}

export async function writeSidecarMeta<T>(mediaFilePath: string, data: T): Promise<void> {
  return serializeWithQueueMap(sidecarWriteQueues, mediaFilePath, async () => {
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

export function sanitizeMarkerColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  const shortMatch = /^#([0-9A-Fa-f]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return undefined;
}

export async function addManualMarkerToRecording(
  filePath: string,
  vaultRoot: string,
  offsetSec: number,
  label: string,
  description?: string,
  endSec?: number,
  color?: string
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
    const cleanColor = sanitizeMarkerColor(color);
    const marker: VaultMarker = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      offsetSec: cleanStart,
      ...(cleanEnd !== undefined ? { endSec: cleanEnd } : {}),
      label: label.trim() || `Chapter ${(existing?.markers?.length ?? 0) + 1}`,
      ...(cleanDesc ? { description: cleanDesc } : {}),
      ...(cleanColor ? { color: cleanColor } : {}),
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
  endSec?: number | null,
  color?: string | null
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
        let nextColor = m.color;
        if (color === null) {
          nextColor = undefined;
        } else if (color !== undefined) {
          nextColor = sanitizeMarkerColor(color);
        }
        updated = {
          ...m,
          label: label.trim() || m.label,
          description: cleanDesc || undefined,
          offsetSec: nextStart,
          endSec: nextEnd,
          ...(nextColor ? { color: nextColor } : { color: undefined }),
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
