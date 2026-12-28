import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DEFAULT_DVR_SETTINGS,
  DEFAULT_PROXY_MODULE_SETTINGS,
  DEFAULT_SNAPSHOT_SETTINGS,
  DEFAULT_TRAY_SETTINGS,
  createDefaultAppData,
  desktopBridge,
} from '../services/bridge';
import {
  ActiveExternalVodDownload,
  ActiveRecordingStatus,
  AppData,
  AppInfo,
  AppSettings,
  DvrStatusSnapshot,
  GitHubUpdateCheckResult,
  HygieneSweepResult,
  ImportCandidate,
  InboxConfig,
  LiveRoomInfo,
  ModelRecord,
  MultiSourceModelTelemetry,
  ProxyModuleStatusSnapshot,
  ReviewVerdictAction,
  SnapshotCapturedEvent,
  StrikeSource,
  ThemeMode,
  ThemePalette,
  TierDefinition,
  ToastNotice,
  UndoEntry,
} from '../types/models';
import {
  buildPresenceHoursFromMultiSource,
  computeActivitySummary,
  recordPresenceTick,
} from '../utils/activityStats';
import {
  applyDvrSessionTelemetryToModel,
  applyLiveViewerSampleToModel,
} from '../utils/viewerTelemetry';
import {
  applyModelStrike,
  clampStrikeScore,
  isTopPlaylistTier,
  rebalanceModelsForStrikeThresholds,
  removeModelStrikeEntry,
  resolveModelTierReview,
  resolveTierStrikeThresholds,
} from '../utils/strikes';
import {
  sanitizeClientAppData,
  sanitizeClientSettings,
} from '../utils/appDataSanitizer';
import { autoDemoteStaleOfflineModels } from '../utils/review';
import {
  areTagListsEqual,
  buildFeedPageUrl,
  extractLiveRoomTags,
  extractRoomsFromPayload,
} from '../utils/liveFeed';
import {
  VaultStorageHealth,
  evaluateVaultStorageHealth,
} from '../utils/vaultStorageHealth';
import { buildOriginalProfileUrl, isLikelyUrl, normalizeExternalUrl, sanitizeUsername } from '../utils/sanitizer';
import { ThemeRevealOrigin, runThemeCircularReveal } from '../utils/viewTransition';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

interface AddSingleModelInput {
  rawUsernameOrUrl: string;
  displayName?: string;
  originalLink?: string;
  tierId?: string;
  cbexplorerAdded?: boolean;
  thumbnail?: string;
  notes?: string;
  tags?: string[];
}

export type DuplicatePolicy = 'skip' | 'update';

export interface LivePollingState {
  loading: boolean;
  lastPolledAt: string | null;
  error: string | null;
  totalMatched: number;
  totalFeedRooms: number;
  lastStatus?: number;
}

export interface BatchActivitySyncState {
  running: boolean;
  completed: number;
  total: number;
  updatedCount: number;
}

function applyMultiSourceTelemetryToModel(
  model: ModelRecord,
  telemetry: MultiSourceModelTelemetry,
  nowDate: Date,
  nowIso: string
): {
  model: ModelRecord;
  streamsCount: number;
  tracked30dHours: number;
  verifiedSourcesCount: number;
  summary: string;
} {
  const merged = buildPresenceHoursFromMultiSource(
    telemetry,
    model.presenceHours,
    nowDate
  );
  const existingLiveMs = model.lastSeenLiveAt
    ? Date.parse(model.lastSeenLiveAt)
    : 0;
  const fetchedLiveMs = merged.latestActivityAt
    ? Date.parse(merged.latestActivityAt)
    : 0;
  const nextLastSeenLiveAt =
    Number.isFinite(fetchedLiveMs) &&
    fetchedLiveMs > (Number.isFinite(existingLiveMs) ? existingLiveMs : 0)
      ? merged.latestActivityAt
      : model.lastSeenLiveAt;

  const updatedModel: ModelRecord = {
    ...model,
    presenceHours: merged.presenceHours,
    activitySyncedAt: nowIso,
    lastSeenLiveAt: nextLastSeenLiveAt,
    ...(merged.verifiedSources.length > 0
      ? {
          activityVerifiedSources: merged.verifiedSources,
          activitySyncSummary: merged.summary,
        }
      : model.activityVerifiedSources
        ? {}
        : { activitySyncSummary: merged.summary }),
  };

  return {
    model: updatedModel,
    streamsCount: merged.streamsCount,
    tracked30dHours: computeActivitySummary(updatedModel, nowDate).tracked30DayHours,
    verifiedSourcesCount: merged.verifiedSources.length,
    summary: merged.summary,
  };
}

interface AppContextValue {
  data: AppData;
  isLoaded: boolean;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  appInfo: AppInfo | null;
  toasts: ToastNotice[];
  canUndo: boolean;
  lastUndoLabel: string | null;
  allKnownTags: string[];
  liveRoomsByUsername: Record<string, LiveRoomInfo>;
  livePollingState: LivePollingState;
  batchActivitySyncState: BatchActivitySyncState;
  refreshLiveFeed: (manual?: boolean) => Promise<void>;
  applyDetectedLiveRooms: (rooms: LiveRoomInfo[], replaceExisting?: boolean) => void;
  toggleManualLiveStatus: (username: string) => void;
  clearLiveCache: () => void;
  syncModelActivity: (
    modelId: string,
    options?: { force?: boolean; silent?: boolean }
  ) => Promise<{ ok: boolean; streamsCount: number; error?: string }>;
  syncStaleModelsActivity: (modelIds?: string[]) => Promise<void>;
  cancelBatchActivitySync: () => void;
  markModelReviewed: (id: string, recordUndo?: boolean) => void;
  resanitizeAllUsernames: () => number;
  resetReviewTimestamps: () => void;
  notify: (
    message: string,
    tone?: ToastNotice['tone'],
    undoAction?: () => void
  ) => void;
  dismissToast: (id: string) => void;
  undoLast: () => void;
  addModelsFromImport: (
    candidates: ImportCandidate[],
    targetTierId: string,
    duplicatePolicy: DuplicatePolicy
  ) => { added: number; updated: number; skipped: number };
  addSingleModel: (input: AddSingleModelInput) => {
    ok: boolean;
    error?: string;
    trashedModelId?: string;
    model?: ModelRecord;
  };
  updateModel: (
    id: string,
    patch: Partial<Omit<ModelRecord, 'id' | 'createdAt'>>,
    recordUndo?: boolean
  ) => { ok: boolean; error?: string };
  moveModelToTier: (
    id: string,
    targetTierId: string,
    targetIndex?: number,
    recordUndo?: boolean
  ) => void;
  reorderModelsInTier: (tierId: string, orderedIds: string[]) => void;
  toggleCbexplorer: (id: string) => void;
  deleteModels: (ids: string[]) => void;
  restoreFromTrash: (ids: string[]) => void;
  permanentlyDeleteTrashed: (ids: string[]) => void;
  emptyTrash: () => void;
  bulkUpdateModels: (
    ids: string[],
    options: {
      tierId?: string;
      cbexplorerAdded?: boolean;
      addTag?: string;
    }
  ) => void;
  updateInbox: (patch: Partial<Omit<InboxConfig, 'id'>>) => void;
  addTier: (tier: Omit<TierDefinition, 'id' | 'order'>) => TierDefinition;
  updateTier: (id: string, patch: Partial<Omit<TierDefinition, 'id'>>) => void;
  reorderTiers: (orderedIds: string[]) => void;
  deleteTier: (id: string, reassignToTierId: string) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setThemeMode: (mode: ThemeMode, origin?: ThemeRevealOrigin) => void;
  setThemePalette: (palette: ThemePalette, origin?: ThemeRevealOrigin) => void;
  restoreBackupData: (rawData: AppData) => void;
  loadDemoModels: () => number;

  // v4.0 DVR, Vault & Smart Snapshot controls
  dvrStatus: DvrStatusSnapshot | null;
  proxyStatus: ProxyModuleStatusSnapshot | null;
  activeRecordingsByUsername: Record<string, ActiveRecordingStatus>;
  activeVodDownloads: ActiveExternalVodDownload[];
  toggleModelAutoDvr: (modelId: string) => void;
  pauseModelAutoDvr: (modelId: string, durationMs: number | null) => void;
  toggleModelGeoProxy: (modelId: string) => void;
  setModelProxyRoute: (modelId: string, preferredProxyRegion?: string) => void;
  toggleTierAutoDvr: (tierId: string) => void;
  setModelPrimaryThumbnail: (modelId: string, mediaUrl: string, pin?: boolean) => void;
  unpinModelPrimaryThumbnail: (modelId: string) => void;
  startManualRecording: (username: string) => Promise<void>;
  stopRecording: (username: string) => Promise<void>;
  toggleDvrPaused: () => Promise<void>;
  addLiveBookmark: (username: string, label?: string) => Promise<void>;
  captureStreamSnapshot: (
    username: string,
    dataUrl?: string
  ) => Promise<SnapshotCapturedEvent | null>;
  startBackgroundVodDownload: (params: {
    username: string;
    entryId: string;
    urlOrPath: string;
    title?: string;
    rawStreamUrl?: string;
    headers?: Record<string, string>;
  }) => Promise<boolean>;
  cancelBackgroundVodDownload: (idOrEntryId: string) => Promise<void>;
  vaultStorageHealth: VaultStorageHealth;
  backupSnoozedUntilMs: number;
  snoozeBackupReminder: (hoursOverride?: number) => void;

  // v4.0.8 Case File Strike System & Promotion/Demotion Review
  recordModelStrike: (
    modelId: string,
    params: {
      delta: 1 | -1;
      reason?: string;
      note?: string;
      source?: StrikeSource;
    }
  ) => void;
  removeModelStrike: (modelId: string, entryId: string) => void;
  resolveTierReview: (
    modelId: string,
    verdict: {
      action: ReviewVerdictAction;
      targetTierId?: string;
      note?: string;
    }
  ) => void;
  updateInfo: GitHubUpdateCheckResult | null;
  isCheckingUpdates: boolean;
  checkForUpdates: (manual?: boolean) => Promise<GitHubUpdateCheckResult | null>;
  runVaultHygieneSweep: () => Promise<HygieneSweepResult | null>;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEMO_SEEDS: Array<{
  username: string;
  displayName: string;
  originalLink: string;
  tags: string[];
  notes: string;
  cbexplorerAdded: boolean;
}> = [
  {
    username: 'seduza_hyun',
    displayName: 'Seduza Hyun',
    originalLink: 'https://chaturbate.com/seduza_hyun/',
    tags: ['Late Night', '1080p', 'Interactive'],
    notes: 'Usually online 23:00–02:30 UTC. Crisp mic & lighting.',
    cbexplorerAdded: true,
  },
  {
    username: 'luna_vibe',
    displayName: 'Luna Vibe',
    originalLink: 'https://chaturbate.com/luna_vibe/',
    tags: ['Acoustic', 'Chill', 'Weekends'],
    notes: 'Acoustic guitar sets and relaxed Q&A streams.',
    cbexplorerAdded: false,
  },
  {
    username: 'neon_kairo',
    displayName: 'Neon Kairo',
    originalLink: 'https://chaturbate.com/neon_kairo/',
    tags: ['RGB Setup', 'Gaming', '4K'],
    notes: 'High-bitrate RGB studio, streams Fri–Sun.',
    cbexplorerAdded: true,
  },
  {
    username: 'aria_solstice',
    displayName: 'Aria Solstice',
    originalLink: 'https://chaturbate.com/aria_solstice/',
    tags: ['Morning', 'Dance'],
    notes: 'Early morning coffee + dance streams.',
    cbexplorerAdded: false,
  },
  {
    username: 'velvet_echo',
    displayName: 'Velvet Echo',
    originalLink: 'https://chaturbate.com/velvet_echo/',
    tags: ['ASMR', 'Binaural'],
    notes: 'Binaural mic setup, low-light aesthetic.',
    cbexplorerAdded: false,
  },
];

export function resequenceTierOrders(models: ModelRecord[], tierId: string): ModelRecord[] {
  let seq = 0;
  return models.map((m) => {
    if (m.tierId !== tierId) return m;
    const next = { ...m, order: seq };
    seq += 1;
    return next;
  });
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [data, setData] = useState<AppData>(() => createDefaultAppData());
  const [isLoaded, setIsLoaded] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [liveRoomsByUsername, setLiveRoomsByUsername] = useState<
    Record<string, LiveRoomInfo>
  >({});
  const [livePollingState, setLivePollingState] = useState<LivePollingState>({
    loading: false,
    lastPolledAt: null,
    error: null,
    totalMatched: 0,
    totalFeedRooms: 0,
  });
  const [dvrStatus, setDvrStatus] = useState<DvrStatusSnapshot | null>(null);
  const [proxyStatus, setProxyStatus] = useState<ProxyModuleStatusSnapshot | null>(null);
  const [activeVodDownloads, setActiveVodDownloads] = useState<
    ActiveExternalVodDownload[]
  >([]);
  const [backupSnoozedUntilMs, setBackupSnoozedUntilMs] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('watchpulse_backup_alert_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { snoozedUntilMs?: number };
        if (typeof parsed.snoozedUntilMs === 'number') return parsed.snoozedUntilMs;
      }
    } catch {
      // ignore
    }
    return 0;
  });
  const backupAlertLevelRef = useRef<'none' | 'warning' | 'critical'>((() => {
    try {
      const raw = localStorage.getItem('watchpulse_backup_alert_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as { lastAlertLevel?: string };
        if (parsed.lastAlertLevel === 'warning' || parsed.lastAlertLevel === 'critical') {
          return parsed.lastAlertLevel;
        }
      }
    } catch {
      // ignore
    }
    return 'none';
  })());

  const [backupSnoozeTick, setBackupSnoozeTick] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<GitHubUpdateCheckResult | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const saveTimerRef = useRef<number | null>(null);
  const savedBadgeTimerRef = useRef<number | null>(null);
  const lazyFlushTimerRef = useRef<number | null>(null);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const hasPendingSaveRef = useRef(false);
  const mutationSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const dvrSyncSeqRef = useRef(0);
  const pollSeqRef = useRef(0);
  const initialPollDoneRef = useRef(false);
  const liveRoomsRef = useRef<Record<string, LiveRoomInfo>>({});
  const liveMissStreakRef = useRef<Map<string, number>>(new Map());
  const liveViewerSpikesRef = useRef<
    Map<string, { baseline: number; lastSpikeMs: number }>
  >(new Map());
  liveRoomsRef.current = liveRoomsByUsername;
  const lastPresenceFlushRef = useRef(0);
  const latestDataRef = useRef<AppData>(data);
  latestDataRef.current = data;
  const undoStackRef = useRef<UndoEntry[]>(undoStack);
  undoStackRef.current = undoStack;

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (
      message: string,
      tone: ToastNotice['tone'] = 'info',
      undoAction?: () => void
    ) => {
      const id = makeId('toast');
      setToasts((prev) => [...prev.slice(-3), { id, message, tone, undoAction }]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
      toastTimersRef.current.set(id, timer);
      if ((tone === 'error' || tone === 'warning') && desktopBridge.isElectron()) {
        desktopBridge.writeDiagnosticLog({
          level: tone === 'error' ? 'ERROR' : 'WARN',
          source: 'toast',
          event: message,
        });
      }
    },
    []
  );

  // Unmount cleanup for all store-level timers
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (savedBadgeTimerRef.current) {
        window.clearTimeout(savedBadgeTimerRef.current);
        savedBadgeTimerRef.current = null;
      }
      if (lazyFlushTimerRef.current) {
        window.clearTimeout(lazyFlushTimerRef.current);
        lazyFlushTimerRef.current = null;
      }
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([desktopBridge.loadData(), desktopBridge.getAppInfo()])
      .then(([loadedData, info]) => {
        if (!active) return;

        let hydrated = sanitizeClientAppData(loadedData);
        if ((loadedData.version ?? 1) < 2) {
          let changed = false;
          const migratedModels = hydrated.models.map((m) => {
            const fromLink = m.originalLink ? sanitizeUsername(m.originalLink) : '';
            const fromDisplay =
              m.displayName && !/\s/.test(m.displayName.trim())
                ? sanitizeUsername(m.displayName)
                : '';
            const candidate = fromLink || fromDisplay;
            if (
              candidate &&
              candidate !== m.username &&
              candidate.replace(/^[_.-]+|[_.-]+$/g, '') === m.username
            ) {
              changed = true;
              return { ...m, username: candidate };
            }
            return m;
          });
          hydrated = sanitizeClientAppData({
            ...hydrated,
            version: 2,
            models: migratedModels,
          });
          if (changed || hydrated.models.length > 0) {
            void desktopBridge.saveData(hydrated);
          }
        }

        // Auto-demote offline models on startup only when live polling is disabled
        // (when polling is enabled, the initial demotion runs after the first live poll resolves so currently-live models aren't demoted)
        if (!hydrated.settings.liveFeed.enabled && (hydrated.settings.staleOfflineDays ?? 30) > 0) {
          const initialDemotion = autoDemoteStaleOfflineModels(
            hydrated.models,
            hydrated.settings.staleOfflineDays ?? 30,
            Date.now(),
            undefined,
            hydrated.tiers
          );
          if (initialDemotion.demotedCount > 0) {
            hydrated = {
              ...hydrated,
              models: initialDemotion.models,
            };
            void desktopBridge.saveData(hydrated);
            desktopBridge.writeDiagnosticLog({
              level: 'INFO',
              source: 'review',
              event: 'Startup auto-demoted stale offline models to Unsorted',
              details: { demotedCount: initialDemotion.demotedCount },
            });
          }
        }

        latestDataRef.current = hydrated;
        setData(hydrated);
        setAppInfo(info);
        setIsLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setIsLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

  const persistData = useCallback((_ignoredNextData?: AppData) => {
    if (lazyFlushTimerRef.current) {
      window.clearTimeout(lazyFlushTimerRef.current);
      lazyFlushTimerRef.current = null;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    if (savedBadgeTimerRef.current) {
      window.clearTimeout(savedBadgeTimerRef.current);
    }
    hasPendingSaveRef.current = true;
    setSaveState('saving');
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const mutSeqAtSend = mutationSeqRef.current;
      const mySaveSeq = ++saveSeqRef.current;
      desktopBridge
        .saveData(latestDataRef.current)
        .then(() => {
          if (saveTimerRef.current === null && mutSeqAtSend === mutationSeqRef.current) {
            hasPendingSaveRef.current = false;
          }
          if (
            mySaveSeq === saveSeqRef.current &&
            mutSeqAtSend === mutationSeqRef.current
          ) {
            setSaveState('saved');
            savedBadgeTimerRef.current = window.setTimeout(() => {
              setSaveState('idle');
            }, 1600);
          }
        })
        .catch(() => {
          if (
            mySaveSeq === saveSeqRef.current &&
            mutSeqAtSend === mutationSeqRef.current
          ) {
            setSaveState('error');
          }
        });
    }, 180);
  }, []);

  // Flush any debounced/unpersisted edits synchronously right before window unloads
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (!hasPendingSaveRef.current) return;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (lazyFlushTimerRef.current) {
        window.clearTimeout(lazyFlushTimerRef.current);
        lazyFlushTimerRef.current = null;
      }
      desktopBridge.saveDataSync(latestDataRef.current);
      hasPendingSaveRef.current = false;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const commitData = useCallback(
    (
      updater: (prev: AppData) => AppData,
      undoLabel?: string,
      options?: { suppressPersist?: boolean }
    ): UndoEntry | undefined => {
      const prev = latestDataRef.current;
      let createdEntry: UndoEntry | undefined;
      if (undoLabel) {
        const entry: UndoEntry = {
          id: makeId('undo'),
          label: undoLabel,
          previousModels: prev.models,
          previousTrashedModels: prev.trashedModels ?? [],
          previousTiers: prev.tiers,
          previousDeckSourceFilter: prev.settings.deckSourceFilter,
        };
        createdEntry = entry;
        const nextStack = [...undoStackRef.current.slice(-29), entry];
        undoStackRef.current = nextStack;
        setUndoStack(nextStack);
      }

      mutationSeqRef.current += 1;
      const next = updater(prev);
      latestDataRef.current = next;
      setData(next);
      if (options?.suppressPersist) {
        hasPendingSaveRef.current = true;
        if (!lazyFlushTimerRef.current && !saveTimerRef.current) {
          lazyFlushTimerRef.current = window.setTimeout(() => {
            lazyFlushTimerRef.current = null;
            if (hasPendingSaveRef.current) {
              persistData(latestDataRef.current);
            }
          }, 180_000);
        }
      } else {
        if (lazyFlushTimerRef.current) {
          window.clearTimeout(lazyFlushTimerRef.current);
          lazyFlushTimerRef.current = null;
        }
        persistData(next);
      }
      return createdEntry;
    },
    [persistData]
  );

  const undoLast = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0) return;
    const last = stack[stack.length - 1];
    const nextStack = stack.slice(0, -1);
    undoStackRef.current = nextStack;
    setUndoStack(nextStack);

    const prev = latestDataRef.current;
    const restoredTiers = last.previousTiers ?? prev.tiers;
    const validTierIds = new Set(restoredTiers.map((t) => t.id));
    validTierIds.add('inbox');
    // Preserve background presence/activity telemetry updated asynchronously after the undone snapshot
    const liveById = new Map(prev.models.map((m) => [m.id, m]));
    const restoredModels = last.previousModels.map((m) => {
      const liveM = liveById.get(m.id);
      const safeTier = validTierIds.has(m.tierId) ? m.tierId : 'inbox';
      if (!liveM) {
        return { ...m, tierId: safeTier };
      }
      const nextPresence =
        liveM.presenceHours && Object.keys(liveM.presenceHours).length > 0
          ? { ...(m.presenceHours || {}), ...liveM.presenceHours }
          : m.presenceHours;
      return {
        ...m,
        tierId: safeTier,
        presenceHours: nextPresence,
        lastSeenLiveAt: liveM.lastSeenLiveAt || m.lastSeenLiveAt,
        activitySyncedAt: liveM.activitySyncedAt || m.activitySyncedAt,
      };
    });
    const next: AppData = {
      ...prev,
      tiers: restoredTiers,
      models: restoredModels,
      trashedModels:
        last.previousTrashedModels !== undefined
          ? last.previousTrashedModels
          : prev.trashedModels,
      settings:
        last.previousDeckSourceFilter !== undefined
          ? {
              ...prev.settings,
              deckSourceFilter: last.previousDeckSourceFilter,
            }
          : prev.settings,
    };
    mutationSeqRef.current += 1;
    latestDataRef.current = next;
    setData(next);
    persistData(next);
    notify(`Undid: ${last.label}`, 'info');
  }, [notify, persistData]);

  const addModelsFromImport = useCallback(
    (
      candidates: ImportCandidate[],
      targetTierId: string,
      duplicatePolicy: DuplicatePolicy
    ) => {
      let added = 0;
      let updated = 0;
      let skipped = 0;

      commitData((prev) => {
        const now = new Date().toISOString();
        const tierNameMap = new Map<string, string>();
        for (const t of prev.tiers) {
          tierNameMap.set(t.name.trim().toLowerCase(), t.id);
        }
        tierNameMap.set(prev.inbox.name.trim().toLowerCase(), 'inbox');
        tierNameMap.set('inbox', 'inbox');
        tierNameMap.set('unsorted', 'inbox');

        let nextModels = [...prev.models];
        const byUsername = new Map<string, number>();
        nextModels.forEach((m, idx) => {
          byUsername.set(m.username.toLowerCase(), idx);
        });

        const trashedByUsername = new Map<string, ModelRecord>();
        for (const m of prev.trashedModels ?? []) {
          trashedByUsername.set(m.username.toLowerCase(), m);
        }
        const removedFromTrash = new Set<string>();

        let maxOrder = nextModels.reduce((acc, m) => Math.max(acc, m.order), -1);

        for (const cand of candidates) {
          const cleanUsername = sanitizeUsername(cand.username);
          if (!cleanUsername) {
            skipped += 1;
            continue;
          }

          const validImportTiers = new Set(prev.tiers.map((t) => t.id));
          validImportTiers.add('inbox');
          const safeTargetTierId = validImportTiers.has(targetTierId)
            ? targetTierId
            : 'inbox';
          const resolvedTierId =
            cand.tierHint && tierNameMap.has(cand.tierHint.trim().toLowerCase())
              ? (tierNameMap.get(cand.tierHint.trim().toLowerCase()) as string)
              : safeTargetTierId;

          const existingIdx = byUsername.get(cleanUsername);
          if (existingIdx !== undefined) {
            if (duplicatePolicy === 'skip') {
              skipped += 1;
              continue;
            }

            const existing = nextModels[existingIdx];
            const mergedTags = Array.from(
              new Set([...existing.tags, ...cand.tags])
            );
            const hasExplicitTierHint = Boolean(
              cand.tierHint && tierNameMap.has(cand.tierHint.trim().toLowerCase())
            );
            const nextNotes =
              cand.notes && cand.notes.trim()
                ? !existing.notes.trim()
                  ? cand.notes.trim()
                  : existing.notes.includes(cand.notes.trim())
                    ? existing.notes
                    : `${existing.notes}\n${cand.notes.trim()}`
                : existing.notes;
            nextModels[existingIdx] = {
              ...existing,
              displayName: cand.displayName || existing.displayName,
              originalLink: cand.originalLink || existing.originalLink || buildOriginalProfileUrl(cleanUsername),
              tierId: hasExplicitTierHint ? resolvedTierId : existing.tierId,
              notes: nextNotes,
              tags: mergedTags,
              thumbnail: cand.thumbnail || existing.thumbnail,
              cbexplorerAdded: existing.cbexplorerAdded || cand.cbexplorerAdded,
              updatedAt: now,
              lastReviewedAt:
                hasExplicitTierHint && resolvedTierId !== existing.tierId
                  ? now
                  : existing.lastReviewedAt,
            };
            updated += 1;
            continue;
          }

          const trashedExisting = trashedByUsername.get(cleanUsername);
          if (trashedExisting !== undefined) {
            if (duplicatePolicy === 'skip') {
              skipped += 1;
              continue;
            }

            removedFromTrash.add(cleanUsername);
            trashedByUsername.delete(cleanUsername);

            const mergedTags = Array.from(
              new Set([...trashedExisting.tags, ...cand.tags])
            );
            const hasExplicitTierHint = Boolean(
              cand.tierHint && tierNameMap.has(cand.tierHint.trim().toLowerCase())
            );
            const nextNotes =
              cand.notes && cand.notes.trim()
                ? !trashedExisting.notes.trim()
                  ? cand.notes.trim()
                  : trashedExisting.notes.includes(cand.notes.trim())
                    ? trashedExisting.notes
                    : `${trashedExisting.notes}\n${cand.notes.trim()}`
                : trashedExisting.notes;

            const { deletedAt: _d, deletedFromTierId: _dt, ...cleanModel } = trashedExisting;
            maxOrder += 1;
            const assignedTierId = hasExplicitTierHint
              ? resolvedTierId
              : cleanModel.tierId && validImportTiers.has(cleanModel.tierId)
                ? cleanModel.tierId
                : resolvedTierId;
            const restoredRecord: ModelRecord = {
              ...cleanModel,
              displayName: cand.displayName || trashedExisting.displayName,
              originalLink: cand.originalLink || trashedExisting.originalLink || buildOriginalProfileUrl(cleanUsername),
              tierId: assignedTierId,
              order: maxOrder,
              notes: nextNotes,
              tags: mergedTags,
              thumbnail: cand.thumbnail || trashedExisting.thumbnail,
              cbexplorerAdded: trashedExisting.cbexplorerAdded || cand.cbexplorerAdded,
              updatedAt: now,
              lastReviewedAt: assignedTierId !== 'inbox' ? (trashedExisting.lastReviewedAt || now) : undefined,
            };

            byUsername.set(cleanUsername, nextModels.length);
            nextModels.push(restoredRecord);
            updated += 1;
            continue;
          }

          maxOrder += 1;
          const record: ModelRecord = {
            id: makeId('mdl'),
            username: cleanUsername,
            displayName: cand.displayName,
            originalLink: cand.originalLink || buildOriginalProfileUrl(cleanUsername),
            tierId: resolvedTierId,
            order: maxOrder,
            cbexplorerAdded: cand.cbexplorerAdded,
            thumbnail: cand.thumbnail ?? '',
            notes: cand.notes ?? '',
            tags: cand.tags,
            customLinks: [],
            createdAt: now,
            updatedAt: now,
            lastReviewedAt: resolvedTierId !== 'inbox' ? now : undefined,
          };

          byUsername.set(cleanUsername, nextModels.length);
          nextModels.push(record);
          added += 1;
        }

        const nextTrashedModels = (prev.trashedModels ?? []).filter(
          (m) => !removedFromTrash.has(m.username.toLowerCase())
        );

        return { ...prev, models: nextModels, trashedModels: nextTrashedModels };
      }, `Import models`);

      return { added, updated, skipped };
    },
    [commitData]
  );

  const addSingleModel = useCallback(
    (input: AddSingleModelInput) => {
      const cleanUsername = sanitizeUsername(input.rawUsernameOrUrl);
      if (!cleanUsername) {
        return { ok: false, error: 'Please enter a valid username or profile URL.' };
      }

      const duplicate = latestDataRef.current.models.find(
        (m) => m.username.toLowerCase() === cleanUsername
      );
      if (duplicate) {
        return {
          ok: false,
          error: `Model "${cleanUsername}" already exists in your workspace.`,
        };
      }

      const trashedMatch = (latestDataRef.current.trashedModels ?? []).find(
        (m) => m.username.toLowerCase() === cleanUsername
      );
      if (trashedMatch) {
        return {
          ok: false,
          trashedModelId: trashedMatch.id,
          error: `Model "${cleanUsername}" is currently in the Recycling Bin.`,
        };
      }

      const now = new Date().toISOString();
      const maxOrder = latestDataRef.current.models.reduce(
        (acc, m) => Math.max(acc, m.order),
        -1
      );
      const validSingleTierIds = new Set(latestDataRef.current.tiers.map((t) => t.id));
      validSingleTierIds.add('inbox');
      const safeSingleTierId =
        input.tierId && validSingleTierIds.has(input.tierId) ? input.tierId : 'inbox';

      const created: ModelRecord = {
        id: makeId('mdl'),
        username: cleanUsername,
        displayName: input.displayName?.trim() ?? '',
        originalLink:
          input.originalLink?.trim() ||
          (isLikelyUrl(input.rawUsernameOrUrl.trim())
            ? normalizeExternalUrl(input.rawUsernameOrUrl.trim())
            : buildOriginalProfileUrl(cleanUsername)),
        tierId: safeSingleTierId,
        order: maxOrder + 1,
        cbexplorerAdded: Boolean(input.cbexplorerAdded),
        thumbnail: input.thumbnail?.trim() ?? '',
        notes: input.notes?.trim() ?? '',
        tags: input.tags ?? [],
        customLinks: [],
        createdAt: now,
        updatedAt: now,
        lastReviewedAt: safeSingleTierId !== 'inbox' ? now : undefined,
      };

      commitData(
        (prev) => ({ ...prev, models: [...prev.models, created] }),
        `Add ${cleanUsername}`
      );
      return { ok: true, model: created };
    },
    [commitData]
  );

  const updateModel = useCallback(
    (
      id: string,
      patch: Partial<Omit<ModelRecord, 'id' | 'createdAt'>>,
      recordUndo = false
    ): { ok: boolean; error?: string } => {
      const current = latestDataRef.current;
      const target = current.models.find((m) => m.id === id);
      if (!target) {
        return { ok: false, error: 'Model not found.' };
      }

      let nextUsername = target.username;
      if (patch.username !== undefined) {
        const sanitized = sanitizeUsername(patch.username);
        if (sanitized) {
          const conflict = current.models.find(
            (m) => m.id !== id && m.username.toLowerCase() === sanitized
          );
          if (conflict) {
            return {
              ok: false,
              error: `Another model already uses "@${sanitized}".`,
            };
          }
          nextUsername = sanitized;
        }
      }

      const oldThumb = target.thumbnail;
      const nextThumb =
        patch.thumbnail !== undefined ? patch.thumbnail : oldThumb;

      commitData((prev) => {
        const now = new Date().toISOString();
        const models = prev.models.map((m) => {
          if (m.id !== id) return m;
          const movingOutOfInbox =
            patch.tierId !== undefined && patch.tierId !== 'inbox';
          return {
            ...m,
            ...patch,
            ...(movingOutOfInbox
              ? {
                  autoDemotedFromTierId: undefined,
                  autoDemotedFromTierName: undefined,
                  autoDemotedAt: undefined,
                }
              : {}),
            username: nextUsername,
            updatedAt: now,
          };
        });
        return { ...prev, models };
      }, recordUndo ? 'Edit model' : undefined);

      if (
        patch.thumbnail !== undefined &&
        oldThumb !== nextThumb &&
        oldThumb.startsWith('local-media://thumb/')
      ) {
        const after = latestDataRef.current;
        const stillReferenced =
          after.models.some((m) => m.thumbnail === oldThumb) ||
          (after.trashedModels ?? []).some((m) => m.thumbnail === oldThumb) ||
          undoStackRef.current.some((u) =>
            u.previousModels.some((m) => m.thumbnail === oldThumb)
          );
        if (!stillReferenced) {
          void desktopBridge.deleteThumbnail(oldThumb);
        }
      }

      return { ok: true };
    },
    [commitData]
  );

  const moveModelToTier = useCallback(
    (
      id: string,
      targetTierId: string,
      targetIndex?: number,
      recordUndo = true
    ) => {
      const targetName =
        targetTierId === 'inbox'
          ? latestDataRef.current.inbox.name
          : latestDataRef.current.tiers.find((t) => t.id === targetTierId)?.name ??
            'tier';

      commitData(
        (prev) => {
          const moving = prev.models.find((m) => m.id === id);
          if (!moving) return prev;

          const now = new Date().toISOString();
          const newThresholds = resolveTierStrikeThresholds(
            targetTierId,
            prev.tiers,
            prev.inbox,
            prev.settings
          );
          const updatedModel: ModelRecord = {
            ...moving,
            tierId: targetTierId,
            ...(targetTierId !== 'inbox'
              ? {
                  autoDemotedFromTierId: undefined,
                  autoDemotedFromTierName: undefined,
                  autoDemotedAt: undefined,
                }
              : {}),
            ...(moving.tierId !== targetTierId
              ? {
                  pendingTierReview: undefined,
                  strikeScore: clampStrikeScore(
                    moving.strikeScore ?? 0,
                    newThresholds,
                    isTopPlaylistTier(targetTierId, prev.tiers)
                  ),
                }
              : {}),
            updatedAt: now,
            lastReviewedAt: now,
          };

          const withoutMoving = prev.models.filter((m) => m.id !== id);
          const targetColumn = withoutMoving
            .filter((m) => m.tierId === targetTierId)
            .sort((a, b) => a.order - b.order);

          const insertAt =
            targetIndex !== undefined
              ? Math.max(0, Math.min(targetIndex, targetColumn.length))
              : targetColumn.length;

          targetColumn.splice(insertAt, 0, updatedModel);
          const reorderedTarget = targetColumn.map((m, idx) => ({
            ...m,
            order: idx,
          }));

          const others = withoutMoving.filter((m) => m.tierId !== targetTierId);
          const merged = resequenceTierOrders(
            [...others, ...reorderedTarget],
            moving.tierId
          );

          return { ...prev, models: merged };
        },
        recordUndo ? `Move to ${targetName}` : undefined
      );
    },
    [commitData]
  );

  const reorderModelsInTier = useCallback(
    (tierId: string, orderedIds: string[]) => {
      commitData((prev) => {
        const rank = new Map<string, number>();
        orderedIds.forEach((id, idx) => rank.set(id, idx));
        const now = new Date().toISOString();

        const models = prev.models.map((m) => {
          if (m.tierId !== tierId) return m;
          const nextOrder = rank.get(m.id);
          if (nextOrder === undefined) return m;
          return { ...m, order: nextOrder, updatedAt: now };
        });
        return { ...prev, models };
      }, 'Reorder column');
    },
    [commitData]
  );

  const toggleCbexplorer = useCallback(
    (id: string) => {
      commitData((prev) => {
        const now = new Date().toISOString();
        const models = prev.models.map((m) =>
          m.id === id
            ? { ...m, cbexplorerAdded: !m.cbexplorerAdded, updatedAt: now }
            : m
        );
        return { ...prev, models };
      });
    },
    [commitData]
  );

  const deleteModels = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const retentionDays = latestDataRef.current.settings.trashRetentionDays || 45;
      const createdUndo = commitData((prev) => {
        const now = new Date().toISOString();
        const remaining: ModelRecord[] = [];
        const newlyTrashed: ModelRecord[] = [];

        for (const m of prev.models) {
          if (idSet.has(m.id)) {
            newlyTrashed.push({
              ...m,
              deletedAt: now,
              deletedFromTierId: m.tierId,
            });
          } else {
            remaining.push(m);
          }
        }

        return {
          ...prev,
          models: remaining,
          trashedModels: [...(prev.trashedModels ?? []), ...newlyTrashed],
        };
      }, ids.length === 1 ? 'Move to Recycling Bin' : `Move ${ids.length} models to Recycling Bin`);

      const targetUndoId = createdUndo?.id;
      notify(
        ids.length === 1
          ? `Moved 1 model to Recycling Bin (${retentionDays}d retention)`
          : `Moved ${ids.length} models to Recycling Bin (${retentionDays}d retention)`,
        'warning',
        () => {
          const top = undoStackRef.current[undoStackRef.current.length - 1];
          if (targetUndoId && top?.id === targetUndoId) {
            undoLast();
          } else {
            notify('Undo toast expired because newer edits were made.', 'info');
          }
        }
      );
    },
    [commitData, notify, undoLast]
  );

  const restoreFromTrash = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const snapshot = latestDataRef.current;
      const snapshotUsers = new Set(snapshot.models.map((m) => m.username.toLowerCase()));
      const matchingTrashed = (snapshot.trashedModels ?? []).filter((m) => idSet.has(m.id));
      const anyRestorable = matchingTrashed.some(
        (m) => !snapshotUsers.has(m.username.toLowerCase())
      );
      if (!anyRestorable) {
        if (matchingTrashed.length > 0) {
          notify('Cannot restore: model with same username already exists in workspace.', 'warning');
        }
        return;
      }

      let restoredCount = 0;
      let duplicateCount = 0;

      commitData((prev) => {
        const validTierIds = new Set(prev.tiers.map((t) => t.id));
        validTierIds.add('inbox');
        const now = new Date().toISOString();
        let nextOrder = prev.models.reduce((acc, m) => Math.max(acc, m.order), -1);

        const existingUsernames = new Set(
          prev.models.map((m) => m.username.toLowerCase())
        );
        const stillTrashed: ModelRecord[] = [];
        const restored: ModelRecord[] = [];

        for (const m of prev.trashedModels ?? []) {
          if (idSet.has(m.id)) {
            const uname = m.username.toLowerCase();
            if (existingUsernames.has(uname)) {
              stillTrashed.push(m);
              duplicateCount += 1;
              continue;
            }
            existingUsernames.add(uname);
            restoredCount += 1;
            nextOrder += 1;
            const originTier =
              m.deletedFromTierId && validTierIds.has(m.deletedFromTierId)
                ? m.deletedFromTierId
                : 'inbox';
            const { deletedAt: _d, deletedFromTierId: _dt, ...clean } = m;
            restored.push({
              ...clean,
              tierId: originTier,
              order: nextOrder,
              updatedAt: now,
            });
          } else {
            stillTrashed.push(m);
          }
        }

        return {
          ...prev,
          models: [...prev.models, ...restored],
          trashedModels: stillTrashed,
        };
      }, `Restore ${ids.length} model(s)`);

      if (duplicateCount > 0 && restoredCount === 0) {
        notify('Cannot restore: model with same username already exists in workspace.', 'warning');
      } else if (duplicateCount > 0) {
        notify(
          `Restored ${restoredCount} model(s) from Recycling Bin (${duplicateCount} duplicate(s) skipped).`,
          'info'
        );
      } else {
        notify(
          ids.length === 1
            ? 'Restored 1 model from Recycling Bin.'
            : `Restored ${ids.length} models from Recycling Bin.`,
          'success'
        );
      }
    },
    [commitData, notify]
  );

  const purgeUnreferencedVaultFolders = useCallback(
    (removed: ModelRecord[], surviving: ModelRecord[]) => {
      const normalizeSegment = (u: string) =>
        String(u || '')
          .trim()
          .toLowerCase()
          .replace(/^@+/, '')
          .replace(/[^a-z0-9._-]/g, '_');
      const survivingSegments = new Set(surviving.map((m) => normalizeSegment(m.username)));
      const deletedFolders = new Set<string>();
      for (const m of removed) {
        const seg = normalizeSegment(m.username);
        if (seg && !survivingSegments.has(seg) && !deletedFolders.has(seg)) {
          deletedFolders.add(seg);
          void desktopBridge.deleteModelVaultFolder(m.username);
        }
      }
    },
    []
  );

  const permanentlyDeleteTrashed = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const current = latestDataRef.current;
      const targets = (current.trashedModels ?? []).filter((m) =>
        idSet.has(m.id)
      );
      const remainingTrash = (current.trashedModels ?? []).filter((m) =>
        !idSet.has(m.id)
      );

      const checkedThumbs = new Set<string>();
      for (const m of targets) {
        const thumb = m.thumbnail;
        if (
          thumb &&
          thumb.startsWith('local-media://thumb/') &&
          !checkedThumbs.has(thumb)
        ) {
          checkedThumbs.add(thumb);
          const stillReferencedByActive = current.models.some(
            (active) => active.thumbnail === thumb
          );
          const stillReferencedByRemainingTrash = remainingTrash.some(
            (other) => other.thumbnail === thumb
          );
          if (!stillReferencedByActive && !stillReferencedByRemainingTrash) {
            void desktopBridge.deleteThumbnail(thumb);
          }
        }
      }

      purgeUnreferencedVaultFolders(targets, [...current.models, ...remainingTrash]);
      // Scrub permanently deleted IDs from undo history so Ctrl+Z never resurrects purged models
      const purgedUndoStack = undoStackRef.current.map((entry) => ({
        ...entry,
        previousModels: entry.previousModels.filter((m) => !idSet.has(m.id)),
        previousTrashedModels: (entry.previousTrashedModels ?? []).filter(
          (m) => !idSet.has(m.id)
        ),
      }));
      undoStackRef.current = purgedUndoStack;
      setUndoStack(purgedUndoStack);
      commitData((prev) => ({
        ...prev,
        trashedModels: (prev.trashedModels ?? []).filter((m) => !idSet.has(m.id)),
      }));
      notify(
        ids.length === 1
          ? 'Permanently deleted 1 model.'
          : `Permanently deleted ${ids.length} models.`,
        'info'
      );
    },
    [commitData, notify, purgeUnreferencedVaultFolders]
  );

  const emptyTrash = useCallback(() => {
    const current = latestDataRef.current;
    const allTrashed = current.trashedModels ?? [];
    const checkedThumbs = new Set<string>();
    for (const m of allTrashed) {
      const thumb = m.thumbnail;
      if (
        thumb &&
        thumb.startsWith('local-media://thumb/') &&
        !checkedThumbs.has(thumb)
      ) {
        checkedThumbs.add(thumb);
        const stillReferencedByActive = current.models.some(
          (active) => active.thumbnail === thumb
        );
        if (!stillReferencedByActive) {
          void desktopBridge.deleteThumbnail(thumb);
        }
      }
    }
    const purgedIds = new Set(allTrashed.map((m) => m.id));
    if (purgedIds.size > 0) {
      purgeUnreferencedVaultFolders(allTrashed, current.models);
      const purgedUndoStack = undoStackRef.current.map((entry) => ({
        ...entry,
        previousModels: entry.previousModels.filter((m) => !purgedIds.has(m.id)),
        previousTrashedModels: (entry.previousTrashedModels ?? []).filter(
          (m) => !purgedIds.has(m.id)
        ),
      }));
      undoStackRef.current = purgedUndoStack;
      setUndoStack(purgedUndoStack);
    }
    commitData((prev) => ({
      ...prev,
      trashedModels: [],
    }));
    notify('Recycling Bin emptied permanently.', 'info');
  }, [commitData, notify]);

  const bulkUpdateModels = useCallback(
    (
      ids: string[],
      options: {
        tierId?: string;
        cbexplorerAdded?: boolean;
        addTag?: string;
      }
    ) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const cleanTag = options.addTag?.trim();

      commitData((prev) => {
        const isTierValid =
          options.tierId !== undefined &&
          (options.tierId === 'inbox' || prev.tiers.some((t) => t.id === options.tierId));

        const now = new Date().toISOString();
        let nextOrder = isTierValid
          ? prev.models
              .filter((m) => m.tierId === options.tierId && !idSet.has(m.id))
              .reduce((acc, m) => Math.max(acc, m.order), -1)
          : -1;

        const models = prev.models.map((m) => {
          if (!idSet.has(m.id)) return m;
          if (isTierValid) {
            nextOrder += 1;
          }
          return {
            ...m,
            tierId: isTierValid ? options.tierId! : m.tierId,
            ...(isTierValid && options.tierId !== 'inbox'
              ? {
                  autoDemotedFromTierId: undefined,
                  autoDemotedFromTierName: undefined,
                  autoDemotedAt: undefined,
                }
              : {}),
            order: isTierValid ? nextOrder : m.order,
            cbexplorerAdded:
              options.cbexplorerAdded !== undefined
                ? options.cbexplorerAdded
                : m.cbexplorerAdded,
            tags:
              cleanTag && !m.tags.includes(cleanTag)
                ? [...m.tags, cleanTag]
                : m.tags,
            updatedAt: now,
            lastReviewedAt:
              isTierValid ? now : m.lastReviewedAt,
          };
        });
        return { ...prev, models };
      }, `Bulk edit ${ids.length} models`);
    },
    [commitData]
  );

  const updateInbox = useCallback(
    (patch: Partial<Omit<InboxConfig, 'id'>>) => {
      commitData((prev) => {
        const nextInbox: InboxConfig = {
          ...prev.inbox,
          ...patch,
          id: 'inbox',
        };
        const shouldRebalance = 'strikePromoThreshold' in patch;
        return {
          ...prev,
          inbox: nextInbox,
          models: shouldRebalance
            ? rebalanceModelsForStrikeThresholds(
                prev.models,
                prev.tiers,
                nextInbox,
                prev.settings
              )
            : prev.models,
        };
      });
    },
    [commitData]
  );

  const addTier = useCallback(
    (tier: Omit<TierDefinition, 'id' | 'order'>): TierDefinition => {
      const created: TierDefinition = {
        ...tier,
        id: makeId('tier'),
        order: latestDataRef.current.tiers.length,
      };
      commitData((prev) => ({
        ...prev,
        tiers: [
          ...prev.tiers,
          { ...created, order: prev.tiers.length },
        ],
      }), `Add tier "${created.name}"`);
      return created;
    },
    [commitData]
  );

  const updateTier = useCallback(
    (id: string, patch: Partial<Omit<TierDefinition, 'id'>>) => {
      commitData((prev) => {
        const nextTiers = prev.tiers.map((t) => (t.id === id ? { ...t, ...patch } : t));
        const shouldRebalance =
          'strikePromoThreshold' in patch || 'strikeDemoThreshold' in patch;
        return {
          ...prev,
          tiers: nextTiers,
          models: shouldRebalance
            ? rebalanceModelsForStrikeThresholds(
                prev.models,
                nextTiers,
                prev.inbox,
                prev.settings
              )
            : prev.models,
        };
      }, 'Update tier');
    },
    [commitData]
  );

  const reorderTiers = useCallback(
    (orderedIds: string[]) => {
      commitData((prev) => {
        const byId = new Map(prev.tiers.map((t) => [t.id, t]));
        const reordered: TierDefinition[] = [];
        orderedIds.forEach((id, idx) => {
          const item = byId.get(id);
          if (item) {
            reordered.push({ ...item, order: idx });
            byId.delete(id);
          }
        });
        for (const leftover of byId.values()) {
          reordered.push({ ...leftover, order: reordered.length });
        }
        return {
          ...prev,
          tiers: reordered,
          models: rebalanceModelsForStrikeThresholds(
            prev.models,
            reordered,
            prev.inbox,
            prev.settings
          ),
        };
      }, 'Reorder tiers');
    },
    [commitData]
  );

  const deleteTier = useCallback(
    (id: string, reassignToTierId: string) => {
      commitData((prev) => {
        const isValidTarget =
          reassignToTierId === 'inbox' ||
          (reassignToTierId !== id && prev.tiers.some((t) => t.id === reassignToTierId));
        const safeTarget = isValidTarget ? reassignToTierId : 'inbox';
        const now = new Date().toISOString();
        const remainingTiers = prev.tiers
          .filter((t) => t.id !== id)
          .map((t, idx) => ({ ...t, order: idx }));

        const reassigned = prev.models.map((m) =>
          m.tierId === id ? { ...m, tierId: safeTarget, updatedAt: now } : m
        );
        const models = resequenceTierOrders(reassigned, safeTarget);

        const nextSource =
          prev.settings.deckSourceFilter === id
            ? '__due__'
            : prev.settings.deckSourceFilter;

        const nextSnapshots = prev.settings.snapshots
          ? {
              ...prev.settings.snapshots,
              targetTierIds: (prev.settings.snapshots.targetTierIds || []).filter(
                (tid) => tid !== id
              ),
            }
          : prev.settings.snapshots;

        return {
          ...prev,
          tiers: remainingTiers,
          models,
          settings: {
            ...prev.settings,
            deckSourceFilter: nextSource,
            snapshots: nextSnapshots,
          },
        };
      }, 'Delete tier');
    },
    [commitData]
  );

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      commitData((prev) => {
        const nextSettings = sanitizeClientSettings(
          { ...prev.settings, ...patch },
          prev.settings
        );
        const shouldRebalance =
          'defaultPromoThreshold' in patch || 'defaultDemoThreshold' in patch;
        return {
          ...prev,
          settings: nextSettings,
          models: shouldRebalance
            ? rebalanceModelsForStrikeThresholds(
                prev.models,
                prev.tiers,
                prev.inbox,
                nextSettings
              )
            : prev.models,
        };
      });
    },
    [commitData]
  );

  const triggerThemeCrossWash = useCallback(() => {
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.setAttribute('data-theme-switching', 'true');
      window.setTimeout(() => {
        root.removeAttribute('data-theme-switching');
      }, 320);
    }
  }, []);

  const setThemeMode = useCallback(
    (mode: ThemeMode, origin?: ThemeRevealOrigin) => {
      desktopBridge.writeDiagnosticLog({
        level: 'INFO',
        source: 'ui',
        event: 'Changed theme mode',
        details: { mode },
      });
      const didCircularReveal = runThemeCircularReveal(() => {
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-theme', mode);
        }
        updateSettings({ themeMode: mode });
      }, origin);
      if (!didCircularReveal) {
        triggerThemeCrossWash();
      }
    },
    [triggerThemeCrossWash, updateSettings]
  );

  const setThemePalette = useCallback(
    (palette: ThemePalette, origin?: ThemeRevealOrigin) => {
      desktopBridge.writeDiagnosticLog({
        level: 'INFO',
        source: 'ui',
        event: 'Changed color palette',
        details: { palette },
      });
      const didCircularReveal = runThemeCircularReveal(() => {
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-palette', palette);
        }
        updateSettings({ themePalette: palette });
      }, origin);
      if (!didCircularReveal) {
        triggerThemeCrossWash();
      }
    },
    [triggerThemeCrossWash, updateSettings]
  );

  useEffect(() => {
    const mode = data.settings.themeMode === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', mode);
  }, [data.settings.themeMode]);

  useEffect(() => {
    const palette = data.settings.themePalette || 'smoky_lavender';
    document.documentElement.setAttribute('data-palette', palette);
  }, [data.settings.themePalette]);

  useEffect(() => {
    const bgPreset = data.settings.backgroundPreset || 'nebula_blooms';
    document.documentElement.setAttribute('data-bg-preset', bgPreset);
  }, [data.settings.backgroundPreset]);

  const restoreBackupData = useCallback(
    (rawData: AppData) => {
      const sanitized = sanitizeClientAppData(rawData);
      undoStackRef.current = [];
      setUndoStack([]);
      commitData(() => sanitized);
      desktopBridge.writeDiagnosticLog({
        level: 'INFO',
        source: 'storage',
        event: 'Restored workspace JSON backup',
        details: {
          modelsCount: sanitized.models.length,
          tiersCount: sanitized.tiers.length,
        },
      });
      notify('Workspace backup restored successfully.', 'success');
    },
    [commitData, notify]
  );

  const loadDemoModels = useCallback(() => {
    const candidates: ImportCandidate[] = DEMO_SEEDS.map((seed, idx) => ({
      tempId: `demo_${idx}`,
      rawInput: seed.originalLink,
      username: seed.username,
      displayName: seed.displayName,
      originalLink: seed.originalLink,
      tags: seed.tags,
      notes: seed.notes,
      cbexplorerAdded: seed.cbexplorerAdded,
      isDuplicate: false,
    }));
    const res = addModelsFromImport(candidates, 'inbox', 'skip');
    if (res.added > 0) {
      notify(`Loaded ${res.added} sample models into Inbox.`, 'success');
    } else {
      notify('Sample models are already in your workspace.', 'info');
    }
    return res.added;
  }, [addModelsFromImport, notify]);

  const markModelReviewed = useCallback(
    (id: string, recordUndo = true) => {
      commitData((prev) => {
        const now = new Date().toISOString();
        return {
          ...prev,
          models: prev.models.map((m) =>
            m.id === id ? { ...m, lastReviewedAt: now, updatedAt: now } : m
          ),
        };
      }, recordUndo ? 'Confirm tier review' : undefined);
    },
    [commitData]
  );

  const resanitizeAllUsernames = useCallback(() => {
    const prev = latestDataRef.current;
    const seen = new Set<string>();
    const updates = new Map<string, string>();

    for (const m of prev.models) {
      const fromLink = m.originalLink ? sanitizeUsername(m.originalLink) : '';
      const clean = fromLink || sanitizeUsername(m.username);
      const target = clean || m.username;
      const key = target.toLowerCase();
      if (clean && clean !== m.username && !seen.has(key)) {
        seen.add(key);
        updates.set(m.id, clean);
      } else {
        seen.add(m.username.toLowerCase());
      }
    }

    if (updates.size === 0) return 0;

    commitData((curr) => {
      const now = new Date().toISOString();
      return {
        ...curr,
        models: curr.models.map((m) =>
          updates.has(m.id)
            ? { ...m, username: updates.get(m.id) as string, updatedAt: now }
            : m
        ),
      };
    }, 'Re-sanitize usernames');

    return updates.size;
  }, [commitData]);

  const resetReviewTimestamps = useCallback(() => {
    commitData((prev) => {
      const now = new Date().toISOString();
      return {
        ...prev,
        models: prev.models.map((m) => ({ ...m, lastReviewedAt: now })),
      };
    }, 'Reset review timestamps');
    notify('Marked all models as reviewed today.', 'success');
  }, [commitData, notify]);

  const clearLiveCache = useCallback(() => {
    pollSeqRef.current += 1;
    setLiveRoomsByUsername({});
    setLivePollingState({
      loading: false,
      lastPolledAt: null,
      error: null,
      totalMatched: 0,
      totalFeedRooms: 0,
    });
  }, []);

  const applyDetectedLiveRooms = useCallback(
    (rooms: LiveRoomInfo[], replaceExisting = true) => {
      const nowIso = new Date().toISOString();
      const nowDate = new Date();

      const nextRooms: Record<string, LiveRoomInfo> = replaceExisting
        ? {}
        : { ...liveRoomsRef.current };
      for (const room of rooms) {
        nextRooms[room.username.toLowerCase()] = room;
      }
      liveRoomsRef.current = nextRooms;
      setLiveRoomsByUsername(nextRooms);

      const matchedSet = new Set(rooms.map((r) => r.username.toLowerCase()));
      if (matchedSet.size > 0) {
        const nowTickMs = nowDate.getTime();
        commitData((prev) => ({
          ...prev,
          models: prev.models.map((m) => {
            const uname = m.username.toLowerCase();
            const room = nextRooms[uname];
            if (!room || !matchedSet.has(uname)) return m;
            const nextLiveTags = extractLiveRoomTags(room);
            const tagsChanged = !areTagListsEqual(m.liveTags, nextLiveTags);
            const viewers = room.numUsers || 0;
            let spikeInc = 0;
            if (viewers > 0) {
              const prevTrack = liveViewerSpikesRef.current.get(uname);
              if (prevTrack) {
                const base = prevTrack.baseline;
                const delta = viewers - base;
                if (
                  base > 0 &&
                  viewers >= base * 1.18 &&
                  delta >= 15 &&
                  nowTickMs - prevTrack.lastSpikeMs >= 120_000
                ) {
                  spikeInc = 1;
                  prevTrack.lastSpikeMs = nowTickMs;
                }
                prevTrack.baseline = Math.round(base * 0.7 + viewers * 0.3);
              } else {
                liveViewerSpikesRef.current.set(uname, {
                  baseline: viewers,
                  lastSpikeMs: -1,
                });
              }
            }
            const withViewers = applyLiveViewerSampleToModel(
              m,
              viewers,
              nowDate,
              spikeInc
            );
            return {
              ...withViewers,
              lastSeenLiveAt: nowIso,
              presenceHours: recordPresenceTick(m.presenceHours, 1, nowDate),
              ...(tagsChanged
                ? { liveTags: nextLiveTags.length > 0 ? nextLiveTags : undefined }
                : {}),
            };
          }),
        }));
      }

      setLivePollingState((prev) => ({
        ...prev,
        loading: false,
        lastPolledAt: nowIso,
        error: null,
        totalMatched: Object.keys(nextRooms).length,
      }));
    },
    [commitData]
  );

  const toggleManualLiveStatus = useCallback(
    (username: string) => {
      const key = username.toLowerCase();
      const nowIso = new Date().toISOString();
      const currentlyLive = Boolean(liveRoomsRef.current[key]);

      const next = { ...liveRoomsRef.current };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = {
          username: key,
          currentShow: 'public',
          numUsers: 0,
          roomSubject: '',
          tags: [],
          isHd: false,
          imageUrl: '',
          iframeEmbed: '',
          lastCheckedAt: nowIso,
        };
      }
      liveRoomsRef.current = next;
      setLiveRoomsByUsername(next);

      if (!currentlyLive) {
        commitData((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            m.username.toLowerCase() === key
              ? { ...m, lastSeenLiveAt: nowIso }
              : m
          ),
        }));
      }
    },
    [commitData]
  );

  const refreshLiveFeed = useCallback(
    async (manual = false) => {
      const current = latestDataRef.current;
      const feedCfg = current.settings.liveFeed;
      if (!feedCfg.enabled && !manual) return;

      const needsWm = feedCfg.endpointTemplate.includes('{wm}');
      if (needsWm && !(feedCfg.affiliateWm ?? '').trim() && !manual) {
        return;
      }

      const pollSeq = ++pollSeqRef.current;
      setLivePollingState((prev) => ({ ...prev, loading: true, error: null }));

      const isChaturbateNative =
        feedCfg.endpointTemplate.includes('chaturbate.com/api/ts/roomlist') ||
        feedCfg.endpointTemplate.includes('chaturbate.com');
      const pageSize = isChaturbateNative ? 100 : 500;
      const maxPages = Math.max(1, Math.min(25, feedCfg.maxPages || 1));
      const collected: Record<string, LiveRoomInfo> = {};
      let totalFeedRooms = 0;
      let lastStatus: number | undefined;
      let fetchError: string | null = null;
      const nowIso = new Date().toISOString();

      for (let page = 0; page < maxPages; page += 1) {
        const url = buildFeedPageUrl(feedCfg, page, pageSize);
        const res = await desktopBridge.fetchLiveJson(url, feedCfg.authHeader);
        if (pollSeq !== pollSeqRef.current) {
          return;
        }
        lastStatus = res.status;

        if (!res.ok) {
          fetchError = res.error || `Feed request failed (HTTP ${res.status})`;
          break;
        }

        const { rooms, totalReported, rawCount } = extractRoomsFromPayload(res.data, nowIso);
        totalFeedRooms += rawCount ?? rooms.length;
        for (const room of rooms) {
          collected[room.username] = room;
        }

        if (
          (rawCount ?? rooms.length) < pageSize ||
          (totalReported !== undefined && totalFeedRooms >= totalReported) ||
          !feedCfg.endpointTemplate.includes('{offset}')
        ) {
          break;
        }
      }

      if (pollSeq !== pollSeqRef.current) {
        return;
      }

      const trackedModels = latestDataRef.current.models;
      const trackedUsernames = new Set(
        trackedModels.map((m) => m.username.toLowerCase())
      );
      const matchedMap: Record<string, LiveRoomInfo> = {};
      for (const [uname, room] of Object.entries(collected)) {
        if (trackedUsernames.has(uname)) {
          matchedMap[uname] = room;
        }
      }

      // Check remaining watchlist models directly via embed dossier fallback
      // Ensures 100% detection accuracy even for models beyond the top pages or if roomlist feed had a hiccup
      const missingUsernames = trackedModels
        .map((m) => m.username)
        .filter((uname) => !matchedMap[uname.toLowerCase()]);

      if (
        desktopBridge.checkWatchlistModels &&
        missingUsernames.length > 0 &&
        feedCfg.enabled
      ) {
        try {
          const directChecked = await desktopBridge.checkWatchlistModels(missingUsernames);
          if (pollSeq === pollSeqRef.current && directChecked) {
            for (const [uname, room] of Object.entries(directChecked)) {
              if (room) {
                matchedMap[uname.toLowerCase()] = room;
                collected[uname.toLowerCase()] = room;
              }
            }
          }
        } catch {
          // ignore fallback error
        }
      }

      if (pollSeq !== pollSeqRef.current) {
        return;
      }

      if (fetchError && Object.keys(collected).length === 0) {
        desktopBridge.writeDiagnosticLog({
          level: 'WARN',
          source: 'feed',
          event: 'Live feed check failed',
          details: {
            error: fetchError,
            lastStatus,
            manual,
          },
        });
        setLivePollingState({
          loading: false,
          lastPolledAt: nowIso,
          error: fetchError,
          totalMatched: Object.keys(liveRoomsRef.current).length,
          totalFeedRooms: 0,
          lastStatus,
        });
        if (manual) {
          notify(`Live feed check: ${fetchError}`, 'warning');
        }
        return;
      }

      // Layer 1 Cloudflare / Sudden-Drop Shield:
      // 1) If upstream failed or returned an anomalous empty HTTP 200 payload while models were live,
      //    preserve previous live rooms cleanly instead of wiping Grid/Wall.
      // 2) Require 2 consecutive missed polls before flipping a previously live room offline.
      const prevLiveEntries = Object.entries(liveRoomsRef.current);
      const suspiciousEmptyFeed =
        !fetchError && totalFeedRooms === 0 && prevLiveEntries.length >= 2;
      if (fetchError || suspiciousEmptyFeed) {
        for (const [uname, prevRoom] of prevLiveEntries) {
          if (trackedUsernames.has(uname) && !matchedMap[uname]) {
            matchedMap[uname] = prevRoom;
          }
        }
        desktopBridge.writeDiagnosticLog({
          level: 'WARN',
          source: 'feed',
          event: suspiciousEmptyFeed
            ? 'Preserved direct live rooms on anomalous empty feed payload'
            : 'Preserved direct live rooms during upstream feed error',
          details: {
            error: fetchError || 'empty roomlist',
            lastStatus,
            preservedTotal: Object.keys(matchedMap).length,
          },
        });
      } else {
        for (const uname of Object.keys(matchedMap)) {
          liveMissStreakRef.current.set(uname, 0);
        }
        for (const [uname, prevRoom] of prevLiveEntries) {
          if (!trackedUsernames.has(uname)) {
            liveMissStreakRef.current.delete(uname);
            continue;
          }
          if (!matchedMap[uname]) {
            const misses = (liveMissStreakRef.current.get(uname) ?? 0) + 1;
            if (misses < 2) {
              liveMissStreakRef.current.set(uname, misses);
              matchedMap[uname] = prevRoom;
            } else {
              liveMissStreakRef.current.delete(uname);
            }
          }
        }
      }

      // Filter matchedMap against latest active models to protect against deleted models during async polling
      const currentActiveUsernames = new Set(
        latestDataRef.current.models.map((m) => m.username.toLowerCase())
      );
      for (const uname of Object.keys(matchedMap)) {
        if (!currentActiveUsernames.has(uname)) {
          delete matchedMap[uname];
        }
      }

      liveRoomsRef.current = matchedMap;
      setLiveRoomsByUsername(matchedMap);
      initialPollDoneRef.current = true;

      const matchedCount = Object.keys(matchedMap).length;
      if (matchedCount > 0) {
        const nowMs = Date.now();
        let anyLiveTagsChanged = false;
        const currentModels = latestDataRef.current.models;
        for (const m of currentModels) {
          const room = matchedMap[m.username.toLowerCase()];
          if (!room) continue;
          const nextLiveTags = extractLiveRoomTags(room);
          if (!areTagListsEqual(m.liveTags, nextLiveTags)) {
            anyLiveTagsChanged = true;
            break;
          }
        }
        const shouldFlushToDisk =
          manual || anyLiveTagsChanged || nowMs - lastPresenceFlushRef.current >= 180_000;
        if (shouldFlushToDisk) {
          lastPresenceFlushRef.current = nowMs;
        }
        const nowDate = new Date(nowMs);
        const minutesPerTick = manual
          ? 0.5
          : Math.max(0.25, (feedCfg.refreshIntervalSec || 45) / 60);
        commitData(
          (prev) => ({
            ...prev,
            models: prev.models.map((m) => {
              const uname = m.username.toLowerCase();
              const room = matchedMap[uname];
              if (!room) return m;
              const nextLiveTags = extractLiveRoomTags(room);
              const tagsChanged = !areTagListsEqual(m.liveTags, nextLiveTags);
              const viewers = room.numUsers || 0;
              let spikeInc = 0;
              if (viewers > 0) {
                const prevTrack = liveViewerSpikesRef.current.get(uname);
                if (prevTrack) {
                  const base = prevTrack.baseline;
                  const delta = viewers - base;
                  if (
                    base > 0 &&
                    viewers >= base * 1.18 &&
                    delta >= 15 &&
                    nowMs - prevTrack.lastSpikeMs >= 120_000
                  ) {
                    spikeInc = 1;
                    prevTrack.lastSpikeMs = nowMs;
                  }
                  prevTrack.baseline = Math.round(base * 0.7 + viewers * 0.3);
                } else {
                  liveViewerSpikesRef.current.set(uname, {
                    baseline: viewers,
                    lastSpikeMs: -1,
                  });
                }
              }
              const withViewers = applyLiveViewerSampleToModel(
                m,
                viewers,
                nowDate,
                spikeInc
              );
              return {
                ...withViewers,
                lastSeenLiveAt: nowIso,
                presenceHours: recordPresenceTick(
                  m.presenceHours,
                  minutesPerTick,
                  nowDate
                ),
                ...(tagsChanged
                  ? { liveTags: nextLiveTags.length > 0 ? nextLiveTags : undefined }
                  : {}),
              };
            }),
          }),
          undefined,
          { suppressPersist: !shouldFlushToDisk }
        );
      }

      const finalFeedRooms = Math.max(totalFeedRooms, Object.keys(collected).length);
      const prevMatched = livePollingState.totalMatched;
      setLivePollingState({
        loading: false,
        lastPolledAt: nowIso,
        error: finalFeedRooms > 0 || matchedCount > 0 ? null : fetchError,
        totalMatched: matchedCount,
        totalFeedRooms: finalFeedRooms,
        lastStatus: lastStatus ?? 200,
      });

      if (manual || matchedCount !== prevMatched) {
        desktopBridge.writeDiagnosticLog({
          level: 'INFO',
          source: 'feed',
          event: 'Live feed synced',
          details: {
            totalFeedRooms: finalFeedRooms,
            matchedCount,
            manual,
            status: lastStatus ?? 200,
          },
        });
      }

      if (manual) {
        notify(
          `Synced ${finalFeedRooms} live room records — ${matchedCount} watchlist model(s) online.`,
          'success'
        );
      }
    },
    [commitData, notify]
  );

  const activityInFlightRef = useRef<
    Map<string, Promise<{ ok: boolean; streamsCount: number; error?: string }>>
  >(new Map());

  const [batchActivitySyncState, setBatchActivitySyncState] =
    useState<BatchActivitySyncState>({
      running: false,
      completed: 0,
      total: 0,
      updatedCount: 0,
    });
  const batchSyncCancelRef = useRef(false);
  const batchSyncRunningRef = useRef(false);

  useEffect(() => {
    return () => {
      batchSyncCancelRef.current = true;
    };
  }, []);

  const syncModelActivity = useCallback(
    async (
      modelId: string,
      options?: { force?: boolean; silent?: boolean }
    ): Promise<{ ok: boolean; streamsCount: number; error?: string }> => {
      const target = latestDataRef.current.models.find((m) => m.id === modelId);
      if (!target) {
        return { ok: false, streamsCount: 0, error: 'Model not found.' };
      }

      const staleAfterMs = 6 * 60 * 60 * 1000;
      const lastSyncedMs = target.activitySyncedAt
        ? Date.parse(target.activitySyncedAt)
        : 0;
      if (
        !options?.force &&
        Number.isFinite(lastSyncedMs) &&
        lastSyncedMs > 0 &&
        Date.now() - lastSyncedMs < staleAfterMs
      ) {
        return { ok: true, streamsCount: 0 };
      }

      const existingPromise = activityInFlightRef.current.get(modelId);
      if (existingPromise) {
        return existingPromise;
      }

      const cleanUser =
        sanitizeUsername(target.username) || target.username.trim().toLowerCase();
      if (!cleanUser) {
        return { ok: false, streamsCount: 0, error: 'Invalid model username.' };
      }

      const task = (async () => {
        try {
          const telemetry = await desktopBridge.fetchModelActivitySources({
            username: cleanUser,
            mode: 'full',
          });
          if (telemetry.sourcesSucceeded.length === 0) {
            const errMsg = telemetry.crossVerification.summary || 'No recent activity data returned.';
            if (!options?.silent) {
              notify(`Schedule sync (@${cleanUser}): ${errMsg}`, 'warning');
            }
            return { ok: false, streamsCount: 0, error: errMsg };
          }

          const nowDate = new Date();
          const nowIso = nowDate.toISOString();
          const previewBase =
            latestDataRef.current.models.find((m) => m.id === modelId) ?? target;
          const previewMerged = applyMultiSourceTelemetryToModel(
            previewBase,
            telemetry,
            nowDate,
            nowIso
          );

          commitData((prev) => ({
            ...prev,
            models: prev.models.map((m) =>
              m.id === modelId
                ? applyMultiSourceTelemetryToModel(m, telemetry, nowDate, nowIso).model
                : m
            ),
          }));

          if (!options?.silent) {
            notify(
              `@${cleanUser}: ${previewMerged.summary} (${previewMerged.tracked30dHours}h tracked in last 30d).`,
              previewMerged.verifiedSourcesCount >= 2 ? 'success' : 'info'
            );
          }

          return { ok: true, streamsCount: previewMerged.streamsCount };
        } catch (err) {
          const errMsg =
            err instanceof Error
              ? err.message
              : 'Multi-source activity request failed.';
          if (!options?.silent) {
            notify(`Schedule sync failed: ${errMsg}`, 'warning');
          }
          return { ok: false, streamsCount: 0, error: errMsg };
        } finally {
          activityInFlightRef.current.delete(modelId);
        }
      })();

      activityInFlightRef.current.set(modelId, task);
      return task;
    },
    [commitData, notify]
  );

  const cancelBatchActivitySync = useCallback(() => {
    batchSyncCancelRef.current = true;
  }, []);

  const syncStaleModelsActivity = useCallback(
    async (modelIds?: string[]) => {
      if (batchSyncRunningRef.current) return;
      const scopeSet = modelIds ? new Set(modelIds) : null;
      const staleAfterMs = 12 * 60 * 60 * 1000;
      const nowMs = Date.now();

      const targets = latestDataRef.current.models.filter((m) => {
        if (scopeSet && !scopeSet.has(m.id)) return false;
        const lastSyncedMs = m.activitySyncedAt ? Date.parse(m.activitySyncedAt) : 0;
        return (
          !Number.isFinite(lastSyncedMs) ||
          lastSyncedMs <= 0 ||
          nowMs - lastSyncedMs >= staleAfterMs
        );
      });

      if (targets.length === 0) {
        notify('All model activity schedules are already up to date.', 'info');
        return;
      }

      batchSyncRunningRef.current = true;
      batchSyncCancelRef.current = false;
      setBatchActivitySyncState({
        running: true,
        completed: 0,
        total: targets.length,
        updatedCount: 0,
      });

      let cursor = 0;
      let completed = 0;
      let updatedCount = 0;
      const pendingPatches = new Map<string, MultiSourceModelTelemetry>();

      const flushPending = (persistToDisk: boolean) => {
        if (pendingPatches.size === 0) return;
        const snapshotMap = new Map(pendingPatches);
        pendingPatches.clear();
        const nowDate = new Date();
        const nowIso = nowDate.toISOString();
        commitData(
          (prev) => ({
            ...prev,
            models: prev.models.map((m) => {
              const telemetry = snapshotMap.get(m.id);
              if (!telemetry) return m;
              return applyMultiSourceTelemetryToModel(m, telemetry, nowDate, nowIso).model;
            }),
          }),
          undefined,
          { suppressPersist: !persistToDisk }
        );
      };

      const worker = async () => {
        while (!batchSyncCancelRef.current) {
          const idx = cursor;
          cursor += 1;
          if (idx >= targets.length) break;

          const model = targets[idx];
          const cleanUser =
            sanitizeUsername(model.username) || model.username.trim().toLowerCase();
          if (cleanUser) {
            try {
              const telemetry = await desktopBridge.fetchModelActivitySources({
                username: cleanUser,
                mode: 'fast',
              });
              if (telemetry.sourcesSucceeded.length > 0) {
                pendingPatches.set(model.id, telemetry);
                updatedCount += 1;
              }
            } catch {
              // skip transient error safely and continue queue
            }
          }

          completed += 1;
          if (pendingPatches.size >= 8) {
            flushPending(true);
          }
          setBatchActivitySyncState({
            running: true,
            completed,
            total: targets.length,
            updatedCount,
          });

          if (cursor < targets.length && !batchSyncCancelRef.current) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
          }
        }
      };

      try {
        const concurrency = Math.min(2, targets.length);
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
        flushPending(true);
        notify(
          batchSyncCancelRef.current
            ? `Stopped schedule sync (${updatedCount} updated).`
            : `Synced 30d schedules (Chaturfier + WebCamStats/Statbate) for ${updatedCount} of ${targets.length} model(s).`,
          batchSyncCancelRef.current ? 'info' : 'success'
        );
      } finally {
        batchSyncRunningRef.current = false;
        batchSyncCancelRef.current = false;
        setBatchActivitySyncState({
          running: false,
          completed: 0,
          total: 0,
          updatedCount: 0,
        });
      }
    },
    [commitData, notify]
  );

  // Periodic background live-feed sync when enabled & configured
  const feedEnabled = data.settings.liveFeed.enabled;
  const feedAutoRefresh = data.settings.liveFeed.autoRefreshSnapshots;
  const feedEndpoint = data.settings.liveFeed.endpointTemplate;
  const feedWm = data.settings.liveFeed.affiliateWm ?? '';
  const feedAuthHeader = data.settings.liveFeed.authHeader ?? '';
  const feedMaxPages = data.settings.liveFeed.maxPages || 1;
  const feedIntervalSec = data.settings.liveFeed.refreshIntervalSec || 30;
  const hasWatchlistModels = data.models.length > 0;

  useEffect(() => {
    if (!isLoaded) return;
    if (!feedEnabled || !feedAutoRefresh) return;
    const needsWm = feedEndpoint.includes('{wm}');
    if (needsWm && !feedWm.trim()) return;
    if (!hasWatchlistModels) return;

    void refreshLiveFeed(false);
    const intervalMs = Math.max(10, feedIntervalSec) * 1000;
    const id = window.setInterval(() => {
      void refreshLiveFeed(false);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [
    feedAuthHeader,
    feedAutoRefresh,
    feedEnabled,
    feedEndpoint,
    feedIntervalSec,
    feedMaxPages,
    feedWm,
    hasWatchlistModels,
    isLoaded,
    refreshLiveFeed,
  ]);

  // Auto-demote models offline for >= 1 month (or staleOfflineDays) to unsorted list (inbox)
  useEffect(() => {
    if (!isLoaded || !hasWatchlistModels) return;
    const checkStaleOffline = () => {
      const current = latestDataRef.current;
      const staleDays = current.settings.staleOfflineDays ?? 30;
      if (staleDays <= 0) return;
      if (current.settings.liveFeed.enabled && !initialPollDoneRef.current) return;
      const demoted = autoDemoteStaleOfflineModels(
        current.models,
        staleDays,
        Date.now(),
        liveRoomsRef.current,
        current.tiers
      );
      if (demoted.demotedCount > 0) {
        commitData(
          (prev) => ({
            ...prev,
            models: demoted.models,
          }),
          `Auto-demote ${demoted.demotedCount} stale offline model(s) to Unsorted`
        );
        notify(
          `Moved ${demoted.demotedCount} model(s) to Unsorted (offline for ${staleDays}+ days)`,
          'info'
        );
        desktopBridge.writeDiagnosticLog({
          level: 'INFO',
          source: 'review',
          event: 'Auto-demoted stale offline models to Unsorted',
          details: { demotedCount: demoted.demotedCount, staleDays },
        });
      }
    };

    const timer = window.setInterval(checkStaleOffline, 30_000);
    return () => window.clearInterval(timer);
  }, [commitData, hasWatchlistModels, isLoaded, notify]);

  // v4.0 Sync live state, DVR guardrails, Tray config & Auto-Snapshot rules to Electron
  useEffect(() => {
    if (!isLoaded || !desktopBridge.isElectron()) return;
    const payload = {
      models: data.models.map((m) => ({
        id: m.id,
        username: m.username,
        tierId: m.tierId,
        autoDvr: m.autoDvr,
        autoDvrPausedUntil: m.autoDvrPausedUntil,
        dvrQualityCap: m.dvrQualityCap,
        minProtectedRecordings: m.minProtectedRecordings,
        geoProxyFallback: m.geoProxyFallback,
        preferredProxyRegion: m.preferredProxyRegion,
        lastWorkingProxyRegion: m.lastWorkingProxyRegion,
        thumbnailPinned: m.thumbnailPinned,
        thumbnail: m.thumbnail,
      })),
      tiers: data.tiers.map((t) => ({
        id: t.id,
        name: t.name,
        order: t.order,
        autoDvr: t.autoDvr,
      })),
      settings: {
        dvr: data.settings.dvr ?? DEFAULT_DVR_SETTINGS,
        snapshots: data.settings.snapshots ?? DEFAULT_SNAPSHOT_SETTINGS,
        tray: data.settings.tray ?? DEFAULT_TRAY_SETTINGS,
        proxyModule: data.settings.proxyModule ?? DEFAULT_PROXY_MODULE_SETTINGS,
      },
      liveRooms: liveRoomsByUsername,
    };
    const seq = ++dvrSyncSeqRef.current;
    void desktopBridge.syncDvrState(payload).then((status) => {
      if (status && seq === dvrSyncSeqRef.current) setDvrStatus(status);
    });
  }, [
    data.models,
    data.settings.dvr,
    data.settings.proxyModule,
    data.settings.snapshots,
    data.settings.tray,
    data.tiers,
    isLoaded,
    liveRoomsByUsername,
  ]);

  // Listen to Electron DVR/Snapshot/Recovery events
  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    void desktopBridge.getDvrStatus().then((status) => {
      if (status) setDvrStatus(status);
    });
    void desktopBridge.getProxyStatus().then((snap) => {
      if (snap) setProxyStatus(snap);
    });
    void desktopBridge.getExternalVodDownloads().then((list) => {
      if (Array.isArray(list)) setActiveVodDownloads(list);
    });

    const unsubStatus = desktopBridge.onDvrStatusChanged((status) => {
      setDvrStatus(status);
    });
    const unsubProxyStatus = desktopBridge.onProxyStatusChanged((snap) => {
      setProxyStatus(snap);
    });
    const unsubVodDownloads = desktopBridge.onExternalVodDownloadsChanged((list) => {
      if (Array.isArray(list)) setActiveVodDownloads(list);
    });

    const unsubFinished = desktopBridge.onRecordingFinished((evt) => {
      if (evt.error) {
        notify(`DVR warning (@${evt.username}): ${evt.error}`, 'error');
      } else if (evt.item) {
        const audioTag = evt.item.hasAudio ? 'Audio + Video' : 'Video';
        const prefix = evt.recovered ? 'Recovered MP4' : 'Saved MP4';
        notify(`${prefix} for @${evt.username} (${audioTag})`, 'success');
        const finishedItem = evt.item;
        const targetLower = evt.username.toLowerCase();
        commitData((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            m.username.toLowerCase() === targetLower
              ? applyDvrSessionTelemetryToModel(m, {
                  viewerPeak: finishedItem.viewerPeak,
                  markers: finishedItem.markers,
                  finishedAtIso: finishedItem.createdAt,
                })
              : m
          ),
        }));
      }
    });

    const unsubSnap = desktopBridge.onSnapshotCaptured((evt) => {
      if (evt.autoSetPrimary) {
        const evtKey = sanitizeUsername(evt.username);
        const nowIso = new Date().toISOString();
        commitData((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            sanitizeUsername(m.username) === evtKey && !m.thumbnailPinned
              ? { ...m, thumbnail: evt.item.mediaUrl, updatedAt: nowIso }
              : m
          ),
        }));
      }
    });

    const unsubRecovery = desktopBridge.onRecoveryNotice((msg) => {
      notify(msg, 'info');
    });

    const unsubUpdates = desktopBridge.onUpdateStatusChanged((info) => {
      setUpdateInfo(info);
    });

    const unsubProxyRoute = desktopBridge.onProxyRouteLearned(({ username, proxyRegionId }) => {
      const targetKey = sanitizeUsername(username);
      setData((prev) => {
        let changed = false;
        const models = prev.models.map((m) => {
          if (sanitizeUsername(m.username) === targetKey && m.lastWorkingProxyRegion !== proxyRegionId) {
            changed = true;
            return { ...m, lastWorkingProxyRegion: proxyRegionId };
          }
          return m;
        });
        return changed ? { ...prev, models } : prev;
      });
    });

    return () => {
      unsubStatus();
      unsubProxyStatus();
      unsubVodDownloads();
      unsubFinished();
      unsubSnap();
      unsubRecovery();
      unsubUpdates();
      unsubProxyRoute();
    };
  }, [commitData, notify]);

  const checkForUpdates = useCallback(async (manual = true) => {
    setIsCheckingUpdates(true);
    try {
      const res = await desktopBridge.checkForUpdates(manual);
      setUpdateInfo(res);
      if (manual) {
        if (res.error) {
          notify(`Update check failed: ${res.error}`, 'error');
        } else if (res.hasUpdate) {
          notify(`WatchPulse v${res.latestVersion} is available on GitHub!`, 'success');
        } else {
          notify(`You are running the latest version (v${res.currentVersion}).`, 'info');
        }
      }
      return res;
    } catch {
      return null;
    } finally {
      setIsCheckingUpdates(false);
    }
  }, [notify]);

  const runVaultHygieneSweep = useCallback(async () => {
    const res = await desktopBridge.runVaultHygieneSweep();
    if (!res) return null;
    const total = res.removedSidecars + res.removedStoryboards + res.removedStagingFiles;
    if (total > 0) {
      const freedMb = (res.freedBytes / (1024 * 1024)).toFixed(1);
      notify(
        `Hygiene sweep removed ${total} orphan file${total === 1 ? '' : 's'} (${freedMb} MB freed)`,
        'success'
      );
    } else {
      notify('Vault hygiene check clean — no orphan sidecars, strips, or stale staging files found.', 'info');
    }
    return res;
  }, [notify]);

  const toggleModelAutoDvr = useCallback(
    (modelId: string) => {
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) =>
          m.id === modelId
            ? {
                ...m,
                autoDvr: !m.autoDvr,
                autoDvrPausedUntil: undefined,
                updatedAt: new Date().toISOString(),
              }
            : m
        ),
      }));
    },
    [commitData]
  );

  const pauseModelAutoDvr = useCallback(
    (modelId: string, durationMs: number | null) => {
      let targetName = '';
      let nextIso: string | undefined;
      if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) {
        nextIso = new Date(Date.now() + durationMs).toISOString();
      }
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) => {
          if (m.id !== modelId) return m;
          targetName = m.displayName || m.username;
          return {
            ...m,
            autoDvrPausedUntil: nextIso,
            updatedAt: new Date().toISOString(),
          };
        }),
      }));
      if (targetName) {
        if (nextIso && durationMs) {
          const mins = Math.round(durationMs / 60_000);
          const durLabel = mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`;
          notify(`Paused DVR for @${targetName} for ${durLabel}.`, 'info');
        } else {
          notify(`Resumed Auto-DVR for @${targetName}.`, 'success');
        }
      }
    },
    [commitData, notify]
  );

  const toggleModelGeoProxy = useCallback(
    (modelId: string) => {
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) =>
          m.id === modelId
            ? {
                ...m,
                geoProxyFallback: !m.geoProxyFallback,
                updatedAt: new Date().toISOString(),
              }
            : m
        ),
      }));
    },
    [commitData]
  );

  const setModelProxyRoute = useCallback(
    (modelId: string, preferredProxyRegion?: string) => {
      const cleanRoute =
        preferredProxyRegion && preferredProxyRegion.trim().toLowerCase() !== 'auto'
          ? preferredProxyRegion.trim()
          : undefined;
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) =>
          m.id === modelId
            ? {
                ...m,
                geoProxyFallback: true,
                preferredProxyRegion: cleanRoute,
                updatedAt: new Date().toISOString(),
              }
            : m
        ),
      }));
    },
    [commitData]
  );

  const recordModelStrike = useCallback(
    (
      modelId: string,
      params: {
        delta: 1 | -1;
        reason?: string;
        note?: string;
        source?: StrikeSource;
      }
    ) => {
      let toastMsg = '';
      let toastTone: 'success' | 'warning' | 'info' = 'info';

      commitData((prev) => {
        const target = prev.models.find((m) => m.id === modelId);
        if (!target) return prev;
        const nextModel = applyModelStrike(
          target,
          params,
          prev.tiers,
          prev.inbox,
          prev.settings
        );
        const score = nextModel.strikeScore ?? 0;
        const scoreLabel = score > 0 ? `+${score}` : String(score);
        const thresholds = resolveTierStrikeThresholds(
          target.tierId,
          prev.tiers,
          prev.inbox,
          prev.settings
        );
        if (nextModel.pendingTierReview) {
          const destName =
            nextModel.pendingTierReview.suggestedTierId === 'inbox'
              ? prev.inbox.name
              : prev.tiers.find((t) => t.id === nextModel.pendingTierReview?.suggestedTierId)
                  ?.name ?? 'target playlist';
          toastMsg =
            nextModel.pendingTierReview.kind === 'promotion'
              ? `@${target.username} reached +${thresholds.promoThreshold} strikes — queued for Promotion Review (to ${destName})`
              : `@${target.username} reached -${thresholds.demoThreshold} strikes — queued for Demotion Review (to ${destName})`;
          toastTone = nextModel.pendingTierReview.kind === 'promotion' ? 'success' : 'warning';
        } else {
          toastMsg = `${params.delta > 0 ? '+1' : '-1'} strike for @${target.username} (Net: ${scoreLabel})`;
          toastTone = params.delta > 0 ? 'success' : 'info';
        }
        return {
          ...prev,
          models: prev.models.map((m) => (m.id === modelId ? nextModel : m)),
        };
      });

      if (toastMsg) {
        notify(toastMsg, toastTone);
      }
    },
    [commitData, notify]
  );

  const removeModelStrike = useCallback(
    (modelId: string, entryId: string) => {
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) =>
          m.id === modelId
            ? removeModelStrikeEntry(
                m,
                entryId,
                prev.tiers,
                prev.inbox,
                undefined,
                prev.settings
              )
            : m
        ),
      }));
    },
    [commitData]
  );

  const resolveTierReview = useCallback(
    (
      modelId: string,
      verdict: {
        action: ReviewVerdictAction;
        targetTierId?: string;
        note?: string;
      }
    ) => {
      let toastMsg = '';
      commitData(
        (prev) => {
          const target = prev.models.find((m) => m.id === modelId);
          if (!target) return prev;
          const resolved = resolveModelTierReview(
            target,
            verdict,
            prev.tiers,
            prev.inbox,
            prev.settings
          );
          const lastEntry = resolved.strikeHistory?.[resolved.strikeHistory.length - 1];
          if (lastEntry?.verdictSummary) {
            toastMsg = `@${target.username}: ${lastEntry.verdictSummary}`;
          }
          return {
            ...prev,
            models: prev.models.map((m) => (m.id === modelId ? resolved : m)),
          };
        },
        verdict.action === 'approve' || verdict.action === 'custom_tier'
          ? 'Resolve Tier Review'
          : undefined
      );
      if (toastMsg) {
        notify(toastMsg, 'success');
      }
    },
    [commitData, notify]
  );

  const toggleTierAutoDvr = useCallback(
    (tierId: string) => {
      commitData((prev) => ({
        ...prev,
        tiers: prev.tiers.map((t) =>
          t.id === tierId ? { ...t, autoDvr: !t.autoDvr } : t
        ),
      }));
    },
    [commitData]
  );

  const setModelPrimaryThumbnail = useCallback(
    (modelId: string, mediaUrl: string, pin = true) => {
      const current = latestDataRef.current;
      const target = current.models.find((m) => m.id === modelId);
      const oldThumb = target?.thumbnail;
      commitData(
        (prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            m.id === modelId
              ? {
                  ...m,
                  thumbnail: mediaUrl,
                  thumbnailPinned: pin,
                  updatedAt: new Date().toISOString(),
                }
              : m
          ),
        }),
        pin ? 'Pin Primary Thumbnail' : undefined
      );
      if (
        oldThumb &&
        oldThumb !== mediaUrl &&
        oldThumb.startsWith('local-media://thumb/')
      ) {
        const after = latestDataRef.current;
        const stillReferenced =
          after.models.some((m) => m.thumbnail === oldThumb) ||
          (after.trashedModels ?? []).some((m) => m.thumbnail === oldThumb) ||
          undoStackRef.current.some((u) =>
            u.previousModels.some((m) => m.thumbnail === oldThumb)
          );
        if (!stillReferenced) {
          void desktopBridge.deleteThumbnail(oldThumb);
        }
      }
      if (pin) {
        notify('Primary thumbnail pinned (auto-thumbnailer will preserve it).', 'success');
      }
    },
    [commitData, notify]
  );

  const unpinModelPrimaryThumbnail = useCallback(
    (modelId: string) => {
      commitData((prev) => ({
        ...prev,
        models: prev.models.map((m) =>
          m.id === modelId
            ? { ...m, thumbnailPinned: false, updatedAt: new Date().toISOString() }
            : m
        ),
      }));
      notify('Unpinned primary thumbnail — Auto-Thumbnailer resumed.', 'info');
    },
    [commitData, notify]
  );

  const startManualRecording = useCallback(
    async (username: string) => {
      const res = await desktopBridge.startRecording(username);
      if (!res.ok) {
        notify(res.error || `Could not start recording @${username}`, 'error');
      } else {
        notify(`Started recording @${username} (Audio + Video -> MP4)`, 'success');
      }
    },
    [notify]
  );

  const stopRecording = useCallback(
    async (username: string) => {
      const ok = await desktopBridge.stopRecording(username);
      if (ok) {
        notify(`Stopping & converting @${username} recording to MP4...`, 'info');
      }
    },
    [notify]
  );

  const toggleDvrPaused = useCallback(async () => {
    const nextPaused = !(dvrStatus?.pausedManually ?? false);
    const resultingPaused = await desktopBridge.setDvrPaused(nextPaused);
    setDvrStatus((prev) =>
      prev ? { ...prev, pausedManually: resultingPaused } : prev
    );
    notify(
      resultingPaused
        ? 'Auto-DVR paused (background watch continues).'
        : 'Auto-DVR resumed.',
      'info'
    );
  }, [dvrStatus?.pausedManually, notify]);

  const addLiveBookmark = useCallback(
    async (username: string, label?: string) => {
      const ok = await desktopBridge.addLiveBookmark(username, label);
      if (ok) {
        notify(`Bookmarked moment on @${username} recording.`, 'success');
      } else {
        notify(`Start recording @${username} first to drop live chapter markers.`, 'warning');
      }
    },
    [notify]
  );

  const captureStreamSnapshot = useCallback(
    async (username: string, dataUrl?: string) => {
      const evt = await desktopBridge.captureSnapshotNow({
        username,
        dataUrl,
        source: 'manual',
      });
      if (evt) {
        notify(`Saved snapshot for @${username} to Vault.`, 'success');
      } else {
        notify(`Could not capture snapshot for @${username}.`, 'error');
      }
      return evt;
    },
    [notify]
  );

  const startBackgroundVodDownload = useCallback(
    async (params: {
      username: string;
      entryId: string;
      urlOrPath: string;
      title?: string;
      rawStreamUrl?: string;
      headers?: Record<string, string>;
    }) => {
      const res = await desktopBridge.startExternalVodDownload(params);
      if (!res.started) {
        notify(res.error || 'Could not start External VOD download.', 'error');
        return false;
      }
      notify(
        `Downloading "${params.title || 'External VOD'}" in background (track under DVR).`,
        'info'
      );
      return true;
    },
    [notify]
  );

  const cancelBackgroundVodDownload = useCallback(
    async (idOrEntryId: string) => {
      const ok = await desktopBridge.cancelExternalVodDownload(idOrEntryId);
      if (ok) {
        notify('Cancelled External VOD download.', 'info');
      }
    },
    [notify]
  );

  const vaultStorageHealth = useMemo(
    () =>
      evaluateVaultStorageHealth({
        vaultBytesUsed: dvrStatus?.vaultBytesUsed ?? 0,
        freeDiskBytes: dvrStatus?.freeDiskBytes ?? 0,
        totalDiskBytes: dvrStatus?.totalDiskBytes ?? 0,
        dvrSettings: data.settings.dvr,
      }),
    [
      data.settings.dvr,
      dvrStatus?.freeDiskBytes,
      dvrStatus?.totalDiskBytes,
      dvrStatus?.vaultBytesUsed,
    ]
  );

  const persistBackupAlertMeta = useCallback(
    (snoozeMs: number, level: 'none' | 'warning' | 'critical') => {
      backupAlertLevelRef.current = level;
      try {
        localStorage.setItem(
          'watchpulse_backup_alert_v1',
          JSON.stringify({ snoozedUntilMs: snoozeMs, lastAlertLevel: level })
        );
      } catch {
        // ignore
      }
    },
    []
  );

  const snoozeBackupReminder = useCallback(
    (hoursOverride?: number) => {
      const hours = hoursOverride ?? vaultStorageHealth.snoozeHours;
      const until = Date.now() + Math.max(1, hours) * 3600_000;
      setBackupSnoozedUntilMs(until);
      // Reset lastAlertLevel to 'none' so reminder fires cleanly again when snooze expires
      persistBackupAlertMeta(until, 'none');
      notify(`Cloud backup reminder snoozed for ${hours}h.`, 'info');
    },
    [notify, persistBackupAlertMeta, vaultStorageHealth.snoozeHours]
  );

  useEffect(() => {
    if (!isLoaded || !desktopBridge.isElectron()) return;
    if (Date.now() >= backupSnoozedUntilMs) return;
    const remainingMs = Math.min(2_147_483_647, Math.max(250, backupSnoozedUntilMs - Date.now() + 250));
    const timer = window.setTimeout(() => {
      setBackupSnoozeTick((t) => t + 1);
    }, remainingMs);
    return () => window.clearTimeout(timer);
  }, [backupSnoozedUntilMs, isLoaded]);

  useEffect(() => {
    if (!isLoaded || !dvrStatus || !desktopBridge.isElectron()) return;
    if (
      dvrStatus.freeDiskBytes === 0 &&
      (dvrStatus.totalDiskBytes ?? 0) === 0 &&
      dvrStatus.vaultBytesUsed === 0
    ) {
      return;
    }
    if (!vaultStorageHealth.isWarning) {
      if (backupAlertLevelRef.current !== 'none') {
        persistBackupAlertMeta(backupSnoozedUntilMs, 'none');
      }
      return;
    }
    if (Date.now() < backupSnoozedUntilMs) return;

    const targetLevel: 'warning' | 'critical' = vaultStorageHealth.isCritical
      ? 'critical'
      : 'warning';
    const shouldNotify =
      (targetLevel === 'warning' && backupAlertLevelRef.current === 'none') ||
      (targetLevel === 'critical' && backupAlertLevelRef.current !== 'critical');

    if (shouldNotify) {
      persistBackupAlertMeta(backupSnoozedUntilMs, targetLevel);
      const pctStr =
        vaultStorageHealth.lowestRemainingPct !== null
          ? `${vaultStorageHealth.lowestRemainingPct}%`
          : `<=${vaultStorageHealth.warningPct}%`;
      const sourceLabel =
        vaultStorageHealth.triggerSource === 'vault_cap'
          ? 'Vault storage cap'
          : 'Vault drive';
      const title =
        targetLevel === 'critical'
          ? `WatchPulse Critical Storage (${pctStr} left)`
          : `WatchPulse Low Storage (${pctStr} left)`;
      const body = `${sourceLabel} has ${pctStr} remaining. Open Vault -> Purge Queue to back up oldest unstarred videos to cloud & link as External VOD.`;
      void desktopBridge.showDesktopNotification(title, body);
    }
  }, [
    backupSnoozeTick,
    backupSnoozedUntilMs,
    dvrStatus,
    isLoaded,
    persistBackupAlertMeta,
    vaultStorageHealth,
  ]);

  const activeRecordingsByUsername = useMemo(() => {
    const map: Record<string, ActiveRecordingStatus> = {};
    for (const rec of dvrStatus?.active ?? []) {
      map[rec.username.toLowerCase()] = rec;
    }
    return map;
  }, [dvrStatus]);

  const allKnownTags = useMemo(() => {
    const set = new Set<string>();
    for (const model of data.models) {
      for (const tag of model.tags) {
        if (tag.trim()) set.add(tag.trim());
      }
      for (const liveTag of model.liveTags ?? []) {
        if (liveTag.trim()) set.add(liveTag.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data.models]);

  const value = useMemo<AppContextValue>(
    () => ({
      data,
      isLoaded,
      saveState,
      appInfo,
      toasts,
      canUndo: undoStack.length > 0,
      lastUndoLabel:
        undoStack.length > 0 ? undoStack[undoStack.length - 1].label : null,
      allKnownTags,
      liveRoomsByUsername,
      livePollingState,
      batchActivitySyncState,
      refreshLiveFeed,
      applyDetectedLiveRooms,
      toggleManualLiveStatus,
      clearLiveCache,
      syncModelActivity,
      syncStaleModelsActivity,
      cancelBatchActivitySync,
      markModelReviewed,
      resanitizeAllUsernames,
      resetReviewTimestamps,
      notify,
      dismissToast,
      undoLast,
      addModelsFromImport,
      addSingleModel,
      updateModel,
      moveModelToTier,
      reorderModelsInTier,
      toggleCbexplorer,
      deleteModels,
      restoreFromTrash,
      permanentlyDeleteTrashed,
      emptyTrash,
      bulkUpdateModels,
      updateInbox,
      addTier,
      updateTier,
      reorderTiers,
      deleteTier,
      updateSettings,
      setThemeMode,
      setThemePalette,
      restoreBackupData,
      loadDemoModels,
      dvrStatus,
      proxyStatus,
      activeRecordingsByUsername,
      activeVodDownloads,
      toggleModelAutoDvr,
      pauseModelAutoDvr,
      toggleModelGeoProxy,
      setModelProxyRoute,
      toggleTierAutoDvr,
      setModelPrimaryThumbnail,
      unpinModelPrimaryThumbnail,
      startManualRecording,
      stopRecording,
      toggleDvrPaused,
      addLiveBookmark,
      captureStreamSnapshot,
      startBackgroundVodDownload,
      cancelBackgroundVodDownload,
      vaultStorageHealth,
      backupSnoozedUntilMs,
      snoozeBackupReminder,
      recordModelStrike,
      removeModelStrike,
      resolveTierReview,
      updateInfo,
      isCheckingUpdates,
      checkForUpdates,
      runVaultHygieneSweep,
    }),
    [
      data,
      isLoaded,
      saveState,
      appInfo,
      toasts,
      undoStack,
      allKnownTags,
      liveRoomsByUsername,
      livePollingState,
      batchActivitySyncState,
      refreshLiveFeed,
      applyDetectedLiveRooms,
      toggleManualLiveStatus,
      clearLiveCache,
      syncModelActivity,
      syncStaleModelsActivity,
      cancelBatchActivitySync,
      markModelReviewed,
      resanitizeAllUsernames,
      resetReviewTimestamps,
      notify,
      dismissToast,
      undoLast,
      addModelsFromImport,
      addSingleModel,
      updateModel,
      moveModelToTier,
      reorderModelsInTier,
      toggleCbexplorer,
      deleteModels,
      restoreFromTrash,
      permanentlyDeleteTrashed,
      emptyTrash,
      bulkUpdateModels,
      updateInbox,
      addTier,
      updateTier,
      reorderTiers,
      deleteTier,
      updateSettings,
      setThemeMode,
      setThemePalette,
      restoreBackupData,
      loadDemoModels,
      dvrStatus,
      proxyStatus,
      activeRecordingsByUsername,
      activeVodDownloads,
      toggleModelAutoDvr,
      pauseModelAutoDvr,
      toggleModelGeoProxy,
      setModelProxyRoute,
      toggleTierAutoDvr,
      setModelPrimaryThumbnail,
      unpinModelPrimaryThumbnail,
      startManualRecording,
      stopRecording,
      toggleDvrPaused,
      addLiveBookmark,
      captureStreamSnapshot,
      startBackgroundVodDownload,
      cancelBackgroundVodDownload,
      vaultStorageHealth,
      backupSnoozedUntilMs,
      snoozeBackupReminder,
      recordModelStrike,
      removeModelStrike,
      resolveTierReview,
      updateInfo,
      isCheckingUpdates,
      checkForUpdates,
      runVaultHygieneSweep,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppStore must be used inside AppProvider');
  }
  return ctx;
}
