import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  FolderOpen,
  Globe,
  MonitorPlay,
  Moon,
  Pause,
  Play,
  Radio,
  Settings,
  Square,
  Sun,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { desktopBridge } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { ActiveView, ThemeMode } from '../types/models';
import { OriginRect, getElementCenterOrigin } from '../utils/viewTransition';
import {
  FALLBACK_APP_VERSION,
  formatWatchPulseVersionBadge,
} from '../utils/appVersion';
import { computeTopNavModelMetrics } from '../utils/activityStats';
import { WatchPulseLogo } from './common/WatchPulseLogo';
import { SlidingPillTrack } from './common/SlidingPillTrack';
import { formatDvrPauseRemaining, DVR_PAUSE_PRESETS } from '../utils/dvrPause';

interface TopNavProps {
  activeView: ActiveView;
  onChangeView: (view: ActiveView) => void;
  backgroundStageModel?: { id: string; username: string; displayName: string } | null;
  onReturnToBackgroundStage?: () => void;
  onStopBackgroundStage?: () => void;
  onOpenReleaseNotes?: () => void;
  onOpenImport?: () => void;
  onOpenExport?: () => void;
  onOpenTrash: () => void;
  onOpenSettings: (originRect?: OriginRect | null) => void;
  settingsOpen?: boolean;
}

export const TopNav: React.FC<TopNavProps> = ({
  activeView,
  onChangeView,
  backgroundStageModel,
  onReturnToBackgroundStage,
  onStopBackgroundStage,
  onOpenReleaseNotes,
  onOpenTrash,
  onOpenSettings,
  settingsOpen = false,
}) => {
  const {
    data,
    saveState,
    liveRoomsByUsername,
    setThemeMode,
    dvrStatus,
    activeVodDownloads,
    stopRecording,
    toggleDvrPaused,
    pauseModelAutoDvr,
    cancelBackgroundVodDownload,
    updateInfo,
  } = useAppStore();
  const [dvrPopoverOpen, setDvrPopoverOpen] = useState(false);
  const [appVersion, setAppVersion] = useState(FALLBACK_APP_VERSION);
  const dvrPopoverContainerRef = useRef<HTMLDivElement | null>(null);
  const finalizingTasks = dvrStatus?.finalizingTasks ?? [];
  const pausedModelRows = data.models
    .map((m) => ({ m, remaining: formatDvrPauseRemaining(m.autoDvrPausedUntil) }))
    .filter((x) => Boolean(x.remaining));
  const activeMonitorCount =
    (dvrStatus?.active.length ?? 0) +
    activeVodDownloads.length +
    finalizingTasks.length;

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    let active = true;
    void desktopBridge
      .getAppInfo()
      .then((info) => {
        if (active && info?.version) {
          setAppVersion(info.version);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const dvrPillVisible =
    desktopBridge.isElectron() &&
    ((dvrStatus?.active.length ?? 0) > 0 ||
      finalizingTasks.length > 0 ||
      activeVodDownloads.length > 0 ||
      Boolean(dvrStatus?.pausedByGuardrail) ||
      Boolean(data.settings.dvr?.enabled));

  useEffect(() => {
    if (!dvrPillVisible && dvrPopoverOpen) {
      setDvrPopoverOpen(false);
    }
  }, [dvrPillVisible, dvrPopoverOpen]);

  useEffect(() => {
    if (!dvrPopoverOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        dvrPopoverContainerRef.current &&
        !dvrPopoverContainerRef.current.contains(e.target as Node)
      ) {
        setDvrPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDvrPopoverOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dvrPopoverOpen]);

  const navMetrics = computeTopNavModelMetrics(data.models, liveRoomsByUsername);
  const totalBurnRate = dvrStatus?.totalBurnRateMbPerMin ?? 0;
  const trashedCount = data.trashedModels?.length ?? 0;
  const liveCount = Object.keys(liveRoomsByUsername).length;
  const activeTheme: ThemeMode = data.settings.themeMode === 'light' ? 'light' : 'dark';

  const [isFullScreen, setIsFullScreen] = useState(true);
  const isElectron = desktopBridge.isElectron();

  useEffect(() => {
    if (!isElectron) return;
    desktopBridge.isWindowFullscreen().then(setIsFullScreen).catch(() => {});
    return desktopBridge.onWindowFullscreenChange((fsState) => {
      setIsFullScreen(fsState);
    });
  }, [isElectron]);

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: React.ReactNode }> = [
    {
      id: 'dark',
      label: 'Dark Mode',
      icon: <Moon className="w-3 h-3" />,
    },
    {
      id: 'light',
      label: 'Light Mode',
      icon: <Sun className="w-3 h-3" />,
    },
  ];

  const navItems: Array<{
    id: ActiveView;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'live',
      label: 'Live',
      icon: <Radio className="w-3.5 h-3.5" />,
      badge: liveCount > 0 ? liveCount : undefined,
    },
    {
      id: 'sorter',
      label: 'Triage',
      icon: <Zap className="w-3.5 h-3.5" />,
    },
    {
      id: 'vault',
      label: 'Vault',
      icon: <Film className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <header
      onDoubleClick={() => {
        if (isElectron) {
          void desktopBridge.maximizeWindow();
        }
      }}
      className="h-14 shrink-0 px-4 liquid-glass-header flex items-center justify-between gap-3 select-none z-10 transition-colors app-region-drag"
    >
      {/* Left: Brand (Home Button) + View Switcher */}
      <div
        onDoubleClick={(e) => e.stopPropagation()}
        className="flex items-center gap-4 app-region-no-drag"
      >
        <button
          type="button"
          onClick={() => onChangeView('home')}
          title="Home — Model Case Files"
          className={`flex items-center gap-2.5 text-left rounded-xl px-2 py-1 -mx-2 -my-1 transition-all cursor-pointer ${
            activeView === 'home'
              ? 'bg-indigo-500/15 ring-1 ring-indigo-400/35 shadow-sm'
              : 'hover:bg-white/[0.06]'
          }`}
        >
          <WatchPulseLogo size="md" />
          <div className="leading-tight min-w-0">
            <div className="text-sm font-semibold tracking-tight text-white flex items-center gap-1.5">
              <span>WatchPulse</span>
              <span className="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/25">
                {formatWatchPulseVersionBadge(appVersion)}
              </span>
            </div>
            <div
              className="text-[10px] text-slate-400 flex items-center gap-1.5 whitespace-nowrap truncate"
              title={`${navMetrics.totalCount} active models · ${navMetrics.new3dCount} added in last 3 days · ${navMetrics.active7dCount}/${navMetrics.totalCount} (${navMetrics.active7dPct}%) active in last 7 days`}
            >
              <span>{navMetrics.totalCount} tracked</span>
              <span className="text-slate-500">•</span>
              <span>{navMetrics.new3dCount} new</span>
              {navMetrics.totalCount > 0 && (
                <>
                  <span className="text-slate-500">•</span>
                  <span className="text-emerald-400/90 inline-flex items-center gap-0.5">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    {navMetrics.active7dPct}% active 7d
                  </span>
                </>
              )}
            </div>
          </div>
        </button>

        {updateInfo?.hasUpdate && (
          <button
            type="button"
            onClick={() =>
              onOpenReleaseNotes
                ? onOpenReleaseNotes()
                : void desktopBridge.openExternal(updateInfo.releaseUrl)
            }
            title={`WatchPulse v${updateInfo.latestVersion} available — click to view release notes`}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30 transition-all shadow-[0_0_12px_rgba(16,185,129,0.25)] cursor-pointer shrink-0"
          >
            <Download className="w-3 h-3 text-emerald-300" />
            <span>Update v{updateInfo.latestVersion}</span>
          </button>
        )}

        <SlidingPillTrack
          as="nav"
          activeKey={activeView === 'grid' || activeView === 'kanban' ? 'sorter' : activeView}
          dataTour="topnav-nav-bar"
          className="flex items-center p-1 rounded-2xl liquid-segmented"
          pillClassName="rounded-xl bg-indigo-500/20 border border-indigo-500/40 shadow-[0_2px_12px_rgba(99,102,241,0.25)]"
        >
          {navItems.map((item) => {
            const active =
              activeView === item.id ||
              (item.id === 'sorter' && (activeView === 'grid' || activeView === 'kanban'));
            return (
              <button
                key={item.id}
                type="button"
                data-pill-active={active ? 'true' : undefined}
                onClick={() => onChangeView(item.id)}
                title={item.label}
                className={`relative z-10 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-transparent transition-colors active:scale-[0.98] ${
                  active
                    ? 'text-indigo-200'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-black/[0.04] dark:hover:bg-white/[0.04]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    key={`badge-${item.id}-${item.badge}`}
                    className="animate-badge-bump px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/35"
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </SlidingPillTrack>

        {/* Reserved Save-Status Slot anchored beside Vault so right controls never shift */}
        <div
          aria-live="polite"
          className={`hidden md:flex items-center justify-start w-[72px] shrink-0 whitespace-nowrap pl-1.5 text-[11px] font-medium transition-opacity duration-200 ${
            saveState === 'idle' ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          {saveState === 'saving' && (
            <span className="text-amber-300/80">Saving...</span>
          )}
          {saveState === 'saved' && (
            <span className="text-emerald-400/90">Saved</span>
          )}
          {saveState === 'error' && (
            <span className="text-rose-400">Save failed</span>
          )}
        </div>
      </div>

      {/* Right: Background Stage + DVR Indicator + Theme Switcher + Save Status + Actions + iMac Window Controls */}
      <div
        onDoubleClick={(e) => e.stopPropagation()}
        className="flex items-center gap-2 app-region-no-drag relative"
      >
        {/* Background Stage Return Pill Beside DVR Button */}
        {backgroundStageModel && (
          <div
            className={`inline-flex items-center rounded-full border text-[11px] font-semibold transition-all overflow-hidden ${
              activeView !== 'live'
                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-100 shadow-[0_0_14px_rgba(6,182,212,0.35)]'
                : 'bg-indigo-500/20 border-indigo-400/45 text-indigo-200'
            }`}
          >
            <button
              type="button"
              onClick={() => onReturnToBackgroundStage?.()}
              title={`Stream & audio active in background for @${backgroundStageModel.username}. Click to jump right back to Stage Mode.`}
              className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5 text-cyan-300 animate-pulse shrink-0" />
              <MonitorPlay className="w-3 h-3 text-cyan-200 shrink-0 hidden sm:inline" />
              <span className="max-w-[110px] truncate">
                Stage · @{backgroundStageModel.username}
              </span>
            </button>
            {onStopBackgroundStage && (
              <button
                type="button"
                onClick={onStopBackgroundStage}
                title="Stop background Stage stream"
                className="pr-2 pl-1 py-1.5 text-slate-300 hover:text-rose-200 hover:bg-rose-500/25 transition-colors border-l border-white/15 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Active Auto-DVR + Background External VOD Downloads Pill & Popover */}
        {dvrPillVisible && (
          <div ref={dvrPopoverContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setDvrPopoverOpen((o) => !o)}
              title="Background Recordings, A/V Remux Finalization & External VOD Downloads"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-semibold border transition-all ${
                (dvrStatus?.active.length ?? 0) > 0
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 shadow-[0_0_12px_rgba(244,63,94,0.3)]'
                  : finalizingTasks.length > 0
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.28)]'
                    : activeVodDownloads.length > 0
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.28)]'
                      : dvrStatus?.pausedByGuardrail
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  (dvrStatus?.active.length ?? 0) > 0
                    ? 'bg-rose-400 animate-pulse'
                    : finalizingTasks.length > 0
                      ? 'bg-amber-400 animate-pulse'
                      : activeVodDownloads.length > 0
                        ? 'bg-cyan-400 animate-pulse'
                        : dvrStatus?.pausedByGuardrail
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                }`}
              />
              {activeMonitorCount > 0 ? (
                <span>
                  {[
                    (dvrStatus?.active.length ?? 0) > 0
                      ? `REC (${dvrStatus?.active.length})`
                      : '',
                    totalBurnRate > 0 ? `${totalBurnRate.toFixed(1)} MB/m` : '',
                    finalizingTasks.length > 0
                      ? `REMUX (${finalizingTasks.length})`
                      : '',
                    activeVodDownloads.length > 0
                      ? `VOD (${activeVodDownloads.length})`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              ) : dvrStatus?.pausedByGuardrail ? (
                <span>DVR Guardrail</span>
              ) : (
                <span>DVR</span>
              )}
            </button>

            {dvrPopoverOpen && (
              <div className="animate-popover-unfurl absolute right-0 mt-2 w-80 liquid-panel rounded-2xl border border-white/15 p-3 shadow-2xl z-50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white">
                      Background Monitor ({activeMonitorCount} active)
                    </span>
                    {totalBurnRate > 0 && (
                      <div className="text-[10px] font-mono text-rose-300">
                        Write Burn: {totalBurnRate.toFixed(1)} MB/min (~
                        {((totalBurnRate * 60) / 1024).toFixed(2)} GB/hr)
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void toggleDvrPaused()}
                      className="px-2 py-0.5 rounded-lg text-[10px] font-medium bg-white/10 hover:bg-white/15 text-slate-200 flex items-center gap-1"
                    >
                      {dvrStatus?.pausedManually ? (
                        <>
                          <Play className="w-2.5 h-2.5" /> Resume
                        </>
                      ) : (
                        <>
                          <Pause className="w-2.5 h-2.5" /> Pause
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDvrPopoverOpen(false);
                        void desktopBridge.openVaultFolder();
                      }}
                      title="Open Vault Folder"
                      className="p-1 rounded-lg bg-white/10 hover:bg-white/15 text-amber-300"
                    >
                      <FolderOpen className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {dvrStatus?.pausedByGuardrail && (
                  <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/35 text-[11px] text-amber-200">
                    {dvrStatus.pausedByGuardrail}
                  </div>
                )}

                {activeMonitorCount === 0 ? (
                  <div className="text-[11px] text-slate-400 py-2">
                    Listening for flagged models to go Public Live. Live DVR captures, remux jobs, and External VOD downloads appear here with live progress.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-72 overflow-y-auto">
                    {dvrStatus?.active.map((rec) => (
                      <div
                        key={rec.username}
                        className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white/[0.04] border border-white/10"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                            <span className="truncate">@{rec.username}</span>
                            {rec.proxyRouteLabel && (
                              <span
                                title={`DVR Routed via Proxy Module: ${rec.proxyRouteLabel}`}
                                className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-orange-950/90 border border-orange-400/55 text-[9px] font-semibold text-orange-200"
                              >
                                <Globe className="w-2.5 h-2.5 text-orange-300" />
                                <span className="max-w-[90px] truncate">{rec.proxyRouteLabel}</span>
                              </span>
                            )}
                            {rec.status === 'reconnecting' && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-[9px] font-bold uppercase tracking-wider text-amber-200 animate-pulse">
                                Reconnecting
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {Math.floor(rec.durationSec / 60)}m {rec.durationSec % 60}s ·{' '}
                            {(rec.bytesWritten / (1024 * 1024)).toFixed(1)} MB
                            {typeof rec.burnRateMbPerMin === 'number' &&
                            rec.burnRateMbPerMin > 0
                              ? ` (${rec.burnRateMbPerMin.toFixed(1)} MB/m)`
                              : ''}{' '}
                            · {rec.qualityLabel}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {(() => {
                            const matchedModel = data.models.find(
                              (m) => m.username.toLowerCase() === rec.username.toLowerCase()
                            );
                            if (!matchedModel) return null;
                            return (
                              <select
                                value=""
                                onChange={(e) => {
                                  const ms = Number(e.target.value);
                                  if (Number.isFinite(ms) && ms > 0) {
                                    pauseModelAutoDvr(matchedModel.id, ms);
                                  }
                                }}
                                title="Pause Auto-DVR for this model & save current recording"
                                className="px-1.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/35 text-[10px] font-mono text-amber-200 cursor-pointer"
                              >
                                <option value="" disabled className="bg-[#161822]">
                                  Pause ⏱
                                </option>
                                {DVR_PAUSE_PRESETS.map((p) => (
                                  <option key={p.label} value={p.durationMs} className="bg-[#161822] text-slate-100">
                                    {p.label}
                                  </option>
                                ))}
                              </select>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => void stopRecording(rec.username)}
                            title="Stop & finalize MP4"
                            className="p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200"
                          >
                            <Square className="w-3 h-3 fill-rose-300" />
                          </button>
                        </div>
                      </div>
                    ))}

                    {finalizingTasks.map((task) => {
                      const mb = (task.sourceSizeBytes / (1024 * 1024)).toFixed(1);
                      const phaseLabel =
                        task.phase === 'probing'
                          ? 'Probing PTS'
                          : task.phase === 'remuxing'
                            ? 'A/V Sync Remux'
                            : task.phase === 'transcoding'
                              ? 'A/V Sync Re-encode'
                              : 'Storyboard';
                      const pctLabel =
                        task.progressPct > 0 ? `${Math.round(task.progressPct)}%` : 'Working';
                      return (
                        <div
                          key={task.id}
                          className="p-2 rounded-xl bg-amber-500/[0.08] border border-amber-400/25 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate flex items-center gap-1">
                                <Film className="w-3 h-3 text-amber-300 shrink-0" />
                                <span className="truncate">
                                  @{task.username} · {phaseLabel}
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-amber-200/80">
                                {pctLabel} · {mb} MB
                                {task.speedText ? ` · ${task.speedText}` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                            <div
                              className={`h-full rounded-full bg-amber-400 transition-all duration-300 ${
                                task.progressPct <= 0 ? 'w-1/2 animate-pulse' : ''
                              }`}
                              style={
                                task.progressPct > 0
                                  ? { width: `${Math.min(100, task.progressPct)}%` }
                                  : undefined
                              }
                            />
                          </div>
                        </div>
                      );
                    })}

                    {activeVodDownloads.map((dl) => {
                      const mb = (dl.downloadedBytes / (1024 * 1024)).toFixed(1);
                      const pctLabel =
                        dl.progressPct > 0
                          ? `${dl.progressPct}%`
                          : dl.phase === 'resolving'
                            ? 'Resolving'
                            : 'Active';
                      return (
                        <div
                          key={dl.id}
                          className="p-2 rounded-xl bg-cyan-500/[0.08] border border-cyan-400/25 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-white truncate flex items-center gap-1">
                                <Download className="w-3 h-3 text-cyan-300 shrink-0" />
                                <span className="truncate">
                                  @{dl.username} · {dl.title}
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-cyan-200/80">
                                {pctLabel} · {mb} MB
                                {dl.speedText ? ` · ${dl.speedText}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void cancelBackgroundVodDownload(dl.id)}
                              title="Cancel VOD download"
                              className="p-1 rounded-lg bg-white/10 hover:bg-rose-500/25 text-slate-300 hover:text-rose-200 shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                            <div
                              className={`h-full rounded-full bg-cyan-400 transition-all duration-300 ${
                                dl.progressPct <= 0 ? 'w-1/2 animate-pulse' : ''
                              }`}
                              style={
                                dl.progressPct > 0
                                  ? { width: `${Math.min(100, dl.progressPct)}%` }
                                  : undefined
                              }
                            />
                          </div>
                        </div>
                      );
                    })}

                    {pausedModelRows.length > 0 && (
                      <div className="pt-1.5 border-t border-white/10 space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                          Timed DVR Pauses ({pausedModelRows.length})
                        </div>
                        {pausedModelRows.map(({ m, remaining }) => (
                          <div
                            key={m.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-400/25 text-[11px]"
                          >
                            <span className="text-amber-100 truncate">
                              @{m.username} · <span className="font-mono">{remaining}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => pauseModelAutoDvr(m.id, null)}
                              className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-[10px] font-semibold shrink-0"
                            >
                              Resume
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 2-Way Dark / Light Theme Switcher locked beside Recycling Bin */}
        <SlidingPillTrack
          activeKey={activeTheme}
          className="liquid-segmented p-0.5 rounded-full flex items-center"
          pillClassName="rounded-full bg-white/20 border border-white/25 shadow-[0_2px_8px_rgba(0,0,0,0.3)]"
          title="Switch Appearance: Dark Mode / Light Mode"
        >
          <span
            data-theme-toggle-anchor="true"
            className="contents"
          >
            {themeOptions.map((opt) => {
              const isSelected = activeTheme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-pill-active={isSelected ? 'true' : undefined}
                  onClick={(e) =>
                    setThemeMode(opt.id, getElementCenterOrigin(e.currentTarget))
                  }
                  title={opt.label}
                  className={`relative z-10 p-1.5 rounded-full text-xs font-medium border border-transparent transition-colors active:scale-95 ${
                    isSelected
                      ? 'text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.icon}
                </button>
              );
            })}
          </span>
        </SlidingPillTrack>

        <button
          type="button"
          onClick={onOpenTrash}
          title={`Recycling Bin (${data.settings.trashRetentionDays || 45}-day retention)`}
          className="relative inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-slate-400 hover:text-white liquid-pill transition-all active:scale-[0.98]"
        >
          <Trash2 className="w-4 h-4" />
          {trashedCount > 0 && (
            <span
              key={`trash-${trashedCount}`}
              className="animate-badge-bump px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-500/35"
            >
              {trashedCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            onOpenSettings({
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            });
          }}
          title="Workspace Settings"
          data-tour="topnav-settings"
          className={`group/cog p-2 rounded-xl liquid-pill transition-all active:scale-[0.98] ${
            settingsOpen
              ? 'text-indigo-300 border-indigo-400/50 bg-indigo-500/15'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <Settings
            data-open={settingsOpen ? 'true' : undefined}
            className="w-4 h-4 wp-cog-spin"
          />
        </button>

        {/* iMac Style Traffic Light Window Controls */}
        {isElectron && (
          <>
            <div className="h-5 w-px bg-white/10 mx-1" />
            <div
              className="group/traffic flex items-center gap-2 px-2.5 py-1.5 rounded-full liquid-pill app-region-no-drag select-none shadow-sm"
              title="Window Controls (iMac Style)"
            >
              {/* Close - Red */}
              <button
                type="button"
                onClick={() => void desktopBridge.closeWindow()}
                title={
                  data.settings.tray?.closeToTray !== false
                    ? 'Hide to Windows System Tray'
                    : 'Close WatchPulse'
                }
                className="w-3.5 h-3.5 rounded-full bg-[#FF5F56] border border-[#E0443E]/90 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)] flex items-center justify-center transition-all hover:scale-110 active:scale-95 focus:outline-none cursor-pointer"
              >
                <span className="opacity-0 group-hover/traffic:opacity-100 text-[#4C0000] text-[8px] font-black leading-none transition-opacity select-none">
                  ✕
                </span>
              </button>

              {/* Standard Maximized Switch - Yellow */}
              <button
                type="button"
                onClick={() => void desktopBridge.setStandardMaximizedWindow()}
                title="Switch to Standard Maximized View"
                className={`w-3.5 h-3.5 rounded-full bg-[#FFBD2E] border border-[#DEA123]/90 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)] flex items-center justify-center transition-all hover:scale-110 active:scale-95 focus:outline-none cursor-pointer ${
                  !isFullScreen ? 'ring-2 ring-amber-300/75' : 'opacity-85 hover:opacity-100'
                }`}
              >
                <span className="opacity-0 group-hover/traffic:opacity-100 text-[#5C3C00] text-[8px] font-black leading-none transition-opacity select-none">
                  ▢
                </span>
              </button>

              {/* Complete Fullscreen Switch - Green */}
              <button
                type="button"
                onClick={() => void desktopBridge.setFullscreenWindow()}
                title="Switch to Complete Fullscreen View"
                className={`w-3.5 h-3.5 rounded-full bg-[#27C93F] border border-[#1AAB29]/90 shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)] flex items-center justify-center transition-all hover:scale-110 active:scale-95 focus:outline-none cursor-pointer ${
                  isFullScreen ? 'ring-2 ring-emerald-300/75' : 'opacity-85 hover:opacity-100'
                }`}
              >
                <span className="opacity-0 group-hover/traffic:opacity-100 text-[#004D11] text-[7px] font-black leading-none transition-opacity select-none">
                  ⤢
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
};
