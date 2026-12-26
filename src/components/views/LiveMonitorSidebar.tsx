import React, { useMemo } from 'react';
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  FileText,
  LayoutGrid,
  PanelLeftClose,
  PictureInPicture2,
  Pin,
  PinOff,
  Radio,
  Search,
  SlidersHorizontal,
  Users,
  Video,
  X,
  Zap,
} from 'lucide-react';
import {
  ActiveRecordingStatus,
  LiveRoomInfo,
  ModelRecord,
  PipState,
  TierDefinition,
} from '../../types/models';
import { UsuallyLiveNowMeta } from '../../utils/activityStats';
import { ReviewStatus } from '../../utils/review';
import { TagCountItem } from '../../utils/tagSearch';
import { ModelAvatar } from '../common/ModelAvatar';
import { TagFilterDropdown } from '../common/TagFilterDropdown';
import { SlidingPillTrack } from '../common/SlidingPillTrack';

export type SidebarSortMode = 'viewers' | 'hours' | 'name';

export interface SidebarModelEntry {
  model: ModelRecord;
  live?: LiveRoomInfo;
  isDue: boolean;
  review: ReviewStatus;
  usuallyNow: UsuallyLiveNowMeta;
  tracked30dHours: number;
  isAutoDvr: boolean;
}

export interface SidebarTierGroup {
  id: string;
  name: string;
  color: string;
  items: SidebarModelEntry[];
  liveCount: number;
  totalCount: number;
}

interface LiveMonitorSidebarProps {
  totalModelsCount: number;
  totalLiveCount: number;
  totalDueCount: number;
  totalDvrCount: number;
  onlyLive: boolean;
  onSetOnlyLive: (next: boolean) => void;
  dueOnly: boolean;
  onToggleDueOnly: () => void;
  dvrOnly: boolean;
  onToggleDvrOnly: () => void;
  sortMode: SidebarSortMode;
  onCycleSortMode: () => void;
  search: string;
  onSearchChange: (next: string) => void;
  tierFilter: string;
  onTierFilterChange: (next: string) => void;
  tagFilter: string;
  onTagFilterChange: (next: string) => void;
  tagStats: TagCountItem[];
  sortedTiers: TierDefinition[];
  inboxName: string;
  liveCountByTier: Map<string, number>;
  groupedByWatchlist: SidebarTierGroup[];
  activeRecordingsByUsername: Record<string, ActiveRecordingStatus>;
  enrichedModelsById: Map<string, SidebarModelEntry>;
  collapsedTiers: Set<string>;
  onToggleCollapseTier: (tierId: string) => void;
  onToggleCollapseAll: () => void;
  activeModelId: string | null;
  layoutMode: 'grid' | 'wall' | 'single';
  pinnedModelIds: Set<string>;
  wallIds: string[];
  pipState: PipState;
  livePollingLoading: boolean;
  onRefreshLiveFeed: () => void;
  onOpenTierManager: () => void;
  onHideRail: () => void;
  onOpenImport: () => void;
  onSelectModelToStage: (modelId: string) => void;
  onTogglePin: (modelId: string) => void;
  onOpenPip: (username: string) => void;
  onEditModel: (model: ModelRecord) => void;
  onPullOnlineToWall: (models: ModelRecord[], label: string) => void;
  onJumpToResortDue: () => void;
  onResetAllFilters: () => void;
}

function formatCompactViewers(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1)}k`;
  }
  return String(count);
}

export const LiveMonitorSidebar: React.FC<LiveMonitorSidebarProps> = ({
  totalModelsCount,
  totalLiveCount,
  totalDueCount,
  totalDvrCount,
  onlyLive,
  onSetOnlyLive,
  dueOnly,
  onToggleDueOnly,
  dvrOnly,
  onToggleDvrOnly,
  sortMode,
  onCycleSortMode,
  search,
  onSearchChange,
  tierFilter,
  onTierFilterChange,
  tagFilter,
  onTagFilterChange,
  tagStats,
  sortedTiers,
  inboxName,
  liveCountByTier,
  groupedByWatchlist,
  activeRecordingsByUsername,
  enrichedModelsById,
  collapsedTiers,
  onToggleCollapseTier,
  onToggleCollapseAll,
  activeModelId,
  layoutMode,
  pinnedModelIds,
  wallIds,
  pipState,
  livePollingLoading,
  onRefreshLiveFeed,
  onOpenTierManager,
  onHideRail,
  onOpenImport,
  onSelectModelToStage,
  onTogglePin,
  onOpenPip,
  onEditModel,
  onPullOnlineToWall,
  onJumpToResortDue,
  onResetAllFilters,
}) => {
  const recordingEntries = useMemo(() => {
    const out: SidebarModelEntry[] = [];
    const activeKeys = new Set(
      Object.keys(activeRecordingsByUsername).map((u) => u.toLowerCase())
    );
    if (activeKeys.size === 0) return out;
    for (const entry of enrichedModelsById.values()) {
      if (activeKeys.has(entry.model.username.toLowerCase())) {
        out.push(entry);
      }
    }
    return out;
  }, [activeRecordingsByUsername, enrichedModelsById]);

  const sortLabel =
    sortMode === 'viewers'
      ? 'Sort: Viewers'
      : sortMode === 'hours'
        ? 'Sort: 30d Hours'
        : 'Sort: A–Z';

  const allCollapsed =
    groupedByWatchlist.length > 0 &&
    groupedByWatchlist.every((g) => collapsedTiers.has(g.id));

  const hasAnyFilter =
    search.trim().length > 0 ||
    tagFilter !== 'all' ||
    tierFilter !== 'all' ||
    dvrOnly ||
    dueOnly;

  return (
    <aside
      data-tour="live-sidebar-panel"
      className="w-72 lg:w-80 shrink-0 my-2 ml-2.5 mb-2.5 rounded-2xl liquid-sidebar-3d flex flex-col min-h-0 min-w-0 overflow-hidden z-10 transition-all duration-300"
    >
      {/* ZONE 1 · Sticky Top Mode & Utilities Bar */}
      <div className="p-2.5 border-b border-[var(--glass-border)] space-y-2 shrink-0 min-w-0">
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <SlidingPillTrack
            activeKey={onlyLive ? `live:${totalLiveCount}` : `all:${totalModelsCount}`}
            className="flex items-center p-0.5 rounded-xl liquid-segmented-pill text-[11px] min-w-0 flex-1"
            pillClassName={`rounded-lg shadow-sm ${onlyLive ? 'bg-emerald-600' : 'bg-indigo-600'}`}
          >
            <button
              type="button"
              data-pill-active={onlyLive ? 'true' : undefined}
              onClick={() => onSetOnlyLive(true)}
              className={`relative z-10 flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg font-semibold truncate transition-colors ${
                onlyLive
                  ? 'text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  onlyLive ? 'bg-white animate-pulse' : 'bg-emerald-400'
                }`}
              />
              <span className="truncate">Live ({totalLiveCount})</span>
            </button>
            <button
              type="button"
              data-pill-active={!onlyLive ? 'true' : undefined}
              onClick={() => onSetOnlyLive(false)}
              className={`relative z-10 flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg font-semibold truncate transition-colors ${
                !onlyLive
                  ? 'text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="truncate">All ({totalModelsCount})</span>
            </button>
          </SlidingPillTrack>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onCycleSortMode}
              title={`${sortLabel} (click to cycle)`}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--input-bg)] hover:bg-indigo-500/15 border border-[var(--glass-border)] transition-colors"
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleCollapseAll}
              title={allCollapsed ? 'Expand all playlists' : 'Collapse all playlists'}
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--input-bg)] hover:bg-indigo-500/15 border border-[var(--glass-border)] transition-colors"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronsDownUp className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenTierManager}
              title="Manage Playlists"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--input-bg)] hover:bg-indigo-500/15 border border-[var(--glass-border)] transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onHideRail}
              title="Hide sidebar panel"
              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--input-bg)] hover:bg-indigo-500/15 border border-[var(--glass-border)] transition-colors"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* ZONE 2 · Search, #Tag Picker & Wrap-Clean Playlist Filter */}
        <div className="space-y-1.5 min-w-0">
          <div className="relative min-w-0" data-tour="live-sidebar-search">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search name, #tags, room..."
              className="studio-input text-xs !pl-8 !pr-7 !py-1.5 w-full"
            />
            {search && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            <TagFilterDropdown
              value={tagFilter}
              onChange={onTagFilterChange}
              tagStats={tagStats}
              compact
              align="left"
              className="flex-1 min-w-0"
              dataTour="live-sidebar-tag-filter"
            />

            <button
              type="button"
              onClick={onToggleDvrOnly}
              title={`Filter to Auto-DVR models (${totalDvrCount})`}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-semibold border shrink-0 transition-colors ${
                dvrOnly
                  ? 'bg-rose-600 text-white border-rose-500 shadow-sm'
                  : 'bg-[var(--input-bg)] text-[var(--text-secondary)] border-[var(--glass-border)] hover:border-rose-400/45'
              }`}
            >
              <Video className="w-3 h-3" />
              <span>DVR</span>
              {totalDvrCount > 0 && (
                <span className="font-mono text-[10px] opacity-85">{totalDvrCount}</span>
              )}
            </button>

            {totalDueCount > 0 && (
              <button
                type="button"
                onClick={onToggleDueOnly}
                title={`Filter to ${totalDueCount} models due for Triage review`}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-semibold border shrink-0 transition-colors ${
                  dueOnly
                    ? 'bg-amber-600 text-white border-amber-500 shadow-sm'
                    : 'bg-amber-500/15 text-amber-300 border-amber-400/40 hover:bg-amber-500/25'
                }`}
              >
                <Zap className="w-3 h-3" />
                <span>{totalDueCount}</span>
              </button>
            )}
          </div>

          {/* Wrap-clean Playlist Pills (Zero Horizontal Scrollbar) */}
          <div className="flex flex-wrap items-center gap-1 pt-0.5 min-w-0">
            <button
              type="button"
              onClick={() => onTierFilterChange('all')}
              className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-colors ${
                tierFilter === 'all'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-[var(--input-bg)] text-[var(--text-secondary)] border-[var(--glass-border)] hover:border-indigo-400/40'
              }`}
            >
              All
            </button>
            {sortedTiers.map((t) => {
              const liveInT = liveCountByTier.get(t.id) ?? 0;
              const active = tierFilter === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onTierFilterChange(active ? 'all' : t.id)}
                  title={`${t.name}${liveInT > 0 ? ` (${liveInT} live)` : ''}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium border max-w-[118px] transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-500 font-semibold'
                      : 'bg-[var(--input-bg)] text-[var(--text-secondary)] border-[var(--glass-border)] hover:border-indigo-400/40'
                  }`}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: t.color }}
                  />
                  <span className="truncate">{t.name}</span>
                  {liveInT > 0 && (
                    <span
                      className={`font-mono font-bold shrink-0 ${
                        active ? 'text-white' : 'text-emerald-300'
                      }`}
                    >
                      {liveInT}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onTierFilterChange(tierFilter === 'inbox' ? 'all' : 'inbox')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium border max-w-[110px] transition-colors ${
                tierFilter === 'inbox'
                  ? 'bg-indigo-600 text-white border-indigo-500 font-semibold'
                  : 'bg-[var(--input-bg)] text-[var(--text-muted)] border-[var(--glass-border)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="truncate">{inboxName}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ZONE 3 · Scrollable Priority Stream Feed */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 space-y-2.5 min-w-0">
        {/* Pinned Recording Now Drawer (auto-shown while >=1 DVR capture is running) */}
        {recordingEntries.length > 0 && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-2 space-y-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-300">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                <span>Recording Now ({recordingEntries.length})</span>
              </div>
              <Radio className="w-3 h-3 text-rose-400 shrink-0" />
            </div>
            <div className="space-y-1">
              {recordingEntries.map(({ model, live }) => (
                <button
                  key={`rec-${model.id}`}
                  type="button"
                  onClick={() => onSelectModelToStage(model.id)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[var(--glass-card-bg)] hover:bg-rose-500/15 border border-[var(--glass-border)] text-left min-w-0 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ModelAvatar
                      username={model.username}
                      displayName={model.displayName}
                      thumbnail={live?.imageUrl || model.thumbnail}
                      size="xs"
                      accentColor="#F43F5E"
                    />
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      @{model.username}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {live && live.numUsers > 0 && (
                      <span className="text-[10px] font-mono text-emerald-300">
                        {formatCompactViewers(live.numUsers)}
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold">
                      REC
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {onlyLive && totalLiveCount === 0 ? (
          <div className="p-4 rounded-xl bg-[var(--glass-card-bg)] border border-[var(--glass-border)] text-center space-y-2.5">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              {livePollingLoading
                ? 'Syncing live status across playlists...'
                : 'No models currently live right now'}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Click <strong>Sync</strong> at top-right to fetch live rooms, or browse offline models.
            </p>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={onRefreshLiveFeed}
                disabled={livePollingLoading}
                className="w-full py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
              >
                {livePollingLoading ? 'Syncing...' : 'Sync Live Now'}
              </button>
              <button
                type="button"
                onClick={() => onSetOnlyLive(false)}
                className="w-full py-1.5 rounded-lg text-xs font-medium bg-[var(--input-bg)] border border-[var(--glass-border)] text-[var(--text-primary)] hover:border-indigo-400/50"
              >
                Show All ({totalModelsCount})
              </button>
            </div>
          </div>
        ) : groupedByWatchlist.length === 0 ? (
          <div className="p-5 text-center text-xs text-[var(--text-muted)] space-y-2.5 rounded-xl bg-[var(--glass-card-bg)] border border-[var(--glass-border)]">
            <p>No models match the active sidebar filters.</p>
            {totalModelsCount === 0 ? (
              <button
                type="button"
                onClick={onOpenImport}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white"
              >
                Import Models
              </button>
            ) : (
              hasAnyFilter && (
                <button
                  type="button"
                  onClick={onResetAllFilters}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--input-bg)] border border-[var(--glass-border)] text-[var(--text-primary)] hover:border-indigo-400/50"
                >
                  <X className="w-3 h-3" />
                  Reset Filters
                </button>
              )
            )}
          </div>
        ) : (
          groupedByWatchlist.map((group) => {
            const isCollapsed = collapsedTiers.has(group.id);
            return (
              <div key={group.id} className="space-y-1 min-w-0">
                {/* Slim Accordion Tier Header */}
                <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-xl bg-[var(--glass-card-bg)] border border-[var(--glass-border)] shadow-sm min-w-0">
                  <button
                    type="button"
                    onClick={() => onToggleCollapseTier(group.id)}
                    className="flex items-center gap-1.5 min-w-0 text-left flex-1"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: group.color }}
                    />
                    <span className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                      {group.name}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-indigo-500/15 text-[var(--text-secondary)] border border-[var(--glass-border)] shrink-0">
                      {onlyLive
                        ? group.items.length
                        : `${group.liveCount}/${group.totalCount}`}
                    </span>
                  </button>

                  {group.liveCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onPullOnlineToWall(
                          group.items.map((i) => i.model),
                          group.name
                        )
                      }
                      title={`Pull ${group.name} live models into Watch Wall`}
                      className="p-1 rounded-lg text-[var(--text-muted)] hover:text-indigo-300 hover:bg-indigo-500/15 shrink-0 transition-colors"
                    >
                      <LayoutGrid className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {!isCollapsed && (
                  <div className="space-y-1 pl-0.5 min-w-0">
                    {group.items.map(({ model, live, isDue, review, usuallyNow, isAutoDvr }) => {
                      const isSelected = activeModelId === model.id && layoutMode === 'single';
                      const isPinned = pinnedModelIds.has(model.id) || wallIds.includes(model.id);
                      const isRec = Boolean(
                        activeRecordingsByUsername[model.username.toLowerCase()]
                      );
                      const isInPip =
                        pipState.isOpen &&
                        pipState.username === model.username.toLowerCase();

                      const primaryLabel = model.displayName?.trim() || model.username;
                      const showHandleSuffix =
                        primaryLabel.toLowerCase() !== model.username.toLowerCase();

                      const manual = model.tags ?? [];
                      const liveOnly = (model.liveTags ?? []).filter(
                        (lt) => !manual.some((mt) => mt.toLowerCase() === lt.toLowerCase())
                      );
                      const rowTags = [
                        ...manual.map((t) => ({ tag: t, isLiveTag: false })),
                        ...liveOnly.map((t) => ({ tag: t, isLiveTag: true })),
                      ];
                      const shownTags = rowTags.slice(0, 2);
                      const extraTagCount = rowTags.length - shownTags.length;

                      return (
                        <div
                          key={model.id}
                          onClick={() => onSelectModelToStage(model.id)}
                          className={`group flex items-center gap-2 px-2 py-1.5 rounded-xl cursor-pointer border min-w-0 overflow-hidden transition-all ${
                            isSelected
                              ? 'bg-indigo-500/20 border-indigo-400/60 shadow-sm'
                              : 'bg-transparent border-transparent hover:bg-[var(--glass-card-bg)] hover:border-[var(--glass-border)]'
                          }`}
                        >
                          {/* Avatar with Corner Status / REC Dot */}
                          <div className="relative shrink-0">
                            <ModelAvatar
                              username={model.username}
                              displayName={model.displayName}
                              thumbnail={live?.imageUrl || model.thumbnail}
                              size="xs"
                              accentColor={group.color}
                            />
                            <span
                              title={
                                isRec
                                  ? 'Recording active'
                                  : live
                                    ? `${live.currentShow} (${live.numUsers} viewers)`
                                    : 'Offline'
                              }
                              className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[var(--bg-surface)] ${
                                isRec
                                  ? 'bg-rose-500 animate-pulse'
                                  : live
                                    ? 'bg-emerald-400 animate-pulse'
                                    : 'bg-slate-400/80'
                              }`}
                            />
                          </div>

                          {/* 2-Line Body */}
                          <div className="flex-1 min-w-0 space-y-0.5">
                            {/* Line 1: Zero-Duplication Identity + Telemetry / Hover Actions */}
                            <div className="flex items-center justify-between gap-1.5 min-w-0">
                              <div className="flex items-baseline gap-1 min-w-0">
                                <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                                  {showHandleSuffix ? primaryLabel : `@${model.username}`}
                                </span>
                                {showHandleSuffix && (
                                  <span className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                                    @{model.username}
                                  </span>
                                )}
                              </div>

                              {/* Idle Telemetry (hidden smoothly on row hover) */}
                              <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
                                {isAutoDvr && (
                                  <span
                                    title={isRec ? 'Recording' : 'Auto-DVR Armed'}
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      isRec ? 'bg-rose-500 animate-pulse' : 'bg-rose-400'
                                    }`}
                                  />
                                )}
                                {usuallyNow.isUsuallyLiveNow && (
                                  <span
                                    title={usuallyNow.label}
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border shrink-0 ${
                                      usuallyNow.isExpectedSoon
                                        ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/40'
                                        : 'bg-indigo-500/15 text-indigo-300 border-indigo-400/40'
                                    }`}
                                  >
                                    {usuallyNow.confidencePct}%
                                  </span>
                                )}
                                {live && live.numUsers > 0 && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold text-emerald-300 shrink-0">
                                    <Users className="w-2.5 h-2.5" />
                                    {formatCompactViewers(live.numUsers)}
                                  </span>
                                )}
                              </div>

                              {/* Hover Quick-Action Bar (Wall · Audio PiP · Case File) */}
                              <div
                                className="hidden group-hover:flex items-center gap-0.5 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => onTogglePin(model.id)}
                                  title={
                                    isPinned
                                      ? 'Remove from Watch Wall'
                                      : 'Pin to Watch Wall'
                                  }
                                  className={`p-1 rounded-md border transition-colors ${
                                    isPinned
                                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
                                      : 'bg-[var(--input-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border-[var(--glass-border)]'
                                  }`}
                                >
                                  {isPinned ? (
                                    <PinOff className="w-3 h-3" />
                                  ) : (
                                    <Pin className="w-3 h-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenPip(model.username)}
                                  title={
                                    isInPip
                                      ? 'Close PiP Window'
                                      : 'Open Audio PiP Window'
                                  }
                                  className={`p-1 rounded-md border transition-colors ${
                                    isInPip
                                      ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
                                      : 'bg-[var(--input-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border-[var(--glass-border)]'
                                  }`}
                                >
                                  <PictureInPicture2 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onEditModel(model)}
                                  title="Open Case File"
                                  className="p-1 rounded-md bg-[var(--input-bg)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--glass-border)] transition-colors"
                                >
                                  <FileText className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {/* Line 2: Clickable #Tags + Status / Offline / Due Context */}
                            <div className="flex items-center justify-between gap-1 min-w-0">
                              <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                                {shownTags.map(({ tag, isLiveTag }) => (
                                  <button
                                    key={`${isLiveTag ? 'l' : 'm'}-${tag}`}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onTagFilterChange(
                                        tagFilter.toLowerCase() === tag.toLowerCase()
                                          ? 'all'
                                          : tag
                                      );
                                    }}
                                    title={`Filter by #${tag}`}
                                    className={`px-1 py-0.2 rounded text-[9px] font-medium border truncate max-w-[74px] transition-colors ${
                                      tagFilter.toLowerCase() === tag.toLowerCase()
                                        ? 'bg-indigo-600 text-white border-indigo-500'
                                        : isLiveTag
                                          ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30 hover:bg-cyan-500/25'
                                          : 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/25'
                                    }`}
                                  >
                                    #{tag}
                                  </button>
                                ))}
                                {extraTagCount > 0 && (
                                  <span className="text-[9px] font-mono text-[var(--text-muted)] shrink-0">
                                    +{extraTagCount}
                                  </span>
                                )}
                                {shownTags.length === 0 && live?.currentShow && (
                                  <span className="text-[10px] text-[var(--text-muted)] truncate capitalize">
                                    {live.currentShow} show
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {!live && review.offlineBadge === 'red' && (
                                  <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-400/40 shrink-0">
                                    1mo+
                                  </span>
                                )}
                                {!live && review.offlineBadge === 'pink' && (
                                  <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-pink-500/15 text-pink-300 border border-pink-400/40 shrink-0">
                                    2w+
                                  </span>
                                )}
                                {isDue && (
                                  <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/40 shrink-0">
                                    Due
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {totalDueCount > 0 && (
        <div className="p-2 border-t border-[var(--glass-border)] shrink-0">
          <button
            type="button"
            onClick={onJumpToResortDue}
            className="w-full py-1.5 rounded-xl text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/40 inline-flex items-center justify-center gap-1.5 transition-all"
          >
            <Zap className="w-3.5 h-3.5" />
            Triage {totalDueCount} Due
          </button>
        </div>
      )}
    </aside>
  );
};
