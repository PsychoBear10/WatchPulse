import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FolderArchive,
  Globe,
  Lock,
  MonitorPlay,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { desktopBridge } from '../../services/bridge';
import { ModelRecord, VaultRecordingItem, VaultSnapshotItem } from '../../types/models';
import {
  computeActivitySummary,
  getUsuallyLiveNowMeta,
} from '../../utils/activityStats';
import {
  buildGlobalModelRankMap,
  buildModelPlaylistRankMap,
} from '../../utils/caseFileAnalytics';
import {
  computeGlobalRankDeltasSnapshot,
  persistGlobalRankBaselineState,
} from '../../utils/globalRankTracker';
import {
  getAvatarGradient,
  getInitials,
  resolveMediaSrc,
} from '../../utils/media';
import {
  createModelReviewStatusHelper,
  formatRelativeAge,
} from '../../utils/review';
import { collectTagCounts, matchesModelQuery, modelHasTag } from '../../utils/tagSearch';
import { useChunkedRenderLimit, usePersistedState } from '../../utils/viewState';
import {
  formatDvrPauseRemaining,
  DVR_PAUSE_PRESETS,
} from '../../utils/dvrPause';
import {
  StoryboardHoverOverlay,
  buildVaultScrubByUserMap,
} from '../common/StoryboardHoverPreview';
import { TagFilterDropdown } from '../common/TagFilterDropdown';
import { SlidingPillTrack } from '../common/SlidingPillTrack';
import { useFlipGrid } from '../../hooks/useFlipGrid';
import { useNewlyLiveIds } from '../../hooks/useNewlyLiveIds';

interface HomeViewProps {
  onOpenCaseFile: (modelId: string) => void;
  onOpenStage: (model: ModelRecord) => void;
  onOpenVault: (username: string) => void;
  onAddModel: () => void;
}

type HomeFilterMode = 'all' | 'live' | 'usual' | 'due' | 'review' | 'dvr';
type HomeSortMode =
  | 'live'
  | 'global_rank'
  | 'rank'
  | 'hours'
  | 'recent'
  | 'offline'
  | 'added'
  | 'name';

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenCaseFile,
  onOpenStage,
  onOpenVault,
  onAddModel,
}) => {
  const {
    data,
    allKnownTags,
    liveRoomsByUsername,
    activeRecordingsByUsername,
    dvrStatus,
    notify,
    moveModelToTier,
    toggleModelAutoDvr,
    pauseModelAutoDvr,
  } = useAppStore();

  const [search, setSearch] = usePersistedState('home.search', '');
  const [tierFilter, setTierFilter] = usePersistedState<string>('home.tierFilter', 'all');
  const [tagFilter, setTagFilter] = usePersistedState<string>('home.tagFilter', 'all');
  const [filterMode, setFilterMode] = usePersistedState<HomeFilterMode>('home.filterMode', 'all');
  const [sortMode, setSortMode] = usePersistedState<HomeSortMode>('home.sortMode', 'live');
  const [vaultSnapshots, setVaultSnapshots] = useState<VaultSnapshotItem[]>([]);
  const [vaultRecordings, setVaultRecordings] = useState<VaultRecordingItem[]>([]);
  const [scrubHover, setScrubHover] = useState<{ id: string; ratio: number } | null>(null);
  const [failedThumbUrls, setFailedThumbUrls] = useState<Set<string>>(new Set());
  const [clockTick, setClockTick] = useState(0);
  const newlyLiveIds = useNewlyLiveIds(data.models, liveRoomsByUsername);
  const homeFlipSig = useMemo(
    () => `${filterMode}:${sortMode}:${tierFilter}:${tagFilter}:${search}:${data.models.map((m) => m.id).join(',')}`,
    [filterMode, sortMode, tierFilter, tagFilter, search, data.models]
  );
  const homeGridRef = useFlipGrid<HTMLDivElement>(homeFlipSig);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((t) => t + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (
      tierFilter !== 'all' &&
      tierFilter !== 'inbox' &&
      !data.tiers.some((t) => t.id === tierFilter)
    ) {
      setTierFilter('all');
    }
  }, [data.tiers, tierFilter]);

  useEffect(() => {
    if (tagFilter !== 'all' && !allKnownTags.includes(tagFilter)) {
      setTagFilter('all');
    }
  }, [allKnownTags, tagFilter]);

  const tagStats = useMemo(() => collectTagCounts(data.models), [data.models]);

  const thumbDepsKey = useMemo(
    () => data.models.map((m) => `${m.id}:${m.thumbnail}`).join('|'),
    [data.models]
  );

  useEffect(() => {
    setFailedThumbUrls(new Set());
  }, [thumbDepsKey, vaultSnapshots]);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    let cancelled = false;
    const fetchSnapshots = async () => {
      try {
        const overview = await desktopBridge.listVaultMedia();
        if (!cancelled) {
          setVaultSnapshots(overview.snapshots || []);
          setVaultRecordings(overview.recordings || []);
        }
      } catch {
        // ignore
      }
    };
    void fetchSnapshots();
    const unsub = desktopBridge.onSnapshotCaptured(() => {
      void fetchSnapshots();
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [data.settings.dvr?.vaultFolder, thumbDepsKey]);

  const vaultThumbByUser = useMemo(() => {
    const grouped = new Map<string, VaultSnapshotItem[]>();
    for (const s of vaultSnapshots) {
      const k = s.username.toLowerCase();
      const list = grouped.get(k) || [];
      list.push(s);
      grouped.set(k, list);
    }
    const out = new Map<string, string>();
    for (const [k, list] of grouped.entries()) {
      const sorted = [...list].sort(
        (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
      );
      const chosen = sorted.find((s) => s.isPrimary) || sorted[0];
      if (chosen?.mediaUrl) out.set(k, chosen.mediaUrl);
    }
    return out;
  }, [vaultSnapshots]);

  const vaultScrubByUser = useMemo(
    () => buildVaultScrubByUserMap(vaultRecordings, vaultSnapshots),
    [vaultRecordings, vaultSnapshots]
  );

  const tiersById = useMemo(() => {
    const map = new Map<
      string,
      { name: string; color: string; order: number; autoDvr: boolean }
    >();
    map.set('inbox', {
      name: data.inbox.name,
      color: data.inbox.color,
      order: -1,
      autoDvr: false,
    });
    for (const t of data.tiers) {
      map.set(t.id, {
        name: t.name,
        color: t.color,
        order: t.order,
        autoDvr: Boolean(t.autoDvr),
      });
    }
    return map;
  }, [data.inbox.color, data.inbox.name, data.tiers]);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const playlistRankById = useMemo(
    () => buildModelPlaylistRankMap(data.models, data.tiers),
    [data.models, data.tiers]
  );

  const globalRankById = useMemo(
    () => buildGlobalModelRankMap(data.models),
    [data.models]
  );

  const globalRankSnapshot = useMemo(
    () => computeGlobalRankDeltasSnapshot(globalRankById),
    [globalRankById]
  );

  useEffect(() => {
    persistGlobalRankBaselineState(globalRankSnapshot.nextState);
  }, [globalRankSnapshot.nextState]);

  const globalRankDeltas = globalRankSnapshot.deltasById;

  const reviewHelper = useMemo(
    () =>
      createModelReviewStatusHelper(
        data.models,
        data.tiers,
        data.settings.defaultReviewCadenceDays,
        data.settings.staleOfflineDays,
        Date.now(),
        data.settings.reviewSpreadDays ?? 7,
        liveRoomsByUsername
      ),
    [
      clockTick,
      data.models,
      data.tiers,
      data.settings.defaultReviewCadenceDays,
      data.settings.staleOfflineDays,
      data.settings.reviewSpreadDays,
      liveRoomsByUsername,
    ]
  );

  const enrichedModels = useMemo(() => {
    return data.models.map((model) => {
      const key = model.username.toLowerCase();
      const liveRoom = liveRoomsByUsername[key];
      const isLive = Boolean(liveRoom);
      const isRec = Boolean(activeRecordingsByUsername[key]);
      const summary = computeActivitySummary(model);
      const usual = getUsuallyLiveNowMeta(model);
      const review = reviewHelper.getStatus(model, isLive);
      const tier = tiersById.get(model.tierId) ?? {
        name: data.inbox.name,
        color: data.inbox.color,
        order: -1,
        autoDvr: false,
      };
      const isAutoDvr = Boolean(model.autoDvr || tier.autoDvr);
      // Prioritize pinned snapshot or auto-captured thumbnail; fall back to live image only if none exist
      const pinnedOrAutoThumb = resolveMediaSrc(
        model.thumbnail || vaultThumbByUser.get(key) || ''
      );
      const thumbSrc =
        pinnedOrAutoThumb ||
        (isLive && liveRoom?.imageUrl ? resolveMediaSrc(liveRoom.imageUrl) : '');

      return {
        model,
        liveRoom,
        isLive,
        isRec,
        isAutoDvr,
        summary,
        usual,
        review,
        tier,
        thumbSrc,
      };
    });
  }, [
    clockTick,
    data.models,
    data.inbox.color,
    data.inbox.name,
    liveRoomsByUsername,
    activeRecordingsByUsername,
    reviewHelper,
    tiersById,
    vaultThumbByUser,
  ]);

  const counts = useMemo(() => {
    let live = 0;
    let due = 0;
    let usual = 0;
    let dvr = 0;
    let review = 0;
    for (const item of enrichedModels) {
      if (item.isLive) live++;
      if (item.review.isDueForReview) due++;
      if (item.usual.isUsuallyLiveNow) usual++;
      if (item.isAutoDvr) dvr++;
      if (item.model.pendingTierReview) review++;
    }
    return { total: enrichedModels.length, live, due, usual, dvr, review };
  }, [enrichedModels]);

  const filteredModels = useMemo(() => {
    const list = enrichedModels.filter((item) => {
      if (tierFilter !== 'all' && item.model.tierId !== tierFilter) return false;
      if (!modelHasTag(item.model, tagFilter)) return false;
      if (filterMode === 'live' && !item.isLive) return false;
      if (filterMode === 'due' && !item.review.isDueForReview) return false;
      if (filterMode === 'usual' && !item.usual.isUsuallyLiveNow) return false;
      if (filterMode === 'review' && !item.model.pendingTierReview) return false;
      if (filterMode === 'dvr' && !item.isAutoDvr) return false;
      if (!matchesModelQuery(item.model, search)) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'live') {
        if (a.isRec !== b.isRec) return a.isRec ? -1 : 1;
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        if (a.usual.isUsuallyLiveNow !== b.usual.isUsuallyLiveNow) {
          return a.usual.isUsuallyLiveNow ? -1 : 1;
        }
        return (
          b.summary.tracked30DayHours - a.summary.tracked30DayHours ||
          a.model.username.localeCompare(b.model.username)
        );
      }
      if (sortMode === 'global_rank') {
        const gA = globalRankById.get(a.model.id)?.globalRank ?? Number.MAX_SAFE_INTEGER;
        const gB = globalRankById.get(b.model.id)?.globalRank ?? Number.MAX_SAFE_INTEGER;
        return gA - gB || a.model.username.localeCompare(b.model.username);
      }
      if (sortMode === 'rank') {
        const rankA = playlistRankById.get(a.model.id);
        const rankB = playlistRankById.get(b.model.id);
        const orderA = rankA?.tierOrder ?? Number.MAX_SAFE_INTEGER;
        const orderB = rankB?.tierOrder ?? Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        const trA = rankA?.tierRank ?? Number.MAX_SAFE_INTEGER;
        const trB = rankB?.tierRank ?? Number.MAX_SAFE_INTEGER;
        return trA - trB || a.model.username.localeCompare(b.model.username);
      }
      if (sortMode === 'hours') {
        return (
          b.summary.tracked30DayHours - a.summary.tracked30DayHours ||
          a.model.username.localeCompare(b.model.username)
        );
      }
      if (sortMode === 'recent') {
        const tsA = Date.parse(a.model.lastSeenLiveAt || a.model.updatedAt || a.model.createdAt) || 0;
        const tsB = Date.parse(b.model.lastSeenLiveAt || b.model.updatedAt || b.model.createdAt) || 0;
        return tsB - tsA;
      }
      if (sortMode === 'offline') {
        if (a.isLive !== b.isLive) return a.isLive ? 1 : -1;
        const offA = a.review.daysOffline ?? -1;
        const offB = b.review.daysOffline ?? -1;
        if (offA !== offB) return offB - offA;
        const seenA = Date.parse(a.model.lastSeenLiveAt || a.model.createdAt) || 0;
        const seenB = Date.parse(b.model.lastSeenLiveAt || b.model.createdAt) || 0;
        return seenA - seenB || a.model.username.localeCompare(b.model.username);
      }
      if (sortMode === 'added') {
        const crA = Date.parse(a.model.createdAt) || 0;
        const crB = Date.parse(b.model.createdAt) || 0;
        return crB - crA || a.model.username.localeCompare(b.model.username);
      }
      return (a.model.displayName || a.model.username).localeCompare(
        b.model.displayName || b.model.username
      );
    });

    return list;
  }, [enrichedModels, playlistRankById, search, tagFilter, tierFilter, filterMode, sortMode]);

  const homeChunked = useChunkedRenderLimit(
    filteredModels.length,
    36,
    24,
    `${tierFilter}|${tagFilter}|${filterMode}|${sortMode}|${search}`
  );

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Compact Header Toolbar */}
      <div className="px-5 py-3 border-b border-white/[0.07] liquid-bar flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shadow-sm shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold text-white tracking-tight">Models</h1>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white/[0.08] text-slate-200 border border-white/10">
              {counts.total}
            </span>
            {counts.live > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                {counts.live}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative w-48 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search models or #tags..."
              className="studio-input text-xs !pl-8 !pr-7 !py-1.5"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Tier Filter */}
          <select
            value={tierFilter}
            onChange={(e) => setTierFilter(e.target.value)}
            title="Filter by playlist / tier"
            data-tour="home-tier-filter"
            className="studio-input !w-auto text-xs !py-1.5 cursor-pointer"
          >
            <option value="all">All Tiers</option>
            <option value="inbox">{data.inbox.name}</option>
            {sortedTiers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          {/* Tag Filter */}
          <TagFilterDropdown
            value={tagFilter}
            onChange={setTagFilter}
            tagStats={tagStats}
            className="w-36"
            dataTour="home-tag-filter"
          />

          {/* Status Filter Pills */}
          <SlidingPillTrack
            activeKey={`${filterMode}:${counts.live}:${counts.usual}:${counts.due}:${counts.review}:${counts.dvr}`}
            className="flex items-center p-0.5 rounded-xl liquid-segmented-pill text-[11px] gap-0.5"
            pillClassName="rounded-lg bg-indigo-600 shadow-sm"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'live', label: `Live (${counts.live})` },
                { id: 'usual', label: `Usual (${counts.usual})` },
                { id: 'due', label: `Due (${counts.due})` },
                { id: 'review', label: `Review (${counts.review})` },
                { id: 'dvr', label: `DVR (${counts.dvr})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-pill-active={filterMode === opt.id ? 'true' : undefined}
                onClick={() => setFilterMode(opt.id)}
                className={`relative z-10 px-2.5 py-1 rounded-lg font-medium transition-colors ${
                  filterMode === opt.id
                    ? 'text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </SlidingPillTrack>

          {/* Sort Pill */}
          <SlidingPillTrack
            activeKey={sortMode}
            className="hidden md:flex items-center p-0.5 rounded-xl liquid-segmented-pill text-[11px] gap-0.5"
            pillClassName="rounded-lg bg-white/15 border border-white/15 shadow-sm"
          >
            {(
              [
                { id: 'live', label: 'Live' },
                { id: 'global_rank', label: 'Rank' },
                { id: 'rank', label: 'Playlist Rank' },
                { id: 'hours', label: 'Hours' },
                { id: 'recent', label: 'Recent' },
                { id: 'offline', label: 'Offline Longest' },
                { id: 'added', label: 'Newly Added' },
                { id: 'name', label: 'A–Z' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-pill-active={sortMode === opt.id ? 'true' : undefined}
                onClick={() => setSortMode(opt.id)}
                className={`relative z-10 px-2 py-1 rounded-lg font-medium transition-colors ${
                  sortMode === opt.id
                    ? 'text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </SlidingPillTrack>

          {/* Compact Add Model Button */}
          <button
            type="button"
            onClick={onAddModel}
            title="Add Model"
            data-tour="home-add-model"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-all active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>
      </div>

      {/* Model Case File Directory Grid */}
      <div className="flex-1 overflow-y-auto p-5">
        {filteredModels.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16">
            <Users className="w-10 h-10 text-slate-500 mb-3" />
            <div className="text-sm font-medium text-slate-200 mb-1">
              {data.models.length === 0
                ? 'No models added yet'
                : 'No models match this filter'}
            </div>
            <div className="text-xs text-slate-400 mb-4">
              {data.models.length === 0
                ? 'Add a model to create her Case File and start tracking.'
                : 'Try clearing the search or switching filters.'}
            </div>
            {data.models.length === 0 ? (
              <button
                type="button"
                onClick={onAddModel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Model
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setTierFilter('all');
                  setTagFilter('all');
                  setFilterMode('all');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
                Reset Filters
              </button>
            )}
          </div>
        ) : (() => {
          const homeChunk = homeChunked;
          const visibleModels = filteredModels.slice(0, homeChunk.limit);
          const gridClass =
            'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4';
          return (
          <>
          <div ref={homeGridRef} className={gridClass}>
            {visibleModels.map(
              (
                {
                  model,
                  isLive,
                  isRec,
                  isAutoDvr,
                  summary,
                  usual,
                  review,
                  tier,
                  thumbSrc,
                }: {
                  model: ModelRecord;
                  isLive: boolean;
                  isRec: boolean;
                  isAutoDvr: boolean;
                  summary: ReturnType<typeof computeActivitySummary>;
                  usual: ReturnType<typeof getUsuallyLiveNowMeta>;
                  review: ReturnType<typeof reviewHelper.getStatus>;
                  tier: { name: string; color: string; order: number; autoDvr: boolean };
                  thumbSrc: string;
                },
                idx: number
              ) => {
                const lastLiveLabel = isLive
                  ? 'Live now'
                  : model.lastSeenLiveAt
                    ? formatRelativeAge(model.lastSeenLiveAt)
                    : 'Not seen yet';
                const staggerDelay = idx < 15 ? `${idx * 18}ms` : undefined;

                return (
                  <div
                    key={model.id}
                    data-flip-id={model.id}
                    onClick={() => onOpenCaseFile(model.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenCaseFile(model.id);
                      }
                    }}
                    style={staggerDelay ? { animationDelay: staggerDelay } : undefined}
                    title={`Open ${model.displayName || model.username}'s Case File`}
                    className={`animate-card-enter group liquid-card rounded-2xl overflow-hidden text-left cursor-pointer hover:border-indigo-400/50 hover:shadow-xl hover:shadow-indigo-500/10 transition-[border-color,opacity,box-shadow] flex flex-col focus:outline-none focus:ring-2 focus:ring-indigo-400/60 ${
                      newlyLiveIds.has(model.id) ? 'animate-live-halo border-emerald-400/60' : ''
                    }`}
                  >
                    {/* 16:9 Media Header */}
                    <div
                      onMouseMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const ratio = Math.min(0.99, Math.max(0, (e.clientX - rect.left) / rect.width));
                        setScrubHover({ id: model.id, ratio });
                      }}
                      onMouseLeave={() =>
                        setScrubHover((prev) => (prev?.id === model.id ? null : prev))
                      }
                      className="aspect-video w-full bg-black/50 relative overflow-hidden"
                    >
                      {thumbSrc && !failedThumbUrls.has(thumbSrc) ? (
                        <img
                          src={thumbSrc}
                          alt={model.username}
                          loading="lazy"
                          onError={() =>
                            setFailedThumbUrls((prev) => {
                              const next = new Set(prev);
                              next.add(thumbSrc);
                              return next;
                            })
                          }
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      ) : (
                        <div
                          className={`w-full h-full bg-gradient-to-br ${getAvatarGradient(
                            model.username
                          )} flex items-center justify-center`}
                        >
                          <span className="text-2xl font-bold text-white/90 tracking-wide">
                            {getInitials(model.displayName || model.username)}
                          </span>
                        </div>
                      )}

                      {(() => {
                        const scrub = vaultScrubByUser.get(model.username.toLowerCase());
                        if (!scrub) return null;
                        return (
                          <StoryboardHoverOverlay
                            storyboardUrl={scrub.storyboardUrl}
                            snapshotUrls={scrub.snapshotUrls}
                            hoverRatio={scrubHover?.id === model.id ? scrubHover.ratio : null}
                          />
                        );
                      })()}

                      <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/75 via-black/25 to-transparent pointer-events-none" />

                      {/* Top Badges */}
                      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5 pointer-events-none">
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/75 backdrop-blur-md border text-white truncate max-w-[125px]"
                          style={{ borderColor: `${tier.color}66` }}
                        >
                          <span
                            className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle"
                            style={{ backgroundColor: tier.color }}
                          />
                          {tier.name}
                        </span>

                        <div className="flex items-center gap-1 shrink-0">
                          {isRec && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-600/90 text-white border border-rose-300/40 shadow-sm">
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                              REC
                            </span>
                          )}
                          {isLive && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/85 text-white border border-emerald-300/40 shadow-sm">
                              <Radio className="w-2.5 h-2.5" />
                              LIVE
                            </span>
                          )}
                          {!isLive && review.offlineBadge === 'red' && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-rose-950/90 text-rose-200 border border-rose-400/60 backdrop-blur-md">
                              {review.offlineBadgeLabel}
                            </span>
                          )}
                          {!isLive && review.offlineBadge === 'pink' && (
                            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-pink-950/85 text-pink-200 border border-pink-400/50 backdrop-blur-md">
                              {review.offlineBadgeLabel}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Bottom Overlay Chips inside Image */}
                      <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-1.5 pointer-events-none">
                        <div className="flex items-center gap-1">
                          {model.pendingTierReview && (
                            <span
                              title={
                                model.pendingTierReview.kind === 'promotion'
                                  ? `Queued for Promotion Review (${
                                      model.pendingTierReview.strikeScoreAtTrigger > 0
                                        ? `+${model.pendingTierReview.strikeScoreAtTrigger}`
                                        : model.pendingTierReview.strikeScoreAtTrigger
                                    } strikes)`
                                  : `Queued for Demotion Review (${model.pendingTierReview.strikeScoreAtTrigger} strikes)`
                              }
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9px] font-bold border backdrop-blur-md ${
                                model.pendingTierReview.kind === 'promotion'
                                  ? 'bg-emerald-950/90 text-emerald-200 border-emerald-400/60'
                                  : 'bg-rose-950/90 text-rose-200 border-rose-400/60'
                              }`}
                            >
                              {model.pendingTierReview.kind === 'promotion'
                                ? 'PROMOTE REVIEW'
                                : 'DEMOTE REVIEW'}
                            </span>
                          )}
                          {!model.pendingTierReview && (model.strikeScore ?? 0) !== 0 && (
                            <span
                              title="Net Case File Strike Balance"
                              className={`px-1.5 py-0.5 rounded-md text-[9px] font-mono font-bold border backdrop-blur-md ${
                                (model.strikeScore ?? 0) > 0
                                  ? 'bg-emerald-950/85 text-emerald-300 border-emerald-400/45'
                                  : 'bg-amber-950/85 text-amber-300 border-amber-400/45'
                              }`}
                            >
                              {(model.strikeScore ?? 0) > 0
                                ? `+${model.strikeScore}`
                                : model.strikeScore}
                            </span>
                          )}
                          {model.thumbnailPinned && (
                            <span
                              title="Pinned snapshot"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[9px] font-semibold bg-black/80 text-emerald-300 border border-emerald-400/45 backdrop-blur-sm"
                            >
                              <Lock className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {model.geoProxyFallback && (
                            <span
                              title={
                                model.lastWorkingProxyRegion
                                  ? `Proxy Module Enabled (Last Route: ${model.lastWorkingProxyRegion})`
                                  : 'Proxy Module Geo-Block Fallback Enabled'
                              }
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-orange-950/90 text-orange-200 border border-orange-400/60 backdrop-blur-md"
                            >
                              <Globe className="w-2.5 h-2.5 text-orange-300" />
                            </span>
                          )}
                          {usual.isUsuallyLiveNow && (
                            <span
                              title={usual.label}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold border backdrop-blur-md ${
                                usual.isExpectedSoon
                                  ? 'bg-cyan-950/85 text-cyan-200 border-cyan-400/55'
                                  : 'bg-indigo-950/85 text-indigo-200 border-indigo-400/55'
                              }`}
                            >
                              <Sparkles className="w-2.5 h-2.5" />
                              {usual.badgeText || 'Usual'}
                            </span>
                          )}
                        </div>

                        {model.cbexplorerAdded && (
                          <span
                            title="On Watchlist"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/85 text-white border border-emerald-300/35"
                          >
                            <CheckCircle2 className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Frosted Card Body */}
                    <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className="text-sm font-semibold text-white truncate">
                                {model.displayName || model.username}
                              </div>
                              {sortMode === 'global_rank' && (() => {
                                const gMeta = globalRankById.get(model.id);
                                if (!gMeta) return null;
                                const delta = globalRankDeltas.get(model.id) ?? 0;
                                const prevRank = gMeta.globalRank + delta;
                                return (
                                  <span className="inline-flex items-center gap-1 shrink-0">
                                    <span
                                      title={`Global Model Rank #${gMeta.globalRank} of ${gMeta.globalCount}`}
                                      className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/35"
                                    >
                                      #{gMeta.globalRank}
                                    </span>
                                    {delta > 0 && (
                                      <span
                                        title={`Climbed ${delta} rank${delta === 1 ? '' : 's'} (#${prevRank} → #${gMeta.globalRank})`}
                                        className="px-1 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40"
                                      >
                                        ▲ +{delta}
                                      </span>
                                    )}
                                    {delta < 0 && (
                                      <span
                                        title={`Dropped ${Math.abs(delta)} rank${Math.abs(delta) === 1 ? '' : 's'} (#${prevRank} → #${gMeta.globalRank})`}
                                        className="px-1 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-400/40"
                                      >
                                        ▼ {delta}
                                      </span>
                                    )}
                                  </span>
                                );
                              })()}
                              {sortMode === 'rank' && (() => {
                                const rankMeta = playlistRankById.get(model.id);
                                if (!rankMeta) return null;
                                return (
                                  <span
                                    title={`Playlist Rank #${rankMeta.tierRank} of ${rankMeta.tierCount} in ${tier.name}`}
                                    className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/35 shrink-0"
                                  >
                                    #{rankMeta.tierRank}
                                  </span>
                                );
                              })()}
                            </div>
                            <div className="text-[11px] font-mono text-indigo-300/90 truncate">
                              @{model.username}
                            </div>
                            {model.tierId === 'inbox' &&
                              (model.autoDemotedFromTierName || model.autoDemotedFromTierId) &&
                              (() => {
                                const prevTier = model.autoDemotedFromTierId
                                  ? data.tiers.find((t) => t.id === model.autoDemotedFromTierId)
                                  : undefined;
                                const prevName = prevTier?.name || model.autoDemotedFromTierName;
                                if (!prevName) return null;
                                return (
                                  <div
                                    className="mt-1 flex items-center gap-1.5 flex-wrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <span
                                      title={
                                        model.autoDemotedAt
                                          ? `Auto-demoted from ${prevName} on ${new Date(model.autoDemotedAt).toLocaleDateString()} after 1mo+ offline`
                                          : `Previously in ${prevName}`
                                      }
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-amber-500/15 text-amber-200 border border-amber-400/35 max-w-full truncate"
                                    >
                                      {prevTier?.color && (
                                        <span
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: prevTier.color }}
                                        />
                                      )}
                                      <span className="truncate">Prev: {prevName}</span>
                                    </span>
                                    {prevTier && (
                                      <button
                                        type="button"
                                        onClick={() => moveModelToTier(model.id, prevTier.id)}
                                        title={`Restore @${model.username} back to ${prevTier.name}`}
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/40 transition-colors"
                                      >
                                        <RotateCcw className="w-2.5 h-2.5" />
                                        Restore
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}
                          </div>

                          {/* Minimal Icon-Only Quick Actions */}
                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => onOpenStage(model)}
                              title="Open on Stage"
                              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-indigo-500/25 border border-white/10 text-slate-300 hover:text-white transition-all"
                            >
                              <MonitorPlay className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenVault(model.username)}
                              title="Open Model Vault"
                              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-indigo-500/25 border border-white/10 text-slate-300 hover:text-white transition-all"
                            >
                              <FolderArchive className="w-3.5 h-3.5" />
                            </button>
                            {desktopBridge.isElectron() && (() => {
                              const globalDvrOn = Boolean(data.settings.dvr?.enabled);
                              const modelPausedRem = formatDvrPauseRemaining(model.autoDvrPausedUntil);
                              const isModelPaused = Boolean(modelPausedRem);
                              const dvrBlocked = !globalDvrOn || Boolean(dvrStatus?.pausedByGuardrail);
                              return (
                                <div className="relative group/dvr flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isModelPaused) {
                                        pauseModelAutoDvr(model.id, null);
                                        return;
                                      }
                                      if (!model.autoDvr && tier.autoDvr) {
                                        notify(
                                          `@${model.username} already inherits Auto-DVR from Tier "${tier.name}". Hover or pick a Pause timer to pause temporarily.`,
                                          'info'
                                        );
                                        return;
                                      }
                                      const nextEnabled = !model.autoDvr;
                                      toggleModelAutoDvr(model.id);
                                      if (nextEnabled && !globalDvrOn) {
                                        notify(
                                          `Armed model Auto-DVR for @${model.username}, but Global Auto-DVR is currently OFF in Settings -> DVR & Vault.`,
                                          'warning'
                                        );
                                      }
                                    }}
                                    title={
                                      isModelPaused
                                        ? `DVR Paused (${modelPausedRem}) — click to Resume immediately`
                                        : !globalDvrOn && isAutoDvr
                                          ? 'Auto-DVR Armed (Global Auto-DVR is OFF in Settings)'
                                          : dvrStatus?.pausedByGuardrail && isAutoDvr
                                            ? `Auto-DVR Armed (${dvrStatus.pausedByGuardrail})`
                                            : model.autoDvr
                                              ? 'Auto-DVR Enabled (click to turn off)'
                                              : isAutoDvr
                                                ? `Auto-DVR Active via Tier "${tier.name}"`
                                                : 'Enable Auto-DVR for this model'
                                    }
                                    className={`inline-flex items-center gap-1 p-1.5 rounded-lg border transition-all ${
                                      isModelPaused
                                        ? 'bg-amber-500/20 border-amber-400/55 text-amber-200 px-2'
                                        : isAutoDvr && dvrBlocked
                                          ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                                          : model.autoDvr
                                            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                                            : isAutoDvr
                                              ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300'
                                              : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/10 text-slate-400 hover:text-white'
                                    }`}
                                  >
                                    <Video className="w-3.5 h-3.5" />
                                    {isModelPaused && (
                                      <span className="text-[10px] font-mono font-semibold whitespace-nowrap">
                                        {modelPausedRem}
                                      </span>
                                    )}
                                  </button>
                                  {isAutoDvr && !isModelPaused && (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        const ms = Number(e.target.value);
                                        if (Number.isFinite(ms) && ms > 0) {
                                          pauseModelAutoDvr(model.id, ms);
                                        }
                                      }}
                                      title="Pause DVR for this model for a set duration"
                                      className="w-5 h-7 rounded-lg bg-white/[0.06] hover:bg-amber-500/20 border border-white/10 text-[10px] text-amber-200 cursor-pointer text-center"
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
                          </div>
                        </div>
                      </div>

                      {(() => {
                        const manual = model.tags ?? [];
                        const liveOnly = (model.liveTags ?? []).filter(
                          (lt) => !manual.some((mt) => mt.toLowerCase() === lt.toLowerCase())
                        );
                        const combined = [
                          ...manual.map((t) => ({ tag: t, live: false })),
                          ...liveOnly.map((t) => ({ tag: t, live: true })),
                        ];
                        if (combined.length === 0) return null;
                        const visibleTags = combined.slice(0, 3);
                        const extraCount = combined.length - visibleTags.length;
                        return (
                          <div
                            className="flex flex-wrap items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {visibleTags.map(({ tag, live }) => (
                              <button
                                key={`${live ? 'l' : 'm'}-${tag}`}
                                type="button"
                                onClick={() =>
                                  setTagFilter((prev) =>
                                    prev.toLowerCase() === tag.toLowerCase() ? 'all' : tag
                                  )
                                }
                                title={`Filter by #${tag}`}
                                className={`px-1.5 py-0.5 rounded text-[9px] font-medium border truncate max-w-[100px] transition-colors ${
                                  tagFilter.toLowerCase() === tag.toLowerCase()
                                    ? 'bg-indigo-600 text-white border-indigo-400'
                                    : live
                                      ? 'bg-cyan-500/15 text-cyan-200 border-cyan-500/30 hover:bg-cyan-500/25'
                                      : 'bg-indigo-500/15 text-indigo-200 border-indigo-500/30 hover:bg-indigo-500/25'
                                }`}
                              >
                                #{tag}
                              </button>
                            ))}
                            {extraCount > 0 && (
                              <span className="text-[9px] text-[var(--text-muted)] font-mono">
                                +{extraCount}
                              </span>
                            )}
                          </div>
                        );
                      })()}

                      <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {summary.tracked30DayHours}h / 30d
                        </span>
                        <span className="truncate">{lastLiveLabel}</span>
                      </div>
                    </div>
                  </div>
                );
              }
            )}
          </div>
          {homeChunk.hasMore && (
            <div ref={homeChunk.sentinelRef} className="flex justify-center pt-5 pb-2">
              <button
                type="button"
                onClick={homeChunk.showAll}
                className="px-4 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 transition-colors"
              >
                Show all remaining ({filteredModels.length - visibleModels.length} more)
              </button>
            </div>
          )}
          </>
          );
        })()}
      </div>
    </div>
  );
};
