import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  CalendarClock,
  Clock,
  ExternalLink,
  Flame,
  Layers,
  Moon,
  Radio,
  Search,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import {
  computeWatchlistScheduleMatrix,
  ScheduleConsistencyMode,
  ScheduleMatrixCell,
} from '../../utils/activityStats';
import { ModelAvatar } from '../common/ModelAvatar';
import { SlidingPillTrack } from '../common/SlidingPillTrack';

interface ScheduleMatrixModalProps {
  open: boolean;
  onClose: () => void;
  onSelectModel?: (modelId: string) => void;
}

type MetricMode = 'avg_concurrent' | 'density' | 'volume';
type TimeFilter = 'all' | 'night' | 'morning' | 'afternoon' | 'prime';

const TIME_FILTER_CONFIGS: Record<
  TimeFilter,
  { label: string; icon: React.ReactNode; range: [number, number]; desc: string }
> = {
  all: {
    label: 'All 24 Hours',
    icon: <Clock className="w-3.5 h-3.5" />,
    range: [0, 23],
    desc: '00:00 – 24:00 (Full 7-Day Week)',
  },
  prime: {
    label: 'Prime Time',
    icon: <Sunset className="w-3.5 h-3.5 text-amber-400" />,
    range: [18, 23],
    desc: '18:00 – 24:00 (6 PM – Midnight)',
  },
  afternoon: {
    label: 'Afternoon',
    icon: <Sun className="w-3.5 h-3.5 text-yellow-400" />,
    range: [12, 17],
    desc: '12:00 – 18:00 (12 PM – 6 PM)',
  },
  morning: {
    label: 'Morning',
    icon: <Sunrise className="w-3.5 h-3.5 text-sky-400" />,
    range: [6, 11],
    desc: '06:00 – 12:00 (6 AM – 12 PM)',
  },
  night: {
    label: 'Late Night',
    icon: <Moon className="w-3.5 h-3.5 text-indigo-400" />,
    range: [0, 5],
    desc: '00:00 – 06:00 (Midnight – 6 AM)',
  },
};

function formatHour12(h: number): string {
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

export const ScheduleMatrixModal: React.FC<ScheduleMatrixModalProps> = ({
  open,
  onClose,
  onSelectModel,
}) => {
  const { data, liveRoomsByUsername } = useAppStore();
  const [selectedTierId, setSelectedTierId] = useState<string>('all');
  const [consistencyMode, setConsistencyMode] =
    useState<ScheduleConsistencyMode>('consistent');
  const [metricMode, setMetricMode] = useState<MetricMode>('avg_concurrent');
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('all');
  const [inspectorSearch, setInspectorSearch] = useState<string>('');
  const [selectedCellCoord, setSelectedCellCoord] = useState<{
    dayIndex: number;
    hour: number;
  } | null>(null);
  const [shouldRender, setShouldRender] = useState(open);
  const [isClosing, setIsClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      setIsClosing(false);
      return;
    }
    if (!shouldRender) return;
    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setIsClosing(false);
      setShouldRender(false);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [open, shouldRender]);
  const [now, setNow] = useState(() => new Date());
  const backdropMouseDownRef = useRef(false);

  // Keep current clock ticking every 30s
  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  // Compute schedule matrix
  const matrixResult = useMemo(() => {
    return computeWatchlistScheduleMatrix(data.models, {
      tierId: selectedTierId,
      tiers: data.tiers,
      consistencyMode,
      now,
    });
  }, [data.models, data.tiers, selectedTierId, consistencyMode, now]);

  const autoDvrModelIds = useMemo(() => {
    const tierAutoDvrMap = new Map<string, boolean>(
      data.tiers.map((t) => [t.id, Boolean(t.autoDvr)])
    );
    const set = new Set<string>();
    for (const m of data.models) {
      if (m.autoDvr || tierAutoDvrMap.get(m.tierId)) {
        set.add(m.id);
      }
    }
    return set;
  }, [data.models, data.tiers]);

  // Default selected cell to current local day & hour on open / filter change
  useEffect(() => {
    if (!open) return;
    const currentNow = new Date();
    setSelectedCellCoord({
      dayIndex: (currentNow.getDay() + 6) % 7,
      hour: currentNow.getHours(),
    });
  }, [open, selectedTierId]);

  // Escape to close
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Reset active inspector search when switching cells so small cells cannot hide an active query
  useEffect(() => {
    setInspectorSearch('');
  }, [selectedCellCoord?.dayIndex, selectedCellCoord?.hour]);

  if (!shouldRender) return null;

  const curDayIndex = (now.getDay() + 6) % 7; // Mon=0..Sun=6
  const curHour = now.getHours();

  // Find currently selected cell
  const selectedCell: ScheduleMatrixCell | null = selectedCellCoord
    ? matrixResult.matrix[selectedCellCoord.dayIndex]?.[selectedCellCoord.hour] || null
    : null;

  const tierMap = new Map(data.tiers.map((t) => [t.id, t]));

  // Local time formatted string
  const localTimeFormatted = now.toLocaleTimeString(undefined, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  // Filter visible hours based on timeFilter
  const [filterStartHour, filterEndHour] = TIME_FILTER_CONFIGS[timeFilter].range;
  const visibleHours = Array.from(
    { length: filterEndHour - filterStartHour + 1 },
    (_, i) => filterStartHour + i
  );

  // Jump helpers
  const handleJumpToPeak = () => {
    if (matrixResult.peakWindow) {
      setSelectedCellCoord({
        dayIndex: matrixResult.peakWindow.dayIndex,
        hour: matrixResult.peakWindow.startHour,
      });
      if (
        matrixResult.peakWindow.startHour < filterStartHour ||
        matrixResult.peakWindow.startHour > filterEndHour
      ) {
        setTimeFilter('all');
      }
    }
  };

  const handleJumpToNow = () => {
    setSelectedCellCoord({
      dayIndex: curDayIndex,
      hour: curHour,
    });
    if (curHour < filterStartHour || curHour > filterEndHour) {
      setTimeFilter('all');
    }
  };

  // Filtered inspector models (live models first, then schedule reliability & duration)
  const inspectorModels = (selectedCell?.models || [])
    .filter((item) => {
      if (!inspectorSearch.trim()) return true;
      const q = inspectorSearch.toLowerCase();
      return (
        item.username.toLowerCase().includes(q) ||
        item.displayName.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aLive = liveRoomsByUsername[a.username.toLowerCase()] ? 1 : 0;
      const bLive = liveRoomsByUsername[b.username.toLowerCase()] ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      if (b.occurrences30d !== a.occurrences30d) return b.occurrences30d - a.occurrences30d;
      if (b.recencyScore !== a.recencyScore) return b.recencyScore - a.recencyScore;
      return b.minutes - a.minutes;
    });

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-black/80 backdrop-blur-xl ${
        isClosing
          ? 'animate-modal-backdrop-out pointer-events-none'
          : 'animate-modal-backdrop-in'
      }`}
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!isClosing && backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full max-w-[1400px] h-[92vh] max-h-[920px] flex flex-col rounded-3xl liquid-glass border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden text-slate-100 ${
          isClosing ? 'animate-modal-panel-out' : 'animate-modal-panel-in'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Specular Ambient Header Glow (Luminous Cyan & Royal Azure Aura) */}
        <div className="absolute top-0 inset-x-[16.666%] h-36 bg-gradient-to-b from-cyan-400/30 via-sky-500/18 to-transparent blur-2xl pointer-events-none rounded-t-3xl z-0" />
        <div className="absolute top-0 left-1/3 right-1/3 h-24 bg-gradient-to-b from-blue-500/25 via-indigo-600/15 to-transparent blur-xl pointer-events-none rounded-t-3xl z-0" />

        {/* Modal Top Header */}
        <header className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-4 shrink-0 relative z-10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500/30 to-purple-600/40 border border-indigo-400/50 flex items-center justify-center text-indigo-300 shadow-[inset_0_1px_1px_rgba(255,255,255,0.4)] shrink-0">
              <CalendarClock className="w-5 h-5 text-indigo-200" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-white tracking-tight">
                  Watchlist Peak Hours Schedule Matrix
                </h2>
                <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-500/35">
                  30-Day Intelligence
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                Historical broadcast presence, concurrent model density &amp; optimal viewing windows
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Quick Navigation Jump Chips */}
            <button
              type="button"
              onClick={handleJumpToPeak}
              title="Jump to Peak Streaming Window"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full liquid-pill text-xs font-semibold text-amber-300 hover:text-white border-amber-500/30 hover:border-amber-400/60 bg-amber-500/10 hover:bg-amber-500/20 transition-all active:scale-95"
            >
              <Flame className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
              <span>Peak Window</span>
            </button>

            <button
              type="button"
              onClick={handleJumpToNow}
              title="Jump to Current Hour / Today"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full liquid-pill text-xs font-semibold text-emerald-300 hover:text-white border-emerald-500/30 hover:border-emerald-400/60 bg-emerald-500/10 hover:bg-emerald-500/20 transition-all active:scale-95"
            >
              <Radio className="w-3 h-3 text-emerald-400" />
              <span>Jump to Now</span>
            </button>

            {/* Local Clock */}
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full liquid-pill text-xs text-slate-300">
              <Clock className="w-3.5 h-3.5 text-indigo-400" />
              <span className="font-mono font-medium">{localTimeFormatted}</span>
              <span className="text-slate-500 text-[10px]">(Local)</span>
            </div>

            {/* Close Button */}
            <button
              type="button"
              onClick={onClose}
              title="Close"
              className="w-8 h-8 rounded-full liquid-pill flex items-center justify-center text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Compact Glass KPI Strip (Space-Saving 4-in-1 ribbon) */}
        <div className="px-5 py-2.5 bg-black/35 border-b border-white/[0.08] grid grid-cols-2 lg:grid-cols-4 gap-2.5 shrink-0 text-xs">
          {/* KPI 1: Peak Window */}
          <div
            onClick={handleJumpToPeak}
            className="p-2.5 rounded-xl liquid-glass border border-white/[0.08] hover:border-amber-500/40 cursor-pointer transition-all group flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1">
                <Flame className="w-3 h-3 text-amber-400" />
                <span>Peak Window</span>
              </div>
              <div className="text-sm font-bold text-white font-mono mt-0.5 truncate group-hover:text-amber-200 transition-colors">
                {matrixResult.peakWindow.modelCount > 0
                  ? matrixResult.peakWindow.label
                  : 'Accumulating'}
              </div>
              <div className="text-[10px] text-amber-400 font-medium">
                ~{matrixResult.peakWindow.avgConcurrent} avg / wk ({matrixResult.peakWindow.modelCount} pool • {matrixResult.peakWindow.totalHours}h)
              </div>
            </div>
          </div>

          {/* KPI 2: Live Right Now */}
          <div
            onClick={handleJumpToNow}
            className="p-2.5 rounded-xl liquid-glass border border-white/[0.08] hover:border-emerald-500/40 cursor-pointer transition-all group flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1">
                <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                <span>Expected Right Now</span>
              </div>
              <div className="text-sm font-bold text-white font-mono mt-0.5 group-hover:text-emerald-200 transition-colors">
                {matrixResult.currentSlot.avgConcurrent} avg{' '}
                <span className="text-xs text-slate-400 font-normal">
                  ({matrixResult.currentSlot.activeModelCount} pool)
                </span>
              </div>
              <div className="text-[10px] text-emerald-400 font-medium truncate">
                {curHour}:00 slot • {matrixResult.upcoming2Hours.expectedModelCount} more in next 2h
              </div>
            </div>
          </div>

          {/* KPI 3: Most Active Day */}
          <div className="p-2.5 rounded-xl liquid-glass border border-white/[0.08] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1">
                <Calendar className="w-3 h-3 text-sky-400" />
                <span>Busiest Day</span>
              </div>
              <div className="text-sm font-bold text-white mt-0.5 truncate">
                {matrixResult.mostActiveDay.dayName}
              </div>
              <div className="text-[10px] text-sky-400 font-medium">
                {matrixResult.mostActiveDay.totalHours}h combined • {matrixResult.mostActiveDay.activeModelCount} models
              </div>
            </div>
          </div>

          {/* KPI 4: Watchlist Coverage */}
          <div className="p-2.5 rounded-xl liquid-glass border border-white/[0.08] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold flex items-center gap-1">
                <Users className="w-3 h-3 text-indigo-400" />
                <span>Watchlist Coverage</span>
              </div>
              <div className="text-sm font-bold text-white font-mono mt-0.5">
                {matrixResult.modelsWithScheduleData} / {matrixResult.totalModelsConsidered}{' '}
                <span className="text-xs text-indigo-300 font-normal">
                  (
                  {matrixResult.totalModelsConsidered > 0
                    ? Math.round(
                        (matrixResult.modelsWithScheduleData /
                          matrixResult.totalModelsConsidered) *
                          100
                      )
                    : 0}
                  %)
                </span>
              </div>
              <div className="text-[10px] text-slate-400 font-medium">
                {matrixResult.totalBroadcastHours30d}h logged over 30 days
              </div>
            </div>
          </div>
        </div>

        {/* Filter & Metric Control Bar */}
        <div className="px-5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-white/[0.01] shrink-0 text-xs">
          {/* Left: Playlist / Tier Selector */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-slate-400 mr-1 flex items-center gap-1 font-medium text-[11px]">
              <Layers className="w-3 h-3 text-indigo-400" />
              Playlist:
            </span>
            <button
              type="button"
              onClick={() => setSelectedTierId('all')}
              className={`px-2.5 py-1 rounded-xl text-xs font-semibold transition-all ${
                selectedTierId === 'all'
                  ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-400/50'
                  : 'liquid-pill text-slate-400 hover:text-white'
              }`}
            >
              All Playlists ({data.models.filter((m) => !m.deletedAt).length})
            </button>
            {data.tiers.map((tier) => {
              const count = data.models.filter(
                (m) => m.tierId === tier.id && !m.deletedAt
              ).length;
              const isSelected = selectedTierId === tier.id;
              return (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => setSelectedTierId(tier.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium transition-all ${
                    isSelected
                      ? 'bg-white/20 text-white border border-white/30 shadow-sm'
                      : 'liquid-pill text-slate-400 hover:text-white'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: tier.color }}
                  />
                  <span>{tier.name}</span>
                  <span className="text-[10px] opacity-60">({count})</span>
                </button>
              );
            })}
          </div>

          {/* Right: Time Filter Segment & Metric Mode Switcher */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Time Period Filter */}
            <SlidingPillTrack
              activeKey={timeFilter}
              className="flex items-center p-0.5 rounded-xl liquid-segmented text-xs"
              pillClassName="rounded-lg bg-indigo-500/30 border border-indigo-400/40 shadow-sm"
            >
              {(Object.keys(TIME_FILTER_CONFIGS) as TimeFilter[]).map((tfKey) => {
                const conf = TIME_FILTER_CONFIGS[tfKey];
                const active = timeFilter === tfKey;
                return (
                  <button
                    key={tfKey}
                    type="button"
                    data-pill-active={active ? 'true' : undefined}
                    onClick={() => setTimeFilter(tfKey)}
                    title={conf.desc}
                    className={`relative z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-transparent transition-colors ${
                      active
                        ? 'text-indigo-200 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {conf.icon}
                    <span>{conf.label}</span>
                  </button>
                );
              })}
            </SlidingPillTrack>

            {/* Consistency Mode Switcher */}
            <SlidingPillTrack
              activeKey={consistencyMode}
              className="flex items-center p-0.5 rounded-xl liquid-segmented text-xs"
              pillClassName={`rounded-lg shadow-sm border ${
                consistencyMode === 'all'
                  ? 'bg-amber-500/25 border-amber-400/40'
                  : 'bg-cyan-500/25 border-cyan-400/40'
              }`}
            >
              <button
                type="button"
                data-pill-active={consistencyMode === 'consistent' ? 'true' : undefined}
                onClick={() => setConsistencyMode('consistent')}
                title="Require 2+ distinct weekday appearances in 30d (or 45m+ within 14d), filtering out stray/logoff tails"
                className={`relative z-10 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                  consistencyMode === 'consistent'
                    ? 'text-cyan-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Consistent (2+ wks)
              </button>
              <button
                type="button"
                data-pill-active={consistencyMode === 'all' ? 'true' : undefined}
                onClick={() => setConsistencyMode('all')}
                title="Include all models seen even once in the last 30 days"
                className={`relative z-10 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                  consistencyMode === 'all'
                    ? 'text-amber-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                All 30d
              </button>
            </SlidingPillTrack>

            {/* Metric Mode (Avg Concurrent vs Pool Density vs Volume) */}
            <SlidingPillTrack
              activeKey={metricMode}
              className="flex items-center p-0.5 rounded-xl liquid-segmented text-xs"
              pillClassName={`rounded-lg shadow-sm border ${
                metricMode === 'density'
                  ? 'bg-teal-500/30 border-teal-400/40'
                  : metricMode === 'volume'
                    ? 'bg-purple-500/30 border-purple-400/40'
                    : 'bg-emerald-500/30 border-emerald-400/40'
              }`}
            >
              <button
                type="button"
                data-pill-active={metricMode === 'avg_concurrent' ? 'true' : undefined}
                onClick={() => setMetricMode('avg_concurrent')}
                title="Expected weekly concurrent models (occurrences ÷ 4 or 5 weekdays in 30d)"
                className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                  metricMode === 'avg_concurrent'
                    ? 'text-emerald-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3 h-3 text-emerald-400" />
                <span>Avg / Wk</span>
              </button>
              <button
                type="button"
                data-pill-active={metricMode === 'density' ? 'true' : undefined}
                onClick={() => setMetricMode('density')}
                title="Unique model pool active in this slot"
                className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                  metricMode === 'density'
                    ? 'text-teal-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3 h-3 text-teal-400" />
                <span>Pool</span>
              </button>
              <button
                type="button"
                data-pill-active={metricMode === 'volume' ? 'true' : undefined}
                onClick={() => setMetricMode('volume')}
                title="Total broadcast hours over 30 days"
                className={`relative z-10 flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium border border-transparent transition-colors ${
                  metricMode === 'volume'
                    ? 'text-purple-200 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Activity className="w-3 h-3 text-purple-400" />
                <span>Volume</span>
              </button>
            </SlidingPillTrack>
          </div>
        </div>

        {/* Master-Detail Split Body (Grid on Left, Inspector on Right) */}
        <div className="flex-1 flex flex-col xl:flex-row overflow-hidden min-h-0">
          {/* Main Area: Heatmap Grid & Legend */}
          <div className="flex-1 flex flex-col overflow-y-auto p-4 custom-scrollbar space-y-3">
            <div className="p-4 rounded-2xl liquid-glass border border-white/10 overflow-x-auto custom-scrollbar flex-1 flex flex-col justify-between">
              <div className="min-w-[720px] select-none space-y-1.5">
                {/* Hour Column Headers */}
                <div
                  className="grid gap-1 items-center pb-2 border-b border-white/10 text-[11px] font-mono text-slate-400"
                  style={{
                    gridTemplateColumns: `56px repeat(${visibleHours.length}, minmax(0, 1fr))`,
                  }}
                >
                  <div className="text-left font-bold text-slate-500 uppercase tracking-wider pl-1 text-[10px]">
                    Day
                  </div>
                  {visibleHours.map((h) => {
                    const isCurrentHour = h === curHour;
                    return (
                      <div
                        key={h}
                        className={`text-center py-1 rounded-md transition-colors flex flex-col items-center leading-none ${
                          isCurrentHour
                            ? 'bg-indigo-500/25 text-indigo-200 font-bold border-b-2 border-indigo-400 ring-1 ring-indigo-400/30'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                        title={`${h < 10 ? `0${h}` : h}:00 (${formatHour12(h)})`}
                      >
                        <span className="text-[11px] font-bold">{h}</span>
                        <span className="text-[9px] text-slate-500 font-normal mt-0.5">
                          {h === 0 || h === 12 ? (h === 0 ? '12a' : '12p') : h < 12 ? `${h}a` : `${h - 12}p`}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* 7 Days Matrix Rows */}
                {matrixResult.matrix.map((row, d) => {
                  const isToday = d === curDayIndex;
                  return (
                    <div
                      key={d}
                      className={`grid gap-1 items-center py-1 rounded-xl transition-colors ${
                        isToday ? 'bg-indigo-500/10 ring-1 ring-indigo-500/20' : 'hover:bg-white/[0.02]'
                      }`}
                      style={{
                        gridTemplateColumns: `56px repeat(${visibleHours.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {/* Day Label */}
                      <div className="flex items-center gap-1.5 pl-1.5">
                        <span
                          className={`text-xs font-bold tracking-tight ${
                            isToday ? 'text-indigo-300 font-black' : 'text-slate-300'
                          }`}
                        >
                          {row[0]?.dayShort}
                        </span>
                        {isToday && (
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
                            title="Today"
                          />
                        )}
                      </div>

                      {/* Hour Cells */}
                      {visibleHours.map((h) => {
                        const cell = row[h];
                        const isSelected =
                          selectedCellCoord?.dayIndex === cell.dayIndex &&
                          selectedCellCoord?.hour === cell.hour;
                        const isNowSlot =
                          cell.dayIndex === curDayIndex && cell.hour === curHour;
                        const peakSecondHour = matrixResult.peakWindow
                          ? (matrixResult.peakWindow.startHour + 1) % 24
                          : -1;
                        const peakSecondDay = matrixResult.peakWindow
                          ? peakSecondHour === 0
                            ? (matrixResult.peakWindow.dayIndex + 1) % 7
                            : matrixResult.peakWindow.dayIndex
                          : -1;
                        const isPeakSlot =
                          Boolean(matrixResult.peakWindow && matrixResult.peakWindow.modelCount > 0) &&
                          ((cell.dayIndex === matrixResult.peakWindow!.dayIndex &&
                            cell.hour === matrixResult.peakWindow!.startHour) ||
                            (cell.dayIndex === peakSecondDay &&
                              cell.hour === peakSecondHour));

                        // Dynamic shading based on metric mode
                        let bgStyle = 'bg-white/[0.02] border-white/[0.04] text-slate-600';
                        let displayVal = '';

                        if (metricMode === 'avg_concurrent' || metricMode === 'density') {
                          const metricVal =
                            metricMode === 'avg_concurrent'
                              ? cell.avgConcurrent
                              : cell.activeModelCount;
                          const maxMetric =
                            metricMode === 'avg_concurrent'
                              ? matrixResult.maxAvgConcurrent
                              : matrixResult.maxModelCount;
                          if (metricVal > 0) {
                            displayVal =
                              metricMode === 'density'
                                ? String(metricVal)
                                : metricVal >= 10 && visibleHours.length > 12
                                  ? String(Math.round(metricVal))
                                  : metricVal < 1
                                    ? metricVal.toFixed(1).replace(/^0/, '')
                                    : String(metricVal);
                            const ratio = maxMetric > 0 ? metricVal / maxMetric : 0;
                            if (ratio >= 0.8) {
                              bgStyle =
                                'bg-gradient-to-br from-emerald-400 to-teal-400 border-white/60 text-slate-950 font-black shadow-[0_0_12px_rgba(52,211,153,0.45)]';
                            } else if (ratio >= 0.5) {
                              bgStyle =
                                'bg-teal-500/50 border-teal-300/60 text-teal-100 font-bold';
                            } else if (ratio >= 0.25) {
                              bgStyle =
                                'bg-indigo-600/40 border-indigo-400/40 text-indigo-100 font-semibold';
                            } else {
                              bgStyle =
                                'bg-indigo-950/60 border-indigo-500/25 text-indigo-100 font-medium';
                            }
                          }
                        } else {
                          const mins = cell.totalMinutes;
                          if (mins > 0) {
                            // In full 24-hour view, cell width is narrow (~28px).
                            // Showing decimal strings like "70.8h" causes severe text bleed/overlapping.
                            // Display clean rounded whole hours (e.g. "71", "35", "9") matching density mode width,
                            // while displaying the full "70.8h" in zoomed-in time segment views.
                            if (visibleHours.length > 12) {
                              displayVal =
                                cell.totalHours >= 1
                                  ? String(Math.round(cell.totalHours))
                                  : '<1';
                            } else {
                              displayVal =
                                cell.totalHours >= 1
                                  ? `${cell.totalHours}h`
                                  : `${mins}m`;
                            }
                            const ratio =
                              matrixResult.maxMinutes > 0
                                ? mins / matrixResult.maxMinutes
                                : 0;
                            if (ratio >= 0.8) {
                              bgStyle =
                                'bg-gradient-to-br from-purple-400 to-fuchsia-400 border-white/60 text-slate-950 font-black shadow-[0_0_12px_rgba(192,132,252,0.45)]';
                            } else if (ratio >= 0.5) {
                              bgStyle =
                                'bg-fuchsia-500/50 border-fuchsia-300/60 text-fuchsia-100 font-bold';
                            } else if (ratio >= 0.25) {
                              bgStyle =
                                'bg-purple-600/40 border-purple-400/40 text-purple-200 font-semibold';
                            } else {
                              bgStyle =
                                'bg-purple-950/60 border-purple-500/25 text-purple-300 font-medium';
                            }
                          }
                        }

                        const dvrActiveCount = cell.models.filter((em) =>
                          autoDvrModelIds.has(em.id)
                        ).length;

                        return (
                          <button
                            key={cell.hour}
                            type="button"
                            onClick={() =>
                              setSelectedCellCoord({
                                dayIndex: cell.dayIndex,
                                hour: cell.hour,
                              })
                            }
                            title={`${cell.dayName} ${cell.timeWindowLabel} (${formatHour12(
                              cell.hour
                            )}): ~${cell.avgConcurrent} avg/wk · ${cell.activeModelCount} ${consistencyMode === 'consistent' ? 'consistent' : 'active'} (${cell.totalPoolCount} in 30d pool, ${cell.totalHours}h)${dvrActiveCount > 0 ? ` • ${dvrActiveCount} Auto-DVR` : ''}`}
                            className={`h-9 sm:h-10 rounded-lg border flex items-center justify-center font-mono text-[11px] overflow-hidden min-w-0 transition-all relative group cursor-pointer ${bgStyle} ${
                              dvrActiveCount > 0
                                ? '!border-rose-500 shadow-[inset_0_0_0_1px_rgba(244,63,94,0.45)]'
                                : ''
                            } ${
                              isSelected
                                ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0B0D14] scale-105 z-20 shadow-xl'
                                : 'hover:scale-105 hover:z-10'
                            }`}
                          >
                            <span className="select-none truncate px-0.5 leading-none max-w-full text-center">
                              {displayVal}
                            </span>

                            {/* Active Now Radar Beacon */}
                            {isNowSlot && (
                              <span
                                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#0B0D14] animate-pulse"
                                title="Active Current Time Slot"
                              />
                            )}

                            {/* Peak Slot Flame Indicator */}
                            {isPeakSlot && !isNowSlot && (
                              <span
                                className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-400 ring-1 ring-white"
                                title="Peak Schedule Slot"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>

              {/* Heatmap Legend */}
              <div className="pt-3 mt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-400">Heatmap Intensity:</span>
                  <div className="flex items-center gap-1 font-mono text-[10px]">
                    <span className="text-slate-500">Less</span>
                    <span className="w-4 h-4 rounded bg-white/[0.03] border border-white/10" />
                    <span
                      className={`w-4 h-4 rounded ${
                        metricMode !== 'volume' ? 'bg-indigo-950/70 border border-indigo-500/30' : 'bg-purple-950/70 border border-purple-500/30'
                      }`}
                    />
                    <span
                      className={`w-4 h-4 rounded ${
                        metricMode !== 'volume' ? 'bg-indigo-600/40 border border-indigo-400/40' : 'bg-purple-600/40 border border-purple-400/40'
                      }`}
                    />
                    <span
                      className={`w-4 h-4 rounded ${
                        metricMode !== 'volume' ? 'bg-teal-500/50 border border-teal-400/50' : 'bg-fuchsia-500/50 border border-fuchsia-400/50'
                      }`}
                    />
                    <span
                      className={`w-4 h-4 rounded ${
                        metricMode !== 'volume' ? 'bg-emerald-400' : 'bg-purple-400'
                      }`}
                    />
                    <span className="text-slate-300 font-semibold">Peak</span>
                  </div>
                  {metricMode === 'volume' && (
                    <span className="text-[10px] text-slate-500 hidden md:inline ml-1">
                      (Whole hours shown in 24h view; select slot for decimals)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                  <span className="w-4 h-4 rounded bg-white/[0.04] border-2 border-rose-500 shadow-[inset_0_0_0_1px_rgba(244,63,94,0.35)]" />
                  <span>Auto-DVR Active</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Area: Dedicated Live Slot Inspector Drawer */}
          <aside className="w-full xl:w-[380px] border-t xl:border-t-0 xl:border-l border-white/10 bg-black/40 flex flex-col shrink-0 overflow-hidden">
            {selectedCell ? (
              <div className="flex-1 flex flex-col overflow-hidden">
                {/* Inspector Header */}
                <div className="p-4 border-b border-white/10 space-y-2 shrink-0 bg-white/[0.01]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-1 rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-500/35 font-bold text-xs flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{selectedCell.dayName}</span>
                      </span>
                      <span className="px-2.5 py-1 rounded-xl bg-white/[0.06] text-white font-mono font-semibold text-xs border border-white/10">
                        {selectedCell.timeWindowLabel}
                      </span>
                    </div>

                    {selectedCell.dayIndex === curDayIndex &&
                      selectedCell.hour === curHour && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold flex items-center gap-1 animate-pulse">
                          <Radio className="w-3 h-3" />
                          ACTIVE NOW
                        </span>
                      )}
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                    <div className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-indigo-400" />
                      <span className="font-bold text-white">
                        ~{selectedCell.avgConcurrent} avg/wk
                      </span>
                      <span className="text-[11px] text-slate-400">
                        ({selectedCell.activeModelCount}
                        {consistencyMode === 'consistent' &&
                        selectedCell.totalPoolCount > selectedCell.activeModelCount
                          ? ` consistent / ${selectedCell.totalPoolCount} total`
                          : ' in pool'})
                      </span>
                    </div>
                    <div className="font-mono text-emerald-400 font-medium">
                      {selectedCell.totalHours}h total
                    </div>
                  </div>

                  {/* Inspector Search inside this Slot */}
                  {(selectedCell.models.length > 4 || inspectorSearch.trim().length > 0) && (
                    <div className="relative pt-1">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-3.5 pointer-events-none" />
                      <input
                        type="text"
                        value={inspectorSearch}
                        onChange={(e) => setInspectorSearch(e.target.value)}
                        placeholder="Search models in this slot..."
                        className="studio-input text-xs pl-8 py-1.5 rounded-xl bg-black/40"
                      />
                    </div>
                  )}
                </div>

                {/* Inspector Model Cards List */}
                <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar max-h-[40vh] sm:max-h-[48vh] xl:max-h-none">
                  {inspectorModels.length > 0 ? (
                    inspectorModels.map((item) => {
                      const isLive = Boolean(
                        liveRoomsByUsername[item.username.toLowerCase()]
                      );
                      const tier = tierMap.get(item.tierId);
                      return (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-2xl liquid-glass border border-white/10 flex items-center justify-between gap-3 hover:border-white/25 hover:bg-white/[0.04] transition-all group"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ModelAvatar
                              username={item.username}
                              displayName={item.displayName}
                              thumbnail={item.thumbnail}
                              accentColor={tier?.color}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-white truncate max-w-[130px]">
                                  {item.displayName}
                                </span>
                                {autoDvrModelIds.has(item.id) && (
                                  <span
                                    title="Auto-DVR Active"
                                    className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[9px] font-bold tracking-wide"
                                  >
                                    DVR
                                  </span>
                                )}
                                {isLive ? (
                                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 text-[9px] font-black flex items-center gap-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                    LIVE
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-slate-500 font-mono">
                                    @{item.username}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                                {tier && (
                                  <span
                                    className="text-[9px] font-semibold px-1.5 py-0.5 rounded"
                                    style={{
                                      backgroundColor: `${tier.color}25`,
                                      color: tier.color,
                                    }}
                                  >
                                    {tier.name}
                                  </span>
                                )}
                                <span className="text-slate-400">•</span>
                                <span
                                  className="font-mono text-[10px] text-cyan-300 font-semibold"
                                  title={`${item.occurrences30d} of ${item.weeksInWindow} ${selectedCell.dayName}s in 30d · avg ${item.avgMinutesPerAppearance}m/session`}
                                >
                                  {item.occurrences30d}/{item.weeksInWindow} wks
                                </span>
                                <span className="text-slate-500">·</span>
                                <span className="font-mono text-[10px] text-emerald-400 font-medium">
                                  ~{item.avgMinutesPerAppearance}m ({item.hours}h)
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {/* Profile external link */}
                            <button
                              type="button"
                              onClick={() => {
                                void desktopBridge.openExternal(
                                  `https://chaturbate.com/${encodeURIComponent(item.username)}`
                                );
                              }}
                              title="Open Profile in Browser"
                              className="p-1.5 rounded-xl liquid-pill text-slate-400 hover:text-white hover:bg-white/10 transition-all"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>

                            {/* Watch Live in Stage mode */}
                            {onSelectModel && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectModel(item.id);
                                  onClose();
                                }}
                                title="Open in Live Stage Mode"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600/80 hover:bg-indigo-500 text-white shadow-sm transition-all active:scale-95 group-hover:bg-indigo-600"
                              >
                                <Tv className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Watch</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="py-12 px-4 text-center text-slate-500 space-y-2">
                      <Clock className="w-8 h-8 text-slate-600 mx-auto" />
                      <div className="text-xs text-slate-400 font-medium">
                        No broadcast sessions recorded
                      </div>
                      <p className="text-[11px] text-slate-500 max-w-[220px] mx-auto">
                        No models from your selected playlist broadcast on{' '}
                        <span className="text-slate-300 font-medium">
                          {selectedCell.dayName}
                        </span>{' '}
                        between{' '}
                        <span className="text-slate-300 font-mono">
                          {selectedCell.timeWindowLabel}
                        </span>
                        .
                      </p>
                      <button
                        type="button"
                        onClick={handleJumpToPeak}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 transition-all mt-2"
                      >
                        <Flame className="w-3 h-3 text-amber-400" />
                        <span>Jump to Peak Window</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-500 space-y-2">
                <CalendarClock className="w-10 h-10 text-slate-600" />
                <div className="text-xs font-semibold text-slate-400">
                  Select a slot to view models
                </div>
                <p className="text-[11px] text-slate-500 max-w-[220px]">
                  Click any cell in the 7×24 schedule matrix to inspect broadcast activity.
                </p>
              </div>
            )}
          </aside>
        </div>

        {/* Modal Footer */}
        <footer className="px-5 py-3 border-t border-white/10 flex items-center justify-between text-xs text-slate-400 bg-white/[0.01] shrink-0">
          <div className="flex items-center gap-2 text-[11px]">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            <span>
              Calculated dynamically from 30 days of historical presence and session data.
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white transition-colors"
          >
            Close
          </button>
        </footer>
      </div>
    </div>
  );
};
