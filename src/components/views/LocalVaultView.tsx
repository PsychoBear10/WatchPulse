import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Pause,
  Pin,
  PinOff,
  Play,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import {
  VaultOverviewData,
  VaultRecordingItem,
  VaultSnapshotItem,
} from '../../types/models';
import { getAvatarGradient, getInitials, resolveMediaSrc } from '../../utils/media';
import { formatRelativeAge } from '../../utils/review';
import { ModelAvatar } from '../common/ModelAvatar';

interface LocalVaultViewProps {
  initialModelUsername?: string | null;
  onClearInitialModel?: () => void;
  onOpenDvrSettings: () => void;
  onOpenModelCaseFile?: (username: string) => void;
}

type DirectorySortBy = 'latest' | 'size' | 'recordings' | 'name';
type ModelInternalTab = 'recordings' | 'clips' | 'snapshots';
type RecordingSubFilter = 'all' | 'starred' | 'recovered';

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
  recordingsCount: number;
  clipsCount: number;
  snapshotsCount: number;
  totalBytes: number;
  latestCaptureMs: number;
  latestCaptureIso: string | null;
  recordings: VaultRecordingItem[];
  snapshots: VaultSnapshotItem[];
}

const VideoRecordingCard: React.FC<{
  item: VaultRecordingItem;
  tierColor?: string;
  onOpenPlayer: (item: VaultRecordingItem) => void;
  onToggleStar: (item: VaultRecordingItem) => void;
  onDelete: (item: VaultRecordingItem) => void;
}> = ({ item, tierColor, onOpenPlayer, onToggleStar, onDelete }) => {
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(0.99, Math.max(0, (e.clientX - rect.left) / rect.width));
    setHoverRatio(ratio);
  };

  const frameIdx =
    hoverRatio !== null ? Math.min(5, Math.floor(hoverRatio * 6)) : 0;
  const bgPosX = `${(frameIdx / 5) * 100}%`;
  const hoverSeconds =
    hoverRatio !== null && item.durationSec > 0
      ? Math.round(hoverRatio * item.durationSec)
      : null;

  return (
    <div className="liquid-card rounded-2xl overflow-hidden border border-white/10 hover:border-indigo-400/40 transition-all group flex flex-col">
      {/* Hover-to-Scrub Preview Area */}
      <div
        onClick={() => onOpenPlayer(item)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverRatio(null)}
        className="relative aspect-video bg-black/70 cursor-pointer overflow-hidden"
      >
        {item.storyboardUrl ? (
          <div
            className="w-full h-full bg-no-repeat transition-[background-position] duration-75"
            style={{
              backgroundImage: `url("${item.storyboardUrl}")`,
              backgroundSize: '600% 100%',
              backgroundPosition: `${bgPosX} center`,
            }}
          />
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
          <div className="w-10 h-10 rounded-full bg-indigo-600/90 text-white flex items-center justify-center shadow-lg border border-white/25">
            <Play className="w-4 h-4 ml-0.5" />
          </div>
        </div>
      </div>

      {/* Footer Info */}
      <div className="p-3 flex flex-col gap-2">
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
              <span className="text-indigo-300 flex items-center gap-0.5">
                <Bookmark className="w-2.5 h-2.5" /> {item.markers.length}
              </span>
            )}
            {item.viewerPeak ? (
              <span className="text-emerald-300">Peak {item.viewerPeak.toLocaleString()}</span>
            ) : null}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onOpenPlayer(item)}
              className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 font-medium"
            >
              Play / Trim
            </button>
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
    setModelPrimaryThumbnail,
    unpinModelPrimaryThumbnail,
    captureStreamSnapshot,
    notify,
  } = useAppStore();

  const [vaultData, setVaultData] = useState<VaultOverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  // Top-level directory vs dedicated per-model menu
  const [openedUsername, setOpenedUsername] = useState<string | null>(
    initialModelUsername ? initialModelUsername.toLowerCase() : null
  );
  const [internalTab, setInternalTab] = useState<ModelInternalTab>('recordings');
  const [recSubFilter, setRecSubFilter] = useState<RecordingSubFilter>('all');

  // Directory filters
  const [selectedTierId, setSelectedTierId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<DirectorySortBy>('latest');
  const [onlyWithMedia, setOnlyWithMedia] = useState(false);

  // Player & Clip Trimmer Overlay
  const [activeVideo, setActiveVideo] = useState<VaultRecordingItem | null>(null);
  const [lightboxSnap, setLightboxSnap] = useState<VaultSnapshotItem | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Timeline Marker & Trimmer
  const [newMarkerLabel, setNewMarkerLabel] = useState('');
  const [trimMode, setTrimMode] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(30);
  const [clipLabel, setClipLabel] = useState('');
  const [deleteOriginalAfterTrim, setDeleteOriginalAfterTrim] = useState(false);
  const [trimming, setTrimming] = useState(false);

  useEffect(() => {
    if (initialModelUsername) {
      setOpenedUsername(initialModelUsername.toLowerCase());
      setInternalTab('recordings');
    } else {
      setOpenedUsername(null);
    }
  }, [initialModelUsername]);

  const loadVault = useCallback(async () => {
    setLoading(true);
    try {
      const overview = await desktopBridge.listVaultMedia();
      setVaultData(overview);
      setActiveVideo((prev) => {
        if (!prev) return null;
        return overview.recordings.find((r) => r.filePath === prev.filePath) || null;
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVault();
  }, [loadVault]);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    const u1 = desktopBridge.onRecordingFinished(() => void loadVault());
    const u2 = desktopBridge.onSnapshotCaptured(() => void loadVault());
    return () => {
      u1();
      u2();
    };
  }, [loadVault]);

  const modelMap = useMemo(() => {
    const map = new Map<string, (typeof data.models)[number]>();
    for (const m of data.models) {
      map.set(m.username.toLowerCase(), m);
    }
    return map;
  }, [data.models]);

  const tierMap = useMemo(() => {
    const map = new Map<string, (typeof data.tiers)[number]>();
    for (const t of data.tiers) map.set(t.id, t);
    return map;
  }, [data.tiers]);

  // Group ALL Vault media cleanly per model!
  const modelBuckets = useMemo<ModelVaultBucket[]>(() => {
    const byUser = new Map<
      string,
      { recordings: VaultRecordingItem[]; snapshots: VaultSnapshotItem[] }
    >();

    const ensureEntry = (uname: string) => {
      const clean = uname.toLowerCase();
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
    for (const rec of vaultData?.recordings ?? []) {
      ensureEntry(rec.username).recordings.push(rec);
    }
    for (const snap of vaultData?.snapshots ?? []) {
      ensureEntry(snap.username).snapshots.push(snap);
    }

    const buckets: ModelVaultBucket[] = [];
    for (const [uname, media] of byUser.entries()) {
      const model = modelMap.get(uname);
      const tier = model ? tierMap.get(model.tierId) : undefined;
      const recordingsCount = media.recordings.filter((r) => !r.isClip).length;
      const clipsCount = media.recordings.filter((r) => r.isClip).length;
      const snapshotsCount = media.snapshots.length;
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
        recordingsCount,
        clipsCount,
        snapshotsCount,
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
  }, [data.inbox.color, data.inbox.name, data.models, modelMap, tierMap, vaultData]);

  const filteredDirectoryBuckets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = modelBuckets.filter((b) => {
      const hasMedia =
        b.recordingsCount + b.clipsCount + b.snapshotsCount > 0 ||
        Boolean(activeRecordingsByUsername[b.username]);
      if (onlyWithMedia && !hasMedia) return false;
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
    onlyWithMedia,
    searchQuery,
    selectedTierId,
    sortBy,
  ]);

  const openedBucket = useMemo(() => {
    if (!openedUsername) return null;
    return modelBuckets.find((b) => b.username === openedUsername) || null;
  }, [modelBuckets, openedUsername]);

  // Inside opened model menu: full recordings vs highlight clips separated cleanly
  const openedModelFullRecordings = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    return openedBucket.recordings.filter((item) => {
      if (item.isClip) return false;
      if (recSubFilter === 'starred' && !item.isStarred) return false;
      if (recSubFilter === 'recovered' && !item.isRecovered) return false;
      if (q) {
        const hitFile = item.fileName.toLowerCase().includes(q);
        const hitMarker = item.markers.some((mk) => mk.label.toLowerCase().includes(q));
        if (!hitFile && !hitMarker) return false;
      }
      return true;
    });
  }, [openedBucket, recSubFilter, searchQuery]);

  const openedModelClips = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    return openedBucket.recordings.filter((item) => {
      if (!item.isClip) return false;
      if (recSubFilter === 'starred' && !item.isStarred) return false;
      if (recSubFilter === 'recovered' && !item.isRecovered) return false;
      if (q) {
        const hitFile = item.fileName.toLowerCase().includes(q);
        const hitMarker = item.markers.some((mk) => mk.label.toLowerCase().includes(q));
        if (!hitFile && !hitMarker) return false;
      }
      return true;
    });
  }, [openedBucket, recSubFilter, searchQuery]);

  const openedModelSnapshots = useMemo(() => {
    if (!openedBucket) return [];
    const q = searchQuery.trim().toLowerCase();
    return openedBucket.snapshots.filter((s) => {
      if (q && !s.fileName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [openedBucket, searchQuery]);

  const handleOpenModelVault = (username: string) => {
    setOpenedUsername(username.toLowerCase());
    setRecSubFilter('all');
    setSearchQuery('');
    const bucket = modelBuckets.find((b) => b.username === username.toLowerCase());
    if (bucket && bucket.recordingsCount > 0) {
      setInternalTab('recordings');
    } else if (bucket && bucket.clipsCount > 0) {
      setInternalTab('clips');
    } else if (bucket && bucket.snapshotsCount > 0) {
      setInternalTab('snapshots');
    } else {
      setInternalTab('recordings');
    }
  };

  const handleBackToDirectory = () => {
    setOpenedUsername(null);
    setSearchQuery('');
    onClearInitialModel?.();
  };

  const openVideoPlayer = (item: VaultRecordingItem) => {
    setActiveVideo(item);
    setCurrentTime(0);
    setVideoDuration(item.durationSec || 0);
    setPlaybackRate(1);
    setTrimMode(false);
    setTrimStart(0);
    setTrimEnd(Math.min(60, item.durationSec || 60));
    setClipLabel('');
    setDeleteOriginalAfterTrim(false);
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

  const handleDeleteItem = async (filePath: string) => {
    const ok = await desktopBridge.deleteVaultItem(filePath);
    if (ok) {
      if (activeVideo?.filePath === filePath) setActiveVideo(null);
      if (lightboxSnap?.filePath === filePath) setLightboxSnap(null);
      notify('Deleted file from Vault.', 'info');
      await loadVault();
    }
  };

  const handleAddMarker = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeVideo) return;
    const added = await desktopBridge.addRecordingMarker({
      filePath: activeVideo.filePath,
      offsetSec: currentTime,
      label: newMarkerLabel.trim() || `Moment ${formatDuration(currentTime)}`,
    });
    if (added) {
      setNewMarkerLabel('');
      notify(`Saved marker at ${formatDuration(added.offsetSec)}`, 'success');
      await loadVault();
    }
  };

  const handleDeleteMarker = async (markerId: string) => {
    if (!activeVideo) return;
    await desktopBridge.deleteRecordingMarker({
      filePath: activeVideo.filePath,
      markerId,
    });
    await loadVault();
  };

  const handleCaptureFrameFromPlayer = async () => {
    const v = videoRef.current;
    if (!v || !activeVideo) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth || 1280;
      canvas.height = v.videoHeight || 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
      await captureStreamSnapshot(activeVideo.username, dataUrl);
      await loadVault();
    } catch {
      notify('Could not capture frame from video.', 'error');
    }
  };

  const handleExportClip = async () => {
    if (!activeVideo) return;
    if (trimEnd <= trimStart + 0.4) {
      notify('Clip Out point must be at least 0.5s after In point.', 'warning');
      return;
    }
    setTrimming(true);
    try {
      const res = await desktopBridge.trimRecordingClip({
        filePath: activeVideo.filePath,
        startSec: trimStart,
        endSec: trimEnd,
        label: clipLabel.trim() || undefined,
        deleteOriginal: deleteOriginalAfterTrim,
      });
      if (!res.ok) {
        notify(res.error || 'Failed to trim highlight clip.', 'error');
      } else {
        notify(
          `Exported highlight clip (${formatDuration(trimEnd - trimStart)}) to Vault!`,
          'success'
        );
        setTrimMode(false);
        if (deleteOriginalAfterTrim) {
          setActiveVideo(null);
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

  return (
    <div className="h-full flex flex-col overflow-hidden px-4 py-3 gap-3">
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

        <div className="flex items-center gap-3">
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
              <span>Case File Stats</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              void desktopBridge.openVaultFolder(openedBucket?.username || undefined)
            }
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
            <span>Open Folder</span>
          </button>

          <button
            type="button"
            onClick={onOpenDvrSettings}
            className="px-3 py-1.5 rounded-xl text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-indigo-200 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>DVR Rules</span>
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

      {/* VIEW A: Model-Directory Grid (NO flat combined All-Media section) */}
      {!openedUsername && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Find model folder..."
                  className="studio-input text-xs pl-8 py-1.5 w-56"
                />
              </div>

              <select
                value={selectedTierId}
                onChange={(e) => setSelectedTierId(e.target.value)}
                className="bg-[#0C0F16] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Tiers</option>
                <option value="inbox">{data.inbox.name}</option>
                {data.tiers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithMedia}
                  onChange={(e) => setOnlyWithMedia(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-indigo-500"
                />
                <span>Only models with saved media</span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-400">Sort by:</span>
              {(
                [
                  { id: 'latest', label: 'Latest Capture' },
                  { id: 'size', label: 'Storage Size' },
                  { id: 'recordings', label: 'Most Videos' },
                  { id: 'name', label: 'Name A–Z' },
                ] as Array<{ id: DirectorySortBy; label: string }>
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSortBy(s.id)}
                  className={`px-2.5 py-1 rounded-xl text-xs font-medium border transition-colors ${
                    sortBy === s.id
                      ? 'bg-indigo-500/25 border-indigo-400/45 text-indigo-200'
                      : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto pr-1">
            {filteredDirectoryBuckets.length === 0 ? (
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
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 pb-4">
                {filteredDirectoryBuckets.map((bucket) => {
                  const activeRec = activeRecordingsByUsername[bucket.username];
                  const isLive = Boolean(liveRoomsByUsername[bucket.username]);
                  const totalItems =
                    bucket.recordingsCount + bucket.clipsCount + bucket.snapshotsCount;

                  return (
                    <div
                      key={bucket.username}
                      className={`liquid-card rounded-2xl overflow-hidden border transition-all group flex flex-col ${
                        activeRec
                          ? 'border-rose-400/60 ring-1 ring-rose-400/35 shadow-[0_0_18px_rgba(244,63,94,0.2)]'
                          : 'border-white/12 hover:border-indigo-400/50'
                      }`}
                    >
                      {/* Big Hero Avatar Thumbnail matching Card Style */}
                      <div
                        onClick={() => handleOpenModelVault(bucket.username)}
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

                          {bucket.thumbnailPinned && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-black/65 text-emerald-300 border border-emerald-400/35 backdrop-blur-md">
                              <Lock className="w-2.5 h-2.5" /> PINNED
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Footer: Name + Size + Media Counts + Latest Timestamp + Action */}
                      <div className="p-3 flex flex-col gap-2.5">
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
                                ? `Open Media (${totalItems})`
                                : 'Open Folder'}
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
            )}
          </div>
        </>
      )}

      {/* VIEW B: Dedicated Per-Model Media Menu (3 small internal tabs: Recordings | Clips | Snapshots) */}
      {openedUsername && openedBucket && (
        <>
          {/* Compact Internal Tab Bar + Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Internal Tab Switcher */}
            <div className="flex items-center gap-1 p-1 rounded-2xl bg-black/40 border border-white/10">
              <button
                type="button"
                onClick={() => {
                  setInternalTab('recordings');
                  setRecSubFilter('all');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  internalTab === 'recordings'
                    ? 'bg-indigo-500/25 text-indigo-100 border border-indigo-400/45 shadow'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Recordings ({openedBucket.recordingsCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setInternalTab('clips');
                  setRecSubFilter('all');
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  internalTab === 'clips'
                    ? 'bg-amber-500/20 text-amber-100 border border-amber-400/45 shadow'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Clips ({openedBucket.clipsCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setInternalTab('snapshots')}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
                  internalTab === 'snapshots'
                    ? 'bg-emerald-500/20 text-emerald-100 border border-emerald-400/45 shadow'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Snapshots ({openedBucket.snapshotsCount})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(internalTab === 'recordings' || internalTab === 'clips') && (
                <div className="flex items-center gap-1">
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
                      onClick={() => setRecSubFilter(f.id)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-medium border transition-colors ${
                        recSubFilter === f.id
                          ? 'bg-indigo-500/25 border-indigo-400/45 text-indigo-200'
                          : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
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
                  placeholder="Filter filename or markers..."
                  className="studio-input text-xs pl-8 py-1.5 w-48"
                />
              </div>
            </div>
          </div>

          {/* Internal Tab Content */}
          <div className="flex-1 overflow-y-auto pr-1">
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 pb-4">
                    {openedModelFullRecordings.map((item) => (
                      <VideoRecordingCard
                        key={item.filePath}
                        item={item}
                        tierColor={openedBucket.tierColor}
                        onOpenPlayer={openVideoPlayer}
                        onToggleStar={(rec) => void handleToggleRecordingStar(rec)}
                        onDelete={(rec) => void handleDeleteItem(rec.filePath)}
                      />
                    ))}
                  </div>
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
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 pb-4">
                    {openedModelClips.map((item) => (
                      <VideoRecordingCard
                        key={item.filePath}
                        item={item}
                        tierColor={openedBucket.tierColor}
                        onOpenPlayer={openVideoPlayer}
                        onToggleStar={(rec) => void handleToggleRecordingStar(rec)}
                        onDelete={(rec) => void handleDeleteItem(rec.filePath)}
                      />
                    ))}
                  </div>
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
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 pb-4">
                    {openedModelSnapshots.map((snap) => {
                      const model = modelMap.get(snap.username.toLowerCase());
                      const isModelPinnedHere = Boolean(
                        model?.thumbnailPinned && snap.isPrimary
                      );
                      return (
                        <div
                          key={snap.filePath}
                          className={`liquid-card rounded-xl overflow-hidden border transition-all group flex flex-col ${
                            snap.isPrimary
                              ? 'border-emerald-400/60 ring-1 ring-emerald-400/30'
                              : 'border-white/10 hover:border-indigo-400/40'
                          }`}
                        >
                          <div
                            onClick={() => setLightboxSnap(snap)}
                            className="relative aspect-video bg-black/60 cursor-pointer overflow-hidden"
                          >
                            <img
                              src={snap.mediaUrl}
                              alt={snap.username}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                              loading="lazy"
                            />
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
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* Built-in Clip Timeline & Video Player Overlay */}
      {activeVideo && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-6xl max-h-[92vh] liquid-panel rounded-3xl border border-white/15 overflow-hidden flex flex-col">
            <div className="px-5 py-3 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <ModelAvatar
                  username={activeVideo.username}
                  thumbnail={modelMap.get(activeVideo.username.toLowerCase())?.thumbnail}
                  size="sm"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      @{activeVideo.username}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 truncate">
                      {activeVideo.fileName}
                    </span>
                    {activeVideo.hasAudio && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Audio + Video
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCaptureFrameFromPlayer()}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Save Frame</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTrimMode((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border flex items-center gap-1.5 ${
                    trimMode
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                      : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-200'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>{trimMode ? 'Hide Trimmer' : 'Trim Highlight Clip'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveVideo(null)}
                  className="p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
              <div className="relative rounded-2xl overflow-hidden bg-black border border-white/10 max-h-[54vh] flex items-center justify-center">
                <video
                  ref={videoRef}
                  src={activeVideo.mediaUrl}
                  controls
                  autoPlay
                  className="w-full max-h-[54vh] object-contain"
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) {
                      setVideoDuration(dur);
                      setTrimEnd((prev) => Math.min(dur, prev || dur));
                    }
                  }}
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5">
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

              <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Clip Timeline &amp; Moment Markers</span>
                  </div>
                  <form onSubmit={handleAddMarker} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newMarkerLabel}
                      onChange={(e) => setNewMarkerLabel(e.target.value)}
                      placeholder="Bookmark label..."
                      className="studio-input text-xs py-1 px-2.5 w-44"
                    />
                    <button
                      type="submit"
                      className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-xs font-medium text-indigo-200 flex items-center gap-1"
                    >
                      <Bookmark className="w-3 h-3" /> Pin @ {formatDuration(currentTime)}
                    </button>
                  </form>
                </div>

                <div className="relative h-6 rounded-lg bg-black/50 border border-white/10 overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 left-0 bg-indigo-500/25 pointer-events-none"
                    style={{
                      width: `${videoDuration > 0 ? (currentTime / videoDuration) * 100 : 0}%`,
                    }}
                  />
                  {activeVideo.markers.map((mk) => {
                    const leftPct =
                      videoDuration > 0
                        ? Math.min(98, Math.max(1, (mk.offsetSec / videoDuration) * 100))
                        : 0;
                    return (
                      <button
                        key={mk.id}
                        type="button"
                        onClick={() => seekTo(mk.offsetSec)}
                        title={`${mk.label} (${formatDuration(mk.offsetSec)})`}
                        style={{ left: `${leftPct}%` }}
                        className={`absolute top-1 bottom-1 w-2 -ml-1 rounded-full transition-transform hover:scale-125 ${
                          mk.kind === 'viewer_spike'
                            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                            : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]'
                        }`}
                      />
                    );
                  })}
                </div>

                {activeVideo.markers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeVideo.markers.map((mk) => (
                      <div
                        key={mk.id}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[11px] border ${
                          mk.kind === 'viewer_spike'
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                            : 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => seekTo(mk.offsetSec)}
                          className="font-mono hover:underline"
                        >
                          {formatDuration(mk.offsetSec)} · {mk.label}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMarker(mk.id)}
                          className="text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {trimMode && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/30 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                      <Scissors className="w-3.5 h-3.5" />
                      <span>Lossless Highlight Clip Export (MP4)</span>
                    </div>
                    <span className="text-[11px] font-mono text-amber-100">
                      Selection: {formatDuration(trimStart)} → {formatDuration(trimEnd)} (
                      {formatDuration(Math.max(0, trimEnd - trimStart))})
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTrimStart(Math.min(currentTime, trimEnd - 0.5))}
                        className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white hover:border-amber-400"
                      >
                        Set In [ ({formatDuration(trimStart)})
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(1, videoDuration)}
                        step={0.5}
                        value={trimStart}
                        onChange={(e) =>
                          setTrimStart(
                            Math.min(Number.parseFloat(e.target.value), trimEnd - 0.5)
                          )
                        }
                        className="flex-1 accent-amber-400"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setTrimEnd(Math.max(currentTime, trimStart + 0.5))}
                        className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white hover:border-amber-400"
                      >
                        Set Out ] ({formatDuration(trimEnd)})
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(1, videoDuration)}
                        step={0.5}
                        value={trimEnd}
                        onChange={(e) =>
                          setTrimEnd(
                            Math.max(Number.parseFloat(e.target.value), trimStart + 0.5)
                          )
                        }
                        className="flex-1 accent-amber-400"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={clipLabel}
                        onChange={(e) => setClipLabel(e.target.value)}
                        placeholder="Optional clip name (e.g. dance)"
                        className="studio-input text-xs py-1.5 px-3 w-56"
                      />
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteOriginalAfterTrim}
                          onChange={(e) => setDeleteOriginalAfterTrim(e.target.checked)}
                          className="rounded border-white/20 bg-black/40 accent-rose-500"
                        />
                        <span>Delete full recording after saving clip (save disk space)</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      disabled={trimming}
                      onClick={() => void handleExportClip()}
                      className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-black transition-colors disabled:opacity-50 flex items-center gap-1.5"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>{trimming ? 'Exporting MP4...' : 'Export Highlight Clip'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Snapshot Lightbox */}
      {lightboxSnap && (
        <div
          onClick={() => setLightboxSnap(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-5xl w-full liquid-panel rounded-2xl border border-white/15 overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
              <div className="text-xs text-white font-semibold">
                @{lightboxSnap.username} · {new Date(lightboxSnap.createdAt).toLocaleString()}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSetPrimarySnapshot(lightboxSnap)}
                  className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center gap-1"
                >
                  <Pin className="w-3.5 h-3.5" /> Set Primary Thumbnail
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxSnap(null)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxSnap.mediaUrl}
              alt={lightboxSnap.username}
              className="w-full max-h-[80vh] object-contain bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};
