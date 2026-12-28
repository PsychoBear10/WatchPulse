import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  CalendarClock,
  Camera,
  CheckSquare,
  Circle,
  Clock,
  EyeOff,
  FileText,
  Globe,
  LayoutGrid,
  Lock,
  Maximize2,
  MonitorPlay,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Users,
  UserX,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { desktopBridge } from '../../services/bridge';
import { ModelRecord, PipState } from '../../types/models';
import {
  computeActivitySummary,
  getUsuallyLiveNowMeta,
  UsuallyLiveNowMeta,
} from '../../utils/activityStats';
import { resolveMediaSrc } from '../../utils/media';
import { computeModelStrikeTotals } from '../../utils/caseFileAnalytics';
import {
  buildTierOrderMap,
  compareMonitorTierPriority,
  isPublicShowStatus,
} from '../../utils/liveMonitorSort';
import {
  DEFAULT_REVIEW_SPREAD_DAYS,
  createModelReviewStatusHelper,
  formatRelativeAge,
} from '../../utils/review';
import { collectTagCounts, matchesModelQuery, modelHasTag } from '../../utils/tagSearch';
import { getTransitionDirection, runViewTransition } from '../../utils/viewTransition';
import { readPersistedViewState, usePersistedState, writePersistedViewState } from '../../utils/viewState';
import { LiveStreamPlayer } from '../common/LiveStreamPlayer';
import { ModelAvatar } from '../common/ModelAvatar';
import { SlidingPillTrack } from '../common/SlidingPillTrack';
import { DVR_PAUSE_PRESETS, formatDvrPauseRemaining } from '../../utils/dvrPause';
import { useFlipGrid } from '../../hooks/useFlipGrid';
import { useNewlyLiveIds } from '../../hooks/useNewlyLiveIds';
import {
  LiveMonitorSidebar,
  SidebarModelEntry,
  SidebarSortMode,
  SidebarTierGroup,
} from './LiveMonitorSidebar';

type MonitorLayoutMode = 'grid' | 'wall' | 'single';
type GridShowFilter = 'public' | 'online' | 'usually_now' | 'all';

interface LiveMonitorViewProps {
  selectedModelId: string | null;
  onSelectModel: (modelId: string | null) => void;
  backgroundStageEnabled?: boolean;
  onSetBackgroundStage?: (enabled: boolean) => void;
  forceStageNonce?: number;
  onConsumeForceStage?: () => void;
  onEditModel: (model: ModelRecord) => void;
  onOpenFeedSettings?: () => void;
  onOpenTierManager: () => void;
  onJumpToResortDue: () => void;
  onOpenImport: () => void;
  onOpenScheduleMatrix?: () => void;
  returnLabel?: string | null;
  onReturnBack?: () => void;
}

function getShowStatusMeta(show?: string): {
  label: string;
  badgeClass: string;
  isPublic: boolean;
} {
  const s = (show || '').toLowerCase();
  if (s === 'private') {
    return {
      label: 'PRIVATE',
      badgeClass: 'bg-amber-950/85 text-amber-200 border-amber-400/55',
      isPublic: false,
    };
  }
  if (s === 'away') {
    return {
      label: 'AWAY',
      badgeClass: 'bg-slate-950/85 text-slate-300 border-white/20',
      isPublic: false,
    };
  }
  if (s === 'hidden') {
    return {
      label: 'HIDDEN',
      badgeClass: 'bg-violet-950/85 text-violet-200 border-violet-400/55',
      isPublic: false,
    };
  }
  if (s === 'ticket' || s === 'group') {
    return {
      label: s.toUpperCase(),
      badgeClass: 'bg-fuchsia-950/85 text-fuchsia-200 border-fuchsia-400/55',
      isPublic: false,
    };
  }
  return {
    label: 'PUBLIC',
    badgeClass: 'bg-slate-950/85 text-emerald-300 border-emerald-400/50',
    isPublic: true,
  };
}

const MAX_WALL_STREAMS = 24;

interface HourlySlotCacheEntry {
  slotKey: string;
  presenceRef: unknown;
  meta: UsuallyLiveNowMeta;
}

const usuallyLiveNowSlotCache = new Map<string, HourlySlotCacheEntry>();

function getCachedUsuallyLiveNowMeta(
  model: ModelRecord,
  nowDate: Date,
  scheduleHourKey: number
): UsuallyLiveNowMeta {
  const slotKey = `${nowDate.getFullYear()}-${nowDate.getMonth()}-${nowDate.getDate()}-${scheduleHourKey}`;
  const cached = usuallyLiveNowSlotCache.get(model.id);
  if (
    cached &&
    cached.slotKey === slotKey &&
    cached.presenceRef === model.presenceHours
  ) {
    return cached.meta;
  }
  const meta = getUsuallyLiveNowMeta(model, nowDate);
  if (usuallyLiveNowSlotCache.size > 5000) {
    usuallyLiveNowSlotCache.clear();
  }
  usuallyLiveNowSlotCache.set(model.id, {
    slotKey,
    presenceRef: model.presenceHours,
    meta,
  });
  return meta;
}

export const LiveMonitorView: React.FC<LiveMonitorViewProps> = ({
  selectedModelId,
  onSelectModel,
  backgroundStageEnabled = false,
  onSetBackgroundStage,
  forceStageNonce = 0,
  onConsumeForceStage,
  onEditModel,
  onOpenTierManager,
  onJumpToResortDue,
  onOpenImport,
  onOpenScheduleMatrix,
  returnLabel,
  onReturnBack,
}) => {
  const {
    data,
    allKnownTags,
    liveRoomsByUsername,
    livePollingState,
    batchActivitySyncState,
    refreshLiveFeed,
    syncStaleModelsActivity,
    cancelBatchActivitySync,
    toggleManualLiveStatus,
    updateSettings,
    notify,
    activeRecordingsByUsername,
    startManualRecording,
    stopRecording,
    addLiveBookmark,
    captureStreamSnapshot,
    toggleModelAutoDvr,
    pauseModelAutoDvr,
    toggleModelGeoProxy,
    setModelProxyRoute,
    proxyStatus,
  } = useAppStore();

  const hoverTimerRef = useRef<number | null>(null);
  const [stageShutterNonce, setStageShutterNonce] = useState(0);
  const [proxySwitchNonce, setProxySwitchNonce] = useState(0);
  const [stageActiveProxyId, setStageActiveProxyId] = useState<string | undefined>(undefined);
  const newlyLiveIds = useNewlyLiveIds(data.models, liveRoomsByUsername);

  const [railOpen, setRailOpen] = usePersistedState('live.railOpen', true);
  useEffect(() => {
    const onTourOpenSidebar = () => setRailOpen(true);
    window.addEventListener('watchpulse:tour-open-live-sidebar', onTourOpenSidebar);
    return () => {
      window.removeEventListener('watchpulse:tour-open-live-sidebar', onTourOpenSidebar);
    };
  }, [setRailOpen]);
  const [search, setSearch] = usePersistedState('live.search', '');
  const [tierFilter, setTierFilter] = usePersistedState<string>('live.tierFilter', 'all');
  const [tagFilter, setTagFilter] = usePersistedState<string>('live.tagFilter', 'all');
  const [onlyLive, setOnlyLive] = usePersistedState('live.onlyLive', false);
  const [dueOnly, setDueOnly] = usePersistedState('live.dueOnly', false);
  const [dvrOnly, setDvrOnly] = usePersistedState('live.dvrOnly', false);
  const [sidebarSortMode, setSidebarSortMode] = usePersistedState<SidebarSortMode>(
    'live.sidebarSortMode',
    'viewers'
  );
  const [scheduleHourKey, setScheduleHourKey] = useState(() => new Date().getHours());
  const [collapsedTierIds, setCollapsedTierIds] = usePersistedState<string[]>(
    'live.collapsedTierIds',
    [],
    (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
  );
  const collapsedTiers = useMemo(() => new Set(collapsedTierIds), [collapsedTierIds]);

  const readBaseLayoutMode = (): MonitorLayoutMode => {
    const saved = readPersistedViewState<MonitorLayoutMode>('live.layoutMode', 'grid');
    return saved === 'single' ? 'grid' : saved;
  };
  const [layoutMode, setLayoutModeState] = useState<MonitorLayoutMode>(() =>
    returnLabel || backgroundStageEnabled ? 'single' : readBaseLayoutMode()
  );
  const setLayoutMode = (next: React.SetStateAction<MonitorLayoutMode>) => {
    setLayoutModeState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      if (resolved !== 'single') {
        writePersistedViewState('live.layoutMode', resolved);
      }
      return resolved;
    });
  };
  const [gridShowFilter, setGridShowFilter] = usePersistedState<GridShowFilter>(
    'live.gridShowFilter',
    'all'
  );
  const [gridCols, setGridCols] = usePersistedState<'auto' | 2 | 3 | 4 | 5>('live.gridCols', 'auto');
  const [gridMenuOpen, setGridMenuOpen] = useState(false);
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = usePersistedState(
    'live.hoverPreviewEnabled',
    true
  );
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
  const snapshotTick = 0;
  const [failedThumbs, setFailedThumbs] = useState<Record<string, string>>({});

  const [stageMuted, setStageMuted] = useState(false);
  const videoOnly = true;
  const reloadToken = 0;
  const [capturingSnapshot, setCapturingSnapshot] = useState(false);
  const [capturingWallSnapUser, setCapturingWallSnapUser] = useState<string | null>(null);
  const [pipState, setPipState] = useState<PipState>({
    isOpen: false,
    username: null,
  });

  useEffect(() => {
    void desktopBridge.getPipState().then(setPipState);
    return desktopBridge.onPipStateChanged((state) => {
      setPipState(state);
    });
  }, []);

  const handleToggleStagePip = async (
    modelUsername?: string,
    mutedOverride?: boolean
  ) => {
    const target = modelUsername || activeModel?.username;
    if (!target) return;
    try {
      const next = await desktopBridge.togglePip({
        username: target,
        muted: mutedOverride ?? stageMuted,
        videoOnly,
        embedTemplate: data.settings.urlTemplates.livePreview,
      });
      setPipState(next);
    } catch (err) {
      console.warn('[WatchPulse] Failed to toggle PiP:', err);
    }
  };

  const toggleActiveMuted = () => {
    setStageMuted((v) => !v);
  };

  const [wallIds, setWallIds] = useState<string[]>([]);
  const [pinnedModelIds, setPinnedModelIds] = useState<Set<string>>(new Set());
  const [hiddenWallIds, setHiddenWallIds] = useState<string[]>([]);
  const [wallCols, setWallCols] = useState<'auto' | 2 | 3 | 4>('auto');
  const [wallPublicOnly, setWallPublicOnly] = useState(true);
  const [showHiddenDrawer, setShowHiddenDrawer] = useState(false);
  const [mountedWallCount, setMountedWallCount] = useState(4);

  // Switch to Stage when jumping in via "Silent View" or TopNav Background Stage return pill
  useEffect(() => {
    if (returnLabel) {
      setLayoutMode('single');
    }
  }, [returnLabel, selectedModelId]);

  useEffect(() => {
    if (forceStageNonce > 0) {
      setLayoutMode('single');
      onConsumeForceStage?.();
    }
  }, [forceStageNonce, onConsumeForceStage]);

  // Auto-collapse sidebar in Watch Wall for theater-style viewing
  useEffect(() => {
    if (layoutMode === 'wall') {
      setRailOpen(false);
    }
    if (layoutMode !== 'grid') {
      setGridMenuOpen(false);
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
      }
      setHoveredModelId(null);
    }
  }, [layoutMode]);

  // Clear stale thumbnail error locks on poll ticks or model thumbnail changes
  const modelThumbsSig = useMemo(
    () => data.models.map((m) => `${m.id}:${m.thumbnail}`).join('|'),
    [data.models]
  );

  useEffect(() => {
    setFailedThumbs({});
  }, [snapshotTick, livePollingState.lastPolledAt, modelThumbsSig]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      const hr = new Date().getHours();
      setScheduleHourKey((prev) => (prev === hr ? prev : hr));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const tierMap = useMemo(() => {
    const map = new Map<string, (typeof sortedTiers)[number]>();
    for (const t of sortedTiers) map.set(t.id, t);
    return map;
  }, [sortedTiers]);

  const tierOrderMap = useMemo(
    () => buildTierOrderMap(sortedTiers),
    [sortedTiers]
  );

  const reviewHelper = useMemo(
    () =>
      createModelReviewStatusHelper(
        data.models,
        data.tiers,
        data.settings.defaultReviewCadenceDays,
        data.settings.staleOfflineDays,
        Date.now(),
        data.settings.reviewSpreadDays ?? DEFAULT_REVIEW_SPREAD_DAYS,
        liveRoomsByUsername
      ),
    [
      data.models,
      data.tiers,
      data.settings.defaultReviewCadenceDays,
      data.settings.staleOfflineDays,
      data.settings.reviewSpreadDays,
      liveRoomsByUsername,
    ]
  );

  // Memoize getUsuallyLiveNowMeta calculation using an hourly slot cache
  // so live feed updates (which run every few seconds) do not re-run heavy presence analysis
  const usuallyNowMetaMap = useMemo(() => {
    const nowDate = new Date();
    const map = new Map<string, UsuallyLiveNowMeta>();
    for (const model of data.models) {
      map.set(
        model.id,
        getCachedUsuallyLiveNowMeta(model, nowDate, scheduleHourKey)
      );
    }
    return map;
  }, [data.models, scheduleHourKey]);

  useEffect(() => {
    if (tagFilter !== 'all' && !allKnownTags.includes(tagFilter)) {
      setTagFilter('all');
    }
  }, [allKnownTags, tagFilter]);

  const tagStats = useMemo(() => collectTagCounts(data.models), [data.models]);

  const enrichedModels = useMemo<SidebarModelEntry[]>(() => {
    return data.models.map((model) => {
      const live = liveRoomsByUsername[model.username.toLowerCase()];
      const review = reviewHelper.getStatus(model, Boolean(live));
      const usuallyNow =
        usuallyNowMetaMap.get(model.id) ||
        getCachedUsuallyLiveNowMeta(model, new Date(), scheduleHourKey);
      const tracked30dHours = computeActivitySummary(model).tracked30DayHours;
      const tierAutoDvr = Boolean(tierMap.get(model.tierId)?.autoDvr);
      const isAutoDvr = Boolean(model.autoDvr || tierAutoDvr);
      return {
        model,
        live,
        isDue: review.isDueForReview,
        review,
        usuallyNow,
        tracked30dHours,
        isAutoDvr,
      };
    });
  }, [data.models, liveRoomsByUsername, reviewHelper, scheduleHourKey, tierMap, usuallyNowMetaMap]);

  const enrichedModelsById = useMemo(() => {
    const map = new Map<string, SidebarModelEntry>();
    for (const item of enrichedModels) {
      map.set(item.model.id, item);
    }
    return map;
  }, [enrichedModels]);

  const liveCountByTier = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of enrichedModels) {
      if (item.live) {
        map.set(item.model.tierId, (map.get(item.model.tierId) ?? 0) + 1);
      }
    }
    return map;
  }, [enrichedModels]);

  const totalDvrCount = useMemo(
    () => enrichedModels.filter((item) => item.isAutoDvr).length,
    [enrichedModels]
  );

  const totalLiveCount = useMemo(
    () => enrichedModels.filter((item) => Boolean(item.live)).length,
    [enrichedModels]
  );

  const totalPublicLiveCount = useMemo(
    () =>
      enrichedModels.filter(
        (item) =>
          item.live && getShowStatusMeta(item.live.currentShow).isPublic
      ).length,
    [enrichedModels]
  );

  const totalDueCount = useMemo(
    () => enrichedModels.filter((item) => item.isDue).length,
    [enrichedModels]
  );

  const totalUsuallyNowCount = useMemo(
    () => enrichedModels.filter((item) => item.usuallyNow.isUsuallyLiveNow).length,
    [enrichedModels]
  );

  const unsyncedScheduleCount = useMemo(
    () => data.models.filter((m) => !m.activitySyncedAt).length,
    [data.models]
  );

  // Auto-enable Live-only filtering in sidebar and Public-live filter in Grid once live data arrives
  const didAutoFilterLiveRef = useRef(false);
  useEffect(() => {
    if (totalLiveCount > 0 && !didAutoFilterLiveRef.current) {
      didAutoFilterLiveRef.current = true;
      setOnlyLive(true);
      setGridShowFilter(totalPublicLiveCount > 0 ? 'public' : 'online');
    } else if (totalLiveCount === 0 && didAutoFilterLiveRef.current) {
      didAutoFilterLiveRef.current = false;
      setGridShowFilter('all');
    }
  }, [totalLiveCount, totalPublicLiveCount]);

  // Group filtered models strictly per Watchlist / Tier for the sidebar
  const groupedByWatchlist = useMemo<SidebarTierGroup[]>(() => {
    const defs: Array<{
      id: string;
      name: string;
      color: string;
    }> = [
      ...sortedTiers.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
      })),
      {
        id: 'inbox',
        name: data.inbox.name,
        color: data.inbox.color,
      },
    ];

    const groups: SidebarTierGroup[] = [];

    for (const def of defs) {
      if (tierFilter !== 'all' && tierFilter !== def.id) continue;

      const allInTier = enrichedModels.filter(
        (item) => item.model.tierId === def.id
      );
      const liveInTier = allInTier.filter((item) => Boolean(item.live)).length;

      const filteredItems = allInTier
        .filter((item) => {
          if (onlyLive && !item.live) return false;
          if (dueOnly && !item.isDue) return false;
          if (dvrOnly && !item.isAutoDvr) return false;
          if (!modelHasTag(item.model, tagFilter)) return false;
          return matchesModelQuery(item.model, search, [item.live?.roomSubject]);
        })
        .sort((a, b) => {
          if (Boolean(a.live) !== Boolean(b.live)) return a.live ? -1 : 1;
          if (sidebarSortMode === 'hours') {
            if (b.tracked30dHours !== a.tracked30dHours) {
              return b.tracked30dHours - a.tracked30dHours;
            }
          } else if (sidebarSortMode === 'name') {
            return (a.model.displayName || a.model.username).localeCompare(
              b.model.displayName || b.model.username
            );
          } else if (a.live && b.live && b.live.numUsers !== a.live.numUsers) {
            return b.live.numUsers - a.live.numUsers;
          }
          return a.model.order - b.model.order;
        });

      if (
        filteredItems.length === 0 &&
        (onlyLive || dueOnly || dvrOnly || tagFilter !== 'all' || search.trim().length > 0)
      ) {
        continue;
      }

      groups.push({
        id: def.id,
        name: def.name,
        color: def.color,
        items: filteredItems,
        liveCount: liveInTier,
        totalCount: allInTier.length,
      });
    }

    return groups;
  }, [
    data.inbox,
    dueOnly,
    dvrOnly,
    enrichedModels,
    onlyLive,
    search,
    sidebarSortMode,
    sortedTiers,
    tagFilter,
    tierFilter,
  ]);

  const flatVisibleModels = useMemo(
    () => groupedByWatchlist.flatMap((g) => g.items.map((item) => item.model)),
    [groupedByWatchlist]
  );

  // Watchlist Grid cards (left-panel search/tag/tier filters + top show filter)
  const gridCards = useMemo(() => {
    return enrichedModels
      .filter((item) => {
        if (tierFilter !== 'all' && item.model.tierId !== tierFilter) {
          return false;
        }
        if (dueOnly && !item.isDue) return false;
        if (dvrOnly && !item.isAutoDvr) return false;
        if (!modelHasTag(item.model, tagFilter)) return false;
        if (gridShowFilter === 'public') {
          if (!item.live || !getShowStatusMeta(item.live.currentShow).isPublic) {
            return false;
          }
        } else if (gridShowFilter === 'online') {
          if (!item.live) return false;
        } else if (gridShowFilter === 'usually_now') {
          if (!item.usuallyNow.isUsuallyLiveNow) return false;
        }
        return matchesModelQuery(item.model, search, [item.live?.roomSubject]);
      })
      .sort((a, b) =>
        compareMonitorTierPriority(
          {
            model: a.model,
            live: a.live,
            usuallyNowScore: a.usuallyNow.scoreMinutes,
          },
          {
            model: b.model,
            live: b.live,
            usuallyNowScore: b.usuallyNow.scoreMinutes,
          },
          tierOrderMap,
          { prioritizeUsuallyNowScore: gridShowFilter === 'usually_now' }
        )
      );
  }, [dueOnly, dvrOnly, enrichedModels, gridShowFilter, search, tagFilter, tierFilter, tierOrderMap]);

  const firstLiveGridId = useMemo(
    () => gridCards.find((c) => Boolean(c.live))?.model.id ?? null,
    [gridCards]
  );

  const activeModel = useMemo(() => {
    if (selectedModelId) {
      const found = data.models.find((m) => m.id === selectedModelId);
      if (found) return found;
    }
    return flatVisibleModels[0] ?? data.models[0] ?? null;
  }, [data.models, flatVisibleModels, selectedModelId]);

  useEffect(() => {
    if (!selectedModelId && activeModel) {
      onSelectModel(activeModel.id);
    }
  }, [activeModel, onSelectModel, selectedModelId]);

  const hiddenWallSet = useMemo(() => new Set(hiddenWallIds), [hiddenWallIds]);

  const allOnlineModels = useMemo(() => {
    return enrichedModels
      .filter((item) => Boolean(item.live))
      .sort((a, b) =>
        compareMonitorTierPriority(
          { model: a.model, live: a.live },
          { model: b.model, live: b.live },
          tierOrderMap
        )
      )
      .map((item) => item.model);
  }, [enrichedModels, tierOrderMap]);

  const wallEligibleOnlineModels = useMemo(() => {
    if (!wallPublicOnly) return allOnlineModels;
    return allOnlineModels.filter((m) =>
      isPublicShowStatus(liveRoomsByUsername[m.username.toLowerCase()]?.currentShow)
    );
  }, [allOnlineModels, liveRoomsByUsername, wallPublicOnly]);

  const unhiddenOnlineModels = useMemo(
    () => wallEligibleOnlineModels.filter((m) => !hiddenWallSet.has(m.id)),
    [wallEligibleOnlineModels, hiddenWallSet]
  );

  const hiddenOnlineModels = useMemo(
    () => allOnlineModels.filter((m) => hiddenWallSet.has(m.id)),
    [allOnlineModels, hiddenWallSet]
  );

  const scopedOnlineModels = useMemo(() => {
    if (tierFilter === 'all') return unhiddenOnlineModels;
    return unhiddenOnlineModels.filter((m) => m.tierId === tierFilter);
  }, [tierFilter, unhiddenOnlineModels]);

  const fillWallCount = useMemo(() => {
    let count = 0;
    for (const { model, live } of gridCards) {
      if (!live) continue;
      if (wallPublicOnly && !getShowStatusMeta(live.currentShow).isPublic) continue;
      if (hiddenWallSet.has(model.id)) continue;
      count += 1;
    }
    return count;
  }, [gridCards, hiddenWallSet, wallPublicOnly]);

  const wallModels = useMemo(() => {
    const byId = new Map(data.models.map((m) => [m.id, m]));
    return wallIds
      .map((id) => byId.get(id))
      .filter((m): m is ModelRecord => Boolean(m))
      .sort((a, b) =>
        compareMonitorTierPriority(
          {
            model: a,
            live: liveRoomsByUsername[a.username.toLowerCase()],
          },
          {
            model: b,
            live: liveRoomsByUsername[b.username.toLowerCase()],
          },
          tierOrderMap
        )
      );
  }, [data.models, liveRoomsByUsername, tierOrderMap, wallIds]);

  const offlineOnWallCount = useMemo(
    () =>
      wallModels.filter(
        (m) => !liveRoomsByUsername[m.username.toLowerCase()]
      ).length,
    [liveRoomsByUsername, wallModels]
  );

  // Stagger Watch Wall player mounts (3 tiles per 160ms) to avoid 24-stream IPC/Hls worker stampede
  useEffect(() => {
    if (layoutMode !== 'wall') {
      setMountedWallCount(4);
      return;
    }
    if (wallModels.length <= mountedWallCount) return;
    const timer = window.setInterval(() => {
      setMountedWallCount((prev) => {
        if (prev >= wallModels.length) {
          window.clearInterval(timer);
          return prev;
        }
        return Math.min(wallModels.length, prev + 3);
      });
    }, 160);
    return () => window.clearInterval(timer);
  }, [layoutMode, mountedWallCount, wallModels.length]);

  const togglePin = (modelId: string) => {
    setHiddenWallIds((prev) => prev.filter((id) => id !== modelId));
    const alreadyOnWall = wallIds.includes(modelId);
    const alreadyPinned = pinnedModelIds.has(modelId);
    if (!alreadyOnWall && wallIds.length >= MAX_WALL_STREAMS) {
      notify(
        `Watch Wall is at capacity (${MAX_WALL_STREAMS} streams) to protect GPU decoders.`,
        'warning'
      );
      return;
    }
    setPinnedModelIds((prev) => {
      const next = new Set(prev);
      if (alreadyPinned || alreadyOnWall) {
        next.delete(modelId);
      } else {
        next.add(modelId);
      }
      return next;
    });
    setWallIds((prev) =>
      prev.includes(modelId)
        ? prev.filter((id) => id !== modelId)
        : prev.length >= MAX_WALL_STREAMS
          ? prev
          : [...prev, modelId]
    );
  };

  const pullOnlineToWall = (
    candidates: ModelRecord[],
    label: string,
    respectHidden = true
  ) => {
    const seen = new Set<string>();
    const onlineOnly: ModelRecord[] = [];
    let skippedNonPublic = 0;

    for (const model of candidates) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      const room = liveRoomsByUsername[model.username.toLowerCase()];
      if (!room) continue;
      if (wallPublicOnly && !getShowStatusMeta(room.currentShow).isPublic) {
        skippedNonPublic += 1;
        continue;
      }
      if (respectHidden && hiddenWallSet.has(model.id)) continue;
      onlineOnly.push(model);
    }

    onlineOnly.sort((a, b) =>
      compareMonitorTierPriority(
        { model: a, live: liveRoomsByUsername[a.username.toLowerCase()] },
        { model: b, live: liveRoomsByUsername[b.username.toLowerCase()] },
        tierOrderMap
      )
    );

    if (onlineOnly.length === 0) {
      if (skippedNonPublic > 0 && wallPublicOnly) {
        notify(
          `No public watchable streams in ${label} (${skippedNonPublic} online in private/away — switch Wall filter to "All Live" if needed).`,
          'info'
        );
      } else if (respectHidden && hiddenOnlineModels.length > 0) {
        notify(
          `All online models in ${label} are hidden. Click "Re-add All Active" to restore them.`,
          'info'
        );
      } else {
        notify(
          `No online models found in ${label}. Click Sync Live to refresh online rooms.`,
          'info'
        );
      }
      return;
    }

    onSetBackgroundStage?.(false);
    if (onlineOnly.length > MAX_WALL_STREAMS) {
      const capped = onlineOnly.slice(0, MAX_WALL_STREAMS);
      setWallIds(capped.map((m) => m.id));
      setLayoutMode('wall');
      notify(
        `Loaded top ${MAX_WALL_STREAMS} online model(s) from ${label} into Watch Wall (safety cap of ${MAX_WALL_STREAMS} enforced to protect GPU decoders).`,
        'info'
      );
      return;
    }

    setWallIds(onlineOnly.map((m) => m.id));
    setLayoutMode('wall');
    notify(
      `Loaded ${onlineOnly.length} online model(s) from ${label} into Watch Wall.`,
      'success'
    );
  };

  const hideFromWall = (model: ModelRecord) => {
    setPinnedModelIds((prev) => {
      if (!prev.has(model.id)) return prev;
      const next = new Set(prev);
      next.delete(model.id);
      return next;
    });
    setWallIds((prev) => prev.filter((id) => id !== model.id));
    setHiddenWallIds((prev) =>
      prev.includes(model.id) ? prev : [...prev, model.id]
    );
  };

  const unhideToWall = (modelId: string) => {
    if (!wallIds.includes(modelId) && wallIds.length >= MAX_WALL_STREAMS) {
      notify(
        `Watch Wall is at capacity (${MAX_WALL_STREAMS} streams) to protect GPU decoders.`,
        'warning'
      );
      return;
    }
    setHiddenWallIds((prev) => prev.filter((id) => id !== modelId));
    setWallIds((prev) =>
      prev.includes(modelId) || prev.length >= MAX_WALL_STREAMS
        ? prev
        : [...prev, modelId]
    );
  };

  const readdAllActiveToWall = () => {
    setHiddenWallIds([]);
    setShowHiddenDrawer(false);
    if (wallEligibleOnlineModels.length === 0) {
      notify(
        allOnlineModels.length > 0 && wallPublicOnly
          ? `No public cams online right now (${allOnlineModels.length} in private/away). Switch Wall filter to "All Live" to show them.`
          : 'No active online models detected right now. Click Sync Live to refresh online rooms.',
        'info'
      );
      return;
    }
    onSetBackgroundStage?.(false);
    if (wallEligibleOnlineModels.length > MAX_WALL_STREAMS) {
      const capped = wallEligibleOnlineModels.slice(0, MAX_WALL_STREAMS);
      setWallIds(capped.map((m) => m.id));
      setLayoutMode('wall');
      notify(
        `Added top ${MAX_WALL_STREAMS} active streams to Watch Wall (safety cap of ${MAX_WALL_STREAMS} enforced to protect GPU video decoders).`,
        'info'
      );
      return;
    }
    setWallIds(wallEligibleOnlineModels.map((m) => m.id));
    setLayoutMode('wall');
    notify(
      `Re-added all ${wallEligibleOnlineModels.length} active online model(s) onto Watch Wall.`,
      'success'
    );
  };

  // Prune deleted model IDs from Wall selections, pins, and hidden drawer
  useEffect(() => {
    const validIds = new Set(data.models.map((m) => m.id));
    setWallIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    setHiddenWallIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    setPinnedModelIds((prev) => {
      let changed = false;
      for (const id of prev) {
        if (!validIds.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
      }
      return next;
    });
  }, [data.models]);

  const dropOfflineFromWall = () => {
    setWallIds((prev) =>
      prev.filter((id) => {
        const m = data.models.find((x) => x.id === id);
        if (!m) return false;
        if (pinnedModelIds.has(id)) return true;
        const room = liveRoomsByUsername[m.username.toLowerCase()];
        if (!room) return false;
        return !wallPublicOnly || getShowStatusMeta(room.currentShow).isPublic;
      })
    );
  };

  // Auto-drop offline / non-public models from Watch Wall when enabled in settings or toolbar.
  // Preserves user-pinned existing models so models that flicker offline temporarily are restored when back online.
  useEffect(() => {
    if (!data.settings.autoDropOfflineStreams) return;
    if (wallIds.length === 0) return;
    // Guard against startup before live rooms have loaded
    if (!livePollingState.lastPolledAt && Object.keys(liveRoomsByUsername).length === 0) return;

    setWallIds((prev) => {
      const liveOnly = prev.filter((id) => {
        const m = data.models.find((x) => x.id === id);
        if (!m) return false;
        if (pinnedModelIds.has(id)) return true;
        const room = liveRoomsByUsername[m.username.toLowerCase()];
        if (!room) return false;
        return !wallPublicOnly || getShowStatusMeta(room.currentShow).isPublic;
      });
      return liveOnly.length === prev.length ? prev : liveOnly;
    });
  }, [
    data.models,
    data.settings.autoDropOfflineStreams,
    livePollingState.lastPolledAt,
    liveRoomsByUsername,
    pinnedModelIds,
    wallIds.length,
    wallPublicOnly,
  ]);

  // Restore user-pinned models to Watch Wall as soon as they come back online
  useEffect(() => {
    if (pinnedModelIds.size === 0) return;
    if (!livePollingState.lastPolledAt && Object.keys(liveRoomsByUsername).length === 0) return;

    setWallIds((prev) => {
      if (prev.length >= MAX_WALL_STREAMS) return prev;
      const slotsLeft = MAX_WALL_STREAMS - prev.length;
      const toRestore: string[] = [];
      for (const pinnedId of pinnedModelIds) {
        if (toRestore.length >= slotsLeft) break;
        if (prev.includes(pinnedId) || hiddenWallIds.includes(pinnedId)) continue;
        const m = data.models.find((x) => x.id === pinnedId);
        if (m && liveRoomsByUsername[m.username.toLowerCase()]) {
          toRestore.push(pinnedId);
        }
      }
      return toRestore.length > 0 ? [...prev, ...toRestore] : prev;
    });
  }, [data.models, hiddenWallIds, livePollingState.lastPolledAt, liveRoomsByUsername, pinnedModelIds]);

  const handleCardHoverStart = (modelId: string, canPreview: boolean) => {
    if (!hoverPreviewEnabled || !canPreview) return;
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverTimerRef.current = window.setTimeout(() => {
      setHoveredModelId(modelId);
    }, 450);
  };

  const handleCardHoverEnd = (modelId: string) => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoveredModelId((prev) => (prev === modelId ? null : prev));
  };

  const stepVisibleModel = (delta: -1 | 1) => {
    const navList =
      gridCards.length > 0
        ? gridCards.map((c) => c.model)
        : flatVisibleModels;
    if (navList.length === 0) return;
    const idx = activeModel
      ? navList.findIndex((m) => m.id === activeModel.id)
      : delta > 0
        ? -1
        : 0;
    const next = navList[(idx + delta + navList.length) % navList.length];
    if (next) {
      onSelectModel(next.id);
      setLayoutMode('single');
    }
  };

  const feedConfigured =
    !data.settings.liveFeed.endpointTemplate.includes('{wm}') ||
    Boolean(data.settings.liveFeed.affiliateWm.trim());

  const activeTier = activeModel ? tierMap.get(activeModel.tierId) : undefined;
  const activeTierColor = activeTier?.color ?? data.inbox.color;
  const activeLiveInfo = activeModel
    ? liveRoomsByUsername[activeModel.username.toLowerCase()]
    : undefined;
  const liveGridFlipSig = useMemo(
    () => `${layoutMode}:${gridShowFilter}:${gridCols}:${gridCards.map((c) => c.model.id).join(',')}`,
    [layoutMode, gridShowFilter, gridCols, gridCards]
  );
  const liveGridRef = useFlipGrid<HTMLDivElement>(liveGridFlipSig);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-transparent">
      {/* Left Watchlist-Grouped Sidebar — Smooth Slide & Width Expansion */}
      <div
        aria-hidden={!railOpen}
        className={`shrink-0 flex min-h-0 overflow-hidden transition-[max-width,opacity,transform] duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          railOpen
            ? 'max-w-[340px] opacity-100 translate-x-0 pointer-events-auto'
            : 'max-w-0 opacity-0 -translate-x-12 pointer-events-none'
        }`}
      >
        <LiveMonitorSidebar
          totalModelsCount={data.models.length}
          totalLiveCount={totalLiveCount}
          totalDueCount={totalDueCount}
          totalDvrCount={totalDvrCount}
          onlyLive={onlyLive}
          onSetOnlyLive={setOnlyLive}
          dueOnly={dueOnly}
          onToggleDueOnly={() => setDueOnly((v) => !v)}
          dvrOnly={dvrOnly}
          onToggleDvrOnly={() => setDvrOnly((v) => !v)}
          sortMode={sidebarSortMode}
          onCycleSortMode={() =>
            setSidebarSortMode((prev) =>
              prev === 'viewers' ? 'hours' : prev === 'hours' ? 'name' : 'viewers'
            )
          }
          search={search}
          onSearchChange={setSearch}
          tierFilter={tierFilter}
          onTierFilterChange={setTierFilter}
          tagFilter={tagFilter}
          onTagFilterChange={setTagFilter}
          tagStats={tagStats}
          sortedTiers={sortedTiers}
          inboxName={data.inbox.name}
          liveCountByTier={liveCountByTier}
          groupedByWatchlist={groupedByWatchlist}
          activeRecordingsByUsername={activeRecordingsByUsername}
          enrichedModelsById={enrichedModelsById}
          collapsedTiers={collapsedTiers}
          onToggleCollapseTier={(groupId) =>
            setCollapsedTierIds((prev) =>
              prev.includes(groupId)
                ? prev.filter((id) => id !== groupId)
                : [...prev, groupId]
            )
          }
          onToggleCollapseAll={() => {
            const visibleIds = groupedByWatchlist.map((g) => g.id);
            const allCollapsed =
              visibleIds.length > 0 && visibleIds.every((id) => collapsedTiers.has(id));
            setCollapsedTierIds(allCollapsed ? [] : visibleIds);
          }}
          activeModelId={activeModel?.id ?? null}
          layoutMode={layoutMode}
          pinnedModelIds={pinnedModelIds}
          wallIds={wallIds}
          pipState={pipState}
          livePollingLoading={livePollingState.loading}
          onRefreshLiveFeed={() => void refreshLiveFeed(true)}
          onOpenTierManager={onOpenTierManager}
          onHideRail={() => setRailOpen(false)}
          onOpenImport={onOpenImport}
          onSelectModelToStage={(modelId) => {
            const subOrder = { grid: 0, wall: 1, single: 2 } as const;
            runViewTransition(
              () => {
                onSelectModel(modelId);
                setLayoutMode('single');
              },
              {
                scope: 'sub',
                direction: getTransitionDirection(subOrder[layoutMode], subOrder.single),
              }
            );
          }}
          onTogglePin={togglePin}
          onOpenPip={(username) => void handleToggleStagePip(username, false)}
          onEditModel={onEditModel}
          onPullOnlineToWall={pullOnlineToWall}
          onJumpToResortDue={onJumpToResortDue}
          onResetAllFilters={() => {
            setOnlyLive(false);
            setDueOnly(false);
            setDvrOnly(false);
            setTierFilter('all');
            setTagFilter('all');
            setSearch('');
          }}
        />
      </div>

      {/* Main Content Area */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 bg-transparent relative z-[1]">
        {/* Top WatchPulse Control Strip */}
        {/* Top Bar: Uniform Row 1 (Nav + Sync) + Uniform Row 2 (Stage Controls when in Stage) */}
        <div className="liquid-glass-header relative z-10 shrink-0 transition-colors">
          <div className="px-4 py-2 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setRailOpen((v) => !v)}
                title={
                  railOpen ? 'Hide Watchlist sidebar' : 'Show Watchlist sidebar'
                }
                className="p-1.5 rounded-xl text-slate-200 hover:text-white bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 transition-all shadow-sm active:scale-95"
              >
                {railOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>

              {returnLabel && onReturnBack && (
                <button
                  type="button"
                  onClick={onReturnBack}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border border-white/15 shadow-sm transition-all active:scale-95"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {returnLabel}
                </button>
              )}

              {/* Mode Tabs: Grid | Wall | Stage */}
              <SlidingPillTrack
                activeKey={`${layoutMode}:${wallModels.length}`}
                dataTour="live-layout-tabs"
                className="flex items-center p-0.5 rounded-xl liquid-segmented-pill text-xs gap-0.5 shadow-sm"
                pillClassName="rounded-lg bg-indigo-600 shadow-sm border border-indigo-400/40 shadow-indigo-600/20"
              >
                <button
                  type="button"
                  data-pill-active={layoutMode === 'grid' ? 'true' : undefined}
                  onClick={() => {
                    const subOrder = { grid: 0, wall: 1, single: 2 } as const;
                    runViewTransition(
                      () => {
                        setLayoutMode('grid');
                        onSetBackgroundStage?.(false);
                      },
                      {
                        scope: 'sub',
                        direction: getTransitionDirection(subOrder[layoutMode], subOrder.grid),
                      }
                    );
                  }}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-transparent transition-colors ${
                    layoutMode === 'grid'
                      ? 'text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  data-pill-active={layoutMode === 'wall' ? 'true' : undefined}
                  onClick={() => {
                    const subOrder = { grid: 0, wall: 1, single: 2 } as const;
                    runViewTransition(
                      () => {
                        setLayoutMode('wall');
                        onSetBackgroundStage?.(false);
                      },
                      {
                        scope: 'sub',
                        direction: getTransitionDirection(subOrder[layoutMode], subOrder.wall),
                      }
                    );
                  }}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-transparent transition-colors ${
                    layoutMode === 'wall'
                      ? 'text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Wall ({wallModels.length})</span>
                </button>
                <button
                  type="button"
                  data-pill-active={layoutMode === 'single' ? 'true' : undefined}
                  onClick={() => {
                    const subOrder = { grid: 0, wall: 1, single: 2 } as const;
                    runViewTransition(
                      () => {
                        setLayoutMode('single');
                      },
                      {
                        scope: 'sub',
                        direction: getTransitionDirection(subOrder[layoutMode], subOrder.single),
                      }
                    );
                  }}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-transparent transition-colors ${
                    layoutMode === 'single'
                      ? 'text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                  }`}
                >
                  <MonitorPlay className="w-3.5 h-3.5" />
                  <span>Stage</span>
                </button>
              </SlidingPillTrack>

              {onOpenScheduleMatrix && (
                <button
                  type="button"
                  onClick={onOpenScheduleMatrix}
                  title="Watchlist Peak Hours Schedule Matrix"
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-semibold text-slate-200 hover:text-white shadow-sm transition-all active:scale-[0.98]"
                >
                  <CalendarClock className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>Schedule</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {layoutMode === 'single' && activeModel && (gridCards.length > 1 || flatVisibleModels.length > 1) && (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => stepVisibleModel(-1)}
                    title="Jump to previous model"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border border-white/15 shadow-sm transition-all"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => stepVisibleModel(1)}
                    title="Jump to next model"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border border-white/15 shadow-sm transition-all"
                  >
                    Next
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {feedConfigured && (
                <button
                  type="button"
                  onClick={() => void refreshLiveFeed(true)}
                  disabled={livePollingState.loading}
                  title="Sync live online models across all watchlists"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 shadow-sm shadow-emerald-500/10 transition-all active:scale-95 disabled:opacity-50"
                >
                  <Radio
                    className={`w-3.5 h-3.5 text-emerald-400 ${
                      livePollingState.loading ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Sync</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2 (Uniform Stage Action Strip — identical layout regardless of username length) */}
          {layoutMode === 'single' && activeModel && (() => {
            const isActLive = Boolean(liveRoomsByUsername[activeModel.username.toLowerCase()]);
            const actReview = reviewHelper.getStatus(activeModel, isActLive);
            const activeRec = activeRecordingsByUsername[activeModel.username.toLowerCase()];
            return (
              <div className="px-4 py-1.5 border-t border-white/[0.07] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeTierColor }}
                  />
                  <span className="text-xs font-semibold text-white truncate max-w-[160px]">
                    {activeModel.displayName || activeModel.username}
                  </span>
                  <span className="text-[11px] font-mono text-indigo-300/80 hidden sm:inline truncate max-w-[150px]">
                    @{activeModel.username}
                  </span>
                  {!isActLive && actReview.offlineBadge === 'red' && (
                    <span
                      title={`Offline for ${actReview.daysOffline ?? 30}+ days (over 1 month)`}
                      className="px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 bg-rose-500/20 text-rose-200 border-rose-400/35"
                    >
                      {actReview.offlineBadgeLabel}
                    </span>
                  )}
                  {!isActLive && actReview.offlineBadge === 'pink' && (
                    <span
                      title={`Offline for ${actReview.daysOffline ?? 14} days (over 2 weeks)`}
                      className="px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 bg-pink-500/20 text-pink-200 border-pink-400/35"
                    >
                      {actReview.offlineBadgeLabel}
                    </span>
                  )}
                  <span className="text-[10px] text-slate-400 hidden lg:inline shrink-0">
                    ·{' '}
                    {formatRelativeAge(
                      activeModel.lastReviewedAt || activeModel.updatedAt
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={toggleActiveMuted}
                    title={stageMuted ? 'Unmute Stage audio' : 'Mute Stage audio'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border transition-all shadow-sm ${
                      stageMuted
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                    }`}
                  >
                    {stageMuted ? (
                      <VolumeX className="w-3.5 h-3.5" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {stageMuted ? 'Muted' : 'Audio'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleStagePip(activeModel.username)}
                    title={
                      pipState.isOpen &&
                      pipState.mode !== 'video' &&
                      pipState.username === activeModel.username.toLowerCase()
                        ? 'Stream is currently floating in Picture-in-Picture window. Click to close PiP and bring back to Stage.'
                        : 'Picture-in-Picture — float this model\'s live stream above other apps and windows'
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border transition-all active:scale-95 shadow-sm ${
                      pipState.isOpen &&
                      pipState.mode !== 'video' &&
                      pipState.username === activeModel.username.toLowerCase()
                        ? 'bg-indigo-600 text-white border-indigo-400 ring-2 ring-indigo-400/50 shadow-glow'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border-white/15'
                    }`}
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5 text-indigo-300" />
                    <span>
                      {pipState.isOpen &&
                      pipState.mode !== 'video' &&
                      pipState.username === activeModel.username.toLowerCase()
                        ? 'In PiP'
                        : 'PiP'}
                    </span>
                  </button>

                  {onSetBackgroundStage && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !backgroundStageEnabled;
                        if (next && stageMuted) {
                          setStageMuted(false);
                        }
                        onSetBackgroundStage(next);
                      }}
                      title={
                        backgroundStageEnabled
                          ? 'Background Stage ON: stream & audio keep running across Home, Triage, and Vault. Click to turn off.'
                          : 'Keep Stage stream & audio active in the background while browsing other tabs'
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border transition-all active:scale-95 shadow-sm ${
                        backgroundStageEnabled
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/55 ring-1 ring-cyan-400/40 shadow-[0_0_12px_rgba(6,182,212,0.28)]'
                          : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border-white/15'
                      }`}
                    >
                      <Volume2
                        className={`w-3.5 h-3.5 ${
                          backgroundStageEnabled ? 'text-cyan-300 animate-pulse' : 'text-cyan-300'
                        }`}
                      />
                      <span>{backgroundStageEnabled ? 'Bg Active' : 'Keep in Bg'}</span>
                    </button>
                  )}

                  {desktopBridge.isElectron() && (
                    <>
                      <button
                        type="button"
                        disabled={capturingSnapshot}
                        onClick={async () => {
                          if (!activeModel || capturingSnapshot) return;
                          setCapturingSnapshot(true);
                          setStageShutterNonce((n) => n + 1);
                          try {
                            await captureStreamSnapshot(activeModel.username);
                          } finally {
                            setCapturingSnapshot(false);
                          }
                        }}
                        title="Capture instant Snapshot from live stream into Vault"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-white/[0.06] hover:bg-emerald-500/20 text-slate-200 hover:text-emerald-200 border border-white/15 transition-all active:scale-95 disabled:opacity-50"
                      >
                        <Camera
                          key={`snap-cam-${stageShutterNonce}`}
                          className={`w-3.5 h-3.5 text-emerald-300 ${
                            capturingSnapshot
                              ? 'animate-pulse'
                              : stageShutterNonce > 0
                                ? 'animate-shutter-bounce'
                                : ''
                          }`}
                        />
                        <span>{capturingSnapshot ? 'Saving...' : 'Snap'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          activeRec
                            ? void stopRecording(activeModel.username)
                            : void startManualRecording(activeModel.username)
                        }
                        title={
                          activeRec
                            ? 'Recording Audio + Video in background. Click to stop and finalize MP4.'
                            : 'Record stream now (Audio + Video -> .mp4 in Vault)'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                          activeRec
                            ? 'bg-rose-600/90 text-white border-rose-400 shadow-[0_0_12px_rgba(244,63,94,0.45)]'
                            : 'bg-white/[0.06] hover:bg-rose-500/20 text-slate-200 hover:text-rose-200 border-white/15'
                        }`}
                      >
                        <Circle
                          className={`w-3 h-3 ${
                            activeRec
                              ? 'fill-white text-white animate-pulse'
                              : 'fill-rose-400 text-rose-400'
                          }`}
                        />
                        <span>
                          {activeRec
                            ? `Stop (${Math.floor(activeRec.durationSec / 60)}m ${activeRec.durationSec % 60}s)`
                            : 'Rec'}
                        </span>
                      </button>

                      {activeRec && (
                        <button
                          type="button"
                          onClick={() =>
                            void addLiveBookmark(activeModel.username, 'Stage Bookmark')
                          }
                          title="Pin timestamped chapter bookmark on this live recording"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200"
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          <span>Mark</span>
                        </button>
                      )}

                      {(() => {
                        const activeTierObj = tierMap.get(activeModel.tierId);
                        const tierAutoDvr = Boolean(activeTierObj?.autoDvr);
                        const effectiveDvr = Boolean(activeModel.autoDvr || tierAutoDvr);
                        const stagePauseLabel = formatDvrPauseRemaining(
                          activeModel.autoDvrPausedUntil
                        );
                        const stagePaused = Boolean(stagePauseLabel);
                        return (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (stagePaused) {
                                  pauseModelAutoDvr(activeModel.id, null);
                                } else {
                                  toggleModelAutoDvr(activeModel.id);
                                }
                              }}
                              title={
                                stagePaused
                                  ? `Auto-DVR Paused (${stagePauseLabel}) — click to Resume`
                                  : activeModel.autoDvr
                                    ? 'Auto-DVR ON for this model (click to turn off)'
                                    : tierAutoDvr
                                      ? `Auto-DVR active via Tier "${activeTierObj?.name}" (click to pin model-level Auto-DVR)`
                                      : 'Toggle Auto-DVR (automatically record whenever Public Live, even off-screen)'
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-medium border transition-colors ${
                                stagePaused
                                  ? 'bg-amber-500/20 border-amber-400/55 text-amber-200'
                                  : effectiveDvr
                                    ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                                    : 'bg-white/[0.06] border-white/15 text-slate-400 hover:text-white'
                              }`}
                            >
                              <Radio
                                className={`w-3 h-3 ${
                                  stagePaused
                                    ? 'text-amber-300'
                                    : effectiveDvr
                                      ? 'text-rose-400 animate-pulse'
                                      : ''
                                }`}
                              />
                              <span>
                                {stagePaused
                                  ? `Paused (${stagePauseLabel})`
                                  : activeModel.autoDvr
                                    ? 'DVR ON'
                                    : tierAutoDvr
                                      ? 'Tier DVR'
                                      : 'DVR'}
                              </span>
                            </button>
                            {effectiveDvr && !stagePaused && (
                              <select
                                value=""
                                onChange={(e) => {
                                  const ms = Number(e.target.value);
                                  if (Number.isFinite(ms) && ms > 0) {
                                    pauseModelAutoDvr(activeModel.id, ms);
                                  }
                                }}
                                title="Pause Auto-DVR for a set duration"
                                className="px-1.5 py-1 rounded-xl text-[11px] font-mono bg-white/[0.06] hover:bg-amber-500/20 border border-white/15 text-amber-200 cursor-pointer"
                              >
                                <option value="" disabled className="bg-[#161822]">
                                  ⏱
                                </option>
                                {DVR_PAUSE_PRESETS.map((p) => (
                                  <option key={p.label} value={p.durationMs} className="bg-[#161822] text-slate-100">
                                    Pause {p.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() => toggleModelGeoProxy(activeModel.id)}
                        title={
                          activeModel.geoProxyFallback
                            ? `Proxy Module Active${
                                activeModel.preferredProxyRegion || activeModel.lastWorkingProxyRegion
                                  ? ` (${activeModel.preferredProxyRegion || activeModel.lastWorkingProxyRegion})`
                                  : ''
                              } — click to disable geo-block proxy fallback`
                            : 'Enable Proxy Module Geo-Block Fallback for this model'
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
                          activeModel.geoProxyFallback
                            ? 'bg-orange-950/90 border-orange-400/60 text-orange-200'
                            : 'bg-white/[0.06] border-white/15 text-slate-400 hover:text-orange-200'
                        }`}
                      >
                        <Globe
                          className={`w-3 h-3 ${
                            activeModel.geoProxyFallback ? 'text-orange-300' : ''
                          }`}
                        />
                        <span>{activeModel.geoProxyFallback ? 'Proxy' : 'Geo'}</span>
                      </button>

                      {activeModel.geoProxyFallback && (
                        <div className="inline-flex items-center gap-1 rounded-full bg-orange-950/75 border border-orange-400/45 px-1.5 py-0.5">
                          <select
                            value={activeModel.preferredProxyRegion || ''}
                            onChange={(e) => {
                              const nextVal = e.target.value || undefined;
                              setModelProxyRoute(activeModel.id, nextVal);
                              setProxySwitchNonce((n) => n + 1);
                              notify(
                                nextVal
                                  ? `Switched @${activeModel.username} proxy route to ${nextVal}`
                                  : `Reset @${activeModel.username} proxy route to Auto (Lowest Ping)`,
                                'info'
                              );
                            }}
                            title="Switch preferred CB-Verified proxy route (auto-fails over if chosen proxy stalls)"
                            className="bg-transparent text-[11px] font-mono text-orange-100 focus:outline-none max-w-[125px] cursor-pointer"
                          >
                            <option value="" className="bg-[#161822] text-slate-100">
                              Auto ({stageActiveProxyId || activeModel.lastWorkingProxyRegion || 'Fastest'})
                            </option>
                            {[
                              ...(proxyStatus?.customSlots ?? []).filter((s) => s.proxyUrl),
                              ...(proxyStatus?.zoneSlots ?? []),
                            ]
                              .filter(
                                (s) =>
                                  s.eligibility === 'cb_verified' ||
                                  s.id === activeModel.preferredProxyRegion ||
                                  s.zoneId === activeModel.preferredProxyRegion
                              )
                              .map((slot) => (
                                <option
                                  key={slot.id}
                                  value={slot.id}
                                  className="bg-[#161822] text-slate-100"
                                >
                                  {slot.kind === 'custom'
                                    ? `${slot.zoneLabel}${slot.pingMs ? ` · ${slot.pingMs}ms` : ''}`
                                    : `${slot.zoneId}${slot.countryCode ? ` (${slot.countryCode})` : ''}${
                                        slot.pingMs ? ` · ${slot.pingMs}ms` : ''
                                      }`}
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const verifiedRoutes = [
                                ...(proxyStatus?.customSlots ?? []).filter(
                                  (s) => s.eligibility === 'cb_verified' && Boolean(s.proxyUrl)
                                ),
                                ...(proxyStatus?.zoneSlots ?? []).filter(
                                  (s) => s.eligibility === 'cb_verified' && Boolean(s.proxyUrl)
                                ),
                              ];
                              const currentId =
                                stageActiveProxyId ||
                                activeModel.preferredProxyRegion ||
                                activeModel.lastWorkingProxyRegion;
                              if (verifiedRoutes.length > 1) {
                                const curIdx = verifiedRoutes.findIndex((r) => r.id === currentId);
                                const nextRoute = verifiedRoutes[(curIdx + 1) % verifiedRoutes.length];
                                setModelProxyRoute(activeModel.id, nextRoute.id);
                                notify(
                                  `Switching @${activeModel.username} proxy to ${nextRoute.id}${
                                    nextRoute.countryCode ? ` (${nextRoute.countryCode})` : ''
                                  }`,
                                  'info'
                                );
                              } else {
                                notify(
                                  `Rotating @${activeModel.username} to next available route...`,
                                  'info'
                                );
                              }
                              setProxySwitchNonce((n) => n + 1);
                            }}
                            title="Switch to next verified proxy route"
                            className="p-0.5 rounded-full text-orange-300 hover:text-white hover:bg-orange-500/30 transition-colors"
                          >
                            <RefreshCw className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleManualLiveStatus(activeModel.username)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-semibold border transition-all shadow-sm ${
                      activeLiveInfo
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white border-white/15'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {activeLiveInfo ? 'Live' : 'Mark Live'}
                  </button>

                  {(() => {
                    const { strikeScore, positiveStrikes, negativeStrikes } =
                      computeModelStrikeTotals(activeModel);
                    return (
                      <div
                        title={`Standing & Strikes: ${
                          strikeScore > 0 ? `+${strikeScore}` : strikeScore
                        } (+${positiveStrikes} positive / -${negativeStrikes} negative)`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/[0.05] border border-white/15 text-[11px] font-mono font-bold select-none"
                      >
                        <span
                          className={
                            strikeScore > 0
                              ? 'text-emerald-300'
                              : strikeScore < 0
                                ? 'text-rose-300'
                                : 'text-slate-300'
                          }
                        >
                          {strikeScore > 0 ? `+${strikeScore}` : strikeScore}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-emerald-300">+{positiveStrikes}</span>
                        <span className="text-slate-500">/</span>
                        <span className="text-rose-300">−{negativeStrikes}</span>
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => onEditModel(activeModel)}
                    title="Edit Case File, notes, tags & External VOD"
                    className="p-1.5 rounded-xl text-slate-300 hover:text-white bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 shadow-sm transition-all"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Main Stage Body */}
        <div className="app-sub-stage flex-1 min-h-0 overflow-hidden relative flex flex-col">
          <div
            key={layoutMode}
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
          {layoutMode === 'grid' ? (
            <>
              {/* CBExplorer-style Watchlist Grid Toolbar */}
              <div className="relative z-30 px-4 py-2 border-b border-white/10 bg-surface/85 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 shrink-0 transition-colors">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Show Filter: Public Live / All Online / Usually Now / All Models */}
                  <SlidingPillTrack
                    activeKey={`${gridShowFilter}:${totalPublicLiveCount}:${totalLiveCount}:${totalUsuallyNowCount}:${data.models.length}`}
                    className="flex items-center p-0.5 rounded-xl liquid-segmented-pill text-[11px] gap-0.5 shadow-sm"
                    pillClassName={`rounded-lg shadow-sm border ${
                      gridShowFilter === 'all'
                        ? 'bg-indigo-600 border-indigo-400/40 shadow-indigo-600/20'
                        : 'bg-emerald-600 border-emerald-400/40 shadow-emerald-600/20'
                    }`}
                  >
                    <button
                      type="button"
                      data-pill-active={gridShowFilter === 'public' ? 'true' : undefined}
                      onClick={() => setGridShowFilter('public')}
                      className={`relative z-10 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                        gridShowFilter === 'public'
                          ? 'text-white font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      Public Live ({totalPublicLiveCount})
                    </button>
                    <button
                      type="button"
                      data-pill-active={gridShowFilter === 'online' ? 'true' : undefined}
                      onClick={() => setGridShowFilter('online')}
                      className={`relative z-10 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                        gridShowFilter === 'online'
                          ? 'text-white font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      All Online ({totalLiveCount})
                    </button>
                    <button
                      type="button"
                      data-pill-active={gridShowFilter === 'usually_now' ? 'true' : undefined}
                      onClick={() => setGridShowFilter('usually_now')}
                      title="Show models whose 30-day CBExplorer schedule usually matches your current local hour (+/- 1h)"
                      className={`relative z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                        gridShowFilter === 'usually_now'
                          ? 'text-white font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      Usually Now ({totalUsuallyNowCount})
                    </button>
                    <button
                      type="button"
                      data-pill-active={gridShowFilter === 'all' ? 'true' : undefined}
                      onClick={() => setGridShowFilter('all')}
                      className={`relative z-10 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                        gridShowFilter === 'all'
                          ? 'text-white font-semibold'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.08]'
                      }`}
                    >
                      All Models ({data.models.length})
                    </button>
                  </SlidingPillTrack>

                  {batchActivitySyncState.running && (
                    <button
                      type="button"
                      onClick={cancelBatchActivitySync}
                      title="Stop pulling CBExplorer 90-day schedules"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/35"
                    >
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      {`Stop Sync (${batchActivitySyncState.completed}/${batchActivitySyncState.total})`}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      pullOnlineToWall(
                        gridCards.map((c) => c.model),
                        tierFilter === 'all'
                          ? 'Watchlist Grid'
                          : tierMap.get(tierFilter)?.name || data.inbox.name
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Fill Wall ({fillWallCount})
                  </button>

                  {wallModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onSetBackgroundStage?.(false);
                        setLayoutMode('wall');
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 border border-indigo-500/35"
                    >
                      Open Wall ({wallModels.length})
                    </button>
                  )}
                </div>

                <div className="relative flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGridMenuOpen((v) => !v)}
                    title="Grid columns, hover preview, schedules & hidden models"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all shadow-sm ${
                      gridMenuOpen
                        ? 'bg-indigo-600 text-white border-indigo-400/40 shadow-indigo-600/20'
                        : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 hover:text-white border-white/15'
                    }`}
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    Options
                    {unsyncedScheduleCount > 0 && (
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                    )}
                  </button>

                  {gridMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setGridMenuOpen(false)}
                      />
                      <div className="absolute right-0 top-full mt-1.5 w-64 rounded-2xl liquid-panel border border-white/15 bg-[#111522]/95 backdrop-blur-xl shadow-2xl p-3.5 space-y-3 z-50">
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Grid Columns
                          </div>
                          <div className="grid grid-cols-5 gap-1 p-0.5 rounded-lg bg-black/40 border border-white/10 text-[11px]">
                            {(['auto', 2, 3, 4, 5] as const).map((cols) => (
                              <button
                                key={String(cols)}
                                type="button"
                                onClick={() => setGridCols(cols)}
                                className={`py-1 rounded font-medium transition-colors ${
                                  gridCols === cols
                                    ? 'bg-indigo-500/25 text-indigo-200'
                                    : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                {cols === 'auto' ? 'Auto' : `${cols}x`}
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setHoverPreviewEnabled((v) => !v)}
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            hoverPreviewEnabled
                              ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35'
                              : 'bg-white/[0.03] text-slate-300 border-white/10'
                          }`}
                        >
                          <span>Hover Live Preview</span>
                          <span>{hoverPreviewEnabled ? 'On' : 'Off'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (batchActivitySyncState.running) {
                              cancelBatchActivitySync();
                            } else {
                              void syncStaleModelsActivity();
                            }
                            setGridMenuOpen(false);
                          }}
                          title="Sync 30-day schedules using Chaturfier (primary), WebCamStats, Statbate & opportunistic CBExplorer"
                          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-500/30 transition-colors"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <RefreshCw
                              className={`w-3 h-3 ${
                                batchActivitySyncState.running ? 'animate-spin' : ''
                              }`}
                            />
                            {batchActivitySyncState.running
                              ? `Stop Sync (${batchActivitySyncState.completed}/${batchActivitySyncState.total})`
                              : unsyncedScheduleCount > 0
                                ? `Sync Schedules (${data.models.length - unsyncedScheduleCount}/${data.models.length})`
                                : 'Refresh Schedules'}
                          </span>
                        </button>

                        {hiddenOnlineModels.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              readdAllActiveToWall();
                              setGridMenuOpen(false);
                            }}
                            className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/10"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Re-add All Active ({wallEligibleOnlineModels.length})
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Grid Cards Body */}
              {gridCards.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                    <Sparkles className="w-5 h-5 text-indigo-300" />
                  </div>
                  <h3 className="text-sm font-semibold text-white">
                    {data.models.length === 0
                      ? 'Import a Watchlist to Begin'
                      : livePollingState.loading
                        ? 'Checking Who Is Live...'
                        : 'No Models Match This Live Filter'}
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {data.models.length === 0
                      ? 'Import CSV rows, handles, or paste a CBExplorer list URL like https://cbexplorer.com/lists/... inside Import Models.'
                      : 'Switch to "All Models" above to view offline watchlist profiles, or click Sync Live to re-check active rooms.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {data.models.length === 0 ? (
                      <button
                        type="button"
                        onClick={onOpenImport}
                        className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                      >
                        Import Watchlist / Models
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void refreshLiveFeed(true)}
                          className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white"
                        >
                          Sync Live Now
                        </button>
                        <button
                          type="button"
                          onClick={() => setGridShowFilter('all')}
                          className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10"
                        >
                          Show All Models ({data.models.length})
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  ref={liveGridRef}
                  className={`flex-1 overflow-y-auto p-3 grid gap-3 auto-rows-max ${
                    gridCols === 2
                      ? 'grid-cols-1 md:grid-cols-2'
                      : gridCols === 3
                        ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
                        : gridCols === 4
                          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                          : gridCols === 5
                            ? 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5'
                            : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                  }`}
                >
                  {gridCards.map(({ model, live, review, usuallyNow }, gridIdx) => {
                    const cardTier = tierMap.get(model.tierId);
                    const cardColor = cardTier?.color ?? data.inbox.color;
                    const statusMeta = live
                      ? getShowStatusMeta(live.currentShow)
                      : null;
                    const isHoverPlaying =
                      hoverPreviewEnabled &&
                      hoveredModelId === model.id &&
                      Boolean(live) &&
                      Boolean(statusMeta?.isPublic);
                    const isOnWall = wallIds.includes(model.id);
                    const isPinned = pinnedModelIds.has(model.id);
                    const isHidden = hiddenWallSet.has(model.id);
                    const resolvedOfflineThumb = resolveMediaSrc(model.thumbnail);
                    const snapshotUrl = live
                      ? (snapshotTick > 0
                          ? `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(model.username)}.jpg?t=${snapshotTick}`
                          : `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(model.username)}.jpg`)
                      : resolvedOfflineThumb;

                    return (
                      <div
                        key={model.id}
                        data-flip-id={model.id}
                        style={gridIdx < 12 ? { animationDelay: `${gridIdx * 16}ms` } : undefined}
                        onMouseEnter={() =>
                          handleCardHoverStart(
                            model.id,
                            Boolean(live && statusMeta?.isPublic)
                          )
                        }
                        onMouseLeave={() => handleCardHoverEnd(model.id)}
                        className={`animate-card-enter group flex flex-col rounded-2xl overflow-hidden transition-[border-color,opacity,box-shadow] liquid-card-3d liquid-card-3d-interactive ${
                          live
                            ? 'opacity-100'
                            : 'opacity-70 hover:opacity-100'
                        } ${newlyLiveIds.has(model.id) ? 'animate-live-halo border-emerald-400/60' : ''}`}
                      >
                        {/* 16:9 Live Preview Area */}
                        <div
                          onClick={() => {
                            onSelectModel(model.id);
                            setLayoutMode('single');
                          }}
                          className="relative aspect-video bg-black cursor-pointer overflow-hidden"
                        >
                          {isHoverPlaying ? (
                            <LiveStreamPlayer
                              username={model.username}
                              muted
                              videoOnly={videoOnly}
                              embedTemplate={data.settings.urlTemplates.livePreview}
                              liveRoom={live}
                              compact
                            />
                          ) : snapshotUrl && failedThumbs[model.id] !== snapshotUrl ? (
                            <img
                              src={snapshotUrl}
                              alt={model.displayName || model.username}
                              loading="lazy"
                              onError={() =>
                                setFailedThumbs((prev) => ({
                                  ...prev,
                                  [model.id]: snapshotUrl,
                                }))
                              }
                              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center bg-[#090B10]">
                              <ModelAvatar
                                username={model.username}
                                displayName={model.displayName}
                                thumbnail={
                                  failedThumbs[model.id] === resolvedOfflineThumb
                                    ? undefined
                                    : model.thumbnail
                                }
                                size="lg"
                                accentColor={cardColor}
                              />
                            </div>
                          )}

                          {/* Status Badges Top-Left */}
                          <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1.5 pointer-events-none max-w-[calc(100%-3rem)]">
                            {statusMeta ? (
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border backdrop-blur-sm ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.isPublic ? (
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                ) : live?.currentShow === 'away' ? (
                                  <Clock className="w-2.5 h-2.5" />
                                ) : (
                                  <Lock className="w-2.5 h-2.5" />
                                )}
                                {statusMeta.label}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-black/75 text-slate-400 border border-white/10">
                                OFFLINE
                              </span>
                            )}
                            {!live && review.offlineBadge === 'red' && (
                              <span
                                title={`Offline for ${review.daysOffline ?? 30}+ days (over 1 month)`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border backdrop-blur-md bg-rose-950/90 text-rose-200 border-rose-400/60"
                              >
                                <Clock className="w-2.5 h-2.5 text-rose-300" />
                                {review.offlineBadgeLabel ? review.offlineBadgeLabel.toUpperCase() : 'OFFLINE 1MO+'}
                              </span>
                            )}
                            {!live && review.offlineBadge === 'pink' && (
                              <span
                                title={`Offline for ${review.daysOffline ?? 14} days (over 2 weeks)`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border backdrop-blur-md bg-pink-950/85 text-pink-200 border-pink-400/50"
                              >
                                <Clock className="w-2.5 h-2.5 text-pink-300" />
                                {review.offlineBadgeLabel ? review.offlineBadgeLabel.toUpperCase() : 'OFFLINE 2W+'}
                              </span>
                            )}
                            {usuallyNow.isUsuallyLiveNow && (
                              <span
                                title={usuallyNow.label}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border backdrop-blur-md ${
                                  usuallyNow.isExpectedSoon
                                    ? 'bg-cyan-950/85 text-cyan-200 border-cyan-400/55'
                                    : 'bg-indigo-950/85 text-indigo-200 border-indigo-400/55'
                                }`}
                              >
                                <Clock className="w-2.5 h-2.5" />
                                {usuallyNow.badgeText
                                  ? usuallyNow.badgeText.toUpperCase()
                                  : 'USUAL'}{' '}
                                · {usuallyNow.confidencePct}%
                              </span>
                            )}
                            {live && live.numUsers > 0 && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-black/75 text-white border border-white/10">
                                <Users className="w-2.5 h-2.5 text-emerald-400" />
                                {live.numUsers.toLocaleString()}
                              </span>
                            )}
                          </div>

                          {/* Isolated Top-Right Record Button */}
                          {live && desktopBridge.isElectron() && (() => {
                            const rec = activeRecordingsByUsername[model.username.toLowerCase()];
                            return (
                              <div
                                data-tour={model.id === firstLiveGridId ? 'live-grid-record' : undefined}
                                className="absolute top-2 right-2 z-10"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (rec) void stopRecording(model.username);
                                    else void startManualRecording(model.username);
                                  }}
                                  title={
                                    rec
                                      ? `Recording Audio+Video (${Math.floor(rec.durationSec / 60)}m). Click to stop & save MP4.`
                                      : 'Start Audio+Video MP4 Recording'
                                  }
                                  className={`p-1 rounded-md border transition-opacity ${
                                    rec
                                      ? 'bg-rose-600 text-white border-rose-300 opacity-100 animate-pulse'
                                      : 'bg-black/70 text-rose-300 hover:text-white hover:bg-rose-600/70 border-white/15 opacity-0 group-hover:opacity-100 focus:opacity-100'
                                  }`}
                                >
                                  <Circle
                                    className={`w-3 h-3 ${
                                      rec ? 'fill-white' : 'fill-rose-400'
                                    }`}
                                  />
                                </button>
                              </div>
                            );
                          })()}

                          {/* Card Quick-Action Overlay Bottom-Right */}
                          <div
                            className="absolute bottom-2 right-2 flex flex-wrap items-center justify-end gap-1 max-w-[calc(100%-1rem)]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {/* Jump Directly to Stage Mode Button */}
                            <button
                              type="button"
                              onClick={() => {
                                onSelectModel(model.id);
                                setLayoutMode('single');
                              }}
                              title="Jump directly to Stage Mode for this model"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-400/50 opacity-0 group-hover:opacity-100 focus:opacity-100 shadow-md transition-all active:scale-95"
                            >
                              <MonitorPlay className="w-3 h-3" />
                              Stage
                            </button>

                            {live && (
                              <button
                                type="button"
                                onClick={() => togglePin(model.id)}
                                title={
                                  isOnWall || isPinned
                                    ? 'Remove from Watch Wall selection'
                                    : 'Select for Watch Wall'
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border backdrop-blur-sm transition-all ${
                                  isOnWall || isPinned
                                    ? 'bg-indigo-600 text-white border-indigo-400 opacity-100'
                                    : 'bg-black/70 text-slate-200 border-white/15 hover:bg-indigo-600/80 opacity-0 group-hover:opacity-100 focus:opacity-100'
                                }`}
                              >
                                {isOnWall || isPinned ? (
                                  <CheckSquare className="w-3 h-3" />
                                ) : (
                                  <Square className="w-3 h-3" />
                                )}
                                Wall
                              </button>
                            )}
                            {live && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleStagePip(model.username);
                                }}
                                title={
                                  pipState.isOpen &&
                                  pipState.mode !== 'video' &&
                                  pipState.username === model.username.toLowerCase()
                                    ? 'Close Picture in Picture window'
                                    : 'Pop out stream into floating Picture-in-Picture window'
                                }
                                className={`p-1 rounded-md border transition-opacity ${
                                  pipState.isOpen &&
                                  pipState.mode !== 'video' &&
                                  pipState.username === model.username.toLowerCase()
                                    ? 'bg-indigo-600 text-white border-indigo-400 opacity-100'
                                    : 'bg-black/70 text-slate-300 hover:text-white hover:bg-white/20 border-white/15 opacity-0 group-hover:opacity-100 focus:opacity-100'
                                }`}
                              >
                                <PictureInPicture2 className="w-3 h-3 text-indigo-300" />
                              </button>
                            )}
                            {live && !isHidden && (
                              <button
                                type="button"
                                onClick={() => hideFromWall(model)}
                                title="Hide from Watch Wall pulls"
                                className="p-1 rounded-md bg-black/70 text-slate-300 hover:text-amber-200 hover:bg-amber-500/30 border border-white/15 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                              >
                                <EyeOff className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Card Footer */}
                        <div className="p-2.5 space-y-1.5 bg-white/[0.02] backdrop-blur-md border-t border-white/[0.06]">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectModel(model.id);
                                setLayoutMode('single');
                              }}
                              className="flex items-center gap-1.5 min-w-0 text-left hover:text-indigo-300"
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: cardColor }}
                              />
                              <span className="text-xs font-semibold text-white truncate">
                                {model.displayName || model.username}
                              </span>
                              {!live && review.offlineBadge === 'red' && (
                                <span
                                  title={`Offline for ${review.daysOffline ?? 30}+ days (over 1 month)`}
                                  className="px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 bg-rose-950/90 text-rose-200 border-rose-400/55"
                                >
                                  Offline 1mo+
                                </span>
                              )}
                              {!live && review.offlineBadge === 'pink' && (
                                <span
                                  title={`Offline for ${review.daysOffline ?? 14} days (over 2 weeks)`}
                                  className="px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 bg-pink-950/85 text-pink-200 border-pink-400/50"
                                >
                                  Offline 2w+
                                </span>
                              )}
                              {usuallyNow.isUsuallyLiveNow && (
                                <span
                                  title={usuallyNow.label}
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 ${
                                    usuallyNow.isExpectedSoon
                                      ? 'bg-cyan-950/85 text-cyan-200 border-cyan-400/55'
                                      : 'bg-indigo-950/85 text-indigo-200 border-indigo-400/55'
                                  }`}
                                >
                                  {usuallyNow.badgeText || 'Usual'}
                                </span>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => onEditModel(model)}
                              title="Open Case File"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-white/[0.06] hover:bg-indigo-500/25 text-slate-200 border border-white/10 hover:border-indigo-400/45 shrink-0 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-all"
                            >
                              <FileText className="w-3 h-3 text-cyan-300" />
                              Case File
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : layoutMode === 'wall' ? (
            <>
              {/* Container queries for compact Watch Wall tiles (<220px) */}
              <style>{`
                @container (max-width: 220px) {
                  .watch-wall-tile-select {
                    max-width: 48px !important;
                    padding-left: 2px !important;
                    padding-right: 2px !important;
                  }
                  .watch-wall-tile-hide-label {
                    display: none !important;
                  }
                  .watch-wall-tile-viewers {
                    display: none !important;
                  }
                }
              `}</style>
              {/* Watch Wall Toolbar */}
              <div className="px-4 py-2 border-b border-white/[0.07] bg-[#0B0E15] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      pullOnlineToWall(
                        tierFilter === 'all' ? wallEligibleOnlineModels : scopedOnlineModels,
                        tierFilter === 'all'
                          ? 'All Watchlists'
                          : tierMap.get(tierFilter)?.name || data.inbox.name
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {tierFilter === 'all'
                      ? `Pull Online Only (${unhiddenOnlineModels.length})`
                      : `Pull ${tierMap.get(tierFilter)?.name || data.inbox.name} Online (${scopedOnlineModels.length})`}
                  </button>

                  {tierFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() =>
                        pullOnlineToWall(wallEligibleOnlineModels, 'All Watchlists')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10"
                    >
                      All Online ({unhiddenOnlineModels.length})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={readdAllActiveToWall}
                    disabled={wallEligibleOnlineModels.length === 0}
                    title="Unhide any hidden models and load all active online models onto Watch Wall"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-200 border border-indigo-500/35 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Re-add All Active ({wallEligibleOnlineModels.length})
                  </button>

                  {hiddenOnlineModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowHiddenDrawer((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        showHiddenDrawer
                          ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                          : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
                      }`}
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      Hidden ({hiddenOnlineModels.length})
                    </button>
                  )}

                  {offlineOnWallCount > 0 && !data.settings.autoDropOfflineStreams && (
                    <button
                      type="button"
                      onClick={dropOfflineFromWall}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30"
                    >
                      Drop Offline ({offlineOnWallCount})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      updateSettings({
                        autoDropOfflineStreams: !data.settings.autoDropOfflineStreams,
                      })
                    }
                    title={
                      data.settings.autoDropOfflineStreams
                        ? 'Auto-Drop is ON: Models are automatically removed from the Watch Wall as soon as they log off.'
                        : 'Auto-Drop is OFF: Click to automatically drop streams when models go offline.'
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      data.settings.autoDropOfflineStreams
                        ? 'bg-rose-500/20 text-rose-200 border-rose-500/40 shadow-sm'
                        : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    <UserX className="w-3.5 h-3.5" />
                    <span>Auto-Drop: {data.settings.autoDropOfflineStreams ? 'On' : 'Off'}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    className="flex items-center p-0.5 rounded-lg bg-black/40 border border-white/10 text-[11px]"
                    title="Choose whether Watch Wall pulls only watchable Public streams or also Private/Away/Hidden rooms"
                  >
                    <button
                      type="button"
                      onClick={() => setWallPublicOnly(true)}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        wallPublicOnly
                          ? 'bg-emerald-500/25 text-emerald-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Public Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setWallPublicOnly(false)}
                      className={`px-2 py-0.5 rounded font-medium transition-colors ${
                        !wallPublicOnly
                          ? 'bg-amber-500/25 text-amber-200'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      All Live
                    </button>
                  </div>

                  <select
                    value={String(wallCols)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWallCols(
                        val === 'auto' ? 'auto' : (Number(val) as 2 | 3 | 4)
                      );
                    }}
                    title="Watch Wall columns"
                    className="bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-indigo-400"
                  >
                    <option value="auto">Auto Cols</option>
                    <option value="2">2 Cols</option>
                    <option value="3">3 Cols</option>
                    <option value="4">4 Cols</option>
                  </select>
                </div>
              </div>

              {showHiddenDrawer && hiddenOnlineModels.length > 0 && (
                <div className="px-4 py-2 border-b border-white/[0.07] bg-[#111521] flex flex-wrap items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">
                    Hidden Active Models (click to restore):
                  </span>
                  {hiddenOnlineModels.map((hm) => (
                    <button
                      key={hm.id}
                      type="button"
                      onClick={() => unhideToWall(hm.id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-white/[0.07] hover:bg-emerald-500/25 text-slate-200 hover:text-emerald-200 border border-white/10"
                    >
                      <span>+</span>
                      <span>{hm.displayName || hm.username}</span>
                    </button>
                  ))}
                </div>
              )}

              {wallModels.length === 0 ? (
                <div className="flex-1 flex items-center justify-center p-6">
                  <div className="max-w-md w-full p-8 rounded-2xl liquid-card-3d text-center space-y-4">
                    <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                      <LayoutGrid className="w-7 h-7 text-indigo-300" />
                    </div>
                    <h3 className="text-base font-semibold text-white">
                      Silent Watch Wall (Video Only)
                    </h3>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Pull all currently active online models into a multi-stream muted video wall, hide unnecessary streams anytime, and restore all active models with one click.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      {wallEligibleOnlineModels.length > 0 ? (
                        <button
                          type="button"
                          onClick={readdAllActiveToWall}
                          className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-md transition-all active:scale-95"
                        >
                          Pull All Online Models ({wallEligibleOnlineModels.length})
                        </button>
                      ) : allOnlineModels.length > 0 && wallPublicOnly ? (
                        <button
                          type="button"
                          onClick={() => setWallPublicOnly(false)}
                          className="px-4 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white shadow-md transition-all active:scale-95"
                        >
                          Include {allOnlineModels.length} Private / Away Room(s)
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void refreshLiveFeed(true)}
                          className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md transition-all active:scale-95"
                        >
                          Sync Live Models
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className={`flex-1 min-h-0 p-2 bg-[#07090E] grid gap-2 ${
                    wallCols === 'auto' && wallModels.length <= 4
                      ? wallModels.length === 1
                        ? 'grid-cols-1 grid-rows-1 overflow-hidden'
                        : wallModels.length === 2
                          ? 'grid-cols-1 md:grid-cols-2 grid-rows-1 overflow-hidden'
                          : 'grid-cols-2 grid-rows-2 overflow-hidden'
                      : wallCols === 2
                        ? 'grid-cols-1 md:grid-cols-2 overflow-y-auto auto-rows-max'
                        : wallCols === 4
                          ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 overflow-y-auto auto-rows-max'
                          : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3 overflow-y-auto auto-rows-max'
                  }`}
                >
                  {wallModels.map((model, wallIdx) => {
                    const tileTier = tierMap.get(model.tierId);
                    const tileColor = tileTier?.color ?? data.inbox.color;
                    const tileLive =
                      liveRoomsByUsername[model.username.toLowerCase()];
                    const isFixedScrollTile =
                      wallCols !== 'auto' || wallModels.length > 4;

                    return (
                      <div
                        key={model.id}
                        style={{ containerType: 'inline-size' }}
                        className={`relative flex flex-col rounded-2xl overflow-hidden liquid-card-3d ${
                          tileLive
                            ? 'border-emerald-500/35'
                            : 'border-white/10 opacity-80'
                        } ${isFixedScrollTile ? 'aspect-video min-h-[240px]' : 'h-full min-h-0'}`}
                      >
                        <div
                          className={`px-2 sm:px-3 py-1.5 border-b border-white/[0.08] flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 ${
                            wallModels.length > 4
                              ? 'bg-[#0D1018]/90'
                              : 'bg-white/[0.03] backdrop-blur-md'
                          }`}
                        >
                          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 flex-1">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: tileColor }}
                            />
                            {tileLive ? (
                              <span
                                title={`${tileLive.currentShow} (${tileLive.numUsers} viewers)`}
                                className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"
                              />
                            ) : (
                              <span className="px-1 py-0.5 rounded text-[9px] font-semibold bg-slate-700/60 text-slate-300 shrink-0">
                                Offline
                              </span>
                            )}
                            <span className="text-xs font-semibold text-white truncate min-w-0 flex-1">
                              {model.displayName || model.username}
                            </span>
                            {model.geoProxyFallback && (
                              <span
                                title={
                                  model.lastWorkingProxyRegion
                                    ? `Proxy Module Enabled (${model.lastWorkingProxyRegion})`
                                    : 'Proxy Module Geo-Block Fallback Enabled'
                                }
                                className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-orange-950/90 text-orange-200 border border-orange-400/60 shrink-0"
                              >
                                <Globe className="w-2.5 h-2.5 text-orange-300" />
                              </span>
                            )}
                            {tileLive && tileLive.numUsers > 0 && (
                              <span
                                className={`watch-wall-tile-viewers text-[10px] text-emerald-300/90 shrink-0 ${
                                  wallCols === 4 ? 'hidden sm:inline' : ''
                                }`}
                              >
                                {tileLive.numUsers}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {tileLive && desktopBridge.isElectron() && (
                              <button
                                type="button"
                                disabled={
                                  capturingWallSnapUser === model.username.toLowerCase()
                                }
                                onClick={async () => {
                                  const key = model.username.toLowerCase();
                                  if (capturingWallSnapUser === key) return;
                                  setCapturingWallSnapUser(key);
                                  try {
                                    await captureStreamSnapshot(model.username);
                                  } finally {
                                    setCapturingWallSnapUser((prev) =>
                                      prev === key ? null : prev
                                    );
                                  }
                                }}
                                title="Capture instant Snapshot into Vault"
                                className="p-1 rounded text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-45 shrink-0"
                              >
                                <Camera
                                  className={`w-3 h-3 ${
                                    capturingWallSnapUser === model.username.toLowerCase()
                                      ? 'animate-pulse'
                                      : ''
                                  }`}
                                />
                              </button>
                            )}
                            {tileLive && (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleToggleStagePip(model.username, false)
                                }
                                title={
                                  pipState.isOpen &&
                                  pipState.mode !== 'video' &&
                                  pipState.username === model.username.toLowerCase()
                                    ? 'Close Picture-in-Picture window'
                                    : 'Open floating Picture-in-Picture window with audio'
                                }
                                className={`p-1 rounded shrink-0 transition-colors ${
                                  pipState.isOpen &&
                                  pipState.mode !== 'video' &&
                                  pipState.username === model.username.toLowerCase()
                                    ? 'bg-indigo-600 text-white'
                                    : 'text-indigo-300 hover:text-white hover:bg-indigo-500/25'
                                }`}
                              >
                                <PictureInPicture2 className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                onSelectModel(model.id);
                                setLayoutMode('single');
                              }}
                              title="Focus in Single Stage"
                              className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
                            >
                              <Maximize2 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => hideFromWall(model)}
                              title="Hide unnecessary model from Watch Wall"
                              className="inline-flex items-center gap-1 p-1 sm:px-1.5 sm:py-0.5 rounded text-[10px] font-medium text-slate-300 hover:text-amber-200 hover:bg-amber-500/20 shrink-0"
                            >
                              <EyeOff className="w-3 h-3 shrink-0" />
                              <span
                                className={`watch-wall-tile-hide-label ${
                                  wallCols === 4 ? 'hidden lg:inline' : 'hidden sm:inline'
                                }`}
                              >
                                Hide
                              </span>
                            </button>
                          </div>
                        </div>
                        <div className="flex-1 min-h-0">
                          {wallIdx < mountedWallCount ? (
                            <LiveStreamPlayer
                              username={model.username}
                              muted
                              videoOnly={videoOnly}
                              embedTemplate={data.settings.urlTemplates.livePreview}
                              reloadToken={reloadToken}
                              liveRoom={tileLive}
                              preferredProxyId={model.preferredProxyRegion}
                              compact
                              showPipOverlay={false}
                            />
                          ) : (
                            <div className="w-full h-full bg-[#090B10] flex flex-col items-center justify-center gap-2 text-slate-400">
                              <RefreshCw className="w-4 h-4 text-indigo-400 animate-spin" />
                              <span className="text-[11px]">Queuing stream...</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : !activeModel ? (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                <Sparkles className="w-5 h-5 text-indigo-300" />
              </div>
              <h3 className="text-sm font-semibold text-white">
                Add or Import Models to Monitor
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                Import your watchlist CSV or paste a CBExplorer list URL first to watch and evaluate a model in Stage view.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenImport}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  Import / Add Models
                </button>
              </div>
            </div>
          ) : pipState.isOpen &&
            pipState.mode !== 'video' &&
            pipState.username === activeModel.username.toLowerCase() ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#090B10]/95 backdrop-blur-xl">
              <div className="w-14 h-14 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shadow-glow animate-pulse">
                <PictureInPicture2 className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-white">
                  Floating in Picture-in-Picture
                </h3>
                <p className="text-xs text-slate-400 max-w-sm">
                  {activeModel.displayName || activeModel.username} is currently playing in a floating, always-on-top desktop window above all your apps.
                </p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleToggleStagePip(activeModel.username)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg transition-all active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Bring Back to Stage
                </button>
              </div>
            </div>
          ) : (
            <>
              <LiveStreamPlayer
                username={activeModel.username}
                muted={stageMuted}
                videoOnly={videoOnly}
                embedTemplate={data.settings.urlTemplates.livePreview}
                reloadToken={reloadToken}
                liveRoom={activeLiveInfo}
                showPipOverlay={false}
                preferredProxyId={activeModel.preferredProxyRegion}
                proxySwitchNonce={proxySwitchNonce}
                onProxyRouteActive={(pid) => setStageActiveProxyId(pid)}
                onToggleMute={toggleActiveMuted}
              />
              {stageShutterNonce > 0 && (
                <div
                  key={`stage-shutter-${stageShutterNonce}`}
                  aria-hidden="true"
                  className="animate-shutter-flash absolute inset-0 pointer-events-none z-40 rounded-lg"
                />
              )}
            </>
          )}
          </div>
        </div>
      </section>
    </div>
  );
};
