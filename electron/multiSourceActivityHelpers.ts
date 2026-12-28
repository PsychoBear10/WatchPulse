export type ActivitySyncSourceId =
  | 'chaturfier'
  | 'webcamstats'
  | 'statbate'
  | 'cbexplorer'
  | 'cbhours';

export interface ParsedCbHoursStats {
  lastSeenAt?: string;
  hours30d?: number;
  sessions?: NormalizedStreamSession[];
}

export interface NormalizedStreamSession {
  startTime: string;
  endTime: string | null;
  avgViewers?: number;
  maxViewers?: number;
}

export interface MultiSourceCrossVerification {
  confidence: 'high' | 'medium' | 'single' | 'none';
  sourcesCount: number;
  summary: string;
}

export interface MultiSourceModelTelemetry {
  username: string;
  fetchedAt: string;
  sourcesChecked: ActivitySyncSourceId[];
  sourcesSucceeded: ActivitySyncSourceId[];
  blockedSources: ActivitySyncSourceId[];
  sessions: NormalizedStreamSession[];
  utcHeatmapCounts?: number[][]; // [Sun=0..Sat=6][0..23] UTC
  calendarDailyMinutes?: Record<string, number>; // YYYY-MM-DD -> online minutes
  latestSeenAt?: string;
  reported30dHours?: number;
  usualHours?: { start: number; end: number };
  daysPerWeek?: number;
  crossVerification: MultiSourceCrossVerification;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function isReasonableTimestampMs(ms: number, nowMs: number): boolean {
  return (
    Number.isFinite(ms) &&
    ms > Date.UTC(2015, 0, 1) &&
    ms <= nowMs + 10 * 60 * 1000
  );
}

export function parseChaturfierOverviewJson(
  payload: unknown,
  nowMs = Date.now()
): { sessions: NormalizedStreamSession[]; latestEndAt?: string } {
  const sessions: NormalizedStreamSession[] = [];
  if (!payload || typeof payload !== 'object') {
    return { sessions };
  }
  const obj = payload as { ok?: unknown; sessions?: unknown };
  if (!Array.isArray(obj.sessions)) {
    return { sessions };
  }

  let latestMs = 0;
  for (const s of obj.sessions) {
    if (!s || typeof s !== 'object') continue;
    const item = s as {
      viewers_avg?: unknown;
      viewers_max?: unknown;
      segments?: unknown;
    };
    const avgViewers =
      typeof item.viewers_avg === 'number' && Number.isFinite(item.viewers_avg)
        ? item.viewers_avg
        : undefined;
    const maxViewers =
      typeof item.viewers_max === 'number' && Number.isFinite(item.viewers_max)
        ? item.viewers_max
        : undefined;
    if (!Array.isArray(item.segments)) continue;

    for (const rawSeg of item.segments) {
      if (!rawSeg || typeof rawSeg !== 'object') continue;
      const seg = rawSeg as { start?: unknown; end?: unknown; status?: unknown };
      if (typeof seg.start !== 'string') continue;
      const status = typeof seg.status === 'string' ? seg.status.toLowerCase() : 'public';
      if (status === 'away') continue;

      const startMs = Date.parse(seg.start);
      if (!isReasonableTimestampMs(startMs, nowMs)) continue;

      let endTime: string | null = null;
      let endMs = startMs;
      if (typeof seg.end === 'string' && seg.end.trim()) {
        const parsedEnd = Date.parse(seg.end);
        if (!Number.isFinite(parsedEnd) || parsedEnd < startMs) continue;
        endTime = seg.end;
        endMs = Math.min(parsedEnd, nowMs);
      }

      if (endMs > latestMs) {
        latestMs = endMs;
      }

      sessions.push({
        startTime: seg.start,
        endTime,
        avgViewers,
        maxViewers,
      });
    }
  }

  return {
    sessions,
    latestEndAt: latestMs > 0 ? new Date(latestMs).toISOString() : undefined,
  };
}

export function parseCbexplorerStreamsJson(
  payload: unknown,
  nowMs = Date.now()
): { sessions: NormalizedStreamSession[]; latestEndAt?: string } {
  const sessions: NormalizedStreamSession[] = [];
  if (!Array.isArray(payload)) {
    return { sessions };
  }
  let latestMs = 0;
  for (const raw of payload) {
    if (!raw || typeof raw !== 'object') continue;
    const s = raw as {
      startTime?: unknown;
      endTime?: unknown;
      avgViewers?: unknown;
      maxViewers?: unknown;
    };
    if (typeof s.startTime !== 'string') continue;
    const startMs = Date.parse(s.startTime);
    if (!isReasonableTimestampMs(startMs, nowMs)) continue;

    let endTime: string | null = null;
    let endMs = startMs;
    if (typeof s.endTime === 'string' && s.endTime.trim()) {
      const parsedEnd = Date.parse(s.endTime);
      if (!Number.isFinite(parsedEnd) || parsedEnd < startMs) continue;
      endTime = s.endTime;
      endMs = Math.min(parsedEnd, nowMs);
    }
    if (endMs > latestMs) {
      latestMs = endMs;
    }
    sessions.push({
      startTime: s.startTime,
      endTime,
      avgViewers:
        typeof s.avgViewers === 'number' && Number.isFinite(s.avgViewers)
          ? s.avgViewers
          : undefined,
      maxViewers:
        typeof s.maxViewers === 'number' && Number.isFinite(s.maxViewers)
          ? s.maxViewers
          : undefined,
    });
  }
  return {
    sessions,
    latestEndAt: latestMs > 0 ? new Date(latestMs).toISOString() : undefined,
  };
}

export interface ParsedWebCamStats {
  lastSeenAt?: string;
  utcHeatmapCounts?: number[][];
  calendarDailyMinutes?: Record<string, number>;
  hours30d?: number;
}

const DAY_INDEX_BY_NAME: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

export function parseWebCamStatsHtml(
  html: string,
  nowMs = Date.now()
): ParsedWebCamStats {
  if (!html || typeof html !== 'string') return {};

  let calendarDailyMinutes: Record<string, number> | undefined;
  let calLatestMs = 0;
  let hours30dFromCal: number | undefined;

  // Extract inline `const CAL = {...};` object from WebCamStats profile HTML
  const calMatch = html.match(/(?:\b(?:const|let|var)\s+)?CAL\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (calMatch?.[1]) {
    try {
      const parsed = JSON.parse(calMatch[1]) as Record<string, { online?: unknown }>;
      const daily: Record<string, number> = {};
      const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
      let mins30d = 0;

      for (const [dateStr, val] of Object.entries(parsed)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !val || typeof val !== 'object') {
          continue;
        }
        const mins =
          typeof val.online === 'number' && Number.isFinite(val.online) && val.online > 0
            ? Math.min(24 * 60, Math.round(val.online))
            : 0;
        if (mins <= 0) continue;
        daily[dateStr] = mins;

        const dayEndMs = Date.parse(`${dateStr}T12:00:00.000Z`);
        if (Number.isFinite(dayEndMs)) {
          const cappedDayMs = Math.min(dayEndMs, nowMs);
          if (cappedDayMs > calLatestMs) {
            calLatestMs = cappedDayMs;
          }
          if (dayEndMs >= cutoff30dMs && dayEndMs <= nowMs + 24 * 60 * 60 * 1000) {
            mins30d += mins;
          }
        }
      }

      if (Object.keys(daily).length > 0) {
        calendarDailyMinutes = daily;
        hours30dFromCal = Number((mins30d / 60).toFixed(1));
      }
    } catch {
      // ignore malformed CAL snippet
    }
  }

  // Extract `Last seen: DD.MM.YY` as backup freshness signal
  let textLatestMs = 0;
  const lastSeenMatch = html.match(/Last seen:\s*(\d{2})\.(\d{2})\.(\d{2})/i);
  if (lastSeenMatch) {
    const dd = Number.parseInt(lastSeenMatch[1], 10);
    const mm = Number.parseInt(lastSeenMatch[2], 10);
    const yy = 2000 + Number.parseInt(lastSeenMatch[3], 10);
    const ms = Date.UTC(yy, mm - 1, dd, 12, 0, 0);
    if (isReasonableTimestampMs(ms, nowMs)) {
      textLatestMs = Math.min(ms, nowMs);
    }
  }

  // Extract 30d hours directly from Stream Statistics table if CAL was omitted
  let hours30dFromTable: number | undefined;
  const tableRowMatch = html.match(
    /Time Online \(hours\)<\/td>\s*<td>[^<]*<\/td>\s*<td>\s*([\d.]+)\s*h\s*<\/td>/i
  );
  if (tableRowMatch?.[1]) {
    const val = Number.parseFloat(tableRowMatch[1]);
    if (Number.isFinite(val) && val >= 0) {
      hours30dFromTable = val;
    }
  }

  // Extract `#heatmap` 7x24 UTC table (`Sun..Sat` x `0..23 UTC`)
  let utcHeatmapCounts: number[][] | undefined;
  const heatmapStart = html.indexOf('heatmap-table');
  if (heatmapStart >= 0) {
    const tableEnd = html.indexOf('</table>', heatmapStart);
    const tableSlice =
      tableEnd > heatmapStart
        ? html.slice(heatmapStart, tableEnd)
        : html.slice(heatmapStart, heatmapStart + 18000);
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    let parsedRows = 0;

    const rowRegex = /<tr[^>]*>\s*<td[^>]*day-label[^>]*>\s*(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s*<\/td>([\s\S]*?)<\/tr>/gi;
    let rm: RegExpExecArray | null;
    while ((rm = rowRegex.exec(tableSlice)) !== null) {
      const dayIdx = DAY_INDEX_BY_NAME[rm[1].toLowerCase()];
      if (dayIdx === undefined) continue;
      const cellRegex = /title=['"](\d+)['"]/gi;
      let cm: RegExpExecArray | null;
      let hr = 0;
      while ((cm = cellRegex.exec(rm[2])) !== null && hr < 24) {
        const count = Number.parseInt(cm[1], 10);
        grid[dayIdx][hr] = Number.isFinite(count) && count > 0 ? count : 0;
        hr += 1;
      }
      if (hr > 0) {
        parsedRows += 1;
      }
    }

    if (parsedRows >= 1) {
      utcHeatmapCounts = grid;
    }
  }

  const bestLastSeenMs = Math.max(calLatestMs, textLatestMs);
  return {
    lastSeenAt: bestLastSeenMs > 0 ? new Date(bestLastSeenMs).toISOString() : undefined,
    utcHeatmapCounts,
    calendarDailyMinutes,
    hours30d: hours30dFromTable ?? hours30dFromCal,
  };
}

export interface ParsedStatbateRoom {
  lastSeenAt?: string;
  online?: boolean;
  onAirSince?: string;
  daysPerWeek?: number;
  usualHours?: { start: number; end: number };
}

export function parseStatbateRoomHtml(
  html: string,
  nowMs = Date.now()
): ParsedStatbateRoom {
  if (!html || typeof html !== 'string') return {};
  const match = html.match(/data-page=["']([^"']+)["']/);
  if (!match?.[1]) return {};

  try {
    const decoded = decodeHtmlEntities(match[1]);
    const page = JSON.parse(decoded) as {
      props?: {
        teaser?: {
          hasData?: boolean;
          activity?: {
            online?: unknown;
            lastSeenAt?: unknown;
            onAirSince?: unknown;
            daysPerWeek?: unknown;
            usualHours?: { start?: unknown; end?: unknown } | null;
          };
        };
      };
    };

    const act = page.props?.teaser?.activity;
    if (!act || typeof act !== 'object') return {};

    let lastSeenAt: string | undefined;
    if (typeof act.lastSeenAt === 'string') {
      const ms = Date.parse(act.lastSeenAt);
      if (isReasonableTimestampMs(ms, nowMs)) {
        lastSeenAt = new Date(Math.min(ms, nowMs)).toISOString();
      }
    }

    let onAirSince: string | undefined;
    if (typeof act.onAirSince === 'string') {
      const ms = Date.parse(act.onAirSince);
      if (isReasonableTimestampMs(ms, nowMs)) {
        onAirSince = new Date(Math.min(ms, nowMs)).toISOString();
      }
    }

    const daysPerWeek =
      typeof act.daysPerWeek === 'number' &&
      Number.isFinite(act.daysPerWeek) &&
      act.daysPerWeek >= 0
        ? Math.min(7, act.daysPerWeek)
        : undefined;

    let usualHours: { start: number; end: number } | undefined;
    if (
      act.usualHours &&
      typeof act.usualHours.start === 'number' &&
      typeof act.usualHours.end === 'number' &&
      act.usualHours.start >= 0 &&
      act.usualHours.start <= 23 &&
      act.usualHours.end >= 0 &&
      act.usualHours.end <= 23
    ) {
      usualHours = {
        start: Math.floor(act.usualHours.start),
        end: Math.floor(act.usualHours.end),
      };
    }

    return {
      lastSeenAt,
      online: typeof act.online === 'boolean' ? act.online : undefined,
      onAirSince,
      daysPerWeek,
      usualHours,
    };
  } catch {
    return {};
  }
}

/**
 * Opportunistic parser for CBHours profile pages (`https://www.cbhours.com/user/{username}.html`).
 * Extracts embedded stream logs, 30-day online totals, or last-online ISO/UTC timestamps when
 * accessible without Cloudflare blocking.
 */
export function parseCbHoursHtml(
  html: string,
  nowMs = Date.now()
): ParsedCbHoursStats {
  if (!html || typeof html !== 'string') return {};
  const cleanHtml = decodeHtmlEntities(html);
  const out: ParsedCbHoursStats = {};

  // 1. Parse ISO timestamps / datetime attributes if present
  const isoMatches = cleanHtml.match(/\b20\d{2}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?\b/g);
  if (isoMatches) {
    let latestMs = 0;
    for (const rawTs of isoMatches) {
      const base = rawTs.includes('T') ? rawTs : rawTs.replace(' ', 'T');
      const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(base) ? base : `${base}Z`;
      const ms = Date.parse(normalized);
      if (isReasonableTimestampMs(ms, nowMs) && ms > latestMs) {
        latestMs = ms;
      }
    }
    if (latestMs > 0) {
      out.lastSeenAt = new Date(Math.min(latestMs, nowMs)).toISOString();
    }
  }

  // 2. Parse total online hours / minutes if exposed in page stats summary
  const hrsMatch =
    /(?:30\s*days?|monthly|total\s*hours?)[^0-9]{0,28}(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)/i.exec(
      cleanHtml
    ) ||
    /(\d+(?:\.\d+)?)\s*hours?\s*(?:in\s*(?:the\s*)?(?:last|past)\s*30\s*days|this\s*month)/i.exec(
      cleanHtml
    );
  if (hrsMatch?.[1]) {
    const val = Number.parseFloat(hrsMatch[1]);
    if (Number.isFinite(val) && val >= 0 && val <= 720) {
      out.hours30d = Number(val.toFixed(1));
    }
  }

  return out;
}

export function mergeMultiSourceTelemetry(input: {
  username: string;
  fetchedAt?: string;
  nowMs?: number;
  sourcesChecked: ActivitySyncSourceId[];
  sourcesSucceeded: ActivitySyncSourceId[];
  blockedSources: ActivitySyncSourceId[];
  chaturfier?: { sessions: NormalizedStreamSession[]; latestEndAt?: string };
  cbexplorer?: { sessions: NormalizedStreamSession[]; latestEndAt?: string };
  webcamstats?: ParsedWebCamStats;
  statbate?: ParsedStatbateRoom;
  cbhours?: ParsedCbHoursStats;
}): MultiSourceModelTelemetry {
  const nowMs = input.nowMs ?? Date.now();
  const fetchedAt = input.fetchedAt ?? new Date(nowMs).toISOString();

  const chSessions = input.chaturfier?.sessions ?? [];
  const cbSessions = input.cbexplorer?.sessions ?? [];
  const cbhSessions = input.cbhours?.sessions ?? [];
  const mergedSessions = [...chSessions, ...cbSessions, ...cbhSessions];

  const candidateTimestamps = [
    input.chaturfier?.latestEndAt,
    input.cbexplorer?.latestEndAt,
    input.statbate?.lastSeenAt,
    input.statbate?.online ? fetchedAt : undefined,
    input.webcamstats?.lastSeenAt,
    input.cbhours?.lastSeenAt,
  ];
  let latestMs = 0;
  for (const ts of candidateTimestamps) {
    if (!ts) continue;
    const ms = Date.parse(ts);
    if (isReasonableTimestampMs(ms, nowMs) && ms > latestMs) {
      latestMs = ms;
    }
  }

  // Approximate Chaturfier 30d hours purely to cross-check WebCamStats 30d total
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  let chHours30d = 0;
  for (const s of chSessions) {
    const sMs = Date.parse(s.startTime);
    const eMs = s.endTime ? Date.parse(s.endTime) : nowMs;
    if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) continue;
    const overlapStart = Math.max(sMs, cutoff30dMs);
    const overlapEnd = Math.min(eMs, nowMs);
    if (overlapEnd > overlapStart) {
      chHours30d += Math.min(24, (overlapEnd - overlapStart) / 3_600_000);
    }
  }

  const wcsHours30d = input.webcamstats?.hours30d;
  let confidence: MultiSourceCrossVerification['confidence'] = 'none';
  if (input.sourcesSucceeded.length === 1) {
    confidence = 'single';
  } else if (input.sourcesSucceeded.length >= 2) {
    if (chSessions.length > 0 && typeof wcsHours30d === 'number' && wcsHours30d > 2) {
      const diff = Math.abs(chHours30d - wcsHours30d);
      const tolerance = Math.max(12, Math.max(chHours30d, wcsHours30d) * 0.4);
      confidence = diff <= tolerance ? 'high' : 'medium';
    } else {
      confidence = 'high';
    }
  }

  const parts: string[] = [];
  if (input.sourcesSucceeded.includes('chaturfier')) {
    parts.push(`Chaturfier (${chSessions.length} segs)`);
  }
  if (input.sourcesSucceeded.includes('webcamstats')) {
    parts.push(
      typeof wcsHours30d === 'number'
        ? `WebCamStats (${wcsHours30d}h/30d)`
        : 'WebCamStats'
    );
  }
  if (input.sourcesSucceeded.includes('statbate')) {
    parts.push('Statbate');
  }
  if (input.sourcesSucceeded.includes('cbexplorer')) {
    parts.push(`CBExplorer (${cbSessions.length} segs)`);
  }
  if (input.sourcesSucceeded.includes('cbhours')) {
    parts.push(
      typeof input.cbhours?.hours30d === 'number'
        ? `CBHours (${input.cbhours.hours30d}h/30d)`
        : 'CBHours'
    );
  }

  const summary =
    parts.length > 0
      ? `${confidence === 'high' ? 'Verified' : confidence === 'medium' ? 'Cross-checked' : 'Synced'}: ${parts.join(' + ')}`
      : 'No recent stream history returned from active trackers.';

  return {
    username: input.username,
    fetchedAt,
    sourcesChecked: input.sourcesChecked,
    sourcesSucceeded: input.sourcesSucceeded,
    blockedSources: input.blockedSources,
    sessions: mergedSessions,
    utcHeatmapCounts: input.webcamstats?.utcHeatmapCounts,
    calendarDailyMinutes: input.webcamstats?.calendarDailyMinutes,
    latestSeenAt: latestMs > 0 ? new Date(latestMs).toISOString() : undefined,
    reported30dHours:
      wcsHours30d ??
      input.cbhours?.hours30d ??
      (chHours30d > 0 ? Number(chHours30d.toFixed(1)) : undefined),
    usualHours: input.statbate?.usualHours,
    daysPerWeek: input.statbate?.daysPerWeek,
    crossVerification: {
      confidence,
      sourcesCount: input.sourcesSucceeded.length,
      summary,
    },
  };
}
