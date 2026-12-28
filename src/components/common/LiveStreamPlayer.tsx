import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Camera, Globe, Lock, MonitorPlay, PictureInPicture2, RefreshCw, Tv } from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { LiveRoomInfo, LiveStreamResolveResult } from '../../types/models';
import { buildLivePreviewUrl } from '../../utils/sanitizer';
import { SeamlessWebView } from './SeamlessWebView';
import {
  LiveQualityOption,
  LiveStreamStats,
  WatchPulsePlayerHud,
  getPersistentPlayerVolume,
  setPersistentPlayerVolume,
  useContainerFullscreen,
} from './WatchPulsePlayerHud';

interface LiveStreamPlayerProps {
  username: string;
  muted: boolean;
  videoOnly: boolean;
  embedTemplate?: string;
  reloadToken?: number;
  liveRoom?: LiveRoomInfo;
  compact?: boolean;
  showPipOverlay?: boolean;
  showUnifiedHud?: boolean;
  preferredProxyId?: string;
  proxySwitchNonce?: number;
  onToggleMute?: () => void;
  onRequestReload?: () => void;
  onProxyRouteActive?: (proxyId?: string, label?: string) => void;
  className?: string;
}

const STREAM_RESOLVE_CACHE = new Map<
  string,
  { resolvedAt: number; result: LiveStreamResolveResult }
>();
const CACHE_TTL_MS = 20_000;
const MAX_CACHE_ENTRIES = 100;
const SWEEP_INTERVAL_MS = 30_000;

// Queue compact Wall stream resolutions so opening Wall doesn't burst 24 requests at once (triggers CF 403)
const MAX_COMPACT_RESOLVE_CONCURRENCY = 3;
let compactResolvesInFlight = 0;
const compactResolveQueue: Array<() => void> = [];

function runWithCompactResolveGate<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      compactResolvesInFlight += 1;
      fn()
        .then(resolve, reject)
        .finally(() => {
          compactResolvesInFlight = Math.max(0, compactResolvesInFlight - 1);
          const next = compactResolveQueue.shift();
          if (next) next();
        });
    };
    if (compactResolvesInFlight < MAX_COMPACT_RESOLVE_CONCURRENCY) {
      start();
    } else {
      compactResolveQueue.push(start);
    }
  });
}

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
  STREAM_RESOLVE_CACHE.delete(key);
  STREAM_RESOLVE_CACHE.set(key, entry);
  return entry;
}

function setCachedStreamResolve(key: string, result: LiveStreamResolveResult) {
  if (STREAM_RESOLVE_CACHE.has(key)) {
    STREAM_RESOLVE_CACHE.delete(key);
  } else if (STREAM_RESOLVE_CACHE.size >= MAX_CACHE_ENTRIES) {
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

if (typeof setInterval !== 'undefined') {
  const sweepTimer = setInterval(sweepExpiredEntries, SWEEP_INTERVAL_MS);
  if (typeof sweepTimer === 'object' && typeof (sweepTimer as any)?.unref === 'function') {
    (sweepTimer as any).unref();
  }
}

interface StreamWebviewSurfaceProps {
  src: string;
  muted: boolean;
  videoOnly: boolean;
  title: string;
  reloadToken: number;
}

/** Memoized surface so HUD hover/fullscreen re-renders never disturb an active WebView stream. */
const StreamWebviewSurface = memo<StreamWebviewSurfaceProps>(
  ({ src, muted, videoOnly, title, reloadToken }) => (
    <SeamlessWebView
      src={src}
      muted={muted}
      videoOnly={videoOnly}
      title={title}
      reloadToken={reloadToken}
      className="w-full h-full"
    />
  )
);

interface StreamVideoSurfaceProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  poster: string;
  muted: boolean;
  fitMode: 'contain' | 'cover';
  nativeControls: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onPlay: () => void;
  onPause: () => void;
}

/** Memoized <video> element isolated from HUD state changes to keep live playback tear-free. */
const StreamVideoSurface = memo<StreamVideoSurfaceProps>(
  ({
    videoRef,
    poster,
    muted,
    fitMode,
    nativeControls,
    onClick,
    onDoubleClick,
    onPlay,
    onPause,
  }) => (
    <video
      ref={videoRef}
      muted={muted}
      autoPlay
      playsInline
      controls={nativeControls}
      poster={poster}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPlay={onPlay}
      onPause={onPause}
      className={`w-full h-full bg-black ${
        fitMode === 'cover' ? 'object-cover' : 'object-contain'
      }`}
    />
  )
);

export const LiveStreamPlayer: React.FC<LiveStreamPlayerProps> = ({
  username,
  muted,
  videoOnly,
  embedTemplate,
  reloadToken = 0,
  liveRoom,
  compact = false,
  showPipOverlay = true,
  showUnifiedHud = !compact,
  preferredProxyId,
  proxySwitchNonce = 0,
  onToggleMute,
  onRequestReload,
  onProxyRouteActive,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const lastReloadRef = useRef(reloadToken);
  const lastProxyPrefRef = useRef<string | undefined>(preferredProxyId);
  const lastProxySwitchNonceRef = useRef(proxySwitchNonce);
  const activeProxyIdRef = useRef<string | undefined>(undefined);
  const excludedProxyIdsRef = useRef<string[]>([]);
  const lastUsernameRef = useRef(username.trim().toLowerCase());
  const lastVideoOnlyRef = useRef(videoOnly);
  const mutedRef = useRef(muted);
  const activePlayingUserRef = useRef<string | null>(null);
  const hasActiveHlsRef = useRef(false);
  const takeoverRetryRef = useRef<{ sessionKey: string; attempts: number }>({
    sessionKey: '',
    attempts: 0,
  });
  const snapTimerRef = useRef<number | null>(null);
  const hudHideTimerRef = useRef<number | null>(null);

  const [internalReloadNonce, setInternalReloadNonce] = useState(0);
  const [localMutedOverride, setLocalMutedOverride] = useState<boolean | null>(null);
  const [volume, setVolume] = useState<number>(() => getPersistentPlayerVolume());
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [isPlaying, setIsPlaying] = useState(true);
  const [hudVisible, setHudVisible] = useState(false);

  const [resolving, setResolving] = useState(videoOnly);
  const [hlsUrl, setHlsUrl] = useState<string | null>(null);
  const [proxyRouteLabel, setProxyRouteLabel] = useState<string | null>(null);
  const [roomStatus, setRoomStatus] = useState<string | undefined>(
    liveRoom?.currentShow
  );
  const [fallbackToWebview, setFallbackToWebview] = useState(!videoOnly);
  const [isPipActive, setIsPipActive] = useState(false);
  const [pipSupported, setPipSupported] = useState(false);
  const [snapping, setSnapping] = useState(false);
  const [snapFlashNonce, setSnapFlashNonce] = useState(0);

  const [qualityOptions, setQualityOptions] = useState<LiveQualityOption[]>([]);
  const [activeQualityIndex, setActiveQualityIndex] = useState<number>(-1);
  const [streamStats, setStreamStats] = useState<LiveStreamStats | null>(null);
  const [latencySec, setLatencySec] = useState(0);

  const effectiveMuted = localMutedOverride !== null ? localMutedOverride : muted;
  const effectiveReloadToken = reloadToken + internalReloadNonce;
  const { isFullscreen, toggleFullscreen } = useContainerFullscreen(containerRef);

  // Reset local mute override whenever parent Stage mute changes
  useEffect(() => {
    setLocalMutedOverride(null);
  }, [muted, username]);

  const bumpHud = useCallback(() => {
    if (!showUnifiedHud || compact) return;
    setHudVisible(true);
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
    }
    hudHideTimerRef.current = window.setTimeout(() => {
      hudHideTimerRef.current = null;
      setHudVisible(false);
    }, 2400);
  }, [compact, showUnifiedHud]);

  const hideHud = useCallback(() => {
    if (hudHideTimerRef.current !== null) {
      window.clearTimeout(hudHideTimerRef.current);
      hudHideTimerRef.current = null;
    }
    setHudVisible(false);
  }, []);

  const handleToggleMute = useCallback(() => {
    if (onToggleMute) {
      onToggleMute();
    } else {
      setLocalMutedOverride((prev) => !(prev !== null ? prev : mutedRef.current));
    }
    bumpHud();
  }, [bumpHud, onToggleMute]);

  const handleChangeVolume = useCallback(
    (nextVol: number) => {
      const clamped = setPersistentPlayerVolume(nextVol);
      setVolume(clamped);
      if (videoRef.current) {
        videoRef.current.volume = clamped;
      }
      if (clamped > 0 && effectiveMuted) {
        handleToggleMute();
      } else if (clamped <= 0 && !effectiveMuted) {
        handleToggleMute();
      }
      bumpHud();
    },
    [bumpHud, effectiveMuted, handleToggleMute]
  );

  const handleCaptureSnapshot = useCallback(
    async (e?: React.MouseEvent) => {
      e?.stopPropagation();
      if (snapping || !desktopBridge.isElectron()) return;
      setSnapping(true);
      setSnapFlashNonce((n) => n + 1);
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
        }, 700);
      }
    },
    [snapping, username]
  );

  useEffect(() => {
    return () => {
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
      }
      if (hudHideTimerRef.current !== null) {
        window.clearTimeout(hudHideTimerRef.current);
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
          setIsPipActive(
            Boolean(state.isOpen && state.mode !== 'video' && state.username === clean)
          );
        }
      });
      const unsub = desktopBridge.onPipStateChanged((state) => {
        if (!cancelled) {
          setIsPipActive(
            Boolean(state.isOpen && state.mode !== 'video' && state.username === clean)
          );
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

  const handleTogglePip = useCallback(async () => {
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
  }, [embedTemplate, username, videoOnly]);

  const handleTogglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
    bumpHud();
  }, [bumpHud]);

  const handleJumpToLive = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.seekable || video.seekable.length === 0) return;
    const edge = video.seekable.end(video.seekable.length - 1);
    if (Number.isFinite(edge) && edge > 0.5) {
      video.currentTime = Math.max(0, edge - 0.5);
      setLatencySec(0);
    }
    if (video.paused) {
      void video.play().catch(() => {});
    }
    bumpHud();
  }, [bumpHud]);

  const handleSelectQuality = useCallback(
    (levelIndex: number) => {
      setActiveQualityIndex(levelIndex);
      if (hlsRef.current) {
        // Imperatively adjust next segment quality so active playback never drops
        hlsRef.current.nextLevel = levelIndex;
      }
      bumpHud();
    },
    [bumpHud]
  );

  const handleSwitchToNextProxy = useCallback(() => {
    const cleanKey = username.trim().toLowerCase();
    const curProxyId = activeProxyIdRef.current;
    if (curProxyId && !excludedProxyIdsRef.current.includes(curProxyId)) {
      excludedProxyIdsRef.current = [...excludedProxyIdsRef.current, curProxyId].slice(-5);
    }
    STREAM_RESOLVE_CACHE.delete(cleanKey);
    setResolving(true);
    setFallbackToWebview(false);
    void desktopBridge
      .resolveLiveStream(cleanKey, {
        excludeProxyIds: excludedProxyIdsRef.current,
      })
      .then((res) => {
        setCachedStreamResolve(cleanKey, res);
        setResolving(false);
        setRoomStatus(res.roomStatus);
        activeProxyIdRef.current = res.proxyId;
        onProxyRouteActive?.(res.proxyId, res.proxyRouteLabel);
        if (res.ok && (res.proxyRelayUrl || res.hlsUrl)) {
          setHlsUrl(res.proxyRelayUrl || res.hlsUrl || null);
          setProxyRouteLabel(res.proxyRouteLabel ?? null);
          setFallbackToWebview(false);
        } else {
          setHlsUrl(null);
          setProxyRouteLabel(null);
          setFallbackToWebview(
            !compact && !['private', 'away', 'hidden', 'offline'].includes(res.roomStatus || '')
          );
        }
      });
    bumpHud();
  }, [bumpHud, onProxyRouteActive, username]);

  const handleReload = useCallback(() => {
    excludedProxyIdsRef.current = [];
    if (onRequestReload) {
      onRequestReload();
    } else {
      setInternalReloadNonce((n) => n + 1);
    }
    bumpHud();
  }, [bumpHud, onRequestReload]);

  // Unified invisible player keyboard controls when in Stage (!compact && showUnifiedHud)
  useEffect(() => {
    if (compact || !showUnifiedHud) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = (e.target as HTMLElement | null) || (document.activeElement as HTMLElement | null);
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMute();
      } else if ((e.code === 'Space' || e.key === 'k' || e.key === 'K') && !fallbackToWebview) {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowUp' && !fallbackToWebview) {
        e.preventDefault();
        handleChangeVolume(Math.min(1, Number((volume + 0.05).toFixed(2))));
      } else if (e.key === 'ArrowDown' && !fallbackToWebview) {
        e.preventDefault();
        handleChangeVolume(Math.max(0, Number((volume - 0.05).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    compact,
    fallbackToWebview,
    handleChangeVolume,
    handleToggleMute,
    handleTogglePlay,
    showUnifiedHud,
    toggleFullscreen,
    volume,
  ]);

  const embedSrc = buildLivePreviewUrl(username, embedTemplate, videoOnly, effectiveMuted);
  const thumbSrc =
    liveRoom?.imageUrl ||
    `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(username)}.jpg`;

  // Imperatively sync mute and volume onto active HTML5 video without tearing down HLS
  useEffect(() => {
    mutedRef.current = effectiveMuted;
    if (videoRef.current) {
      videoRef.current.muted = effectiveMuted;
      videoRef.current.volume = volume;
    }
  }, [effectiveMuted, volume]);

  // Resolve HLS stream URL when Video Only mode is enabled (guarded against live-feed poll churn)
  useEffect(() => {
    const cleanKey = username.trim().toLowerCase();
    const prefChanged = lastProxyPrefRef.current !== preferredProxyId;
    const switchTriggered = lastProxySwitchNonceRef.current !== proxySwitchNonce;
    const forceRefresh =
      lastReloadRef.current !== effectiveReloadToken ||
      lastUsernameRef.current !== cleanKey ||
      lastVideoOnlyRef.current !== videoOnly ||
      prefChanged ||
      switchTriggered;

    if (lastUsernameRef.current !== cleanKey || prefChanged) {
      excludedProxyIdsRef.current = [];
    }

    lastReloadRef.current = effectiveReloadToken;
    lastUsernameRef.current = cleanKey;
    lastVideoOnlyRef.current = videoOnly;
    lastProxyPrefRef.current = preferredProxyId;
    lastProxySwitchNonceRef.current = proxySwitchNonce;

    if (prefChanged || switchTriggered) {
      STREAM_RESOLVE_CACHE.delete(cleanKey);
    }

    if (!videoOnly) {
      hasActiveHlsRef.current = false;
      activePlayingUserRef.current = null;
      activeProxyIdRef.current = undefined;
      setResolving(false);
      setHlsUrl(null);
      setProxyRouteLabel(null);
      onProxyRouteActive?.(undefined, undefined);
      setQualityOptions([]);
      setStreamStats(null);
      setFallbackToWebview(!compact);
      return;
    }

    // Do NOT interrupt an already playing stream just because background feed status changed
    if (
      !forceRefresh &&
      hasActiveHlsRef.current &&
      activePlayingUserRef.current === cleanKey
    ) {
      if (liveRoom?.currentShow) {
        setRoomStatus(liveRoom.currentShow);
      }
      return;
    }

    let cancelled = false;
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
      activeProxyIdRef.current = res.proxyId;
      onProxyRouteActive?.(res.proxyId, res.proxyRouteLabel);
      if (res.ok && (res.proxyRelayUrl || res.hlsUrl)) {
        setHlsUrl(res.proxyRelayUrl || res.hlsUrl || null);
        setProxyRouteLabel(res.proxyRouteLabel ?? null);
        setFallbackToWebview(false);
      } else {
        setHlsUrl(null);
        setProxyRouteLabel(null);
        setFallbackToWebview(
          !compact && !['private', 'away', 'hidden', 'offline'].includes(res.roomStatus || '')
        );
      }
      return;
    }

    setResolving(true);
    setFallbackToWebview(false);

    const resolveOpts =
      preferredProxyId || excludedProxyIdsRef.current.length > 0
        ? {
            forceProxyId:
              preferredProxyId && preferredProxyId !== 'auto' ? preferredProxyId : undefined,
            excludeProxyIds:
              excludedProxyIdsRef.current.length > 0 ? excludedProxyIdsRef.current : undefined,
          }
        : undefined;

    const invokeResolve = () => desktopBridge.resolveLiveStream(cleanKey, resolveOpts);
    const resolvePromise = compact ? runWithCompactResolveGate(invokeResolve) : invokeResolve();
    void resolvePromise.then((res) => {
      if (cancelled) return;
      setCachedStreamResolve(cleanKey, res);
      setResolving(false);
      setRoomStatus(res.roomStatus ?? liveRoom?.currentShow);
      activeProxyIdRef.current = res.proxyId;
      onProxyRouteActive?.(res.proxyId, res.proxyRouteLabel);
      if (res.ok && (res.proxyRelayUrl || res.hlsUrl)) {
        setHlsUrl(res.proxyRelayUrl || res.hlsUrl || null);
        setProxyRouteLabel(res.proxyRouteLabel ?? null);
        setFallbackToWebview(false);
      } else {
        setHlsUrl(null);
        setProxyRouteLabel(null);
        const isExplicitNonPublic =
          res.roomStatus &&
          ['private', 'away', 'hidden', 'offline'].includes(res.roomStatus);
        // Never spawn heavy interactive Chromium webviews on compact Wall tiles
        setFallbackToWebview(!compact && !isExplicitNonPublic);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    compact,
    effectiveReloadToken,
    liveRoom?.currentShow,
    onProxyRouteActive,
    preferredProxyId,
    proxySwitchNonce,
    username,
    videoOnly,
  ]);

  // Mount hls.js onto <video> once hlsUrl resolves
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl || !videoOnly || fallbackToWebview) {
      hasActiveHlsRef.current = false;
      return;
    }

    video.muted = mutedRef.current;
    video.volume = getPersistentPlayerVolume();

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let recoveredOnce = false;
    activePlayingUserRef.current = username.trim().toLowerCase();
    hasActiveHlsRef.current = true;

    if (Hls.isSupported()) {
      const hls = new Hls(
        compact
          ? {
              enableWorker: false,
              lowLatencyMode: false,
              maxBufferLength: 6,
              maxMaxBufferLength: 10,
              backBufferLength: 6,
              capLevelToPlayerSize: true,
              startLevel: 0,
            }
          : {
              enableWorker: true,
              lowLatencyMode: true,
              backBufferLength: 15,
              maxBufferLength: 12,
            }
      );
      hlsRef.current = hls;
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        video.muted = mutedRef.current;
        const levels: LiveQualityOption[] = [{ index: -1, label: 'Auto' }];
        if (Array.isArray(data?.levels)) {
          data.levels.forEach((lv, idx) => {
            const h = lv.height || 0;
            levels.push({
              index: idx,
              label: h > 0 ? `${h}p` : `L${idx + 1}`,
            });
          });
          // Cap compact Wall HLS bitrate automatically (<= 480p / 360p) while keeping Stage uncapped
          if (compact && data.levels.length > 1) {
            let bestCapIdx = 0;
            let bestCapHeight = 0;
            data.levels.forEach((lv, idx) => {
              const h = lv.height || 0;
              if (h > 0 && h <= 480 && h >= bestCapHeight) {
                bestCapHeight = h;
                bestCapIdx = idx;
              }
            });
            hls.autoLevelCapping = bestCapIdx;
            hls.loadLevel = bestCapIdx;
          }
        }
        setQualityOptions(levels.length > 1 ? levels : []);
        setActiveQualityIndex(-1);
        void video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, errData) => {
        if (!errData.fatal) return;
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredOnce) {
          recoveredOnce = true;
          hls.recoverMediaError();
          return;
        }
        hasActiveHlsRef.current = false;
        hls.destroy();
        hlsRef.current = null;
        // If playing over a proxy and it dropped/failed, automatically cascade to next verified proxy
        const curProxyId = activeProxyIdRef.current;
        if (
          curProxyId &&
          !excludedProxyIdsRef.current.includes(curProxyId) &&
          excludedProxyIdsRef.current.length < 3
        ) {
          handleSwitchToNextProxy();
          return;
        }
        if (!compact) {
          setFallbackToWebview(true);
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.muted = mutedRef.current;
      video.src = hlsUrl;
      void video.play().catch(() => {});
    } else {
      hasActiveHlsRef.current = false;
      if (!compact) {
        setFallbackToWebview(true);
      }
    }

    return () => {
      hasActiveHlsRef.current = false;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [compact, fallbackToWebview, hlsUrl, username, videoOnly]);

  // 5-second Zero-Disturbance Stream Takeover Watchdog:
  // If native WatchPulse player hasn't taken over cleanly (or stalled with 0 decoded frames)
  // within 5s, quietly probe/nudge once without disturbing healthy playback.
  useEffect(() => {
    if (!videoOnly) return;
    const cleanKey = username.trim().toLowerCase();
    const sessionKey = `${cleanKey}:${reloadToken}`;
    if (takeoverRetryRef.current.sessionKey !== sessionKey) {
      takeoverRetryRef.current = { sessionKey, attempts: 0 };
    }
    if (takeoverRetryRef.current.attempts >= 1) return;

    const timer = window.setTimeout(() => {
      if (takeoverRetryRef.current.sessionKey !== sessionKey) return;
      if (takeoverRetryRef.current.attempts >= 1) return;

      const normalized = String(roomStatus || '').trim().toLowerCase();
      if (['private', 'away', 'hidden', 'offline'].includes(normalized)) {
        return;
      }

      const vid = videoRef.current;
      // Never touch a stream that is already decoding live frames smoothly
      if (
        !fallbackToWebview &&
        hlsUrl &&
        vid &&
        vid.videoWidth > 0 &&
        vid.readyState >= 2
      ) {
        return;
      }

      takeoverRetryRef.current.attempts = 1;
      if (fallbackToWebview) {
        // Quietly attempt native HLS takeover in background without flashing WebView
        void desktopBridge.resolveLiveStream(cleanKey).then((res) => {
          if (takeoverRetryRef.current.sessionKey !== sessionKey) return;
          if (res.ok && (res.proxyRelayUrl || res.hlsUrl)) {
            setCachedStreamResolve(cleanKey, res);
            setRoomStatus(res.roomStatus ?? roomStatus);
            setHlsUrl(res.proxyRelayUrl || res.hlsUrl || null);
            setProxyRouteLabel(res.proxyRouteLabel ?? null);
            setFallbackToWebview(false);
          }
        });
      } else {
        // Native HLS claimed takeover (or resolver still hung) with 0 decoded frames after 5s
        setInternalReloadNonce((n) => n + 1);
      }
    }, 5000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [fallbackToWebview, hlsUrl, reloadToken, roomStatus, username, videoOnly]);

  // Lightweight live stats & live-edge lag monitor for Stage HUD
  useEffect(() => {
    if (compact || !showUnifiedHud || fallbackToWebview) return;
    const interval = window.setInterval(() => {
      const vid = videoRef.current;
      const hls = hlsRef.current;
      if (!vid) return;
      if (vid.seekable && vid.seekable.length > 0) {
        const edge = vid.seekable.end(vid.seekable.length - 1);
        const lag = Number.isFinite(edge) ? Math.max(0, edge - vid.currentTime) : 0;
        setLatencySec(lag);
      }
      const resW = vid.videoWidth;
      const resH = vid.videoHeight;
      const levelIdx =
        hls && hls.currentLevel >= 0 ? hls.currentLevel : hls?.loadLevel ?? -1;
      const level = hls && levelIdx >= 0 ? hls.levels?.[levelIdx] : undefined;
      if (resW > 0 && resH > 0) {
        setStreamStats({
          resolution: `${resW}×${resH}`,
          bitrateKbps: level?.bitrate ? Math.round(level.bitrate / 1000) : undefined,
          fps: (level?.attrs as Record<string, string> | undefined)?.['FRAME-RATE']
            ? Math.round(
                Number((level?.attrs as Record<string, string>)['FRAME-RATE'])
              )
            : undefined,
        });
      }
    }, 1500);
    return () => window.clearInterval(interval);
  }, [compact, fallbackToWebview, showUnifiedHud]);

  if (!videoOnly || fallbackToWebview) {
    return (
      <div
        ref={containerRef}
        onMouseMove={bumpHud}
        onMouseLeave={hideHud}
        className={`relative w-full h-full bg-black ${className}`}
      >
        <StreamWebviewSurface
          src={embedSrc}
          muted={effectiveMuted}
          videoOnly={videoOnly}
          title={username}
          reloadToken={effectiveReloadToken}
        />

        {snapFlashNonce > 0 && (
          <div
            key={`live-wv-shutter-${snapFlashNonce}`}
            aria-hidden="true"
            className="animate-shutter-flash absolute inset-0 pointer-events-none z-20"
          />
        )}

        {proxyRouteLabel && !fallbackToWebview && (
        <div
          title={`Proxy Route Active: ${proxyRouteLabel}`}
          className="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 p-1 rounded-full bg-amber-950/75 text-amber-300 border border-amber-400/50 backdrop-blur-sm shadow-md"
        >
          <Globe className="w-3 h-3 text-amber-300 shrink-0" />
          {!compact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleSwitchToNextProxy();
              }}
              title={`Route: ${proxyRouteLabel} — click to switch to next CB-Verified proxy`}
              className="hidden group-hover:inline-flex items-center p-0.5 text-amber-200 hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      )}

      {showUnifiedHud && !compact ? (
          <WatchPulsePlayerHud
            mode="webview"
            visible={hudVisible}
            isPlaying={true}
            muted={effectiveMuted}
            volume={volume}
            fitMode={fitMode}
            isFullscreen={isFullscreen}
            title={username}
            onToggleMute={handleToggleMute}
            onReload={handleReload}
            onSnap={desktopBridge.isElectron() ? () => void handleCaptureSnapshot() : undefined}
            snapBusy={snapping}
            snapDone={snapping}
            onTogglePip={pipSupported ? () => void handleTogglePip() : undefined}
            isPipActive={isPipActive}
            onToggleFullscreen={toggleFullscreen}
            onUserInteraction={bumpHud}
          />
        ) : (
          showPipOverlay &&
          !compact &&
          pipSupported && (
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
          )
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
    <div
      ref={containerRef}
      onMouseMove={bumpHud}
      onMouseLeave={hideHud}
      className={`relative w-full h-full bg-black overflow-hidden group ${className}`}
    >
      <StreamVideoSurface
        videoRef={videoRef}
        poster={thumbSrc}
        muted={effectiveMuted}
        fitMode={fitMode}
        nativeControls={!compact && !showUnifiedHud}
        onClick={!compact && showUnifiedHud ? handleTogglePlay : undefined}
        onDoubleClick={!compact && showUnifiedHud ? toggleFullscreen : undefined}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
      />

      {snapFlashNonce > 0 && (
        <div
          key={`live-hls-shutter-${snapFlashNonce}`}
          aria-hidden="true"
          className="animate-shutter-flash absolute inset-0 pointer-events-none z-20"
        />
      )}

      {proxyRouteLabel && !fallbackToWebview && (
        <div
          title={`Proxy Route Active: ${proxyRouteLabel}`}
          className="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 p-1 rounded-full bg-amber-950/75 text-amber-300 border border-amber-400/50 backdrop-blur-sm shadow-md"
        >
          <Globe className="w-3 h-3 text-amber-300 shrink-0" />
          {!compact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleSwitchToNextProxy();
              }}
              title={`Route: ${proxyRouteLabel} — click to switch to next CB-Verified proxy`}
              className="hidden group-hover:inline-flex items-center p-0.5 text-amber-200 hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-2.5 h-2.5" />
            </button>
          )}
        </div>
      )}

      {showUnifiedHud && !compact ? (
        <WatchPulsePlayerHud
          mode="live"
          visible={hudVisible}
          isPlaying={isPlaying}
          muted={effectiveMuted}
          volume={volume}
          fitMode={fitMode}
          isFullscreen={isFullscreen}
          title={username}
          onTogglePlay={handleTogglePlay}
          onToggleMute={handleToggleMute}
          onChangeVolume={handleChangeVolume}
          onToggleFit={() => {
            setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'));
            bumpHud();
          }}
          onToggleFullscreen={toggleFullscreen}
          onSnap={desktopBridge.isElectron() ? () => void handleCaptureSnapshot() : undefined}
          snapBusy={snapping}
          snapDone={snapping}
          onTogglePip={pipSupported ? () => void handleTogglePip() : undefined}
          isPipActive={isPipActive}
          onReload={handleReload}
          onJumpToLive={handleJumpToLive}
          latencySec={latencySec}
          qualityOptions={qualityOptions}
          activeQualityIndex={activeQualityIndex}
          onSelectQuality={handleSelectQuality}
          streamStats={streamStats}
          onUserInteraction={bumpHud}
        />
      ) : (
        /* Fallback compact/Wall overlay when unified HUD is disabled */
        showPipOverlay &&
        !compact &&
        desktopBridge.isElectron() && (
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
        )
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
