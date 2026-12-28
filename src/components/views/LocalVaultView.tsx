import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Camera,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Lock,
  Minus,
  Pause,
  Pencil,
  PictureInPicture2,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Scissors,
  Search,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Star,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { DEFAULT_DVR_SETTINGS, desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import {
  CustomLink,
  DvrQualityCap,
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
  VaultSnapshotItem,
  ViewerTimelinePoint,
} from '../../types/models';
import { getAvatarGradient, getInitials, resolveMediaSrc } from '../../utils/media';
import { formatRelativeAge } from '../../utils/review';
import {
  cleanExternalVodInput,
  isLocalVodPath,
  isMegaVodUrl,
  normalizeExternalUrl,
} from '../../utils/sanitizer';
import {
  CHAPTER_COLOR_PRESETS,
  DEFAULT_USER_CHAPTER_COLOR,
  SPIKE_CATEGORY_META,
  buildChapterDatafilePayload,
  getChapterDisplayColor,
  hexToRgba,
  isSpikeMarkerKind,
  parseChapterDatafileJson,
  sanitizeVodChaptersList,
} from '../../utils/vodChapters';
import { buildTimelineFromHourlyViewers } from '../../utils/viewerTelemetry';
import { evaluateVaultStorageHealth } from '../../utils/vaultStorageHealth';
import { runViewTransition } from '../../utils/viewTransition';
import { useChunkedRenderLimit, usePersistedState } from '../../utils/viewState';
import {
  StoryboardHoverOverlay,
  buildVaultScrubByUserMap,
  useStoryboardStripProbe,
} from '../common/StoryboardHoverPreview';
import { ModelAvatar } from '../common/ModelAvatar';
import { SlidingPillTrack } from '../common/SlidingPillTrack';
import {
  ViewerTrendWaveOverlay,
  WatchPulsePlayerHud,
  getPersistentPlayerVolume,
  setPersistentPlayerVolume,
  useContainerFullscreen,
} from '../common/WatchPulsePlayerHud';
import { useFlipGrid } from '../../hooks/useFlipGrid';
import { computeModalOriginDelta, OriginRect } from '../../utils/viewTransition';

interface LocalVaultViewProps {
  initialModelUsername?: string | null;
  onClearInitialModel?: () => void;
  onOpenDvrSettings: () => void;
  onOpenModelCaseFile?: (username: string) => void;
}

type DirectorySortBy = 'latest' | 'dvr' | 'size' | 'recordings' | 'name';
type ModelInternalTab = 'recordings' | 'clips' | 'snapshots' | 'external';
type RecordingSubFilter = 'all' | 'starred' | 'recovered';
type RecListSortBy =
  | 'newest'
  | 'oldest'
  | 'longest'
  | 'shortest'
  | 'largest'
  | 'smallest'
  | 'chapters'
  | 'unbacked';
type SnapListSortBy = 'pinned_first' | 'newest' | 'oldest';
type VodListSortBy = 'recent_added' | 'source_type' | 'chapters' | 'alpha';
type VodSourceFilter = 'all' | 'mega' | 'local' | 'web';

function toEpochMs(iso?: string): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toSafeVaultKey(username: string): string {
  return (
    String(username || '')
      .trim()
      .toLowerCase()
      .replace(/^@+/, '')
      .replace(/[^a-z0-9._-]/g, '_') || 'unknown_model'
  );
}

function sortRecordingList(items: VaultRecordingItem[], sortMode: RecListSortBy): VaultRecordingItem[] {
  const list = [...items];
  list.sort((a, b) => {
    const aMs = toEpochMs(a.createdAt);
    const bMs = toEpochMs(b.createdAt);
    switch (sortMode) {
      case 'oldest':
        return aMs - bMs || a.fileName.localeCompare(b.fileName);
      case 'longest':
        return (b.durationSec || 0) - (a.durationSec || 0) || bMs - aMs;
      case 'shortest': {
        const ad = a.durationSec > 0 ? a.durationSec : Number.POSITIVE_INFINITY;
        const bd = b.durationSec > 0 ? b.durationSec : Number.POSITIVE_INFINITY;
        return ad - bd || bMs - aMs;
      }
      case 'largest':
        return b.sizeBytes - a.sizeBytes || bMs - aMs;
      case 'smallest':
        return a.sizeBytes - b.sizeBytes || bMs - aMs;
      case 'chapters':
        return (
          (b.markers?.length || 0) - (a.markers?.length || 0) ||
          bMs - aMs
        );
      case 'unbacked': {
        const aUnbacked = a.backedUpToCloud ? 1 : 0;
        const bUnbacked = b.backedUpToCloud ? 1 : 0;
        if (aUnbacked !== bUnbacked) return aUnbacked - bUnbacked;
        return aMs - bMs;
      }
      case 'newest':
      default:
        return bMs - aMs || a.fileName.localeCompare(b.fileName);
    }
  });
  return list;
}

interface ActiveExternalVodSession {
  username: string;
  entry: CustomLink;
  sourceType: 'online' | 'local';
  resolving: boolean;
  streamUrl: string;
  rawStreamUrl?: string;
  streamType: 'hls' | 'mp4' | 'local' | 'webview';
  headers?: Record<string, string>;
  error?: string;
}

function parseTimeInput(raw: string, maxDur: number): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  const rawParts = clean.split(':');
  if (rawParts.length === 1) {
    if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
    const num = Number.parseFloat(clean);
    return Number.isFinite(num) ? Math.max(0, Math.min(maxDur, num)) : null;
  }
  if (rawParts.length !== 2 && rawParts.length !== 3) return null;
  if (rawParts.some((seg) => !/^\d+(?:\.\d+)?$/.test(seg.trim()))) return null;
  const parts = rawParts.map((p) => Number.parseFloat(p.trim()));
  if (parts.some((p) => !Number.isFinite(p) || p < 0)) return null;
  const total =
    parts.length === 2
      ? parts[0] * 60 + parts[1]
      : parts[0] * 3600 + parts[1] * 60 + parts[2];
  return Number.isFinite(total) ? Math.max(0, Math.min(maxDur, total)) : null;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface ModelVaultBucket {
  username: string;
  displayName: string;
  tierId: string;
  tierName: string;
  tierColor: string;
  heroThumbnail: string;
  thumbnailPinned: boolean;
  isRecycled: boolean;
  recordingsCount: number;
  clipsCount: number;
  snapshotsCount: number;
  externalCount: number;
  totalBytes: number;
  latestCaptureMs: number;
  latestCaptureIso: string | null;
  recordings: VaultRecordingItem[];
  snapshots: VaultSnapshotItem[];
}

/** Compact swatch + custom color input for timeline chapters */
const ChapterColorPicker: React.FC<{
  value: string;
  onChange: (hex: string) => void;
}> = ({ value, onChange }) => {
  const activeHex = value.toUpperCase();
  return (
    <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-black/30 border border-white/10">
      {CHAPTER_COLOR_PRESETS.map((preset) => {
        const selected = activeHex === preset.hex;
        return (
          <button
            key={preset.hex}
            type="button"
            onClick={() => onChange(preset.hex)}
            title={`Chapter color: ${preset.label}`}
            style={{ backgroundColor: preset.hex }}
            className={`w-3.5 h-3.5 rounded-full transition-transform ${
              selected
                ? 'scale-110 ring-2 ring-white ring-offset-1 ring-offset-slate-950'
                : 'opacity-75 hover:opacity-100 hover:scale-110'
            }`}
          />
        );
      })}
      <label
        title="Custom chapter color"
        className="relative w-4 h-4 rounded-full overflow-hidden border border-white/25 cursor-pointer flex items-center justify-center shrink-0"
        style={{ backgroundColor: activeHex }}
      >
        <input
          type="color"
          value={activeHex}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          aria-label="Custom chapter color"
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
        />
      </label>
    </div>
  );
};

// Preserves the last fetched Vault index across view switches so returning to Vault
// renders immediately in true sorted order without a post-fetch reshuffle glitch.
let cachedVaultOverview: VaultOverviewData | null = null;

/**
 * Smooth dual-handle trim bar with 60fps pointer capture, draggable middle window,
 * and throttled live frame scrubbing preview.
 */
const UnifiedTrimTimeline: React.FC<{
  duration: number;
  startSec: number;
  endSec: number;
  currentSec: number;
  markers: Array<{
    id: string;
    offsetSec: number;
    endSec?: number;
    label: string;
    description?: string;
    kind: VaultMarker['kind'];
    color?: string;
  }>;
  onChangeRange: (nextStart: number, nextEnd: number, scrubToSec?: number) => void;
  onSeekPlayhead: (sec: number) => void;
  onScrubbingChange?: (scrubbing: boolean) => void;
  viewerTimeline?: ViewerTimelinePoint[];
}> = ({
  duration,
  startSec,
  endSec,
  currentSec,
  markers,
  viewerTimeline = [],
  onChangeRange,
  onSeekPlayhead,
  onScrubbingChange,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    mode: 'start' | 'end' | 'window';
    originRatio: number;
    originStart: number;
    originEnd: number;
  } | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      onScrubbingChange?.(false);
    };
  }, [onScrubbingChange]);

  const safeDur = Math.max(1, duration);
  const startPct = Math.min(100, Math.max(0, (startSec / safeDur) * 100));
  const endPct = Math.min(100, Math.max(startPct, (endSec / safeDur) * 100));
  const playPct = Math.min(100, Math.max(0, (currentSec / safeDur) * 100));

  const getRatioFromEvent = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const emitRange = (nextStart: number, nextEnd: number, scrubSec?: number) => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      onChangeRange(nextStart, nextEnd, scrubSec);
    });
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLElement>,
    mode: 'start' | 'end' | 'window' | 'track'
  ) => {
    e.stopPropagation();
    const ratio = getRatioFromEvent(e.clientX);
    if (mode === 'track') {
      const targetSec = Math.round(ratio * safeDur * 10) / 10;
      onSeekPlayhead(targetSec);
      return;
    }
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    onScrubbingChange?.(true);
    dragRef.current = {
      mode,
      originRatio: ratio,
      originStart: startSec,
      originEnd: endSec,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    if (e.buttons === 0) {
      dragRef.current = null;
      onScrubbingChange?.(false);
      return;
    }
    const ratio = getRatioFromEvent(e.clientX);
    const secAtPointer = Math.round(ratio * safeDur * 10) / 10;
    if (d.mode === 'start') {
      const nextStart = Math.max(0, Math.min(d.originEnd - 0.5, secAtPointer));
      emitRange(nextStart, d.originEnd, nextStart);
    } else if (d.mode === 'end') {
      const nextEnd = Math.min(safeDur, Math.max(d.originStart + 0.5, secAtPointer));
      emitRange(d.originStart, nextEnd, nextEnd);
    } else {
      const span = d.originEnd - d.originStart;
      const deltaSec = (ratio - d.originRatio) * safeDur;
      let nextStart = d.originStart + deltaSec;
      nextStart = Math.max(0, Math.min(safeDur - span, nextStart));
      nextStart = Math.round(nextStart * 10) / 10;
      const nextEnd = Math.min(safeDur, Math.round((nextStart + span) * 10) / 10);
      emitRange(nextStart, nextEnd, nextStart);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLElement>) => {
    if (dragRef.current) {
      dragRef.current = null;
      onScrubbingChange?.(false);
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={(e) => handlePointerDown(e, 'track')}
      className="relative h-9 rounded-xl bg-black/55 border border-white/15 select-none cursor-pointer touch-none overflow-visible"
    >
      {viewerTimeline.length >= 2 && (
        <ViewerTrendWaveOverlay
          duration={safeDur}
          viewerTimeline={viewerTimeline}
          heightClassName="h-6"
        />
      )}
      {/* Subtle 25/50/75 tick guides */}
      {[25, 50, 75].map((pct) => (
        <div
          key={pct}
          className="absolute top-1.5 bottom-1.5 w-px bg-white/10 pointer-events-none"
          style={{ left: `${pct}%` }}
        />
      ))}

      {/* Chapter Segments / Ticks (Viewer spikes Yellow; User chapters Pink/custom hex) */}
      {markers.map((mk) => {
        const color = getChapterDisplayColor(mk);
        const startRatio = Math.min(99.5, Math.max(0.5, (mk.offsetSec / safeDur) * 100));
        const hasRange = typeof mk.endSec === 'number' && mk.endSec > mk.offsetSec;
        const endRatio = hasRange
          ? Math.min(100, Math.max(startRatio + 0.6, (mk.endSec! / safeDur) * 100))
          : startRatio;
        const rangeLabel = hasRange
          ? `${formatDuration(mk.offsetSec)} → ${formatDuration(mk.endSec!)}`
          : formatDuration(mk.offsetSec);
        const tip = mk.description
          ? `${mk.label} (${rangeLabel}) — ${mk.description}`
          : `${mk.label} (${rangeLabel})`;
        return hasRange ? (
          <div
            key={mk.id}
            title={tip}
            className="absolute top-0.5 h-2 rounded-sm pointer-events-none"
            style={{
              left: `${startRatio}%`,
              width: `${Math.max(0.8, endRatio - startRatio)}%`,
              backgroundColor: hexToRgba(color, 0.42),
              borderTop: `2px solid ${color}`,
            }}
          />
        ) : (
          <div
            key={mk.id}
            title={tip}
            className="absolute top-1 w-1 h-2 -ml-0.5 rounded-full pointer-events-none"
            style={{ left: `${startRatio}%`, backgroundColor: color }}
          />
        );
      })}

      {/* Highlighted Active Trim Window (draggable to slide whole clip!) */}
      <div
        onPointerDown={(e) => handlePointerDown(e, 'window')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="Drag to shift clip window"
        className="absolute top-0.5 bottom-0.5 bg-amber-500/25 border-y-2 border-amber-400/80 cursor-grab active:cursor-grabbing"
        style={{
          left: `${startPct}%`,
          width: `${Math.max(0.5, endPct - startPct)}%`,
        }}
      />

      {/* Playhead Line */}
      <div
        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] pointer-events-none z-10"
        style={{ left: `${playPct}%` }}
      />

      {/* Start Handle ([) */}
      <button
        type="button"
        onPointerDown={(e) => handlePointerDown(e, 'start')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        aria-label="Clip start handle"
        title={`Start: ${formatDuration(startSec)}`}
        className="absolute -top-0.5 -bottom-0.5 w-3.5 -ml-1.5 rounded-md bg-amber-400 hover:bg-amber-300 border border-amber-950 shadow-md flex items-center justify-center cursor-ew-resize z-20"
        style={{ left: `${startPct}%` }}
      >
        <span className="w-0.5 h-3.5 bg-amber-950/80 rounded-full" />
      </button>

      {/* End Handle (]) */}
      <button
        type="button"
        onPointerDown={(e) => handlePointerDown(e, 'end')}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        aria-label="Clip end handle"
        title={`End: ${formatDuration(endSec)}`}
        className="absolute -top-0.5 -bottom-0.5 w-3.5 -ml-2 rounded-md bg-amber-400 hover:bg-amber-300 border border-amber-950 shadow-md flex items-center justify-center cursor-ew-resize z-20"
        style={{ left: `${endPct}%` }}
      >
        <span className="w-0.5 h-3.5 bg-amber-950/80 rounded-full" />
      </button>
    </div>
  );
};

const QuotaStepperPill: React.FC<{
  value: number | undefined;
  globalValue: number;
  allowGlobalReset?: boolean;
  label: string;
  title?: string;
  onCommit: (next: number | undefined) => void;
}> = ({ value, globalValue, allowGlobalReset = false, label, title, onCommit }) => {
  const effective = value ?? globalValue;
  const [draft, setDraft] = useState(value === undefined ? '' : String(value));

  useEffect(() => {
    setDraft(value === undefined ? '' : String(value));
  }, [value]);

  const commitText = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (allowGlobalReset) {
        onCommit(undefined);
        setDraft('');
      } else {
        onCommit(0);
        setDraft('0');
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(value === undefined ? '' : String(value));
      return;
    }
    const clamped = Math.max(0, Math.min(500, Math.round(parsed)));
    onCommit(clamped);
    setDraft(String(clamped));
  };

  return (
    <div
      title={title}
      className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-200 shrink-0"
    >
      <ShieldCheck
        className={`w-3.5 h-3.5 shrink-0 ${
          effective > 0 ? 'text-emerald-300' : 'text-slate-400'
        }`}
      />
      <span className="text-slate-300 whitespace-nowrap">{label}:</span>
      <button
        type="button"
        onClick={() => onCommit(Math.max(0, effective - 1))}
        className="w-5 h-5 rounded-md bg-white/5 hover:bg-white/15 flex items-center justify-center text-slate-300"
        title="Decrease protected recording quota"
      >
        <Minus className="w-2.5 h-2.5" />
      </button>
      <input
        type="text"
        inputMode="numeric"
        value={draft}
        placeholder={allowGlobalReset ? `${globalValue} (Global)` : '0'}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
        onBlur={() => commitText(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitText(draft);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(value === undefined ? '' : String(value));
            e.currentTarget.blur();
          }
        }}
        className="w-16 px-1.5 py-0.5 rounded-md bg-black/45 border border-white/15 text-[11px] font-mono text-white text-center placeholder:text-slate-400 focus:outline-none focus:border-emerald-400/60"
      />
      <button
        type="button"
        onClick={() => onCommit(Math.min(500, effective + 1))}
        className="w-5 h-5 rounded-md bg-white/5 hover:bg-white/15 flex items-center justify-center text-slate-300"
        title="Increase protected recording quota"
      >
        <Plus className="w-2.5 h-2.5" />
      </button>
      {allowGlobalReset && value !== undefined && (
        <button
          type="button"
          onClick={() => onCommit(undefined)}
          title={`Reset to Global quota (${globalValue})`}
          className="ml-0.5 p-0.5 rounded-md text-slate-400 hover:text-white hover:bg-white/10"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

const VideoRecordingCard: React.FC<{
  item: VaultRecordingItem;
  tierColor?: string;
  isQuotaProtected?: boolean;
  batchMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (item: VaultRecordingItem) => void;
  onOpenPlayer: (item: VaultRecordingItem) => void;
  onToggleStar: (item: VaultRecordingItem) => void;
  onRename?: (item: VaultRecordingItem) => void;
  onDelete: (item: VaultRecordingItem) => void;
}> = ({
  item,
  tierColor,
  isQuotaProtected = false,
  batchMode = false,
  selected = false,
  onToggleSelect,
  onOpenPlayer,
  onToggleStar,
  onRename,
  onDelete,
}) => {
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const stripTileCount = useStoryboardStripProbe(item.storyboardUrl);
  const effectiveCols = stripTileCount > 0 ? stripTileCount : 6;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(0.99, Math.max(0, (e.clientX - rect.left) / rect.width));
    setHoverRatio(ratio);
  };

  const frameIdx =
    hoverRatio !== null
      ? Math.min(effectiveCols - 1, Math.floor(hoverRatio * effectiveCols))
      : 0;
  const bgPosX = `${effectiveCols > 1 ? (frameIdx / (effectiveCols - 1)) * 100 : 0}%`;
  const hoverSeconds =
    hoverRatio !== null && item.durationSec > 0
      ? Math.round(hoverRatio * item.durationSec)
      : null;

  return (
    <div
      className={`liquid-card rounded-2xl overflow-hidden border transition-all group flex flex-col ${
        selected
          ? 'border-indigo-400 ring-2 ring-indigo-400/50 bg-indigo-950/25'
          : 'border-white/10 hover:border-indigo-400/40'
      }`}
    >
      {/* Hover-to-Scrub Preview Area */}
      <div
        onClick={() => (batchMode && onToggleSelect ? onToggleSelect(item) : onOpenPlayer(item))}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverRatio(null)}
        className="relative aspect-video bg-black/70 cursor-pointer overflow-hidden"
      >
        {item.storyboardUrl ? (
          stripTileCount > 0 ? (
            <div
              className="w-full h-full bg-no-repeat transition-[background-position] duration-75"
              style={{
                backgroundImage: `url("${item.storyboardUrl}")`,
                backgroundSize: `${effectiveCols * 100}% 100%`,
                backgroundPosition: `${bgPosX} center`,
              }}
            />
          ) : (
            <img
              src={item.storyboardUrl}
              alt={item.fileName}
              className="w-full h-full object-contain bg-black"
            />
          )
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 gap-1.5 bg-gradient-to-br from-slate-900 to-black">
            <Film className="w-7 h-7 text-indigo-400/60" />
            <span className="text-[10px] font-mono uppercase tracking-wider">MP4 Video</span>
          </div>
        )}

        {hoverRatio !== null && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <div
              className="h-full bg-indigo-400"
              style={{ width: `${Math.round(hoverRatio * 100)}%` }}
            />
          </div>
        )}

        <div className="absolute top-2 left-2 flex flex-wrap gap-1">
          {item.isClip && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/25 text-amber-200 border border-amber-400/40 backdrop-blur-md flex items-center gap-1">
              <Scissors className="w-2.5 h-2.5" /> Clip
            </span>
          )}
          {item.isRecovered && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-cyan-500/25 text-cyan-200 border border-cyan-400/40 backdrop-blur-md flex items-center gap-1">
              <Zap className="w-2.5 h-2.5" /> Recovered
            </span>
          )}
          {item.hasAudio && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 backdrop-blur-md flex items-center gap-1">
              <Volume2 className="w-2.5 h-2.5" /> Audio
            </span>
          )}
        </div>

        <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-black/75 text-white border border-white/15">
          {hoverSeconds !== null
            ? `${formatDuration(hoverSeconds)} / ${formatDuration(item.durationSec)}`
            : formatDuration(item.durationSec)}
        </div>

        {item.height && (
          <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-black/70 text-slate-200 border border-white/10">
            {item.height}p
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          {!batchMode && (
            <div className="w-10 h-10 rounded-full bg-indigo-600/90 text-white flex items-center justify-center shadow-lg border border-white/25">
              <Play className="w-4 h-4 ml-0.5" />
            </div>
          )}
        </div>

        {batchMode && (
          <div className="absolute top-2 right-2 z-10 pointer-events-none">
            <span
              className={`w-5 h-5 rounded-md border flex items-center justify-center shadow ${
                selected
                  ? 'bg-indigo-600 border-indigo-300 text-white'
                  : 'bg-black/75 border-white/35 text-slate-300'
              }`}
            >
              {selected ? <Check className="w-3.5 h-3.5" /> : null}
            </span>
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div className="p-3 gap-2 flex flex-col">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <button
              type="button"
              onClick={() => onOpenPlayer(item)}
              className="text-xs font-semibold text-white hover:text-indigo-300 truncate block text-left"
            >
              {item.fileName}
            </button>
            <div className="text-[10px] text-slate-400 flex items-center gap-1.5 mt-0.5">
              {tierColor && (
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: tierColor }}
                />
              )}
              <span>{new Date(item.createdAt).toLocaleString()}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggleStar(item)}
            title={item.isStarred ? 'Unstar (allow auto-prune)' : 'Star (protect from auto-prune)'}
            className={`p-1.5 rounded-lg border transition-colors ${
              item.isStarred
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                : 'bg-white/5 border-white/10 text-slate-400 hover:text-amber-300'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${item.isStarred ? 'fill-amber-300' : ''}`} />
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-white/5">
          <div className="flex items-center gap-2 font-mono">
            <span>{formatBytes(item.sizeBytes)}</span>
            {item.markers.length > 0 && (
              <span
                title={`${item.markers.length} chapter${item.markers.length === 1 ? '' : 's'}`}
                className="text-indigo-300 flex items-center gap-0.5"
              >
                <Bookmark className="w-2.5 h-2.5" /> {item.markers.length}
              </span>
            )}
            {item.viewerPeak ? (
              <span className="text-emerald-300">Peak {item.viewerPeak.toLocaleString()}</span>
            ) : null}
            {isQuotaProtected && !item.isStarred && (
              <span
                title="Protected from auto-purge by newest-recordings quota"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-[9px] font-semibold text-emerald-300"
              >
                <ShieldCheck className="w-2.5 h-2.5" /> Shielded
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenPlayer(item)}
              className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 font-medium"
            >
              Play / Trim
            </button>
            {onRename && (
              <button
                type="button"
                onClick={() => onRename(item)}
                title={item.isClip ? 'Rename clip' : 'Rename recording'}
                className="p-1 rounded-md text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/15"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDelete(item)}
              title="Delete file"
              className="p-1 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const LocalVaultView: React.FC<LocalVaultViewProps> = ({
  initialModelUsername,
  onClearInitialModel,
  onOpenDvrSettings,
  onOpenModelCaseFile,
}) => {
  const {
    data,
    dvrStatus,
    liveRoomsByUsername,
    activeRecordingsByUsername,
    activeVodDownloads,
    updateModel,
    updateSettings,
    recordModelStrike,
    setModelPrimaryThumbnail,
    unpinModelPrimaryThumbnail,
    captureStreamSnapshot,
    startBackgroundVodDownload,
    cancelBackgroundVodDownload,
    backupSnoozedUntilMs,
    snoozeBackupReminder,
    runVaultHygieneSweep,
    notify,
  } = useAppStore();

  const [vaultData, setVaultData] = useState<VaultOverviewData | null>(() => cachedVaultOverview);
  const [loading, setLoading] = useState(() => cachedVaultOverview === null);
  const [hygieneBusy, setHygieneBusy] = useState(false);

  // Top-level directory vs dedicated per-model menu
  const [openedUsername, setOpenedUsername] = useState<string | null>(
    initialModelUsername ? initialModelUsername.toLowerCase() : null
  );
  const [internalTab, setInternalTab] = usePersistedState<ModelInternalTab>('vault.internalTab', 'recordings');
  const [recSubFilter, setRecSubFilter] = usePersistedState<RecordingSubFilter>('vault.recSubFilter', 'all');
  const [recSortBy, setRecSortBy] = usePersistedState<RecListSortBy>('vault.recSortBy', 'newest');
  const [snapSortBy, setSnapSortBy] = usePersistedState<SnapListSortBy>('vault.snapSortBy', 'pinned_first');
  const [vodSortBy, setVodSortBy] = usePersistedState<VodListSortBy>('vault.vodSortBy', 'recent_added');
  const [vodSourceFilter, setVodSourceFilter] = usePersistedState<VodSourceFilter>('vault.vodSourceFilter', 'all');

  // Directory filters & Purge Queue view
  const [directoryTab, setDirectoryTab] = usePersistedState<'models' | 'purge_queue'>('vault.directoryTab', 'models');
  const [purgeFilter, setPurgeFilter] = usePersistedState<'all' | 'unbacked' | 'backed_up'>('vault.purgeFilter', 'all');
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [linkingCloudItem, setLinkingCloudItem] = useState<VaultRecordingItem | null>(null);
  const [cloudUrlDraft, setCloudUrlDraft] = useState('');
  const [cloudLabelDraft, setCloudLabelDraft] = useState('');
  const [savingCloudLink, setSavingCloudLink] = useState(false);
  const [selectedTierId, setSelectedTierId] = usePersistedState<string>('vault.selectedTierId', 'all');
  const [searchQuery, setSearchQuery] = usePersistedState('vault.searchQuery', '');
  const [sortBy, setSortBy] = usePersistedState<DirectorySortBy>('vault.sortBy', 'latest');
  const [onlyWithMedia, setOnlyWithMedia] = usePersistedState('vault.onlyWithMedia', false);
  const [onlyInRecyclingBin, setOnlyInRecyclingBin] = usePersistedState('vault.onlyInRecyclingBin', false);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [dirScrubHover, setDirScrubHover] = useState<{
    username: string;
    ratio: number;
  } | null>(null);

  // Player & Clip Trimmer Overlay
  const [activeVideo, setActiveVideo] = useState<VaultRecordingItem | null>(null);
  const [activeExternalVod, setActiveExternalVod] =
    useState<ActiveExternalVodSession | null>(null);
  const [lightboxSnap, setLightboxSnap] = useState<VaultSnapshotItem | null>(null);
  const [lightboxOrigin, setLightboxOrigin] = useState<OriginRect | null>(null);
  const [lightboxClosing, setLightboxClosing] = useState(false);
  const lightboxCloseTimerRef = useRef<number | null>(null);
  const [vaultShutterNonce, setVaultShutterNonce] = useState(0);
  const [flashedChapterId, setFlashedChapterId] = useState<string | null>(null);
  const [recentClipPulse, setRecentClipPulse] = useState(false);
  const vaultPlayerContainerRef = useRef<HTMLDivElement | null>(null);
  const vodWebviewContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const vodWebviewRef = useRef<
    | (HTMLElement & {
        setAudioMuted?: (muted: boolean) => void;
        capturePage?: () => Promise<{ toDataURL: () => string }>;
        reload?: () => void;
      })
    | null
  >(null);
  const hlsRef = useRef<Hls | null>(null);
  const [vodWebviewMuted, setVodWebviewMuted] = useState(false);
  const [vaultVolume, setVaultVolume] = useState<number>(() => getPersistentPlayerVolume());
  const [vaultMuted, setVaultMuted] = useState(false);
  const [vaultFitMode, setVaultFitMode] = useState<'contain' | 'cover'>('contain');
  const [vaultHudVisible, setVaultHudVisible] = useState(false);
  const vaultHudTimerRef = useRef<number | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isVideoPipActive, setIsVideoPipActive] = useState(false);

  const { isFullscreen: isVaultPlayerFs, toggleFullscreen: toggleVaultPlayerFs } =
    useContainerFullscreen(vaultPlayerContainerRef);
  const { isFullscreen: isVodWebviewFs, toggleFullscreen: toggleVodWebviewFs } =
    useContainerFullscreen(vodWebviewContainerRef);

  const bumpVaultHud = useCallback(() => {
    setVaultHudVisible(true);
    if (vaultHudTimerRef.current !== null) {
      window.clearTimeout(vaultHudTimerRef.current);
    }
    vaultHudTimerRef.current = window.setTimeout(() => {
      vaultHudTimerRef.current = null;
      setVaultHudVisible(false);
    }, 2400);
  }, []);

  const hideVaultHud = useCallback(() => {
    if (vaultHudTimerRef.current !== null) {
      window.clearTimeout(vaultHudTimerRef.current);
      vaultHudTimerRef.current = null;
    }
    setVaultHudVisible(false);
  }, []);

  useEffect(() => {
    return () => {
      if (vaultHudTimerRef.current !== null) {
        window.clearTimeout(vaultHudTimerRef.current);
      }
      if (lightboxCloseTimerRef.current !== null) {
        window.clearTimeout(lightboxCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.volume = vaultVolume;
    vid.muted = vaultMuted;
    vid.playbackRate = playbackRate;
  }, [vaultVolume, vaultMuted, playbackRate, activeVideo?.filePath, activeExternalVod?.streamUrl]);

  const hasNativeVideoPlayer =
    Boolean(activeVideo) ||
    (activeExternalVod !== null && activeExternalVod.streamType !== 'webview');

  // Track native/Electron Picture-in-Picture state + register MediaSession scrub handlers
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !hasNativeVideoPlayer) {
      setIsVideoPipActive(false);
      return;
    }
    const activeSrc = activeVideo?.mediaUrl || activeExternalVod?.streamUrl || '';
    const onEnterPip = () => setIsVideoPipActive(true);
    const onLeavePip = () => setIsVideoPipActive(false);
    vid.addEventListener('enterpictureinpicture', onEnterPip);
    vid.addEventListener('leavepictureinpicture', onLeavePip);

    let unsubElectronPip: (() => void) | undefined;
    let wasElectronVideoPipOpen = false;
    if (desktopBridge.isElectron()) {
      void desktopBridge.getPipState().then((st) => {
        const openForThis = Boolean(st.isOpen && st.mode === 'video' && st.videoSrc === activeSrc);
        wasElectronVideoPipOpen = openForThis;
        setIsVideoPipActive(openForThis);
      });
      unsubElectronPip = desktopBridge.onPipStateChanged((st) => {
        const openForThis = Boolean(st.isOpen && st.mode === 'video' && st.videoSrc === activeSrc);
        setIsVideoPipActive(openForThis);
        if (
          wasElectronVideoPipOpen &&
          !st.isOpen &&
          st.mode === 'video' &&
          st.videoSrc === activeSrc &&
          typeof st.lastVideoTimeSec === 'number' &&
          Number.isFinite(st.lastVideoTimeSec) &&
          st.lastVideoTimeSec >= 0 &&
          videoRef.current
        ) {
          const maxDur = Number.isFinite(videoRef.current.duration)
            ? videoRef.current.duration
            : st.lastVideoTimeSec;
          videoRef.current.currentTime = Math.min(maxDur, st.lastVideoTimeSec);
        }
        wasElectronVideoPipOpen = openForThis;
      });
    } else {
      setIsVideoPipActive(document.pictureInPictureElement === vid);
    }

    // Register MediaSession seek/skip action handlers for native PiP scrub controls
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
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
            vid.currentTime = Math.max(0, Math.min(maxDur, details.seekTime));
          }
        });
        navigator.mediaSession.setActionHandler('seekbackward', (details) => {
          const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
          vid.currentTime = Math.max(0, vid.currentTime - offset);
        });
        navigator.mediaSession.setActionHandler('seekforward', (details) => {
          const offset = typeof details.seekOffset === 'number' ? details.seekOffset : 10;
          const maxDur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + offset;
          vid.currentTime = Math.min(maxDur, vid.currentTime + offset);
        });
      } catch {
        // Ignore unsupported mediaSession actions
      }
    }

    return () => {
      vid.removeEventListener('enterpictureinpicture', onEnterPip);
      vid.removeEventListener('leavepictureinpicture', onLeavePip);
      unsubElectronPip?.();
      if (typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession) {
        try {
          navigator.mediaSession.setActionHandler('play', null);
          navigator.mediaSession.setActionHandler('pause', null);
          navigator.mediaSession.setActionHandler('seekto', null);
          navigator.mediaSession.setActionHandler('seekbackward', null);
          navigator.mediaSession.setActionHandler('seekforward', null);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [hasNativeVideoPlayer, activeVideo?.filePath, activeVideo?.mediaUrl, activeExternalVod?.streamUrl]);

  useEffect(() => {
    if (!hasNativeVideoPlayer) return;
    const onPlayerKeyDown = (e: KeyboardEvent) => {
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
      const vid = videoRef.current;
      if (!vid) return;

      if (e.code === 'Space' || e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        e.stopPropagation();
        if (vid.paused) {
          void vid.play().catch(() => {});
        } else {
          vid.pause();
        }
        bumpVaultHud();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        e.stopPropagation();
        toggleVaultPlayerFs();
        bumpVaultHud();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        e.stopPropagation();
        setVaultMuted((prev) => {
          const next = !prev;
          vid.muted = next;
          return next;
        });
        bumpVaultHud();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        vid.currentTime = Math.max(0, vid.currentTime - 5);
        bumpVaultHud();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const maxDur = Number.isFinite(vid.duration) ? vid.duration : vid.currentTime + 5;
        vid.currentTime = Math.min(maxDur, vid.currentTime + 5);
        bumpVaultHud();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const nextVol = setPersistentPlayerVolume(Number((vid.volume + 0.05).toFixed(2)));
        vid.muted = false;
        vid.volume = nextVol;
        setVaultMuted(false);
        setVaultVolume(nextVol);
        bumpVaultHud();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        const nextVol = setPersistentPlayerVolume(Number((vid.volume - 0.05).toFixed(2)));
        vid.volume = nextVol;
        setVaultVolume(nextVol);
        if (nextVol <= 0) {
          vid.muted = true;
          setVaultMuted(true);
        }
        bumpVaultHud();
      }
    };
    window.addEventListener('keydown', onPlayerKeyDown, true);
    return () => window.removeEventListener('keydown', onPlayerKeyDown, true);
  }, [bumpVaultHud, hasNativeVideoPlayer, toggleVaultPlayerFs]);

  const handleToggleVideoPip = async () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (desktopBridge.isElectron()) {
      const videoSrc = activeVideo?.mediaUrl || activeExternalVod?.streamUrl || '';
      if (!videoSrc) return;
      try {
        const res = await desktopBridge.togglePip({
          username: openedBucket?.username || activeVideo?.username || 'vault',
          mode: 'video',
          videoSrc,
          videoTitle:
            activeVideo?.fileName || activeExternalVod?.entry.label || 'Vault Video',
          initialTimeSec: Number.isFinite(vid.currentTime) ? vid.currentTime : 0,
          volume: Number.isFinite(vid.volume) ? vid.volume : 1,
          muted: Boolean(vid.muted),
          markers: activeVideo?.markers || activeExternalVod?.entry.chapters,
        });
        setIsVideoPipActive(Boolean(res.isOpen && res.mode === 'video'));
        if (res.isOpen) {
          vid.pause();
        }
      } catch {
        // Ignore PiP toggle errors
      }
      return;
    }
    try {
      if (document.pictureInPictureElement === vid) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && !vid.disablePictureInPicture) {
        await vid.requestPictureInPicture();
      }
    } catch {
      // Ignore user gesture / state errors silently
    }
  };

  // Video Chapters & Smooth Trimmer
  const [newMarkerLabel, setNewMarkerLabel] = useState('');
  const [newChapterDesc, setNewChapterDesc] = useState('');
  const [newChapterStartDraft, setNewChapterStartDraft] = useState('');
  const [newChapterEndDraft, setNewChapterEndDraft] = useState('');
  const [chapterKindFilter, setChapterKindFilter] = useState<'all' | 'manual' | VaultMarker['kind']>('all');
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [editChapterTitle, setEditChapterTitle] = useState('');
  const [editChapterDesc, setEditChapterDesc] = useState('');
  const [editChapterTimeDraft, setEditChapterTimeDraft] = useState('');
  const [editChapterEndDraft, setEditChapterEndDraft] = useState('');
  const [editChapterColor, setEditChapterColor] = useState(DEFAULT_USER_CHAPTER_COLOR);
  const [trimMode, setTrimMode] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [trimStartDraft, setTrimStartDraft] = useState('0:00');
  const [trimEndDraft, setTrimEndDraft] = useState('0:30');
  const [loopSelection, setLoopSelection] = useState(false);
  const [frameAccurateTrim, setFrameAccurateTrim] = useState(false);
  const [clipLabel, setClipLabel] = useState('');
  const [deleteOriginalAfterTrim, setDeleteOriginalAfterTrim] = useState(false);
  const [trimming, setTrimming] = useState(false);
  const [chapterBusy, setChapterBusy] = useState(false);

  // Rename Clip State
  const [renamingItem, setRenamingItem] = useState<VaultRecordingItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);

  // External VOD inline add + pulled preview thumbnails
  const [newExtLabel, setNewExtLabel] = useState('');
  const [newExtUrl, setNewExtUrl] = useState('');
  const [vodThumbs, setVodThumbs] = useState<Record<string, string>>({});
  const vodThumbsRef = useRef<Record<string, string>>({});
  vodThumbsRef.current = vodThumbs;
  const fetchedThumbIdsRef = useRef<Set<string>>(new Set());
  const vaultLoadSeqRef = useRef(0);
  const vodPlaySeqRef = useRef(0);
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;
  const resumeSeekAfterRenameRef = useRef<number | null>(null);
  const isScrubbingTrimRef = useRef(false);
  const trimStartEditedRef = useRef(false);
  const trimEndEditedRef = useRef(false);

  useEffect(() => {
    if (initialModelUsername) {
      setOpenedUsername(initialModelUsername.toLowerCase());
      setInternalTab('recordings');
    } else {
      setOpenedUsername(null);
    }
  }, [initialModelUsername]);

  useEffect(() => {
    setLightboxSnap(null);
    setRenamingItem(null);
    setLinkingCloudItem(null);
  }, [openedUsername]);

  const loadVault = useCallback(async () => {
    const seq = ++vaultLoadSeqRef.current;
    if (!cachedVaultOverview) {
      setLoading(true);
    }
    try {
      const overview = await desktopBridge.listVaultMedia();
      if (seq !== vaultLoadSeqRef.current) return;
      cachedVaultOverview = overview;
      setVaultData(overview);
      setActiveVideo((prev) => {
        if (!prev) return null;
        return overview.recordings.find((r) => r.filePath === prev.filePath) || null;
      });
    } finally {
      if (seq === vaultLoadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    let debounceTimer: number | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void loadVault();
      }, 750);
    };
    const u1 = desktopBridge.onRecordingFinished(scheduleRefresh);
    const u2 = desktopBridge.onSnapshotCaptured(scheduleRefresh);
    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      u1();
      u2();
    };
  }, [loadVault]);

  const modelMap = useMemo(() => {
    const map = new Map<string, (typeof data.models)[number]>();
    for (const m of data.models) {
      map.set(m.username.toLowerCase(), m);
      map.set(toSafeVaultKey(m.username), m);
    }
    return map;
  }, [data.models]);

  const trashedModelMap = useMemo(() => {
    const map = new Map<string, (typeof data.models)[number]>();
    for (const m of data.trashedModels ?? []) {
      map.set(m.username.toLowerCase(), m);
      map.set(toSafeVaultKey(m.username), m);
    }
    return map;
  }, [data.trashedModels]);

  const tierMap = useMemo(() => {
    const map = new Map<string, (typeof data.tiers)[number]>();
    for (const t of data.tiers) map.set(t.id, t);
    return map;
  }, [data.tiers]);

  // Group ALL Vault media cleanly per model (including models resting in Recycling Bin)!
  const modelBuckets = useMemo<ModelVaultBucket[]>(() => {
    const byUser = new Map<
      string,
      { recordings: VaultRecordingItem[]; snapshots: VaultSnapshotItem[] }
    >();

    const safeToCanonical = new Map<string, string>();
    for (const m of data.trashedModels ?? []) {
      const canonical = m.username.toLowerCase();
      safeToCanonical.set(canonical, canonical);
      safeToCanonical.set(toSafeVaultKey(m.username), canonical);
    }
    for (const m of data.models) {
      const canonical = m.username.toLowerCase();
      safeToCanonical.set(canonical, canonical);
      safeToCanonical.set(toSafeVaultKey(m.username), canonical);
    }

    const ensureEntry = (uname: string) => {
      const lower = uname.toLowerCase();
      const clean = safeToCanonical.get(lower) || safeToCanonical.get(toSafeVaultKey(uname)) || lower;
      let entry = byUser.get(clean);
      if (!entry) {
        entry = { recordings: [], snapshots: [] };
        byUser.set(clean, entry);
      }
      return entry;
    };

    for (const m of data.models) {
      ensureEntry(m.username);
    }
    for (const tm of data.trashedModels ?? []) {
      ensureEntry(tm.username);
    }
    for (const rec of vaultData?.recordings ?? []) {
      ensureEntry(rec.username).recordings.push(rec);
    }
    for (const snap of vaultData?.snapshots ?? []) {
      ensureEntry(snap.username).snapshots.push(snap);
    }

    const buckets: ModelVaultBucket[] = [];
    for (const [uname, media] of byUser.entries()) {
      const activeModel = modelMap.get(uname);
      const trashedModel = activeModel ? undefined : trashedModelMap.get(uname);
      const model = activeModel || trashedModel;
      const isRecycled = Boolean(!activeModel && trashedModel);
      const tier = model ? tierMap.get(model.tierId) : undefined;
      const recordingsCount = media.recordings.filter((r) => !r.isClip).length;
      const clipsCount = media.recordings.filter((r) => r.isClip).length;
      const snapshotsCount = media.snapshots.length;
      const externalCount = model?.customLinks.length ?? 0;
      const totalBytes =
        media.recordings.reduce((acc, r) => acc + r.sizeBytes, 0) +
        media.snapshots.reduce((acc, s) => acc + s.sizeBytes, 0);

      const timestamps = [
        ...media.recordings.map((r) => Date.parse(r.createdAt)),
        ...media.snapshots.map((s) => Date.parse(s.createdAt)),
      ].filter((t) => Number.isFinite(t));
      const latestMs = timestamps.length > 0 ? Math.max(...timestamps) : 0;

      const sortedSnaps = [...media.snapshots].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );
      const primarySnap = sortedSnaps.find((s) => s.isPrimary) || sortedSnaps[0];
      const heroThumbnail = resolveMediaSrc(
        model?.thumbnail || primarySnap?.mediaUrl || ''
      );

      buckets.push({
        username: uname,
        displayName: model?.displayName || uname,
        tierId: model?.tierId || 'inbox',
        tierName:
          model?.tierId === 'inbox'
            ? data.inbox.name
            : tier?.name || data.inbox.name,
        tierColor:
          model?.tierId === 'inbox'
            ? data.inbox.color
            : tier?.color || '#94A3B8',
        heroThumbnail,
        thumbnailPinned: Boolean(model?.thumbnailPinned),
        isRecycled,
        recordingsCount,
        clipsCount,
        snapshotsCount,
        externalCount,
        totalBytes,
        latestCaptureMs: latestMs,
        latestCaptureIso: latestMs > 0 ? new Date(latestMs).toISOString() : null,
        recordings: [...media.recordings].sort(
          (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
        ),
        snapshots: sortedSnaps,
      });
    }

    return buckets;
  }, [
    data.inbox.color,
    data.inbox.name,
    data.models,
    data.trashedModels,
    modelMap,
    tierMap,
    trashedModelMap,
    vaultData,
  ]);

  const vaultScrubByUser = useMemo(
    () =>
      buildVaultScrubByUserMap(
        vaultData?.recordings ?? [],
        vaultData?.snapshots ?? []
      ),
    [vaultData]
  );

  const filteredDirectoryBuckets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = modelBuckets.filter((b) => {
      const hasMedia =
        b.recordingsCount + b.clipsCount + b.snapshotsCount > 0 ||
        Boolean(activeRecordingsByUsername[b.username]);
      if (onlyWithMedia && !hasMedia) return false;
      if (onlyInRecyclingBin && !b.isRecycled) return false;
      if (selectedTierId !== 'all' && b.tierId !== selectedTierId) return false;
      if (q) {
        const hitUser = b.username.includes(q);
        const hitDisplay = b.displayName.toLowerCase().includes(q);
        const hitTier = b.tierName.toLowerCase().includes(q);
        if (!hitUser && !hitDisplay && !hitTier) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'dvr') {
        const aRec = activeRecordingsByUsername[a.username] ? 1 : 0;
        const bRec = activeRecordingsByUsername[b.username] ? 1 : 0;
        if (aRec !== bRec) return bRec - aRec;
        const aModel = modelMap.get(a.username);
        const bModel = modelMap.get(b.username);
        const aDvr =
          aModel && (aModel.autoDvr || tierMap.get(aModel.tierId)?.autoDvr) ? 1 : 0;
        const bDvr =
          bModel && (bModel.autoDvr || tierMap.get(bModel.tierId)?.autoDvr) ? 1 : 0;
        if (aDvr !== bDvr) return bDvr - aDvr;
        if (a.latestCaptureMs !== b.latestCaptureMs) {
          return b.latestCaptureMs - a.latestCaptureMs;
        }
        return b.totalBytes - a.totalBytes || a.username.localeCompare(b.username);
      }
      if (sortBy === 'size') {
        return b.totalBytes - a.totalBytes || a.username.localeCompare(b.username);
      }
      if (sortBy === 'recordings') {
        return (
          b.recordingsCount +
            b.clipsCount -
            (a.recordingsCount + a.clipsCount) ||
          b.snapshotsCount - a.snapshotsCount
        );
      }
      if (sortBy === 'name') {
        return a.username.localeCompare(b.username);
      }
      // 'latest': active recordings first, then newest capture timestamp, then with media, then alpha
      const aRec = activeRecordingsByUsername[a.username] ? 1 : 0;
      const bRec = activeRecordingsByUsername[b.username] ? 1 : 0;
      if (aRec !== bRec) return bRec - aRec;
      if (a.latestCaptureMs !== b.latestCaptureMs) {
        return b.latestCaptureMs - a.latestCaptureMs;
      }
      return b.totalBytes - a.totalBytes || a.username.localeCompare(b.username);
    });

    return list;
  }, [
    activeRecordingsByUsername,
    modelBuckets,
    modelMap,
    onlyInRecyclingBin,
    onlyWithMedia,
    searchQuery,
    selectedTierId,
    sortBy,
    tierMap,
  ]);

  const openedBucket = useMemo(() => {
    if (!openedUsername) return null;
    return modelBuckets.find((b) => b.username === openedUsername) || null;
  }, [modelBuckets, openedUsername]);

  // Inside opened model menu: full recordings vs highlight clips separated cleanly
  const openedModelFullRecordings = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = openedBucket.recordings.filter((item) => {
      if (item.isClip) return false;
      if (recSubFilter === 'starred' && !item.isStarred) return false;
      if (recSubFilter === 'recovered' && !item.isRecovered) return false;
      if (q) {
        const hitFile = item.fileName.toLowerCase().includes(q);
        const hitChapter = item.markers.some(
          (mk) =>
            mk.label.toLowerCase().includes(q) ||
            (mk.description || '').toLowerCase().includes(q)
        );
        if (!hitFile && !hitChapter) return false;
      }
      return true;
    });
    return sortRecordingList(filtered, recSortBy);
  }, [openedBucket, recSortBy, recSubFilter, searchQuery]);

  const openedModelClips = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = openedBucket.recordings.filter((item) => {
      if (!item.isClip) return false;
      if (recSubFilter === 'starred' && !item.isStarred) return false;
      if (recSubFilter === 'recovered' && !item.isRecovered) return false;
      if (q) {
        const hitFile = item.fileName.toLowerCase().includes(q);
        const hitChapter = item.markers.some(
          (mk) =>
            mk.label.toLowerCase().includes(q) ||
            (mk.description || '').toLowerCase().includes(q)
        );
        if (!hitFile && !hitChapter) return false;
      }
      return true;
    });
    return sortRecordingList(filtered, recSortBy);
  }, [openedBucket, recSortBy, recSubFilter, searchQuery]);

  const openedModelSnapshots = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    const primaryThumb = modelMap.get(openedBucket.username)?.thumbnail || '';
    const filtered = openedBucket.snapshots.filter((s) => {
      if (q && !s.fileName.toLowerCase().includes(q)) return false;
      return true;
    });
    filtered.sort((a, b) => {
      const aMs = toEpochMs(a.createdAt);
      const bMs = toEpochMs(b.createdAt);
      if (snapSortBy === 'oldest') {
        return aMs - bMs || a.fileName.localeCompare(b.fileName);
      }
      if (snapSortBy === 'pinned_first') {
        const aPrimary = a.isPrimary || (primaryThumb && primaryThumb === a.filePath) ? 1 : 0;
        const bPrimary = b.isPrimary || (primaryThumb && primaryThumb === b.filePath) ? 1 : 0;
        if (aPrimary !== bPrimary) return bPrimary - aPrimary;
        const aStar = a.isStarred ? 1 : 0;
        const bStar = b.isStarred ? 1 : 0;
        if (aStar !== bStar) return bStar - aStar;
      }
      return bMs - aMs || a.fileName.localeCompare(b.fileName);
    });
    return filtered;
  }, [modelMap, openedBucket, searchQuery, snapSortBy]);

  const dirChunked = useChunkedRenderLimit(
    filteredDirectoryBuckets.length,
    32,
    24,
    `${directoryTab}|${selectedTierId}|${onlyWithMedia}|${onlyInRecyclingBin}|${sortBy}|${searchQuery}`
  );
  const recChunked = useChunkedRenderLimit(
    openedModelFullRecordings.length,
    28,
    24,
    `${openedUsername}|recordings|${recSubFilter}|${recSortBy}|${searchQuery}`
  );
  const clipChunked = useChunkedRenderLimit(
    openedModelClips.length,
    28,
    24,
    `${openedUsername}|clips|${recSubFilter}|${recSortBy}|${searchQuery}`
  );
  const snapChunked = useChunkedRenderLimit(
    openedModelSnapshots.length,
    48,
    36,
    `${openedUsername}|snapshots|${snapSortBy}|${searchQuery}`
  );

  useEffect(() => {
    setBatchMode(false);
    setSelectedPaths([]);
  }, [internalTab, openedUsername]);

  const selectedPathSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const toggleSelectedPath = useCallback((filePath: string) => {
    setSelectedPaths((prev) =>
      prev.includes(filePath)
        ? prev.filter((p) => p !== filePath)
        : [...prev, filePath]
    );
  }, []);

  const lightboxSnapIndex = useMemo(() => {
    if (!lightboxSnap) return -1;
    return openedModelSnapshots.findIndex((s) => s.filePath === lightboxSnap.filePath);
  }, [lightboxSnap, openedModelSnapshots]);

  useEffect(() => {
    setLightboxSnap((prev) => {
      if (!prev) return null;
      const refreshed = openedModelSnapshots.find((s) => s.filePath === prev.filePath);
      if (!refreshed) return null;
      if (refreshed.isPrimary !== prev.isPrimary || refreshed.isStarred !== prev.isStarred) {
        return refreshed;
      }
      return prev;
    });
  }, [openedModelSnapshots]);

  const closeLightbox = useCallback(() => {
    if (!lightboxSnap || lightboxClosing) return;
    setLightboxClosing(true);
    if (lightboxCloseTimerRef.current !== null) {
      window.clearTimeout(lightboxCloseTimerRef.current);
    }
    lightboxCloseTimerRef.current = window.setTimeout(() => {
      lightboxCloseTimerRef.current = null;
      setLightboxClosing(false);
      setLightboxSnap(null);
      setLightboxOrigin(null);
    }, lightboxOrigin ? 300 : 250);
  }, [lightboxClosing, lightboxOrigin, lightboxSnap]);

  const stepLightboxSnap = useCallback(
    (delta: -1 | 1) => {
      if (openedModelSnapshots.length <= 1) return;
      const cur = Math.max(0, lightboxSnapIndex);
      const nextIdx =
        (cur + delta + openedModelSnapshots.length) % openedModelSnapshots.length;
      setLightboxOrigin(null);
      setLightboxSnap(openedModelSnapshots[nextIdx]);
    },
    [lightboxSnapIndex, openedModelSnapshots]
  );

  useEffect(() => {
    if (!lightboxSnap) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepLightboxSnap(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepLightboxSnap(1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeLightbox();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeLightbox, lightboxSnap, stepLightboxSnap]);

  const handleOpenModelVault = (username: string) => {
    const cleanTarget = username.toLowerCase();
    const bucket = modelBuckets.find((b) => b.username === cleanTarget);
    runViewTransition(
      () => {
        setOpenedUsername(cleanTarget);
        setRecSubFilter('all');
        setSearchQuery('');
        if (bucket && bucket.recordingsCount > 0) {
          setInternalTab('recordings');
        } else if (bucket && bucket.clipsCount > 0) {
          setInternalTab('clips');
        } else if (bucket && bucket.snapshotsCount > 0) {
          setInternalTab('snapshots');
        } else if (bucket && bucket.externalCount > 0) {
          setInternalTab('external');
        } else {
          setInternalTab('recordings');
        }
      },
      { scope: 'sub', direction: 'forward' }
    );
  };

  const handleBackToDirectory = () => {
    runViewTransition(
      () => {
        setOpenedUsername(null);
        setSearchQuery('');
        onClearInitialModel?.();
      },
      { scope: 'sub', direction: 'backward' }
    );
  };

  const syncTrimRange = useCallback((nextStart: number, nextEnd: number) => {
    setTrimStart(nextStart);
    setTrimEnd(nextEnd);
    setTrimStartDraft(formatDuration(nextStart));
    setTrimEndDraft(formatDuration(nextEnd));
    trimStartEditedRef.current = false;
    trimEndEditedRef.current = false;
  }, []);

  const openVideoPlayer = (item: VaultRecordingItem) => {
    vodPlaySeqRef.current += 1;
    setActiveExternalVod(null);
    setActiveVideo(item);
    setIsPlaying(false);
    setCurrentTime(0);
    setVideoDuration(item.durationSec || 0);
    setPlaybackRate(1);
    setVodWebviewMuted(false);
    setTrimMode(false);
    setLoopSelection(false);
    setEditingChapterId(null);
    setNewMarkerLabel('');
    setNewChapterDesc('');
    setNewChapterStartDraft('');
    setNewChapterEndDraft('');
    setChapterKindFilter('all');
    const dur = item.durationSec || 60;
    syncTrimRange(0, Math.min(30, dur));
    setClipLabel('');
    setDeleteOriginalAfterTrim(false);
  };

  const handleToggleTrimMode = () => {
    setTrimMode((prev) => {
      const next = !prev;
      if (next) {
        const dur = Math.max(1, videoDuration || activeVideo?.durationSec || 60);
        const startGuess = Math.max(0, Math.min(dur - 2, Math.floor(currentTime)));
        const endGuess = Math.min(dur, Math.max(startGuess + 5, startGuess + 30));
        syncTrimRange(startGuess, endGuess);
      } else {
        setLoopSelection(false);
      }
      return next;
    });
  };

  const handleOpenRename = (item: VaultRecordingItem) => {
    setRenamingItem(item);
    setRenameDraft(item.fileName.replace(/\.[a-z0-9]{2,5}$/i, ''));
  };

  const handleCommitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingItem || renamingBusy) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      notify('Enter a video name.', 'warning');
      return;
    }
    setRenamingBusy(true);
    try {
      const res = await desktopBridge.renameVaultClip({
        filePath: renamingItem.filePath,
        newName: trimmed,
      });
      if (!res.ok) {
        notify(res.error || 'Could not rename video.', 'error');
        return;
      }
      notify(`Renamed to ${res.fileName}`, 'success');
      if (activeVideo?.filePath === renamingItem.filePath && videoRef.current) {
        resumeSeekAfterRenameRef.current = videoRef.current.currentTime;
      }
      setActiveVideo((prev) =>
        prev &&
        prev.filePath === renamingItem.filePath &&
        res.filePath &&
        res.fileName &&
        res.mediaUrl
          ? {
              ...prev,
              fileName: res.fileName,
              filePath: res.filePath,
              mediaUrl: res.mediaUrl,
            }
          : prev
      );
      setRenamingItem(null);
      await loadVault();
    } finally {
      setRenamingBusy(false);
    }
  };

  const sortedActiveMarkers = useMemo(() => {
    const rawList = activeVideo
      ? activeVideo.markers
      : activeExternalVod?.entry.chapters;
    if (!rawList?.length) return [];
    return [...rawList].sort(
      (a, b) =>
        a.offsetSec - b.offsetSec ||
        (a.createdAt || '').localeCompare(b.createdAt || '')
    );
  }, [activeVideo, activeExternalVod]);

  const activeViewerTimeline = useMemo(() => {
    if (activeVideo?.viewerTimeline && activeVideo.viewerTimeline.length >= 2) {
      return activeVideo.viewerTimeline;
    }
    const targetUsername = activeVideo?.username || activeExternalVod?.username;
    const owner = targetUsername ? modelMap.get(targetUsername.toLowerCase()) : undefined;
    const totalDur = Math.max(videoDuration, activeVideo?.durationSec || 0);
    return buildTimelineFromHourlyViewers(
      owner?.hourlyViewers,
      activeVideo?.createdAt ||
        activeExternalVod?.entry.chaptersUpdatedAt ||
        owner?.lastSeenLiveAt ||
        owner?.updatedAt,
      totalDur,
      activeVideo?.viewerPeak || 0
    );
  }, [activeExternalVod, activeVideo, modelMap, videoDuration]);

  const filteredActiveMarkers = useMemo(() => {
    if (chapterKindFilter === 'all') return sortedActiveMarkers;
    if (chapterKindFilter === 'manual') {
      return sortedActiveMarkers.filter((m) => !isSpikeMarkerKind(m.kind));
    }
    return sortedActiveMarkers.filter((m) => m.kind === chapterKindFilter);
  }, [chapterKindFilter, sortedActiveMarkers]);

  const presentSpikeKinds = useMemo(() => {
    const found = new Set<keyof typeof SPIKE_CATEGORY_META>();
    for (const mk of sortedActiveMarkers) {
      if (isSpikeMarkerKind(mk.kind)) {
        found.add(mk.kind);
      }
    }
    return Array.from(found);
  }, [sortedActiveMarkers]);

  // Keep activeExternalVod in sync when chapters/customLinks are updated in store
  useEffect(() => {
    if (!activeExternalVod) return;
    const owner = modelMap.get(activeExternalVod.username.toLowerCase());
    if (!owner) return;
    const latestEntry = owner.customLinks.find((l) => l.id === activeExternalVod.entry.id);
    if (latestEntry && latestEntry !== activeExternalVod.entry) {
      setActiveExternalVod((prev) =>
        prev && prev.entry.id === latestEntry.id ? { ...prev, entry: latestEntry } : prev
      );
    }
  }, [activeExternalVod, modelMap]);

  const jumpToMarker = useCallback(
    (direction: 'prev' | 'next') => {
      if (sortedActiveMarkers.length === 0) return;
      if (activeExternalVod?.streamType === 'webview') {
        notify('Embedded web player chapters are reference timestamps.', 'info');
        return;
      }
      const v = videoRef.current;
      const cur = v ? v.currentTime : currentTimeRef.current;
      let target = sortedActiveMarkers[0];
      if (direction === 'next') {
        target =
          sortedActiveMarkers.find((mk) => mk.offsetSec > cur + 0.6) ||
          sortedActiveMarkers[0];
      } else {
        const earlier = [...sortedActiveMarkers]
          .reverse()
          .find((mk) => mk.offsetSec < cur - 1.5);
        target = earlier || sortedActiveMarkers[sortedActiveMarkers.length - 1];
      }
      if (v) {
        v.currentTime = target.offsetSec;
      }
      setCurrentTime(target.offsetSec);
    },
    [activeExternalVod?.streamType, notify, sortedActiveMarkers]
  );

  // Attach HLS.js automatically when playing an online External VOD .m3u8 stream inside inbuilt player
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    const videoEl = videoRef.current;
    if (
      !videoEl ||
      !activeExternalVod ||
      activeExternalVod.resolving ||
      activeExternalVod.streamType !== 'hls' ||
      !activeExternalVod.streamUrl
    ) {
      return;
    }

    if (Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hlsRef.current = hls;
      let networkRecovered = false;
      let mediaRecovered = false;
      hls.loadSource(activeExternalVod.streamUrl);
      hls.attachMedia(videoEl);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void videoEl.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRecovered) {
          networkRecovered = true;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
          mediaRecovered = true;
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
        setActiveExternalVod((prev) =>
          prev && prev.entry.id === activeExternalVod.entry.id
            ? {
                ...prev,
                resolving: false,
                streamUrl: prev.entry.url,
                streamType: 'webview',
                error: 'Direct HLS playback failed — switched to embedded page player.',
              }
            : prev
        );
      });
      return () => {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
      videoEl.src = activeExternalVod.streamUrl;
      void videoEl.play().catch(() => {});
      return () => {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      };
    }
  }, [activeExternalVod]);

  useEffect(() => {
    if (!linkingCloudItem && !renamingItem && !activeVideo && !activeExternalVod) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        return;
      }
      e.preventDefault();
      if (linkingCloudItem) {
        setLinkingCloudItem(null);
      } else if (renamingItem) {
        setRenamingItem(null);
      } else if (editingChapterId) {
        setEditingChapterId(null);
      } else if (activeExternalVod) {
        setActiveExternalVod(null);
      } else if (activeVideo) {
        setActiveVideo(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeExternalVod, activeVideo, editingChapterId, linkingCloudItem, renamingItem]);

  const activeVodDownloadByEntryId = useMemo(() => {
    const map = new Map<string, (typeof activeVodDownloads)[number]>();
    for (const dl of activeVodDownloads) {
      map.set(dl.entryId, dl);
    }
    return map;
  }, [activeVodDownloads]);

  // Keep External VOD <webview> unmuted unless user explicitly mutes it
  // (electron/main.ts creates all <webview> elements muted by default).
  useEffect(() => {
    if (activeExternalVod?.streamType !== 'webview' || !desktopBridge.isElectron()) {
      return;
    }
    const el = vodWebviewRef.current;
    if (!el) return;
    const syncMute = () => {
      try {
        el.setAudioMuted?.(vodWebviewMuted);
      } catch {
        // webview may not be attached yet
      }
    };
    syncMute();
    el.addEventListener('dom-ready', syncMute);
    el.addEventListener('did-finish-load', syncMute);
    el.addEventListener('did-stop-loading', syncMute);
    el.addEventListener('media-started-playing', syncMute);
    return () => {
      el.removeEventListener('dom-ready', syncMute);
      el.removeEventListener('did-finish-load', syncMute);
      el.removeEventListener('did-stop-loading', syncMute);
      el.removeEventListener('media-started-playing', syncMute);
    };
  }, [activeExternalVod?.entry.id, activeExternalVod?.streamType, activeExternalVod?.streamUrl, vodWebviewMuted]);

  // Pull & cache 16:9 preview thumbnails for External VOD cards automatically
  useEffect(() => {
    if (internalTab !== 'external' || !openedUsername || !desktopBridge.isElectron()) {
      return;
    }
    const model = modelMap.get(openedUsername);
    if (!model) return;
    let cancelled = false;

    const pullNext = async () => {
      for (const entry of model.customLinks) {
        if (cancelled) break;
        const thumbKey = `${entry.id}:${entry.url}`;
        const fetchKey = `${openedUsername}:${thumbKey}`;
        if (fetchedThumbIdsRef.current.has(fetchKey) || vodThumbsRef.current[thumbKey]) continue;
        try {
          const res = await desktopBridge.pullExternalVodThumbnail({
            username: openedUsername,
            entryId: entry.id,
            urlOrPath: entry.url,
          });
          if (!cancelled) {
            fetchedThumbIdsRef.current.add(fetchKey);
            if (res.ok && res.mediaUrl) {
              setVodThumbs((prev) => ({ ...prev, [thumbKey]: res.mediaUrl! }));
            }
          }
        } catch {
          // ignore
        }
      }
    };
    void pullNext();

    return () => {
      cancelled = true;
    };
  }, [internalTab, openedUsername, modelMap]);

  const handlePlayExternalVod = async (username: string, entry: CustomLink) => {
    const seq = ++vodPlaySeqRef.current;
    const cleaned = cleanExternalVodInput(entry.url);
    const isLocal = entry.sourceType === 'local' || isLocalVodPath(cleaned);
    setActiveVideo(null);
    setIsPlaying(false);
    setTrimMode(false);
    setCurrentTime(0);
    setVideoDuration(0);
    setPlaybackRate(1);
    setVodWebviewMuted(false);

    if (isLocal) {
      const ok = await desktopBridge.registerExternalVodLocalPath(cleaned);
      if (seq !== vodPlaySeqRef.current) return;
      if (!ok) {
        notify(`Local video file not found at: ${cleaned}`, 'error');
        return;
      }
      setActiveExternalVod({
        username,
        entry: { ...entry, url: cleaned, sourceType: 'local' },
        sourceType: 'local',
        resolving: false,
        streamUrl: desktopBridge.getExternalVodMediaUrl(cleaned),
        streamType: 'local',
      });
      return;
    }

    const targetUrl = normalizeExternalUrl(cleaned);
    if (!targetUrl) {
      notify('Invalid External VOD URL.', 'warning');
      return;
    }

    // Instant bypass for mega.nz embeds: skip spinner & HTTP resolution completely
    if (isMegaVodUrl(targetUrl)) {
      setActiveExternalVod({
        username,
        entry: { ...entry, url: targetUrl, sourceType: 'online' },
        sourceType: 'online',
        resolving: false,
        streamUrl: targetUrl,
        rawStreamUrl: targetUrl,
        streamType: 'webview',
      });
      return;
    }

    setActiveExternalVod({
      username,
      entry,
      sourceType: 'online',
      resolving: true,
      streamUrl: '',
      streamType: 'mp4',
    });

    const resolved = await desktopBridge.resolveExternalVodStream(targetUrl);
    if (seq !== vodPlaySeqRef.current) return;
    setActiveExternalVod((prev) => {
      if (!prev || prev.entry.id !== entry.id) return prev;
      if (resolved.ok && resolved.streamUrl) {
        const nextType =
          resolved.streamType === 'hls'
            ? 'hls'
            : resolved.streamType === 'webview'
              ? 'webview'
              : 'mp4';
        return {
          ...prev,
          resolving: false,
          streamUrl: resolved.streamUrl,
          rawStreamUrl: resolved.rawStreamUrl,
          streamType: nextType,
          headers: resolved.headers,
        };
      }
      return {
        ...prev,
        resolving: false,
        streamUrl: targetUrl,
        streamType: 'webview',
        error: resolved.error || 'Opening in embedded page player.',
      };
    });
  };

  const handleDownloadExternalVod = async (
    username: string,
    entry: CustomLink,
    overrideRawUrl?: string,
    overrideHeaders?: Record<string, string>
  ) => {
    await startBackgroundVodDownload({
      username,
      entryId: entry.id,
      urlOrPath: entry.url,
      title: entry.label,
      rawStreamUrl: overrideRawUrl,
      headers: overrideHeaders,
    });
  };

  const handleAddExternalVodEntry = () => {
    if (!openedBucket) return;
    const model = modelMap.get(openedBucket.username);
    if (!model) return;
    const cleanedInput = cleanExternalVodInput(newExtUrl);
    if (!cleanedInput) return;
    const isLocal = isLocalVodPath(cleanedInput);
    const clean = isLocal ? cleanedInput : normalizeExternalUrl(cleanedInput);
    if (!clean) {
      notify('Enter a valid https:// video URL or local video path.', 'warning');
      return;
    }
    if (isLocal && desktopBridge.isElectron()) {
      void desktopBridge.registerExternalVodLocalPath(clean);
    }
    const nextEntry: CustomLink = {
      id: `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: newExtLabel.trim() || (isLocal ? 'Local Video' : 'External VOD'),
      url: clean,
      sourceType: isLocal ? 'local' : 'online',
    };
    updateModel(model.id, {
      customLinks: [...model.customLinks, nextEntry],
    });
    setNewExtLabel('');
    setNewExtUrl('');
    notify('Added External VOD entry.', 'success');
  };

  const handlePickExternalLocalVod = async () => {
    if (!openedBucket) return;
    const model = modelMap.get(openedBucket.username);
    if (!model) return;
    const picked = await desktopBridge.pickExternalVodFile();
    if (picked.canceled || !picked.filePath) return;
    const nextEntry: CustomLink = {
      id: `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label:
        newExtLabel.trim() ||
        picked.fileName?.replace(/\.[a-z0-9]+$/i, '') ||
        'Local Video',
      url: picked.filePath,
      sourceType: 'local',
    };
    updateModel(model.id, {
      customLinks: [...model.customLinks, nextEntry],
    });
    setNewExtLabel('');
    notify(`Attached ${picked.fileName || 'local video'}.`, 'success');
  };

  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = Math.max(0, Math.min(v.duration || sec, sec));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const handleToggleRecordingStar = async (item: VaultRecordingItem) => {
    await desktopBridge.toggleRecordingStar(item.filePath);
    await loadVault();
  };

  const handleToggleSnapshotStar = async (item: VaultSnapshotItem) => {
    await desktopBridge.toggleSnapshotStar(item.filePath);
    await loadVault();
  };

  const handleSetPrimarySnapshot = async (item: VaultSnapshotItem) => {
    const model = modelMap.get(item.username.toLowerCase());
    if (!model) {
      notify(`@${item.username} is not in your watchlist models.`, 'warning');
      return;
    }
    setModelPrimaryThumbnail(model.id, item.mediaUrl, true);
    await loadVault();
  };

  const handleUnpinModel = async (username: string) => {
    const model = modelMap.get(username.toLowerCase());
    if (!model) return;
    unpinModelPrimaryThumbnail(model.id);
    await loadVault();
  };

  const syncChaptersToLinkedCloudVod = useCallback(
    (
      username: string,
      cloudUrl: string | undefined,
      markers: VaultMarker[],
      sourceFileName?: string
    ) => {
      if (!cloudUrl) return;
      const targetModel = modelMap.get(username.toLowerCase());
      if (!targetModel) return;
      const idx = targetModel.customLinks.findIndex((l) => l.url === cloudUrl);
      if (idx < 0) return;
      const sanitized = sanitizeVodChaptersList(markers);
      const nextLinks = [...targetModel.customLinks];
      nextLinks[idx] = {
        ...nextLinks[idx],
        chapters: sanitized,
        chaptersUpdatedAt: new Date().toISOString(),
        linkedFromFile: sourceFileName || nextLinks[idx].linkedFromFile,
      };
      updateModel(targetModel.id, { customLinks: nextLinks }, true);
    },
    [modelMap, updateModel]
  );

  const handleDeleteItem = async (filePath: string) => {
    // Safety sync: preserve any final chapters into linked External VOD before deleting local video
    const targetRec = vaultData?.recordings.find((r) => r.filePath === filePath);
    if (
      targetRec &&
      targetRec.backedUpToCloud &&
      targetRec.backedUpUrl &&
      targetRec.markers.length > 0
    ) {
      syncChaptersToLinkedCloudVod(
        targetRec.username,
        targetRec.backedUpUrl,
        targetRec.markers,
        targetRec.fileName
      );
    }
    const ok = await desktopBridge.deleteVaultItem(filePath);
    if (ok) {
      if (activeVideo?.filePath === filePath) setActiveVideo(null);
      if (lightboxSnap?.filePath === filePath) setLightboxSnap(null);
      notify('Deleted file from Vault.', 'info');
      await loadVault();
    }
  };

  const handleBatchStar = async (targetStarred: boolean, mode: 'recording' | 'snapshot') => {
    if (selectedPaths.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const items =
        mode === 'recording'
          ? [...openedModelFullRecordings, ...openedModelClips].filter(
              (r) => selectedPathSet.has(r.filePath) && r.isStarred !== targetStarred
            )
          : openedModelSnapshots.filter(
              (s) => selectedPathSet.has(s.filePath) && s.isStarred !== targetStarred
            );
      for (const item of items) {
        if (mode === 'recording') {
          await desktopBridge.toggleRecordingStar(item.filePath);
        } else {
          await desktopBridge.toggleSnapshotStar(item.filePath);
        }
      }
      notify(
        `${targetStarred ? 'Starred' : 'Unstarred'} ${items.length} ${mode === 'recording' ? 'video(s)' : 'snapshot(s)'}.`,
        'success'
      );
      await loadVault();
    } finally {
      setBatchBusy(false);
    }
  };

  const handleBatchDelete = async (pathsToDelete: string[], label: string) => {
    if (pathsToDelete.length === 0 || batchBusy) return;
    if (
      pathsToDelete.length > 1 &&
      !window.confirm(`Permanently delete ${pathsToDelete.length} ${label}? This cannot be undone.`)
    ) {
      return;
    }
    setBatchBusy(true);
    try {
      let deletedCount = 0;
      for (const filePath of pathsToDelete) {
        const targetRec = vaultData?.recordings.find((r) => r.filePath === filePath);
        if (
          targetRec &&
          targetRec.backedUpToCloud &&
          targetRec.backedUpUrl &&
          targetRec.markers.length > 0
        ) {
          syncChaptersToLinkedCloudVod(
            targetRec.username,
            targetRec.backedUpUrl,
            targetRec.markers,
            targetRec.fileName
          );
        }
        const ok = await desktopBridge.deleteVaultItem(filePath);
        if (ok) {
          deletedCount += 1;
          if (activeVideo?.filePath === filePath) setActiveVideo(null);
          if (lightboxSnap?.filePath === filePath) setLightboxSnap(null);
        }
      }
      setSelectedPaths((prev) => prev.filter((p) => !pathsToDelete.includes(p)));
      notify(`Deleted ${deletedCount} item(s) from Vault.`, 'info');
      await loadVault();
    } finally {
      setBatchBusy(false);
    }
  };

  const updateExternalVodChapters = (
    username: string,
    entryId: string,
    nextChapters: VaultMarker[],
    sourceFileName?: string
  ) => {
    const owner = modelMap.get(username.toLowerCase());
    if (!owner) return;
    const sanitized = sanitizeVodChaptersList(nextChapters);
    const nowIso = new Date().toISOString();
    const updatedLinks = owner.customLinks.map((lnk) =>
      lnk.id === entryId
        ? {
            ...lnk,
            chapters: sanitized,
            chaptersUpdatedAt: nowIso,
            ...(sourceFileName ? { linkedFromFile: sourceFileName } : {}),
          }
        : lnk
    );
    updateModel(owner.id, { customLinks: updatedLinks }, true);
    setActiveExternalVod((prev) =>
      prev && prev.entry.id === entryId
        ? {
            ...prev,
            entry: {
              ...prev.entry,
              chapters: sanitized,
              chaptersUpdatedAt: nowIso,
              ...(sourceFileName ? { linkedFromFile: sourceFileName } : {}),
            },
          }
        : prev
    );
  };

  const handleExportChapters = async () => {
    const targetUser = activeVideo?.username || activeExternalVod?.username;
    const targetTitle =
      activeVideo?.fileName ||
      activeExternalVod?.entry.label ||
      activeExternalVod?.entry.url ||
      'VOD';
    const targetUrl = activeExternalVod?.entry.url || activeVideo?.backedUpUrl;
    if (!targetUser || sortedActiveMarkers.length === 0) {
      notify('No chapters to export yet.', 'warning');
      return;
    }
    const payload = buildChapterDatafilePayload({
      username: targetUser,
      title: targetTitle,
      vodUrl: targetUrl,
      markers: sortedActiveMarkers,
    });
    const safeStem = targetTitle.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_');
    const res = await desktopBridge.exportVodChaptersJson({
      defaultFileName: `${targetUser}_${safeStem}.chapters.json`,
      jsonText: JSON.stringify(payload, null, 2),
    });
    if (res.error) {
      notify(`Could not export chapter datafile: ${res.error}`, 'error');
      return;
    }
    if (!res.canceled) {
      notify(
        `Exported ${payload.markers.length} chapter${payload.markers.length === 1 ? '' : 's'} to datafile.`,
        'success'
      );
    }
  };

  const handleLinkChapterDatafile = async (targetExt?: {
    username: string;
    entry: CustomLink;
  }) => {
    const picked = await desktopBridge.pickChapterDatafile();
    if (picked.error) {
      notify(`Could not read chapter datafile: ${picked.error}`, 'error');
      return;
    }
    if (picked.canceled || !picked.content) return;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(picked.content);
    } catch {
      notify('Selected file is not valid JSON.', 'error');
      return;
    }
    const { markers: parsedMarkers } = parseChapterDatafileJson(parsedJson);
    if (parsedMarkers.length === 0) {
      notify('No chapters/markers found inside that JSON file.', 'warning');
      return;
    }

    if (targetExt) {
      updateExternalVodChapters(
        targetExt.username,
        targetExt.entry.id,
        parsedMarkers,
        picked.fileName
      );
      notify(
        `Linked ${parsedMarkers.length} chapter${parsedMarkers.length === 1 ? '' : 's'} to "${targetExt.entry.label || 'External VOD'}".`,
        'success'
      );
      return;
    }

    if (activeExternalVod) {
      updateExternalVodChapters(
        activeExternalVod.username,
        activeExternalVod.entry.id,
        parsedMarkers,
        picked.fileName
      );
      notify(
        `Linked ${parsedMarkers.length} chapter${parsedMarkers.length === 1 ? '' : 's'} from ${picked.fileName || 'datafile'}.`,
        'success'
      );
      return;
    }

    if (activeVideo) {
      setChapterBusy(true);
      try {
        const addedList: VaultMarker[] = [];
        for (const mk of parsedMarkers) {
          const added = await desktopBridge.addRecordingMarker({
            filePath: activeVideo.filePath,
            offsetSec: mk.offsetSec,
            endSec: mk.endSec,
            label: mk.label,
            description: mk.description,
          });
          if (added) addedList.push(added);
        }
        if (activeVideo.backedUpToCloud && activeVideo.backedUpUrl) {
          syncChaptersToLinkedCloudVod(
            activeVideo.username,
            activeVideo.backedUpUrl,
            [...activeVideo.markers, ...addedList],
            picked.fileName || activeVideo.fileName
          );
        }
        notify(
          `Imported ${addedList.length} chapter${addedList.length === 1 ? '' : 's'} onto video.`,
          'success'
        );
        await loadVault();
      } finally {
        setChapterBusy(false);
      }
    }
  };

  const handleAddMarker = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if ((!activeVideo && !activeExternalVod) || chapterBusy) return;
    const isWebview = activeExternalVod?.streamType === 'webview';
    const baseCur = isWebview ? 0 : currentTime;
    const maxDur = activeExternalVod
      ? Math.max(videoDuration, isWebview ? 86400 : currentTime + 600)
      : Math.max(videoDuration, activeVideo?.durationSec || currentTime + 1);
    const startText = newChapterStartDraft.trim();
    const parsedStart = startText ? parseTimeInput(startText, maxDur) : null;
    if (startText && parsedStart === null) {
      notify('Invalid chapter Start time. Use seconds or MM:SS.', 'warning');
      return;
    }
    const endText = newChapterEndDraft.trim();
    const parsedEnd = endText ? parseTimeInput(endText, maxDur) : null;
    if (endText && parsedEnd === null) {
      notify('Invalid chapter End time. Use seconds or MM:SS.', 'warning');
      return;
    }
    const startSec = parsedStart !== null ? parsedStart : baseCur;
    if (parsedEnd !== null && parsedEnd <= startSec) {
      notify('Chapter End time must be after Start time.', 'warning');
      return;
    }
    const currentList = activeVideo
      ? activeVideo.markers
      : activeExternalVod?.entry.chapters || [];
    const chapterNum = currentList.length + 1;
    const title = newMarkerLabel.trim() || `Chapter ${chapterNum}`;
    const desc = newChapterDesc.trim();

    if (activeExternalVod) {
      const created: VaultMarker = {
        id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        offsetSec: startSec,
        ...(parsedEnd !== null ? { endSec: parsedEnd } : {}),
        label: title,
        ...(desc ? { description: desc } : {}),
        color: DEFAULT_USER_CHAPTER_COLOR,
        kind: 'manual',
        createdAt: new Date().toISOString(),
      };
      updateExternalVodChapters(
        activeExternalVod.username,
        activeExternalVod.entry.id,
        [...currentList, created]
      );
      setNewMarkerLabel('');
      setNewChapterDesc('');
      setNewChapterStartDraft('');
      setNewChapterEndDraft('');
      notify(`Saved chapter "${created.label}" to External VOD.`, 'success');
      return;
    }

    if (!activeVideo) return;
    setChapterBusy(true);
    try {
      const added = await desktopBridge.addRecordingMarker({
        filePath: activeVideo.filePath,
        offsetSec: startSec,
        endSec: parsedEnd !== null ? parsedEnd : undefined,
        label: title,
        description: desc || undefined,
        color: DEFAULT_USER_CHAPTER_COLOR,
      });
      if (added) {
        if (activeVideo.backedUpToCloud && activeVideo.backedUpUrl) {
          syncChaptersToLinkedCloudVod(
            activeVideo.username,
            activeVideo.backedUpUrl,
            [...activeVideo.markers, added],
            activeVideo.fileName
          );
        }
        setNewMarkerLabel('');
        setNewChapterDesc('');
        setNewChapterStartDraft('');
        setNewChapterEndDraft('');
        notify(
          added.endSec !== undefined
            ? `Saved chapter (${formatDuration(added.offsetSec)} → ${formatDuration(added.endSec)})`
            : `Saved chapter at ${formatDuration(added.offsetSec)}`,
          'success'
        );
        await loadVault();
      }
    } finally {
      setChapterBusy(false);
    }
  };

  const handleSaveTrimRangeAsChapter = async () => {
    if (!activeVideo || chapterBusy) return;
    if (trimEnd <= trimStart + 0.4) {
      notify('Trim selection must be at least 0.5s.', 'warning');
      return;
    }
    const chapterNum = (activeVideo.markers?.length ?? 0) + 1;
    const title = clipLabel.trim() || `Chapter ${chapterNum}`;
    setChapterBusy(true);
    try {
      const added = await desktopBridge.addRecordingMarker({
        filePath: activeVideo.filePath,
        offsetSec: trimStart,
        endSec: trimEnd,
        label: title,
        description: newChapterDesc.trim() || undefined,
        color: DEFAULT_USER_CHAPTER_COLOR,
      });
      if (added) {
        if (activeVideo.backedUpToCloud && activeVideo.backedUpUrl) {
          syncChaptersToLinkedCloudVod(
            activeVideo.username,
            activeVideo.backedUpUrl,
            [...activeVideo.markers, added],
            activeVideo.fileName
          );
        }
        notify(
          `Saved chapter "${added.label}" (${formatDuration(added.offsetSec)} → ${formatDuration(trimEnd)})`,
          'success'
        );
        await loadVault();
      }
    } finally {
      setChapterBusy(false);
    }
  };

  const handleStartEditChapter = (mk: VaultMarker) => {
    setEditingChapterId(mk.id);
    setEditChapterTitle(mk.label);
    setEditChapterDesc(mk.description || '');
    setEditChapterColor(getChapterDisplayColor(mk));
    setEditChapterTimeDraft(formatDuration(mk.offsetSec));
    setEditChapterEndDraft(
      typeof mk.endSec === 'number' && mk.endSec > mk.offsetSec
        ? formatDuration(mk.endSec)
        : ''
    );
  };

  const handleSaveEditChapter = async (e: React.FormEvent, mk: VaultMarker) => {
    e.preventDefault();
    if ((!activeVideo && !activeExternalVod) || chapterBusy) return;
    const maxDur = activeExternalVod
      ? Math.max(videoDuration, activeExternalVod.streamType === 'webview' ? 86400 : 1)
      : Math.max(videoDuration, activeVideo?.durationSec || 1);
    const startText = editChapterTimeDraft.trim();
    const parsedTime = parseTimeInput(startText, maxDur);
    if (startText && parsedTime === null) {
      notify('Invalid chapter Start time. Use seconds or MM:SS.', 'warning');
      return;
    }
    const nextStart = parsedTime ?? mk.offsetSec;
    const trimmedEndText = editChapterEndDraft.trim();
    const parsedEnd = trimmedEndText ? parseTimeInput(trimmedEndText, maxDur) : null;
    if (trimmedEndText && (parsedEnd === null || parsedEnd <= nextStart)) {
      notify('Chapter End time must be greater than Start time.', 'warning');
      return;
    }
    const nextLabel = editChapterTitle.trim() || mk.label;
    const nextDesc = editChapterDesc.trim();

    if (activeExternalVod) {
      const updatedList = (activeExternalVod.entry.chapters || []).map((item) =>
        item.id === mk.id
          ? {
              ...item,
              offsetSec: nextStart,
              ...(trimmedEndText && parsedEnd !== null ? { endSec: parsedEnd } : { endSec: undefined }),
              label: nextLabel,
              color: editChapterColor,
              ...(nextDesc ? { description: nextDesc } : { description: undefined }),
            }
          : item
      );
      updateExternalVodChapters(
        activeExternalVod.username,
        activeExternalVod.entry.id,
        updatedList
      );
      setEditingChapterId(null);
      notify(`Updated chapter "${nextLabel}"`, 'success');
      return;
    }

    if (!activeVideo) return;
    setChapterBusy(true);
    try {
      const updated = await desktopBridge.updateRecordingMarker({
        filePath: activeVideo.filePath,
        markerId: mk.id,
        label: nextLabel,
        description: nextDesc,
        offsetSec: nextStart,
        endSec: trimmedEndText ? parsedEnd : null,
        color: editChapterColor,
      });
      if (updated) {
        if (activeVideo.backedUpToCloud && activeVideo.backedUpUrl) {
          syncChaptersToLinkedCloudVod(
            activeVideo.username,
            activeVideo.backedUpUrl,
            activeVideo.markers.map((m) => (m.id === updated.id ? updated : m)),
            activeVideo.fileName
          );
        }
        setEditingChapterId(null);
        notify(`Updated chapter "${updated.label}"`, 'success');
        await loadVault();
      }
    } finally {
      setChapterBusy(false);
    }
  };

  const handleClipChapter = (mk: VaultMarker, idx: number) => {
    if (!activeVideo) return;
    const next = sortedActiveMarkers
      .slice(idx + 1)
      .find((cand) => cand.offsetSec > mk.offsetSec + 0.1);
    const maxDur = Math.max(videoDuration, activeVideo?.durationSec || mk.offsetSec + 30);
    const startSec = Math.max(0, mk.offsetSec);
    const explicitEnd =
      typeof mk.endSec === 'number' && mk.endSec > startSec
        ? Math.min(maxDur, mk.endSec)
        : null;
    const endSec =
      explicitEnd !== null
        ? Math.max(startSec + 0.5, explicitEnd)
        : next
          ? Math.max(startSec + 0.5, Math.min(maxDur, next.offsetSec))
          : Math.max(startSec + 1, maxDur);
    setTrimMode(true);
    syncTrimRange(startSec, endSec);
    setClipLabel(mk.label);
    seekTo(startSec);
  };

  const handleDeleteMarker = async (markerId: string) => {
    if ((!activeVideo && !activeExternalVod) || chapterBusy) return;
    if (editingChapterId === markerId) setEditingChapterId(null);
    if (activeExternalVod) {
      updateExternalVodChapters(
        activeExternalVod.username,
        activeExternalVod.entry.id,
        (activeExternalVod.entry.chapters || []).filter((m) => m.id !== markerId)
      );
      return;
    }
    if (!activeVideo) return;
    setChapterBusy(true);
    try {
      await desktopBridge.deleteRecordingMarker({
        filePath: activeVideo.filePath,
        markerId,
      });
      if (activeVideo.backedUpToCloud && activeVideo.backedUpUrl) {
        syncChaptersToLinkedCloudVod(
          activeVideo.username,
          activeVideo.backedUpUrl,
          activeVideo.markers.filter((m) => m.id !== markerId),
          activeVideo.fileName
        );
      }
      await loadVault();
    } finally {
      setChapterBusy(false);
    }
  };

  const handleCaptureFrameFromPlayer = async () => {
    const snapTargetUser = activeVideo?.username || activeExternalVod?.username;
    if (!snapTargetUser) return;

    if (activeExternalVod?.streamType === 'webview') {
      const webviewEl = vodWebviewRef.current;
      if (!webviewEl?.capturePage) {
        notify('Embedded player capture is unavailable right now.', 'warning');
        return;
      }
      try {
        const img = await webviewEl.capturePage();
        const dataUrl = img.toDataURL();
        if (!dataUrl || dataUrl.length < 1000) {
          notify('Wait for the embedded video frame to finish loading first.', 'warning');
          return;
        }
        await captureStreamSnapshot(snapTargetUser, dataUrl);
        setVaultShutterNonce((n) => n + 1);
        await loadVault();
      } catch {
        notify('Could not capture frame from embedded player.', 'error');
      }
      return;
    }

    const v = videoRef.current;
    if (!v) return;
    if (v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
      notify('Wait for the video frame to finish loading before capturing a snapshot.', 'warning');
      return;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      await captureStreamSnapshot(snapTargetUser, dataUrl);
      setVaultShutterNonce((n) => n + 1);
      await loadVault();
    } catch {
      notify('Could not capture frame from video.', 'error');
    }
  };

  const handleExportClip = async () => {
    if (!activeVideo) return;
    if (trimEnd < trimStart + 0.5 - 1e-6) {
      notify('Clip Out point must be at least 0.5s after In point.', 'warning');
      return;
    }
    const sourceFilePath = activeVideo.filePath;
    setTrimming(true);
    try {
      const res = await desktopBridge.trimRecordingClip({
        filePath: sourceFilePath,
        startSec: trimStart,
        endSec: trimEnd,
        label: clipLabel.trim() || undefined,
        deleteOriginal: deleteOriginalAfterTrim,
        frameAccurate: frameAccurateTrim,
      });
      if (!res.ok) {
        notify(res.error || 'Failed to trim highlight clip.', 'error');
      } else {
        notify(
          `Exported highlight clip (${formatDuration(trimEnd - trimStart)}) to Vault!`,
          'success'
        );
        setRecentClipPulse(true);
        window.setTimeout(() => setRecentClipPulse(false), 1800);
        if (deleteOriginalAfterTrim) {
          setActiveVideo((prev) => {
            if (prev?.filePath === sourceFilePath) {
              setTrimMode(false);
              return null;
            }
            return prev;
          });
        } else {
          setTrimMode(false);
        }
        await loadVault();
      }
    } finally {
      setTrimming(false);
    }
  };

  const maxVaultGb = data.settings.dvr?.maxVaultSizeGb ?? 150;
  const usedBytes = vaultData?.vaultBytesUsed ?? dvrStatus?.vaultBytesUsed ?? 0;
  const freeBytes = vaultData?.freeDiskBytes ?? dvrStatus?.freeDiskBytes ?? 0;
  const totalDiskBytes = vaultData?.totalDiskBytes ?? dvrStatus?.totalDiskBytes ?? 0;

  const storageHealth = useMemo(
    () =>
      evaluateVaultStorageHealth({
        vaultBytesUsed: usedBytes,
        freeDiskBytes: freeBytes,
        totalDiskBytes,
        dvrSettings: data.settings.dvr,
      }),
    [data.settings.dvr, freeBytes, totalDiskBytes, usedBytes]
  );

  const globalProtectQuota = Math.max(
    0,
    Math.min(500, Math.round(data.settings.dvr?.defaultMinProtectedRecordings ?? 0))
  );

  // Per-model newest unstarred recording IDs shielded by Global / Model-specific quota (starred excluded)
  const protectedQuotaIds = useMemo(() => {
    const out = new Set<string>();
    const modelQuotaByUsername = new Map<string, number>();
    for (const m of data.models) {
      if (typeof m.minProtectedRecordings === 'number' && Number.isFinite(m.minProtectedRecordings)) {
        modelQuotaByUsername.set(
          m.username.toLowerCase(),
          Math.max(0, Math.min(500, Math.round(m.minProtectedRecordings)))
        );
      }
    }
    const byUser = new Map<string, VaultRecordingItem[]>();
    for (const r of vaultData?.recordings ?? []) {
      if (r.isStarred) continue;
      const uname = r.username.toLowerCase();
      const list = byUser.get(uname);
      if (list) list.push(r);
      else byUser.set(uname, [r]);
    }
    for (const [uname, items] of byUser.entries()) {
      const quota = modelQuotaByUsername.get(uname) ?? globalProtectQuota;
      if (quota <= 0) continue;
      const newestFirst = [...items].sort((a, b) => {
        if (Boolean(a.isClip) !== Boolean(b.isClip)) return a.isClip ? 1 : -1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
      for (let i = 0; i < Math.min(quota, newestFirst.length); i++) {
        out.add(newestFirst[i].id);
      }
    }
    return out;
  }, [data.models, globalProtectQuota, vaultData?.recordings]);

  // Smart 4-tier oldest-first list of unstarred videos eligible for auto-purge:
  // 1. Cloud-Backed Full Recordings -> 2. Unbacked Full -> 3. Cloud-Backed Clips -> 4. Unbacked Clips
  // Snapshots, starred items, and quota-protected newest recordings per model are excluded.
  const purgeQueueAll = useMemo(() => {
    const priority = (r: VaultRecordingItem): number => {
      if (!r.isClip && r.backedUpToCloud) return 0;
      if (!r.isClip && !r.backedUpToCloud) return 1;
      if (r.isClip && r.backedUpToCloud) return 2;
      return 3;
    };
    const list = (vaultData?.recordings ?? []).filter(
      (r) => !r.isStarred && !protectedQuotaIds.has(r.id)
    );
    return [...list].sort((a, b) => {
      const pa = priority(a);
      const pb = priority(b);
      if (pa !== pb) return pa - pb;
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });
  }, [protectedQuotaIds, vaultData?.recordings]);

  const purgeQueueFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purgeQueueAll.filter((r) => {
      if (purgeFilter === 'unbacked' && r.backedUpToCloud) return false;
      if (purgeFilter === 'backed_up' && !r.backedUpToCloud) return false;
      if (q) {
        const hitUser = r.username.toLowerCase().includes(q);
        const hitFile = r.fileName.toLowerCase().includes(q);
        if (!hitUser && !hitFile) return false;
      }
      return true;
    });
  }, [purgeFilter, purgeQueueAll, searchQuery]);

  const purgeUnbackedStats = useMemo(() => {
    let count = 0;
    let bytes = 0;
    for (const r of purgeQueueAll) {
      if (!r.backedUpToCloud) {
        count += 1;
        bytes += r.sizeBytes;
      }
    }
    return { count, bytes };
  }, [purgeQueueAll]);

  const handleToggleCloudBackupFlag = async (
    item: VaultRecordingItem,
    backedUp: boolean
  ) => {
    const ok = await desktopBridge.markVaultCloudBackup({
      filePath: item.filePath,
      backedUp,
    });
    if (ok) {
      notify(
        backedUp
          ? `Marked "${item.fileName}" as backed up to cloud.`
          : `Unmarked cloud backup status for "${item.fileName}".`,
        'success'
      );
      await loadVault();
    }
  };

  const handleOpenLinkCloudVod = (item: VaultRecordingItem) => {
    setLinkingCloudItem(item);
    setCloudUrlDraft(item.backedUpUrl || '');
    const baseName = item.fileName.replace(/\.[a-z0-9]{2,5}$/i, '');
    setCloudLabelDraft(`Cloud VOD · ${baseName}`);
  };

  const handleCommitLinkCloudVod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingCloudItem || savingCloudLink) return;
    const cleanUrl = normalizeExternalUrl(cleanExternalVodInput(cloudUrlDraft));
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
      notify('Enter a valid https:// cloud video URL.', 'warning');
      return;
    }
    setSavingCloudLink(true);
    try {
      const markedOk = await desktopBridge.markVaultCloudBackup({
        filePath: linkingCloudItem.filePath,
        backedUp: true,
        cloudUrl: cleanUrl,
      });
      if (!markedOk) {
        notify('Could not save cloud backup metadata to Vault sidecar.', 'error');
        return;
      }

      const targetModel = modelMap.get(linkingCloudItem.username.toLowerCase());
      const carriedChapters = sanitizeVodChaptersList(linkingCloudItem.markers);
      if (targetModel) {
        const nextLabel = cloudLabelDraft.trim() || linkingCloudItem.fileName;
        const prevUrl = linkingCloudItem.backedUpUrl;
        const existingIdx = targetModel.customLinks.findIndex(
          (l) => l.url === cleanUrl || (prevUrl && l.url === prevUrl)
        );
        const updatedLinks = [...targetModel.customLinks];
        const chapterFields =
          carriedChapters.length > 0
            ? {
                chapters: carriedChapters,
                chaptersUpdatedAt: new Date().toISOString(),
                linkedFromFile: linkingCloudItem.fileName,
              }
            : {};
        if (existingIdx >= 0) {
          updatedLinks[existingIdx] = {
            ...updatedLinks[existingIdx],
            label: nextLabel,
            url: cleanUrl,
            sourceType: 'online',
            ...chapterFields,
          };
        } else {
          updatedLinks.push({
            id: `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            label: nextLabel,
            url: cleanUrl,
            sourceType: 'online',
            ...chapterFields,
          });
        }
        updateModel(targetModel.id, { customLinks: updatedLinks }, true);
      }
      const chapNote =
        carriedChapters.length > 0
          ? ` with ${carriedChapters.length} chapter${carriedChapters.length === 1 ? '' : 's'} backed up`
          : '';
      notify(
        targetModel
          ? `Added cloud link to @${targetModel.username} External VOD${chapNote} & marked backed up.`
          : `Marked "${linkingCloudItem.fileName}" as backed up.`,
        'success'
      );
      setLinkingCloudItem(null);
      setCloudUrlDraft('');
      setCloudLabelDraft('');
      await loadVault();
    } finally {
      setSavingCloudLink(false);
    }
  };

  const showBackupBanner =
    storageHealth.isWarning &&
    !bannerDismissed &&
    Date.now() >= backupSnoozedUntilMs;

  const vaultDirFlipSig = useMemo(
    () =>
      `${directoryTab}:${selectedTierId}:${onlyWithMedia}:${onlyInRecyclingBin}:${sortBy}:${searchQuery}:${filteredDirectoryBuckets
        .slice(0, dirChunked.limit)
        .map((b) => b.username)
        .join(',')}`,
    [
      directoryTab,
      selectedTierId,
      onlyWithMedia,
      onlyInRecyclingBin,
      sortBy,
      searchQuery,
      filteredDirectoryBuckets,
      dirChunked.limit,
    ]
  );
  const vaultDirRef = useFlipGrid<HTMLDivElement>(vaultDirFlipSig);

  return (
    <div className="app-sub-stage h-full flex flex-col overflow-hidden px-4 py-3 gap-3">
      {/* Global Vault Header & Storage Bar */}
      <div className="liquid-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {openedUsername ? (
            <button
              type="button"
              onClick={handleBackToDirectory}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/15 border border-white/10 text-white flex items-center gap-1.5 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Models</span>
            </button>
          ) : (
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
              <HardDrive className="w-4 h-4" />
            </div>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white">
                {openedBucket
                  ? `@${openedBucket.username} — Media Vault`
                  : 'Local Media Vault (By Model)'}
              </h2>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-slate-300">
                {openedBucket
                  ? `${openedBucket.recordingsCount} Rec · ${openedBucket.clipsCount} Clips · ${openedBucket.snapshotsCount} Snaps`
                  : `${vaultData?.recordings.length ?? 0} videos · ${vaultData?.snapshots.length ?? 0} snapshots`}
              </span>
              {dvrStatus?.ffmpeg.available ? (
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                  <Check className="w-3 h-3" /> FFmpeg {dvrStatus.ffmpeg.version?.slice(0, 12)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onOpenDvrSettings}
                  className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25"
                >
                  Configure FFmpeg
                </button>
              )}
            </div>
            <div className="text-[11px] text-slate-400 truncate font-mono mt-0.5">
              {vaultData?.vaultFolder || dvrStatus?.vaultFolder || 'Default Videos\\WatchPulse Vault'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          {!openedBucket && (
            <QuotaStepperPill
              label="Protect Quota"
              value={globalProtectQuota}
              globalValue={globalProtectQuota}
              title="Global auto-purge shield: protects newest N unstarred recordings per model (starred items excluded)"
              onCommit={(nextVal) => {
                const nextNum = Math.max(0, Math.min(500, Math.round(nextVal ?? 0)));
                updateSettings({
                  dvr: {
                    ...(data.settings.dvr ?? DEFAULT_DVR_SETTINGS),
                    defaultMinProtectedRecordings: nextNum,
                  },
                });
                notify(
                  nextNum > 0
                    ? `Global Vault quota: newest ${nextNum} unstarred recordings per model shielded from auto-purge.`
                    : 'Global Vault protected quota cleared (0).',
                  'info'
                );
              }}
            />
          )}

          <div className="text-right">
            <div className="text-[11px] font-mono text-slate-200">
              {openedBucket
                ? `${formatBytes(openedBucket.totalBytes)} (${formatBytes(usedBytes)} total)`
                : `${formatBytes(usedBytes)}${maxVaultGb > 0 ? ` / ${maxVaultGb} GB cap` : ' used'}`}
            </div>
            <div className="text-[10px] text-slate-400 font-mono">
              {freeBytes > 0 ? `${formatBytes(freeBytes)} free on drive` : ''}
            </div>
          </div>

          {openedBucket && onOpenModelCaseFile && modelMap.has(openedBucket.username) && (
            <button
              type="button"
              onClick={() => onOpenModelCaseFile(openedBucket.username)}
              className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5 text-cyan-300" />
              <span>Case File</span>
            </button>
          )}

          {openedBucket && (() => {
            const openedModel = modelMap.get(openedBucket.username);
            if (!openedModel) return null;
            const globalCap = data.settings.dvr?.qualityCap === 'source' ? 'Source' : data.settings.dvr?.qualityCap || '1080p';
            return (
              <>
                <QuotaStepperPill
                  label="Protect"
                  allowGlobalReset
                  value={openedModel.minProtectedRecordings}
                  globalValue={globalProtectQuota}
                  title={`Protect newest unstarred recordings for @${openedModel.username} from auto-purge (starred always excluded). Clear to inherit global (${globalProtectQuota}).`}
                  onCommit={(nextVal) => {
                    updateModel(openedModel.id, { minProtectedRecordings: nextVal });
                    notify(
                      nextVal === undefined
                        ? `@${openedModel.username} protected quota reset to Global (${globalProtectQuota}).`
                        : `@${openedModel.username} protected quota set to ${nextVal} unstarred recording(s).`,
                      'info'
                    );
                  }}
                />
                <select
                  value={openedModel.dvrQualityCap ?? ''}
                  onChange={(e) => {
                    const nextCap = (e.target.value as DvrQualityCap | '') || undefined;
                    updateModel(openedModel.id, { dvrQualityCap: nextCap });
                    notify(
                      nextCap
                        ? `@${openedModel.username} DVR cap set to ${nextCap === 'source' ? 'Source' : nextCap}`
                        : `@${openedModel.username} DVR cap reset to global (${globalCap})`,
                      'info'
                    );
                  }}
                  title="Per-model DVR recording quality cap override"
                  className="studio-input !w-auto text-xs !py-1.5 cursor-pointer"
                >
                  <option value="">Cap: Global ({globalCap})</option>
                  <option value="source">Cap: Source</option>
                  <option value="1080p">Cap: 1080p</option>
                  <option value="720p">Cap: 720p</option>
                  <option value="480p">Cap: 480p</option>
                </select>
              </>
            );
          })()}

          <button
            type="button"
            onClick={() =>
              void desktopBridge.openVaultFolder(openedBucket?.username || undefined)
            }
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
          </button>

          {!openedBucket && desktopBridge.isElectron() && (
            <button
              type="button"
              disabled={hygieneBusy}
              onClick={async () => {
                setHygieneBusy(true);
                try {
                  await runVaultHygieneSweep();
                  await loadVault();
                } finally {
                  setHygieneBusy(false);
                }
              }}
              title="Clean orphan .meta.json sidecars, orphan .strip.jpg storyboards, and stale (>=7d) staging .ts files"
              className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{hygieneBusy ? 'Sweeping...' : 'Hygiene'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDvrSettings}
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-indigo-200 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Rules</span>
          </button>

          <button
            type="button"
            onClick={() => void loadVault()}
            title="Rescan Vault"
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Dismissible Low-Storage Cloud Backup Reminder Banner */}
      {showBackupBanner && (
        <div
          className={`rounded-2xl px-4 py-2.5 border flex flex-wrap items-center justify-between gap-3 ${
            storageHealth.isCritical
              ? 'bg-rose-950/50 border-rose-400/50 text-rose-100'
              : 'bg-amber-950/45 border-amber-400/45 text-amber-100'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                storageHealth.isCritical ? 'text-rose-400' : 'text-amber-400'
              }`}
            />
            <div className="text-xs leading-snug">
              <span className="font-semibold">
                {storageHealth.isCritical ? 'Critical Vault Storage' : 'Low Vault Storage'} (
                {storageHealth.lowestRemainingPct !== null
                  ? `${storageHealth.lowestRemainingPct}% left`
                  : '≤10% left'}
                ):
              </span>{' '}
              <span className="text-slate-200">
                {storageHealth.triggerSource === 'vault_cap' && storageHealth.capBytes > 0
                  ? `${formatBytes(storageHealth.capRemainingBytes)} headroom left under ${maxVaultGb} GB cap.`
                  : `${formatBytes(freeBytes)} free on drive.`}
              </span>{' '}
              <span className="text-slate-300">
                {purgeUnbackedStats.count > 0
                  ? `${purgeUnbackedStats.count} unbacked unstarred video${purgeUnbackedStats.count === 1 ? '' : 's'} (${formatBytes(purgeUnbackedStats.bytes)}) ready to back up to cloud & link as External VOD before auto-purge.`
                  : 'All old unstarred videos are already marked backed up!'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setOpenedUsername(null);
                setSearchQuery('');
                onClearInitialModel?.();
                setDirectoryTab('purge_queue');
              }}
              className="px-3 py-1 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-black flex items-center gap-1"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Review Purge Queue ({purgeQueueAll.length})</span>
            </button>
            <button
              type="button"
              onClick={() => snoozeBackupReminder()}
              className="px-2.5 py-1 rounded-lg text-xs bg-white/10 hover:bg-white/15 text-slate-200 flex items-center gap-1"
            >
              <Clock className="w-3 h-3" />
              <span>Snooze {storageHealth.snoozeHours}h</span>
            </button>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              title="Dismiss for this session"
              className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Live A/V Sync Finalization & .ts -> .mp4 Remux Progress Banner */}
      {(dvrStatus?.finalizingTasks?.length ?? 0) > 0 && (
        <div className="rounded-2xl px-4 py-2.5 border border-amber-400/35 bg-amber-500/[0.08] space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-amber-100">
            <span className="flex items-center gap-1.5">
              <Film className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
              Finalizing A/V Sync &amp; Remuxing ({dvrStatus?.finalizingTasks?.length})
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {dvrStatus?.finalizingTasks?.map((task) => {
              const phaseLabel =
                task.phase === 'probing'
                  ? 'Probing PTS'
                  : task.phase === 'remuxing'
                    ? 'A/V Sync Remux'
                    : task.phase === 'transcoding'
                      ? 'A/V Sync Re-encode'
                      : 'Storyboard';
              return (
                <div
                  key={task.id}
                  className="p-2 rounded-xl bg-black/30 border border-amber-400/20 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-white truncate">
                      @{task.username} · {phaseLabel}
                    </span>
                    <span className="font-mono text-amber-200 shrink-0">
                      {task.progressPct > 0 ? `${Math.round(task.progressPct)}%` : 'Working'}
                      {task.speedText ? ` · ${task.speedText}` : ''}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-black/45 overflow-hidden">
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
          </div>
        </div>
      )}

      {/* VIEW A: Model-Directory Grid or Purge Queue Review Tab */}
      {!openedUsername && (
        <>
          <div className="px-3 py-2 rounded-2xl border liquid-bar flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
            <div className="flex flex-wrap xl:flex-nowrap items-center gap-1.5 min-w-0">
              {/* Compact Directory Mode Switch: Models vs Purge Queue */}
              <SlidingPillTrack
                activeKey={`${directoryTab}:${filteredDirectoryBuckets.length}:${purgeQueueAll.length}`}
                className="flex items-center gap-1 p-0.5 rounded-xl bg-black/45 border border-white/10 shrink-0"
                pillClassName={`rounded-lg ${directoryTab === 'purge_queue' ? 'bg-amber-500' : 'bg-indigo-600'}`}
              >
                <button
                  type="button"
                  data-pill-active={directoryTab === 'models' ? 'true' : undefined}
                  onClick={() => setDirectoryTab('models')}
                  className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    directoryTab === 'models'
                      ? 'text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Models ({filteredDirectoryBuckets.length})
                </button>
                <button
                  type="button"
                  data-pill-active={directoryTab === 'purge_queue' ? 'true' : undefined}
                  onClick={() => setDirectoryTab('purge_queue')}
                  title="Review unstarred videos in oldest-first auto-purge order (excludes starred videos & snapshots)"
                  className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
                    directoryTab === 'purge_queue'
                      ? 'text-black'
                      : storageHealth.isWarning
                        ? 'text-amber-300 hover:bg-amber-500/15'
                        : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>Purge Queue ({purgeQueueAll.length})</span>
                </button>
              </SlidingPillTrack>

              <div className="relative shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    directoryTab === 'purge_queue'
                      ? 'Filter @model or file...'
                      : 'Find model...'
                  }
                  className="studio-input text-xs pl-8 py-1.5 w-36 xl:w-40"
                />
              </div>

              {directoryTab === 'models' ? (
                <>
                  <select
                    value={selectedTierId}
                    onChange={(e) => setSelectedTierId(e.target.value)}
                    className="studio-input !w-auto text-xs !py-1.5 cursor-pointer shrink-0"
                  >
                    <option value="all">All Tiers</option>
                    <option value="inbox">{data.inbox.name}</option>
                    {data.tiers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap shrink-0">
                    <input
                      type="checkbox"
                      checked={onlyWithMedia}
                      onChange={(e) => setOnlyWithMedia(e.target.checked)}
                      className="rounded border-white/20 bg-black/40 accent-indigo-500"
                    />
                    <span>Only models with saved media</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-300 cursor-pointer whitespace-nowrap shrink-0">
                    <input
                      type="checkbox"
                      checked={onlyInRecyclingBin}
                      onChange={(e) => setOnlyInRecyclingBin(e.target.checked)}
                      className="rounded border-white/20 bg-black/40 accent-rose-500"
                    />
                    <span>Only models in recycling bin</span>
                  </label>
                </>
              ) : (
                <SlidingPillTrack
                  activeKey={`${purgeFilter}:${purgeQueueAll.length}:${purgeUnbackedStats.count}`}
                  className="flex items-center gap-1 p-0.5 rounded-xl bg-black/35 border border-white/10"
                  pillClassName="rounded-lg bg-indigo-500/30 border border-indigo-400/50"
                >
                  {(
                    [
                      { id: 'all', label: `All Unstarred (${purgeQueueAll.length})` },
                      { id: 'unbacked', label: `Not Backed Up (${purgeUnbackedStats.count})` },
                      {
                        id: 'backed_up',
                        label: `Backed Up (${purgeQueueAll.length - purgeUnbackedStats.count})`,
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-pill-active={purgeFilter === opt.id ? 'true' : undefined}
                      onClick={() => setPurgeFilter(opt.id)}
                      className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-medium border border-transparent transition-colors ${
                        purgeFilter === opt.id
                          ? 'text-indigo-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </SlidingPillTrack>
              )}
            </div>

            {directoryTab === 'models' ? (
              <SlidingPillTrack
                activeKey={sortBy}
                className="flex items-center gap-1 p-0.5 rounded-xl bg-black/35 border border-white/10 flex-wrap xl:flex-nowrap shrink-0"
                pillClassName="rounded-lg bg-indigo-500/25 border border-indigo-400/45 shadow-sm"
              >
                {(
                  [
                    { id: 'latest', label: 'Latest Capture' },
                    { id: 'dvr', label: 'DVR' },
                    { id: 'size', label: 'Storage Size' },
                    { id: 'recordings', label: 'Most Videos' },
                    { id: 'name', label: 'Name A–Z' },
                  ] as Array<{ id: DirectorySortBy; label: string }>
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-pill-active={sortBy === s.id ? 'true' : undefined}
                    onClick={() => setSortBy(s.id)}
                    className={`relative z-10 px-2 py-1 rounded-lg text-[11px] font-medium border border-transparent whitespace-nowrap transition-colors ${
                      sortBy === s.id
                        ? 'text-indigo-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </SlidingPillTrack>
            ) : (
              <div className="text-[11px] text-slate-400">
                Smart auto-purge: Cloud-Backed Full → Unbacked Full → Cloud-Backed Clips → Unbacked Clips (oldest first) · Starred, snapshots &amp; newest {globalProtectQuota}/model quota excluded
              </div>
            )}
          </div>

          <div key={directoryTab} className="flex-1 overflow-y-auto pr-1 animate-panel-enter">
            {directoryTab === 'purge_queue' ? (
              purgeQueueFiltered.length === 0 ? (
                <div className="h-72 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400/60 mb-3" />
                  <h3 className="text-sm font-semibold text-white mb-1">
                    No unstarred recordings in this filter
                  </h3>
                  <p className="text-xs text-slate-400 max-w-md">
                    Unstarred recordings and clips appear here oldest-first so you can back them up to cloud and link them as External VOD before auto-purge clears disk space.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 pb-4">
                  {purgeQueueFiltered.map((item) => {
                    const rank = purgeQueueAll.findIndex((x) => x.filePath === item.filePath) + 1;
                    return (
                      <div
                        key={item.filePath}
                        className="liquid-card rounded-2xl px-4 py-3 border border-white/10 hover:border-white/20 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border shrink-0 ${
                              rank <= 5
                                ? 'bg-rose-950/85 text-rose-200 border-rose-400/50'
                                : 'bg-white/5 text-slate-300 border-white/10'
                            }`}
                            title="Order in which auto-purge deletes unstarred files when disk cap is reached"
                          >
                            #{rank} {rank === 1 ? 'Next' : ''}
                          </span>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => handleOpenModelVault(item.username)}
                                className="text-xs font-bold text-indigo-300 hover:text-indigo-200"
                              >
                                @{item.username}
                              </button>
                              <button
                                type="button"
                                onClick={() => openVideoPlayer(item)}
                                className="text-xs font-semibold text-white hover:text-indigo-300 truncate max-w-xs text-left"
                              >
                                {item.fileName}
                              </button>
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-white/5 border border-white/10 text-slate-300">
                                {item.isClip ? 'Clip' : 'Recording'}
                              </span>
                              {item.backedUpToCloud ? (
                                <span
                                  title={item.backedUpUrl || 'Marked backed up to cloud'}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-950/85 text-emerald-200 border border-emerald-400/50"
                                >
                                  <CheckCircle2 className="w-3 h-3 text-emerald-300" /> Backed Up
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-950/85 text-amber-200 border border-amber-400/50">
                                  Not Backed Up
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-2 flex-wrap">
                              <span>{formatBytes(item.sizeBytes)}</span>
                              {item.durationSec > 0 && <span>· {formatDuration(item.durationSec)}</span>}
                              <span>· {new Date(item.createdAt).toLocaleString()}</span>
                              {item.backedUpUrl && (
                                <span className="text-cyan-300/80 truncate max-w-[260px]">
                                  · {item.backedUpUrl}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openVideoPlayer(item)}
                            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1"
                          >
                            <Play className="w-3 h-3 text-indigo-300" /> Play
                          </button>
                          <button
                            type="button"
                            onClick={() => void desktopBridge.showVaultItemInFolder(item.filePath)}
                            title="Reveal video file in Explorer to upload to cloud"
                            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1"
                          >
                            <FolderOpen className="w-3 h-3 text-amber-300" /> Open Folder
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenLinkCloudVod(item)}
                            title="Save uploaded cloud link into model's External VOD & mark Backed Up (keeps local file until purge)"
                            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-cyan-200 flex items-center gap-1"
                          >
                            <Link2 className="w-3 h-3" /> Link Cloud VOD
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleCloudBackupFlag(item, !item.backedUpToCloud)
                            }
                            title={
                              item.backedUpToCloud
                                ? 'Unmark backed up status'
                                : 'Mark as backed up to cloud manually'
                            }
                            className={`px-2 py-1 rounded-lg text-xs border transition-colors ${
                              item.backedUpToCloud
                                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/25'
                                : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                            }`}
                          >
                            {item.backedUpToCloud ? '✓ Saved' : 'Mark Backed Up'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleRecordingStar(item)}
                            title="Star to protect permanently from auto-purge"
                            className="px-2 py-1 rounded-lg text-xs bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 flex items-center gap-1"
                          >
                            <Star className="w-3 h-3" /> Star
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : vaultData === null && loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 pb-4">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="liquid-card rounded-2xl overflow-hidden border border-white/10 flex flex-col animate-pulse"
                  >
                    <div className="aspect-video bg-white/[0.04]" />
                    <div className="p-3 space-y-2">
                      <div className="h-3.5 w-2/3 rounded bg-white/[0.07]" />
                      <div className="h-3 w-1/2 rounded bg-white/[0.05]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredDirectoryBuckets.length === 0 ? (
              <div className="h-72 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                <Film className="w-10 h-10 text-indigo-400/50 mb-3" />
                <h3 className="text-sm font-semibold text-white mb-1">
                  No matching model folders found
                </h3>
                <p className="text-xs text-slate-400 max-w-md mb-4">
                  Each model&apos;s recordings, highlight clips, and automatic snapshots are organized cleanly inside her own folder card here.
                </p>
              </div>
            ) : (
              <>
              <div ref={vaultDirRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 pb-4">
                {filteredDirectoryBuckets.slice(0, dirChunked.limit).map((bucket, idx) => {
                  const activeRec = activeRecordingsByUsername[bucket.username];
                  const isLive = Boolean(liveRoomsByUsername[bucket.username]);
                  const totalItems =
                    bucket.recordingsCount + bucket.clipsCount + bucket.snapshotsCount;

                  return (
                    <div
                      key={bucket.username}
                      data-flip-id={bucket.username}
                      style={idx < 12 ? { animationDelay: `${idx * 16}ms` } : undefined}
                      className={`animate-card-enter liquid-card rounded-2xl overflow-hidden border transition-[border-color,opacity,box-shadow] group flex flex-col ${
                        activeRec
                          ? 'border-rose-400/60 ring-1 ring-rose-400/35 shadow-[0_0_18px_rgba(244,63,94,0.2)]'
                          : 'border-white/12 hover:border-indigo-400/50'
                      }`}
                    >
                      {/* Big Hero Avatar Thumbnail matching Card Style */}
                      <div
                        onClick={() => handleOpenModelVault(bucket.username)}
                        onMouseMove={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          if (rect.width <= 0) return;
                          const ratio = Math.min(
                            0.99,
                            Math.max(0, (e.clientX - rect.left) / rect.width)
                          );
                          setDirScrubHover({ username: bucket.username, ratio });
                        }}
                        onMouseLeave={() =>
                          setDirScrubHover((prev) =>
                            prev?.username === bucket.username ? null : prev
                          )
                        }
                        className="relative aspect-video bg-black/60 cursor-pointer overflow-hidden"
                      >
                        {bucket.heroThumbnail ? (
                          <img
                            src={bucket.heroThumbnail}
                            alt={bucket.username}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        ) : (
                          <div
                            className={`w-full h-full bg-gradient-to-br ${getAvatarGradient(
                              bucket.username
                            )} flex items-center justify-center`}
                          >
                            <span className="text-3xl font-bold tracking-wider text-white/80">
                              {getInitials(bucket.displayName || bucket.username)}
                            </span>
                          </div>
                        )}

                        {(() => {
                          const scrub = vaultScrubByUser.get(
                            bucket.username.toLowerCase()
                          );
                          if (!scrub) return null;
                          return (
                            <StoryboardHoverOverlay
                              storyboardUrl={scrub.storyboardUrl}
                              snapshotUrls={scrub.snapshotUrls}
                              hoverRatio={
                                dirScrubHover?.username === bucket.username
                                  ? dirScrubHover.ratio
                                  : null
                              }
                            />
                          );
                        })()}

                        {/* Top-Left Overlay Badges */}
                        <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/70 text-white border border-white/15 backdrop-blur-md">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: bucket.tierColor }}
                            />
                            {bucket.tierName}
                          </span>

                          {activeRec && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600/90 text-white border border-rose-300/60 shadow animate-pulse">
                              ● REC {Math.floor(activeRec.durationSec / 60)}m
                            </span>
                          )}

                          {!activeRec && isLive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/85 text-white shadow">
                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                              LIVE
                            </span>
                          )}

                          {bucket.isRecycled && (
                            <span
                              title="Currently in Recycling Bin — Vault media remains preserved until permanently purged"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-600/85 text-white border border-rose-300/45 shadow"
                            >
                              IN BIN
                            </span>
                          )}

                          {bucket.thumbnailPinned && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-black/65 text-emerald-300 border border-emerald-400/35 backdrop-blur-md">
                              <Lock className="w-2.5 h-2.5" /> PINNED
                            </span>
                          )}

                          {(() => {
                            const m = modelMap.get(bucket.username);
                            if (!m?.geoProxyFallback) return null;
                            return (
                              <span
                                title={
                                  m.lastWorkingProxyRegion
                                    ? `Proxy Module Enabled (${m.lastWorkingProxyRegion})`
                                    : 'Proxy Module Geo-Block Fallback Enabled'
                                }
                                className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-orange-950/90 text-orange-200 border border-orange-400/60 backdrop-blur-md"
                              >
                                <Globe className="w-2.5 h-2.5 text-orange-300" />
                              </span>
                            );
                          })()}

                          {modelMap.get(bucket.username)?.dvrQualityCap && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-mono font-semibold bg-black/70 text-indigo-200 border border-indigo-400/40 backdrop-blur-md">
                              {modelMap.get(bucket.username)?.dvrQualityCap === 'source'
                                ? 'Source'
                                : modelMap.get(bucket.username)?.dvrQualityCap}
                            </span>
                          )}

                          {(() => {
                            const m = modelMap.get(bucket.username);
                            const customQ = m?.minProtectedRecordings;
                            const effectiveQ = customQ ?? globalProtectQuota;
                            if (effectiveQ <= 0 && customQ === undefined) return null;
                            return (
                              <span
                                title={
                                  customQ !== undefined
                                    ? `Custom auto-purge protection quota: ${effectiveQ} unstarred recording(s)`
                                    : `Global auto-purge protection quota: ${effectiveQ} unstarred recording(s)`
                                }
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-mono font-semibold backdrop-blur-md border ${
                                  customQ !== undefined
                                    ? 'bg-emerald-950/80 text-emerald-200 border-emerald-400/50'
                                    : 'bg-black/65 text-emerald-300/90 border-emerald-400/30'
                                }`}
                              >
                                <ShieldCheck className="w-2.5 h-2.5" /> {effectiveQ}
                              </span>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Footer: Name + Size + Media Counts + Latest Timestamp + Action */}
                      <div className="p-3 gap-2.5 flex flex-col">
                        <div className="flex items-baseline justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenModelVault(bucket.username)}
                            className="text-sm font-bold text-white hover:text-indigo-300 truncate text-left"
                          >
                            @{bucket.username}
                          </button>
                          <span className="text-xs font-mono font-semibold text-slate-300 shrink-0">
                            {formatBytes(bucket.totalBytes)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                          <span className="truncate">
                            {bucket.recordingsCount} Rec · {bucket.clipsCount} Clips ·{' '}
                            {bucket.snapshotsCount} Snaps
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {bucket.latestCaptureIso
                              ? formatRelativeAge(bucket.latestCaptureIso)
                              : 'No captures'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => handleOpenModelVault(bucket.username)}
                            className="flex-1 py-1.5 px-3 rounded-xl text-xs font-semibold bg-white/[0.08] hover:bg-indigo-500/25 border border-white/15 hover:border-indigo-400/50 text-white transition-all flex items-center justify-center gap-1.5"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-indigo-300" />
                            <span>
                              {totalItems > 0
                                ? `Media (${totalItems})`
                                : 'Open'}
                            </span>
                          </button>

                          {onOpenModelCaseFile && modelMap.has(bucket.username) && (
                            <button
                              type="button"
                              onClick={() => onOpenModelCaseFile(bucket.username)}
                              title="Open Full Model Case File & Telemetry"
                              className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-slate-300 hover:text-cyan-300 transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {dirChunked.hasMore && (
                <div ref={dirChunked.sentinelRef} className="flex justify-center pt-2 pb-4">
                  <button
                    type="button"
                    onClick={dirChunked.showAll}
                    className="px-4 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 transition-colors"
                  >
                    Show all remaining ({filteredDirectoryBuckets.length - dirChunked.limit} more)
                  </button>
                </div>
              )}
              </>
            )}
          </div>
        </>
      )}

      {/* VIEW B EMPTY FALLBACK: Missing / deleted model folder */}
      {openedUsername && !openedBucket && (
        <div className="h-72 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
          <FolderOpen className="w-10 h-10 text-slate-500 mb-3" />
          <h3 className="text-sm font-semibold text-white mb-1">
            No Vault media found for @{openedUsername}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mb-4">
            This model has no local recordings, clips, or snapshots in Vault and is not currently in your watchlist.
          </p>
          <button
            type="button"
            onClick={handleBackToDirectory}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            Back to All Vault Models
          </button>
        </div>
      )}

      {/* VIEW B: Dedicated Per-Model Media Menu (3 small internal tabs: Recordings | Clips | Snapshots) */}
      {openedUsername && openedBucket && (
        <>
          {/* Compact Internal Tab Bar + Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Internal Tab Switcher */}
            <SlidingPillTrack
              activeKey={`${internalTab}:${openedBucket.recordingsCount}:${openedBucket.clipsCount}:${openedBucket.snapshotsCount}:${openedBucket.externalCount}`}
              className="flex items-center gap-1 p-1 rounded-2xl bg-black/40 border border-white/10"
              pillClassName={`rounded-xl shadow border ${
                internalTab === 'clips'
                  ? 'bg-amber-500/20 border-amber-400/45'
                  : internalTab === 'snapshots'
                    ? 'bg-emerald-500/20 border-emerald-400/45'
                    : internalTab === 'external'
                      ? 'bg-cyan-500/20 border-cyan-400/45'
                      : 'bg-indigo-500/25 border-indigo-400/45'
              }`}
            >
              <button
                type="button"
                data-pill-active={internalTab === 'recordings' ? 'true' : undefined}
                onClick={() => {
                  setInternalTab('recordings');
                  setRecSubFilter('all');
                }}
                className={`relative z-10 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-transparent transition-colors ${
                  internalTab === 'recordings'
                    ? 'text-indigo-100'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Recordings ({openedBucket.recordingsCount})</span>
              </button>
              <button
                type="button"
                data-pill-active={internalTab === 'clips' ? 'true' : undefined}
                onClick={() => {
                  setInternalTab('clips');
                  setRecSubFilter('all');
                }}
                className={`relative z-10 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-transparent transition-colors ${
                  internalTab === 'clips'
                    ? 'text-amber-100'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Clips ({openedBucket.clipsCount})</span>
              </button>
              <button
                type="button"
                data-pill-active={internalTab === 'snapshots' ? 'true' : undefined}
                onClick={() => setInternalTab('snapshots')}
                className={`relative z-10 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-transparent transition-colors ${
                  internalTab === 'snapshots'
                    ? 'text-emerald-100'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Snapshots ({openedBucket.snapshotsCount})</span>
              </button>
              <button
                type="button"
                data-pill-active={internalTab === 'external' ? 'true' : undefined}
                onClick={() => setInternalTab('external')}
                className={`relative z-10 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-transparent transition-colors ${
                  internalTab === 'external'
                    ? 'text-cyan-100'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>External VOD ({openedBucket.externalCount})</span>
              </button>
            </SlidingPillTrack>

            <div className="flex flex-wrap items-center gap-2">
              {(internalTab === 'recordings' || internalTab === 'clips') && (
                <SlidingPillTrack
                  activeKey={`${recSubFilter}:${internalTab}`}
                  className="flex items-center gap-1 p-0.5 rounded-xl bg-black/35 border border-white/10"
                  pillClassName="rounded-lg bg-indigo-500/25 border border-indigo-400/45"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'starred', label: '★ Starred' },
                      ...(internalTab === 'recordings'
                        ? [{ id: 'recovered' as const, label: '⚡ Recovered' }]
                        : []),
                    ] as Array<{ id: RecordingSubFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      data-pill-active={recSubFilter === f.id ? 'true' : undefined}
                      onClick={() => setRecSubFilter(f.id)}
                      className={`relative z-10 px-2.5 py-1 rounded-lg text-xs font-medium border border-transparent transition-colors ${
                        recSubFilter === f.id
                          ? 'text-indigo-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </SlidingPillTrack>
              )}

              {(internalTab === 'recordings' || internalTab === 'clips') && (
                <select
                  value={recSortBy}
                  onChange={(e) => setRecSortBy(e.target.value as RecListSortBy)}
                  title="Sort recordings & clips"
                  className="studio-input !w-auto text-xs !py-1 cursor-pointer"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="oldest">Sort: Oldest</option>
                  <option value="longest">Sort: Longest</option>
                  <option value="shortest">Sort: Shortest</option>
                  <option value="largest">Sort: Largest</option>
                  <option value="smallest">Sort: Smallest</option>
                  <option value="chapters">Sort: Most Chapters</option>
                  <option value="unbacked">Sort: Unbacked First</option>
                </select>
              )}

              {internalTab === 'snapshots' && (
                <select
                  value={snapSortBy}
                  onChange={(e) => setSnapSortBy(e.target.value as SnapListSortBy)}
                  title="Sort snapshots"
                  className="studio-input !w-auto text-xs !py-1 cursor-pointer"
                >
                  <option value="pinned_first">Sort: Pinned &amp; Starred First</option>
                  <option value="newest">Sort: Newest</option>
                  <option value="oldest">Sort: Oldest</option>
                </select>
              )}

              {internalTab === 'external' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'mega' as const, label: 'Show Mega Embed Only' },
                      { id: 'local' as const, label: 'Show Local File Only' },
                      { id: 'web' as const, label: 'Show Web Only' },
                    ]
                  ).map((opt) => (
                    <label
                      key={opt.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11px] cursor-pointer transition-colors ${
                        vodSourceFilter === opt.id
                          ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-100 font-medium'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={vodSourceFilter === opt.id}
                        onChange={(e) =>
                          setVodSourceFilter(e.target.checked ? opt.id : 'all')
                        }
                        className="rounded border-white/20 bg-black/40 accent-cyan-500"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}

                  <select
                    value={vodSortBy}
                    onChange={(e) => setVodSortBy(e.target.value as VodListSortBy)}
                    title="Sort External VODs"
                    className="studio-input !w-auto text-xs !py-1 cursor-pointer"
                  >
                    <option value="recent_added">Sort: Recently Added</option>
                    <option value="source_type">Sort: Source Type</option>
                    <option value="chapters">Sort: Most Chapters</option>
                    <option value="alpha">Sort: A–Z</option>
                  </select>
                </div>
              )}

              {internalTab === 'snapshots' &&
                modelMap.get(openedBucket.username)?.thumbnailPinned && (
                  <button
                    type="button"
                    onClick={() => void handleUnpinModel(openedBucket.username)}
                    className="px-2.5 py-1 rounded-xl text-xs bg-amber-500/15 text-amber-200 border border-amber-400/35 hover:bg-amber-500/25 flex items-center gap-1.5"
                  >
                    <PinOff className="w-3.5 h-3.5" /> Unpin Primary (Resume Auto)
                  </button>
                )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter filename or chapters..."
                  className="studio-input text-xs pl-8 py-1.5 w-48"
                />
              </div>

              {(internalTab === 'recordings' ||
                internalTab === 'clips' ||
                internalTab === 'snapshots') && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setBatchMode((v) => !v);
                      setSelectedPaths([]);
                    }}
                    className={`px-2.5 py-1 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                      batchMode
                        ? 'bg-indigo-600 border-indigo-400 text-white'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                    }`}
                  >
                    {batchMode ? (
                      <CheckSquare className="w-3.5 h-3.5" />
                    ) : (
                      <Square className="w-3.5 h-3.5" />
                    )}
                    {batchMode ? 'Done Selecting' : 'Select'}
                  </button>
                </>
              )}
            </div>
          </div>

          {batchMode &&
            (internalTab === 'recordings' ||
              internalTab === 'clips' ||
              internalTab === 'snapshots') && (() => {
              const activeItems =
                internalTab === 'recordings'
                  ? openedModelFullRecordings
                  : internalTab === 'clips'
                    ? openedModelClips
                    : openedModelSnapshots;
              const isRecTab = internalTab !== 'snapshots';
              const unstarredPaths = activeItems
                .filter((it) => !it.isStarred && !(internalTab === 'snapshots' && 'isPrimary' in it && it.isPrimary))
                .map((it) => it.filePath);
              return (
                <div className="animate-batch-bar-in fixed bottom-5 left-1/2 z-40 max-w-[92vw] px-4 py-2.5 rounded-2xl bg-[#101424]/95 backdrop-blur-xl border border-indigo-400/45 shadow-[0_20px_50px_rgba(0,0,0,0.7)] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-indigo-200">
                      {selectedPaths.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedPaths(activeItems.map((it) => it.filePath))}
                      disabled={batchBusy || activeItems.length === 0}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/10 hover:bg-white/15 text-white border border-white/10 disabled:opacity-40"
                    >
                      Select All ({activeItems.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPaths([])}
                      disabled={batchBusy || selectedPaths.length === 0}
                      className="px-2 py-1 rounded-lg text-[11px] bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 disabled:opacity-40"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={batchBusy || selectedPaths.length === 0}
                      onClick={() => void handleBatchStar(true, isRecTab ? 'recording' : 'snapshot')}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 disabled:opacity-40 flex items-center gap-1"
                    >
                      <Star className="w-3 h-3" /> Star
                    </button>
                    <button
                      type="button"
                      disabled={batchBusy || selectedPaths.length === 0}
                      onClick={() => void handleBatchStar(false, isRecTab ? 'recording' : 'snapshot')}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 disabled:opacity-40"
                    >
                      Unstar
                    </button>
                    <button
                      type="button"
                      disabled={batchBusy || selectedPaths.length === 0}
                      onClick={() =>
                        void handleBatchDelete(
                          selectedPaths,
                          isRecTab ? 'selected video(s)' : 'selected snapshot(s)'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-600/80 hover:bg-rose-500 text-white border border-rose-400/50 disabled:opacity-40 flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> Delete Selected ({selectedPaths.length})
                    </button>
                    <button
                      type="button"
                      disabled={batchBusy || unstarredPaths.length === 0}
                      onClick={() =>
                        void handleBatchDelete(
                          unstarredPaths,
                          isRecTab ? 'unstarred video(s)' : 'unstarred non-primary snapshot(s)'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/35 disabled:opacity-40"
                    >
                      Delete Unstarred ({unstarredPaths.length})
                    </button>
                  </div>
                </div>
              );
            })()}

          {/* Internal Tab Content */}
          <div
            key={`${openedBucket.username}-${internalTab}`}
            className="flex-1 overflow-y-auto pr-1 animate-panel-enter"
          >
            {internalTab === 'recordings' && (
              <>
                {openedModelFullRecordings.length === 0 ? (
                  <div className="h-64 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                    <Film className="w-9 h-9 text-indigo-400/50 mb-2.5" />
                    <div className="text-sm font-semibold text-white mb-1">
                      No saved recordings for @{openedBucket.username}
                    </div>
                    <p className="text-xs text-slate-400 max-w-md">
                      Enable Auto-DVR on her Case File or click Record MP4 while watching her stream to populate Recordings.
                    </p>
                  </div>
                ) : (
                  <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 pb-4">
                    {openedModelFullRecordings.slice(0, recChunked.limit).map((item) => (
                      <VideoRecordingCard
                        key={item.filePath}
                        item={item}
                        tierColor={openedBucket.tierColor}
                        isQuotaProtected={protectedQuotaIds.has(item.id)}
                        batchMode={batchMode}
                        selected={selectedPathSet.has(item.filePath)}
                        onToggleSelect={(rec) => toggleSelectedPath(rec.filePath)}
                        onOpenPlayer={openVideoPlayer}
                        onToggleStar={(rec) => void handleToggleRecordingStar(rec)}
                        onRename={handleOpenRename}
                        onDelete={(rec) => void handleDeleteItem(rec.filePath)}
                      />
                    ))}
                  </div>
                  {recChunked.hasMore && (
                    <div ref={recChunked.sentinelRef} className="flex justify-center pt-2 pb-4">
                      <button
                        type="button"
                        onClick={recChunked.showAll}
                        className="px-4 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
                      >
                        Show all remaining ({openedModelFullRecordings.length - recChunked.limit} more)
                      </button>
                    </div>
                  )}
                  </>
                )}
              </>
            )}

            {internalTab === 'clips' && (
              <>
                {openedModelClips.length === 0 ? (
                  <div className="h-64 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                    <Scissors className="w-9 h-9 text-amber-400/50 mb-2.5" />
                    <div className="text-sm font-semibold text-white mb-1">
                      No highlight clips trimmed yet for @{openedBucket.username}
                    </div>
                    <p className="text-xs text-slate-400 max-w-md">
                      Open any full recording and use Trim Highlight Clip ([ In / Out ]) to export lossless MP4 clips here.
                    </p>
                  </div>
                ) : (
                  <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 pb-4">
                    {openedModelClips.slice(0, clipChunked.limit).map((item, clipIdx) => (
                      <div
                        key={item.filePath}
                        className={recentClipPulse && clipIdx === 0 ? 'animate-clip-shimmer rounded-2xl' : ''}
                      >
                        <VideoRecordingCard
                          item={item}
                          tierColor={openedBucket.tierColor}
                          isQuotaProtected={protectedQuotaIds.has(item.id)}
                          batchMode={batchMode}
                          selected={selectedPathSet.has(item.filePath)}
                          onToggleSelect={(rec) => toggleSelectedPath(rec.filePath)}
                          onOpenPlayer={openVideoPlayer}
                          onToggleStar={(rec) => void handleToggleRecordingStar(rec)}
                          onRename={handleOpenRename}
                          onDelete={(rec) => void handleDeleteItem(rec.filePath)}
                        />
                      </div>
                    ))}
                  </div>
                  {clipChunked.hasMore && (
                    <div ref={clipChunked.sentinelRef} className="flex justify-center pt-2 pb-4">
                      <button
                        type="button"
                        onClick={clipChunked.showAll}
                        className="px-4 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
                      >
                        Show all remaining ({openedModelClips.length - clipChunked.limit} more)
                      </button>
                    </div>
                  )}
                  </>
                )}
              </>
            )}

            {internalTab === 'snapshots' && (
              <>
                {openedModelSnapshots.length === 0 ? (
                  <div className="h-64 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                    <ImageIcon className="w-9 h-9 text-emerald-400/50 mb-2.5" />
                    <div className="text-sm font-semibold text-white mb-1">
                      No snapshots captured yet for @{openedBucket.username}
                    </div>
                    <p className="text-xs text-slate-400 max-w-md">
                      Smart Auto-Thumbnailer captures clean stills automatically while she streams online, or press Snap on Live Monitor.
                    </p>
                  </div>
                ) : (
                  <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 pb-4">
                    {openedModelSnapshots.slice(0, snapChunked.limit).map((snap) => {
                      const model = modelMap.get(snap.username.toLowerCase());
                      const isModelPinnedHere = Boolean(
                        model?.thumbnailPinned && snap.isPrimary
                      );
                      const isSnapSelected = selectedPathSet.has(snap.filePath);
                      return (
                        <div
                          key={snap.filePath}
                          className={`liquid-card rounded-xl overflow-hidden border transition-all group flex flex-col ${
                            isSnapSelected
                              ? 'border-indigo-400 ring-2 ring-indigo-400/55 bg-indigo-950/25'
                              : snap.isPrimary
                                ? 'border-emerald-400/60 ring-1 ring-emerald-400/30'
                                : 'border-white/10 hover:border-indigo-400/40'
                          }`}
                        >
                          <div
                            onClick={(e) => {
                              if (batchMode) {
                                toggleSelectedPath(snap.filePath);
                              } else {
                                const r = e.currentTarget.getBoundingClientRect();
                                setLightboxOrigin({
                                  left: r.left,
                                  top: r.top,
                                  width: r.width,
                                  height: r.height,
                                });
                                setLightboxSnap(snap);
                              }
                            }}
                            className="relative aspect-video bg-black/60 cursor-pointer overflow-hidden"
                          >
                            <img
                              src={snap.mediaUrl}
                              alt={snap.username}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              loading="lazy"
                            />
                            {batchMode && (
                              <div className="absolute bottom-1.5 right-1.5 z-10 pointer-events-none">
                                <span
                                  className={`w-5 h-5 rounded-md border flex items-center justify-center shadow ${
                                    isSnapSelected
                                      ? 'bg-indigo-600 border-indigo-300 text-white'
                                      : 'bg-black/75 border-white/35 text-slate-300'
                                  }`}
                                >
                                  {isSnapSelected ? <Check className="w-3.5 h-3.5" /> : null}
                                </span>
                              </div>
                            )}
                            <div className="absolute top-1.5 left-1.5 flex gap-1">
                              {snap.isPrimary && (
                                <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-emerald-500/85 text-white shadow flex items-center gap-0.5">
                                  {isModelPinnedHere ? (
                                    <Lock className="w-2.5 h-2.5" />
                                  ) : (
                                    <Sparkles className="w-2.5 h-2.5" />
                                  )}
                                  PRIMARY
                                </span>
                              )}
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-mono bg-black/70 text-slate-200 border border-white/10 uppercase">
                                {snap.source}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleSnapshotStar(snap);
                              }}
                              className={`absolute top-1.5 right-1.5 p-1 rounded-md border ${
                                snap.isStarred
                                  ? 'bg-amber-500/80 border-amber-300 text-white'
                                  : 'bg-black/60 border-white/15 text-slate-300 opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              <Star
                                className={`w-3 h-3 ${snap.isStarred ? 'fill-white' : ''}`}
                              />
                            </button>
                          </div>

                          <div className="p-2 flex flex-col gap-1.5">
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <span className="text-slate-300 truncate font-mono">
                                {new Date(snap.createdAt).toLocaleDateString()}
                              </span>
                              <span className="text-[9px] text-slate-400 font-mono">
                                {formatBytes(snap.sizeBytes)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              {isModelPinnedHere ? (
                                <button
                                  type="button"
                                  onClick={() => void handleUnpinModel(snap.username)}
                                  className="flex-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-amber-500/20 hover:text-amber-200 flex items-center justify-center gap-1"
                                  title="Locked as primary thumbnail. Click to unpin & resume auto-selection."
                                >
                                  <Unlock className="w-2.5 h-2.5" /> Unpin
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleSetPrimarySnapshot(snap)}
                                  className="flex-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-400/30 hover:bg-indigo-500/30 flex items-center justify-center gap-1"
                                >
                                  <Pin className="w-2.5 h-2.5" /> Set Primary
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleDeleteItem(snap.filePath)}
                                title="Delete snapshot"
                                className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {snapChunked.hasMore && (
                    <div ref={snapChunked.sentinelRef} className="flex justify-center pt-2 pb-4">
                      <button
                        type="button"
                        onClick={snapChunked.showAll}
                        className="px-4 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300"
                      >
                        Show all remaining ({openedModelSnapshots.length - snapChunked.limit} more)
                      </button>
                    </div>
                  )}
                  </>
                )}
              </>
            )}

            {internalTab === 'external' && (() => {
              const openedModel =
                modelMap.get(openedBucket.username) ||
                trashedModelMap.get(openedBucket.username);
              const q = searchQuery.trim().toLowerCase();
              const rawLinks = openedModel?.customLinks ?? [];
              const filteredLinks = rawLinks.filter((lnk) => {
                const isLocal = lnk.sourceType === 'local' || isLocalVodPath(lnk.url);
                const isMega = !isLocal && isMegaVodUrl(lnk.url);
                if (vodSourceFilter === 'local' && !isLocal) return false;
                if (vodSourceFilter === 'mega' && !isMega) return false;
                if (vodSourceFilter === 'web' && (isLocal || isMega)) return false;
                if (!q) return true;
                const hitLabel = lnk.label.toLowerCase().includes(q);
                const hitUrl = lnk.url.toLowerCase().includes(q);
                const hitChapter = (lnk.chapters || []).some(
                  (ch) =>
                    ch.label.toLowerCase().includes(q) ||
                    (ch.description || '').toLowerCase().includes(q)
                );
                return hitLabel || hitUrl || hitChapter;
              });
              const indexed = filteredLinks.map((lnk, origIdx) => ({ lnk, origIdx }));
              const getSourceRank = (lnk: CustomLink) => {
                const isLocal = lnk.sourceType === 'local' || isLocalVodPath(lnk.url);
                if (isLocal) return 0;
                if (isMegaVodUrl(lnk.url)) return 1;
                return 2;
              };
              indexed.sort((a, b) => {
                switch (vodSortBy) {
                  case 'source_type':
                    return (
                      getSourceRank(a.lnk) - getSourceRank(b.lnk) ||
                      (a.lnk.label || a.lnk.url).localeCompare(b.lnk.label || b.lnk.url)
                    );
                  case 'chapters':
                    return (
                      (b.lnk.chapters?.length || 0) - (a.lnk.chapters?.length || 0) ||
                      b.origIdx - a.origIdx
                    );
                  case 'alpha':
                    return (a.lnk.label || a.lnk.url).localeCompare(b.lnk.label || b.lnk.url);
                  case 'recent_added':
                  default:
                    return b.origIdx - a.origIdx;
                }
              });
              const extLinks = indexed.map((item) => item.lnk);
              return (
                <div className="space-y-3 pb-4">
                  {/* Quick Add External VOD (Online URL or Local Computer File) */}
                  {openedModel && (
                    <div className="liquid-card rounded-2xl p-3 border border-white/10 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={newExtLabel}
                        onChange={(e) => setNewExtLabel(e.target.value)}
                        placeholder="Label (optional)"
                        className="w-40 studio-input text-xs py-1.5"
                      />
                      <input
                        type="text"
                        value={newExtUrl}
                        onChange={(e) => setNewExtUrl(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddExternalVodEntry();
                          }
                        }}
                        placeholder="Paste online VOD / mega.nz / <iframe> embed link or local file path"
                        className="flex-1 min-w-[220px] studio-input text-xs py-1.5"
                      />
                      <button
                        type="button"
                        onClick={handleAddExternalVodEntry}
                        disabled={!newExtUrl.trim()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                      {desktopBridge.isElectron() && (
                        <button
                          type="button"
                          onClick={() => void handlePickExternalLocalVod()}
                          title="Attach local video file from computer"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Local File
                        </button>
                      )}
                    </div>
                  )}

                  {extLinks.length === 0 ? (
                    <div className="h-56 flex flex-col items-center justify-center text-center px-6 liquid-card rounded-2xl border border-white/10">
                      <Link2 className="w-9 h-9 text-cyan-400/50 mb-2.5" />
                      <div className="text-sm font-semibold text-white mb-1">
                        No External VOD links for @{openedBucket.username}
                      </div>
                      <p className="text-xs text-slate-400 max-w-md">
                        Add online VOD webpage links (streams directly in WatchPulse without forced download) or attach local video files from your PC.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {extLinks.map((entry) => {
                        const isLocal =
                          entry.sourceType === 'local' || isLocalVodPath(entry.url);
                        const isMega = !isLocal && isMegaVodUrl(entry.url);
                        const activeDl = activeVodDownloadByEntryId.get(entry.id);
                        const thumbUrl = vodThumbs[`${entry.id}:${entry.url}`];
                        return (
                          <div
                            key={entry.id}
                            className="liquid-card rounded-2xl overflow-hidden border border-white/10 hover:border-cyan-400/40 transition-all flex flex-col justify-between group"
                          >
                            {/* 16:9 Pulled External VOD Thumbnail Header */}
                            <div
                              onClick={() =>
                                void handlePlayExternalVod(openedBucket.username, entry)
                              }
                              className="relative aspect-video bg-black/70 cursor-pointer overflow-hidden"
                            >
                              {thumbUrl ? (
                                <img
                                  src={thumbUrl}
                                  alt={entry.label}
                                  loading="lazy"
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                />
                              ) : (
                                <div
                                  className={`w-full h-full flex flex-col items-center justify-center text-slate-500 gap-1.5 ${
                                    isMega
                                      ? 'bg-gradient-to-br from-rose-950/60 via-slate-900 to-black'
                                      : 'bg-gradient-to-br from-slate-900 to-black'
                                  }`}
                                >
                                  {isLocal ? (
                                    <HardDrive className="w-7 h-7 text-emerald-400/60" />
                                  ) : isMega ? (
                                    <Film className="w-7 h-7 text-rose-400/75" />
                                  ) : (
                                    <Globe className="w-7 h-7 text-cyan-400/60" />
                                  )}
                                  <span className="text-[10px] font-mono uppercase tracking-wider">
                                    {isLocal
                                      ? 'Local Video'
                                      : isMega
                                        ? 'Mega.nz Embed'
                                        : 'External VOD'}
                                  </span>
                                </div>
                              )}

                              <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border backdrop-blur-md inline-flex items-center gap-1 ${
                                    isLocal
                                      ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40'
                                      : isMega
                                        ? 'bg-rose-500/25 text-rose-200 border-rose-400/45'
                                        : 'bg-cyan-500/25 text-cyan-200 border-cyan-400/40'
                                  }`}
                                >
                                  {isLocal ? (
                                    <HardDrive className="w-2.5 h-2.5" />
                                  ) : isMega ? (
                                    <Film className="w-2.5 h-2.5" />
                                  ) : (
                                    <Globe className="w-2.5 h-2.5" />
                                  )}
                                  {isLocal ? 'Local' : isMega ? 'Mega Embed' : 'Web'}
                                </span>

                                {openedModel && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      updateModel(openedModel.id, {
                                        customLinks: openedModel.customLinks.filter(
                                          (x) => x.id !== entry.id
                                        ),
                                      });
                                    }}
                                    title="Remove External VOD entry"
                                    className="p-1 rounded-md bg-black/60 text-slate-300 hover:text-rose-300 hover:bg-rose-500/25 border border-white/10 opacity-0 group-hover:opacity-100 transition-opacity"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                <div className="w-10 h-10 rounded-full bg-indigo-600/90 text-white flex items-center justify-center shadow-lg border border-white/25">
                                  <Play className="w-4 h-4 ml-0.5" />
                                </div>
                              </div>
                            </div>

                            <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                              <div className="min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="text-sm font-semibold text-white truncate">
                                    {entry.label || (isLocal ? 'Local Video' : 'External VOD')}
                                  </div>
                                  {(entry.chapters?.length || 0) > 0 && (
                                    <span
                                      title={`${entry.chapters!.length} backed-up chapter(s)${entry.linkedFromFile ? ` from ${entry.linkedFromFile}` : ''}`}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 shrink-0"
                                    >
                                      <Bookmark className="w-2.5 h-2.5" />
                                      {entry.chapters!.length}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                                  {entry.url}
                                </div>
                              </div>

                              {/* Live Background Download Progress Bar */}
                              {activeDl && (
                                <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-400/30 space-y-1">
                                  <div className="flex items-center justify-between text-[10px] font-mono text-cyan-200">
                                    <span>
                                      {activeDl.phase === 'resolving'
                                        ? 'Resolving...'
                                        : activeDl.progressPct > 0
                                          ? `${activeDl.progressPct}%`
                                          : 'Downloading...'}
                                      {' · '}
                                      {(activeDl.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                                      {activeDl.speedText ? ` · ${activeDl.speedText}` : ''}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void cancelBackgroundVodDownload(activeDl.id)}
                                      className="text-rose-300 hover:underline font-sans font-semibold"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-black/50 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full bg-cyan-400 transition-all duration-300 ${
                                        activeDl.progressPct <= 0 ? 'w-1/2 animate-pulse' : ''
                                      }`}
                                      style={
                                        activeDl.progressPct > 0
                                          ? { width: `${Math.min(100, activeDl.progressPct)}%` }
                                          : undefined
                                      }
                                    />
                                  </div>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handlePlayExternalVod(openedBucket.username, entry)
                                  }
                                  className="flex-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white flex items-center justify-center gap-1.5 shadow-sm"
                                >
                                  <Play className="w-3.5 h-3.5" />
                                  <span>Play</span>
                                </button>

                                {!isLocal && !isMega && desktopBridge.isElectron() && (
                                  <button
                                    type="button"
                                    disabled={Boolean(activeDl)}
                                    onClick={() =>
                                      void handleDownloadExternalVod(
                                        openedBucket.username,
                                        entry
                                      )
                                    }
                                    title="Optional: Save stream in background to model's Recordings Vault"
                                    className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-emerald-500/20 border border-white/10 text-slate-200 hover:text-emerald-200 flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <Download
                                      className={`w-3.5 h-3.5 ${activeDl ? 'animate-bounce text-cyan-300' : ''}`}
                                    />
                                    <span>
                                      {activeDl
                                        ? activeDl.progressPct > 0
                                          ? `${activeDl.progressPct}%`
                                          : '...'
                                        : 'Save'}
                                    </span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleLinkChapterDatafile({
                                      username: openedBucket.username,
                                      entry,
                                    })
                                  }
                                  title="Link a .chapters.json or .meta.json datafile to this VOD"
                                  className="p-1.5 rounded-xl bg-white/5 hover:bg-indigo-500/20 border border-white/10 text-slate-300 hover:text-indigo-200"
                                >
                                  <FileUp className="w-3.5 h-3.5" />
                                </button>

                                {(entry.chapters?.length || 0) > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const payload = buildChapterDatafilePayload({
                                        username: openedBucket.username,
                                        title: entry.label || entry.url,
                                        vodUrl: entry.url,
                                        markers: entry.chapters || [],
                                      });
                                      const stem = (entry.label || 'vod')
                                        .replace(/\.[^/.]+$/, '')
                                        .replace(/[^a-zA-Z0-9._-]+/g, '_');
                                      void desktopBridge
                                        .exportVodChaptersJson({
                                          defaultFileName: `${openedBucket.username}_${stem}.chapters.json`,
                                          jsonText: JSON.stringify(payload, null, 2),
                                        })
                                        .then((res) => {
                                          if (!res.canceled && !res.error) {
                                            notify(
                                              `Exported ${payload.markers.length} chapter(s) to datafile.`,
                                              'success'
                                            );
                                          }
                                        });
                                    }}
                                    title="Export chapter datafile (.chapters.json)"
                                    className="p-1.5 rounded-xl bg-white/5 hover:bg-cyan-500/20 border border-white/10 text-slate-300 hover:text-cyan-200"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    isLocal
                                      ? void desktopBridge.revealExternalFile(cleanExternalVodInput(entry.url))
                                      : void desktopBridge.openExternal(entry.url)
                                  }
                                  title={isLocal ? 'Reveal in Explorer' : 'Open in browser'}
                                  className="p-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300"
                                >
                                  {isLocal ? (
                                    <FolderOpen className="w-3.5 h-3.5" />
                                  ) : (
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </>
      )}

      {/* Built-in Clip Timeline, External VOD & Video Player Overlay */}
      {(activeVideo || activeExternalVod) && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-6xl max-h-[92vh] liquid-panel rounded-3xl border border-white/15 overflow-hidden flex flex-col">
            <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ModelAvatar
                  username={(activeVideo?.username || activeExternalVod?.username)!}
                  thumbnail={
                    modelMap.get(
                      (activeVideo?.username || activeExternalVod?.username || '').toLowerCase()
                    )?.thumbnail
                  }
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white">
                      @{activeVideo?.username || activeExternalVod?.username}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 truncate max-w-md">
                      {activeVideo?.fileName || activeExternalVod?.entry.label}
                    </span>
                    {activeVideo && (
                      <button
                        type="button"
                        onClick={() => handleOpenRename(activeVideo)}
                        title={activeVideo.isClip ? 'Rename clip' : 'Rename recording'}
                        className="p-1 rounded-lg bg-white/5 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-200 border border-white/10"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    {activeVideo?.hasAudio && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Audio + Video
                      </span>
                    )}
                    {activeExternalVod && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded border ${
                          activeExternalVod.sourceType !== 'local' &&
                          isMegaVodUrl(activeExternalVod.entry.url)
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                        }`}
                      >
                        {activeExternalVod.sourceType === 'local'
                          ? 'Local File'
                          : isMegaVodUrl(activeExternalVod.entry.url)
                            ? 'Mega Embed'
                            : activeExternalVod.streamType === 'webview'
                              ? 'Embedded Web'
                              : 'Streaming Online VOD'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {(() => {
                  const playerUsername = (
                    activeVideo?.username ||
                    activeExternalVod?.username ||
                    ''
                  ).toLowerCase();
                  const playerModel = modelMap.get(playerUsername);
                  if (!playerModel) return null;
                  const score = playerModel.strikeScore ?? 0;
                  return (
                    <div
                      className={`inline-flex items-center gap-0.5 px-1.5 py-1 rounded-xl border ${
                        playerModel.pendingTierReview
                          ? 'bg-amber-500/15 border-amber-400/45'
                          : 'bg-white/5 border-white/10'
                      }`}
                      title={`Case File strike score: ${score > 0 ? `+${score}` : score}`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          recordModelStrike(playerModel.id, {
                            delta: -1,
                            source: 'vault',
                            reason: 'Weak replay / clip review',
                          })
                        }
                        title="Record -1 Strike from Vault"
                        className="p-1 rounded-lg text-rose-300 hover:bg-rose-500/20"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span
                        className={`text-[11px] font-mono font-bold px-1.5 ${
                          score > 0
                            ? 'text-emerald-300'
                            : score < 0
                              ? 'text-rose-300'
                              : 'text-slate-300'
                        }`}
                      >
                        {score > 0 ? `+${score}` : score}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          recordModelStrike(playerModel.id, {
                            delta: 1,
                            source: 'vault',
                            reason: 'Strong replay / clip review',
                          })
                        }
                        title="Record +1 Strike from Vault"
                        className="p-1 rounded-lg text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })()}

                {activeExternalVod &&
                  activeExternalVod.sourceType === 'online' &&
                  !isMegaVodUrl(activeExternalVod.entry.url) &&
                  desktopBridge.isElectron() &&
                  (() => {
                    const activeDl = activeVodDownloadByEntryId.get(
                      activeExternalVod.entry.id
                    );
                    if (activeDl) {
                      return (
                        <div className="flex items-center gap-2 px-3 py-1 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-xs text-cyan-200">
                          <div className="w-24">
                            <div className="text-[10px] font-mono leading-tight">
                              {activeDl.progressPct > 0
                                ? `${activeDl.progressPct}%`
                                : 'Saving'}{' '}
                              · {(activeDl.downloadedBytes / (1024 * 1024)).toFixed(1)} MB
                            </div>
                            <div className="h-1 w-full rounded-full bg-black/50 overflow-hidden mt-0.5">
                              <div
                                className={`h-full rounded-full bg-cyan-400 ${
                                  activeDl.progressPct <= 0 ? 'w-1/2 animate-pulse' : ''
                                }`}
                                style={
                                  activeDl.progressPct > 0
                                    ? { width: `${Math.min(100, activeDl.progressPct)}%` }
                                    : undefined
                                }
                              />
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void cancelBackgroundVodDownload(activeDl.id)}
                            title="Cancel download"
                            className="p-0.5 rounded hover:bg-rose-500/25 text-slate-300 hover:text-rose-200"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    }
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadExternalVod(
                            activeExternalVod.username,
                            activeExternalVod.entry,
                            activeExternalVod.rawStreamUrl,
                            activeExternalVod.headers
                          )
                        }
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    );
                  })()}

                {activeExternalVod?.streamType === 'webview' && (
                  <button
                    type="button"
                    onClick={() => setVodWebviewMuted((m) => !m)}
                    title={vodWebviewMuted ? 'Unmute Embedded Audio' : 'Mute Embedded Audio'}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                      vodWebviewMuted
                        ? 'bg-amber-500/15 border-amber-400/35 text-amber-200 hover:bg-amber-500/25'
                        : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/25'
                    }`}
                  >
                    {vodWebviewMuted ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Audio On</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCaptureFrameFromPlayer()}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5"
                >
                  <Camera
                    key={`vault-cam-${vaultShutterNonce}`}
                    className={`w-3.5 h-3.5 text-emerald-300 ${
                      vaultShutterNonce > 0 ? 'animate-shutter-bounce' : ''
                    }`}
                  />
                  <span>Snap</span>
                </button>

                {hasNativeVideoPlayer &&
                  (desktopBridge.isElectron() ||
                    (typeof document !== 'undefined' && document.pictureInPictureEnabled)) && (
                  <button
                    type="button"
                    onClick={() => void handleToggleVideoPip()}
                    title="Picture-in-Picture"
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition-colors ${
                      isVideoPipActive
                        ? 'bg-indigo-500/25 border-indigo-400/50 text-indigo-200'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                    }`}
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5 text-cyan-300" />
                    <span>{isVideoPipActive ? 'Exit PiP' : 'PiP'}</span>
                  </button>
                )}

                {activeVideo && (
                  <button
                    type="button"
                    onClick={handleToggleTrimMode}
                    className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 ${
                      trimMode
                        ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                    }`}
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>{trimMode ? 'Done' : 'Trim'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setActiveVideo(null);
                    setActiveExternalVod(null);
                  }}
                  className="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              {activeExternalVod?.resolving ? (
                <div className="h-[46vh] rounded-2xl bg-black/70 border border-white/10 flex flex-col items-center justify-center gap-2.5 text-slate-300">
                  <RefreshCw className="w-7 h-7 text-cyan-400 animate-spin" />
                  <div className="text-sm font-medium">Pulling video stream from link...</div>
                  <div className="text-xs text-slate-400 max-w-md text-center">
                    Resolving playable video source without downloading first.
                  </div>
                </div>
              ) : activeExternalVod?.streamType === 'webview' ? (
                <div className="space-y-2">
                  {activeExternalVod.error && (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-xs text-amber-200 flex items-center justify-between gap-2">
                      <span>{activeExternalVod.error}</span>
                      <button
                        type="button"
                        onClick={() => void desktopBridge.openExternal(activeExternalVod.entry.url)}
                        className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold shrink-0 flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" /> Open Browser
                      </button>
                    </div>
                  )}
                  <div
                    ref={vodWebviewContainerRef}
                    onMouseMove={bumpVaultHud}
                    onMouseLeave={hideVaultHud}
                    className={`relative rounded-2xl overflow-hidden bg-black border border-white/10 ${
                      isVodWebviewFs ? 'w-screen h-screen rounded-none border-0' : 'h-[58vh]'
                    }`}
                  >
                    {desktopBridge.isElectron() ? (
                      <webview
                        key={`${activeExternalVod.entry.id}:${activeExternalVod.streamUrl}`}
                        ref={(node) => {
                          vodWebviewRef.current = node as typeof vodWebviewRef.current;
                        }}
                        src={activeExternalVod.streamUrl}
                        partition="persist:live-preview"
                        className="w-full h-full"
                      />
                    ) : (
                      <iframe
                        key={`${activeExternalVod.entry.id}:${activeExternalVod.streamUrl}`}
                        src={activeExternalVod.streamUrl}
                        title={activeExternalVod.entry.label || 'Embedded VOD'}
                        className="w-full h-full border-0 bg-black"
                        allow="autoplay; fullscreen; encrypted-media"
                      />
                    )}
                    {vaultShutterNonce > 0 && (
                      <div
                        key={`vault-wv-shutter-${vaultShutterNonce}`}
                        aria-hidden="true"
                        className="animate-shutter-flash absolute inset-0 pointer-events-none z-20"
                      />
                    )}
                    <WatchPulsePlayerHud
                      mode="webview"
                      visible={vaultHudVisible}
                      isPlaying={true}
                      muted={vodWebviewMuted}
                      volume={vaultVolume}
                      fitMode={vaultFitMode}
                      isFullscreen={isVodWebviewFs}
                      title={activeExternalVod.entry.label || 'External VOD'}
                      onToggleMute={() => {
                        setVodWebviewMuted((m) => {
                          const next = !m;
                          try {
                            vodWebviewRef.current?.setAudioMuted?.(next);
                          } catch {
                            // ignore
                          }
                          return next;
                        });
                        bumpVaultHud();
                      }}
                      onReload={() => {
                        try {
                          vodWebviewRef.current?.reload?.();
                        } catch {
                          // ignore
                        }
                        bumpVaultHud();
                      }}
                      onSnap={() => void handleCaptureFrameFromPlayer()}
                      onOpenExternal={() => void desktopBridge.openExternal(activeExternalVod.entry.url)}
                      onToggleFullscreen={toggleVodWebviewFs}
                      onUserInteraction={bumpVaultHud}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div
                    ref={vaultPlayerContainerRef}
                    onMouseMove={bumpVaultHud}
                    onMouseLeave={hideVaultHud}
                    className={`relative rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center group ${
                      isVaultPlayerFs ? 'w-screen h-screen rounded-none border-0' : 'max-h-[52vh]'
                    }`}
                  >
                    {vaultShutterNonce > 0 && (
                      <div
                        key={`vault-shutter-${vaultShutterNonce}`}
                        aria-hidden="true"
                        className="animate-shutter-flash absolute inset-0 pointer-events-none z-20 rounded-2xl"
                      />
                    )}
                    <video
                      key={activeVideo?.filePath || activeExternalVod?.entry.id || 'player'}
                      ref={videoRef}
                      src={
                        activeVideo?.mediaUrl ||
                        (activeExternalVod && activeExternalVod.streamType !== 'hls'
                          ? activeExternalVod.streamUrl
                          : undefined)
                      }
                      autoPlay
                      playsInline
                      disablePictureInPicture={false}
                      onClick={() => {
                        const vid = videoRef.current;
                        if (!vid) return;
                        if (vid.paused) void vid.play().catch(() => {});
                        else vid.pause();
                        bumpVaultHud();
                      }}
                      onDoubleClick={() => {
                        toggleVaultPlayerFs();
                        bumpVaultHud();
                      }}
                      className={`w-full cursor-pointer ${
                        isVaultPlayerFs ? 'h-full' : 'max-h-[52vh]'
                      } ${vaultFitMode === 'cover' ? 'object-cover' : 'object-contain'}`}
                      onLoadedMetadata={(e) => {
                        const vid = e.currentTarget;
                        vid.volume = vaultVolume;
                        vid.muted = vaultMuted;
                        vid.playbackRate = playbackRate;
                        const dur = vid.duration;
                        if (resumeSeekAfterRenameRef.current !== null) {
                          const targetSeek = resumeSeekAfterRenameRef.current;
                          resumeSeekAfterRenameRef.current = null;
                          if (Number.isFinite(targetSeek) && targetSeek > 0) {
                            vid.currentTime = Math.min(dur || targetSeek, targetSeek);
                          }
                        }
                        if (Number.isFinite(dur) && dur > 0) {
                          setVideoDuration(dur);
                          setTrimStart((prevStart) => {
                            const clampedStart = Math.max(0, Math.min(prevStart, Math.max(0, dur - 0.5)));
                            setTrimEnd((prevEnd) => {
                              const nextEnd = Math.max(
                                Math.min(dur, clampedStart + 0.5),
                                Math.min(dur, prevEnd || dur)
                              );
                              setTrimEndDraft(formatDuration(nextEnd));
                              return nextEnd;
                            });
                            if (clampedStart !== prevStart) {
                              setTrimStartDraft(formatDuration(clampedStart));
                            }
                            return clampedStart;
                          });
                        }
                      }}
                      onTimeUpdate={(e) => {
                        const t = e.currentTarget.currentTime;
                        setCurrentTime(t);
                        if (
                          trimMode &&
                          loopSelection &&
                          !isScrubbingTrimRef.current &&
                          !e.currentTarget.paused &&
                          trimEnd >= trimStart + 0.5 &&
                          t >= trimEnd
                        ) {
                          e.currentTarget.currentTime = trimStart;
                        }
                      }}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onError={() => {
                        setIsPlaying(false);
                        if (activeExternalVod?.sourceType === 'local') {
                          notify(
                            'Could not decode local video container natively. Use MP4/WebM/MKV or Reveal File.',
                            'error'
                          );
                        } else if (activeExternalVod && activeExternalVod.streamType !== 'webview') {
                          setActiveExternalVod((prev) =>
                            prev && prev.entry.id === activeExternalVod.entry.id
                              ? {
                                  ...prev,
                                  streamUrl: prev.entry.url,
                                  streamType: 'webview',
                                  error: 'Direct video playback failed — switched to embedded page player.',
                                }
                              : prev
                          );
                        } else if (activeVideo) {
                          notify(`Could not play video file: ${activeVideo.fileName}`, 'error');
                        }
                      }}
                    />
                    <WatchPulsePlayerHud
                      mode="vod"
                      visible={vaultHudVisible}
                      isPlaying={isPlaying}
                      muted={vaultMuted}
                      volume={vaultVolume}
                      fitMode={vaultFitMode}
                      isFullscreen={isVaultPlayerFs}
                      title={
                        activeVideo?.fileName || activeExternalVod?.entry.label || 'Vault Video'
                      }
                      currentTime={currentTime}
                      duration={videoDuration}
                      markers={activeVideo?.markers || activeExternalVod?.entry.chapters || []}
                      viewerTimeline={activeViewerTimeline}
                      playbackRate={playbackRate}
                      onTogglePlay={() => {
                        const v = videoRef.current;
                        if (!v) return;
                        if (v.paused) void v.play().catch(() => {});
                        else v.pause();
                        bumpVaultHud();
                      }}
                      onSeekTo={(sec) => {
                        seekTo(sec);
                        bumpVaultHud();
                      }}
                      onSeekBy={(delta) => {
                        seekTo(currentTime + delta);
                        bumpVaultHud();
                      }}
                      onToggleMute={() => {
                        setVaultMuted((prev) => {
                          const next = !prev;
                          if (videoRef.current) videoRef.current.muted = next;
                          return next;
                        });
                        bumpVaultHud();
                      }}
                      onChangeVolume={(nextVol) => {
                        const clamped = setPersistentPlayerVolume(nextVol);
                        setVaultVolume(clamped);
                        const shouldMute = clamped <= 0;
                        setVaultMuted(shouldMute);
                        if (videoRef.current) {
                          videoRef.current.volume = clamped;
                          videoRef.current.muted = shouldMute;
                        }
                        bumpVaultHud();
                      }}
                      onSelectPlaybackRate={(rate) => {
                        setPlaybackRate(rate);
                        if (videoRef.current) videoRef.current.playbackRate = rate;
                        bumpVaultHud();
                      }}
                      onToggleFit={() => {
                        setVaultFitMode((m) => (m === 'contain' ? 'cover' : 'contain'));
                        bumpVaultHud();
                      }}
                      onSnap={() => void handleCaptureFrameFromPlayer()}
                      onTogglePip={
                        hasNativeVideoPlayer &&
                        (desktopBridge.isElectron() ||
                          (typeof document !== 'undefined' && document.pictureInPictureEnabled))
                          ? () => void handleToggleVideoPip()
                          : undefined
                      }
                      isPipActive={isVideoPipActive}
                      onToggleFullscreen={toggleVaultPlayerFs}
                      onUserInteraction={bumpVaultHud}
                    />
                  </div>

                  {/* Transport & Next/Prev Pinned Segment Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const v = videoRef.current;
                          if (!v) return;
                          if (v.paused) void v.play();
                          else v.pause();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1"
                      >
                        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        <span>{isPlaying ? 'Pause' : 'Play'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(currentTime - 5)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> 5s
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(currentTime + 5)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1"
                      >
                        5s <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(currentTime - 1 / 30)}
                        title="Step back 1 frame"
                        className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-slate-300"
                      >
                        -1f
                      </button>
                      <button
                        type="button"
                        onClick={() => seekTo(currentTime + 1 / 30)}
                        title="Step forward 1 frame"
                        className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-slate-300"
                      >
                        +1f
                      </button>

                      {(activeVideo || activeExternalVod) &&
                        sortedActiveMarkers.length > 0 && (
                        <div className="inline-flex items-center gap-1 ml-1 pl-2 border-l border-white/15">
                          <button
                            type="button"
                            onClick={() => jumpToMarker('prev')}
                            title="Jump to previous chapter ([)"
                            className="px-2 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/35 text-xs font-medium text-indigo-200 flex items-center gap-1"
                          >
                            <SkipBack className="w-3 h-3" /> Prev Chapter
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToMarker('next')}
                            title="Jump to next chapter (])"
                            className="px-2 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/35 text-xs font-medium text-indigo-200 flex items-center gap-1"
                          >
                            Next Chapter ({sortedActiveMarkers.length}) <SkipForward className="w-3 h-3" />
                          </button>
                        </div>
                      )}

                      <span className="ml-2 text-xs font-mono text-slate-300">
                        {formatDuration(currentTime)} / {formatDuration(videoDuration)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      {[0.5, 1, 1.25, 1.5, 2, 3].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => {
                            setPlaybackRate(rate);
                            if (videoRef.current) videoRef.current.playbackRate = rate;
                          }}
                          className={`px-2 py-1 rounded-lg text-[11px] font-mono border ${
                            playbackRate === rate
                              ? 'bg-indigo-500/25 border-indigo-400/50 text-indigo-200'
                              : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Smooth Unified Highlight Clip Trimmer (Pinning NOT required) */}
              {activeVideo && trimMode && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/30 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                      <Scissors className="w-3.5 h-3.5" />
                      <span>Clip Trimmer</span>
                      <span className="text-[11px] font-mono text-amber-100/90 px-2 py-0.5 rounded-md bg-black/30 border border-white/10">
                        {formatDuration(trimStart)} → {formatDuration(trimEnd)} ({formatDuration(Math.max(0, trimEnd - trimStart))})
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveTrimRangeAsChapter()}
                        title="Save this [In → Out] selection directly as a named Video Chapter"
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-xs font-medium text-indigo-200 flex items-center gap-1"
                      >
                        <Bookmark className="w-3 h-3" />
                        <span>Save Range as Chapter</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLoopSelection((v) => {
                            const next = !v;
                            if (next && videoRef.current) {
                              videoRef.current.currentTime = trimStart;
                              void videoRef.current.play().catch(() => {});
                            }
                            return next;
                          });
                        }}
                        title="Preview and loop just the trimmed selection"
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 ${
                          loopSelection
                            ? 'bg-amber-500 text-black border-amber-300 font-semibold'
                            : 'bg-black/40 border-white/15 text-slate-200 hover:border-amber-400'
                        }`}
                      >
                        <Repeat className="w-3 h-3" />
                        <span>{loopSelection ? 'Looping Clip' : 'Preview Clip'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Draggable Unified Dual-Handle Timeline */}
                  <UnifiedTrimTimeline
                    duration={Math.max(1, videoDuration || activeVideo?.durationSec || 60)}
                    startSec={trimStart}
                    endSec={trimEnd}
                    currentSec={currentTime}
                    markers={sortedActiveMarkers}
                    viewerTimeline={activeViewerTimeline}
                    onScrubbingChange={(scrubbing) => {
                      isScrubbingTrimRef.current = scrubbing;
                    }}
                    onSeekPlayhead={(sec) => seekTo(sec)}
                    onChangeRange={(nextStart, nextEnd, scrubSec) => {
                      syncTrimRange(nextStart, nextEnd);
                      if (scrubSec !== undefined) seekTo(scrubSec);
                    }}
                  />

                  {/* Precision Start / End Input & Quick Nudge Row */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const s = Math.max(0, Math.min(currentTime, trimEnd - 0.5));
                          syncTrimRange(s, trimEnd);
                        }}
                        className="px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-xs text-white hover:border-amber-400"
                      >
                        Set In
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const s = Math.max(0, trimStart - 1);
                          syncTrimRange(s, trimEnd);
                          seekTo(s);
                        }}
                        className="px-1.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-mono text-slate-300"
                      >
                        -1s
                      </button>
                      <input
                        type="text"
                        value={trimStartDraft}
                        onChange={(e) => {
                          trimStartEditedRef.current = true;
                          setTrimStartDraft(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.currentTarget as HTMLInputElement).blur();
                          }
                        }}
                        onBlur={() => {
                          if (!trimStartEditedRef.current) return;
                          trimStartEditedRef.current = false;
                          const parsed = parseTimeInput(trimStartDraft, trimEnd - 0.5);
                          if (parsed !== null) {
                            syncTrimRange(parsed, trimEnd);
                            seekTo(parsed);
                          } else {
                            setTrimStartDraft(formatDuration(trimStart));
                          }
                        }}
                        className="w-20 studio-input text-xs font-mono text-center py-1"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const s = Math.min(trimEnd - 0.5, trimStart + 1);
                          syncTrimRange(s, trimEnd);
                          seekTo(s);
                        }}
                        className="px-1.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-mono text-slate-300"
                      >
                        +1s
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const eSec = Math.max(trimStart + 0.5, trimEnd - 1);
                          syncTrimRange(trimStart, eSec);
                          seekTo(eSec);
                        }}
                        className="px-1.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-mono text-slate-300"
                      >
                        -1s
                      </button>
                      <input
                        type="text"
                        value={trimEndDraft}
                        onChange={(e) => {
                          trimEndEditedRef.current = true;
                          setTrimEndDraft(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.currentTarget as HTMLInputElement).blur();
                          }
                        }}
                        onBlur={() => {
                          if (!trimEndEditedRef.current) return;
                          trimEndEditedRef.current = false;
                          const effectiveMaxDur = Math.max(
                            1,
                            videoDuration || activeVideo?.durationSec || 60
                          );
                          const parsed = parseTimeInput(trimEndDraft, effectiveMaxDur);
                          if (parsed !== null && parsed >= trimStart + 0.5) {
                            syncTrimRange(trimStart, parsed);
                            seekTo(parsed);
                          } else {
                            setTrimEndDraft(formatDuration(trimEnd));
                          }
                        }}
                        className="w-20 studio-input text-xs font-mono text-center py-1"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const effectiveMaxDur = Math.max(
                            1,
                            videoDuration || activeVideo?.durationSec || 60
                          );
                          const eSec = Math.min(effectiveMaxDur, trimEnd + 1);
                          syncTrimRange(trimStart, eSec);
                          seekTo(eSec);
                        }}
                        className="px-1.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-mono text-slate-300"
                      >
                        +1s
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const effectiveMaxDur = Math.max(
                            1,
                            videoDuration || activeVideo?.durationSec || 60
                          );
                          const eSec = Math.min(
                            effectiveMaxDur,
                            Math.max(currentTime, trimStart + 0.5)
                          );
                          syncTrimRange(trimStart, eSec);
                        }}
                        className="px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-xs text-white hover:border-amber-400"
                      >
                        Set Out
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={clipLabel}
                        onChange={(e) => setClipLabel(e.target.value)}
                        placeholder="Optional clip name (can rename anytime later)"
                        className="studio-input text-xs py-1.5 px-3 w-64"
                      />
                      <label
                        title="Unchecked by default (uses instant lossless -c copy with minimal CPU). Check only to perform a heavy CPU re-encode at exact non-keyframe cut boundaries."
                        className="inline-flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={frameAccurateTrim}
                          onChange={(e) => setFrameAccurateTrim(e.target.checked)}
                          className="rounded border-white/20 bg-black/40 accent-amber-500"
                        />
                        <span>
                          Re-encode Exact Cut{' '}
                          <span className="text-[10px] text-amber-300 font-mono">
                            (High Quality · High CPU Usage)
                          </span>
                        </span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteOriginalAfterTrim}
                          onChange={(e) => setDeleteOriginalAfterTrim(e.target.checked)}
                          className="rounded border-white/20 bg-black/40 accent-rose-500"
                        />
                        <span>Delete full recording after saving</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={trimming}
                      onClick={() => void handleExportClip()}
                      className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-black transition-colors disabled:opacity-50 flex items-center gap-1.5"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>
                        {trimming
                          ? 'Exporting MP4...'
                          : frameAccurateTrim
                            ? 'Export Clip (Re-encode)'
                            : 'Export Clip (Instant Copy)'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Video Chapters & Scene Descriptions (Local + Cloud / External VOD Support) */}
              {(activeVideo || activeExternalVod) && (
                <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                        <Bookmark className="w-3.5 h-3.5 text-indigo-400" />
                        <span>Video Chapters ({sortedActiveMarkers.length})</span>
                      </div>
                      {activeExternalVod?.streamType === 'webview' && (
                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/30 text-rose-200">
                          Manual timestamps (embedded player)
                        </span>
                      )}
                      {activeExternalVod?.entry.linkedFromFile && (
                        <span
                          title={`Linked from ${activeExternalVod.entry.linkedFromFile}`}
                          className="text-[10px] px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-400/30 text-cyan-200 truncate max-w-[180px]"
                        >
                          Source: {activeExternalVod.entry.linkedFromFile}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleLinkChapterDatafile()}
                        title="Import / link chapter datafile (.chapters.json or .meta.json)"
                        className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-indigo-500/20 border border-white/10 text-[11px] text-slate-200 hover:text-indigo-200 flex items-center gap-1"
                      >
                        <FileUp className="w-3 h-3" /> Link Chapter File
                      </button>
                      {sortedActiveMarkers.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleExportChapters()}
                          title="Export chapters as portable .chapters.json datafile"
                          className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-cyan-500/20 border border-white/10 text-[11px] text-slate-200 hover:text-cyan-200 flex items-center gap-1"
                        >
                          <Download className="w-3 h-3" /> Export Datafile
                        </button>
                      )}
                    </div>
                    <form onSubmit={handleAddMarker} className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center gap-1 bg-black/30 border border-white/10 rounded-lg px-1.5 py-0.5">
                        <button
                          type="button"
                          onClick={() => setNewChapterStartDraft(formatDuration(currentTime))}
                          title="Set Chapter Start to current playhead"
                          className="text-[10px] font-semibold text-indigo-300 hover:text-indigo-200 px-1"
                        >
                          Start
                        </button>
                        <input
                          type="text"
                          value={newChapterStartDraft}
                          onChange={(e) => setNewChapterStartDraft(e.target.value)}
                          placeholder={
                            activeExternalVod?.streamType === 'webview'
                              ? '00:00'
                              : formatDuration(currentTime)
                          }
                          className="w-14 bg-transparent text-[11px] font-mono text-white text-center focus:outline-none"
                          title="Chapter start (MM:SS or HH:MM:SS)"
                        />
                        <span className="text-[10px] text-slate-500">→</span>
                        <input
                          type="text"
                          value={newChapterEndDraft}
                          onChange={(e) => setNewChapterEndDraft(e.target.value)}
                          placeholder="End"
                          className="w-14 bg-transparent text-[11px] font-mono text-white text-center focus:outline-none"
                          title="Chapter end (MM:SS)"
                        />
                        <button
                          type="button"
                          onClick={() => setNewChapterEndDraft(formatDuration(currentTime))}
                          title="Set Chapter End to current playhead"
                          className="text-[10px] font-semibold text-cyan-300 hover:text-cyan-200 px-1"
                        >
                          End
                        </button>
                      </div>
                      <input
                        type="text"
                        value={newMarkerLabel}
                        onChange={(e) => setNewMarkerLabel(e.target.value)}
                        placeholder={`Title (Chapter ${sortedActiveMarkers.length + 1})`}
                        className="studio-input text-xs py-1 px-2.5 w-36"
                      />
                      <input
                        type="text"
                        value={newChapterDesc}
                        onChange={(e) => setNewChapterDesc(e.target.value)}
                        placeholder="Short scene description..."
                        className="studio-input text-xs py-1 px-2.5 w-44"
                      />
                      <button
                        type="submit"
                        disabled={chapterBusy}
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-xs font-medium text-indigo-200 flex items-center gap-1 disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" /> Add Chapter
                      </button>
                    </form>
                  </div>

                  {presentSpikeKinds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setChapterKindFilter('all')}
                        className={`px-2 py-0.5 rounded-full border transition-colors ${
                          chapterKindFilter === 'all'
                            ? 'bg-indigo-500/25 border-indigo-400/50 text-white'
                            : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        All ({sortedActiveMarkers.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setChapterKindFilter('manual')}
                        className={`px-2 py-0.5 rounded-full border flex items-center gap-1 transition-colors ${
                          chapterKindFilter === 'manual'
                            ? 'bg-pink-500/25 border-pink-400/50 text-pink-100'
                            : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: DEFAULT_USER_CHAPTER_COLOR }} />
                        Chapters
                      </button>
                      {presentSpikeKinds.map((sk) => {
                        const meta = SPIKE_CATEGORY_META[sk];
                        const active = chapterKindFilter === sk;
                        return (
                          <button
                            key={sk}
                            type="button"
                            onClick={() => setChapterKindFilter(sk)}
                            className={`px-2 py-0.5 rounded-full border flex items-center gap-1 transition-colors ${
                              active
                                ? 'bg-white/15 border-white/35 text-white'
                                : 'bg-white/[0.03] border-white/10 text-slate-400 hover:text-white'
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: meta.color }} />
                            {meta.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {filteredActiveMarkers.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pr-1">
                      {filteredActiveMarkers.map((mk, idx) => {
                        const nextChapter = filteredActiveMarkers[idx + 1];
                        const hasExplicitEnd =
                          typeof mk.endSec === 'number' && mk.endSec > mk.offsetSec;
                        const isWebview = activeExternalVod?.streamType === 'webview';
                        const isCurrentChapter = isWebview
                          ? false
                          : hasExplicitEnd
                            ? currentTime >= mk.offsetSec && currentTime <= mk.endSec!
                            : currentTime >= mk.offsetSec &&
                              (!nextChapter || currentTime < nextChapter.offsetSec);
                        const chapterSpanEnd = hasExplicitEnd
                          ? mk.endSec!
                          : nextChapter
                            ? nextChapter.offsetSec
                            : Math.max(videoDuration, activeVideo?.durationSec || mk.offsetSec);
                        const spanDur = Math.max(0, chapterSpanEnd - mk.offsetSec);
                        const chapterColor = getChapterDisplayColor(mk);

                        if (editingChapterId === mk.id) {
                          return (
                            <form
                              key={mk.id}
                              onSubmit={(e) => void handleSaveEditChapter(e, mk)}
                              className="p-2 rounded-xl bg-indigo-500/15 border border-indigo-400/45 space-y-1.5"
                            >
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editChapterTimeDraft}
                                  onChange={(e) => setEditChapterTimeDraft(e.target.value)}
                                  className="studio-input text-[11px] font-mono py-1 px-1.5 w-16 text-center"
                                  title="Start timestamp (MM:SS)"
                                />
                                <span className="text-[10px] text-slate-400">→</span>
                                <input
                                  type="text"
                                  value={editChapterEndDraft}
                                  onChange={(e) => setEditChapterEndDraft(e.target.value)}
                                  placeholder="End"
                                  className="studio-input text-[11px] font-mono py-1 px-1.5 w-16 text-center"
                                  title="End timestamp (MM:SS, optional)"
                                />
                                <input
                                  type="text"
                                  value={editChapterTitle}
                                  onChange={(e) => setEditChapterTitle(e.target.value)}
                                  placeholder="Chapter title"
                                  className="studio-input text-xs py-1 px-2 flex-1"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editChapterDesc}
                                  onChange={(e) => setEditChapterDesc(e.target.value)}
                                  placeholder="Short scene description..."
                                  className="studio-input text-xs py-1 px-2 flex-1 min-w-[120px]"
                                />
                                <ChapterColorPicker
                                  value={editChapterColor}
                                  onChange={setEditChapterColor}
                                />
                                <button
                                  type="submit"
                                  disabled={chapterBusy}
                                  className="px-2 py-1 rounded-lg bg-emerald-500/25 border border-emerald-400/45 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-50"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingChapterId(null)}
                                  className="px-2 py-1 rounded-lg bg-white/5 text-[11px] text-slate-300 hover:bg-white/10"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          );
                        }

                        return (
                          <div
                            key={mk.id}
                            style={{
                              borderColor: isCurrentChapter
                                ? chapterColor
                                : hexToRgba(chapterColor, 0.32),
                              backgroundColor: isCurrentChapter
                                ? hexToRgba(chapterColor, 0.14)
                                : undefined,
                            }}
                            className={`flex items-start justify-between gap-2 p-2 rounded-xl border transition-colors ${
                              flashedChapterId === mk.id
                                ? 'animate-chapter-flash'
                                : isCurrentChapter
                                  ? ''
                                  : 'bg-black/25 hover:bg-black/35'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (isWebview) {
                                  notify(
                                    `Chapter "${mk.label}" at ${formatDuration(mk.offsetSec)} (reference timestamp for embedded player).`,
                                    'info'
                                  );
                                } else {
                                  seekTo(mk.offsetSec);
                                  setFlashedChapterId(mk.id);
                                  window.setTimeout(
                                    () => setFlashedChapterId((prev) => (prev === mk.id ? null : prev)),
                                    650
                                  );
                                }
                              }}
                              className="flex-1 min-w-0 text-left group"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  aria-hidden="true"
                                  style={{ backgroundColor: chapterColor }}
                                  className="w-2 h-2 rounded-full shrink-0"
                                />
                                <span
                                  style={{
                                    backgroundColor: hexToRgba(chapterColor, 0.2),
                                    color: chapterColor,
                                    borderColor: hexToRgba(chapterColor, 0.4),
                                  }}
                                  className="px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold"
                                >
                                  {formatDuration(mk.offsetSec)}
                                  {hasExplicitEnd ? ` → ${formatDuration(mk.endSec!)}` : ''}
                                </span>
                                <span className="text-xs font-semibold text-white group-hover:text-indigo-200 truncate">
                                  {mk.label}
                                </span>
                                {spanDur >= 1 && (
                                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                    ({formatDuration(spanDur)})
                                  </span>
                                )}
                              </div>
                              {mk.description && (
                                <p className="text-[11px] text-slate-300/90 mt-1 line-clamp-2">
                                  {mk.description}
                                </p>
                              )}
                            </button>

                            <div className="flex items-center gap-0.5 shrink-0">
                              {activeVideo && (
                                <button
                                  type="button"
                                  onClick={() => handleClipChapter(mk, sortedActiveMarkers.indexOf(mk))}
                                  title="Load chapter into clip trimmer"
                                  className="p-1 rounded-md text-slate-400 hover:text-amber-300 hover:bg-amber-500/15"
                                >
                                  <Scissors className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleStartEditChapter(mk)}
                                title="Edit chapter title & description"
                                className="p-1 rounded-md text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/15"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMarker(mk.id)}
                                title="Delete chapter"
                                className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Link Cloud URL as External VOD Modal (Purge Queue Backup Helper) */}
      {linkingCloudItem && (
        <div
          onClick={() => setLinkingCloudItem(null)}
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleCommitLinkCloudVod(e)}
            className="w-full max-w-md liquid-panel rounded-2xl border border-white/15 p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <CloudUpload className="w-4 h-4 text-cyan-400" />
                <span>Link Cloud Backup to External VOD</span>
              </div>
              <button
                type="button"
                onClick={() => setLinkingCloudItem(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-slate-300">
              Adds this cloud URL to <span className="text-indigo-300 font-semibold">@{linkingCloudItem.username}</span>&apos;s External VOD tab and marks <span className="font-mono">{linkingCloudItem.fileName}</span> as <span className="text-emerald-300 font-semibold">Backed Up</span>. Your local file stays until normal auto-purge runs.
            </p>
            <div className="space-y-2">
              <input
                type="text"
                autoFocus
                value={cloudUrlDraft}
                onChange={(e) => setCloudUrlDraft(e.target.value)}
                placeholder="Paste cloud video link (https://...)"
                className="studio-input text-xs py-2 w-full"
              />
              <input
                type="text"
                value={cloudLabelDraft}
                onChange={(e) => setCloudLabelDraft(e.target.value)}
                placeholder="External VOD label..."
                className="studio-input text-xs py-2 w-full"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkingCloudItem(null)}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCloudLink}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-black disabled:opacity-50"
              >
                {savingCloudLink ? 'Saving...' : 'Save Link & Mark Backed Up'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Video / Clip Modal */}
      {renamingItem && (
        <div
          onClick={() => setRenamingItem(null)}
          className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleCommitRename(e)}
            className="w-full max-w-md liquid-panel rounded-2xl border border-white/15 p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-white flex items-center gap-2">
                <Pencil className="w-4 h-4 text-indigo-400" />
                <span>
                  {renamingItem.isClip ? 'Rename Saved Clip' : 'Rename Recorded Video'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setRenamingItem(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder={
                renamingItem.isClip ? 'Enter custom clip name...' : 'Enter recording name...'
              }
              className="studio-input text-xs py-2 w-full"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenamingItem(null)}
                className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renamingBusy}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
              >
                {renamingBusy ? 'Saving...' : 'Save Name'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Snapshot Lightbox */}
      {lightboxSnap && (
        <div
          onClick={closeLightbox}
          className={`fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 sm:p-8 ${
            lightboxClosing
              ? 'animate-modal-backdrop-out pointer-events-none'
              : 'animate-modal-backdrop-in'
          }`}
        >
          {openedModelSnapshots.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepLightboxSnap(-1);
              }}
              title="Previous Snapshot (←)"
              aria-label="Previous snapshot"
              className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-slate-900/80 hover:bg-indigo-600/80 border border-white/20 text-white shadow-2xl mr-4 transition-all active:scale-95 shrink-0"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          <div
            onClick={(e) => e.stopPropagation()}
            style={(() => {
              const delta = computeModalOriginDelta(lightboxOrigin);
              return delta
                ? ({
                    '--modal-origin-dx': `${delta.dx}px`,
                    '--modal-origin-dy': `${delta.dy}px`,
                    contain: 'layout style',
                  } as React.CSSProperties)
                : ({ contain: 'layout style' } as React.CSSProperties);
            })()}
            className={`max-w-5xl w-full liquid-panel rounded-2xl border border-white/15 overflow-hidden relative ${
              lightboxClosing
                ? lightboxOrigin
                  ? 'animate-modal-morph-out'
                  : 'animate-modal-panel-out'
                : lightboxOrigin
                  ? 'animate-modal-morph-in'
                  : 'animate-modal-panel-in'
            }`}
          >
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs text-white font-semibold truncate">
                  @{lightboxSnap.username} · {new Date(lightboxSnap.createdAt).toLocaleString()}
                </span>
                {openedModelSnapshots.length > 1 && lightboxSnapIndex >= 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/10 text-slate-300 border border-white/10 shrink-0">
                    {lightboxSnapIndex + 1} / {openedModelSnapshots.length}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {openedModelSnapshots.length > 1 && (
                  <div className="flex sm:hidden items-center gap-1">
                    <button
                      type="button"
                      onClick={() => stepLightboxSnap(-1)}
                      title="Previous Snapshot"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => stepLightboxSnap(1)}
                      title="Next Snapshot"
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
                {lightboxSnap.isPrimary &&
                modelMap.get(lightboxSnap.username.toLowerCase())?.thumbnailPinned ? (
                  <button
                    type="button"
                    onClick={() => void handleUnpinModel(lightboxSnap.username)}
                    className="px-3 py-1 rounded-lg bg-emerald-500/20 hover:bg-amber-500/25 border border-emerald-400/40 text-emerald-200 hover:text-amber-100 text-xs font-medium flex items-center gap-1"
                    title="Locked as primary thumbnail. Click to unpin & resume auto-selection."
                  >
                    <Unlock className="w-3.5 h-3.5" /> Unpin Primary
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSetPrimarySnapshot(lightboxSnap)}
                    className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1"
                  >
                    <Pin className="w-3.5 h-3.5" /> Set Primary Thumbnail
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeLightbox}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              key={lightboxSnap.filePath}
              src={lightboxSnap.mediaUrl}
              alt={lightboxSnap.username}
              className="animate-fade-in w-full max-h-[80vh] object-contain bg-black"
            />
          </div>

          {openedModelSnapshots.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepLightboxSnap(1);
              }}
              title="Next Snapshot (→)"
              aria-label="Next snapshot"
              className="hidden sm:flex items-center justify-center w-11 h-11 rounded-full bg-slate-900/80 hover:bg-indigo-600/80 border border-white/20 text-white shadow-2xl ml-4 transition-all active:scale-95 shrink-0"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
