import {
  ModelRecord,
  VaultMarker,
  ViewerHourlyBucket,
  ViewerTimelinePoint,
} from '../types/models';
import { getHourBucketKey } from './activityStats';
import { isSpikeMarkerKind } from './vodChapters';

const RETENTION_DAYS = 90;
const DAY_LABELS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const HOUR_BUCKET_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/;

export interface ModelViewerAnalytics {
  hasViewerData: boolean;
  avgViewers7d: number;
  avgViewers30d: number;
  dailyBaselineAvgViewers: number;
  viewerMomentumPct: number;
  viewerMomentumTone: 'surge' | 'cooling' | 'steady' | 'dormant';
  peakViewers30d: number;
  peakViewersAllTime: number;
  bestCrowdWindowLabel: string;
  bestCrowdAvgViewers: number;
  recentSpikeCount30d: number;
  spikesPerHour: number;
  viewerSamples30d: number;
}

export function pruneAndSanitizeHourlyViewers(
  raw: unknown,
  cutoffMs?: number
): Record<string, ViewerHourlyBucket> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, ViewerHourlyBucket> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!HOUR_BUCKET_RE.test(key) || !val || typeof val !== 'object' || Array.isArray(val)) {
      continue;
    }
    const parsedMs = Date.parse(`${key}:00:00`);
    if (!Number.isFinite(parsedMs)) continue;
    if (typeof cutoffMs === 'number' && parsedMs < cutoffMs) continue;
    const obj = val as Record<string, unknown>;
    const avg =
      typeof obj.avg === 'number' && Number.isFinite(obj.avg) && obj.avg >= 0
        ? Math.round(obj.avg)
        : 0;
    const peak =
      typeof obj.peak === 'number' && Number.isFinite(obj.peak) && obj.peak >= 0
        ? Math.max(avg, Math.round(obj.peak))
        : avg;
    const samples =
      typeof obj.samples === 'number' && Number.isFinite(obj.samples) && obj.samples > 0
        ? Math.min(10_000, Math.round(obj.samples))
        : 1;
    if (avg === 0 && peak === 0) continue;
    out[key] = { avg, peak, samples };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Records a single live viewer observation on a ModelRecord's rolling hourly buckets
 * and updates all-time viewer peak when exceeded.
 */
export function applyLiveViewerSampleToModel(
  model: ModelRecord,
  rawViewers: number | undefined,
  nowDate = new Date(),
  spikeDeltaIncrement = 0
): ModelRecord {
  const viewers =
    typeof rawViewers === 'number' && Number.isFinite(rawViewers) && rawViewers > 0
      ? Math.round(rawViewers)
      : 0;
  if (viewers <= 0 && spikeDeltaIncrement <= 0) return model;

  const bucketKey = getHourBucketKey(nowDate);
  const cutoffMs = nowDate.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const pruned = pruneAndSanitizeHourlyViewers(model.hourlyViewers, cutoffMs) ?? {};

  if (viewers > 0) {
    const prev = pruned[bucketKey];
    if (prev) {
      const nextSamples = Math.min(500, prev.samples + 1);
      const nextAvg = Math.round(
        (prev.avg * prev.samples + viewers) / (prev.samples + 1)
      );
      pruned[bucketKey] = {
        avg: nextAvg,
        peak: Math.max(prev.peak, viewers),
        samples: nextSamples,
      };
    } else {
      pruned[bucketKey] = {
        avg: viewers,
        peak: viewers,
        samples: 1,
      };
    }
  }

  const prevPeakAll = model.peakViewersAllTime ?? 0;
  const peakBroken = viewers > prevPeakAll;
  const nextSpikeCount =
    spikeDeltaIncrement > 0
      ? Math.max(0, (model.recentSpikeCount30d ?? 0) + spikeDeltaIncrement)
      : model.recentSpikeCount30d;

  return {
    ...model,
    hourlyViewers: Object.keys(pruned).length > 0 ? pruned : model.hourlyViewers,
    ...(viewers > 0 && peakBroken
      ? {
          peakViewersAllTime: viewers,
          peakViewersAt: nowDate.toISOString(),
        }
      : model.peakViewersAllTime !== undefined
        ? { peakViewersAllTime: model.peakViewersAllTime }
        : {}),
    ...(nextSpikeCount !== undefined ? { recentSpikeCount30d: nextSpikeCount } : {}),
  };
}

/**
 * Merges finished DVR session viewer peaks & auto-spike marker counts back into ModelRecord telemetry.
 */
export function applyDvrSessionTelemetryToModel(
  model: ModelRecord,
  params: { viewerPeak?: number; markers?: VaultMarker[]; finishedAtIso?: string }
): ModelRecord {
  const spikeMarkers = (params.markers ?? []).filter(
    (m) => isSpikeMarkerKind(m.kind) && m.kind !== 'spike_drop'
  );
  const peak =
    typeof params.viewerPeak === 'number' && Number.isFinite(params.viewerPeak) && params.viewerPeak > 0
      ? Math.round(params.viewerPeak)
      : 0;
  if (peak <= 0 && spikeMarkers.length === 0) return model;

  const prevPeak = model.peakViewersAllTime ?? 0;
  const nowIso = params.finishedAtIso || new Date().toISOString();
  const nextSpikeTotal = Math.max(0, (model.recentSpikeCount30d ?? 0) + spikeMarkers.length);

  return {
    ...model,
    ...(peak > prevPeak
      ? { peakViewersAllTime: peak, peakViewersAt: nowIso }
      : {}),
    ...(nextSpikeTotal > 0 ? { recentSpikeCount30d: nextSpikeTotal } : {}),
  };
}

function parseBucketLocalMs(key: string): { ms: number; dow: number; hour: number } | null {
  const m = HOUR_BUCKET_RE.exec(key);
  if (!m) return null;
  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    0,
    0,
    0
  );
  if (Number.isNaN(dt.getTime())) return null;
  return { ms: dt.getTime(), dow: dt.getDay(), hour: dt.getHours() };
}

/**
 * Computes Case File viewer KPIs (7d vs 30d audience momentum, peaks, best crowd hour, spike frequency).
 */
export function computeModelViewerAnalytics(
  model: ModelRecord,
  tracked30DayHours: number,
  nowMs = Date.now(),
  extraVaultSpikeCount = 0,
  extraVaultPeak = 0
): ModelViewerAnalytics {
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const cutoff7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const maxFutureMs = nowMs + 3_600_000;

  let sum7 = 0;
  let count7 = 0;
  let sumPrior = 0;
  let countPrior = 0;
  let sum30 = 0;
  let count30 = 0;
  let peak30d = extraVaultPeak > 0 ? Math.round(extraVaultPeak) : 0;
  const weekBuckets: Array<{ ms: number; avg: number; weight: number }> = [];

  const slotSum = new Map<string, { total: number; hits: number; dow: number; hour: number }>();

  if (model.hourlyViewers) {
    for (const [key, b] of Object.entries(model.hourlyViewers)) {
      if (!b || b.avg <= 0) continue;
      const parsed = parseBucketLocalMs(key);
      if (!parsed || parsed.ms < cutoff30dMs || parsed.ms > maxFutureMs) continue;

      const weight = Math.max(1, Math.min(20, b.samples || 1));
      sum30 += b.avg * weight;
      count30 += weight;
      if (b.peak > peak30d) peak30d = b.peak;

      if (parsed.ms >= cutoff7dMs) {
        sum7 += b.avg * weight;
        count7 += weight;
        weekBuckets.push({ ms: parsed.ms, avg: b.avg, weight });
      } else {
        sumPrior += b.avg * weight;
        countPrior += weight;
      }

      const slotKey = `${parsed.dow}_${parsed.hour}`;
      const existingSlot = slotSum.get(slotKey);
      if (existingSlot) {
        existingSlot.total += b.avg;
        existingSlot.hits += 1;
      } else {
        slotSum.set(slotKey, { total: b.avg, hits: 1, dow: parsed.dow, hour: parsed.hour });
      }
    }
  }

  const avgViewers7d = count7 > 0 ? Math.round(sum7 / count7) : 0;
  const dailyBaselineAvgViewers = countPrior > 0 ? Math.round(sumPrior / countPrior) : 0;
  const avgViewers30d = count30 > 0 ? Math.round(sum30 / count30) : avgViewers7d;
  const peakViewersAllTime = Math.max(model.peakViewersAllTime ?? 0, peak30d);

  let viewerMomentumPct = 0;
  let viewerMomentumTone: ModelViewerAnalytics['viewerMomentumTone'] = 'dormant';
  if (avgViewers7d > 0 && dailyBaselineAvgViewers > 0) {
    viewerMomentumPct = Math.round(
      ((avgViewers7d - dailyBaselineAvgViewers) / Math.max(1, dailyBaselineAvgViewers)) * 100
    );
    if (viewerMomentumPct >= 18) viewerMomentumTone = 'surge';
    else if (viewerMomentumPct <= -20) viewerMomentumTone = 'cooling';
    else viewerMomentumTone = 'steady';
  } else if (weekBuckets.length >= 2) {
    // Newcomer week-1 early velocity: compare recent half of active week buckets vs opening half
    weekBuckets.sort((a, b) => a.ms - b.ms);
    const mid = Math.floor(weekBuckets.length / 2);
    const early = weekBuckets.slice(0, mid);
    const late = weekBuckets.slice(mid);
    const earlyAvg =
      early.reduce((s, x) => s + x.avg * x.weight, 0) /
      Math.max(1, early.reduce((s, x) => s + x.weight, 0));
    const lateAvg =
      late.reduce((s, x) => s + x.avg * x.weight, 0) /
      Math.max(1, late.reduce((s, x) => s + x.weight, 0));
    if (earlyAvg > 0 && lateAvg > 0) {
      viewerMomentumPct = Math.round(((lateAvg - earlyAvg) / earlyAvg) * 100);
      if (viewerMomentumPct >= 18) viewerMomentumTone = 'surge';
      else if (viewerMomentumPct <= -20) viewerMomentumTone = 'cooling';
      else viewerMomentumTone = 'steady';
    } else if (avgViewers7d > 0) {
      viewerMomentumTone = 'steady';
    }
  } else if (avgViewers7d > 0) {
    viewerMomentumTone = 'steady';
  }

  let bestCrowdAvgViewers = 0;
  let bestCrowdWindowLabel = 'N/A';
  for (const slot of slotSum.values()) {
    const slotAvg = Math.round(slot.total / Math.max(1, slot.hits));
    // Prefer recurring windows (>= 2 hits) when tied or comparable, but allow single high-draw if none repeated
    const effScore = slot.hits >= 2 ? slotAvg * 1.15 : slotAvg;
    if (effScore > bestCrowdAvgViewers) {
      bestCrowdAvgViewers = slotAvg;
      const hh = String(slot.hour).padStart(2, '0');
      bestCrowdWindowLabel = `${DAY_LABELS_SHORT[slot.dow]} ${hh}:00`;
    }
  }

  const recentSpikeCount30d = Math.max(
    model.recentSpikeCount30d ?? 0,
    extraVaultSpikeCount
  );
  const spikesPerHour =
    tracked30DayHours >= 1
      ? Number((recentSpikeCount30d / tracked30DayHours).toFixed(2))
      : 0;

  return {
    hasViewerData: count30 > 0 || peakViewersAllTime > 0,
    avgViewers7d,
    avgViewers30d,
    dailyBaselineAvgViewers,
    viewerMomentumPct,
    viewerMomentumTone,
    peakViewers30d: peak30d,
    peakViewersAllTime,
    bestCrowdWindowLabel,
    bestCrowdAvgViewers,
    recentSpikeCount30d,
    spikesPerHour,
    viewerSamples30d: count30,
  };
}

/**
 * Synthesizes a fallback viewer curve over a recording's duration from ModelRecord hourlyViewers
 * when direct DVR per-poll viewerTimeline wasn't saved (e.g. legacy recordings or VODs).
 */
export function buildTimelineFromHourlyViewers(
  hourlyViewers: Record<string, ViewerHourlyBucket> | undefined,
  createdAtIso: string | undefined,
  durationSec: number,
  fallbackPeak = 0
): ViewerTimelinePoint[] {
  if (!hourlyViewers || !createdAtIso || durationSec <= 0) return [];
  const startMs = Date.parse(createdAtIso);
  if (!Number.isFinite(startMs)) return [];
  const endMs = startMs + durationSec * 1000;
  const startHourMs = Math.floor(startMs / 3_600_000) * 3_600_000;

  const points: ViewerTimelinePoint[] = [];
  for (let tMs = startHourMs; tMs <= endMs; tMs += 3_600_000) {
    const dt = new Date(tMs);
    const key = getHourBucketKey(dt);
    const bucket = hourlyViewers[key];
    if (!bucket || (bucket.avg <= 0 && bucket.peak <= 0)) continue;
    const offsetSec = Math.max(0, Math.min(durationSec, Math.round((tMs - startMs) / 1000)));
    points.push({ offsetSec, viewers: bucket.avg || bucket.peak });
    const midOffset = Math.min(durationSec, offsetSec + 1800);
    if (bucket.peak > bucket.avg && midOffset > offsetSec) {
      points.push({ offsetSec: midOffset, viewers: bucket.peak });
    }
  }

  if (points.length === 1 && fallbackPeak > 0) {
    points.push({ offsetSec: Math.round(durationSec), viewers: fallbackPeak });
  }
  return points.length >= 2 ? points : [];
}
