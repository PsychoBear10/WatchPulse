import {
  DEFAULT_DVR_SETTINGS,
  DEFAULT_LIVE_FEED,
  DEFAULT_SNAPSHOT_SETTINGS,
  DEFAULT_TRAY_SETTINGS,
  DEFAULT_URL_TEMPLATES,
  createDefaultAppData,
} from '../services/bridge';
import {
  AppData,
  AppSettings,
  ManualActivityStats,
  ModelRecord,
  ModelStrikeEntry,
  PendingTierReview,
  ProxyZoneId,
} from '../types/models';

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
import { buildOriginalProfileUrl, sanitizeUsername } from './sanitizer';
import {
  MAX_STRIKE_HISTORY,
  MAX_STRIKE_THRESHOLD,
  NEGATIVE_STRIKE_PRESETS,
  POSITIVE_STRIKE_PRESETS,
  STRIKE_THRESHOLD,
  clampStrikeScore,
  sanitizeStrikePresetList,
  sanitizeStrikeThresholdValue,
} from './strikes';
import { sanitizeVodChaptersList } from './vodChapters';
import { pruneAndSanitizeHourlyViewers } from './viewerTelemetry';
import {
  DEFAULT_BACKGROUND_PRESET,
  DEFAULT_THEME_PALETTE,
  sanitizeBackgroundPreset,
  sanitizeThemeMode,
  sanitizeThemePalette,
} from './themePalettes';

function sanitizeHttpTemplate(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (!/^https?:\/\//i.test(trimmed)) return fallback;
  return trimmed;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isValidIsoTimestamp(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.trim().length > 0 &&
    Number.isFinite(Date.parse(val))
  );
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

export function sanitizeClientSettings(
  raw: unknown,
  fallbackSettings: AppSettings = createDefaultAppData().settings
): AppSettings {
  const settingsRaw = isRecord(raw) ? raw : {};
  const templatesRaw = isRecord(settingsRaw.urlTemplates)
    ? settingsRaw.urlTemplates
    : {};
  const liveFeedRaw = isRecord(settingsRaw.liveFeed) ? settingsRaw.liveFeed : {};

  return {
    confirmDelete:
      typeof settingsRaw.confirmDelete === 'boolean'
        ? settingsRaw.confirmDelete
        : fallbackSettings.confirmDelete,
    deckSourceFilter:
      typeof settingsRaw.deckSourceFilter === 'string'
        ? settingsRaw.deckSourceFilter
        : fallbackSettings.deckSourceFilter,
    triageDefaultMigrated:
      typeof settingsRaw.triageDefaultMigrated === 'boolean'
        ? settingsRaw.triageDefaultMigrated
        : false,
    hasCompletedOnboarding:
      typeof settingsRaw.hasCompletedOnboarding === 'boolean'
        ? settingsRaw.hasCompletedOnboarding
        : fallbackSettings.hasCompletedOnboarding ?? false,
    trayDaemonDefaultsMigrated:
      typeof settingsRaw.trayDaemonDefaultsMigrated === 'boolean'
        ? settingsRaw.trayDaemonDefaultsMigrated
        : false,
    defaultReviewCadenceDays:
      typeof settingsRaw.defaultReviewCadenceDays === 'number' &&
      Number.isFinite(settingsRaw.defaultReviewCadenceDays) &&
      settingsRaw.defaultReviewCadenceDays >= 0
        ? settingsRaw.defaultReviewCadenceDays
        : fallbackSettings.defaultReviewCadenceDays,
    reviewSpreadDays:
      typeof settingsRaw.reviewSpreadDays === 'number' &&
      Number.isFinite(settingsRaw.reviewSpreadDays) &&
      settingsRaw.reviewSpreadDays >= 0
        ? settingsRaw.reviewSpreadDays
        : fallbackSettings.reviewSpreadDays ?? 7,
    staleOfflineDays:
      typeof settingsRaw.staleOfflineDays === 'number' &&
      Number.isFinite(settingsRaw.staleOfflineDays) &&
      settingsRaw.staleOfflineDays >= 0
        ? settingsRaw.staleOfflineDays
        : fallbackSettings.staleOfflineDays,
    trashRetentionDays:
      typeof settingsRaw.trashRetentionDays === 'number' &&
      Number.isFinite(settingsRaw.trashRetentionDays) &&
      settingsRaw.trashRetentionDays >= 1
        ? Math.round(settingsRaw.trashRetentionDays)
        : fallbackSettings.trashRetentionDays,
    defaultPromoThreshold:
      sanitizeStrikeThresholdValue(settingsRaw.defaultPromoThreshold) ??
      sanitizeStrikeThresholdValue(fallbackSettings.defaultPromoThreshold) ??
      STRIKE_THRESHOLD,
    defaultDemoThreshold:
      sanitizeStrikeThresholdValue(settingsRaw.defaultDemoThreshold) ??
      sanitizeStrikeThresholdValue(fallbackSettings.defaultDemoThreshold) ??
      STRIKE_THRESHOLD,
    autoDropOfflineStreams:
      typeof settingsRaw.autoDropOfflineStreams === 'boolean'
        ? settingsRaw.autoDropOfflineStreams
        : Boolean(fallbackSettings.autoDropOfflineStreams),
    autoCheckUpdates:
      typeof settingsRaw.autoCheckUpdates === 'boolean'
        ? settingsRaw.autoCheckUpdates
        : fallbackSettings.autoCheckUpdates ?? true,
    urlTemplates: {
      cbhours: sanitizeHttpTemplate(templatesRaw.cbhours, DEFAULT_URL_TEMPLATES.cbhours),
      cbexplorer: sanitizeHttpTemplate(templatesRaw.cbexplorer, DEFAULT_URL_TEMPLATES.cbexplorer),
      archivebate: sanitizeHttpTemplate(templatesRaw.archivebate, DEFAULT_URL_TEMPLATES.archivebate),
      livePreview: sanitizeHttpTemplate(templatesRaw.livePreview, DEFAULT_URL_TEMPLATES.livePreview),
    },
    liveFeed: {
      enabled:
        typeof liveFeedRaw.enabled === 'boolean'
          ? liveFeedRaw.enabled
          : DEFAULT_LIVE_FEED.enabled,
      endpointTemplate: (() => {
        const raw =
          typeof liveFeedRaw.endpointTemplate === 'string'
            ? liveFeedRaw.endpointTemplate.trim()
            : '';
        if (
          !raw ||
          !/^https?:\/\//i.test(raw) ||
          raw.includes('cbexplorer_users_online_v3.json') ||
          raw.includes('cb_users_online_v3.json') ||
          raw.includes('digitaloceanspaces.com') ||
          raw.includes('cbexplorer.com')
        ) {
          return DEFAULT_LIVE_FEED.endpointTemplate;
        }
        return raw;
      })(),
      affiliateWm:
        typeof liveFeedRaw.affiliateWm === 'string'
          ? liveFeedRaw.affiliateWm.trim()
          : DEFAULT_LIVE_FEED.affiliateWm,
      authHeader:
        typeof liveFeedRaw.authHeader === 'string'
          ? liveFeedRaw.authHeader.trim()
          : DEFAULT_LIVE_FEED.authHeader ?? '',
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
    themeMode: sanitizeThemeMode(
      settingsRaw.themeMode,
      fallbackSettings.themeMode ?? 'dark'
    ),
    themePalette: sanitizeThemePalette(
      settingsRaw.themePalette,
      fallbackSettings.themePalette ?? DEFAULT_THEME_PALETTE
    ),
    backgroundPreset: sanitizeBackgroundPreset(
      settingsRaw.backgroundPreset,
      fallbackSettings.backgroundPreset ?? DEFAULT_BACKGROUND_PRESET
    ),
    tray: (() => {
      const trayRaw = isRecord(settingsRaw.tray) ? settingsRaw.tray : {};
      const fb = fallbackSettings.tray ?? DEFAULT_TRAY_SETTINGS;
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
            : fb.minimizeToTray,
        closeToTray:
          typeof trayRaw.closeToTray === 'boolean'
            ? trayRaw.closeToTray
            : fb.closeToTray,
        launchOnStartup:
          typeof trayRaw.launchOnStartup === 'boolean'
            ? trayRaw.launchOnStartup
            : fb.launchOnStartup,
        startMinimizedInTray:
          typeof trayRaw.startMinimizedInTray === 'boolean'
            ? trayRaw.startMinimizedInTray
            : fb.startMinimizedInTray,
      };
    })(),
    dvr: (() => {
      const dvrRaw = isRecord(settingsRaw.dvr) ? settingsRaw.dvr : {};
      const fb = fallbackSettings.dvr ?? DEFAULT_DVR_SETTINGS;
      const qualityCap =
        dvrRaw.qualityCap === 'source' ||
        dvrRaw.qualityCap === '1080p' ||
        dvrRaw.qualityCap === '720p' ||
        dvrRaw.qualityCap === '480p'
          ? dvrRaw.qualityCap
          : fb.qualityCap;
      const diskCapPolicy =
        dvrRaw.diskCapPolicy === 'stop' || dvrRaw.diskCapPolicy === 'prune_oldest'
          ? dvrRaw.diskCapPolicy
          : fb.diskCapPolicy;
      return {
        enabled: typeof dvrRaw.enabled === 'boolean' ? dvrRaw.enabled : fb.enabled,
        vaultFolder:
          typeof dvrRaw.vaultFolder === 'string'
            ? dvrRaw.vaultFolder.trim()
            : fb.vaultFolder,
        maxConcurrentRecordings:
          typeof dvrRaw.maxConcurrentRecordings === 'number' &&
          Number.isFinite(dvrRaw.maxConcurrentRecordings)
            ? Math.min(10, Math.max(1, Math.round(dvrRaw.maxConcurrentRecordings)))
            : fb.maxConcurrentRecordings,
        maxVaultSizeGb:
          typeof dvrRaw.maxVaultSizeGb === 'number' &&
          Number.isFinite(dvrRaw.maxVaultSizeGb) &&
          dvrRaw.maxVaultSizeGb >= 0
            ? Math.round(dvrRaw.maxVaultSizeGb)
            : fb.maxVaultSizeGb,
        minFreeDiskSpaceGb:
          typeof dvrRaw.minFreeDiskSpaceGb === 'number' &&
          Number.isFinite(dvrRaw.minFreeDiskSpaceGb) &&
          dvrRaw.minFreeDiskSpaceGb >= 1
            ? Math.min(2000, Math.round(dvrRaw.minFreeDiskSpaceGb))
            : fb.minFreeDiskSpaceGb,
        diskCapPolicy,
        qualityCap,
        splitSegmentMinutes:
          typeof dvrRaw.splitSegmentMinutes === 'number' &&
          Number.isFinite(dvrRaw.splitSegmentMinutes) &&
          dvrRaw.splitSegmentMinutes >= 0
            ? Math.round(dvrRaw.splitSegmentMinutes)
            : fb.splitSegmentMinutes,
        minValidDurationSec:
          typeof dvrRaw.minValidDurationSec === 'number' &&
          Number.isFinite(dvrRaw.minValidDurationSec) &&
          dvrRaw.minValidDurationSec >= 0
            ? Math.round(dvrRaw.minValidDurationSec)
            : fb.minValidDurationSec,
        reconnectGraceSec:
          typeof dvrRaw.reconnectGraceSec === 'number' &&
          Number.isFinite(dvrRaw.reconnectGraceSec) &&
          dvrRaw.reconnectGraceSec >= 0
            ? Math.round(dvrRaw.reconnectGraceSec)
            : fb.reconnectGraceSec,
        recordPublicOnly:
          typeof dvrRaw.recordPublicOnly === 'boolean'
            ? dvrRaw.recordPublicOnly
            : fb.recordPublicOnly,
        defaultMinProtectedRecordings:
          typeof dvrRaw.defaultMinProtectedRecordings === 'number' &&
          Number.isFinite(dvrRaw.defaultMinProtectedRecordings) &&
          dvrRaw.defaultMinProtectedRecordings >= 0
            ? Math.min(500, Math.round(dvrRaw.defaultMinProtectedRecordings))
            : fb.defaultMinProtectedRecordings ?? 0,
        ffmpegPath:
          typeof dvrRaw.ffmpegPath === 'string'
            ? dvrRaw.ffmpegPath.trim()
            : fb.ffmpegPath ?? '',
        backupReminderEnabled:
          typeof dvrRaw.backupReminderEnabled === 'boolean'
            ? dvrRaw.backupReminderEnabled
            : fb.backupReminderEnabled ?? true,
        ...(() => {
          const warningPct =
            typeof dvrRaw.backupWarningPct === 'number' &&
            Number.isFinite(dvrRaw.backupWarningPct)
              ? Math.min(50, Math.max(1, Math.round(dvrRaw.backupWarningPct)))
              : fb.backupWarningPct ?? 10;
          const rawCritPct =
            typeof dvrRaw.backupCriticalPct === 'number' &&
            Number.isFinite(dvrRaw.backupCriticalPct)
              ? Math.min(25, Math.max(0, Math.round(dvrRaw.backupCriticalPct)))
              : fb.backupCriticalPct ?? 3;
          return {
            backupWarningPct: warningPct,
            backupCriticalPct: Math.min(rawCritPct, warningPct),
          };
        })(),
        backupSnoozeHours:
          typeof dvrRaw.backupSnoozeHours === 'number' &&
          Number.isFinite(dvrRaw.backupSnoozeHours)
            ? Math.min(168, Math.max(1, Math.round(dvrRaw.backupSnoozeHours)))
            : fb.backupSnoozeHours ?? 24,
      };
    })(),
    snapshots: (() => {
      const snapRaw = isRecord(settingsRaw.snapshots) ? settingsRaw.snapshots : {};
      const fb = fallbackSettings.snapshots ?? DEFAULT_SNAPSHOT_SETTINGS;
      const scope =
        snapRaw.scope === 'all' || snapRaw.scope === 'tiers' || snapRaw.scope === 'off'
          ? snapRaw.scope
          : fb.scope;
      return {
        enabled: typeof snapRaw.enabled === 'boolean' ? snapRaw.enabled : fb.enabled,
        scope,
        targetTierIds: Array.isArray(snapRaw.targetTierIds)
          ? snapRaw.targetTierIds.filter((id): id is string => typeof id === 'string')
          : fb.targetTierIds,
        initialDelaySec:
          typeof snapRaw.initialDelaySec === 'number' &&
          Number.isFinite(snapRaw.initialDelaySec)
            ? Math.min(240, Math.max(90, Math.round(snapRaw.initialDelaySec)))
            : fb.initialDelaySec,
        intervalMin:
          typeof snapRaw.intervalMin === 'number' &&
          Number.isFinite(snapRaw.intervalMin)
            ? Math.min(240, Math.max(5, Math.round(snapRaw.intervalMin)))
            : fb.intervalMin,
        maxSnapshotsPerModel:
          typeof snapRaw.maxSnapshotsPerModel === 'number' &&
          Number.isFinite(snapRaw.maxSnapshotsPerModel) &&
          snapRaw.maxSnapshotsPerModel >= 0
            ? Math.round(snapRaw.maxSnapshotsPerModel)
            : fb.maxSnapshotsPerModel,
        autoSelectPrimaryThumbnail:
          typeof snapRaw.autoSelectPrimaryThumbnail === 'boolean'
            ? snapRaw.autoSelectPrimaryThumbnail
            : fb.autoSelectPrimaryThumbnail,
        generateDvrStoryboards:
          typeof snapRaw.generateDvrStoryboards === 'boolean'
            ? snapRaw.generateDvrStoryboards
            : fb.generateDvrStoryboards,
      };
    })(),
    strikePresets: (() => {
      const spRaw = isRecord(settingsRaw.strikePresets) ? settingsRaw.strikePresets : {};
      const fb = fallbackSettings.strikePresets;
      return {
        positive: sanitizeStrikePresetList(
          spRaw.positive,
          fb?.positive ?? POSITIVE_STRIKE_PRESETS
        ),
        negative: sanitizeStrikePresetList(
          spRaw.negative,
          fb?.negative ?? NEGATIVE_STRIKE_PRESETS
        ),
      };
    })(),
    proxyModule: (() => {
      const pmRaw = isRecord(settingsRaw.proxyModule) ? settingsRaw.proxyModule : {};
      const fb = fallbackSettings.proxyModule;
      const freeCap =
        sanitizeDvrQualityCap(pmRaw.freeProxyQualityCap) ?? fb?.freeProxyQualityCap ?? '480p';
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
        : fb?.customProxies ?? [];
      const disabledZones = Array.isArray(pmRaw.disabledZones)
        ? normalizeDisabledProxyZones(pmRaw.disabledZones)
        : fb?.disabledZones ?? [];
      return {
        enabled: typeof pmRaw.enabled === 'boolean' ? pmRaw.enabled : fb?.enabled ?? false,
        autoFreePoolEnabled:
          typeof pmRaw.autoFreePoolEnabled === 'boolean'
            ? pmRaw.autoFreePoolEnabled
            : fb?.autoFreePoolEnabled ?? true,
        psiphonEnabled:
          typeof pmRaw.psiphonEnabled === 'boolean'
            ? pmRaw.psiphonEnabled
            : fb?.psiphonEnabled ?? true,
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
          : fb?.customSubscriptions
            ? { customSubscriptions: fb.customSubscriptions }
            : {}),
      };
    })(),
  };
}

function sanitizeDvrQualityCap(val: unknown): 'source' | '1080p' | '720p' | '480p' | undefined {
  if (val === 'source' || val === '1080p' || val === '720p' || val === '480p') {
    return val;
  }
  return undefined;
}

function sanitizeClientModel(
  m: Record<string, unknown>,
  idx: number,
  validTierIds: Set<string>,
  now: string,
  topTierId?: string
): ModelRecord {
  const tierId =
    typeof m.tierId === 'string' && validTierIds.has(m.tierId) ? m.tierId : 'inbox';
  const tags = Array.isArray(m.tags)
    ? m.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  const liveTags = Array.isArray(m.liveTags)
    ? Array.from(
        new Set(
          m.liveTags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase().replace(/^#+/, ''))
            .filter(Boolean)
        )
      ).slice(0, 25)
    : undefined;
  const customLinks = Array.isArray(m.customLinks)
    ? m.customLinks
        .filter(isRecord)
        .filter((l) => typeof l.url === 'string' && l.url.trim().length > 0)
        .map((l, lIdx) => {
          let trimmedUrl = (l.url as string).trim();
          if (
            (trimmedUrl.startsWith('"') && trimmedUrl.endsWith('"')) ||
            (trimmedUrl.startsWith("'") && trimmedUrl.endsWith("'"))
          ) {
            trimmedUrl = trimmedUrl.slice(1, -1).trim();
          }
          if (/^file:\/\//i.test(trimmedUrl)) {
            try {
              const p = new URL(trimmedUrl);
              let fsPath = decodeURIComponent(p.pathname);
              const isWinDrive = /^\/[a-zA-Z]:/.test(fsPath);
              if (isWinDrive) fsPath = fsPath.slice(1);
              const isUnc = Boolean(p.host && p.host.toLowerCase() !== 'localhost');
              if (isUnc) fsPath = `\\\\${p.host}${fsPath}`;
              trimmedUrl = isWinDrive || isUnc ? fsPath.replace(/\//g, '\\') : fsPath;
            } catch {
              // ignore
            }
          }
          const sourceType =
            l.sourceType === 'local' ||
            /^(?:[a-zA-Z]:[\\/]|\\\\|\/(?!\/))/.test(trimmedUrl)
              ? ('local' as const)
              : ('online' as const);
          const chapters = sanitizeVodChaptersList(l.chapters, `link_${idx}_${lIdx}`);
          return {
            id: typeof l.id === 'string' && l.id ? l.id : `link_${idx}_${lIdx}`,
            label:
              typeof l.label === 'string' && l.label.trim()
                ? l.label.trim()
                : sourceType === 'local'
                  ? 'Local Video'
                  : 'External VOD',
            url: trimmedUrl,
            sourceType,
            ...(chapters.length > 0 ? { chapters } : {}),
            ...(typeof l.linkedFromFile === 'string' && l.linkedFromFile.trim()
              ? { linkedFromFile: l.linkedFromFile.trim() }
              : {}),
            ...(isValidIsoTimestamp(l.chaptersUpdatedAt)
              ? { chaptersUpdatedAt: l.chaptersUpdatedAt }
              : {}),
          };
        })
    : [];

  let presenceHours: Record<string, number> | undefined;
  if (isRecord(m.presenceHours)) {
    const cleaned: Record<string, number> = {};
    for (const [k, mins] of Object.entries(m.presenceHours)) {
      if (
        isValidPresenceBucket(k) &&
        typeof mins === 'number' &&
        Number.isFinite(mins) &&
        mins > 0
      ) {
        cleaned[k] = Math.min(60, mins);
      }
    }
    if (Object.keys(cleaned).length > 0) presenceHours = cleaned;
  }

  const hourlyViewers = pruneAndSanitizeHourlyViewers(m.hourlyViewers);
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
        typeof ms.avgHoursPerDay === 'number' && Number.isFinite(ms.avgHoursPerDay)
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

  const cleanUsername =
    typeof m.username === 'string'
      ? sanitizeUsername(m.username) || m.username.trim()
      : '';
  const isTopTier = Boolean(topTierId && tierId === topTierId);
  const strikeMaxPos = isTopTier ? 9999 : MAX_STRIKE_THRESHOLD;
  const strikeScore = clampStrikeScore(m.strikeScore, {
    promoThreshold: strikeMaxPos,
    demoThreshold: MAX_STRIKE_THRESHOLD,
  });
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
              ? {
                  resultingScore: clampStrikeScore(e.resultingScore, {
                    promoThreshold: strikeMaxPos,
                    demoThreshold: MAX_STRIKE_THRESHOLD,
                  }),
                }
              : {}),
          };
        })
        .filter((x): x is ModelStrikeEntry => x !== null)
        .slice(-MAX_STRIKE_HISTORY)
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
        strikeScoreAtTrigger: clampStrikeScore(pr.strikeScoreAtTrigger),
      };
    }
  }

  return {
    id: typeof m.id === 'string' && m.id.trim() ? m.id.trim() : `model_${idx}`,
    username: cleanUsername,
    displayName: typeof m.displayName === 'string' ? m.displayName : '',
    originalLink:
      typeof m.originalLink === 'string' && m.originalLink.trim()
        ? m.originalLink.trim()
        : cleanUsername
          ? buildOriginalProfileUrl(cleanUsername)
          : '',
    tierId,
    order: typeof m.order === 'number' && Number.isFinite(m.order) ? m.order : idx,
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
    ...(sanitizeDvrQualityCap(m.dvrQualityCap)
      ? { dvrQualityCap: sanitizeDvrQualityCap(m.dvrQualityCap) }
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

export function sanitizeClientAppData(raw: unknown): AppData {
  const defaults = createDefaultAppData();
  if (!isRecord(raw)) return defaults;

  const usedHotkeys = new Set<string>();
  const inboxRaw = isRecord(raw.inbox) ? raw.inbox : {};
  const rawInboxKey =
    inboxRaw.hotkey !== undefined
      ? sanitizeHotkeyValue(inboxRaw.hotkey)
      : defaults.inbox.hotkey;
  if (rawInboxKey) usedHotkeys.add(rawInboxKey);

  const inboxStrikePromo = sanitizeStrikeThresholdValue(inboxRaw.strikePromoThreshold);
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
    ...(inboxStrikePromo !== undefined ? { strikePromoThreshold: inboxStrikePromo } : {}),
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
          if (hotkey && usedHotkeys.has(hotkey)) hotkey = '';
          else if (hotkey) usedHotkeys.add(hotkey);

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
            order: typeof t.order === 'number' && Number.isFinite(t.order) ? t.order : idx,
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
            ...(sanitizeStrikeThresholdValue(t.strikePromoThreshold) !== undefined
              ? { strikePromoThreshold: sanitizeStrikeThresholdValue(t.strikePromoThreshold) }
              : {}),
            ...(sanitizeStrikeThresholdValue(t.strikeDemoThreshold) !== undefined
              ? { strikeDemoThreshold: sanitizeStrikeThresholdValue(t.strikeDemoThreshold) }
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
      const s = sanitizeClientModel(m, idx, validTierIds, now, topTierId);
      if (!s.username) return;
      const uKey = s.username.toLowerCase();
      if (seenUsernames.has(uKey)) return;
      seenUsernames.add(uKey);
      const uniqueId = seenModelIds.has(s.id) ? `${s.id}_${idx}` : s.id;
      seenModelIds.add(uniqueId);
      models.push(uniqueId === s.id ? s : { ...s, id: uniqueId });
    });
  }

  const rawSettings = sanitizeClientSettings(raw.settings, defaults.settings);
  const normalizedDeckSource =
    rawSettings.deckSourceFilter === '__reviews__' ||
    rawSettings.deckSourceFilter === 'due'
      ? '__due__'
      : !rawSettings.triageDefaultMigrated && rawSettings.deckSourceFilter === 'inbox'
        ? '__due__'
        : rawSettings.deckSourceFilter;
  const deckSourceValid =
    normalizedDeckSource === '__due__' ||
    normalizedDeckSource === 'inbox' ||
    normalizedDeckSource === 'all' ||
    validTierIds.has(normalizedDeckSource);
  const settings: AppSettings = {
    ...rawSettings,
    deckSourceFilter: deckSourceValid ? normalizedDeckSource : '__due__',
    triageDefaultMigrated: true,
    trayDaemonDefaultsMigrated: true,
    snapshots: rawSettings.snapshots
      ? {
          ...rawSettings.snapshots,
          targetTierIds: rawSettings.snapshots.targetTierIds.filter((id) =>
            validTierIds.has(id)
          ),
        }
      : rawSettings.snapshots,
  };
  const retentionCutoffMs =
    Date.now() - settings.trashRetentionDays * 24 * 60 * 60 * 1000;

  const trashedModels: ModelRecord[] = [];
  if (Array.isArray(raw.trashedModels)) {
    raw.trashedModels.filter(isRecord).forEach((m, idx) => {
      const s = sanitizeClientModel(m, idx, validTierIds, now, topTierId);
      if (!s.username) return;
      const uKey = s.username.toLowerCase();
      if (seenUsernames.has(uKey)) return;
      if (!s.deletedAt) {
        s.deletedAt =
          typeof m.updatedAt === 'string' && isValidIsoTimestamp(m.updatedAt)
            ? m.updatedAt
            : now;
      }
      const deletedMs = Date.parse(s.deletedAt);
      if (Number.isFinite(deletedMs) && deletedMs <= retentionCutoffMs) {
        return;
      }
      seenUsernames.add(uKey);
      const uniqueId = seenModelIds.has(s.id) ? `${s.id}_tr_${idx}` : s.id;
      seenModelIds.add(uniqueId);
      trashedModels.push(uniqueId === s.id ? s : { ...s, id: uniqueId });
    });
  }

  return {
    version:
      typeof raw.version === 'number' && Number.isFinite(raw.version) && raw.version >= 1
        ? raw.version
        : 2,
    inbox,
    tiers,
    models,
    trashedModels,
    settings,
  };
}
