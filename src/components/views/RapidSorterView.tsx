import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Keyboard,
  LayoutGrid,
  Link2,
  MonitorPlay,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Radio,
  RotateCcw,
  SkipForward,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import {
  CustomLink,
  ModelRecord,
  VaultRecordingItem,
  VaultSnapshotItem,
} from '../../types/models';
import {
  StoryboardHoverOverlay,
  buildVaultScrubByUserMap,
} from '../common/StoryboardHoverPreview';
import { computeActivitySummary } from '../../utils/activityStats';
import { isEditableTarget } from '../../utils/hotkeys';
import {
  DEFAULT_REVIEW_SPREAD_DAYS,
  createModelReviewStatusHelper,
  formatRelativeAge,
} from '../../utils/review';
import { normalizeExternalUrl, sanitizeUsername } from '../../utils/sanitizer';
import { getAvatarGradient, getInitials, resolveMediaSrc } from '../../utils/media';
import { ActivityHeatmap } from '../common/ActivityHeatmap';
import { CbexplorerToggle } from '../common/CbexplorerToggle';
import { LinkPillGroup } from '../common/LinkPillGroup';
import { TierReviewVerdictPanel } from '../common/TierReviewVerdictPanel';
import { computePendingReviewForScore } from '../../utils/strikes';
import { TagInput } from '../common/TagInput';

interface RapidSorterViewProps {
  hasOpenModal: boolean;
  onOpenImport: () => void;
  onOpenTierManager: () => void;
  onOpenDataGrid: () => void;
  onOpenVisualBoard?: () => void;
  onSilentPreview: (model: ModelRecord) => void;
  onEditModel?: (model: ModelRecord) => void;
  onRequestDelete: (models: ModelRecord[]) => void;
}

interface DeckHistoryEntry {
  action: 'sort' | 'skip';
  modelId: string;
  previousTierId: string;
  previousOrder: number;
  previousReviewedAt?: string;
  previousSkippedIds: string[];
  previousSortedIds: string[];
  previousBypassedIds: string[];
}

export const RapidSorterView: React.FC<RapidSorterViewProps> = ({
  hasOpenModal,
  onOpenImport,
  onOpenTierManager,
  onOpenDataGrid,
  onOpenVisualBoard,
  onSilentPreview,
  onEditModel,
  onRequestDelete,
}) => {
  const {
    data,
    allKnownTags,
    liveRoomsByUsername,
    moveModelToTier,
    markModelReviewed,
    updateModel,
    toggleCbexplorer,
    toggleModelAutoDvr,
    updateSettings,
    loadDemoModels,
    notify,
  } = useAppStore();

  const [pendingWatchlistOnly, setPendingWatchlistOnly] = useState(false);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [sessionSortedIds, setSessionSortedIds] = useState<string[]>([]);
  const [bypassedIds, setBypassedIds] = useState<string[]>([]);
  const [deckHistory, setDeckHistory] = useState<DeckHistoryEntry[]>([]);
  const [sessionSorted, setSessionSorted] = useState(0);
  const [showInspector, setShowInspector] = useState(false);
  const [flashColor, setFlashColor] = useState<string | null>(null);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [vaultSnapshots, setVaultSnapshots] = useState<VaultSnapshotItem[]>([]);
  const [vaultRecordings, setVaultRecordings] = useState<VaultRecordingItem[]>([]);
  const [cardScrubRatio, setCardScrubRatio] = useState<number | null>(null);

  // Quick-add custom link draft inside inspector
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  // Drop deleted/trashed model IDs from tracking sets so stale IDs never accumulate
  useEffect(() => {
    const validIds = new Set(data.models.map((m) => m.id));
    setSkippedIds((prev) => prev.filter((id) => validIds.has(id)));
    setSessionSortedIds((prev) => prev.filter((id) => validIds.has(id)));
    setBypassedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [data.models]);

  useEffect(() => {
    setCardScrubRatio(null);
  }, [data.models, skippedIds, sessionSortedIds]);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    let cancelled = false;
    const loadVaultThumbs = async () => {
      try {
        const overview = await desktopBridge.listVaultMedia();
        if (!cancelled) {
          setVaultSnapshots(overview.snapshots || []);
          setVaultRecordings(overview.recordings || []);
        }
      } catch {
        // ignore
      }
    };
    void loadVaultThumbs();
    const unsub = desktopBridge.onSnapshotCaptured(() => {
      void loadVaultThumbs();
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [data.settings.dvr?.vaultFolder]);

  const vaultScrubByUser = useMemo(
    () => buildVaultScrubByUserMap(vaultRecordings, vaultSnapshots),
    [vaultRecordings, vaultSnapshots]
  );

  const vaultCountsByUser = useMemo(() => {
    const counts = new Map<string, { recs: number; clips: number; snaps: number }>();
    for (const r of vaultRecordings) {
      const k = r.username.toLowerCase();
      const entry = counts.get(k) || { recs: 0, clips: 0, snaps: 0 };
      if (r.isClip) entry.clips += 1;
      else entry.recs += 1;
      counts.set(k, entry);
    }
    for (const s of vaultSnapshots) {
      const k = s.username.toLowerCase();
      const entry = counts.get(k) || { recs: 0, clips: 0, snaps: 0 };
      entry.snaps += 1;
      counts.set(k, entry);
    }
    return counts;
  }, [vaultRecordings, vaultSnapshots]);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const rawSourceFilter = data.settings.deckSourceFilter || '__due__';
  const sourceFilter =
    rawSourceFilter === '__reviews__' || rawSourceFilter === 'due'
      ? '__due__'
      : rawSourceFilter;

  // Reset deck session when sourceFilter changes
  const prevSourceFilterRef = useRef(sourceFilter);
  useEffect(() => {
    if (prevSourceFilterRef.current !== sourceFilter) {
      prevSourceFilterRef.current = sourceFilter;
      setSkippedIds([]);
      setSessionSortedIds([]);
      setBypassedIds([]);
      setDeckHistory([]);
      setSessionSorted(0);
    }
  }, [sourceFilter]);

  const reviewHelper = useMemo(
    () =>
      createModelReviewStatusHelper(
        data.models,
        data.tiers,
        data.settings.defaultReviewCadenceDays,
        data.settings.staleOfflineDays,
        Date.now(),
        data.settings.reviewSpreadDays ?? DEFAULT_REVIEW_SPREAD_DAYS,
        liveRoomsByUsername
      ),
    [
      data.models,
      data.tiers,
      data.settings.defaultReviewCadenceDays,
      data.settings.staleOfflineDays,
      data.settings.reviewSpreadDays,
      liveRoomsByUsername,
    ]
  );

  const hasPendingStrikeReview = useCallback(
    (m: ModelRecord) =>
      Boolean(
        m.pendingTierReview ||
          computePendingReviewForScore(
            m.tierId,
            m.strikeScore ?? 0,
            data.tiers,
            data.inbox,
            undefined,
            undefined,
            data.settings
          )
      ),
    [data.inbox, data.settings, data.tiers]
  );

  const reviewQueueCount = useMemo(() => {
    return data.models.filter(
      (m) => hasPendingStrikeReview(m) || reviewHelper.getStatus(m).isDueForReview
    ).length;
  }, [data.models, hasPendingStrikeReview, reviewHelper]);

  const filteredModels = useMemo(() => {
    return data.models
      .filter((m) => {
        if (sourceFilter === '__due__' || sourceFilter === '__reviews__') {
          if (!hasPendingStrikeReview(m) && !reviewHelper.getStatus(m).isDueForReview) {
            return false;
          }
        } else if (sourceFilter !== 'all' && m.tierId !== sourceFilter) {
          return false;
        }
        if (pendingWatchlistOnly && m.cbexplorerAdded) return false;
        return true;
      })
      .sort((a, b) => {
        if (sourceFilter === '__due__' || sourceFilter === '__reviews__') {
          const strikeDiff =
            Number(hasPendingStrikeReview(b)) - Number(hasPendingStrikeReview(a));
          if (strikeDiff !== 0) return strikeDiff;
        }
        return a.order - b.order;
      });
  }, [
    data.models,
    hasPendingStrikeReview,
    pendingWatchlistOnly,
    reviewHelper,
    sourceFilter,
  ]);

  // Exclude models that have already been triaged or bypassed in this session to prevent endless loops
  const eligibleModels = useMemo(() => {
    const sortedSet = new Set(sessionSortedIds);
    const bypassedSet = new Set(bypassedIds);
    return filteredModels.filter(
      (m) => !sortedSet.has(m.id) && !bypassedSet.has(m.id)
    );
  }, [bypassedIds, filteredModels, sessionSortedIds]);

  // Put skipped cards at the back of the queue so unskipped items are evaluated first
  const orderedDeck = useMemo(() => {
    if (eligibleModels.length === 0) return [];
    if (skippedIds.length === 0) return eligibleModels;

    const skipRank = new Map<string, number>();
    skippedIds.forEach((id, idx) => skipRank.set(id, idx));

    const unskipped: ModelRecord[] = [];
    const skipped: ModelRecord[] = [];
    for (const model of eligibleModels) {
      if (skipRank.has(model.id)) {
        skipped.push(model);
      } else {
        unskipped.push(model);
      }
    }
    skipped.sort((a, b) => (skipRank.get(a.id) ?? 0) - (skipRank.get(b.id) ?? 0));
    return [...unskipped, ...skipped];
  }, [eligibleModels, skippedIds]);

  const activeModel = orderedDeck[0] ?? null;
  const nextModel = orderedDeck[1] ?? null;

  const activeTierMeta = useMemo(() => {
    if (!activeModel) return null;
    if (activeModel.tierId === 'inbox') {
      return { name: data.inbox.name, color: data.inbox.color };
    }
    const found = sortedTiers.find((t) => t.id === activeModel.tierId);
    return found
      ? { name: found.name, color: found.color }
      : { name: data.inbox.name, color: data.inbox.color };
  }, [activeModel, data.inbox, sortedTiers]);

  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const triggerFlash = useCallback((color: string) => {
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    setFlashColor(color);
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setFlashColor(null);
    }, 260);
  }, []);

  const handleAssignTier = useCallback(
    (targetTierId: string, color: string) => {
      if (!activeModel) return;

      const currentModelId = activeModel.id;
      const currentTierId = activeModel.tierId;
      const currentOrder = activeModel.order;
      const currentReviewedAt = activeModel.lastReviewedAt;

      setDeckHistory((prev) => [
        ...prev.slice(-49),
        {
          action: 'sort',
          modelId: currentModelId,
          previousTierId: currentTierId,
          previousOrder: currentOrder,
          previousReviewedAt: currentReviewedAt,
          previousSkippedIds: [...skippedIds],
          previousSortedIds: [...sessionSortedIds],
          previousBypassedIds: [...bypassedIds],
        },
      ]);

      // Remove from skipped list if it was skipped earlier
      setSkippedIds((prev) => prev.filter((id) => id !== currentModelId));

      // Mark model as sorted for this session so it never loops back
      setSessionSortedIds((prev) =>
        prev.includes(currentModelId) ? prev : [...prev, currentModelId]
      );

      triggerFlash(color);

      if (currentTierId === targetTierId) {
        // Confirmed in current tier: mark reviewed
        markModelReviewed(currentModelId, false);
      } else {
        moveModelToTier(currentModelId, targetTierId);
      }

      setSessionSorted((c) => c + 1);
    },
    [
      activeModel,
      bypassedIds,
      markModelReviewed,
      moveModelToTier,
      sessionSortedIds,
      skippedIds,
      triggerFlash,
    ]
  );

  const handleSkip = useCallback(() => {
    if (!activeModel) return;

    const currentModelId = activeModel.id;
    const currentTierId = activeModel.tierId;
    const currentOrder = activeModel.order;
    const currentReviewedAt = activeModel.lastReviewedAt;

    setDeckHistory((prev) => [
      ...prev.slice(-49),
      {
        action: 'skip',
        modelId: currentModelId,
        previousTierId: currentTierId,
        previousOrder: currentOrder,
        previousReviewedAt: currentReviewedAt,
        previousSkippedIds: [...skippedIds],
        previousSortedIds: [...sessionSortedIds],
        previousBypassedIds: [...bypassedIds],
      },
    ]);

    // If already skipped once during this pass, bypass it from the queue so it doesn't loop endlessly
    if (skippedIds.includes(currentModelId)) {
      setSkippedIds((prev) => prev.filter((id) => id !== currentModelId));
      setBypassedIds((prev) =>
        prev.includes(currentModelId) ? prev : [...prev, currentModelId]
      );
    } else {
      // Put at the back of the queue for the current pass
      setSkippedIds((prev) => [...prev, currentModelId]);
    }
  }, [activeModel, bypassedIds, sessionSortedIds, skippedIds]);

  const handleUndo = useCallback(() => {
    if (deckHistory.length === 0) return;
    const last = deckHistory[deckHistory.length - 1];
    setDeckHistory((prev) => prev.slice(0, -1));
    setSkippedIds(last.previousSkippedIds);
    setSessionSortedIds(last.previousSortedIds);
    setBypassedIds(last.previousBypassedIds);

    if (last.action === 'sort') {
      const exists = data.models.some((m) => m.id === last.modelId);
      if (exists) {
        moveModelToTier(last.modelId, last.previousTierId, last.previousOrder, false);
        updateModel(last.modelId, { lastReviewedAt: last.previousReviewedAt });
        setSessionSorted((c) => Math.max(0, c - 1));
      }
      notify('Undid last card sort', 'info');
    } else {
      notify('Restored skipped card', 'info');
    }
  }, [data.models, deckHistory, moveModelToTier, notify, updateModel]);

  const handleRestartDeck = useCallback(() => {
    setSkippedIds([]);
    setSessionSortedIds([]);
    setBypassedIds([]);
    setDeckHistory([]);
    setSessionSorted(0);
    notify('Deck session restarted', 'info');
  }, [notify]);

  const handleReviewSkipped = useCallback(() => {
    setSkippedIds([]);
    setBypassedIds([]);
    notify('Reviewing skipped cards', 'info');
  }, [notify]);

  const skipUsernameBlurCommitRef = useRef(false);

  useEffect(() => {
    setUsernameDraft(activeModel?.username ?? '');
  }, [activeModel?.id, activeModel?.username]);

  const commitUsernameDraft = useCallback(() => {
    if (skipUsernameBlurCommitRef.current) {
      skipUsernameBlurCommitRef.current = false;
      return;
    }
    if (!activeModel) return;
    const clean = sanitizeUsername(usernameDraft);
    if (!clean) {
      setUsernameDraft(activeModel.username);
      notify('Username cannot be empty.', 'error');
      return;
    }
    if (clean === activeModel.username) {
      setUsernameDraft(clean);
      return;
    }
    const res = updateModel(activeModel.id, { username: clean }, true);
    if (!res.ok) {
      setUsernameDraft(activeModel.username);
      notify(res.error || 'Could not update username.', 'error');
      return;
    }
    setUsernameDraft(clean);
  }, [activeModel, notify, updateModel, usernameDraft]);

  // Global keyboard sorting listener for Rapid Sorter
  useEffect(() => {
    if (hasOpenModal) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // Pressing Escape inside an inspector field returns focus to keyboard sorting
      if (e.key === 'Escape' && isEditableTarget(e.target)) {
        (e.target as HTMLElement).blur();
        return;
      }

      if (isEditableTarget(e.target)) return;

      const keyUpper = e.key.toUpperCase();

      if (keyUpper === 'Z' || e.key === 'Backspace') {
        if (deckHistory.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (!activeModel) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        handleSkip();
        return;
      }

      if (keyUpper === 'K' || e.key === 'Enter') {
        e.preventDefault();
        handleAssignTier(activeModel.tierId, activeTierMeta?.color || '#10B981');
        return;
      }

      const matchedTier = sortedTiers.find(
        (t) => t.hotkey && t.hotkey.toUpperCase() === keyUpper
      );
      if (matchedTier) {
        e.preventDefault();
        handleAssignTier(matchedTier.id, matchedTier.color);
        return;
      }

      if (data.inbox.hotkey && data.inbox.hotkey.toUpperCase() === keyUpper) {
        e.preventDefault();
        handleAssignTier('inbox', data.inbox.color);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeModel,
    activeTierMeta?.color,
    data.inbox.color,
    data.inbox.hotkey,
    deckHistory.length,
    handleAssignTier,
    handleSkip,
    handleUndo,
    hasOpenModal,
    sortedTiers,
  ]);

  const handlePickImage = async () => {
    if (!activeModel) return;
    const res = await desktopBridge.openImageFile();
    if (!res.canceled && res.mediaUrl) {
      updateModel(activeModel.id, { thumbnail: res.mediaUrl });
      notify('Thumbnail updated', 'success');
    }
  };

  const handleAddCustomLink = () => {
    if (!activeModel) return;
    const cleanUrl = normalizeExternalUrl(newLinkUrl);
    if (!cleanUrl) return;
    const newItem: CustomLink = {
      id: `lnk_${Date.now()}`,
      label: newLinkLabel.trim() || 'Recording',
      url: cleanUrl,
    };
    updateModel(activeModel.id, {
      customLinks: [...activeModel.customLinks, newItem],
    });
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handleRemoveCustomLink = (linkId: string) => {
    if (!activeModel) return;
    updateModel(activeModel.id, {
      customLinks: activeModel.customLinks.filter((l) => l.id !== linkId),
    });
  };

  const handleDeleteCurrent = () => {
    if (!activeModel) return;
    onRequestDelete([activeModel]);
  };

  const countForFilter = (id: string) =>
    id === 'all'
      ? data.models.length
      : data.models.filter((m) => m.tierId === id).length;

  const showHints = data.settings.showKeyboardHints;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Sub-header Deck Controls */}
      <div className="px-5 py-3 border-b border-white/[0.07] liquid-bar flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-400">Deck:</span>
            <select
              value={sourceFilter}
              onChange={(e) => {
                setSkippedIds([]);
                setSessionSortedIds([]);
                setBypassedIds([]);
                setDeckHistory([]);
                setSessionSorted(0);
                updateSettings({ deckSourceFilter: e.target.value });
                e.currentTarget.blur();
              }}
              className="studio-input !w-auto text-xs font-medium !py-1.5 cursor-pointer"
            >
              <option value="__due__">
                Review Queue (Due + Strikes) ({reviewQueueCount})
              </option>
              <option value="inbox">
                {data.inbox.name} ({countForFilter('inbox')})
              </option>
              <option value="all">
                All Models ({countForFilter('all')})
              </option>
              {sortedTiers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({countForFilter(t.id)})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              setPendingWatchlistOnly((v) => !v);
              setSkippedIds([]);
              setSessionSortedIds([]);
              setBypassedIds([]);
              setDeckHistory([]);
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              pendingWatchlistOnly
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-slate-200'
            }`}
          >
            {pendingWatchlistOnly ? '✓ Not Yet on CBExplorer' : 'Filter: Not on CBExplorer'}
          </button>

          <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-slate-400">
            <span>
              <strong className="text-slate-100">{orderedDeck.length}</strong> in queue
            </span>
            <span className="text-slate-400">•</span>
            <span>
              <strong className="text-indigo-300">{sessionSorted}</strong> sorted this session
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center p-0.5 rounded-xl bg-white/[0.04] border border-white/10">
            <button
              type="button"
              onClick={onOpenDataGrid}
              title="Open Data Grid table for bulk editing & sorting (Ctrl+4)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <Table2 className="w-3.5 h-3.5 text-indigo-400" />
              <span>Grid</span>
              {showHints && <kbd className="kbd-cap text-[9px]">Ctrl+4</kbd>}
            </button>
            {onOpenVisualBoard && (
              <button
                type="button"
                onClick={onOpenVisualBoard}
                title="Open Visual Board for column-based organization (Ctrl+3)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors"
              >
                <LayoutGrid className="w-3.5 h-3.5 text-indigo-400" />
                <span>Board</span>
                {showHints && <kbd className="kbd-cap text-[9px]">Ctrl+3</kbd>}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenImport}
            title="Add or import new models to library (Ctrl+I)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-all active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>

          <button
            type="button"
            onClick={handleUndo}
            disabled={deckHistory.length === 0}
            title="Undo last sort or skip (Z or Backspace)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.04] border border-white/10 text-slate-200 hover:bg-white/[0.09] disabled:opacity-35 disabled:pointer-events-none transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Undo
            {showHints && <kbd className="kbd-cap ml-0.5">Z</kbd>}
          </button>

          <button
            type="button"
            onClick={() => setShowInspector((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              showInspector
                ? 'bg-indigo-600/25 border-indigo-400/45 text-white'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white hover:bg-white/[0.09]'
            }`}
          >
            {showInspector ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            Inspector
          </button>
        </div>
      </div>

      {/* Main Split Stage */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Center Deck Stage */}
        <div className="flex-1 flex flex-col items-center justify-between p-4 sm:p-5 overflow-y-auto relative">
          {!activeModel ? (
            <div className="my-auto max-w-md text-center space-y-4 p-8 rounded-2xl liquid-card-3d">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                {data.models.length === 0 ? (
                  <Upload className="w-6 h-6 text-indigo-300" />
                ) : (
                  <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                )}
              </div>

              {data.models.length === 0 ? (
                <>
                  <div>
                    <h3 className="text-lg font-semibold text-white">
                      Your Model Deck is Empty
                    </h3>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      Import a CSV or paste usernames/URLs to automatically sanitize handles,
                      generate CBHours, CBExplorer & ArchiveBate links, and sort rapidly with hotkeys.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onOpenImport}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25 transition-all"
                    >
                      <Plus className="w-4 h-4" />
                      Import CSV / Paste List
                    </button>
                    <button
                      type="button"
                      onClick={loadDemoModels}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      Load 5 Sample Models
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <h3 className="text-lg font-semibold text-white">
                      Queue Complete!
                    </h3>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      {sessionSorted > 0
                        ? `All done! You sorted ${sessionSorted} model${sessionSorted === 1 ? '' : 's'} in this session.`
                        : 'No remaining models match the active deck filter.'}
                      {bypassedIds.length > 0 && ` (${bypassedIds.length} skipped)`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    {bypassedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleReviewSkipped}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-500/40 transition-colors shadow-sm"
                      >
                        Review Skipped Models ({bypassedIds.length})
                      </button>
                    )}
                    {sessionSorted > 0 && (
                      <button
                        type="button"
                        onClick={handleRestartDeck}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition-colors"
                      >
                        Restart Deck Session
                      </button>
                    )}
                    {sourceFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => updateSettings({ deckSourceFilter: 'all' })}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
                      >
                        Browse All Models ({data.models.length})
                      </button>
                    )}
                    {pendingWatchlistOnly && (
                      <button
                        type="button"
                        onClick={() => setPendingWatchlistOnly(false)}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition-colors"
                      >
                        Show Watchlisted Too
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenImport}
                      className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/10 transition-colors"
                    >
                      Import More
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (() => {
            const activeKey = activeModel.username.toLowerCase();
            const liveRoom = liveRoomsByUsername[activeKey];
            const isLive = Boolean(liveRoom);
            const st = reviewHelper.getStatus(activeModel, isLive);
            const scrub = vaultScrubByUser.get(activeKey);
            const vCounts = vaultCountsByUser.get(activeKey) ?? {
              recs: 0,
              clips: 0,
              snaps: 0,
            };
            const activitySummary = computeActivitySummary(activeModel);
            const basePoster =
              resolveMediaSrc(activeModel.thumbnail) || scrub?.snapshotUrls[0] || '';

            return (
              <div className="w-full max-w-4xl my-auto flex flex-col items-center gap-3.5">
                {/* Stacked Two-Column Decision Card */}
                <div className="relative w-full">
                  {nextModel && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-4 -bottom-2 h-full rounded-2xl liquid-card-3d opacity-55 pointer-events-none"
                    />
                  )}

                  <div
                    key={activeModel.id}
                    className="relative rounded-2xl liquid-card-3d p-3.5 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch animate-card-enter transition-shadow"
                    style={
                      flashColor
                        ? {
                            boxShadow: `0 0 0 2px ${flashColor}, 0 24px 60px -12px ${flashColor}55`,
                          }
                        : undefined
                    }
                  >
                    {/* LEFT COLUMN: True 16:9 Media / Storyboard Scrub + Compact Links Bar */}
                    <div className="lg:col-span-5 flex flex-col justify-between gap-2.5">
                      <div
                        onMouseMove={(e) => {
                          if (!scrub) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          if (rect.width <= 0) return;
                          const ratio = Math.min(
                            0.99,
                            Math.max(0, (e.clientX - rect.left) / rect.width)
                          );
                          setCardScrubRatio(ratio);
                        }}
                        onMouseLeave={() => setCardScrubRatio(null)}
                        className={`relative aspect-video w-full rounded-xl bg-black/70 border border-white/10 overflow-hidden group ${
                          scrub ? 'cursor-ew-resize' : ''
                        }`}
                      >
                        {basePoster ? (
                          <img
                            src={basePoster}
                            alt={activeModel.username}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div
                            className={`w-full h-full bg-gradient-to-br ${getAvatarGradient(
                              activeModel.username
                            )} flex items-center justify-center`}
                          >
                            <span className="text-4xl font-bold text-white/85 tracking-wider">
                              {getInitials(activeModel.displayName || activeModel.username)}
                            </span>
                          </div>
                        )}

                        {scrub && (
                          <StoryboardHoverOverlay
                            storyboardUrl={scrub.storyboardUrl}
                            snapshotUrls={scrub.snapshotUrls}
                            hoverRatio={cardScrubRatio}
                            label={scrub.storyboardUrl ? 'Vault Storyboard' : undefined}
                          />
                        )}

                        {/* Top-Left Live / Offline Badge */}
                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 pointer-events-none">
                          {liveRoom ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/90 text-white shadow">
                              <Radio className="w-2.5 h-2.5 animate-pulse" />
                              LIVE · {liveRoom.numUsers.toLocaleString()}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/75 text-slate-300 border border-white/15">
                              OFFLINE
                            </span>
                          )}
                        </div>

                        {/* Top-Right Scrub Hint */}
                        {scrub && cardScrubRatio === null && (
                          <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md text-[10px] font-medium bg-black/75 text-slate-200 border border-white/10 backdrop-blur-sm pointer-events-none">
                            {scrub.storyboardUrl
                              ? 'Hover scrub'
                              : `${Math.min(8, scrub.snapshotUrls.length)} snaps`}
                          </div>
                        )}

                        {/* Bottom Quick Controls Overlay */}
                        <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSilentPreview(activeModel)}
                            title="Open Silent Live Stage (muted)"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-600/90 hover:bg-indigo-500 text-white shadow transition-colors"
                          >
                            <MonitorPlay className="w-3.5 h-3.5" />
                            <span>Watch Live</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleModelAutoDvr(activeModel.id)}
                            title="Toggle Auto-DVR when Public Live"
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              activeModel.autoDvr
                                ? 'bg-rose-600/85 border-rose-300/60 text-white'
                                : 'bg-black/65 border-white/20 text-slate-200 hover:bg-black/85'
                            }`}
                          >
                            <Radio
                              className={`w-3 h-3 ${
                                activeModel.autoDvr ? 'animate-pulse text-white' : 'text-rose-400'
                              }`}
                            />
                            <span>{activeModel.autoDvr ? 'DVR ON' : 'Auto-DVR'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Compact Links Bar anchored cleanly under preview */}
                      <div className="px-2.5 py-1.5 rounded-xl bg-black/25 border border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                          Links
                        </span>
                        <LinkPillGroup
                          username={activeModel.username}
                          originalLink={activeModel.originalLink}
                          customLinks={activeModel.customLinks}
                          variant="compact"
                          showOpenAll
                        />
                      </div>
                    </div>

                    {/* RIGHT COLUMN: Uniform-Footprint Identity, Telemetry, Watchlist & Strikes */}
                    <div className="lg:col-span-7 flex flex-col justify-between gap-2.5 min-w-0">
                      <div className="space-y-2.5">
                        {/* Identity & Top Actions */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white truncate">
                                {activeModel.displayName || activeModel.username}
                              </h2>
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0"
                                style={{
                                  backgroundColor: `${activeTierMeta?.color ?? '#94A3B8'}18`,
                                  borderColor: `${activeTierMeta?.color ?? '#94A3B8'}45`,
                                  color: activeTierMeta?.color ?? '#E2E8F0',
                                }}
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: activeTierMeta?.color }}
                                />
                                {activeTierMeta?.name}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono text-indigo-300/90">
                              <span>@{activeModel.username}</span>
                              <span className="text-slate-500 font-sans">•</span>
                              <span className="font-sans text-[11px] text-slate-400">
                                Reviewed{' '}
                                {formatRelativeAge(
                                  activeModel.lastReviewedAt || activeModel.updatedAt
                                )}
                              </span>

                              {!isLive && st.offlineBadge && (
                                <span
                                  title={`Offline for ${st.daysOffline ?? 14}+ days`}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold border ${
                                    st.offlineBadge === 'red'
                                      ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                                      : 'bg-pink-500/20 text-pink-200 border-pink-400/40'
                                  }`}
                                >
                                  <Clock className="w-2.5 h-2.5" />
                                  {st.offlineBadgeLabel}
                                </span>
                              )}

                              {st.isDueForReview && (
                                <span
                                  title={`Due for periodic re-sort (reviewed ${st.daysSinceReview}d ago)`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-amber-500/20 text-amber-200 border border-amber-500/35"
                                >
                                  <Clock className="w-2.5 h-2.5" />
                                  Re-sort Due
                                </span>
                              )}

                              {skippedIds.includes(activeModel.id) && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-sans font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  Skipped earlier
                                </span>
                              )}

                              {activeModel.tierId === 'inbox' &&
                                (activeModel.autoDemotedFromTierName ||
                                  activeModel.autoDemotedFromTierId) &&
                                (() => {
                                  const prevTier = activeModel.autoDemotedFromTierId
                                    ? data.tiers.find((t) => t.id === activeModel.autoDemotedFromTierId)
                                    : undefined;
                                  const prevName =
                                    prevTier?.name || activeModel.autoDemotedFromTierName;
                                  if (!prevName) return null;
                                  return (
                                    <>
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-amber-500/15 text-amber-200 border border-amber-400/35">
                                        Previously: {prevName}
                                      </span>
                                      {prevTier && (
                                        <button
                                          type="button"
                                          onClick={() => handleAssignTier(prevTier.id, prevTier.color)}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/45 transition-colors"
                                        >
                                          <RotateCcw className="w-2.5 h-2.5" />
                                          Restore to {prevTier.name}
                                        </button>
                                      )}
                                    </>
                                  );
                                })()}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {onEditModel && (
                              <button
                                type="button"
                                onClick={() => onEditModel(activeModel)}
                                title="Open Full Case File"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-indigo-500/20 text-slate-200 border border-white/10 hover:border-indigo-400/40 transition-colors"
                              >
                                <FileText className="w-3.5 h-3.5 text-cyan-300" />
                                <span>Case File</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleDeleteCurrent}
                              title="Delete model"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-white/[0.08] transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Uniform 4-Metric Telemetry Strip */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center">
                          <div className="px-2 py-1.5 rounded-lg bg-black/30 border border-white/[0.07] min-w-0">
                            <div className="text-[10px] text-slate-400">30d Hours</div>
                            <div className="text-xs font-mono font-semibold text-white mt-0.5">
                              {activitySummary.tracked30DayHours.toFixed(1)}h
                            </div>
                          </div>
                          <div className="px-2 py-1.5 rounded-lg bg-black/30 border border-white/[0.07] min-w-0">
                            <div className="text-[10px] text-slate-400">Active Days</div>
                            <div className="text-xs font-mono font-semibold text-white mt-0.5">
                              {activitySummary.activeDaysLast30} / 30d
                            </div>
                          </div>
                          <div className="px-2 py-1.5 rounded-lg bg-black/30 border border-white/[0.07] min-w-0">
                            <div className="text-[10px] text-slate-400">Vault Media</div>
                            <div className="text-xs font-mono font-semibold text-indigo-300 mt-0.5">
                              {vCounts.recs + vCounts.clips}v · {vCounts.snaps}s
                            </div>
                          </div>
                          <div className="px-2 py-1.5 rounded-lg bg-black/30 border border-white/[0.07] min-w-0">
                            <div className="text-[10px] text-slate-400">Peak Window</div>
                            <div
                              className="text-[11px] font-mono font-semibold text-emerald-300 mt-0.5 truncate"
                              title={activitySummary.peakWindowLabel || 'Not synced'}
                            >
                              {activitySummary.peakWindowLabel || 'Not synced'}
                            </div>
                          </div>
                        </div>

                        {/* Tags & Notes (if present) */}
                        {(activeModel.notes.trim() || activeModel.tags.length > 0) && (
                          <div className="space-y-1.5">
                            {activeModel.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {activeModel.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-indigo-500/12 text-indigo-200 border border-indigo-500/25"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            {activeModel.notes.trim() && (
                              <p className="text-xs text-slate-300 leading-relaxed bg-white/[0.03] border border-white/[0.06] rounded-xl px-2.5 py-1.5 line-clamp-2 whitespace-pre-wrap">
                                {activeModel.notes}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Uniform Bottom Control Slot: Watchlist + Standing/Strikes */}
                      <div className="space-y-2 pt-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <CbexplorerToggle
                            checked={activeModel.cbexplorerAdded}
                            onToggle={() => toggleCbexplorer(activeModel.id)}
                          />

                          {!(
                            activeModel.pendingTierReview ||
                            hasPendingStrikeReview(activeModel) ||
                            (activeModel.strikeScore ?? 0) !== 0
                          ) && (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-medium bg-black/25 text-slate-400 border border-white/[0.07]">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/75" />
                              Standing: Clean (0)
                            </span>
                          )}
                        </div>

                        {(activeModel.pendingTierReview ||
                          hasPendingStrikeReview(activeModel) ||
                          (activeModel.strikeScore ?? 0) !== 0) && (
                          <TierReviewVerdictPanel
                            model={activeModel}
                            compact
                            onVerdictComplete={() => {
                              setSessionSorted((n) => n + 1);
                              setSessionSortedIds((prev) =>
                                prev.includes(activeModel.id) ? prev : [...prev, activeModel.id]
                              );
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Sticky Bottom Hotkey Action Dock */}
                <div className="w-full space-y-2.5 pt-1">
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleAssignTier(
                          activeModel.tierId,
                          activeTierMeta?.color || '#10B981'
                        )
                      }
                      title="Keep in current playlist and mark reviewed (K or Enter)"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-100 border border-emerald-400/45 transition-all active:scale-[0.98]"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Keep</span>
                      {showHints && <kbd className="kbd-cap ml-0.5">K</kbd>}
                    </button>

                    {sortedTiers.length === 0 ? (
                      <button
                        type="button"
                        onClick={onOpenTierManager}
                        className="px-4 py-2 rounded-xl text-xs font-medium bg-indigo-500/15 text-indigo-200 border border-indigo-500/35 hover:bg-indigo-500/25 transition-colors"
                      >
                        + Create Custom Tiers in Tier Manager
                      </button>
                    ) : (
                      sortedTiers.map((tier) => (
                        <button
                          key={tier.id}
                          type="button"
                          onClick={() => handleAssignTier(tier.id, tier.color)}
                          className={`group relative inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border transition-all active:scale-[0.98] ${
                            activeModel.tierId === tier.id
                              ? 'bg-[#1E2538] text-white ring-1 ring-white/20'
                              : 'bg-[#161B28] hover:bg-[#1E2436] text-slate-100'
                          }`}
                          style={{
                            borderColor: `${tier.color}55`,
                          }}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: tier.color }}
                          />
                          <span>{tier.name}</span>
                          {showHints && tier.hotkey && (
                            <kbd className="kbd-cap ml-0.5">{tier.hotkey}</kbd>
                          )}
                        </button>
                      ))
                    )}

                    {sourceFilter !== 'inbox' && (
                      <button
                        type="button"
                        onClick={() => handleAssignTier('inbox', data.inbox.color)}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium bg-[#141822] hover:bg-[#1C2130] text-slate-300 border border-white/15 transition-all"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: data.inbox.color }}
                        />
                        <span>{data.inbox.name}</span>
                        {showHints && data.inbox.hotkey && (
                          <kbd className="kbd-cap">{data.inbox.hotkey}</kbd>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleSkip}
                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium bg-white/[0.04] hover:bg-white/[0.09] text-slate-300 border border-white/10 transition-all active:scale-[0.98]"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      <span>Skip</span>
                      {showHints && <kbd className="kbd-cap">Space</kbd>}
                    </button>
                  </div>

                  {showHints && (
                    <div className="flex items-center justify-center gap-3 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Keyboard className="w-3.5 h-3.5" />
                        Tier keys: Move
                      </span>
                      <span>•</span>
                      <span>K / Enter: Keep Reviewed</span>
                      <span>•</span>
                      <span>Space: Skip</span>
                      <span>•</span>
                      <span>Z / Backspace: Undo</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Right Quick-Edit Panel — 3D Opaque Liquid Glass Floating (Overlay Drawer on <= 1024px) */}
        {showInspector && (
          <>
            {/* Backdrop for overlay drawer on screens <= 1024px */}
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm z-20 xl:hidden transition-opacity"
              onClick={() => setShowInspector(false)}
              aria-hidden="true"
            />
            <aside className="absolute inset-y-0 right-0 z-30 w-80 max-w-[calc(100%-1.5rem)] my-2 mr-2.5 mb-2.5 rounded-2xl liquid-sidebar-3d flex flex-col min-h-0 overflow-hidden shadow-2xl xl:relative xl:inset-auto xl:z-10 xl:w-80 2xl:w-96 xl:shrink-0 xl:shadow-none transition-all duration-300">
              <div className="px-4 py-3 border-b border-white/[0.08] bg-white/[0.02] backdrop-blur-md flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Inspector &amp; Heatmap
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-slate-500 hidden sm:inline">
                    Press <kbd className="kbd-cap text-[10px] h-4 min-w-4">Esc</kbd> to resume hotkeys
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowInspector(false)}
                    title="Close Quick-Edit drawer"
                    className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 xl:hidden"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

            {!activeModel ? (
              <div className="p-6 text-xs text-slate-500 text-center my-auto">
                Select or import a model to edit notes, tags, thumbnail, and recording links here.
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-5">
                {/* Identity */}
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Username
                      </label>
                      <input
                        type="text"
                        value={usernameDraft}
                        onChange={(e) => setUsernameDraft(e.target.value)}
                        onBlur={commitUsernameDraft}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitUsernameDraft();
                            (e.target as HTMLInputElement).blur();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            skipUsernameBlurCommitRef.current = true;
                            setUsernameDraft(activeModel.username);
                            (e.target as HTMLInputElement).blur();
                          }
                        }}
                        className="studio-input text-xs font-mono py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={activeModel.displayName}
                        onChange={(e) =>
                          updateModel(activeModel.id, { displayName: e.target.value })
                        }
                        placeholder="Optional label"
                        className="studio-input text-xs py-1.5"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Original Link
                    </label>
                    <input
                      type="text"
                      value={activeModel.originalLink}
                      onChange={(e) =>
                        updateModel(activeModel.id, { originalLink: e.target.value })
                      }
                      placeholder="https://chaturbate.com/..."
                      className="studio-input text-xs py-1.5"
                    />
                  </div>
                </div>

                {/* Thumbnail */}
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <ImageIcon className="w-3.5 h-3.5" />
                    Profile Thumbnail (URL or Local File)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={activeModel.thumbnail}
                      onChange={(e) =>
                        updateModel(activeModel.id, { thumbnail: e.target.value })
                      }
                      placeholder="https://... or local path"
                      className="studio-input text-xs py-1.5"
                    />
                    <button
                      type="button"
                      onClick={handlePickImage}
                      title="Browse local image file"
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] border border-white/10 text-slate-200 hover:bg-white/[0.12] shrink-0 inline-flex items-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Browse
                    </button>
                  </div>
                </div>

                {/* CBExplorer Activity & Heatmap */}
                <ActivityHeatmap model={activeModel} compact />

                {/* Notes */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Activity Notes (hours, quality, details)
                  </label>
                  <textarea
                    rows={4}
                    value={activeModel.notes}
                    onChange={(e) =>
                      updateModel(activeModel.id, { notes: e.target.value })
                    }
                    placeholder="Usual streaming hours, A/V quality, preferences..."
                    className="studio-input text-xs resize-y leading-relaxed"
                  />
                </div>

                {/* Tags */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Niche Tags
                  </label>
                  <TagInput
                    tags={activeModel.tags}
                    onChange={(tags) => updateModel(activeModel.id, { tags })}
                    suggestions={allKnownTags}
                  />
                </div>

                {/* Custom Recording Links */}
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                    <Link2 className="w-3.5 h-3.5" />
                    Custom Recording Links
                  </label>

                  {activeModel.customLinks.length > 0 && (
                    <div className="space-y-1.5">
                      {activeModel.customLinks.map((lnk) => (
                        <div
                          key={lnk.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.07] text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => void desktopBridge.openExternal(lnk.url)}
                            className="flex items-center gap-1.5 text-amber-200 hover:underline truncate text-left"
                            title={lnk.url}
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate font-medium">{lnk.label}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveCustomLink(lnk.id)}
                            className="text-slate-500 hover:text-rose-300 shrink-0"
                            title="Remove link"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-5 gap-1.5">
                    <input
                      type="text"
                      value={newLinkLabel}
                      onChange={(e) => setNewLinkLabel(e.target.value)}
                      placeholder="Label"
                      className="col-span-2 studio-input text-xs py-1.5"
                    />
                    <input
                      type="text"
                      value={newLinkUrl}
                      onChange={(e) => setNewLinkUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomLink();
                        }
                      }}
                      placeholder="https://..."
                      className="col-span-3 studio-input text-xs py-1.5"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCustomLink}
                    disabled={!newLinkUrl.trim()}
                    className="w-full py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 disabled:opacity-40 transition-colors"
                  >
                    + Add Recording Link
                  </button>
                </div>
              </div>
            )}
          </aside>
        </>
      )}
      </div>
    </div>
  );
};
