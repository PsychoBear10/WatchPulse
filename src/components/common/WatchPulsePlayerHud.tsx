import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  ExternalLink,
} from 'lucide-react';
import { VaultMarker, ViewerTimelinePoint } from '../../types/models';
import {
  getChapterDisplayColor,
  hexToRgba,
  isSpikeMarkerKind,
} from '../../utils/vodChapters';
import { readPersistedViewState, writePersistedViewState } from '../../utils/viewState';

/**
 * Faint YouTube-"Most Replayed"-style viewer intensity SVG area wave rendered above the scrub bar.
 */
export const ViewerTrendWaveOverlay: React.FC<{
  duration: number;
  viewerTimeline: ViewerTimelinePoint[];
  hoverRatio?: number | null;
  heightClassName?: string;
}> = ({ duration, viewerTimeline, hoverRatio = null, heightClassName = 'h-7' }) => {
  if (duration <= 0 || !viewerTimeline || viewerTimeline.length < 2) return null;

  const sorted = [...viewerTimeline].sort((a, b) => a.offsetSec - b.offsetSec);
  const maxViewers = Math.max(
    1,
    ...sorted.map((pt) => (Number.isFinite(pt.viewers) ? pt.viewers : 0))
  );
  const coords = sorted.map((pt) => {
    const x = Math.min(1000, Math.max(0, (pt.offsetSec / duration) * 1000));
    const norm = Math.min(1, Math.max(0, pt.viewers / maxViewers));
    // Leave 4px top headroom and 2px bottom base
    const y = Number((30 - norm * 24).toFixed(2));
    return { x: Number(x.toFixed(1)), y };
  });

  if (coords[0].x > 0) coords.unshift({ x: 0, y: coords[0].y });
  const last = coords[coords.length - 1];
  if (last.x < 1000) coords.push({ x: 1000, y: last.y });

  const lineParts = coords.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`);
  const linePath = lineParts.join(' ');
  const areaPath = `${linePath} L 1000 32 L 0 32 Z`;
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute left-0 right-0 bottom-full -mb-0.5 ${heightClassName} overflow-hidden`}
    >
      <svg
        viewBox="0 0 1000 32"
        preserveAspectRatio="none"
        className="w-full h-full block"
      >
        <defs>
          <linearGradient id={`wpWaveFill_${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(226, 232, 240, 0.24)" />
            <stop offset="100%" stopColor="rgba(226, 232, 240, 0.02)" />
          </linearGradient>
          <linearGradient id={`wpWaveHover_${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(56, 189, 248, 0.34)" />
            <stop offset="100%" stopColor="rgba(56, 189, 248, 0.04)" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#wpWaveFill_${uid})`} />
        <path
          d={linePath}
          fill="none"
          stroke="rgba(226, 232, 240, 0.30)"
          strokeWidth="1.35"
          vectorEffect="non-scaling-stroke"
        />
        {hoverRatio !== null && (
          <g style={{ clipPath: `inset(0 ${(1 - Math.min(1, Math.max(0, hoverRatio))) * 100}% 0 0)` }}>
            <path d={areaPath} fill={`url(#wpWaveHover_${uid})`} />
            <path
              d={linePath}
              fill="none"
              stroke="rgba(125, 211, 252, 0.55)"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        )}
      </svg>
    </div>
  );
};

/**
 * Resolves nearest interpolated viewer count on hover along the timeline.
 */
function sampleViewerCountAtTime(
  timeline: ViewerTimelinePoint[] | undefined,
  sec: number
): number | null {
  if (!timeline || timeline.length === 0) return null;
  let nearest = timeline[0];
  let minDiff = Math.abs(timeline[0].offsetSec - sec);
  for (let i = 1; i < timeline.length; i += 1) {
    const diff = Math.abs(timeline[i].offsetSec - sec);
    if (diff < minDiff) {
      minDiff = diff;
      nearest = timeline[i];
    }
  }
  return Number.isFinite(nearest.viewers) ? Math.round(nearest.viewers) : null;
}

/**
 * Renders color-coded chapter range spans (Start -> End) and individual marker pins
 * across any player scrub track. User chapters default to Pink; spikes are color-coded by severity tier.
 */
export const TimelineChapterOverlay: React.FC<{
  duration: number;
  markers: VaultMarker[];
  onSeekTo?: (sec: number) => void;
}> = ({ duration, markers, onSeekTo }) => {
  if (duration <= 0 || markers.length === 0) return null;
  return (
    <>
      {markers.map((marker) => {
        const color = getChapterDisplayColor(marker);
        const startPct = Math.min(100, Math.max(0, (marker.offsetSec / duration) * 100));
        const hasRange =
          typeof marker.endSec === 'number' && marker.endSec > marker.offsetSec;
        const endPct = hasRange
          ? Math.min(100, Math.max(startPct, (marker.endSec! / duration) * 100))
          : startPct;
        const isSpike = isSpikeMarkerKind(marker.kind);

        return (
          <React.Fragment key={marker.id}>
            {hasRange && (
              <div
                aria-hidden="true"
                style={{
                  left: `${startPct}%`,
                  width: `${Math.max(0.75, endPct - startPct)}%`,
                  backgroundColor: hexToRgba(color, 0.36),
                  borderTop: `2px solid ${color}`,
                  borderBottom: `2px solid ${color}`,
                  boxShadow: `0 0 8px ${hexToRgba(color, 0.45)}`,
                }}
                className="absolute top-1/2 -translate-y-1/2 h-2 rounded-sm z-[12] pointer-events-none"
              />
            )}

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSeekTo?.(marker.offsetSec);
              }}
              title={
                hasRange
                  ? `${marker.label} · Start (${formatPlayerTime(marker.offsetSec)} → ${formatPlayerTime(marker.endSec!)})`
                  : `${marker.label} (${formatPlayerTime(marker.offsetSec)})`
              }
              style={{
                left: `${startPct}%`,
                backgroundColor: color,
                boxShadow: `0 0 7px ${hexToRgba(color, 0.78)}`,
              }}
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 transition-transform hover:scale-150 border border-slate-950/85 ${
                hasRange
                  ? 'w-1.5 h-3.5 rounded-sm'
                  : isSpike
                    ? 'w-2 h-2 rounded-full'
                    : 'w-2.5 h-2.5 rounded-full'
              }`}
            />

            {hasRange && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSeekTo?.(marker.endSec!);
                }}
                title={`${marker.label} · End (${formatPlayerTime(marker.endSec!)})`}
                style={{
                  left: `${endPct}%`,
                  backgroundColor: color,
                  boxShadow: `0 0 7px ${hexToRgba(color, 0.78)}`,
                }}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-1.5 h-3.5 rounded-sm border border-slate-950/85 transition-transform hover:scale-150"
              />
            )}
          </React.Fragment>
        );
      })}
    </>
  );
};

export interface LiveQualityOption {
  index: number; // -1 = Auto ABR
  label: string;
}

export interface LiveStreamStats {
  resolution?: string;
  bitrateKbps?: number;
  fps?: number;
}

const SPEED_OPTIONS = [0.5, 1, 1.25, 1.5, 2] as const;

export function formatPlayerTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getPersistentPlayerVolume(): number {
  const saved = readPersistedViewState<number>('player.volume', 0.85);
  if (typeof saved === 'number' && Number.isFinite(saved)) {
    return Math.max(0, Math.min(1, saved));
  }
  return 0.85;
}

export function setPersistentPlayerVolume(vol: number): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.85));
  writePersistedViewState('player.volume', clamped);
  return clamped;
}

/**
 * Hooks browser Fullscreen API safely onto a player wrapper container so both the
 * live/recorded video AND WatchPulse's Glass HUD move into fullscreen seamlessly.
 */
export function useContainerFullscreen(
  containerRef: React.RefObject<HTMLElement | null>
): { isFullscreen: boolean; toggleFullscreen: () => void } {
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      const target = containerRef.current;
      setIsFullscreen(Boolean(target && document.fullscreenElement === target));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [containerRef]);

  const toggleFullscreen = () => {
    const target = containerRef.current;
    if (!target) return;
    if (document.fullscreenElement === target) {
      void document.exitFullscreen().catch(() => {});
    } else if (document.fullscreenElement) {
      void document.exitFullscreen().then(() => target.requestFullscreen()).catch(() => {});
    } else if (typeof target.requestFullscreen === 'function') {
      void target.requestFullscreen().catch(() => {});
    }
  };

  return { isFullscreen, toggleFullscreen };
}

interface WatchPulsePlayerHudProps {
  mode: 'live' | 'vod' | 'webview';
  visible: boolean;
  isPlaying: boolean;
  muted: boolean;
  volume: number;
  fitMode: 'contain' | 'cover';
  isFullscreen: boolean;
  title?: string;
  onTogglePlay?: () => void;
  onToggleMute: () => void;
  onChangeVolume?: (vol: number) => void;
  onToggleFit?: () => void;
  onToggleFullscreen: () => void;
  onSnap?: () => void;
  snapBusy?: boolean;
  snapDone?: boolean;
  onTogglePip?: () => void;
  isPipActive?: boolean;
  // Live-mode specifics
  onReload?: () => void;
  onJumpToLive?: () => void;
  latencySec?: number;
  qualityOptions?: LiveQualityOption[];
  activeQualityIndex?: number;
  onSelectQuality?: (index: number) => void;
  streamStats?: LiveStreamStats | null;
  // VOD-mode specifics
  currentTime?: number;
  duration?: number;
  markers?: VaultMarker[];
  viewerTimeline?: ViewerTimelinePoint[];
  onSeekTo?: (sec: number) => void;
  onSeekBy?: (deltaSec: number) => void;
  playbackRate?: number;
  onSelectPlaybackRate?: (rate: number) => void;
  // External WebView action
  onOpenExternal?: () => void;
  onUserInteraction?: () => void;
}

/**
 * WatchPulse's standardized, theme-consistent frosted glass media HUD overlay.
 * Renders cleanly above Live HLS, Vault MP4/Clips, and WebView streams in both inline and Fullscreen modes.
 */
export const WatchPulsePlayerHud: React.FC<WatchPulsePlayerHudProps> = ({
  mode,
  visible,
  isPlaying,
  muted,
  volume,
  fitMode,
  isFullscreen,
  title,
  onTogglePlay,
  onToggleMute,
  onChangeVolume,
  onToggleFit,
  onToggleFullscreen,
  onSnap,
  snapBusy = false,
  snapDone = false,
  onTogglePip,
  isPipActive = false,
  onReload,
  onJumpToLive,
  latencySec = 0,
  qualityOptions = [],
  activeQualityIndex = -1,
  onSelectQuality,
  streamStats,
  currentTime = 0,
  duration = 0,
  markers = [],
  viewerTimeline = [],
  onSeekTo,
  onSeekBy,
  playbackRate = 1,
  onSelectPlaybackRate,
  onOpenExternal,
  onUserInteraction,
}) => {
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const menuHostRef = useRef<HTMLDivElement | null>(null);
  const hoverSec =
    hoverRatio !== null && duration > 0 ? hoverRatio * duration : null;
  const hoverViewers =
    hoverSec !== null ? sampleViewerCountAtTime(viewerTimeline, hoverSec) : null;

  useEffect(() => {
    if (!visible) {
      setQualityMenuOpen(false);
    }
  }, [visible]);

  const effectiveTime = scrubPreviewSec !== null ? scrubPreviewSec : currentTime;
  const progressPct =
    duration > 0 ? Math.min(100, Math.max(0, (effectiveTime / duration) * 100)) : 0;
  const behindLiveEdge = latencySec >= 5;

  const activeQualityLabel =
    qualityOptions.find((q) => q.index === activeQualityIndex)?.label || 'Auto';

  const cycleSpeed = () => {
    if (!onSelectPlaybackRate) return;
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length] ?? 1;
    onSelectPlaybackRate(next);
  };

  const keepHudAwake = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    onUserInteraction?.();
  };

  // Minimal non-blocking corner HUD for interactive third-party WebViews
  if (mode === 'webview') {
    return (
      <div
        className={`absolute inset-0 pointer-events-none z-[25] flex flex-col justify-between p-3 transition-opacity duration-200 ${
          visible || isFullscreen ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          {title ? (
            <div className="pointer-events-auto px-2.5 py-1 rounded-xl bg-slate-950/80 backdrop-blur-xl border border-white/15 text-[11px] font-semibold text-white truncate max-w-[45%]">
              {title}
            </div>
          ) : (
            <span />
          )}

          <div
            onMouseMove={keepHudAwake}
            onClick={(e) => e.stopPropagation()}
            className="pointer-events-auto flex items-center gap-1 p-1 rounded-2xl bg-slate-950/85 backdrop-blur-xl border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.65)]"
          >
            <button
              type="button"
              onClick={onToggleMute}
              title={muted ? 'Unmute (M)' : 'Mute (M)'}
              className={`p-1.5 rounded-xl transition-colors ${
                muted
                  ? 'text-slate-400 hover:text-white hover:bg-white/10'
                  : 'text-emerald-300 hover:bg-emerald-500/20'
              }`}
            >
              {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            {onSnap && (
              <button
                type="button"
                onClick={onSnap}
                disabled={snapBusy}
                title="Capture Snapshot to Vault"
                className={`p-1.5 rounded-xl transition-colors disabled:opacity-50 ${
                  snapDone
                    ? 'text-emerald-300 bg-emerald-500/25'
                    : 'text-slate-300 hover:text-emerald-200 hover:bg-emerald-500/15'
                }`}
              >
                {snapDone ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Camera className={`w-3.5 h-3.5 ${snapBusy ? 'animate-pulse' : ''}`} />
                )}
              </button>
            )}
            {onReload && (
              <button
                type="button"
                onClick={onReload}
                title="Reload stream"
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            )}
            {onTogglePip && (
              <button
                type="button"
                onClick={onTogglePip}
                title={isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                className={`p-1.5 rounded-xl transition-colors ${
                  isPipActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}
            {onOpenExternal && (
              <button
                type="button"
                onClick={onOpenExternal}
                title="Open in External Browser"
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              {isFullscreen ? (
                <Minimize className="w-3.5 h-3.5" />
              ) : (
                <Maximize className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
        <div />
      </div>
    );
  }

  return (
    <div
      className={`absolute inset-0 pointer-events-none z-[25] flex flex-col justify-between p-3 transition-opacity duration-200 ${
        visible || !isPlaying || qualityMenuOpen ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Top Floating Overlay Badges (Title / Live Telemetry / Quick Actions in Fullscreen) */}
      <div className="flex items-start justify-between gap-2">
        <div
          onMouseMove={keepHudAwake}
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-1.5 flex-wrap"
        >
          {title && isFullscreen && (
            <span className="px-2.5 py-1 rounded-xl bg-slate-950/80 backdrop-blur-xl border border-white/15 text-xs font-semibold text-white shadow-lg">
              {title}
            </span>
          )}
          {mode === 'live' && statsOpen && streamStats && (
            <div className="animate-popover-unfurl-left px-2.5 py-1 rounded-xl bg-slate-950/85 backdrop-blur-xl border border-cyan-400/35 text-[10px] font-mono text-cyan-200 shadow-lg flex items-center gap-2">
              {streamStats.resolution && <span>{streamStats.resolution}</span>}
              {streamStats.bitrateKbps && streamStats.bitrateKbps > 0 && (
                <span>{(streamStats.bitrateKbps / 1000).toFixed(1)} Mbps</span>
              )}
              {streamStats.fps && streamStats.fps > 0 && <span>{streamStats.fps} fps</span>}
              {latencySec > 0 && <span>{latencySec.toFixed(1)}s lag</span>}
            </div>
          )}
        </div>
        <div />
      </div>

      {/* Bottom Unified WatchPulse Glass Control Bar */}
      <div
        ref={menuHostRef}
        onMouseMove={keepHudAwake}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`pointer-events-auto mx-auto w-full max-w-4xl rounded-2xl bg-slate-950/85 backdrop-blur-xl border border-white/15 shadow-[0_14px_36px_rgba(0,0,0,0.72)] px-3 py-2 space-y-1.5 transition-[transform,opacity] duration-200 ${
          visible || !isPlaying || qualityMenuOpen
            ? 'translate-y-0 opacity-100'
            : 'translate-y-2 opacity-0 pointer-events-none'
        }`}
      >
        {/* Interactive Timeline Scrub Slider (VOD / Vault Mode Only) */}
        {mode === 'vod' && (
          <div
            className="relative flex items-center h-4 mt-1"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width > 0) {
                setHoverRatio(
                  Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
                );
              }
            }}
            onMouseLeave={() => setHoverRatio(null)}
          >
            <ViewerTrendWaveOverlay
              duration={duration}
              viewerTimeline={viewerTimeline}
              hoverRatio={hoverRatio}
              heightClassName="h-7"
            />
            {hoverRatio !== null && hoverSec !== null && hoverViewers !== null && (
              <div
                style={{ left: `${hoverRatio * 100}%` }}
                className="pointer-events-none absolute -top-9 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-950/90 border border-white/15 text-[10px] font-mono text-slate-100 whitespace-nowrap shadow-lg z-30"
              >
                {formatPlayerTime(hoverSec)} · {hoverViewers.toLocaleString()} viewers
              </div>
            )}
            <TimelineChapterOverlay
              duration={duration}
              markers={markers}
              onSeekTo={onSeekTo}
            />
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 0}
              step={0.1}
              value={Math.min(duration || 0, effectiveTime)}
              aria-label="Video timeline scrub"
              style={{
                background: `linear-gradient(to right, #38bdf8 0%, #38bdf8 ${progressPct}%, rgba(255,255,255,0.2) ${progressPct}%, rgba(255,255,255,0.2) 100%)`,
              }}
              onChange={(e) => {
                const val = Number(e.target.value);
                setScrubPreviewSec(val);
                onSeekTo?.(val);
              }}
              onMouseUp={(e) => {
                const val = Number((e.target as HTMLInputElement).value);
                setScrubPreviewSec(null);
                onSeekTo?.(val);
              }}
              onTouchEnd={(e) => {
                const val = Number((e.target as HTMLInputElement).value);
                setScrubPreviewSec(null);
                onSeekTo?.(val);
              }}
              className="relative z-10 w-full h-1.5 rounded-full appearance-none cursor-pointer accent-cyan-400"
            />
          </div>
        )}

        {/* Controls Row */}
        <div className="flex items-center justify-between gap-2 text-xs">
          {/* Left: Play/Pause, Jump/Live Status, Time, Volume */}
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            {onTogglePlay && (
              <button
                type="button"
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
            )}

            {mode === 'live' ? (
              <button
                type="button"
                onClick={onJumpToLive}
                title={
                  behindLiveEdge
                    ? `Delayed by ${latencySec.toFixed(0)}s — click to jump to live edge`
                    : 'Streaming at Live Edge'
                }
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-xl text-[10px] font-bold uppercase tracking-wider border transition-colors shrink-0 ${
                  behindLiveEdge
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30 cursor-pointer'
                    : 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    behindLiveEdge ? 'bg-amber-400' : 'bg-rose-400 animate-pulse'
                  }`}
                />
                <span>{behindLiveEdge ? `LIVE −${Math.round(latencySec)}s` : 'LIVE'}</span>
              </button>
            ) : (
              <>
                {onSeekBy && (
                  <>
                    <button
                      type="button"
                      onClick={() => onSeekBy(-10)}
                      title="Rewind 10s"
                      className="px-1.5 py-1 rounded-xl hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-0.5 text-[10px] font-semibold shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      10
                    </button>
                    <button
                      type="button"
                      onClick={() => onSeekBy(10)}
                      title="Forward 10s"
                      className="px-1.5 py-1 rounded-xl hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-0.5 text-[10px] font-semibold shrink-0"
                    >
                      10
                      <RotateCw className="w-3 h-3" />
                    </button>
                  </>
                )}
                <span className="ml-1 font-mono text-[11px] text-slate-200 tabular-nums shrink-0">
                  {formatPlayerTime(effectiveTime)} <span className="text-slate-500">/</span>{' '}
                  {formatPlayerTime(duration)}
                </span>
              </>
            )}

            {/* Audio Mute & Volume Slider */}
            <div className="flex items-center gap-1 ml-1 pl-1.5 border-l border-white/10">
              <button
                type="button"
                onClick={onToggleMute}
                title={muted ? 'Unmute (M)' : 'Mute (M)'}
                className={`p-1.5 rounded-xl transition-colors ${
                  muted || volume <= 0
                    ? 'text-slate-400 hover:text-white hover:bg-white/10'
                    : 'text-emerald-300 hover:bg-emerald-500/20'
                }`}
              >
                {muted || volume <= 0 ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              {onChangeVolume && (
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  aria-label="Volume"
                  onChange={(e) => onChangeVolume(Number(e.target.value))}
                  className="w-16 h-1 rounded-full appearance-none cursor-pointer accent-cyan-400 bg-white/25 hidden sm:block"
                />
              )}
            </div>
          </div>

          {/* Right: Quality/Speed, Stats, Fit, Reload, Snap, PiP, Fullscreen */}
          <div className="flex items-center gap-1 shrink-0 relative">
            {mode === 'vod' && onSelectPlaybackRate && (
              <button
                type="button"
                onClick={cycleSpeed}
                title="Cycle playback speed"
                className="px-2 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 font-mono text-[10px] font-semibold"
              >
                {playbackRate}x
              </button>
            )}

            {mode === 'live' && qualityOptions.length > 0 && onSelectQuality && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setQualityMenuOpen((o) => !o)}
                  title="Select stream quality"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[10px] font-semibold border transition-colors ${
                    qualityMenuOpen
                      ? 'bg-indigo-500/30 border-indigo-400/50 text-white'
                      : 'bg-white/10 hover:bg-white/15 border-white/10 text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3 text-indigo-300" />
                  <span>{activeQualityLabel}</span>
                </button>
                {qualityMenuOpen && (
                  <div className="animate-popover-unfurl absolute bottom-full right-0 mb-2 min-w-[110px] rounded-xl bg-slate-950/95 backdrop-blur-xl border border-white/15 shadow-2xl p-1 space-y-0.5 z-40">
                    {qualityOptions.map((q) => (
                      <button
                        key={q.index}
                        type="button"
                        onClick={() => {
                          onSelectQuality(q.index);
                          setQualityMenuOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                          activeQualityIndex === q.index
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <span>{q.label}</span>
                        {activeQualityIndex === q.index && <Check className="w-3 h-3" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {mode === 'live' && streamStats && (
              <button
                type="button"
                onClick={() => setStatsOpen((s) => !s)}
                title="Toggle live stream stats (Resolution · Bitrate · FPS)"
                className={`p-1.5 rounded-xl transition-colors ${
                  statsOpen
                    ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
              </button>
            )}

            {onToggleFit && (
              <button
                type="button"
                onClick={onToggleFit}
                title={fitMode === 'cover' ? 'Switch to Fit (Contain)' : 'Switch to Fill (Cover)'}
                className={`px-2 py-1 rounded-xl text-[10px] font-semibold transition-colors hidden sm:inline-flex ${
                  fitMode === 'cover'
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                {fitMode === 'cover' ? 'Fill' : 'Fit'}
              </button>
            )}

            {onReload && (
              <button
                type="button"
                onClick={onReload}
                title="Reload stream"
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <Radio className="w-3.5 h-3.5" />
              </button>
            )}

            {onSnap && (
              <button
                type="button"
                onClick={onSnap}
                disabled={snapBusy}
                title="Capture Snapshot to Vault"
                className={`p-1.5 rounded-xl transition-colors disabled:opacity-50 ${
                  snapDone
                    ? 'text-emerald-300 bg-emerald-500/25'
                    : 'text-slate-300 hover:text-emerald-200 hover:bg-emerald-500/15'
                }`}
              >
                {snapDone ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Camera className={`w-3.5 h-3.5 ${snapBusy ? 'animate-pulse' : ''}`} />
                )}
              </button>
            )}

            {onTogglePip && (
              <button
                type="button"
                onClick={onTogglePip}
                title={isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
                className={`p-1.5 rounded-xl transition-colors ${
                  isPipActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullscreen}
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
            >
              {isFullscreen ? (
                <Minimize className="w-3.5 h-3.5" />
              ) : (
                <Maximize className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
