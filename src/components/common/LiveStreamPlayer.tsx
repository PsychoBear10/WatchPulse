import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Camera, Lock, MonitorPlay, PictureInPicture2, RefreshCw, Tv } from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { LiveRoomInfo, LiveStreamResolveResult } from '../../types/models';
import { buildLivePreviewUrl } from '../../utils/sanitizer';
import { SeamlessWebView } from './SeamlessWebView';

interface LiveStreamPlayerProps {
  username: string;
  muted: boolean;
  videoOnly: boolean;
  embedTemplate?: string;
  reloadToken?: number;
  liveRoom?: LiveRoomInfo;
  compact?: boolean;
  showPipOverlay?: boolean;
  className?: string;
}

const STREAM_RESOLVE_CACHE = new Map<
  string,
  { resolvedAt: number; result: LiveStreamResolveResult }
>();
const CACHE_TTL_MS = 20_000;
const MAX_CACHE_ENTRIES = 100;
const SWEEP_INTERVAL_MS = 30_000;

function sweepExpiredEntries() {
  const now = Date.now();
  for (const [key, value] of STREAM_RESOLVE_CACHE.entries()) {
    if (now - value.resolvedAt >= CACHE_TTL_MS) {
      STREAM_RESOLVE_CACHE.delete(key);
    }
  }
}

function getCachedStreamResolve(key: string) {
  const entry = STREAM_RESOLVE_CACHE.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.resolvedAt >= CACHE_TTL_MS) {
    STREAM_RESOLVE_CACHE.delete(key);
    return undefined;
  }
  // Refresh LRU order on access
  STREAM_RESOLVE_CACHE.delete(key);
  STREAM_RESOLVE_CACHE.set(key, entry);
  return entry;
}

function setCachedStreamResolve(key: string, result: LiveStreamResolveResult) {
  if (STREAM_RESOLVE_CACHE.has(key)) {
    STREAM_RESOLVE_CACHE.delete(key);
  } else if (STREAM_RESOLVE_CACHE.size >= MAX_CACHE_ENTRIES) {
    // Evict oldest (LRU) entry
    const oldestKey = STREAM_RESOLVE_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      STREAM_RESOLVE_CACHE.delete(oldestKey);
    }
  }
  STREAM_RESOLVE_CACHE.set(key, {
    resolvedAt: Date.now(),
    result,
  });
}

// Periodic sweep of expired entries to prevent heap memory accumulation
if (typeof setInterval !== 'undefined') {
  const sweepTimer = setInterval(sweepExpiredEntries, SWEEP_INTERVAL_MS);
  if (typeof sweepTimer === 'object' && typeof (sweepTimer as any)?.unref === 'function') {
    (sweepTimer as any).unref();
  }
}

export const LiveStreamPlayer: React.FC<LiveStreamPlayerProps> = ({
  username,
  muted,
  videoOnly,
  embedTemplate,
  reloadToken = 0,
  liveRoom,
  compact = false,
  showPipOverlay = true,
  className = '',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastReloadRef = useRef(reloadToken);
  const mutedRef = useRef(muted);
  const snapTimerRef = useRef<number | null>(null);

  const [resolving, setResolving] = useState(videoOnly);
  const [hlsUrl, setHlsUrl] = useState<string | null>(null);
  const [roomStatus, setRoomStatus] = useState<string | undefined>(
    liveRoom?.currentShow
  );
  const [fallbackToWebview, setFallbackToWebview] = useState(!videoOnly);
  const [isPipActive, setIsPipActive] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [snapping, setSnapping] = useState(false);

  const handleCaptureSnapshot = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (snapping || !desktopBridge.isElectron()) return;
    setSnapping(true);
    try {
      let dataUrl: string | undefined;
      const v = videoRef.current;
      if (v && v.videoWidth > 0 && v.videoHeight > 0) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = v.videoWidth;
          canvas.height = v.videoHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            dataUrl = canvas.toDataURL('image/jpeg', 0.94);
          }
        } catch {
          // Cross-origin canvas taint fallback: Electron grabs frame via HLS directly
          dataUrl = undefined;
        }
      }
      await desktopBridge.captureSnapshotNow({
        username,
        dataUrl,
        source: 'manual',
      });
    } finally {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
      }
      snapTimerRef.current = window.setTimeout(() => {
        snapTimerRef.current = null;
        setSnapping(false);
      }, 450);
    }
  };

  useEffect(() => {
    return () => {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && Boolean(window.electronAPI)) {
      let cancelled = false;
      setPipSupported(true);
      const clean = username.trim().toLowerCase();
      void desktopBridge.getPipState().then((state) => {
        if (!cancelled) {
          setIsPipActive(Boolean(state.isOpen && state.username === clean));
        }
      });
      const unsub = desktopBridge.onPipStateChanged((state) => {
        if (!cancelled) {
          setIsPipActive(Boolean(state.isOpen && state.username === clean));
        }
      });
      return () => {
        cancelled = true;
        unsub();
      };
    }

    setPipSupported(
      typeof document !== 'undefined' &&
        'pictureInPictureEnabled' in document &&
        Boolean(document.pictureInPictureEnabled)
    );
  }, [username]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || Boolean(window.electronAPI)) return;

    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);

    video.addEventListener('enterpictureinpicture', onEnterPip);
    video.addEventListener('leavepictureinpicture', onLeavePip);

    return () => {
      video.removeEventListener('enterpictureinpicture', onEnterPip);
      video.removeEventListener('leavepictureinpicture', onLeavePip);
      if (document.pictureInPictureElement === video) {
        void document.exitPictureInPicture().catch(() => {});
      }
    };
  }, [hlsUrl, fallbackToWebview]);

  const handleTogglePip = async () => {
    try {
      if (window.electronAPI) {
        await desktopBridge.togglePip({
          username,
          muted: mutedRef.current,
          videoOnly,
          embedTemplate,
        });
        return;
      }

      if (!videoRef.current) return;
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch (err) {
      console.warn('[WatchPulse] Picture-in-Picture error:', err);
    }
  };

  const embedSrc = buildLivePreviewUrl(username, embedTemplate, videoOnly, muted);
  const thumbSrc =
    liveRoom?.imageUrl ||
    `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(username)}.jpg`;

  // Sync mute state immediately onto active HTML5 video without tearing down HLS
  useEffect(() => {
    mutedRef.current = muted;
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  // Resolve HLS stream URL when Video Only mode is enabled
  useEffect(() => {
    if (!videoOnly) {
      setResolving(false);
      setHlsUrl(null);
      setFallbackToWebview(true);
      return;
    }

    let cancelled = false;
    const forceRefresh = lastReloadRef.current !== reloadToken;
    lastReloadRef.current = reloadToken;
    const cleanKey = username.trim().toLowerCase();

    const cached = !forceRefresh ? getCachedStreamResolve(cleanKey) : undefined;
    if (
      cached &&
      Date.now() - cached.resolvedAt < CACHE_TTL_MS &&
      (!liveRoom?.currentShow ||
        !cached.result.roomStatus ||
        cached.result.roomStatus === liveRoom.currentShow)
    ) {
      const res = cached.result;
      setResolving(false);
      setRoomStatus(res.roomStatus ?? liveRoom?.currentShow);
      if (res.ok && res.hlsUrl) {
        setHlsUrl(res.hlsUrl);
        setFallbackToWebview(false);
      } else {
        setHlsUrl(null);
        setFallbackToWebview(
          !['private', 'away', 'hidden', 'offline'].includes(res.roomStatus || '')
        );
      }
      return;
    }

    setResolving(true);
    setFallbackToWebview(false);

    void desktopBridge.resolveLiveStream(cleanKey).then((res) => {
      if (cancelled) return;
      setCachedStreamResolve(cleanKey, res);
      setResolving(false);
      setRoomStatus(res.roomStatus ?? liveRoom?.currentShow);
      if (res.ok && res.hlsUrl) {
        setHlsUrl(res.hlsUrl);
        setFallbackToWebview(false);
      } else {
        setHlsUrl(null);
        const isExplicitNonPublic =
          res.roomStatus &&
          ['private', 'away', 'hidden', 'offline'].includes(res.roomStatus);
        setFallbackToWebview(!isExplicitNonPublic);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [liveRoom?.currentShow, reloadToken, username, videoOnly]);

  // Mount hls.js onto <video> once hlsUrl resolves
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl || !videoOnly || fallbackToWebview) return;

    video.muted = mutedRef.current;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let recoveredOnce = false;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 15,
        maxBufferLength: 12,
      });
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.muted = mutedRef.current;
        void video.play().catch(() => {
          // ignore autoplay promise rejection if tab hidden
        });
      });
      hls.on(Hls.Events.ERROR, (_event, errData) => {
        if (!errData.fatal) return;
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredOnce) {
          recoveredOnce = true;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        setFallbackToWebview(true);
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.muted = mutedRef.current;
      video.src = hlsUrl;
      void video.play().catch(() => {
        // ignore autoplay promise rejection
      });
    } else {
      setFallbackToWebview(true);
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [fallbackToWebview, hlsUrl, videoOnly]);

  if (!videoOnly || fallbackToWebview) {
    return (
      <div className={`relative w-full h-full ${className}`}>
        <SeamlessWebView
          src={embedSrc}
          muted={muted}
          videoOnly={videoOnly}
          title={username}
          reloadToken={reloadToken}
          className="w-full h-full"
        />
        {showPipOverlay && !compact && pipSupported && (
          <div className="absolute top-3 right-3 z-20 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
            <button
              type="button"
              onClick={handleTogglePip}
              title={
                isPipActive
                  ? 'Exit Picture-in-Picture floating window'
                  : 'Picture-in-Picture — float this model\'s live stream above other apps and windows'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur-md transition-all shadow-xl active:scale-95 ${
                isPipActive
                  ? 'bg-indigo-600 text-white border-indigo-400 ring-2 ring-indigo-400/50 shadow-glow'
                  : 'bg-black/65 hover:bg-black/85 text-slate-200 hover:text-white border-white/20 hover:border-white/40'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5 text-indigo-300" />
              <span>{isPipActive ? 'In PiP Window' : 'Picture in Picture'}</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const normalizedStatus = (roomStatus || '').toLowerCase();
  const nonPublicStatus =
    !hlsUrl &&
    !resolving &&
    ['private', 'away', 'hidden', 'offline'].includes(normalizedStatus);

  if (nonPublicStatus) {
    const labelMap: Record<string, string> = {
      private: 'Private Show in Progress',
      away: 'Performer Is Away',
      hidden: 'Room Hidden',
      offline: 'Currently Offline',
    };
    return (
      <div
        className={`relative w-full h-full bg-[#090B10] flex flex-col items-center justify-center p-3 text-center gap-2 ${className}`}
      >
        <div className="w-9 h-9 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center">
          <Lock className="w-4 h-4 text-amber-300" />
        </div>
        <div className="text-xs font-semibold text-slate-200">
          {labelMap[normalizedStatus] || normalizedStatus}
        </div>
        {!compact && (
          <button
            type="button"
            onClick={() => setFallbackToWebview(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 border border-white/10"
          >
            <MonitorPlay className="w-3 h-3" />
            Open Embed View
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`relative w-full h-full bg-black overflow-hidden group ${className}`}>
      <video
        ref={videoRef}
        muted={muted}
        autoPlay
        playsInline
        controls={!compact}
        poster={thumbSrc}
        className="w-full h-full object-contain bg-black"
      />

      {/* Picture-in-Picture & Snapshot Overlay (Reveals on hover) */}
      {showPipOverlay && !compact && desktopBridge.isElectron() && (
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
          <button
            type="button"
            onClick={handleCaptureSnapshot}
            title="Capture Frame-Perfect Snapshot to Vault"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur-md transition-all shadow-xl active:scale-95 ${
              snapping
                ? 'bg-emerald-500 text-white border-emerald-300 scale-95'
                : 'bg-black/65 hover:bg-black/85 text-slate-200 hover:text-white border-white/20 hover:border-white/40'
            }`}
          >
            <Camera className="w-3.5 h-3.5 text-emerald-300" />
            <span>{snapping ? 'Saved!' : 'Snap'}</span>
          </button>
          {pipSupported && (
            <button
              type="button"
              onClick={handleTogglePip}
              title={
                isPipActive
                  ? 'Exit Picture-in-Picture mode'
                  : 'Picture-in-Picture — float this model\'s live stream above other views and apps'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border backdrop-blur-md transition-all shadow-xl active:scale-95 ${
                isPipActive
                  ? 'bg-indigo-600 text-white border-indigo-400 ring-2 ring-indigo-400/50 shadow-glow'
                  : 'bg-black/65 hover:bg-black/85 text-slate-200 hover:text-white border-white/20 hover:border-white/40'
              }`}
            >
              <PictureInPicture2 className="w-3.5 h-3.5 text-indigo-300" />
              <span>{isPipActive ? 'In PiP Window' : 'Picture in Picture'}</span>
            </button>
          )}
        </div>
      )}

      {resolving && (
        <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-1.5 pointer-events-none">
          <RefreshCw className="w-4 h-4 text-indigo-300 animate-spin" />
          {!compact && (
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-300">
              <Tv className="w-3 h-3 text-indigo-400" />
              Loading live video stream...
            </span>
          )}
        </div>
      )}
    </div>
  );
};
