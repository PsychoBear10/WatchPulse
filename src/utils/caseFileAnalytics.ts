import {
  ActivitySyncSourceId,
  ModelRecord,
  TierDefinition,
  VaultOverviewData,
} from '../types/models';
import {
  computeActivitySummary,
  getUsuallyLiveNowMeta,
} from './activityStats';
import { getModelReviewStatus } from './review';
import {
  ModelViewerAnalytics,
  computeModelViewerAnalytics,
} from './viewerTelemetry';
import { isSpikeMarkerKind } from './vodChapters';

export interface CaseFileIntelFlag {
  severity: 'critical' | 'warning' | 'info' | 'verified';
  code: string;
  message: string;
}

export interface PeerRankEntry {
  id: string;
  username: string;
  hours: number;
  strikeScore: number;
  positiveStrikes: number;
  negativeStrikes: number;
  avgViewers30d: number;
  viewerMomentumPct: number;
  recentSpikeCount30d: number;
  consistencyPct: number;
  rankScore: number;
}

export interface PlaylistRankMeta extends PeerRankEntry {
  tierId: string;
  tierOrder: number;
  tierRank: number;
  tierCount: number;
}

export interface GlobalRankMeta extends PeerRankEntry {
  tierId: string;
  globalRank: number;
  globalCount: number;
}

export interface CaseFileAnalytics {
  caseCode: string;
  archetypeTag: string;
  archetypeDetail: string;
  momentumDeltaPct: number;
  momentumLabel: string;
  momentumTone: 'surge' | 'cooling' | 'steady' | 'dormant';
  recent7dHours: number;
  daily7dAvg: number;
  dailyBaselineAvg: number;
  consistencyPct: number;
  tierRank: number;
  tierPeerCount: number;
  tierTopPct: number;
  tierBenchmarkLabel: string;
  globalRank: number;
  globalCount: number;
  strikeScore: number;
  positiveStrikes: number;
  negativeStrikes: number;
  unbackedRecordingsCount: number;
  unbackedRecordingsBytes: number;
  viewerAnalytics: ModelViewerAnalytics;
  tierViewerMedian: number;
  tierViewerRatio: number;
  verifiedSources: Array<{
    id: ActivitySyncSourceId;
    label: string;
    active: boolean;
  }>;
  intelFlags: CaseFileIntelFlag[];
}

const HOUR_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/;
const SOURCE_ORDER: Array<{ id: ActivitySyncSourceId; label: string }> = [
  { id: 'chaturfier', label: 'Chaturfier' },
  { id: 'webcamstats', label: 'WebCamStats' },
  { id: 'statbate', label: 'Statbate' },
  { id: 'cbexplorer', label: 'CBExplorer' },
  { id: 'cbhours', label: 'CBHours' },
];

function formatCompactBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseLocalHourKeyMs(key: string): { ms: number; dayKey: string; dow: number; hour: number } | null {
  const m = HOUR_KEY_RE.exec(key);
  if (!m) return null;
  const year = Number(m[1]);
  const monthZero = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const dt = new Date(year, monthZero, day, hour, 0, 0, 0);
  if (Number.isNaN(dt.getTime())) return null;
  return {
    ms: dt.getTime(),
    dayKey: `${m[1]}-${m[2]}-${m[3]}`,
    dow: dt.getDay(), // 0 Sun, 6 Sat
    hour,
  };
}

export function computeModelStrikeTotals(model: ModelRecord): {
  strikeScore: number;
  positiveStrikes: number;
  negativeStrikes: number;
} {
  let positiveStrikes = 0;
  let negativeStrikes = 0;
  for (const entry of model.strikeHistory ?? []) {
    if (entry.verdictAction) continue;
    if (entry.delta > 0) positiveStrikes += 1;
    else if (entry.delta < 0) negativeStrikes += 1;
  }
  const strikeScore = model.strikeScore ?? 0;
  return { strikeScore, positiveStrikes, negativeStrikes };
}

function computeConsistencyFromPresenceBuckets(
  presenceHours: Record<string, number> | undefined,
  confidencePct: number,
  nowMs: number
): { consistencyPct: number; activeDaysCount: number } {
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const maxFutureMs = nowMs + 3_600_000;
  const hourTotals = new Array<number>(24).fill(0);
  const hoursByDay = new Map<string, Set<number>>();

  if (presenceHours) {
    for (const [key, rawVal] of Object.entries(presenceHours)) {
      if (!rawVal || rawVal <= 0) continue;
      const parsed = parseLocalHourKeyMs(key);
      if (!parsed || parsed.ms < cutoff30dMs || parsed.ms > maxFutureMs) continue;
      const mins = Math.min(60, rawVal);
      hourTotals[parsed.hour] += mins;
      const daySet = hoursByDay.get(parsed.dayKey) ?? new Set<number>();
      daySet.add(parsed.hour);
      hoursByDay.set(parsed.dayKey, daySet);
    }
  }

  let peakHour = 0;
  let peakHourMins = -1;
  for (let h = 0; h < 24; h += 1) {
    if (hourTotals[h] > peakHourMins) {
      peakHourMins = hourTotals[h];
      peakHour = h;
    }
  }
  let peakDayHits = 0;
  if (hoursByDay.size > 0 && peakHourMins > 0) {
    const hPrev = (peakHour + 23) % 24;
    const hNext = (peakHour + 1) % 24;
    for (const dayHours of hoursByDay.values()) {
      if (dayHours.has(peakHour) || dayHours.has(hPrev) || dayHours.has(hNext)) {
        peakDayHits += 1;
      }
    }
  }
  const consistencyPct =
    hoursByDay.size > 0
      ? Math.min(
          100,
          Math.round(
            (peakDayHits / hoursByDay.size) * 70 +
              Math.min(30, (confidencePct / 100) * 30)
          )
        )
      : 0;
  return { consistencyPct, activeDaysCount: hoursByDay.size };
}

function makePeerRankEntry(model: ModelRecord, nowMs = Date.now()): PeerRankEntry {
  const summary = computeActivitySummary(model);
  const hours = summary.tracked30DayHours;
  const { strikeScore, positiveStrikes, negativeStrikes } = computeModelStrikeTotals(model);
  const viewerStats = computeModelViewerAnalytics(model, hours, nowMs);
  const usuallyConfidence = getUsuallyLiveNowMeta(model, new Date(nowMs)).confidencePct;
  const { consistencyPct, activeDaysCount } = computeConsistencyFromPresenceBuckets(
    model.presenceHours,
    usuallyConfidence,
    nowMs
  );

  // 1. Conduct & Strikes (Strongest Anchor)
  const conductPts = strikeScore * 20 + (positiveStrikes - negativeStrikes) * 2;

  // 2. Presence & Routine (Newcomer Pace Normalization + 3h/day = 90h/mo Sniper Cap + Consistency)
  const createdMs = Date.parse(model.createdAt || '');
  const daysSinceAdded = Number.isFinite(createdMs)
    ? Math.max(1, Math.min(30, Math.floor((nowMs - createdMs) / 86_400_000) + 1))
    : 30;
  let effectiveHours = hours;
  if (daysSinceAdded < 21 && !model.activitySyncedAt && hours > 0) {
    const projected30d = (hours / daysSinceAdded) * 30;
    const rampConfidence = Math.min(1, daysSinceAdded / 7);
    effectiveHours = hours + (projected30d - hours) * rampConfidence;
  }
  // Full credit up to 3h/day (90h/30d), steep diminishing return beyond 90h (capped at +12 extra)
  const cappedHoursPts =
    effectiveHours <= 90
      ? effectiveHours
      : 90 + Math.min(12, (effectiveHours - 90) * 0.15);
  // Consistency rewards fixed-window reliable performers (ramped smoothly over >= 4 active days)
  const consistencyWeight = Math.min(1, Math.max(activeDaysCount, summary.activeDaysLast30) / 4);
  const consistencyPts = (consistencyPct / 100) * 30 * consistencyWeight;

  // 3. Plateau-Safe Audience Reach, High-Hold Credit & Scale-Aware Growth + Spikes/Hour
  const avgV30 = viewerStats.avgViewers30d;
  const avgV7 = viewerStats.avgViewers7d;
  const reachPts = avgV30 > 0 ? Math.min(32, Math.log10(avgV30 + 1) * 9) : 0;

  // Sustained high-hold credit: holding steady at strong room scale (>= 200 avg) doesn't drop to 0
  const plateauPts =
    avgV30 >= 200 &&
    viewerStats.viewerMomentumPct >= -12 &&
    viewerStats.viewerMomentumPct <= 12
      ? Math.min(14, 8 + Math.log10(Math.max(1, avgV30 - 199)) * 2.2)
      : 0;

  let growthPts = 0;
  if (viewerStats.viewerMomentumPct > 0 && avgV7 > 0) {
    const scaleDampener = Math.min(1, Math.log10(Math.max(avgV7, avgV30) + 1) / 2.2);
    growthPts = Math.min(20, (viewerStats.viewerMomentumPct / 4.5) * scaleDampener);
  } else if (viewerStats.viewerMomentumPct <= -18 && avgV30 > 0) {
    growthPts = Math.max(-10, viewerStats.viewerMomentumPct / 4.5);
  }
  const trajectoryPts = growthPts >= 0 ? Math.max(growthPts, plateauPts) : growthPts;

  const spikesPerHour =
    effectiveHours >= 2
      ? viewerStats.recentSpikeCount30d / Math.min(90, effectiveHours)
      : viewerStats.recentSpikeCount30d > 0
        ? Math.min(0.4, viewerStats.recentSpikeCount30d * 0.15)
        : 0;
  const hypePts = Math.min(15, spikesPerHour * 28);

  const rankScore =
    conductPts +
    cappedHoursPts +
    consistencyPts +
    reachPts +
    trajectoryPts +
    hypePts;

  return {
    id: model.id,
    username: model.username,
    hours,
    strikeScore,
    positiveStrikes,
    negativeStrikes,
    avgViewers30d: viewerStats.avgViewers30d,
    viewerMomentumPct: viewerStats.viewerMomentumPct,
    recentSpikeCount30d: viewerStats.recentSpikeCount30d,
    consistencyPct,
    rankScore,
  };
}

/**
 * Derives deterministic analytical intelligence metrics for a Model Case File
 * from her presenceHours map, standing & strikes, sync telemetry, tier peers, and Vault overview.
 */
export function buildTierPeerHoursIndex(
  allModels: ModelRecord[],
  nowMs = Date.now()
): Map<string, PeerRankEntry[]> {
  const grouped = new Map<string, PeerRankEntry[]>();
  for (const m of allModels) {
    const bucket = grouped.get(m.tierId) ?? [];
    bucket.push(makePeerRankEntry(m, nowMs));
    grouped.set(m.tierId, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.sort(
      (a, b) =>
        b.rankScore - a.rankScore ||
        b.strikeScore - a.strikeScore ||
        b.hours - a.hours ||
        a.username.localeCompare(b.username)
    );
  }
  return grouped;
}

/**
 * Ranks the full model library (#1..#N) globally regardless of playlist/tier using the same
 * fairness & plateau-safe scoring engine.
 */
export function buildGlobalModelRankMap(
  allModels: ModelRecord[],
  nowMs = Date.now()
): Map<string, GlobalRankMeta> {
  const entries = allModels.map((m) => ({
    tierId: m.tierId,
    entry: makePeerRankEntry(m, nowMs),
  }));
  entries.sort(
    (a, b) =>
      b.entry.rankScore - a.entry.rankScore ||
      b.entry.strikeScore - a.entry.strikeScore ||
      b.entry.hours - a.entry.hours ||
      a.entry.username.localeCompare(b.entry.username)
  );
  const globalMap = new Map<string, GlobalRankMeta>();
  const globalCount = entries.length;
  for (let i = 0; i < globalCount; i += 1) {
    const item = entries[i];
    globalMap.set(item.entry.id, {
      ...item.entry,
      tierId: item.tierId,
      globalRank: i + 1,
      globalCount,
    });
  }
  return globalMap;
}

/**
 * Maps every model ID to its Case File Playlist Rank and playlist hierarchy order
 * (configured playlists sorted by `order` ascending, `'inbox'` placed last).
 */
export function buildModelPlaylistRankMap(
  allModels: ModelRecord[],
  tiers: TierDefinition[]
): Map<string, PlaylistRankMeta> {
  const tierOrderById = new Map<string, number>();
  for (const t of tiers) {
    tierOrderById.set(t.id, t.order);
  }
  const peerIndex = buildTierPeerHoursIndex(allModels);
  const rankMap = new Map<string, PlaylistRankMeta>();

  for (const [tierId, bucket] of peerIndex.entries()) {
    const tierOrder =
      tierId === 'inbox'
        ? Number.MAX_SAFE_INTEGER
        : tierOrderById.get(tierId) ?? Number.MAX_SAFE_INTEGER - 1;
    const tierCount = bucket.length;
    for (let i = 0; i < tierCount; i++) {
      const entry = bucket[i];
      rankMap.set(entry.id, {
        ...entry,
        tierId,
        tierOrder,
        tierRank: i + 1,
        tierCount,
      });
    }
  }
  return rankMap;
}

export function computeCaseFileAnalytics(params: {
  model: ModelRecord;
  allModels: ModelRecord[];
  tier?: TierDefinition;
  inboxName: string;
  staleOfflineDays: number;
  defaultReviewCadenceDays: number;
  reviewSpreadDays: number;
  isLiveNow: boolean;
  vaultStats?: VaultOverviewData | null;
  tierPeerHoursIndex?: Map<string, PeerRankEntry[]>;
  nowMs?: number;
}): CaseFileAnalytics {
  const {
    model,
    allModels,
    tier,
    inboxName,
    staleOfflineDays,
    defaultReviewCadenceDays,
    reviewSpreadDays,
    isLiveNow,
    vaultStats,
    tierPeerHoursIndex,
    nowMs = Date.now(),
  } = params;

  const caseSuffix = model.id.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '000000';
  const caseCode = `MDL-${caseSuffix}`;

  const summary = computeActivitySummary(model);
  const usuallyMeta = getUsuallyLiveNowMeta(model, new Date(nowMs));
  const reviewStatus = getModelReviewStatus(
    model,
    tier,
    defaultReviewCadenceDays,
    staleOfflineDays,
    nowMs,
    reviewSpreadDays,
    undefined,
    isLiveNow
  );

  // Presence breakdown over last 30 days
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const cutoff7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const maxFutureMs = nowMs + 3_600_000;

  let recent7dMins = 0;
  let prior23dMins = 0;
  let nocturnalMins = 0;
  let morningMins = 0;
  let afternoonMins = 0;
  let primeMins = 0;
  let weekendMins = 0;
  let totalWindowMins = 0;

  const hourTotals = new Array<number>(24).fill(0);
  const hoursByDay = new Map<string, Set<number>>();

  if (model.presenceHours) {
    for (const [key, rawVal] of Object.entries(model.presenceHours)) {
      if (!rawVal || rawVal <= 0) continue;
      const parsed = parseLocalHourKeyMs(key);
      if (!parsed || parsed.ms < cutoff30dMs || parsed.ms > maxFutureMs) continue;
      const mins = Math.min(60, rawVal);
      totalWindowMins += mins;
      hourTotals[parsed.hour] += mins;

      if (parsed.ms >= cutoff7dMs) {
        recent7dMins += mins;
      } else {
        prior23dMins += mins;
      }

      if (parsed.hour >= 23 || parsed.hour <= 4) nocturnalMins += mins;
      else if (parsed.hour >= 5 && parsed.hour <= 11) morningMins += mins;
      else if (parsed.hour >= 12 && parsed.hour <= 17) afternoonMins += mins;
      else primeMins += mins;

      if (parsed.dow === 0 || parsed.dow === 6) weekendMins += mins;

      const daySet = hoursByDay.get(parsed.dayKey) ?? new Set<number>();
      daySet.add(parsed.hour);
      hoursByDay.set(parsed.dayKey, daySet);
    }
  }

  // Behavioral Stream Pattern (concise labels without duplicating Consistency's Peak Window)
  let archetypeTag = 'NOT ENOUGH DATA';
  let archetypeDetail = 'Sync sources or record to map patterns.';
  if (totalWindowMins >= 30) {
    const activeDays = Math.max(1, hoursByDay.size);
    const avgHrsPerActiveDay = totalWindowMins / 60 / activeDays;
    if (weekendMins / totalWindowMins >= 0.44 && activeDays >= 4) {
      archetypeTag = 'WEEKEND SURGE';
      archetypeDetail = `${Math.round((weekendMins / totalWindowMins) * 100)}% of hours on Sat–Sun`;
    } else if (nocturnalMins / totalWindowMins >= 0.42) {
      archetypeTag = 'NOCTURNAL';
      archetypeDetail = `Late-night · ${avgHrsPerActiveDay.toFixed(1)}h/active day`;
    } else if (primeMins / totalWindowMins >= 0.42) {
      archetypeTag = 'PRIME EVENING';
      archetypeDetail = `18:00–22:59 peak · ${activeDays}d active`;
    } else if (morningMins / totalWindowMins >= 0.42) {
      archetypeTag = 'EARLY SHIFT';
      archetypeDetail = `Morning window · ${avgHrsPerActiveDay.toFixed(1)}h/day`;
    } else if (afternoonMins / totalWindowMins >= 0.42) {
      archetypeTag = 'DAYTIME WINDOW';
      archetypeDetail = `12:00–17:59 · ${activeDays}d active`;
    } else if (avgHrsPerActiveDay >= 4.5) {
      archetypeTag = `MARATHON · ${avgHrsPerActiveDay.toFixed(1)}h/DAY`;
      archetypeDetail = `Long sessions across ${activeDays}d`;
    } else if (activeDays >= 18) {
      archetypeTag = 'HIGH-FREQUENCY';
      archetypeDetail = `Online ${activeDays}/30d · ${summary.tracked30DayHours.toFixed(1)}h total`;
    } else {
      archetypeTag = 'ROTATING SCHEDULE';
      archetypeDetail = `${activeDays}d active · ${summary.tracked30DayHours.toFixed(1)}h in 30d`;
    }
  }

  // 7d vs prior 23d Momentum Delta
  const recent7dHours = Number((recent7dMins / 60).toFixed(1));
  const daily7dAvg = Number((recent7dHours / 7).toFixed(2));
  const prior23dHours = prior23dMins / 60;
  const dailyBaselineAvg = Number((prior23dHours / 23).toFixed(2));

  let momentumDeltaPct = 0;
  let momentumTone: CaseFileAnalytics['momentumTone'] = 'dormant';
  let momentumLabel = 'DORMANT · 0h (7d)';

  if (recent7dHours < 0.1 && prior23dHours < 0.2) {
    momentumDeltaPct = 0;
    momentumTone = 'dormant';
    momentumLabel = 'NO 30D SIGNAL';
  } else if (dailyBaselineAvg < 0.05 && recent7dHours >= 0.1) {
    momentumDeltaPct = 100;
    momentumTone = 'surge';
    momentumLabel = `▲ +100% NEW SURGE`;
  } else {
    momentumDeltaPct = Math.round(((daily7dAvg - dailyBaselineAvg) / Math.max(0.05, dailyBaselineAvg)) * 100);
    if (momentumDeltaPct >= 20) {
      momentumTone = 'surge';
      momentumLabel = `▲ +${momentumDeltaPct}% ACTIVE SURGE`;
    } else if (momentumDeltaPct <= -25) {
      momentumTone = 'cooling';
      momentumLabel = `▼ ${momentumDeltaPct}% COOLING OFF`;
    } else {
      momentumTone = 'steady';
      const sign = momentumDeltaPct > 0 ? `+${momentumDeltaPct}%` : `${momentumDeltaPct}%`;
      momentumLabel = `► ${sign} STEADY CADENCE`;
    }
  }

  // Consistency Index: how often active days touch her 3-hour primary peak corridor
  let peakHour = 0;
  let peakHourMins = -1;
  for (let h = 0; h < 24; h += 1) {
    if (hourTotals[h] > peakHourMins) {
      peakHourMins = hourTotals[h];
      peakHour = h;
    }
  }
  let peakDayHits = 0;
  if (hoursByDay.size > 0 && peakHourMins > 0) {
    const hPrev = (peakHour + 23) % 24;
    const hNext = (peakHour + 1) % 24;
    for (const dayHours of hoursByDay.values()) {
      if (dayHours.has(peakHour) || dayHours.has(hPrev) || dayHours.has(hNext)) {
        peakDayHits += 1;
      }
    }
  }
  const consistencyPct =
    hoursByDay.size > 0
      ? Math.min(
          100,
          Math.round(
            (peakDayHits / hoursByDay.size) * 70 +
              Math.min(30, (usuallyMeta.confidencePct / 100) * 30)
          )
        )
      : 0;

  // Tier Benchmark Ranking (standing + positives/negatives + capped hours + consistency + audience)
  const { strikeScore, positiveStrikes, negativeStrikes } = computeModelStrikeTotals(model);
  const sortedPeers =
    tierPeerHoursIndex?.get(model.tierId) ??
    [...allModels.filter((m) => m.tierId === model.tierId)]
      .map((m) => makePeerRankEntry(m, nowMs))
      .sort(
        (a, b) =>
          b.rankScore - a.rankScore ||
          b.strikeScore - a.strikeScore ||
          b.hours - a.hours
      );
  const globalRankMap = buildGlobalModelRankMap(allModels, nowMs);
  const globalMeta = globalRankMap.get(model.id);
  const globalRank = globalMeta?.globalRank ?? 1;
  const globalCount = Math.max(1, allModels.length);
  const rankIdx = sortedPeers.findIndex((p) => p.id === model.id);
  const tierRank = rankIdx >= 0 ? rankIdx + 1 : 1;
  const tierPeerCount = Math.max(1, sortedPeers.length);
  const tierTopPct = Math.max(1, Math.round((tierRank / tierPeerCount) * 100));
  const tierLabel = tier?.name || inboxName;
  const standingSummary =
    strikeScore !== 0 || positiveStrikes > 0 || negativeStrikes > 0
      ? ` · ${strikeScore > 0 ? `+${strikeScore}` : strikeScore} (+${positiveStrikes}/−${negativeStrikes})`
      : '';
  const tierBenchmarkLabel =
    tierPeerCount <= 1
      ? `Only model in ${tierLabel}${standingSummary}`
      : `#${tierRank} of ${tierPeerCount} · Top ${tierTopPct}% in ${tierLabel}${standingSummary}`;

  // Storage Unbacked Check + Vault Recording Viewer Spikes / Peak
  const allRecs = vaultStats?.recordings ?? [];
  const unbackedRecs = allRecs.filter(
    (r) => !r.isClip && !r.isStarred && !r.backedUpToCloud
  );
  const unbackedRecordingsCount = unbackedRecs.length;
  const unbackedRecordingsBytes = unbackedRecs.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);

  let vaultSpikeCount = 0;
  let vaultPeakViewers = 0;
  for (const r of allRecs) {
    if (typeof r.viewerPeak === 'number' && Number.isFinite(r.viewerPeak)) {
      vaultPeakViewers = Math.max(vaultPeakViewers, Math.round(r.viewerPeak));
    }
    for (const mk of r.markers ?? []) {
      if (isSpikeMarkerKind(mk.kind) && mk.kind !== 'spike_drop') {
        vaultSpikeCount += 1;
      }
    }
  }

  const viewerAnalytics = computeModelViewerAnalytics(
    model,
    summary.tracked30DayHours,
    nowMs,
    vaultSpikeCount,
    vaultPeakViewers
  );

  const peerViewerSamples = sortedPeers
    .map((p) => p.avgViewers30d)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const tierViewerMedian =
    peerViewerSamples.length > 0
      ? peerViewerSamples[Math.floor(peerViewerSamples.length / 2)]
      : 0;
  const tierViewerRatio =
    tierViewerMedian > 0 && viewerAnalytics.avgViewers30d > 0
      ? Number((viewerAnalytics.avgViewers30d / tierViewerMedian).toFixed(2))
      : 0;

  // Verified Sources Matrix
  const verifiedSet = new Set(model.activityVerifiedSources ?? []);
  const verifiedSources = SOURCE_ORDER.map((src) => ({
    id: src.id,
    label: src.label,
    active: verifiedSet.has(src.id),
  }));

  // Automated Intel Flags & Anomaly Callouts
  const intelFlags: CaseFileIntelFlag[] = [];
  if (model.pendingTierReview) {
    const isPromo = model.pendingTierReview.kind === 'promotion';
    intelFlags.push({
      severity: isPromo ? 'verified' : 'critical',
      code: isPromo ? 'PROMO REVIEW READY' : 'DEMOTION REVIEW READY',
      message: `${isPromo ? 'Positive' : 'Negative'} strike threshold reached (${model.pendingTierReview.strikeScoreAtTrigger >= 0 ? '+' : ''}${model.pendingTierReview.strikeScoreAtTrigger}). Review verdict required in Conduct Log.`,
    });
  }

  if (!isLiveNow && model.tierId !== 'inbox' && reviewStatus.daysOffline !== null && staleOfflineDays > 0) {
    const remaining = staleOfflineDays - reviewStatus.daysOffline;
    if (remaining <= 0) {
      intelFlags.push({
        severity: 'critical',
        code: 'HIATUS THRESHOLD EXCEEDED',
        message: `Offline ${reviewStatus.daysOffline} days — eligible for automatic demotion to ${inboxName}.`,
      });
    } else if (remaining <= 14) {
      intelFlags.push({
        severity: 'warning',
        code: `HIATUS COUNTDOWN · ${remaining}D`,
        message: `Offline ${reviewStatus.daysOffline} days — ${remaining} day(s) remaining before auto-demotion to ${inboxName}.`,
      });
    }
  }

  if (model.tierId === 'inbox' && (model.autoDemotedFromTierName || model.autoDemotedFromTierId)) {
    const origin = model.autoDemotedFromTierName || 'Previous Playlist';
    intelFlags.push({
      severity: 'info',
      code: `RECOVERED FROM ${origin.toUpperCase()}`,
      message: `Subject was automatically demoted to ${inboxName} after 1mo+ offline hiatus.`,
    });
  }

  if (viewerAnalytics.viewerMomentumTone === 'surge' && viewerAnalytics.avgViewers7d >= 25) {
    intelFlags.push({
      severity: 'verified',
      code: `AUDIENCE SURGE · +${viewerAnalytics.viewerMomentumPct}%`,
      message: `7d average audience (${viewerAnalytics.avgViewers7d.toLocaleString()} viewers) jumped vs 30d baseline (${viewerAnalytics.dailyBaselineAvgViewers.toLocaleString()}) — strong promotion or Auto-DVR candidate.`,
    });
  } else if (
    viewerAnalytics.viewerMomentumTone === 'cooling' &&
    viewerAnalytics.dailyBaselineAvgViewers >= 25
  ) {
    intelFlags.push({
      severity: 'warning',
      code: `AUDIENCE COOLING · ${viewerAnalytics.viewerMomentumPct}%`,
      message: `7d average crowd (${viewerAnalytics.avgViewers7d.toLocaleString()}) is below prior baseline (${viewerAnalytics.dailyBaselineAvgViewers.toLocaleString()} viewers).`,
    });
  }

  if (tierViewerMedian >= 20 && viewerAnalytics.avgViewers30d >= tierViewerMedian * 1.75) {
    intelFlags.push({
      severity: 'info',
      code: `OUTPERFORMING PLAYLIST · ${tierViewerRatio}X`,
      message: `Averages ${viewerAnalytics.avgViewers30d.toLocaleString()} viewers (${tierViewerRatio}x ${tierLabel} median of ${tierViewerMedian.toLocaleString()}) — review for tier upgrade.`,
    });
  }

  if (viewerAnalytics.recentSpikeCount30d >= 4) {
    intelFlags.push({
      severity: 'verified',
      code: `HIGH SPIKE CONVERSION · ${viewerAnalytics.recentSpikeCount30d}`,
      message: `Captured ${viewerAnalytics.recentSpikeCount30d} viewer spikes (~${viewerAnalytics.spikesPerHour.toFixed(2)}/hr) — inspect Vault trendline bookmarks.`,
    });
  }

  if (
    viewerAnalytics.avgViewers30d >= 15 &&
    viewerAnalytics.bestCrowdAvgViewers >= viewerAnalytics.avgViewers30d * 1.6 &&
    viewerAnalytics.bestCrowdWindowLabel !== 'N/A'
  ) {
    intelFlags.push({
      severity: 'info',
      code: `PRIME CROWD · ${viewerAnalytics.bestCrowdWindowLabel}`,
      message: `Best crowd draw hits ~${viewerAnalytics.bestCrowdAvgViewers.toLocaleString()} avg viewers during ${viewerAnalytics.bestCrowdWindowLabel} (vs ${viewerAnalytics.avgViewers30d.toLocaleString()} overall avg).`,
    });
  }

  if (momentumTone === 'cooling' && !isLiveNow) {
    intelFlags.push({
      severity: 'warning',
      code: 'ACTIVITY DROP-OFF',
      message: `7-day output (${daily7dAvg.toFixed(1)}h/d) is down ${Math.abs(momentumDeltaPct)}% vs prior 23d baseline (${dailyBaselineAvg.toFixed(1)}h/d).`,
    });
  } else if (momentumTone === 'surge') {
    intelFlags.push({
      severity: 'verified',
      code: 'ACTIVITY SURGE',
      message: `7-day output (${daily7dAvg.toFixed(1)}h/d) is up +${momentumDeltaPct}% vs prior 23d baseline (${dailyBaselineAvg.toFixed(1)}h/d).`,
    });
  }

  const activeSourceCount = verifiedSources.filter((s) => s.active).length;
  if (model.activitySyncedAt) {
    intelFlags.push({
      severity: activeSourceCount >= 2 ? 'verified' : 'info',
      code: `TELEMETRY VERIFIED · ${activeSourceCount}/${verifiedSources.length} SOURCES`,
      message:
        model.activitySyncSummary?.trim() ||
        `Verified via ${verifiedSources.filter((s) => s.active).map((s) => s.label).join(', ') || 'Local Tracker'}.`,
    });
  } else {
    intelFlags.push({
      severity: 'info',
      code: 'TELEMETRY UNSYNCED',
      message: 'No external 30-day activity sync yet. Run Sync in Surveillance tab to cross-check Chaturfier/WebCamStats/Statbate.',
    });
  }

  if (unbackedRecordingsCount > 0) {
    intelFlags.push({
      severity: 'warning',
      code: 'UNBACKED VAULT MEDIA',
      message: `${unbackedRecordingsCount} unstarred full recording(s) (${formatCompactBytes(unbackedRecordingsBytes)}) without Cloud VOD backup.`,
    });
  }

  return {
    caseCode,
    archetypeTag,
    archetypeDetail,
    momentumDeltaPct,
    momentumLabel,
    momentumTone,
    recent7dHours,
    daily7dAvg,
    dailyBaselineAvg,
    consistencyPct,
    tierRank,
    tierPeerCount,
    tierTopPct,
    tierBenchmarkLabel,
    globalRank,
    globalCount,
    strikeScore,
    positiveStrikes,
    negativeStrikes,
    unbackedRecordingsCount,
    unbackedRecordingsBytes,
    viewerAnalytics,
    tierViewerMedian,
    tierViewerRatio,
    verifiedSources,
    intelFlags,
  };
}
