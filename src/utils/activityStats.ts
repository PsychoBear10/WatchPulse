import {
  ActivitySyncSourceId,
  LiveRoomInfo,
  ModelRecord,
  MultiSourceModelTelemetry,
  TierDefinition,
} from '../types/models';

export interface ActivitySummary {
  tracked30DayHours: number;
  trackedAvgHoursPerDay: number;
  activeDaysLast30: number;
  heatmap: number[][]; // [dayOfWeek Mon=0..Sun=6][hour 0..23] in total minutes (last 30d)
  maxCellMinutes: number;
  peakWindowLabel: string;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function getHourBucketKey(date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate()
  )}T${pad2(date.getHours())}`;
}

export interface CbexplorerStreamSession {
  streamId?: number;
  startTime?: string;
  endTime?: string | null;
  avgViewers?: number;
  maxViewers?: number;
}

const RETENTION_DAYS = 90;
const MAX_SESSION_MS = 24 * 60 * 60 * 1000;

function prunePresenceBuckets(
  existing: Record<string, number> | undefined,
  cutoffMs: number
): Record<string, number> {
  const next: Record<string, number> = {};
  if (!existing) return next;
  for (const [key, mins] of Object.entries(existing)) {
    const parsedMs = Date.parse(`${key}:00:00`);
    if (Number.isFinite(parsedMs) && parsedMs >= cutoffMs && Number.isFinite(mins) && mins > 0) {
      next[key] = Math.min(60, mins);
    }
  }
  return next;
}

export function recordPresenceTick(
  existing: Record<string, number> | undefined,
  minutesToAdd: number,
  now = new Date()
): Record<string, number> {
  const bucket = getHourBucketKey(now);
  const cutoffMs = now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const next = prunePresenceBuckets(existing, cutoffMs);

  if (Number.isFinite(minutesToAdd) && minutesToAdd > 0) {
    const prevMins = next[bucket] ?? 0;
    next[bucket] = Math.min(60, Number((prevMins + minutesToAdd).toFixed(2)));
  }
  return next;
}

/**
 * Merges CBExplorer historical broadcast sessions (`[startTime, endTime]` UTC ISO)
 * into local hourly presence buckets (YYYY-MM-DDTHH), taking per-hour max against
 * existing buckets so re-syncing never double-counts.
 */
export function buildPresenceHoursFromCbexplorerStreams(
  streams: CbexplorerStreamSession[],
  existing?: Record<string, number>,
  now = new Date()
): {
  presenceHours: Record<string, number>;
  streamsCount: number;
  latestStreamEndAt?: string;
} {
  const nowMs = now.getTime();
  const cutoffMs = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  const next = prunePresenceBuckets(existing, cutoffMs);
  const cbexBuckets: Record<string, number> = {};

  let streamsCount = 0;
  let latestEndMs = 0;

  for (const session of streams) {
    if (!session || typeof session.startTime !== 'string') {
      continue;
    }
    const rawStartMs = Date.parse(session.startTime);
    if (!Number.isFinite(rawStartMs)) {
      continue;
    }

    let cappedEndMs: number;
    if (session.endTime === null || session.endTime === undefined) {
      cappedEndMs = nowMs;
    } else if (typeof session.endTime === 'string') {
      const rawEndMs = Date.parse(session.endTime);
      if (!Number.isFinite(rawEndMs) || rawEndMs <= rawStartMs) {
        continue;
      }
      cappedEndMs = Math.min(rawEndMs, nowMs);
    } else {
      continue;
    }

    if (cappedEndMs <= rawStartMs) {
      continue;
    }

    if (cappedEndMs - rawStartMs > MAX_SESSION_MS) {
      cappedEndMs = rawStartMs + MAX_SESSION_MS;
    }

    streamsCount += 1;
    if (cappedEndMs > latestEndMs) {
      latestEndMs = cappedEndMs;
    }

    const effectiveStartMs = Math.max(rawStartMs, cutoffMs);
    if (cappedEndMs <= effectiveStartMs) {
      continue;
    }

    let cursorMs = effectiveStartMs;
    while (cursorMs < cappedEndMs) {
      const dt = new Date(cursorMs);
      const rawNextHourMs = new Date(
        dt.getFullYear(),
        dt.getMonth(),
        dt.getDate(),
        dt.getHours() + 1,
        0,
        0,
        0
      ).getTime();
      // Guard DST fall-back 2h jump so the repeated hour isn't skipped or lost
      const deltaMs = rawNextHourMs - cursorMs;
      const nextHourMs =
        deltaMs > 3_600_000
          ? cursorMs + (deltaMs - 3_600_000)
          : rawNextHourMs > cursorMs
            ? rawNextHourMs
            : cursorMs + 3_600_000;
      const segmentEndMs = Math.min(cappedEndMs, nextHourMs);
      const overlapMins = Math.max(0, (segmentEndMs - cursorMs) / 60000);
      if (overlapMins > 0) {
        const key = getHourBucketKey(dt);
        cbexBuckets[key] = Math.min(60, (cbexBuckets[key] ?? 0) + overlapMins);
      }
      cursorMs = nextHourMs;
    }
  }

  for (const [key, mins] of Object.entries(cbexBuckets)) {
    const rounded = Number(Math.min(60, mins).toFixed(2));
    if (rounded > 0) {
      next[key] = Math.max(next[key] ?? 0, rounded);
    }
  }

  return {
    presenceHours: next,
    streamsCount,
    latestStreamEndAt: latestEndMs > 0 ? new Date(latestEndMs).toISOString() : undefined,
  };
}

/**
 * Unified 4-source merger: uses timestamped stream segments (Chaturfier + opportunistic CBExplorer)
 * when available, or synthesizes local hourly buckets from WebCamStats CAL daily totals + 7x24 UTC grid
 * when session logs are unavailable, preserving max timestamps across Chaturfier/WebCamStats/Statbate/CBExplorer.
 */
export function buildPresenceHoursFromMultiSource(
  telemetry: MultiSourceModelTelemetry,
  existing?: Record<string, number>,
  now = new Date()
): {
  presenceHours: Record<string, number>;
  streamsCount: number;
  latestActivityAt?: string;
  verifiedSources: ActivitySyncSourceId[];
  summary: string;
} {
  const base = buildPresenceHoursFromCbexplorerStreams(telemetry.sessions, existing, now);
  const next = { ...base.presenceHours };

  const nowMs = now.getTime();
  const cutoffMs = nowMs - RETENTION_DAYS * 24 * 60 * 60 * 1000;

  // Fallback synthesis from WebCamStats CAL daily minutes + 7x24 UTC heatmap when no segments exist
  if (telemetry.sessions.length === 0 && telemetry.calendarDailyMinutes) {
    const utcGrid = telemetry.utcHeatmapCounts;
    for (const [dateStr, rawMins] of Object.entries(telemetry.calendarDailyMinutes)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || rawMins <= 0) continue;
      const dayMidnightUtcMs = Date.parse(`${dateStr}T00:00:00.000Z`);
      if (!Number.isFinite(dayMidnightUtcMs) || dayMidnightUtcMs < cutoffMs || dayMidnightUtcMs > nowMs) {
        continue;
      }

      const utcDow = new Date(dayMidnightUtcMs).getUTCDay(); // 0=Sun..6=Sat
      const dayRow = utcGrid?.[utcDow];
      const rowTotal = dayRow ? dayRow.reduce((a, b) => a + b, 0) : 0;

      if (dayRow && rowTotal > 0) {
        for (let h = 0; h < 24; h += 1) {
          const weight = dayRow[h];
          if (weight <= 0) continue;
          const slotMs = dayMidnightUtcMs + h * 3_600_000;
          if (slotMs > nowMs) continue;
          const mins = Math.min(60, Number(((rawMins * weight) / rowTotal).toFixed(2)));
          if (mins > 0) {
            const key = getHourBucketKey(new Date(slotMs));
            next[key] = Math.max(next[key] ?? 0, mins);
          }
        }
      } else {
        // Without hourly weights, attribute a balanced 1h bucket around typicalStatbate hour or 12:00 UTC
        const targetHour = telemetry.usualHours?.start ?? 12;
        const slotMs = dayMidnightUtcMs + targetHour * 3_600_000;
        if (slotMs <= nowMs) {
          const key = getHourBucketKey(new Date(slotMs));
          next[key] = Math.max(next[key] ?? 0, Math.min(60, Math.round(rawMins)));
        }
      }
    }
  }

  let latestMs = base.latestStreamEndAt ? Date.parse(base.latestStreamEndAt) : 0;
  if (telemetry.latestSeenAt) {
    const tMs = Date.parse(telemetry.latestSeenAt);
    if (Number.isFinite(tMs) && tMs > latestMs) {
      latestMs = tMs;
    }
  }

  return {
    presenceHours: next,
    streamsCount:
      base.streamsCount > 0
        ? base.streamsCount
        : Object.keys(telemetry.calendarDailyMinutes ?? {}).length,
    latestActivityAt: latestMs > 0 ? new Date(latestMs).toISOString() : undefined,
    verifiedSources: telemetry.sourcesSucceeded,
    summary: telemetry.crossVerification.summary,
  };
}

export interface UsuallyLiveNowMeta {
  isUsuallyLiveNow: boolean;
  confidencePct: number;
  scoreMinutes: number;
  windowMinutesAllDays: number;
  sameWeekdayMinutes: number;
  matchingDaysCount: number;
  recent14dDaysCount: number;
  activeDays30d: number;
  label: string;
  isExpectedSoon: boolean;
  badgeText: string;
}

/**
 * Shifts a local YYYY-MM-DDTHH bucket onto the slot date anchored at `curHour`
 * so overnight windows (e.g. 23:00 -> 00:00 -> 01:00) stay grouped on the same
 * session day and weekday.
 */
function getAlignedSlotDate(
  year: number,
  monthZeroBased: number,
  day: number,
  hour: number,
  curHour: number,
  prevHour: number,
  nextHour: number
): Date {
  const dt = new Date(year, monthZeroBased, day, 12, 0, 0, 0);
  if (hour === nextHour && nextHour < curHour) {
    dt.setDate(dt.getDate() - 1);
  } else if (hour === prevHour && prevHour > curHour) {
    dt.setDate(dt.getDate() + 1);
  }
  return dt;
}

function formatDateKey(dt: Date): string {
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

export function getUsuallyLiveNowMeta(
  model: ModelRecord,
  now = new Date()
): UsuallyLiveNowMeta {
  const empty: UsuallyLiveNowMeta = {
    isUsuallyLiveNow: false,
    confidencePct: 0,
    scoreMinutes: 0,
    windowMinutesAllDays: 0,
    sameWeekdayMinutes: 0,
    matchingDaysCount: 0,
    recent14dDaysCount: 0,
    activeDays30d: 0,
    label: '',
    isExpectedSoon: false,
    badgeText: '',
  };
  if (!model.presenceHours) return empty;

  const curHour = now.getHours();
  const prevHour = (curHour + 23) % 24;
  const nextHour = (curHour + 1) % 24;
  const curWeekday = now.getDay();
  const todayKey = formatDateKey(now);
  const cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const nowMid = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    12,
    0,
    0,
    0
  );

  // Aggregate total historical active days and same-weekday active days across all 24h
  const allDayTotals = new Map<string, { mins: number; weekday: number }>();
  const slotWindowByDate = new Map<
    string,
    {
      prev: number;
      cur: number;
      next: number;
      weekday: number;
      ageDays: number;
    }
  >();

  for (const [key, mins] of Object.entries(model.presenceHours)) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(key);
    if (!match || mins <= 0) continue;

    const year = Number.parseInt(match[1], 10);
    const month = Number.parseInt(match[2], 10) - 1;
    const day = Number.parseInt(match[3], 10);
    const hour = Number.parseInt(match[4], 10);
    const bucketDt = new Date(year, month, day, hour, 0, 0, 0);
    if (bucketDt.getTime() < cutoffMs) continue;

    const rawDateKey = key.slice(0, 10);
    if (rawDateKey !== todayKey) {
      const prevEntry = allDayTotals.get(rawDateKey);
      if (prevEntry) {
        prevEntry.mins += mins;
      } else {
        allDayTotals.set(rawDateKey, {
          mins,
          weekday: bucketDt.getDay(),
        });
      }
    }

    if (hour !== prevHour && hour !== curHour && hour !== nextHour) continue;

    const slotMid = getAlignedSlotDate(
      year,
      month,
      day,
      hour,
      curHour,
      prevHour,
      nextHour
    );
    const slotKey = formatDateKey(slotMid);

    // Exclude only today's ongoing aligned window so 00:xx from ~23h ago still counts when curHour is 23
    if (slotKey === todayKey) continue;

    const ageDays = Math.max(
      1,
      Math.round((nowMid.getTime() - slotMid.getTime()) / (24 * 60 * 60 * 1000))
    );
    if (ageDays > 30) continue;

    const slot = slotWindowByDate.get(slotKey) ?? {
      prev: 0,
      cur: 0,
      next: 0,
      weekday: slotMid.getDay(),
      ageDays,
    };
    if (hour === prevHour) slot.prev += mins;
    else if (hour === curHour) slot.cur += mins;
    else slot.next += mins;
    slotWindowByDate.set(slotKey, slot);
  }

  let activeDays30d = 0;
  let sameWeekdayActiveDays30d = 0;
  for (const dayStat of allDayTotals.values()) {
    if (dayStat.mins >= 15) {
      activeDays30d += 1;
      if (dayStat.weekday === curWeekday) {
        sameWeekdayActiveDays30d += 1;
      }
    }
  }

  if (activeDays30d < 2) {
    return { ...empty, activeDays30d };
  }

  let windowMinutesAllDays = 0;
  let sameWeekdayMinutes = 0;
  let matchingDaysCount = 0;
  let recent14dDaysCount = 0;
  let sameWeekdayMatches = 0;
  let sameWeekdayRecent14d = 0;
  const matchingWeekdays = new Set<number>();
  let weightedCurScore = 0;
  let weightedNextScore = 0;
  let weightedTotalScore = 0;

  for (const slot of slotWindowByDate.values()) {
    // Reject trailing wind-offs that only overlap prevHour without sustained curHour/nextHour activity
    const isRealMatch =
      slot.cur >= 20 ||
      slot.next >= 25 ||
      (slot.cur >= 12 && slot.next >= 15) ||
      (slot.cur >= 15 && slot.prev >= 25);

    if (!isRealMatch) continue;

    const curAndNext = slot.cur + slot.next * 0.85;
    windowMinutesAllDays += slot.cur + slot.next + slot.prev * 0.25;
    matchingDaysCount += 1;
    matchingWeekdays.add(slot.weekday);

    const isRecent14 = slot.ageDays <= 14;
    if (isRecent14) {
      recent14dDaysCount += 1;
    }

    const recencyWeight = slot.ageDays <= 7 ? 1.5 : isRecent14 ? 1.25 : 0.7;
    const isSameWeekday = slot.weekday === curWeekday;
    const weekdayWeight = isSameWeekday ? 1.35 : 1.0;

    weightedCurScore += slot.cur * recencyWeight * weekdayWeight;
    weightedNextScore += slot.next * 0.85 * recencyWeight * weekdayWeight;
    weightedTotalScore +=
      (curAndNext + Math.min(20, slot.prev) * 0.2) *
      recencyWeight *
      weekdayWeight;

    if (isSameWeekday) {
      sameWeekdayMinutes += slot.cur + slot.next;
      sameWeekdayMatches += 1;
      if (isRecent14) {
        sameWeekdayRecent14d += 1;
      }
    }
  }

  const activeDayHitRate = matchingDaysCount / Math.max(1, activeDays30d);
  const sameWeekdayHitRate =
    sameWeekdayMatches / Math.max(1, sameWeekdayActiveDays30d);

  // If this streamer is regularly active on today's weekday at OTHER hours and
  // never around now, or all matches occur on a single different weekday, do not mis-flag today.
  const clashesWithTodayWeekdayHistory =
    sameWeekdayActiveDays30d >= 2 && sameWeekdayMatches === 0;
  const lockedToOtherSingleWeekday =
    matchingWeekdays.size === 1 && !matchingWeekdays.has(curWeekday);

  // Dual high-precision criteria:
  // 1) Consistent general habit around this hour (multi-weekday + recent + meaningful share of active days)
  const fitsGeneralRoutine =
    !clashesWithTodayWeekdayHistory &&
    !lockedToOtherSingleWeekday &&
    matchingDaysCount >= 3 &&
    matchingWeekdays.size >= 2 &&
    (recent14dDaysCount >= 2 || sameWeekdayMatches >= 2) &&
    (activeDayHitRate >= 0.25 ||
      matchingDaysCount >= 6 ||
      recent14dDaysCount >= 4);

  // 2) Specific weekday routine (e.g. regularly live on Wednesdays around this hour)
  const fitsWeekdayRoutine =
    sameWeekdayRecent14d >= 1 &&
    sameWeekdayMinutes >= 60 &&
    (sameWeekdayMatches >= 3 ||
      (sameWeekdayMatches >= 2 && sameWeekdayHitRate >= 0.65));

  const isUsuallyLiveNow = fitsGeneralRoutine || fitsWeekdayRoutine;

  const rawConfidence = Math.round(
    Math.min(
      98,
      Math.max(
        isUsuallyLiveNow ? 38 : 0,
        activeDayHitRate * 48 +
          Math.min(1, recent14dDaysCount / 5) * 30 +
          Math.min(1, sameWeekdayMatches / 3) * 20
      )
    )
  );

  const scoreMinutes = Math.round(
    weightedTotalScore + (isUsuallyLiveNow ? rawConfidence * 1.5 : 0)
  );

  if (!isUsuallyLiveNow) {
    return {
      isUsuallyLiveNow: false,
      confidencePct: 0,
      scoreMinutes,
      windowMinutesAllDays: Math.round(windowMinutesAllDays),
      sameWeekdayMinutes: Math.round(sameWeekdayMinutes),
      matchingDaysCount,
      recent14dDaysCount,
      activeDays30d,
      label: '',
      isExpectedSoon: false,
      badgeText: '',
    };
  }

  const prefersNextHour = weightedNextScore > weightedCurScore * 1.35;
  const isExpectedSoon = prefersNextHour || (weightedCurScore < 15 && weightedNextScore >= 20);
  const badgeText = isExpectedSoon ? 'Expected' : 'Usual';
  const targetHourStr = pad2(prefersNextHour ? nextHour : curHour);
  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const summarySuffix =
    fitsWeekdayRoutine &&
    (sameWeekdayMatches === matchingDaysCount || !fitsGeneralRoutine)
      ? ` (${sameWeekdayMatches}/${Math.max(sameWeekdayActiveDays30d, sameWeekdayMatches)} ${weekdayNames[curWeekday]}s)`
      : ` (${matchingDaysCount}/${activeDays30d} active days)`;

  const label = isExpectedSoon
    ? `Expected (< 1 hr) · ${rawConfidence}% match · Usually starts ~${targetHourStr}:00${summarySuffix}`
    : `Usual · ${rawConfidence}% match · Usually live ~${targetHourStr}:00${summarySuffix}`;

  return {
    isUsuallyLiveNow: true,
    confidencePct: rawConfidence,
    scoreMinutes,
    windowMinutesAllDays: Math.round(windowMinutesAllDays),
    sameWeekdayMinutes: Math.round(sameWeekdayMinutes),
    matchingDaysCount,
    recent14dDaysCount,
    activeDays30d,
    label,
    isExpectedSoon,
    badgeText,
  };
}

export function computeActivitySummary(
  model: ModelRecord,
  now = new Date()
): ActivitySummary {
  const heatmap: number[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => 0)
  );
  const hourTotals = Array.from({ length: 24 }, () => 0);
  const activeDates = new Set<string>();

  const cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  let totalMinutes = 0;

  if (model.presenceHours) {
    for (const [key, mins] of Object.entries(model.presenceHours)) {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(key);
      if (!match || !Number.isFinite(mins) || mins <= 0) continue;

      const year = Number.parseInt(match[1], 10);
      const month = Number.parseInt(match[2], 10) - 1;
      const day = Number.parseInt(match[3], 10);
      const hour = Number.parseInt(match[4], 10);
      if (hour < 0 || hour > 23) continue;

      const dt = new Date(year, month, day, hour, 0, 0, 0);
      if (dt.getTime() < cutoffMs) continue;

      const jsDay = dt.getDay(); // Sun=0..Sat=6
      const monIdx = (jsDay + 6) % 7; // Mon=0..Sun=6

      heatmap[monIdx][hour] += mins;
      hourTotals[hour] += mins;
      totalMinutes += mins;
      activeDates.add(key.slice(0, 10));
    }
  }

  let maxCellMinutes = 0;
  for (let d = 0; d < 7; d += 1) {
    for (let h = 0; h < 24; h += 1) {
      if (heatmap[d][h] > maxCellMinutes) {
        maxCellMinutes = heatmap[d][h];
      }
    }
  }

  let peakWindowLabel = 'No tracked window yet';
  if (totalMinutes > 0) {
    let bestHour = 0;
    let bestVal = -1;
    for (let h = 0; h < 24; h += 1) {
      const windowSum = hourTotals[h] + hourTotals[(h + 1) % 24];
      if (windowSum > bestVal) {
        bestVal = windowSum;
        bestHour = h;
      }
    }
    const endHour = (bestHour + 2) % 24;
    peakWindowLabel = `${pad2(bestHour)}:00 – ${pad2(endHour)}:00`;
  }

  const tracked30DayHours = Number((totalMinutes / 60).toFixed(1));
  const trackedAvgHoursPerDay = Number((tracked30DayHours / 30).toFixed(2));

  return {
    tracked30DayHours,
    trackedAvgHoursPerDay,
    activeDaysLast30: activeDates.size,
    heatmap,
    maxCellMinutes,
    peakWindowLabel,
  };
}

export type ScheduleConsistencyMode = 'consistent' | 'all';

export interface MatrixModelItem {
  id: string;
  username: string;
  displayName: string;
  tierId: string;
  thumbnail?: string;
  minutes: number;
  hours: number;
  occurrences30d: number;
  recent14dOccurrences: number;
  weeksInWindow: number;
  avgMinutesPerAppearance: number;
  isConsistent: boolean;
  recencyScore: number;
  tierWeight: number;
}

export interface ScheduleMatrixCell {
  dayIndex: number; // 0 = Mon .. 6 = Sun
  dayName: string;
  dayShort: string;
  hour: number;
  hourLabel: string;
  timeWindowLabel: string;
  weekdayCountInWindow: number;
  activeModelCount: number;
  totalPoolCount: number;
  consistentModelCount: number;
  avgConcurrent: number;
  tierWeightedScore: number;
  totalMinutes: number;
  totalHours: number;
  models: MatrixModelItem[];
}

export interface WatchlistScheduleMatrixResult {
  matrix: ScheduleMatrixCell[][]; // [dayIndex 0..6][hour 0..23]
  maxModelCount: number;
  maxAvgConcurrent: number;
  maxTierWeightedScore: number;
  maxMinutes: number;
  totalModelsConsidered: number;
  modelsWithScheduleData: number;
  totalBroadcastHours30d: number;
  consistencyMode: ScheduleConsistencyMode;
  peakWindow: {
    dayIndex: number;
    dayName: string;
    dayShort: string;
    startHour: number;
    endHour: number;
    label: string;
    modelCount: number;
    avgConcurrent: number;
    totalHours: number;
    topModels: MatrixModelItem[];
  };
  mostActiveDay: {
    dayIndex: number;
    dayName: string;
    dayShort: string;
    totalHours: number;
    activeModelCount: number;
  };
  currentSlot: {
    dayIndex: number;
    dayName: string;
    dayShort: string;
    hour: number;
    hourLabel: string;
    timeWindowLabel: string;
    activeModelCount: number;
    avgConcurrent: number;
    models: MatrixModelItem[];
  };
  upcoming2Hours: {
    expectedModelCount: number;
    models: MatrixModelItem[];
  };
}

export interface ScheduleMatrixOptions {
  tierId?: string;
  now?: Date;
  tiers?: TierDefinition[];
  consistencyMode?: ScheduleConsistencyMode;
}

const MATRIX_DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const MATRIX_DAY_SHORTS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function buildTierWeightMap(tiers?: TierDefinition[]): Map<string, number> {
  const weights = new Map<string, number>();
  if (!tiers || tiers.length === 0) {
    return weights;
  }
  const sorted = [...tiers].sort((a, b) => a.order - b.order);
  const total = sorted.length;
  sorted.forEach((tier, idx) => {
    // Top custom tier gets highest multiplier; gracefully scales down across custom playlists
    const weight = Number((1 + ((total - 1 - idx) / Math.max(1, total)) * 1.5).toFixed(2));
    weights.set(tier.id, weight);
  });
  return weights;
}

function countWeekdaysInWindow(now: Date, daysWindow = 30): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const anchor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  for (let offset = 0; offset < daysWindow; offset += 1) {
    const dt = new Date(anchor.getTime() - offset * 24 * 60 * 60 * 1000);
    const monIdx = (dt.getDay() + 6) % 7;
    counts[monIdx] += 1;
  }
  return counts.map((c) => Math.max(1, c));
}

export function computeWatchlistScheduleMatrix(
  models: ModelRecord[],
  optionsOrTierSet?: ScheduleMatrixOptions | Set<string>
): WatchlistScheduleMatrixResult {
  const options: ScheduleMatrixOptions =
    optionsOrTierSet instanceof Set ? {} : optionsOrTierSet ?? {};
  const tierFilterSet = optionsOrTierSet instanceof Set ? optionsOrTierSet : null;
  const now = options.now ?? new Date();
  const selectedTier = options.tierId;
  const consistencyMode: ScheduleConsistencyMode = options.consistencyMode ?? 'all';
  const tierWeightMap = buildTierWeightMap(options.tiers);

  const targetModels = models.filter((m) => {
    if (m.deletedAt) return false;
    if (tierFilterSet) {
      return tierFilterSet.has(m.tierId);
    }
    if (selectedTier && selectedTier !== 'all' && m.tierId !== selectedTier) {
      return false;
    }
    return true;
  });

  const weekdayCounts = countWeekdaysInWindow(now, 30);

  const matrix: ScheduleMatrixCell[][] = Array.from({ length: 7 }, (_, d) =>
    Array.from({ length: 24 }, (_, h) => {
      const startH = pad2(h);
      const endH = pad2((h + 1) % 24);
      return {
        dayIndex: d,
        dayName: MATRIX_DAY_NAMES[d],
        dayShort: MATRIX_DAY_SHORTS[d],
        hour: h,
        hourLabel: `${startH}:00`,
        timeWindowLabel: `${startH}:00 – ${endH}:00`,
        weekdayCountInWindow: weekdayCounts[d],
        activeModelCount: 0,
        totalPoolCount: 0,
        consistentModelCount: 0,
        avgConcurrent: 0,
        tierWeightedScore: 0,
        totalMinutes: 0,
        totalHours: 0,
        models: [],
      };
    })
  );

  const cutoffMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  const recent14dMs = now.getTime() - 14 * 24 * 60 * 60 * 1000;
  const modelsWithData = new Set<string>();
  let totalTrackedMinutes = 0;

  for (const model of targetModels) {
    if (!model.presenceHours) continue;

    const modelTierWeight =
      model.tierId === 'inbox' ? 0.65 : tierWeightMap.get(model.tierId) ?? 1.0;

    interface SlotAccum {
      minutes: number;
      dates30d: Set<string>;
      dates14d: Set<string>;
      weightedMins: number;
    }

    const modelSlots: SlotAccum[][] = Array.from({ length: 7 }, () =>
      Array.from({ length: 24 }, () => ({
        minutes: 0,
        dates30d: new Set<string>(),
        dates14d: new Set<string>(),
        weightedMins: 0,
      }))
    );
    let hasValidData = false;

    for (const [key, mins] of Object.entries(model.presenceHours)) {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(key);
      if (!match || !Number.isFinite(mins) || mins <= 0) continue;

      const year = Number.parseInt(match[1], 10);
      const month = Number.parseInt(match[2], 10) - 1;
      const day = Number.parseInt(match[3], 10);
      const hour = Number.parseInt(match[4], 10);
      if (hour < 0 || hour > 23) continue;

      const dt = new Date(year, month, day, hour, 0, 0, 0);
      const dtMs = dt.getTime();
      if (dtMs < cutoffMs) continue;

      // Suppress brief logoff tail (<= 10m) immediately following >= 25m in prior hour
      if (mins <= 10) {
        const prevDt = new Date(dtMs - 60 * 60 * 1000);
        const prevKey = getHourBucketKey(prevDt);
        const prevMins = model.presenceHours[prevKey];
        if (typeof prevMins === 'number' && Number.isFinite(prevMins) && prevMins >= 25) {
          continue;
        }
      }

      const jsDay = dt.getDay(); // Sun=0..Sat=6
      const monIdx = (jsDay + 6) % 7; // Mon=0..Sun=6
      const dateStamp = `${match[1]}-${match[2]}-${match[3]}`;
      const isRecent = dtMs >= recent14dMs;
      const recencyMult = isRecent ? 1.5 : 1.0;

      const slot = modelSlots[monIdx][hour];
      slot.minutes += mins;
      slot.dates30d.add(dateStamp);
      if (isRecent) {
        slot.dates14d.add(dateStamp);
      }
      slot.weightedMins += mins * recencyMult;
      hasValidData = true;
    }

    if (hasValidData) {
      let modelIncludedInAnySlot = false;

      for (let d = 0; d < 7; d += 1) {
        const weeksInWindow = weekdayCounts[d];
        for (let h = 0; h < 24; h += 1) {
          const slot = modelSlots[d][h];
          if (slot.minutes <= 0) continue;

          const occurrences30d = slot.dates30d.size;
          const recent14dOccurrences = slot.dates14d.size;
          const isConsistent =
            occurrences30d >= 2 || (recent14dOccurrences >= 1 && slot.minutes >= 45);
          const avgMins = Math.round(slot.minutes / Math.max(1, occurrences30d));
          const recencyScore = Number(
            ((slot.weightedMins / 60) * (occurrences30d / weeksInWindow)).toFixed(2)
          );

          const cell = matrix[d][h];
          cell.totalPoolCount += 1;
          if (isConsistent) {
            cell.consistentModelCount += 1;
          }

          if (consistencyMode === 'consistent' && !isConsistent) {
            continue;
          }

          modelIncludedInAnySlot = true;
          cell.totalMinutes += slot.minutes;
          totalTrackedMinutes += slot.minutes;
          cell.models.push({
            id: model.id,
            username: model.username,
            displayName: model.displayName || model.username,
            tierId: model.tierId,
            thumbnail: model.thumbnail,
            minutes: Math.round(slot.minutes),
            hours: Number((slot.minutes / 60).toFixed(1)),
            occurrences30d,
            recent14dOccurrences,
            weeksInWindow,
            avgMinutesPerAppearance: avgMins,
            isConsistent,
            recencyScore,
            tierWeight: modelTierWeight,
          });
        }
      }

      if (modelIncludedInAnySlot || consistencyMode === 'all') {
        modelsWithData.add(model.id);
      }
    }
  }

  let maxModelCount = 0;
  let maxAvgConcurrent = 0;
  let maxTierWeightedScore = 0;
  let maxMinutes = 0;

  for (let d = 0; d < 7; d += 1) {
    const weeks = weekdayCounts[d];
    for (let h = 0; h < 24; h += 1) {
      const cell = matrix[d][h];
      cell.models.sort((a, b) => {
        if (b.occurrences30d !== a.occurrences30d) {
          return b.occurrences30d - a.occurrences30d;
        }
        if (b.recencyScore !== a.recencyScore) {
          return b.recencyScore - a.recencyScore;
        }
        return b.minutes - a.minutes;
      });
      cell.activeModelCount = cell.models.length;
      cell.totalHours = Number((cell.totalMinutes / 60).toFixed(1));

      let occurrenceSum = 0;
      let weightedSum = 0;
      for (const item of cell.models) {
        occurrenceSum += item.occurrences30d;
        const recentBonus = item.recent14dOccurrences > 0 ? 1.15 : 0.9;
        weightedSum += (item.occurrences30d / weeks) * item.tierWeight * recentBonus;
      }

      cell.avgConcurrent = Number((occurrenceSum / weeks).toFixed(1));
      cell.tierWeightedScore = Number(weightedSum.toFixed(1));

      if (cell.activeModelCount > maxModelCount) {
        maxModelCount = cell.activeModelCount;
      }
      if (cell.avgConcurrent > maxAvgConcurrent) {
        maxAvgConcurrent = cell.avgConcurrent;
      }
      if (cell.tierWeightedScore > maxTierWeightedScore) {
        maxTierWeightedScore = cell.tierWeightedScore;
      }
      if (cell.totalMinutes > maxMinutes) {
        maxMinutes = cell.totalMinutes;
      }
    }
  }

  // Find 2-hour peak window across the entire week
  let bestDay = 4; // default Friday
  let bestStartHour = 21;
  let bestWindowRankScore = -1;
  let bestWindowModelCount = 0;
  let bestWindowAvgConcurrent = 0;
  let bestWindowTotalMins = 0;
  let bestWindowTopModels: MatrixModelItem[] = [];

  for (let d = 0; d < 7; d += 1) {
    for (let h = 0; h < 24; h += 1) {
      const hNext = (h + 1) % 24;
      const dNext = hNext === 0 ? (d + 1) % 7 : d;
      const combined = new Map<string, MatrixModelItem>();
      for (const m of matrix[d][h].models) {
        combined.set(m.id, { ...m });
      }
      for (const m of matrix[dNext][hNext].models) {
        const existing = combined.get(m.id);
        if (existing) {
          existing.minutes += m.minutes;
          existing.hours = Number((existing.minutes / 60).toFixed(1));
          existing.occurrences30d = Math.max(existing.occurrences30d, m.occurrences30d);
          existing.recent14dOccurrences = Math.max(
            existing.recent14dOccurrences,
            m.recent14dOccurrences
          );
          existing.recencyScore = Math.max(existing.recencyScore, m.recencyScore);
        } else {
          combined.set(m.id, { ...m });
        }
      }

      const distinctCount = combined.size;
      const totalMins =
        matrix[d][h].totalMinutes + matrix[dNext][hNext].totalMinutes;
      const avgConcurrentPair = Number(
        ((matrix[d][h].avgConcurrent + matrix[dNext][hNext].avgConcurrent) / 2).toFixed(1)
      );
      const rankScore =
        consistencyMode === 'consistent'
          ? avgConcurrentPair * 1000 + distinctCount * 10 + totalMins / 600
          : distinctCount * 1000 + avgConcurrentPair * 100 + totalMins / 600;

      if (
        (distinctCount > 0 || totalMins > 0) &&
        (rankScore > bestWindowRankScore ||
          (rankScore === bestWindowRankScore && totalMins > bestWindowTotalMins))
      ) {
        bestWindowRankScore = rankScore;
        bestWindowModelCount = distinctCount;
        bestWindowAvgConcurrent = avgConcurrentPair;
        bestWindowTotalMins = totalMins;
        bestDay = d;
        bestStartHour = h;
        bestWindowTopModels = Array.from(combined.values()).sort(
          (a, b) =>
            b.occurrences30d - a.occurrences30d ||
            b.recencyScore - a.recencyScore ||
            b.minutes - a.minutes
        );
      }
    }
  }

  const peakEndHour = (bestStartHour + 2) % 24;
  const peakWindow = {
    dayIndex: bestDay,
    dayName: MATRIX_DAY_NAMES[bestDay],
    dayShort: MATRIX_DAY_SHORTS[bestDay],
    startHour: bestStartHour,
    endHour: peakEndHour,
    label: `${MATRIX_DAY_SHORTS[bestDay]} ${pad2(bestStartHour)}:00 – ${pad2(
      peakEndHour
    )}:00`,
    modelCount: bestWindowModelCount,
    avgConcurrent: bestWindowAvgConcurrent,
    totalHours: Number((bestWindowTotalMins / 60).toFixed(1)),
    topModels: bestWindowTopModels.slice(0, 5),
  };

  // Find most active day of the week
  let mostActiveDayIdx = 5; // default Saturday
  let mostActiveDayMins = 0;
  let mostActiveDayDistinctModels = 0;

  for (let d = 0; d < 7; d += 1) {
    let dayMins = 0;
    const dayModelIds = new Set<string>();
    for (let h = 0; h < 24; h += 1) {
      dayMins += matrix[d][h].totalMinutes;
      for (const m of matrix[d][h].models) {
        dayModelIds.add(m.id);
      }
    }
    if (dayMins > mostActiveDayMins) {
      mostActiveDayMins = dayMins;
      mostActiveDayIdx = d;
      mostActiveDayDistinctModels = dayModelIds.size;
    }
  }

  const mostActiveDay = {
    dayIndex: mostActiveDayIdx,
    dayName: MATRIX_DAY_NAMES[mostActiveDayIdx],
    dayShort: MATRIX_DAY_SHORTS[mostActiveDayIdx],
    totalHours: Number((Math.max(0, mostActiveDayMins) / 60).toFixed(1)),
    activeModelCount: mostActiveDayDistinctModels,
  };

  // Current slot info
  const curDay = (now.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const curHour = now.getHours();
  const currentCell = matrix[curDay][curHour];

  const currentSlot = {
    dayIndex: curDay,
    dayName: MATRIX_DAY_NAMES[curDay],
    dayShort: MATRIX_DAY_SHORTS[curDay],
    hour: curHour,
    hourLabel: currentCell.hourLabel,
    timeWindowLabel: currentCell.timeWindowLabel,
    activeModelCount: currentCell.activeModelCount,
    avgConcurrent: currentCell.avgConcurrent,
    models: currentCell.models,
  };

  // Upcoming 2 hours
  const up1H = (curHour + 1) % 24;
  const up1Day = up1H === 0 ? (curDay + 1) % 7 : curDay;
  const up2H = (curHour + 2) % 24;
  const up2Day = up2H <= 1 ? (curDay + 1) % 7 : curDay;

  const upcomingMap = new Map<string, MatrixModelItem>();
  for (const m of matrix[up1Day][up1H].models) {
    upcomingMap.set(m.id, { ...m });
  }
  for (const m of matrix[up2Day][up2H].models) {
    if (!upcomingMap.has(m.id)) {
      upcomingMap.set(m.id, { ...m });
    }
  }

  const upcomingModels = Array.from(upcomingMap.values()).sort(
    (a, b) =>
      b.occurrences30d - a.occurrences30d ||
      b.recencyScore - a.recencyScore ||
      b.minutes - a.minutes
  );

  return {
    matrix,
    maxModelCount,
    maxAvgConcurrent,
    maxTierWeightedScore,
    maxMinutes,
    totalModelsConsidered: targetModels.length,
    modelsWithScheduleData: modelsWithData.size,
    totalBroadcastHours30d: Number((totalTrackedMinutes / 60).toFixed(1)),
    consistencyMode,
    peakWindow,
    mostActiveDay,
    currentSlot,
    upcoming2Hours: {
      expectedModelCount: upcomingModels.length,
      models: upcomingModels,
    },
  };
}

export interface TopNavModelMetrics {
  totalCount: number;
  new3dCount: number;
  active7dCount: number;
  active7dPct: number;
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Computes the compact TopNav watchlist summary:
 *  - totalCount: total active tracked models
 *  - new3dCount: models added in the last 3 days across any tier/playlist
 *  - active7dCount / active7dPct: models seen live or with logged presence in the last 7 days
 */
export function computeTopNavModelMetrics(
  models: ModelRecord[],
  liveRoomsByUsername: Record<string, LiveRoomInfo>,
  nowMs = Date.now()
): TopNavModelMetrics {
  const totalCount = models.length;
  const cutoff3dMs = nowMs - THREE_DAYS_MS;
  const cutoff7dMs = nowMs - SEVEN_DAYS_MS;
  const maxFutureSlotMs = nowMs + 3_600_000;

  let new3dCount = 0;
  let active7dCount = 0;

  for (const model of models) {
    const createdMs = Date.parse(model.createdAt);
    if (Number.isFinite(createdMs) && createdMs >= cutoff3dMs) {
      new3dCount += 1;
    }

    const uname = (model.username || '').trim().toLowerCase();
    if (uname && liveRoomsByUsername[uname]) {
      active7dCount += 1;
      continue;
    }

    const lastSeenMs = model.lastSeenLiveAt ? Date.parse(model.lastSeenLiveAt) : NaN;
    if (Number.isFinite(lastSeenMs) && lastSeenMs >= cutoff7dMs) {
      active7dCount += 1;
      continue;
    }

    let seenInBuckets = false;
    if (model.presenceHours) {
      for (const [key, val] of Object.entries(model.presenceHours)) {
        if (!val || val <= 0) continue;
        const slotMs = Date.parse(`${key}:00:00`);
        if (Number.isFinite(slotMs) && slotMs >= cutoff7dMs && slotMs <= maxFutureSlotMs) {
          seenInBuckets = true;
          break;
        }
      }
    }
    if (seenInBuckets) {
      active7dCount += 1;
    }
  }

  const active7dPct =
    totalCount > 0 ? Math.round((active7dCount / totalCount) * 100) : 0;

  return {
    totalCount,
    new3dCount,
    active7dCount,
    active7dPct,
  };
}
