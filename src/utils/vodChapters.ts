import { VaultMarker } from '../types/models';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Sanitizes and sorts an array of VaultMarker chapter entries.
 */
export function sanitizeVodChaptersList(
  rawMarkers: unknown,
  fallbackIdPrefix = 'chap'
): VaultMarker[] {
  if (!Array.isArray(rawMarkers)) return [];
  const out: VaultMarker[] = [];
  const seenIds = new Set<string>();
  const nowIso = new Date().toISOString();

  for (let idx = 0; idx < rawMarkers.length; idx += 1) {
    const item = rawMarkers[idx];
    if (!isRecord(item)) continue;
    const rawOffset =
      typeof item.offsetSec === 'number' && Number.isFinite(item.offsetSec)
        ? Math.max(0, item.offsetSec)
        : typeof item.startSec === 'number' && Number.isFinite(item.startSec)
          ? Math.max(0, item.startSec)
          : NaN;
    if (!Number.isFinite(rawOffset)) continue;

    let endSec: number | undefined;
    if (typeof item.endSec === 'number' && Number.isFinite(item.endSec)) {
      const clampedEnd = Math.max(rawOffset, item.endSec);
      if (clampedEnd > rawOffset) {
        endSec = Number(clampedEnd.toFixed(2));
      }
    }

    let id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `${fallbackIdPrefix}_${idx}_${Math.round(rawOffset * 10)}`;
    if (seenIds.has(id)) {
      id = `${id}_${idx}`;
    }
    seenIds.add(id);

    const rawLabel =
      typeof item.label === 'string' && item.label.trim()
        ? item.label.trim()
        : typeof item.title === 'string' && item.title.trim()
          ? item.title.trim()
          : `Chapter ${out.length + 1}`;

    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : undefined;

    const viewers =
      typeof item.viewers === 'number' && Number.isFinite(item.viewers) && item.viewers >= 0
        ? Math.round(item.viewers)
        : undefined;

    out.push({
      id,
      offsetSec: Number(rawOffset.toFixed(2)),
      ...(endSec !== undefined ? { endSec } : {}),
      label: rawLabel.slice(0, 120),
      ...(description ? { description: description.slice(0, 400) } : {}),
      kind:
        item.kind === 'viewer_spike' ||
        item.kind === 'goal_change' ||
        item.kind === 'show_change'
          ? item.kind
          : 'manual',
      ...(viewers !== undefined ? { viewers } : {}),
      createdAt:
        typeof item.createdAt === 'string' && Number.isFinite(Date.parse(item.createdAt))
          ? item.createdAt
          : nowIso,
    });
  }

  return out.sort((a, b) => a.offsetSec - b.offsetSec);
}

/**
 * Parses a WatchPulse chapter datafile (.chapters.json, .meta.json, or raw VaultMarker[]).
 */
export function parseChapterDatafileJson(rawInput: unknown): {
  markers: VaultMarker[];
  sourceTitle?: string;
} {
  let parsed: unknown = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return { markers: [] };
    parsed = JSON.parse(trimmed);
  }
  if (Array.isArray(parsed)) {
    return { markers: sanitizeVodChaptersList(parsed) };
  }
  if (!isRecord(parsed)) {
    return { markers: [] };
  }
  const listCandidate = Array.isArray(parsed.markers)
    ? parsed.markers
    : Array.isArray(parsed.chapters)
      ? parsed.chapters
      : [];
  const sourceTitle =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim()
      : typeof parsed.fileName === 'string' && parsed.fileName.trim()
        ? parsed.fileName.trim()
        : undefined;
  return {
    markers: sanitizeVodChaptersList(listCandidate),
    sourceTitle,
  };
}

export function buildChapterDatafilePayload(params: {
  username: string;
  title: string;
  vodUrl?: string;
  markers: VaultMarker[];
}) {
  return {
    format: 'watchpulse-vod-chapters',
    version: 1,
    username: params.username,
    title: params.title,
    ...(params.vodUrl ? { vodUrl: params.vodUrl } : {}),
    exportedAt: new Date().toISOString(),
    markers: sanitizeVodChaptersList(params.markers),
  };
}
