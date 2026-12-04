import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Maximize2,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { WatchPulseLogo } from '../common/WatchPulseLogo';
import { LiveStreamPlayer } from '../common/LiveStreamPlayer';

interface PipWindowViewProps {
  username: string;
  initialMuted?: boolean;
  initialVideoOnly?: boolean;
  embedTemplate?: string;
}

export const PipWindowView: React.FC<PipWindowViewProps> = ({
  username: initialUsername,
  initialMuted = false,
  initialVideoOnly = true,
  embedTemplate: initialEmbedTemplate,
}) => {
  const [username, setUsername] = useState(initialUsername);
  const [muted, setMuted] = useState(initialMuted);
  const [videoOnly, setVideoOnly] = useState(initialVideoOnly);
  const [embedTemplate, setEmbedTemplate] = useState(initialEmbedTemplate);
  const [reloadToken, setReloadToken] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [snapDone, setSnapDone] = useState(false);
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

  // Smoothly switch model stream in-place when user picks another model without window reloading
  useEffect(() => {
    return desktopBridge.onPipNavigate((params) => {
      if (params.username) {
        setUsername(params.username);
        if (params.muted !== undefined) setMuted(params.muted);
        if (params.videoOnly !== undefined) setVideoOnly(params.videoOnly);
        if (params.embedTemplate !== undefined) setEmbedTemplate(params.embedTemplate);
        setSnapping(false);
        setSnapDone(false);
        setReloadToken(0);
      }
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void desktopBridge.closePip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
    await desktopBridge.closePip();
  };

  const handleReturnToStudio = async () => {
    await desktopBridge.focusMainWindow();
    await desktopBridge.closePip();
  };

  return (
    <div
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onDoubleClick={handleReturnToStudio}
      className="relative w-screen h-screen bg-black flex flex-col select-none overflow-hidden group"
    >
      {/* Subtle top drag strip kept thin & centered below controls when visible so OS hit-testing never steals button hover */}
      {!isHovered && (
        <div
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
          onDoubleClick={handleReturnToStudio}
          title="Drag to move window or double-click to return to Studio"
          className="absolute top-0 left-6 right-6 h-5 z-20 cursor-move"
        />
      )}

      {/* Pure Edge-to-Edge Live Stream Video (100% full window, zero black borders or bars) */}
      <main className="absolute inset-0 w-full h-full bg-black overflow-hidden flex items-center justify-center">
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
      </main>

      {/* Decluttered Autohiding Floating Glass Controls */}
      <div
        className={`absolute top-2.5 left-3 right-3 z-30 transition-all duration-300 pointer-events-none ${
          isHovered ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-1'
        }`}
      >
        <div
          style={{ WebkitAppRegion: isHovered ? 'drag' : 'no-drag' } as React.CSSProperties}
          onDoubleClick={handleReturnToStudio}
          className={`h-9 px-2.5 sm:px-3 rounded-2xl bg-slate-950/85 backdrop-blur-xl border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.65)] flex items-center justify-between gap-1.5 sm:gap-2.5 flex-nowrap transition-colors ${
            isHovered ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          {/* Left: Brand + Model Name + High-Contrast Live Pill */}
          <div className="flex items-center gap-2 min-w-0">
            <WatchPulseLogo size="sm" />
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-semibold text-white tracking-tight truncate max-w-[80px] sm:max-w-[140px]">
                {username}
              </span>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-rose-950/90 text-rose-200 border border-rose-400/55 text-[9px] font-bold uppercase tracking-wider shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                Live
              </span>
            </div>
          </div>

          {/* Right: Modern PiP Controls (Audio · Snap · Reload · Stage · Close) */}
          <div
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="flex items-center gap-0.5 shrink-0 flex-nowrap"
          >
            {/* Audio Toggle */}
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

            {/* Instant Vault Snapshot */}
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

            {/* Reload Stream */}
            <button
              type="button"
              onClick={() => setReloadToken((t) => t + 1)}
              title="Reload stream"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-all active:scale-90"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            {/* Return to WatchPulse Studio */}
            <button
              type="button"
              onClick={handleReturnToStudio}
              title="Return to WatchPulse Studio (Restores stream to Stage)"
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
    </div>
  );
};
