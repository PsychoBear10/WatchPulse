import { VaultMarker, VaultMarkerKind } from '../types/models';

export const DEFAULT_USER_CHAPTER_COLOR = '#EC4899';
export const DEFAULT_VIEWER_SPIKE_COLOR = '#FBBF24';

export const SPIKE_COLOR_MAP: Record<
  'viewer_spike' | 'spike_surge' | 'spike_breakout' | 'spike_viral' | 'spike_peak' | 'spike_drop',
  string
> = {
  spike_surge: '#22D3EE',
  spike_breakout: '#FBBF24',
  spike_viral: '#F97316',
  spike_peak: '#10B981',
  spike_drop: '#818CF8',
  viewer_spike: '#FBBF24',
};

export const SPIKE_CATEGORY_META: Record<
  keyof typeof SPIKE_COLOR_MAP,
  { label: string; shortLabel: string; color: string }
> = {
  spike_surge: { label: 'Surge Spike', shortLabel: 'Surge', color: '#22D3EE' },
  spike_breakout: { label: 'Breakout Spike', shortLabel: 'Breakout', color: '#FBBF24' },
  spike_viral: { label: 'Mega Viral Spike', shortLabel: 'Viral', color: '#F97316' },
  spike_peak: { label: 'Session Peak', shortLabel: 'Peak', color: '#10B981' },
  spike_drop: { label: 'Fast Dropoff', shortLabel: 'Dropoff', color: '#818CF8' },
  viewer_spike: { label: 'Viewer Spike', shortLabel: 'Spike', color: '#FBBF24' },
};

/**
 * Curated user chapter color presets (shown only in Edit Chapter).
 * Intentionally excludes the 5 auto-spike bookmark colors (#22D3EE, #FBBF24, #F97316, #10B981, #818CF8);
 * users may still pick any color freely via the custom hex picker.
 */
export const CHAPTER_COLOR_PRESETS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#EC4899', label: 'Pink (Default)' },
  { hex: '#F43F5E', label: 'Rose' },
  { hex: '#D946EF', label: 'Fuchsia' },
  { hex: '#A855F7', label: 'Violet' },
  { hex: '#E2E8F0', label: 'Pearl Silver' },
];

export function isSpikeMarkerKind(
  kind?: VaultMarkerKind | string | null
): kind is keyof typeof SPIKE_COLOR_MAP {
  return (
    kind === 'viewer_spike' ||
    kind === 'spike_surge' ||
    kind === 'spike_breakout' ||
    kind === 'spike_viral' ||
    kind === 'spike_peak' ||
    kind === 'spike_drop'
  );
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Validates and normalizes a CSS 6-digit hex color string (#RRGGBB).
 */
export function sanitizeChapterColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  const shortMatch = /^#([0-9A-Fa-f]{3})$/.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return undefined;
}

/**
 * Resolves the display color for any timeline marker:
 * custom user hex color when specified, tier-specific color for viewer spikes, Pink for manual chapters.
 */
export function getChapterDisplayColor(
  marker: Pick<VaultMarker, 'kind' | 'color'>
): string {
  const custom = sanitizeChapterColor(marker.color);
  if (custom) return custom;
  if (isSpikeMarkerKind(marker.kind)) {
    return SPIKE_COLOR_MAP[marker.kind];
  }
  return DEFAULT_USER_CHAPTER_COLOR;
}

/**
 * Converts a #RRGGBB color into rgba(r, g, b, alpha) safely for timeline span bands and pills.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = sanitizeChapterColor(hex) || DEFAULT_USER_CHAPTER_COLOR;
  const r = Number.parseInt(clean.slice(1, 3), 16);
  const g = Number.parseInt(clean.slice(3, 5), 16);
  const b = Number.parseInt(clean.slice(5, 7), 16);
  const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
}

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

    const spikeDelta =
      typeof item.spikeDelta === 'number' && Number.isFinite(item.spikeDelta)
        ? Math.round(item.spikeDelta)
        : undefined;

    const spikePct =
      typeof item.spikePct === 'number' && Number.isFinite(item.spikePct)
        ? Math.round(item.spikePct)
        : undefined;

    const color = sanitizeChapterColor(item.color);

    const parsedKind: VaultMarkerKind =
      isSpikeMarkerKind(typeof item.kind === 'string' ? item.kind : '')
        ? (item.kind as VaultMarkerKind)
        : item.kind === 'goal_change' || item.kind === 'show_change'
          ? (item.kind as VaultMarkerKind)
          : 'manual';

    out.push({
      id,
      offsetSec: Number(rawOffset.toFixed(2)),
      ...(endSec !== undefined ? { endSec } : {}),
      label: rawLabel.slice(0, 120),
      ...(description ? { description: description.slice(0, 400) } : {}),
      kind: parsedKind,
      ...(color ? { color } : {}),
      ...(viewers !== undefined ? { viewers } : {}),
      ...(spikeDelta !== undefined ? { spikeDelta } : {}),
      ...(spikePct !== undefined ? { spikePct } : {}),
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
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { markers: [] };
    }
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
