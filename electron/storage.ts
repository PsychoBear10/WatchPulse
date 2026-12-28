import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AppData,
  BackgroundPreset,
  DvrSettings,
  LiveFeedConfig,
  ManualActivityStats,
  ModelRecord,
  ModelStrikeEntry,
  PendingTierReview,
  ProxyZoneId,
  SnapshotSettings,
  StrikePresetSettings,
  ThemeMode,
  ThemePalette,
  TraySettings,
  UrlTemplates,
  VaultMarker,
  VaultMarkerKind,
  ViewerHourlyBucket,
} from './types';

const LEGACY_PROXY_BASE_ZONES = new Set(['AS-IN', 'AS-SEA', 'AS-ME', 'AS-CA', 'EU', 'NA', 'SA', 'EA/O']);
const VALID_PROXY_SLOT_ZONES = new Set([
  'AS-IN-1', 'AS-IN-2', 'AS-SEA-1', 'AS-SEA-2', 'AS-ME-1', 'AS-ME-2', 'AS-CA-1', 'AS-CA-2',
  'EU-1', 'EU-2', 'NA-1', 'NA-2', 'SA-1', 'SA-2', 'EA/O-1', 'EA/O-2',
]);

function normalizeProxySlotLegacy(val: string): string {
  return LEGACY_PROXY_BASE_ZONES.has(val) ? `${val}-1` : val;
}

function normalizeDisabledProxyZones(rawList: unknown): ProxyZoneId[] {
  if (!Array.isArray(rawList)) return [];
  const out = new Set<ProxyZoneId>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const z = item.trim();
    if (VALID_PROXY_SLOT_ZONES.has(z)) {
      out.add(z as ProxyZoneId);
    } else if (LEGACY_PROXY_BASE_ZONES.has(z)) {
      out.add(`${z}-1` as ProxyZoneId);
      out.add(`${z}-2` as ProxyZoneId);
    }
  }
  return Array.from(out);
}

export const DATA_FILE_NAME = 'watchpulse-data.json';
export const BACKUP_FILE_NAME = 'watchpulse-data.bak.json';
export const LEGACY_DATA_FILE_NAME = 'modelsort-data.json';
export const LEGACY_BACKUP_FILE_NAME = 'modelsort-data.bak.json';

export const DEFAULT_URL_TEMPLATES: UrlTemplates = {
  cbhours: 'https://www.cbhours.com/user/{username}.html',
  cbexplorer: 'https://cbexplorer.com/{username}',
  archivebate: 'https://archivebate.com/profile/{username}',
  livePreview:
    'https://chaturbate.com/embed/{username}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black',
};

const LEGACY_DEFAULT_LIVE_PREVIEW_TEMPLATES = new Set([
  'https://chaturbate.com/embed/{username}/?disable_sound=1&bgcolor=black',
  'https://chaturbate.com/embed/{username}/?embed_video_only=1&disable_sound=1&bgcolor=black',
]);

export const DEFAULT_LIVE_FEED: LiveFeedConfig = {
  enabled: true,
  endpointTemplate:
    'https://chaturbate.com/api/ts/roomlist/room-list/?offset={offset}&limit={limit}',
  affiliateWm: '',
  authHeader: '',
  refreshIntervalSec: 45,
  maxPages: 10,
  autoRefreshSnapshots: true,
};

export const DEFAULT_TRAY_SETTINGS: TraySettings = {
  minimizeToTray: true,
  closeToTray: true,
  launchOnStartup: true,
  startMinimizedInTray: true,
};

export const DEFAULT_STRIKE_PRESETS: StrikePresetSettings = {
  positive: [
    'Great Show',
    'High Energy',
    'Reliable Schedule',
    'Audio/Cam Quality',
    'Above-Tier Vibe',
    'Filthy / Uninhibited',
    'Real Explicit Public',
    'Fast Goal / Toy Play',
    'Marathon / Multiple Rounds',
    'Replay / Clip Gold',
    'Killer Angles / Close-Ups',
    'Elite Tease & Dirty Talk',
    'Actually Engaged',
  ],
  negative: [
    'Low Effort / Boring',
    'Mostly Private / Away',
    'Audio/Cam Issues',
    'Erratic / No-Show',
    'Not My Vibe',
    'Tip-Bait / Blueballing',
    'Clothed / All Talk',
    'Shameless Tip Begging',
    'Fake / Robotic Act',
    'Ticket / Pvt Grinder',
    'Doomscrolling / Zoned Out',
    'Bad Angles / Terrible Cam',
    'Lag / Pixelated Stream',
    'Zero Replay Value',
    'Quick Hit & Ghost',
  ],
};

function sanitizeStrikePresetList(rawList: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(rawList)) return [...fallback];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

export const DEFAULT_DVR_SETTINGS: DvrSettings = {
  enabled: false,
  vaultFolder: '',
  maxConcurrentRecordings: 3,
  maxVaultSizeGb: 150,
  minFreeDiskSpaceGb: 15,
  diskCapPolicy: 'stop',
  qualityCap: '1080p',
  splitSegmentMinutes: 0,
  minValidDurationSec: 30,
  reconnectGraceSec: 90,
  recordPublicOnly: true,
  defaultMinProtectedRecordings: 0,
  ffmpegPath: '',
  backupReminderEnabled: true,
  backupWarningPct: 10,
  backupCriticalPct: 3,
  backupSnoozeHours: 24,
};

export const DEFAULT_SNAPSHOT_SETTINGS: SnapshotSettings = {
  enabled: true,
  scope: 'all',
  targetTierIds: [],
  initialDelaySec: 150,
  intervalMin: 30,
  maxSnapshotsPerModel: 60,
  autoSelectPrimaryThumbnail: true,
  generateDvrStoryboards: true,
};

const LEGACY_DEFAULT_FEED_TEMPLATES = new Set([
  'https://cbexplorer.com/cbexplorer_users_online_v3.json',
  'https://cbexplorer.com/api/cb_users_online_v3.json',
  'https://cbexplorer.nyc3.cdn.digitaloceanspaces.com/cbexplorer_users_online_v3.json',
  'https://cbexplorer.nyc3.digitaloceanspaces.com/cbexplorer_users_online_v3.json',
  'https://cbexplorer.nyc3.cdn.digitaloceanspaces.com/api/cb_users_online_v3.json',
  'https://cbexplorer.nyc3.digitaloceanspaces.com/api/cb_users_online_v3.json',
  'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&format=json&limit=500&offset={offset}',
  'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&format=json&limit={limit}&offset={offset}',
  'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&client_ip=request_ip&format=json&limit={limit}&offset={offset}',
]);

export function createDefaultAppData(): AppData {
  return {
    version: 2,
    inbox: {
      id: 'inbox',
      name: 'Unsorted / Inbox',
      color: '#94A3B8',
      hotkey: '0',
    },
    tiers: [
      {
        id: 'tier_priority_1',
        name: 'Priority 1',
        color: '#F43F5E',
        hotkey: '1',
        order: 0,
        description: 'Top-priority models to monitor closely',
        reviewCadenceDays: 7,
      },
      {
        id: 'tier_priority_2',
        name: 'Priority 2',
        color: '#F59E0B',
        hotkey: '2',
        order: 1,
        description: 'Strong favorites and frequent streams',
        reviewCadenceDays: 14,
      },
      {
        id: 'tier_watchlist',
        name: 'Watchlist',
        color: '#10B981',
        hotkey: 'W',
        order: 2,
        description: 'Active discovery and schedule tracking',
        reviewCadenceDays: 21,
      },
      {
        id: 'tier_backlog',
        name: 'Backlog',
        color: '#6366F1',
        hotkey: 'B',
        order: 3,
        description: 'Review later when time permits',
        reviewCadenceDays: 30,
      },
      {
        id: 'tier_inactive',
        name: 'Inactive',
        color: '#64748B',
        hotkey: 'X',
        order: 4,
        description: 'Archived or rarely online',
        reviewCadenceDays: 0,
      },
    ],
    models: [],
    trashedModels: [],
    settings: {
      confirmDelete: true,
      deckSourceFilter: '__due__',
      triageDefaultMigrated: true,
      hasCompletedOnboarding: false,
      trayDaemonDefaultsMigrated: true,
      defaultReviewCadenceDays: 14,
      reviewSpreadDays: 7,
      staleOfflineDays: 30,
      trashRetentionDays: 45,
      defaultPromoThreshold: 3,
      defaultDemoThreshold: 3,
      autoDropOfflineStreams: false,
      autoCheckUpdates: true,
      urlTemplates: { ...DEFAULT_URL_TEMPLATES },
      liveFeed: { ...DEFAULT_LIVE_FEED },
      themeMode: 'dark',
      themePalette: 'smoky_lavender',
      backgroundPreset: 'nebula_blooms',
      tray: { ...DEFAULT_TRAY_SETTINGS },
      dvr: { ...DEFAULT_DVR_SETTINGS },
      snapshots: { ...DEFAULT_SNAPSHOT_SETTINGS, targetTierIds: [] },
      strikePresets: {
        positive: [...DEFAULT_STRIKE_PRESETS.positive],
        negative: [...DEFAULT_STRIKE_PRESETS.negative],
      },
    },
  };
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isValidIsoTimestamp(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0 && Number.isFinite(Date.parse(val));
}

function sanitizeHotkeyValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed || trimmed.length !== 1 || trimmed === 'Z') {
    return '';
  }
  return trimmed;
}

function isValidPresenceBucket(bucket: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})$/.exec(bucket);
  if (!match) return false;
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23) {
    return false;
  }
  const dt = new Date(year, month - 1, day, hour, 0, 0, 0);
  return (
    dt.getFullYear() === year &&
    dt.getMonth() === month - 1 &&
    dt.getDate() === day
  );
}

function sanitizeModelRecord(
  m: Record<string, unknown>,
  idx: number,
  validTierIds: Set<string>,
  now: string,
  topTierId?: string
): ModelRecord {
  const tierId =
    typeof m.tierId === 'string' && validTierIds.has(m.tierId)
      ? m.tierId
      : 'inbox';

  const tags = Array.isArray(m.tags)
    ? m.tags
        .filter((tag): tag is string => typeof tag === 'string')
        .map((tag) => tag.trim())
        .filter(Boolean)
    : [];

  const liveTags = Array.isArray(m.liveTags)
    ? Array.from(
        new Set(
          m.liveTags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tag.trim().toLowerCase().replace(/^#+/, ''))
            .filter(Boolean)
        )
      ).slice(0, 25)
    : undefined;

  const customLinks = Array.isArray(m.customLinks)
    ? m.customLinks
        .filter(isRecord)
        .filter(
          (link) => typeof link.url === 'string' && link.url.trim().length > 0
        )
        .map((link, linkIdx) => {
          let trimmedUrl = (link.url as string).trim();
          if (
            (trimmedUrl.startsWith('"') && trimmedUrl.endsWith('"')) ||
            (trimmedUrl.startsWith("'") && trimmedUrl.endsWith("'"))
          ) {
            trimmedUrl = trimmedUrl.slice(1, -1).trim();
          }
          if (/^file:\/\//i.test(trimmedUrl)) {
            try {
              trimmedUrl = fileURLToPath(trimmedUrl);
            } catch {
              try {
                const p = new URL(trimmedUrl);
                let fsPath = decodeURIComponent(p.pathname);
                if (/^\/[a-zA-Z]:/.test(fsPath)) fsPath = fsPath.slice(1);
                trimmedUrl = process.platform === 'win32' ? fsPath.replace(/\//g, '\\') : fsPath;
              } catch {
                // ignore
              }
            }
          }
          const sourceType =
            link.sourceType === 'local' ||
            /^(?:[a-zA-Z]:[\\/]|\\\\|\/(?!\/))/.test(trimmedUrl)
              ? ('local' as const)
              : ('online' as const);
          const rawChapters = Array.isArray(link.chapters)
            ? link.chapters
                .filter(isRecord)
                .map((ch, chIdx): VaultMarker | null => {
                  if (
                    typeof ch.offsetSec !== 'number' ||
                    !Number.isFinite(ch.offsetSec)
                  ) {
                    return null;
                  }
                  const offsetSec = Number(Math.max(0, ch.offsetSec).toFixed(2));
                  const endSec =
                    typeof ch.endSec === 'number' &&
                    Number.isFinite(ch.endSec) &&
                    ch.endSec > offsetSec
                      ? Number(ch.endSec.toFixed(2))
                      : undefined;
                  return {
                    id:
                      typeof ch.id === 'string' && ch.id.trim()
                        ? ch.id.trim()
                        : `chap_${idx}_${linkIdx}_${chIdx}`,
                    offsetSec,
                    ...(endSec !== undefined ? { endSec } : {}),
                    label:
                      typeof ch.label === 'string' && ch.label.trim()
                        ? ch.label.trim().slice(0, 120)
                        : `Chapter ${chIdx + 1}`,
                    ...(typeof ch.description === 'string' && ch.description.trim()
                      ? { description: ch.description.trim().slice(0, 400) }
                      : {}),
                    kind: (
                      ch.kind === 'viewer_spike' ||
                      ch.kind === 'spike_surge' ||
                      ch.kind === 'spike_breakout' ||
                      ch.kind === 'spike_viral' ||
                      ch.kind === 'spike_peak' ||
                      ch.kind === 'spike_drop' ||
                      ch.kind === 'goal_change' ||
                      ch.kind === 'show_change'
                        ? ch.kind
                        : 'manual'
                    ) as VaultMarkerKind,
                    ...(typeof ch.spikeDelta === 'number' && Number.isFinite(ch.spikeDelta)
                      ? { spikeDelta: Math.round(ch.spikeDelta) }
                      : {}),
                    ...(typeof ch.spikePct === 'number' && Number.isFinite(ch.spikePct)
                      ? { spikePct: Math.round(ch.spikePct) }
                      : {}),
                    ...(typeof ch.color === 'string' &&
                    /^#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3})$/.test(ch.color.trim())
                      ? {
                          color:
                            ch.color.trim().length === 4
                              ? `#${ch.color.trim()[1]}${ch.color.trim()[1]}${ch.color.trim()[2]}${ch.color.trim()[2]}${ch.color.trim()[3]}${ch.color.trim()[3]}`.toUpperCase()
                              : ch.color.trim().toUpperCase(),
                        }
                      : {}),
                    ...(typeof ch.viewers === 'number' &&
                    Number.isFinite(ch.viewers) &&
                    ch.viewers >= 0
                      ? { viewers: Math.round(ch.viewers) }
                      : {}),
                    createdAt: isValidIsoTimestamp(ch.createdAt)
                      ? ch.createdAt
                      : now,
                  };
                })
                .filter((x): x is VaultMarker => x !== null)
                .sort((a, b) => a.offsetSec - b.offsetSec)
            : [];
          return {
            id:
              typeof link.id === 'string' && link.id
                ? link.id
                : `link_${idx}_${linkIdx}`,
            label:
              typeof link.label === 'string' && link.label.trim()
                ? link.label.trim()
                : sourceType === 'local'
                  ? 'Local Video'
                  : 'External VOD',
            url: trimmedUrl,
            sourceType,
            ...(rawChapters.length > 0 ? { chapters: rawChapters } : {}),
            ...(typeof link.linkedFromFile === 'string' &&
            link.linkedFromFile.trim()
              ? { linkedFromFile: link.linkedFromFile.trim() }
              : {}),
            ...(isValidIsoTimestamp(link.chaptersUpdatedAt)
              ? { chaptersUpdatedAt: link.chaptersUpdatedAt }
              : {}),
          };
        })
    : [];

  let presenceHours: Record<string, number> | undefined;
  if (isRecord(m.presenceHours)) {
    const cleaned: Record<string, number> = {};
    for (const [bucket, mins] of Object.entries(m.presenceHours)) {
      if (
        isValidPresenceBucket(bucket) &&
        typeof mins === 'number' &&
        Number.isFinite(mins) &&
        mins > 0
      ) {
        cleaned[bucket] = Math.min(60, mins);
      }
    }
    if (Object.keys(cleaned).length > 0) {
      presenceHours = cleaned;
    }
  }

  let hourlyViewers: Record<string, ViewerHourlyBucket> | undefined;
  if (isRecord(m.hourlyViewers)) {
    const cleanedViewers: Record<string, ViewerHourlyBucket> = {};
    for (const [bucket, val] of Object.entries(m.hourlyViewers)) {
      if (!isValidPresenceBucket(bucket) || !isRecord(val)) continue;
      const avg =
        typeof val.avg === 'number' && Number.isFinite(val.avg) && val.avg >= 0
          ? Math.round(val.avg)
          : 0;
      const peak =
        typeof val.peak === 'number' && Number.isFinite(val.peak) && val.peak >= 0
          ? Math.max(avg, Math.round(val.peak))
          : avg;
      const samples =
        typeof val.samples === 'number' && Number.isFinite(val.samples) && val.samples > 0
          ? Math.min(10_000, Math.round(val.samples))
          : 1;
      if (avg > 0 || peak > 0) {
        cleanedViewers[bucket] = { avg, peak, samples };
      }
    }
    if (Object.keys(cleanedViewers).length > 0) {
      hourlyViewers = cleanedViewers;
    }
  }

  const peakViewersAllTime =
    typeof m.peakViewersAllTime === 'number' &&
    Number.isFinite(m.peakViewersAllTime) &&
    m.peakViewersAllTime > 0
      ? Math.round(m.peakViewersAllTime)
      : undefined;
  const peakViewersAt =
    peakViewersAllTime !== undefined && isValidIsoTimestamp(m.peakViewersAt)
      ? m.peakViewersAt
      : undefined;
  const recentSpikeCount30d =
    typeof m.recentSpikeCount30d === 'number' &&
    Number.isFinite(m.recentSpikeCount30d) &&
    m.recentSpikeCount30d > 0
      ? Math.min(50_000, Math.round(m.recentSpikeCount30d))
      : undefined;

  let manualActivityStats: ManualActivityStats | undefined;
  if (isRecord(m.manualActivityStats)) {
    const ms = m.manualActivityStats;
    const cleanedStats: ManualActivityStats = {
      monthlyHours:
        typeof ms.monthlyHours === 'number' && Number.isFinite(ms.monthlyHours)
          ? Math.max(0, ms.monthlyHours)
          : undefined,
      avgHoursPerDay:
        typeof ms.avgHoursPerDay === 'number' &&
        Number.isFinite(ms.avgHoursPerDay)
          ? Math.max(0, ms.avgHoursPerDay)
          : undefined,
      usualSchedule:
        typeof ms.usualSchedule === 'string' && ms.usualSchedule.trim()
          ? ms.usualSchedule.trim()
          : undefined,
    };
    if (
      cleanedStats.monthlyHours !== undefined ||
      cleanedStats.avgHoursPerDay !== undefined ||
      cleanedStats.usualSchedule !== undefined
    ) {
      manualActivityStats = cleanedStats;
    }
  }

  const username = typeof m.username === 'string' ? m.username.trim() : '';
  const rawOriginalLink =
    typeof m.originalLink === 'string' ? m.originalLink.trim() : '';
  const cleanHandle = username.replace(/^@+/, '').trim();
  const originalLink =
    rawOriginalLink ||
    (cleanHandle
      ? `https://chaturbate.com/${encodeURIComponent(cleanHandle)}/`
      : '');

  const isTopTier = Boolean(topTierId && tierId === topTierId);
  const clampScore = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v)
      ? Math.max(-10, Math.min(isTopTier ? 9999 : 10, Math.round(v)))
      : 0;
  const strikeScore = clampScore(m.strikeScore);
  const strikeHistory: ModelStrikeEntry[] | undefined = Array.isArray(m.strikeHistory)
    ? m.strikeHistory
        .filter(isRecord)
        .map((e, eIdx): ModelStrikeEntry | null => {
          if (typeof e.reason !== 'string' || !e.reason.trim()) return null;
          const delta: 1 | -1 = e.delta === 1 || e.kind === 'positive' ? 1 : -1;
          const src =
            e.source === 'stage' ||
            e.source === 'wall' ||
            e.source === 'vault' ||
            e.source === 'triage' ||
            e.source === 'home'
              ? e.source
              : ('casefile' as const);
          const verdict =
            e.verdictAction === 'approve' ||
            e.verdictAction === 'custom_tier' ||
            e.verdictAction === 'retain_reset' ||
            e.verdictAction === 'retain_probation'
              ? e.verdictAction
              : undefined;
          return {
            id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `stk_${idx}_${eIdx}`,
            kind: delta === 1 ? 'positive' : 'negative',
            delta,
            reason: e.reason.trim().slice(0, 120),
            ...(typeof e.note === 'string' && e.note.trim()
              ? { note: e.note.trim().slice(0, 280) }
              : {}),
            source: src,
            createdAt: isValidIsoTimestamp(e.createdAt) ? e.createdAt : now,
            tierIdSnapshot:
              typeof e.tierIdSnapshot === 'string' && e.tierIdSnapshot.trim()
                ? e.tierIdSnapshot.trim()
                : tierId,
            ...(verdict ? { verdictAction: verdict } : {}),
            ...(typeof e.verdictSummary === 'string' && e.verdictSummary.trim()
              ? { verdictSummary: e.verdictSummary.trim().slice(0, 160) }
              : {}),
            ...(typeof e.resultingScore === 'number' && Number.isFinite(e.resultingScore)
              ? { resultingScore: clampScore(e.resultingScore) }
              : {}),
          };
        })
        .filter((x): x is ModelStrikeEntry => x !== null)
        .slice(-120)
    : undefined;

  let pendingTierReview: PendingTierReview | undefined;
  if (isRecord(m.pendingTierReview)) {
    const pr = m.pendingTierReview;
    if (
      (pr.kind === 'promotion' || pr.kind === 'demotion') &&
      typeof pr.suggestedTierId === 'string' &&
      (pr.suggestedTierId === 'inbox' || validTierIds.has(pr.suggestedTierId))
    ) {
      pendingTierReview = {
        kind: pr.kind,
        triggeredAt: isValidIsoTimestamp(pr.triggeredAt) ? pr.triggeredAt : now,
        fromTierId:
          typeof pr.fromTierId === 'string' &&
          (pr.fromTierId === 'inbox' || validTierIds.has(pr.fromTierId))
            ? pr.fromTierId
            : tierId,
        suggestedTierId: pr.suggestedTierId,
        strikeScoreAtTrigger: clampScore(pr.strikeScoreAtTrigger),
      };
    }
  }

  return {
    id:
      typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `model_${idx}`,
    username,
    displayName: typeof m.displayName === 'string' ? m.displayName : '',
    originalLink,
    tierId,
    order:
      typeof m.order === 'number' && Number.isFinite(m.order) ? m.order : idx,
    cbexplorerAdded: Boolean(m.cbexplorerAdded),
    thumbnail: typeof m.thumbnail === 'string' ? m.thumbnail : '',
    notes: typeof m.notes === 'string' ? m.notes : '',
    tags,
    ...(liveTags && liveTags.length > 0 ? { liveTags } : {}),
    customLinks,
    createdAt: isValidIsoTimestamp(m.createdAt) ? m.createdAt : now,
    updatedAt: isValidIsoTimestamp(m.updatedAt) ? m.updatedAt : now,
    lastReviewedAt: isValidIsoTimestamp(m.lastReviewedAt)
      ? m.lastReviewedAt
      : undefined,
    lastSeenLiveAt: isValidIsoTimestamp(m.lastSeenLiveAt)
      ? m.lastSeenLiveAt
      : undefined,
    presenceHours,
    ...(hourlyViewers ? { hourlyViewers } : {}),
    ...(peakViewersAllTime !== undefined ? { peakViewersAllTime } : {}),
    ...(peakViewersAt ? { peakViewersAt } : {}),
    ...(recentSpikeCount30d !== undefined ? { recentSpikeCount30d } : {}),
    activitySyncedAt: isValidIsoTimestamp(m.activitySyncedAt)
      ? m.activitySyncedAt
      : undefined,
    ...(Array.isArray(m.activityVerifiedSources) && m.activityVerifiedSources.length > 0
      ? {
          activityVerifiedSources: m.activityVerifiedSources.filter(
            (s): s is 'chaturfier' | 'webcamstats' | 'statbate' | 'cbexplorer' | 'cbhours' =>
              s === 'chaturfier' ||
              s === 'webcamstats' ||
              s === 'statbate' ||
              s === 'cbexplorer' ||
              s === 'cbhours'
          ),
        }
      : {}),
    ...(typeof m.activitySyncSummary === 'string' && m.activitySyncSummary.trim()
      ? { activitySyncSummary: m.activitySyncSummary.trim().slice(0, 180) }
      : {}),
    manualActivityStats,
    autoDvr: Boolean(m.autoDvr),
    ...(typeof m.autoDvrPausedUntil === 'string' &&
    Number.isFinite(Date.parse(m.autoDvrPausedUntil)) &&
    Date.parse(m.autoDvrPausedUntil) > Date.now()
      ? { autoDvrPausedUntil: m.autoDvrPausedUntil }
      : {}),
    ...(m.dvrQualityCap === 'source' ||
    m.dvrQualityCap === '1080p' ||
    m.dvrQualityCap === '720p' ||
    m.dvrQualityCap === '480p'
      ? { dvrQualityCap: m.dvrQualityCap }
      : {}),
    ...(typeof m.minProtectedRecordings === 'number' &&
    Number.isFinite(m.minProtectedRecordings) &&
    m.minProtectedRecordings >= 0
      ? { minProtectedRecordings: Math.min(500, Math.round(m.minProtectedRecordings)) }
      : {}),
    ...(m.geoProxyFallback ? { geoProxyFallback: true } : {}),
    ...(typeof m.preferredProxyRegion === 'string' &&
    m.preferredProxyRegion.trim() &&
    m.preferredProxyRegion.trim().toLowerCase() !== 'auto'
      ? {
          preferredProxyRegion: normalizeProxySlotLegacy(m.preferredProxyRegion.trim().slice(0, 48)),
        }
      : {}),
    ...(typeof m.lastWorkingProxyRegion === 'string' && m.lastWorkingProxyRegion.trim()
      ? {
          lastWorkingProxyRegion: normalizeProxySlotLegacy(
            m.lastWorkingProxyRegion.trim().slice(0, 48)
          ),
        }
      : {}),
    thumbnailPinned: Boolean(m.thumbnailPinned),
    ...(strikeScore !== 0 ? { strikeScore } : {}),
    ...(strikeHistory && strikeHistory.length > 0 ? { strikeHistory } : {}),
    ...(pendingTierReview ? { pendingTierReview } : {}),
    autoDemotedFromTierId:
      tierId === 'inbox' &&
      typeof m.autoDemotedFromTierId === 'string' &&
      m.autoDemotedFromTierId.trim()
        ? m.autoDemotedFromTierId.trim()
        : undefined,
    autoDemotedFromTierName:
      tierId === 'inbox' &&
      typeof m.autoDemotedFromTierName === 'string' &&
      m.autoDemotedFromTierName.trim()
        ? m.autoDemotedFromTierName.trim()
        : undefined,
    autoDemotedAt:
      tierId === 'inbox' && isValidIsoTimestamp(m.autoDemotedAt)
        ? m.autoDemotedAt
        : undefined,
    deletedAt: isValidIsoTimestamp(m.deletedAt) ? m.deletedAt : undefined,
    deletedFromTierId:
      typeof m.deletedFromTierId === 'string' ? m.deletedFromTierId : undefined,
  };
}

export function sanitizeAppData(raw: unknown): AppData {
  const defaults = createDefaultAppData();
  if (!isRecord(raw)) {
    return defaults;
  }

  const usedHotkeys = new Set<string>();
  const inboxRaw = isRecord(raw.inbox) ? raw.inbox : {};
  const rawInboxKey =
    inboxRaw.hotkey !== undefined
      ? sanitizeHotkeyValue(inboxRaw.hotkey)
      : defaults.inbox.hotkey;
  if (rawInboxKey) {
    usedHotkeys.add(rawInboxKey);
  }
  const inboxPromoThreshold =
    typeof inboxRaw.strikePromoThreshold === 'number' &&
    Number.isFinite(inboxRaw.strikePromoThreshold)
      ? Math.min(10, Math.max(1, Math.round(inboxRaw.strikePromoThreshold)))
      : undefined;
  const inbox = {
    id: 'inbox' as const,
    name:
      typeof inboxRaw.name === 'string' && inboxRaw.name.trim()
        ? inboxRaw.name.trim()
        : defaults.inbox.name,
    color:
      typeof inboxRaw.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(inboxRaw.color)
        ? inboxRaw.color
        : defaults.inbox.color,
    hotkey: rawInboxKey,
    ...(inboxPromoThreshold !== undefined
      ? { strikePromoThreshold: inboxPromoThreshold }
      : {}),
  };

  const seenTierIds = new Set<string>(['inbox']);
  const tiers = Array.isArray(raw.tiers)
    ? raw.tiers
        .filter(isRecord)
        .map((t, idx) => {
          const baseId =
            typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `tier_${idx}`;
          const uniqueId = seenTierIds.has(baseId) ? `${baseId}_${idx}` : baseId;
          seenTierIds.add(uniqueId);

          let hotkey = sanitizeHotkeyValue(t.hotkey);
          if (hotkey && usedHotkeys.has(hotkey)) {
            hotkey = '';
          } else if (hotkey) {
            usedHotkeys.add(hotkey);
          }

          return {
            id: uniqueId,
            name:
              typeof t.name === 'string' && t.name.trim()
                ? t.name.trim()
                : `Tier ${idx + 1}`,
            color:
              typeof t.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(t.color)
                ? t.color
                : '#6366F1',
            hotkey,
            order:
              typeof t.order === 'number' && Number.isFinite(t.order) ? t.order : idx,
            description: typeof t.description === 'string' ? t.description : '',
            reviewCadenceDays:
              typeof t.reviewCadenceDays === 'number' &&
              Number.isFinite(t.reviewCadenceDays) &&
              t.reviewCadenceDays >= 0
                ? t.reviewCadenceDays
                : undefined,
            reviewSpreadDays:
              typeof t.reviewSpreadDays === 'number' &&
              Number.isFinite(t.reviewSpreadDays) &&
              t.reviewSpreadDays >= 0
                ? t.reviewSpreadDays
                : undefined,
            autoDvr: Boolean(t.autoDvr),
            ...(typeof t.strikePromoThreshold === 'number' &&
            Number.isFinite(t.strikePromoThreshold)
              ? {
                  strikePromoThreshold: Math.min(
                    10,
                    Math.max(1, Math.round(t.strikePromoThreshold))
                  ),
                }
              : {}),
            ...(typeof t.strikeDemoThreshold === 'number' &&
            Number.isFinite(t.strikeDemoThreshold)
              ? {
                  strikeDemoThreshold: Math.min(
                    10,
                    Math.max(1, Math.round(t.strikeDemoThreshold))
                  ),
                }
              : {}),
          };
        })
        .sort((a, b) => a.order - b.order)
        .map((t, idx) => ({ ...t, order: idx }))
    : defaults.tiers;

  const validTierIds = new Set(tiers.map((t) => t.id));
  validTierIds.add('inbox');
  const topTierId = tiers[0]?.id;

  const now = new Date().toISOString();
  const seenModelIds = new Set<string>();
  const seenUsernames = new Set<string>();
  const models: ModelRecord[] = [];

  if (Array.isArray(raw.models)) {
    raw.models.filter(isRecord).forEach((m, idx) => {
      const sanitized = sanitizeModelRecord(m, idx, validTierIds, now, topTierId);
      if (!sanitized.username) return;
      const unameKey = sanitized.username.toLowerCase();
      if (seenUsernames.has(unameKey)) return;
      seenUsernames.add(unameKey);

      const uniqueId = seenModelIds.has(sanitized.id)
        ? `${sanitized.id}_${idx}`
        : sanitized.id;
      seenModelIds.add(uniqueId);
      models.push(
        uniqueId === sanitized.id ? sanitized : { ...sanitized, id: uniqueId }
      );
    });
  }

  const settingsRaw = isRecord(raw.settings) ? raw.settings : {};
  const templatesRaw = isRecord(settingsRaw.urlTemplates)
    ? settingsRaw.urlTemplates
    : {};
  const liveFeedRaw = isRecord(settingsRaw.liveFeed) ? settingsRaw.liveFeed : {};

  const trashRetentionDays =
    typeof settingsRaw.trashRetentionDays === 'number' &&
    Number.isFinite(settingsRaw.trashRetentionDays) &&
    settingsRaw.trashRetentionDays >= 1
      ? Math.round(settingsRaw.trashRetentionDays)
      : 45;

  const retentionCutoffMs =
    Date.now() - trashRetentionDays * 24 * 60 * 60 * 1000;

  const trashedModels: ModelRecord[] = [];
  if (Array.isArray(raw.trashedModels)) {
    raw.trashedModels.filter(isRecord).forEach((m, idx) => {
      const sanitized = sanitizeModelRecord(m, idx, validTierIds, now, topTierId);
      if (!sanitized.username) return;
      const unameKey = sanitized.username.toLowerCase();
      if (seenUsernames.has(unameKey)) return;
      if (sanitized.deletedAt) {
        const deletedMs = Date.parse(sanitized.deletedAt);
        if (Number.isFinite(deletedMs) && deletedMs <= retentionCutoffMs) {
          return;
        }
      }
      seenUsernames.add(unameKey);
      const uniqueId = seenModelIds.has(sanitized.id)
        ? `${sanitized.id}_tr_${idx}`
        : sanitized.id;
      seenModelIds.add(uniqueId);
      trashedModels.push(
        uniqueId === sanitized.id ? sanitized : { ...sanitized, id: uniqueId }
      );
    });
  }

  const settings = {
    confirmDelete:
      typeof settingsRaw.confirmDelete === 'boolean'
        ? settingsRaw.confirmDelete
        : true,
    deckSourceFilter: (() => {
      const rawFilter =
        typeof settingsRaw.deckSourceFilter === 'string'
          ? settingsRaw.deckSourceFilter
          : '__due__';
      const migrated =
        typeof settingsRaw.triageDefaultMigrated === 'boolean'
          ? settingsRaw.triageDefaultMigrated
          : false;
      const normalized =
        rawFilter === '__reviews__' || rawFilter === 'due'
          ? '__due__'
          : !migrated && rawFilter === 'inbox'
            ? '__due__'
            : rawFilter;
      const isValid =
        normalized === '__due__' ||
        normalized === 'inbox' ||
        normalized === 'all' ||
        validTierIds.has(normalized);
      return isValid ? normalized : '__due__';
    })(),
    triageDefaultMigrated: true,
    hasCompletedOnboarding:
      typeof settingsRaw.hasCompletedOnboarding === 'boolean'
        ? settingsRaw.hasCompletedOnboarding
        : false,
    trayDaemonDefaultsMigrated: true,
    defaultReviewCadenceDays:
      typeof settingsRaw.defaultReviewCadenceDays === 'number' &&
      Number.isFinite(settingsRaw.defaultReviewCadenceDays) &&
      settingsRaw.defaultReviewCadenceDays >= 0
        ? settingsRaw.defaultReviewCadenceDays
        : 14,
    reviewSpreadDays:
      typeof settingsRaw.reviewSpreadDays === 'number' &&
      Number.isFinite(settingsRaw.reviewSpreadDays) &&
      settingsRaw.reviewSpreadDays >= 0
        ? settingsRaw.reviewSpreadDays
        : 7,
    staleOfflineDays:
      typeof settingsRaw.staleOfflineDays === 'number' &&
      Number.isFinite(settingsRaw.staleOfflineDays) &&
      settingsRaw.staleOfflineDays >= 0
        ? settingsRaw.staleOfflineDays
        : 30,
    trashRetentionDays,
    defaultPromoThreshold:
      typeof settingsRaw.defaultPromoThreshold === 'number' &&
      Number.isFinite(settingsRaw.defaultPromoThreshold)
        ? Math.min(10, Math.max(1, Math.round(settingsRaw.defaultPromoThreshold)))
        : 3,
    defaultDemoThreshold:
      typeof settingsRaw.defaultDemoThreshold === 'number' &&
      Number.isFinite(settingsRaw.defaultDemoThreshold)
        ? Math.min(10, Math.max(1, Math.round(settingsRaw.defaultDemoThreshold)))
        : 3,
    autoDropOfflineStreams:
      typeof settingsRaw.autoDropOfflineStreams === 'boolean'
        ? settingsRaw.autoDropOfflineStreams
        : false,
    autoCheckUpdates:
      typeof settingsRaw.autoCheckUpdates === 'boolean'
        ? settingsRaw.autoCheckUpdates
        : true,
    urlTemplates: {
      cbhours:
        typeof templatesRaw.cbhours === 'string' && templatesRaw.cbhours.trim()
          ? templatesRaw.cbhours.trim()
          : DEFAULT_URL_TEMPLATES.cbhours,
      cbexplorer:
        typeof templatesRaw.cbexplorer === 'string' &&
        templatesRaw.cbexplorer.trim()
          ? templatesRaw.cbexplorer.trim()
          : DEFAULT_URL_TEMPLATES.cbexplorer,
      archivebate:
        typeof templatesRaw.archivebate === 'string' &&
        templatesRaw.archivebate.trim()
          ? templatesRaw.archivebate.trim()
          : DEFAULT_URL_TEMPLATES.archivebate,
      livePreview:
        typeof templatesRaw.livePreview === 'string' &&
        templatesRaw.livePreview.trim()
          ? LEGACY_DEFAULT_LIVE_PREVIEW_TEMPLATES.has(
              templatesRaw.livePreview.trim()
            )
            ? DEFAULT_URL_TEMPLATES.livePreview
            : templatesRaw.livePreview.trim()
          : DEFAULT_URL_TEMPLATES.livePreview,
    },
    liveFeed: {
      enabled:
        typeof liveFeedRaw.enabled === 'boolean'
          ? liveFeedRaw.enabled
          : DEFAULT_LIVE_FEED.enabled,
      endpointTemplate: (() => {
        const rawTpl =
          typeof liveFeedRaw.endpointTemplate === 'string'
            ? liveFeedRaw.endpointTemplate.trim()
            : '';
        const wmVal =
          typeof liveFeedRaw.affiliateWm === 'string'
            ? liveFeedRaw.affiliateWm.trim()
            : '';
        if (
          !rawTpl ||
          rawTpl.includes('cbexplorer_users_online_v3.json') ||
          rawTpl.includes('cb_users_online_v3.json') ||
          rawTpl.includes('digitaloceanspaces.com') ||
          rawTpl.includes('cbexplorer.com')
        ) {
          return DEFAULT_LIVE_FEED.endpointTemplate;
        }
        if (LEGACY_DEFAULT_FEED_TEMPLATES.has(rawTpl)) {
          return wmVal
            ? 'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&client_ip=request_ip&format=json&limit={limit}&offset={offset}'
            : DEFAULT_LIVE_FEED.endpointTemplate;
        }
        return rawTpl;
      })(),
      affiliateWm:
        typeof liveFeedRaw.affiliateWm === 'string'
          ? liveFeedRaw.affiliateWm.trim()
          : DEFAULT_LIVE_FEED.affiliateWm,
      authHeader:
        typeof liveFeedRaw.authHeader === 'string'
          ? liveFeedRaw.authHeader.trim()
          : DEFAULT_LIVE_FEED.authHeader,
      refreshIntervalSec:
        typeof liveFeedRaw.refreshIntervalSec === 'number' &&
        Number.isFinite(liveFeedRaw.refreshIntervalSec) &&
        liveFeedRaw.refreshIntervalSec >= 10
          ? Math.round(liveFeedRaw.refreshIntervalSec)
          : DEFAULT_LIVE_FEED.refreshIntervalSec,
      maxPages:
        typeof liveFeedRaw.maxPages === 'number' &&
        Number.isFinite(liveFeedRaw.maxPages) &&
        liveFeedRaw.maxPages >= 1
          ? Math.min(25, Math.round(liveFeedRaw.maxPages))
          : DEFAULT_LIVE_FEED.maxPages,
      autoRefreshSnapshots:
        typeof liveFeedRaw.autoRefreshSnapshots === 'boolean'
          ? liveFeedRaw.autoRefreshSnapshots
          : DEFAULT_LIVE_FEED.autoRefreshSnapshots,
    },
    themeMode: (settingsRaw.themeMode === 'light' ? 'light' : 'dark') as ThemeMode,
    themePalette: ((
      settingsRaw.themePalette === 'smoky_lavender' ||
      settingsRaw.themePalette === 'warm_mocha' ||
      settingsRaw.themePalette === 'forest_olive' ||
      settingsRaw.themePalette === 'midnight_slate' ||
      settingsRaw.themePalette === 'burgundy_rose'
        ? settingsRaw.themePalette
        : 'smoky_lavender'
    )) as ThemePalette,
    backgroundPreset: ((() => {
      const rawBg = settingsRaw.backgroundPreset;
      if (
        rawBg === 'nebula_blooms' ||
        rawBg === 'silk_dunes' ||
        rawBg === 'prism_curtains' ||
        rawBg === 'celestial_orbit'
      ) {
        return rawBg;
      }
      const legacyMap: Record<string, BackgroundPreset> = {
        aura_drift: 'nebula_blooms',
        mesh: 'nebula_blooms',
        horizon_tide: 'silk_dunes',
        aurora_waves: 'silk_dunes',
        aurora: 'silk_dunes',
        sunset: 'silk_dunes',
        prism_caustics: 'prism_curtains',
        ember: 'prism_curtains',
        ocean: 'prism_curtains',
        orbital_halos: 'celestial_orbit',
        orchid: 'celestial_orbit',
      };
      return (typeof rawBg === 'string' && legacyMap[rawBg]) || 'nebula_blooms';
    })()) as BackgroundPreset,
    tray: (() => {
      const trayRaw = isRecord(settingsRaw.tray) ? settingsRaw.tray : {};
      const trayMigrated = settingsRaw.trayDaemonDefaultsMigrated === true;
      if (!trayMigrated) {
        return {
          minimizeToTray: true,
          closeToTray: true,
          launchOnStartup: true,
          startMinimizedInTray: true,
        };
      }
      return {
        minimizeToTray:
          typeof trayRaw.minimizeToTray === 'boolean'
            ? trayRaw.minimizeToTray
            : DEFAULT_TRAY_SETTINGS.minimizeToTray,
        closeToTray:
          typeof trayRaw.closeToTray === 'boolean'
            ? trayRaw.closeToTray
            : DEFAULT_TRAY_SETTINGS.closeToTray,
        launchOnStartup:
          typeof trayRaw.launchOnStartup === 'boolean'
            ? trayRaw.launchOnStartup
            : DEFAULT_TRAY_SETTINGS.launchOnStartup,
        startMinimizedInTray:
          typeof trayRaw.startMinimizedInTray === 'boolean'
            ? trayRaw.startMinimizedInTray
            : DEFAULT_TRAY_SETTINGS.startMinimizedInTray,
      };
    })(),
    dvr: (() => {
      const dvrRaw = isRecord(settingsRaw.dvr) ? settingsRaw.dvr : {};
      const qualityCap =
        dvrRaw.qualityCap === 'source' ||
        dvrRaw.qualityCap === '1080p' ||
        dvrRaw.qualityCap === '720p' ||
        dvrRaw.qualityCap === '480p'
          ? dvrRaw.qualityCap
          : DEFAULT_DVR_SETTINGS.qualityCap;
      const diskCapPolicy =
        dvrRaw.diskCapPolicy === 'stop' || dvrRaw.diskCapPolicy === 'prune_oldest'
          ? dvrRaw.diskCapPolicy
          : DEFAULT_DVR_SETTINGS.diskCapPolicy;
      return {
        enabled:
          typeof dvrRaw.enabled === 'boolean'
            ? dvrRaw.enabled
            : DEFAULT_DVR_SETTINGS.enabled,
        vaultFolder:
          typeof dvrRaw.vaultFolder === 'string' ? dvrRaw.vaultFolder.trim() : '',
        maxConcurrentRecordings:
          typeof dvrRaw.maxConcurrentRecordings === 'number' &&
          Number.isFinite(dvrRaw.maxConcurrentRecordings)
            ? Math.min(10, Math.max(1, Math.round(dvrRaw.maxConcurrentRecordings)))
            : DEFAULT_DVR_SETTINGS.maxConcurrentRecordings,
        maxVaultSizeGb:
          typeof dvrRaw.maxVaultSizeGb === 'number' &&
          Number.isFinite(dvrRaw.maxVaultSizeGb) &&
          dvrRaw.maxVaultSizeGb >= 0
            ? Math.round(dvrRaw.maxVaultSizeGb)
            : DEFAULT_DVR_SETTINGS.maxVaultSizeGb,
        minFreeDiskSpaceGb:
          typeof dvrRaw.minFreeDiskSpaceGb === 'number' &&
          Number.isFinite(dvrRaw.minFreeDiskSpaceGb) &&
          dvrRaw.minFreeDiskSpaceGb >= 1
            ? Math.min(2000, Math.round(dvrRaw.minFreeDiskSpaceGb))
            : DEFAULT_DVR_SETTINGS.minFreeDiskSpaceGb,
        diskCapPolicy,
        qualityCap,
        splitSegmentMinutes:
          typeof dvrRaw.splitSegmentMinutes === 'number' &&
          Number.isFinite(dvrRaw.splitSegmentMinutes) &&
          dvrRaw.splitSegmentMinutes >= 0
            ? Math.round(dvrRaw.splitSegmentMinutes)
            : DEFAULT_DVR_SETTINGS.splitSegmentMinutes,
        minValidDurationSec:
          typeof dvrRaw.minValidDurationSec === 'number' &&
          Number.isFinite(dvrRaw.minValidDurationSec) &&
          dvrRaw.minValidDurationSec >= 0
            ? Math.round(dvrRaw.minValidDurationSec)
            : DEFAULT_DVR_SETTINGS.minValidDurationSec,
        reconnectGraceSec:
          typeof dvrRaw.reconnectGraceSec === 'number' &&
          Number.isFinite(dvrRaw.reconnectGraceSec) &&
          dvrRaw.reconnectGraceSec >= 0
            ? Math.round(dvrRaw.reconnectGraceSec)
            : DEFAULT_DVR_SETTINGS.reconnectGraceSec,
        recordPublicOnly:
          typeof dvrRaw.recordPublicOnly === 'boolean'
            ? dvrRaw.recordPublicOnly
            : DEFAULT_DVR_SETTINGS.recordPublicOnly,
        defaultMinProtectedRecordings:
          typeof dvrRaw.defaultMinProtectedRecordings === 'number' &&
          Number.isFinite(dvrRaw.defaultMinProtectedRecordings) &&
          dvrRaw.defaultMinProtectedRecordings >= 0
            ? Math.min(500, Math.round(dvrRaw.defaultMinProtectedRecordings))
            : DEFAULT_DVR_SETTINGS.defaultMinProtectedRecordings,
        ffmpegPath:
          typeof dvrRaw.ffmpegPath === 'string' ? dvrRaw.ffmpegPath.trim() : '',
        backupReminderEnabled:
          typeof dvrRaw.backupReminderEnabled === 'boolean'
            ? dvrRaw.backupReminderEnabled
            : DEFAULT_DVR_SETTINGS.backupReminderEnabled,
        ...(() => {
          const warningPct =
            typeof dvrRaw.backupWarningPct === 'number' &&
            Number.isFinite(dvrRaw.backupWarningPct)
              ? Math.min(50, Math.max(1, Math.round(dvrRaw.backupWarningPct)))
              : DEFAULT_DVR_SETTINGS.backupWarningPct ?? 10;
          const rawCriticalPct =
            typeof dvrRaw.backupCriticalPct === 'number' &&
            Number.isFinite(dvrRaw.backupCriticalPct)
              ? Math.min(25, Math.max(0, Math.round(dvrRaw.backupCriticalPct)))
              : DEFAULT_DVR_SETTINGS.backupCriticalPct ?? 3;
          return {
            backupWarningPct: warningPct,
            backupCriticalPct: Math.min(rawCriticalPct, warningPct),
          };
        })(),
        backupSnoozeHours:
          typeof dvrRaw.backupSnoozeHours === 'number' &&
          Number.isFinite(dvrRaw.backupSnoozeHours)
            ? Math.min(168, Math.max(1, Math.round(dvrRaw.backupSnoozeHours)))
            : DEFAULT_DVR_SETTINGS.backupSnoozeHours,
      };
    })(),
    snapshots: (() => {
      const snapRaw = isRecord(settingsRaw.snapshots) ? settingsRaw.snapshots : {};
      const scope =
        snapRaw.scope === 'all' || snapRaw.scope === 'tiers' || snapRaw.scope === 'off'
          ? snapRaw.scope
          : DEFAULT_SNAPSHOT_SETTINGS.scope;
      return {
        enabled:
          typeof snapRaw.enabled === 'boolean'
            ? snapRaw.enabled
            : DEFAULT_SNAPSHOT_SETTINGS.enabled,
        scope,
        targetTierIds: Array.isArray(snapRaw.targetTierIds)
          ? snapRaw.targetTierIds.filter((id): id is string => typeof id === 'string')
          : [],
        initialDelaySec:
          typeof snapRaw.initialDelaySec === 'number' &&
          Number.isFinite(snapRaw.initialDelaySec)
            ? Math.min(240, Math.max(90, Math.round(snapRaw.initialDelaySec)))
            : DEFAULT_SNAPSHOT_SETTINGS.initialDelaySec,
        intervalMin:
          typeof snapRaw.intervalMin === 'number' &&
          Number.isFinite(snapRaw.intervalMin)
            ? Math.min(240, Math.max(5, Math.round(snapRaw.intervalMin)))
            : DEFAULT_SNAPSHOT_SETTINGS.intervalMin,
        maxSnapshotsPerModel:
          typeof snapRaw.maxSnapshotsPerModel === 'number' &&
          Number.isFinite(snapRaw.maxSnapshotsPerModel) &&
          snapRaw.maxSnapshotsPerModel >= 0
            ? Math.round(snapRaw.maxSnapshotsPerModel)
            : DEFAULT_SNAPSHOT_SETTINGS.maxSnapshotsPerModel,
        autoSelectPrimaryThumbnail:
          typeof snapRaw.autoSelectPrimaryThumbnail === 'boolean'
            ? snapRaw.autoSelectPrimaryThumbnail
            : DEFAULT_SNAPSHOT_SETTINGS.autoSelectPrimaryThumbnail,
        generateDvrStoryboards:
          typeof snapRaw.generateDvrStoryboards === 'boolean'
            ? snapRaw.generateDvrStoryboards
            : DEFAULT_SNAPSHOT_SETTINGS.generateDvrStoryboards,
      };
    })(),
    strikePresets: (() => {
      const spRaw = isRecord(settingsRaw.strikePresets) ? settingsRaw.strikePresets : {};
      return {
        positive: sanitizeStrikePresetList(spRaw.positive, DEFAULT_STRIKE_PRESETS.positive),
        negative: sanitizeStrikePresetList(spRaw.negative, DEFAULT_STRIKE_PRESETS.negative),
      };
    })(),
    proxyModule: (() => {
      const pmRaw = isRecord(settingsRaw.proxyModule) ? settingsRaw.proxyModule : {};
      const freeCap: 'source' | '1080p' | '720p' | '480p' =
        pmRaw.freeProxyQualityCap === 'source' ||
        pmRaw.freeProxyQualityCap === '1080p' ||
        pmRaw.freeProxyQualityCap === '720p' ||
        pmRaw.freeProxyQualityCap === '480p'
          ? pmRaw.freeProxyQualityCap
          : '480p';
      const customProxies = Array.isArray(pmRaw.customProxies)
        ? pmRaw.customProxies
            .filter(isRecord)
            .map((c, idx) => ({
              id:
                typeof c.id === 'string' && c.id.trim()
                  ? c.id.trim().slice(0, 64)
                  : `cpx_${idx}`,
              url: typeof c.url === 'string' ? c.url.trim().slice(0, 1200) : '',
              ...(typeof c.label === 'string' && c.label.trim()
                ? { label: c.label.trim().slice(0, 64) }
                : {}),
              enabled: typeof c.enabled === 'boolean' ? c.enabled : true,
            }))
            .filter((c) => c.url.length > 0)
        : [];
      const disabledZones = normalizeDisabledProxyZones(pmRaw.disabledZones);
      return {
        enabled: typeof pmRaw.enabled === 'boolean' ? pmRaw.enabled : false,
        autoFreePoolEnabled:
          typeof pmRaw.autoFreePoolEnabled === 'boolean' ? pmRaw.autoFreePoolEnabled : true,
        psiphonEnabled:
          typeof pmRaw.psiphonEnabled === 'boolean' ? pmRaw.psiphonEnabled : true,
        freeProxyQualityCap: freeCap,
        customProxies,
        disabledZones,
        ...(typeof pmRaw.singBoxPath === 'string' && pmRaw.singBoxPath.trim()
          ? { singBoxPath: pmRaw.singBoxPath.trim().slice(0, 400) }
          : {}),
        ...(Array.isArray(pmRaw.customSubscriptions)
          ? {
              customSubscriptions: pmRaw.customSubscriptions
                .filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
                .map((u) => u.trim().slice(0, 400))
                .slice(0, 12),
            }
          : {}),
      };
    })(),
  };

  const version =
    typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version >= 1
      ? raw.version
      : 1;

  return {
    version,
    inbox,
    tiers,
    models,
    trashedModels,
    settings,
  };
}

async function renameWithRetry(
  source: string,
  destination: string,
  maxRetries = 10,
  shouldAbort?: () => boolean
): Promise<boolean> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (shouldAbort?.()) {
      return false;
    }
    try {
      await fs.rename(source, destination);
      return true;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EBUSY' || code === 'EPERM') && attempt < maxRetries) {
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  return false;
}

function renameWithRetrySync(source: string, destination: string, maxRetries = 10): void {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      fsSync.renameSync(source, destination);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === 'EBUSY' || code === 'EPERM') && attempt < maxRetries) {
        const delayMs = 15 * (attempt + 1);
        try {
          const shared = new Int32Array(new SharedArrayBuffer(4));
          Atomics.wait(shared, 0, 0, delayMs);
        } catch {
          const end = Date.now() + delayMs;
          while (Date.now() < end) {}
        }
        continue;
      }
      throw err;
    }
  }
}

export class JsonStorageService {
  private readonly filePath: string;
  private readonly backupPath: string;
  private writeQueue: Promise<void> = Promise.resolve();
  private writeSeq = 0;
  private lastSyncSeq = 0;
  private expiredTrashUsernames: string[] = [];

  constructor(
    private readonly userDataDir: string,
    private readonly legacyUserDataDirs: string[] = [],
    private readonly onDiagnostic?: (
      level: 'ERROR' | 'WARN' | 'INFO',
      event: string,
      details?: unknown
    ) => void
  ) {
    this.filePath = path.join(userDataDir, DATA_FILE_NAME);
    this.backupPath = path.join(userDataDir, BACKUP_FILE_NAME);
  }

  public getDataFilePath(): string {
    return this.filePath;
  }

  public consumeExpiredTrashUsernames(): string[] {
    const out = [...this.expiredTrashUsernames];
    this.expiredTrashUsernames = [];
    return out;
  }

  private captureExpiredTrash(raw: unknown, cleaned: AppData): void {
    if (!isRecord(raw) || !Array.isArray(raw.trashedModels)) return;
    const surviving = new Set<string>();
    for (const m of cleaned.models) {
      if (m.username) surviving.add(m.username.trim().toLowerCase());
    }
    for (const m of cleaned.trashedModels ?? []) {
      if (m.username) surviving.add(m.username.trim().toLowerCase());
    }
    const expiredSet = new Set<string>();
    for (const item of raw.trashedModels) {
      if (!isRecord(item) || typeof item.username !== 'string') continue;
      const uname = item.username.trim();
      if (!uname) continue;
      if (!surviving.has(uname.toLowerCase())) {
        expiredSet.add(uname);
      }
    }
    this.expiredTrashUsernames = Array.from(expiredSet);
  }

  private async isValidJsonFile(targetPath: string): Promise<boolean> {
    try {
      const content = await fs.readFile(targetPath, 'utf-8');
      const parsed = JSON.parse(content);
      return isRecord(parsed);
    } catch {
      return false;
    }
  }

  private isValidJsonFileSync(targetPath: string): boolean {
    try {
      const content = fsSync.readFileSync(targetPath, 'utf-8');
      const parsed = JSON.parse(content);
      return isRecord(parsed);
    } catch {
      return false;
    }
  }

  private async writePrimaryOnly(clean: AppData): Promise<void> {
    await fs.mkdir(this.userDataDir, { recursive: true });
    const serialized = JSON.stringify(clean, null, 2);
    const tempPath = `${this.filePath}.${Date.now()}.${++this.writeSeq}.tmp`;
    try {
      await fs.writeFile(tempPath, serialized, 'utf-8');
      await renameWithRetry(tempPath, this.filePath);
    } catch (err) {
      await fs.rm(tempPath, { force: true }).catch(() => {});
      throw err;
    }
  }

  private async migrateLegacyIfNeeded(): Promise<void> {
    try {
      await fs.access(this.filePath);
      return; // Current watchpulse-data.json already exists
    } catch {
      // Proceed to check legacy paths
    }

    const candidateDirs = [this.userDataDir, ...this.legacyUserDataDirs];
    for (const dir of candidateDirs) {
      if (!dir) continue;
      const legacyPrimary = path.join(dir, LEGACY_DATA_FILE_NAME);
      const legacyBackup = path.join(dir, LEGACY_BACKUP_FILE_NAME);
      try {
        await fs.access(legacyPrimary);
        await fs.copyFile(legacyPrimary, this.filePath);
        this.onDiagnostic?.('INFO', 'Migrated legacy modelsort-data.json into WatchPulse storage', {
          fromDir: dir,
        });
        try {
          await fs.access(legacyBackup);
          await fs.copyFile(legacyBackup, this.backupPath);
        } catch {
          // Optional legacy backup
        }

        // Copy cached thumbnails if migrating from a separate legacy directory
        if (path.resolve(dir) !== path.resolve(this.userDataDir)) {
          const legacyThumbs = path.join(dir, 'thumbnails');
          const targetThumbs = path.join(this.userDataDir, 'thumbnails');
          try {
            const entries = await fs.readdir(legacyThumbs, { withFileTypes: true });
            await fs.mkdir(targetThumbs, { recursive: true });
            for (const entry of entries) {
              if (entry.isFile()) {
                const destFile = path.join(targetThumbs, entry.name);
                try {
                  await fs.access(destFile);
                } catch {
                  await fs.copyFile(path.join(legacyThumbs, entry.name), destFile);
                }
              }
            }
          } catch {
            // No legacy thumbnails folder
          }
        }
        return;
      } catch {
        // Legacy primary file not in this candidate dir
      }
    }
  }

  public async load(): Promise<AppData> {
    await fs.mkdir(this.userDataDir, { recursive: true });
    await this.migrateLegacyIfNeeded();
    try {
      const content = await fs.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(content);
      const cleaned = sanitizeAppData(parsed);
      this.captureExpiredTrash(parsed, cleaned);
      if (isRecord(parsed) && isRecord(parsed.settings) && parsed.settings.trayDaemonDefaultsMigrated !== true) {
        this.onDiagnostic?.('INFO', 'Migrated v4.1.6 tray daemon defaults on startup load');
      }
      return cleaned;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        const initial = createDefaultAppData();
        await this.save(initial);
        return initial;
      }

      // Preserve corrupted primary file before attempting recovery or reset
      try {
        const stat = await fs.stat(this.filePath);
        if (stat.isFile() && stat.size > 0) {
          const corruptBackupName = `watchpulse-data.corrupt-${Date.now()}.json`;
          await fs.copyFile(this.filePath, path.join(this.userDataDir, corruptBackupName));
        }
      } catch {
        // ignore if primary was missing or unreadable
      }

      // Attempt recovery from backup file if primary JSON is corrupted
      try {
        const backupContent = await fs.readFile(this.backupPath, 'utf-8');
        const parsedBackup = JSON.parse(backupContent);
        const repaired = sanitizeAppData(parsedBackup);
        this.captureExpiredTrash(parsedBackup, repaired);
        await this.writePrimaryOnly(repaired).catch(() => {});
        this.onDiagnostic?.('WARN', 'Primary data JSON was corrupt; recovered cleanly from backup', {
          recoveredModels: repaired.models.length,
        });
        return repaired;
      } catch {
        // Preserve corrupted backup file if it also failed
        try {
          const stat = await fs.stat(this.backupPath);
          if (stat.isFile() && stat.size > 0) {
            const corruptBackupName = `watchpulse-data.bak.corrupt-${Date.now()}.json`;
            await fs.copyFile(this.backupPath, path.join(this.userDataDir, corruptBackupName));
          }
        } catch {
          // ignore if backup was missing or unreadable
        }
        const fallback = createDefaultAppData();
        this.onDiagnostic?.('ERROR', 'Both primary and backup storage JSON were unreadable; reset to defaults');
        await this.save(fallback);
        return fallback;
      }
    }
  }

  public async save(data: AppData): Promise<AppData> {
    const clean = sanitizeAppData(data);
    const mySeq = ++this.writeSeq;

    const runWrite = async () => {
      // If a newer sync write occurred, skip this older queued write
      if (mySeq < this.lastSyncSeq) {
        return;
      }

      await fs.mkdir(this.userDataDir, { recursive: true });
      const serialized = JSON.stringify(clean, null, 2);
      const tempPath = `${this.filePath}.${Date.now()}.${mySeq}.tmp`;

      try {
        await fs.writeFile(tempPath, serialized, 'utf-8');

        // Check again after write if a sync save happened in the meantime
        if (mySeq < this.lastSyncSeq) {
          await fs.rm(tempPath, { force: true }).catch(() => {});
          return;
        }

        // Rotate current file to backup atomically if current primary is valid JSON
        if (await this.isValidJsonFile(this.filePath)) {
          const backupTempPath = `${this.backupPath}.${Date.now()}.${mySeq}.tmp`;
          try {
            await fs.copyFile(this.filePath, backupTempPath);
            if (mySeq >= this.lastSyncSeq) {
              const renamedBak = await renameWithRetry(
                backupTempPath,
                this.backupPath,
                5,
                () => mySeq < this.lastSyncSeq
              );
              if (!renamedBak) {
                await fs.rm(backupTempPath, { force: true }).catch(() => {});
              }
            } else {
              await fs.rm(backupTempPath, { force: true }).catch(() => {});
            }
          } catch {
            await fs.rm(backupTempPath, { force: true }).catch(() => {});
            // Backup copy failure shouldn't abort saving primary
          }
        }

        // Check again before rename
        if (mySeq < this.lastSyncSeq) {
          await fs.rm(tempPath, { force: true }).catch(() => {});
          return;
        }

        const renamed = await renameWithRetry(
          tempPath,
          this.filePath,
          10,
          () => mySeq < this.lastSyncSeq
        );
        if (!renamed) {
          await fs.rm(tempPath, { force: true }).catch(() => {});
        }
      } catch (err) {
        await fs.rm(tempPath, { force: true }).catch(() => {});
        throw err;
      }
    };

    const currentWrite = this.writeQueue.catch(() => {}).then(runWrite);
    this.writeQueue = currentWrite.catch(() => {});
    await currentWrite;
    return clean;
  }

  public saveSync(data: AppData): AppData {
    const clean = sanitizeAppData(data);
    const syncSeq = ++this.writeSeq;
    this.lastSyncSeq = syncSeq;

    fsSync.mkdirSync(this.userDataDir, { recursive: true });
    const serialized = JSON.stringify(clean, null, 2);
    const tempPath = `${this.filePath}.${Date.now()}.${syncSeq}.sync.tmp`;
    const backupTempPath = `${this.backupPath}.${Date.now()}.${syncSeq}.sync.tmp`;
    try {
      fsSync.writeFileSync(tempPath, serialized, 'utf-8');
      if (this.isValidJsonFileSync(this.filePath)) {
        try {
          fsSync.copyFileSync(this.filePath, backupTempPath);
          renameWithRetrySync(backupTempPath, this.backupPath, 5);
        } catch {
          try {
            fsSync.rmSync(backupTempPath, { force: true });
          } catch {
            // Optional backup copy
          }
        }
      }
      renameWithRetrySync(tempPath, this.filePath);
    } catch (err) {
      try {
        fsSync.rmSync(tempPath, { force: true });
      } catch {
        // ignore cleanup failure
      }
      throw err;
    }
    return clean;
  }
}
