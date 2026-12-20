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

export interface CaseFileIntelFlag {
  severity: 'critical' | 'warning' | 'info' | 'verified';
  code: string;
  message: string;
}

export interface PeerRankEntry {
  id: string;
  hours: number;
  strikeScore: number;
  positiveStrikes: number;
  negativeStrikes: number;
  rankScore: number;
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
  strikeScore: number;
  positiveStrikes: number;
  negativeStrikes: number;
  unbackedRecordingsCount: number;
  unbackedRecordingsBytes: number;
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

function makePeerRankEntry(model: ModelRecord): PeerRankEntry {
  const hours = computeActivitySummary(model).tracked30DayHours;
  const { strikeScore, positiveStrikes, negativeStrikes } = computeModelStrikeTotals(model);
  // Link active standing & positive/negative strike balance directly with 30d activity
  const rankScore = hours + strikeScore * 20 + (positiveStrikes - negativeStrikes) * 2;
  return {
    id: model.id,
    hours,
    strikeScore,
    positiveStrikes,
    negativeStrikes,
    rankScore,
  };
}

/**
 * Derives deterministic analytical intelligence metrics for a Model Case File
 * from her presenceHours map, standing & strikes, sync telemetry, tier peers, and Vault overview.
 */
export function buildTierPeerHoursIndex(
  allModels: ModelRecord[]
): Map<string, PeerRankEntry[]> {
  const grouped = new Map<string, PeerRankEntry[]>();
  for (const m of allModels) {
    const bucket = grouped.get(m.tierId) ?? [];
    bucket.push(makePeerRankEntry(m));
    grouped.set(m.tierId, bucket);
  }
  for (const bucket of grouped.values()) {
    bucket.sort(
      (a, b) =>
        b.rankScore - a.rankScore ||
        b.strikeScore - a.strikeScore ||
        b.hours - a.hours
    );
  }
  return grouped;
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

  // Tier Benchmark Ranking (standing + positives/negatives linked with 30d hours)
  const { strikeScore, positiveStrikes, negativeStrikes } = computeModelStrikeTotals(model);
  const sortedPeers =
    tierPeerHoursIndex?.get(model.tierId) ??
    [...allModels.filter((m) => m.tierId === model.tierId)]
      .map(makePeerRankEntry)
      .sort(
        (a, b) =>
          b.rankScore - a.rankScore ||
          b.strikeScore - a.strikeScore ||
          b.hours - a.hours
      );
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

  // Storage Unbacked Check
  const unbackedRecs = (vaultStats?.recordings ?? []).filter(
    (r) => !r.isClip && !r.isStarred && !r.backedUpToCloud
  );
  const unbackedRecordingsCount = unbackedRecs.length;
  const unbackedRecordingsBytes = unbackedRecs.reduce((sum, r) => sum + (r.sizeBytes || 0), 0);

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
      code: `TELEMETRY VERIFIED · ${activeSourceCount}/4 SOURCES`,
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
    strikeScore,
    positiveStrikes,
    negativeStrikes,
    unbackedRecordingsCount,
    unbackedRecordingsBytes,
    verifiedSources,
    intelFlags,
  };
}
