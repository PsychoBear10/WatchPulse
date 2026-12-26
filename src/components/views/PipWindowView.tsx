import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Camera,
  Check,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { VaultMarker } from '../../types/models';
import { WatchPulseLogo } from '../common/WatchPulseLogo';
import { TimelineChapterOverlay } from '../common/WatchPulsePlayerHud';
import { LiveStreamPlayer } from '../common/LiveStreamPlayer';

function formatPipTime(seconds: number): string {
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

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

interface PipWindowViewProps {
  username: string;
  initialMode?: 'live' | 'video';
  initialMuted?: boolean;
  initialVideoOnly?: boolean;
  embedTemplate?: string;
  initialVideoSrc?: string;
  initialVideoTitle?: string;
  initialTimeSec?: number;
  initialVolume?: number;
  initialMarkers?: VaultMarker[];
}

export const PipWindowView: React.FC<PipWindowViewProps> = ({
  username: initialUsername,
  initialMode = 'live',
  initialMuted = false,
  initialVideoOnly = true,
  embedTemplate: initialEmbedTemplate,
  initialVideoSrc = '',
  initialVideoTitle = '',
  initialTimeSec = 0,
  initialVolume = 1,
  initialMarkers = [],
}) => {
  const [mode, setMode] = useState<'live' | 'video'>(initialMode);
  const [username, setUsername] = useState(initialUsername);
  const [muted, setMuted] = useState(initialMuted);
  const [videoOnly, setVideoOnly] = useState(initialVideoOnly);
  const [embedTemplate, setEmbedTemplate] = useState(initialEmbedTemplate);
  const [videoSrc, setVideoSrc] = useState(initialVideoSrc);
  const [videoTitle, setVideoTitle] = useState(initialVideoTitle);
  const [pendingInitialTime, setPendingInitialTime] = useState(initialTimeSec);
  const [volume, setVolume] = useState(initialVolume);
  const [markers, setMarkers] = useState<VaultMarker[]>(initialMarkers);
  const [reloadToken, setReloadToken] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [snapDone, setSnapDone] = useState(false);

  // Video playback & scrub timeline state
  const [currentTime, setCurrentTime] = useState(initialTimeSec);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPreviewSec, setScrubPreviewSec] = useState<number | null>(null);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [videoError, setVideoError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastReportedTimeRef = useRef<number>(0);
  const hideTimerRef = useRef<number | null>(null);
  const snapFlashTimerRef = useRef<number | null>(null);

  // Clean up timers on unmount to prevent leaks
  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (snapFlashTimerRef.current !== null) {
        window.clearTimeout(snapFlashTimerRef.current);
        snapFlashTimerRef.current = null;
      }
    };
  }, []);

  // Smoothly switch stream/video in-place when user picks another item without reloading window
  useEffect(() => {
    return desktopBridge.onPipNavigate((params) => {
      const nextMode: 'live' | 'video' = params.mode === 'video' ? 'video' : 'live';
      setMode(nextMode);
      if (params.username) {
        setUsername(params.username);
      }
      if (params.muted !== undefined) setMuted(params.muted);
      if (params.videoOnly !== undefined) setVideoOnly(params.videoOnly);
      if (params.embedTemplate !== undefined) setEmbedTemplate(params.embedTemplate);
      if (nextMode === 'video') {
        setVideoError(null);
        if (params.videoSrc !== undefined) setVideoSrc(params.videoSrc);
        if (params.videoTitle !== undefined) setVideoTitle(params.videoTitle);
        if (Array.isArray(params.markers)) setMarkers(params.markers);
        if (typeof params.volume === 'number' && Number.isFinite(params.volume)) {
          setVolume(params.volume);
        }
        if (
          typeof params.initialTimeSec === 'number' &&
          Number.isFinite(params.initialTimeSec) &&
          params.initialTimeSec >= 0
        ) {
          setPendingInitialTime(params.initialTimeSec);
          setCurrentTime(params.initialTimeSec);
          const vid = videoRef.current;
          if (vid && vid.readyState >= 1) {
            const maxDur = Number.isFinite(vid.duration) ? vid.duration : params.initialTimeSec;
            vid.currentTime = Math.min(maxDur, params.initialTimeSec);
          }
        }
      }
      setSnapping(false);
      setSnapDone(false);
      setReloadToken(0);
    });
  }, []);

  // Attach HLS or direct source when Video PiP is active
  useEffect(() => {
    if (mode !== 'video') {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      return;
    }
    const vid = videoRef.current;
    if (!vid || !videoSrc) return;
    setVideoError(null);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHlsSource = /\.m3u8(\?|$)/i.test(videoSrc);
    if (isHlsSource && !vid.canPlayType('application/vnd.apple.mpegurl') && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      hls.loadSource(videoSrc);
      hls.attachMedia(vid);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void vid.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data?.fatal) {
          setVideoError('Unable to stream HLS video in PiP.');
        }
      });
    } else {
      vid.src = videoSrc;
      void vid.play().catch(() => {});
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [mode, videoSrc, reloadToken]);

  // Sync volume, mute, and playback rate to <video> element
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || mode !== 'video') return;
    vid.muted = muted;
    vid.volume = Math.max(0, Math.min(1, volume));
    vid.playbackRate = playbackRate;
  }, [mode, muted, volume, playbackRate]);

  // Report current playhead back to main process on unload & register MediaSession action handlers
  useEffect(() => {
    if (mode !== 'video') return;
    const vid = videoRef.current;
    const flushTime = () => {
      if (videoRef.current && Number.isFinite(videoRef.current.currentTime)) {
        desktopBridge.reportPipVideoTime(videoRef.current.currentTime);
      }
    };
    window.addEventListener('beforeunload', flushTime);

    if (vid && typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          void vid.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          vid.pause();
        });
        navigator.mediaSession.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
            const maxDur = Number.isFinite(vid.duration) ? vid.duration : details.seekTime;
            const target = Math.max(0, Math.min(maxDur, details.seekTime));
            vid.currentTime = target;
            setCurrentTime(target);
            desktopBridge.reportPipVideoTime(target);
          }
        });
        navigator.mediaSession.setActionHandler('seekbackward', (details) => {
          const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
          const target = Math.max(0, vid.currentTime - offset);
          vid.currentTime = target;
          setCurrentTime(target);
          desktopBridge.reportPipVideoTime(target);
        });
        navigator.mediaSession.setActionHandler('seekforward', (details) => {
          const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
          const maxDur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + offset;
          const target = Math.min(maxDur, vid.currentTime + offset);
          vid.currentTime = target;
          setCurrentTime(target);
          desktopBridge.reportPipVideoTime(target);
        });
      } catch {
        // Ignore unsupported mediaSession actions
      }
    }

    return () => {
      flushTime();
      window.removeEventListener('beforeunload', flushTime);
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
        try {
          navigator.mediaSession.setActionHandler('play', null);
          navigator.mediaSession.setActionHandler('pause', null);
          navigator.mediaSession.setActionHandler('seekto', null);
          navigator.mediaSession.setActionHandler('seekbackward', null);
          navigator.mediaSession.setActionHandler('seekforward', null);
        } catch {
          // Ignore cleanup
        }
      }
    };
  }, [mode, videoSrc]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (videoRef.current && mode === 'video') {
          desktopBridge.reportPipVideoTime(videoRef.current.currentTime);
        }
        void desktopBridge.closePip();
        return;
      }
      if (mode !== 'video') return;
      const vid = videoRef.current;
      if (!vid) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        if (vid.paused) {
          void vid.play().catch(() => {});
        } else {
          vid.pause();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = Math.max(0, vid.currentTime - 5);
        vid.currentTime = next;
        setCurrentTime(next);
        desktopBridge.reportPipVideoTime(next);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const maxDur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + 5;
        const next = Math.min(maxDur, vid.currentTime + 5);
        vid.currentTime = next;
        setCurrentTime(next);
        desktopBridge.reportPipVideoTime(next);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.min(1, Number((v + 0.05).toFixed(2))));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => {
          const next = Math.max(0, Number((v - 0.05).toFixed(2)));
          if (next <= 0) setMuted(true);
          return next;
        });
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        setMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode]);

  const handleMouseMove = () => {
    setIsHovered(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setIsHovered(false);
    }, 2500);
  };

  const handleMouseLeave = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    setIsHovered(false);
  };

  const handleSnap = async () => {
    if (!username || snapping) return;
    setSnapping(true);
    try {
      const res = await desktopBridge.captureSnapshotNow({
        username,
        source: 'manual',
      });
      if (res) {
        setSnapDone(true);
        if (snapFlashTimerRef.current !== null) {
          window.clearTimeout(snapFlashTimerRef.current);
        }
        snapFlashTimerRef.current = window.setTimeout(() => {
          setSnapDone(false);
        }, 1600);
      }
    } finally {
      setSnapping(false);
    }
  };

  const handleClose = async () => {
    if (mode === 'video' && videoRef.current && Number.isFinite(videoRef.current.currentTime)) {
      desktopBridge.reportPipVideoTime(videoRef.current.currentTime);
    }
    await desktopBridge.closePip();
  };

  const handleReturnToStudio = async () => {
    if (mode === 'video' && videoRef.current && Number.isFinite(videoRef.current.currentTime)) {
      desktopBridge.reportPipVideoTime(videoRef.current.currentTime);
    }
    await desktopBridge.focusMainWindow();
    await desktopBridge.closePip();
  };

  const togglePlayPause = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const seekBySeconds = (deltaSec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const maxDur = Number.isFinite(vid.duration) ? vid.duration : duration || vid.currentTime + Math.abs(deltaSec);
    const next = Math.max(0, Math.min(maxDur, vid.currentTime + deltaSec));
    vid.currentTime = next;
    setCurrentTime(next);
    desktopBridge.reportPipVideoTime(next);
  };

  const seekToExact = (targetSec: number) => {
    const vid = videoRef.current;
    if (!vid) return;
    const maxDur = Number.isFinite(vid.duration) ? vid.duration : duration || targetSec;
    const clamped = Math.max(0, Math.min(maxDur, targetSec));
    vid.currentTime = clamped;
    setCurrentTime(clamped);
    desktopBridge.reportPipVideoTime(clamped);
  };

  const cyclePlaybackRate = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackRate as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length] ?? 1;
    setPlaybackRate(next);
  };

  const effectiveTime = scrubPreviewSec !== null ? scrubPreviewSec : currentTime;
  const progressPct = duration > 0 ? Math.min(100, Math.max(0, (effectiveTime / duration) * 100)) : 0;
  const showControls = isHovered || (mode === 'video' && (!isPlaying || isScrubbing));

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onDoubleClick={mode === 'live' ? handleReturnToStudio : undefined}
      className="relative w-screen h-screen bg-black flex flex-col select-none overflow-hidden group"
    >
      {/* Subtle top drag strip kept thin & centered below controls when visible so OS hit-testing never steals button hover */}
      {!showControls && (
        <div
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
          onDoubleClick={handleReturnToStudio}
          title={
            mode === 'video'
              ? 'Drag to move window or double-click to return to Vault'
              : 'Drag to move window or double-click to return to Studio'
          }
          className="absolute top-0 left-6 right-6 h-5 z-20 cursor-move"
        />
      )}

      {/* Edge-to-Edge Live Stream or Vault/VOD Video Player */}
      <main className="absolute inset-0 w-full h-full bg-black overflow-hidden flex items-center justify-center">
        {mode === 'video' ? (
          <>
            <video
              ref={videoRef}
              playsInline
              autoPlay
              muted={muted}
              onClick={togglePlayPause}
              onDoubleClick={handleReturnToStudio}
              className="w-full h-full object-contain cursor-pointer"
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget;
                const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
                setDuration(dur);
                vid.volume = Math.max(0, Math.min(1, volume));
                vid.muted = muted;
                vid.playbackRate = playbackRate;
                if (pendingInitialTime > 0) {
                  const clamped = dur > 0 ? Math.min(dur, pendingInitialTime) : pendingInitialTime;
                  vid.currentTime = clamped;
                  setCurrentTime(clamped);
                  desktopBridge.reportPipVideoTime(clamped);
                }
              }}
              onTimeUpdate={(e) => {
                const vid = e.currentTarget;
                if (!isScrubbing) {
                  setCurrentTime(vid.currentTime);
                }
                const nowMs = Date.now();
                if (nowMs - lastReportedTimeRef.current >= 500) {
                  lastReportedTimeRef.current = nowMs;
                  desktopBridge.reportPipVideoTime(vid.currentTime);
                }
              }}
              onSeeked={(e) => {
                desktopBridge.reportPipVideoTime(e.currentTarget.currentTime);
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={(e) => {
                setIsPlaying(false);
                desktopBridge.reportPipVideoTime(e.currentTarget.currentTime);
              }}
              onEnded={() => setIsPlaying(false)}
              onError={() => setVideoError('Unable to play this video source inside PiP.')}
            />
            {videoError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 text-center p-4 gap-2 pointer-events-auto">
                <p className="text-xs text-rose-300 font-medium">{videoError}</p>
                <button
                  type="button"
                  onClick={handleReturnToStudio}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                >
                  Return to Vault
                </button>
              </div>
            )}
          </>
        ) : (
          <LiveStreamPlayer
            username={username}
            muted={muted}
            videoOnly={videoOnly}
            embedTemplate={embedTemplate}
            reloadToken={reloadToken}
            compact
            showPipOverlay={false}
            className="w-full h-full"
          />
        )}
        {snapDone && (
          <div
            aria-hidden="true"
            className="animate-shutter-flash absolute inset-0 pointer-events-none z-20"
          />
        )}
      </main>

      {/* Top Autohiding Floating Glass Header Bar */}
      <div
        className={`absolute top-2.5 left-3 right-3 z-30 transition-[opacity,transform] duration-[300ms] ease-[cubic-bezier(0.22,1.25,0.36,1)] pointer-events-none ${
          showControls ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 -translate-y-2 scale-[0.97]'
        }`}
      >
        <div
          style={{ WebkitAppRegion: showControls ? 'drag' : 'no-drag' } as React.CSSProperties}
          onDoubleClick={handleReturnToStudio}
          className={`h-9 px-2.5 sm:px-3 rounded-2xl bg-slate-950/85 backdrop-blur-xl border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.65)] flex items-center justify-between gap-1.5 sm:gap-2.5 flex-nowrap transition-colors ${
            showControls ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {/* Left: Brand + Model/Video Title + Mode Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <WatchPulseLogo size="sm" />
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-semibold text-white tracking-tight truncate max-w-[110px] sm:max-w-[200px]">
                {mode === 'video' ? videoTitle || username : username}
              </span>
              {mode === 'video' ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-950/90 text-cyan-200 border border-cyan-400/50 text-[9px] font-bold uppercase tracking-wider shrink-0">
                  VOD
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-950/90 text-rose-200 border border-rose-400/55 text-[9px] font-bold uppercase tracking-wider shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                  Live
                </span>
              )}
            </div>
          </div>

          {/* Right: Top Bar Controls */}
          <div
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="flex items-center gap-0.5 shrink-0 flex-nowrap"
          >
            {mode === 'live' && (
              <>
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  title={muted ? 'Unmute Audio' : 'Mute Audio'}
                  className={`p-1.5 rounded-lg transition-all active:scale-90 ${
                    muted
                      ? 'text-slate-400 hover:text-white hover:bg-white/10'
                      : 'text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/20'
                  }`}
                >
                  {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => void handleSnap()}
                  disabled={snapping}
                  title="Capture instant Snapshot to Model Vault"
                  className={`p-1.5 rounded-lg transition-all active:scale-90 disabled:opacity-50 ${
                    snapDone
                      ? 'text-emerald-300 bg-emerald-500/25 border border-emerald-400/45'
                      : 'text-slate-300 hover:text-emerald-200 hover:bg-emerald-500/15'
                  }`}
                >
                  {snapDone ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Camera className={`w-3.5 h-3.5 ${snapping ? 'animate-pulse' : ''}`} />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setReloadToken((t) => t + 1)}
                  title="Reload stream"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-all active:scale-90"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {/* Return to WatchPulse */}
            <button
              type="button"
              onClick={handleReturnToStudio}
              title={
                mode === 'video'
                  ? 'Return to Vault Player (syncs playback position)'
                  : 'Return to WatchPulse Studio (Restores stream to Stage)'
              }
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-all active:scale-90"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            {/* Close PiP */}
            <button
              type="button"
              onClick={handleClose}
              title="Close Picture in Picture"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/25 transition-all active:scale-90"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Interactive Scrub Timeline & Playback Bar (Vault / VOD Video Mode Only) */}
      {mode === 'video' && (
        <div
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className={`absolute bottom-2.5 left-3 right-3 z-30 transition-all duration-300 ${
            showControls
              ? 'opacity-100 translate-y-0 pointer-events-auto'
              : 'opacity-0 translate-y-1 pointer-events-none'
          }`}
        >
          <div className="px-3 py-2 rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.7)] space-y-1.5">
            {/* Full Interactive Timeline Scrub Slider + Color-Coded Chapter Ranges & Pins */}
            <div className="relative flex items-center h-4">
              <TimelineChapterOverlay
                duration={duration}
                markers={markers}
                onSeekTo={seekToExact}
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
                onMouseDown={() => setIsScrubbing(true)}
                onTouchStart={() => setIsScrubbing(true)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setScrubPreviewSec(val);
                  if (videoRef.current && Number.isFinite(val)) {
                    videoRef.current.currentTime = val;
                    setCurrentTime(val);
                  }
                }}
                onMouseUp={(e) => {
                  const val = Number((e.target as HTMLInputElement).value);
                  setIsScrubbing(false);
                  setScrubPreviewSec(null);
                  seekToExact(val);
                }}
                onTouchEnd={(e) => {
                  const val = Number((e.target as HTMLInputElement).value);
                  setIsScrubbing(false);
                  setScrubPreviewSec(null);
                  seekToExact(val);
                }}
                className="relative z-10 w-full h-1.5 rounded-full appearance-none cursor-pointer accent-cyan-400"
              />
            </div>

            {/* Playback & Volume Row */}
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={togglePlayPause}
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => seekBySeconds(-10)}
                  title="Rewind 10s"
                  className="px-1.5 py-1 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-0.5 text-[10px] font-semibold"
                >
                  <RotateCcw className="w-3 h-3" />
                  10
                </button>
                <button
                  type="button"
                  onClick={() => seekBySeconds(10)}
                  title="Forward 10s"
                  className="px-1.5 py-1 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white flex items-center gap-0.5 text-[10px] font-semibold"
                >
                  10
                  <RotateCw className="w-3 h-3" />
                </button>
                <span className="ml-1 font-mono text-[11px] text-slate-200 tabular-nums">
                  {formatPipTime(effectiveTime)} <span className="text-slate-500">/</span>{' '}
                  {formatPipTime(duration)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  title={muted ? 'Unmute (M)' : 'Mute (M)'}
                  className={`p-1 rounded-lg transition-colors ${
                    muted ? 'text-slate-400 hover:text-white' : 'text-cyan-300 hover:bg-white/10'
                  }`}
                >
                  {muted || volume <= 0 ? (
                    <VolumeX className="w-3.5 h-3.5" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  aria-label="Volume"
                  onChange={(e) => {
                    const nextVol = Number(e.target.value);
                    setVolume(nextVol);
                    setMuted(nextVol <= 0);
                  }}
                  className="w-14 h-1 rounded-full appearance-none cursor-pointer accent-cyan-400 bg-white/20 hidden sm:block"
                />
                <button
                  type="button"
                  onClick={cyclePlaybackRate}
                  title="Cycle playback speed"
                  className="px-1.5 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-slate-200 font-mono text-[10px] font-semibold"
                >
                  {playbackRate}x
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
