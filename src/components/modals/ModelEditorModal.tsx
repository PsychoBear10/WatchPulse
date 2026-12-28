import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Link2,
  Lock,
  MonitorPlay,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Unlock,
  Users,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import { CustomLink, DvrQualityCap, ModelRecord, VaultOverviewData } from '../../types/models';
import {
  computeActivitySummary,
  getUsuallyLiveNowMeta,
} from '../../utils/activityStats';
import {
  buildTierPeerHoursIndex,
  computeCaseFileAnalytics,
} from '../../utils/caseFileAnalytics';
import { AnimatedNumber } from '../common/AnimatedNumber';
import { getAvatarGradient, getInitials, resolveMediaSrc } from '../../utils/media';
import { formatRelativeAge, getModelReviewStatus } from '../../utils/review';
import {
  buildModelUrls,
  buildOriginalProfileUrl,
  cleanExternalVodInput,
  isLocalVodPath,
  normalizeExternalUrl,
  sanitizeUsername,
} from '../../utils/sanitizer';
import {
  formatDvrPauseRemaining,
  DVR_PAUSE_PRESETS,
} from '../../utils/dvrPause';
import { ActivityHeatmap } from '../common/ActivityHeatmap';
import { CbexplorerToggle } from '../common/CbexplorerToggle';
import { HoldToDeleteButton } from '../common/HoldToDeleteButton';
import { LinkPillGroup } from '../common/LinkPillGroup';
import { ModalShell } from '../common/ModalShell';
import { SlidingPillTrack } from '../common/SlidingPillTrack';
import { TagInput } from '../common/TagInput';
import { TierReviewVerdictPanel } from '../common/TierReviewVerdictPanel';

type CaseDossierTab = 'overview' | 'surveillance' | 'conduct' | 'evidence';

function formatCaseBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface ModelEditorModalProps {
  model: ModelRecord | null;
  onClose: () => void;
  onRequestDelete: (models: ModelRecord[], options?: { skipConfirm?: boolean }) => void;
  onOpenVaultForModel?: (username: string) => void;
  onOpenStageForModel?: (model: ModelRecord) => void;
  onStepModel?: (direction: -1 | 1) => void;
  stepperPosition?: { index: number; total: number } | null;
}

export const ModelEditorModal: React.FC<ModelEditorModalProps> = ({
  model,
  onClose,
  onRequestDelete,
  onOpenVaultForModel,
  onOpenStageForModel,
  onStepModel,
  stepperPosition,
}) => {
  const {
    data,
    proxyStatus,
    allKnownTags,
    liveRoomsByUsername,
    activeRecordingsByUsername,
    updateModel,
    moveModelToTier,
    toggleModelAutoDvr,
    pauseModelAutoDvr,
    syncModelActivity,
    notify,
  } = useAppStore();

  const [activeTab, setActiveTab] = useState<CaseDossierTab>('overview');
  const [tabDir, setTabDir] = useState<'right' | 'left'>('right');
  const [vaultStats, setVaultStats] = useState<VaultOverviewData | null>(null);
  const [syncingTelemetry, setSyncingTelemetry] = useState(false);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [originalLink, setOriginalLink] = useState('');
  const [tierId, setTierId] = useState('inbox');
  const [cbexplorerAdded, setCbexplorerAdded] = useState(false);
  const [autoDvr, setAutoDvr] = useState(false);
  const [dvrQualityCap, setDvrQualityCap] = useState<DvrQualityCap | ''>('');
  const [thumbnailPinned, setThumbnailPinned] = useState(false);
  const [thumbnail, setThumbnail] = useState('');
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [customLinks, setCustomLinks] = useState<CustomLink[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  const initializedModelIdRef = useRef<string | null>(null);
  const sessionPickedThumbsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!model) {
      initializedModelIdRef.current = null;
      sessionPickedThumbsRef.current = [];
      return;
    }
    if (initializedModelIdRef.current === model.id) {
      return;
    }
    initializedModelIdRef.current = model.id;
    sessionPickedThumbsRef.current = [];
    setUsername(model.username);
    setDisplayName(model.displayName);
    setOriginalLink(model.originalLink?.trim() || buildOriginalProfileUrl(model.username));
    setTierId(model.tierId);
    setCbexplorerAdded(model.cbexplorerAdded);
    setAutoDvr(Boolean(model.autoDvr));
    setDvrQualityCap(model.dvrQualityCap ?? '');
    setThumbnailPinned(Boolean(model.thumbnailPinned));
    setThumbnail(model.thumbnail);
    setNotes(model.notes);
    setTags(model.tags);
    setCustomLinks(model.customLinks);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setVaultStats(null);
    if (desktopBridge.isElectron()) {
      void desktopBridge
        .listVaultMedia(model.username)
        .then(setVaultStats)
        .catch(() => setVaultStats(null));
    }
  }, [model?.id]);

  useEffect(() => {
    if (model) setTierId(model.tierId);
  }, [model?.tierId]);

  useEffect(() => {
    if (model) setAutoDvr(Boolean(model.autoDvr));
  }, [model?.autoDvr]);

  useEffect(() => {
    if (model) setDvrQualityCap(model.dvrQualityCap ?? '');
  }, [model?.dvrQualityCap]);

  useEffect(() => {
    if (model) setCbexplorerAdded(Boolean(model.cbexplorerAdded));
  }, [model?.cbexplorerAdded]);

  useEffect(() => {
    if (model) setThumbnailPinned(Boolean(model.thumbnailPinned));
  }, [model?.thumbnailPinned]);

  useEffect(() => {
    if (model) setTags(model.tags);
  }, [model?.tags]);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const tierPeerHoursIndex = useMemo(
    () => buildTierPeerHoursIndex(data.models),
    [data.models]
  );

  const caseTelemetry = useMemo(() => {
    if (!model) return null;
    const uname = model.username.toLowerCase();
    const currentTier = data.tiers.find((t) => t.id === model.tierId);
    const liveRoom = liveRoomsByUsername[uname];
    const activeRec = activeRecordingsByUsername[uname];
    const activitySummary = computeActivitySummary(model);
    const usuallyMeta = getUsuallyLiveNowMeta(model);
    const reviewStatus = getModelReviewStatus(
      model,
      currentTier,
      data.settings.defaultReviewCadenceDays,
      data.settings.staleOfflineDays,
      Date.now(),
      data.settings.reviewSpreadDays ?? 7,
      undefined,
      Boolean(liveRoom)
    );
    const recordings = (vaultStats?.recordings ?? []).filter((r) => !r.isClip);
    const clips = (vaultStats?.recordings ?? []).filter((r) => r.isClip);
    const snapshots = vaultStats?.snapshots ?? [];

    const latestEvidence = [
      ...snapshots.map((s) => ({
        id: s.id,
        thumbUrl: s.mediaUrl,
        label: 'SNAP',
        createdAt: s.createdAt,
        ms: Date.parse(s.createdAt) || 0,
      })),
      ...(vaultStats?.recordings ?? []).map((r) => ({
        id: r.id,
        thumbUrl: r.storyboardUrl || '',
        label: r.isClip ? 'CLIP' : 'REC',
        createdAt: r.createdAt,
        ms: Date.parse(r.createdAt) || 0,
      })),
    ]
      .filter((e) => Boolean(e.thumbUrl))
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 4);

    const backedUpCount = (vaultStats?.recordings ?? []).filter((r) => r.backedUpToCloud).length;

    const analytics = computeCaseFileAnalytics({
      model,
      allModels: data.models,
      tier: currentTier,
      inboxName: data.inbox.name,
      staleOfflineDays: data.settings.staleOfflineDays || 30,
      defaultReviewCadenceDays: data.settings.defaultReviewCadenceDays,
      reviewSpreadDays: data.settings.reviewSpreadDays ?? 7,
      isLiveNow: Boolean(liveRoom),
      vaultStats,
      tierPeerHoursIndex,
    });

    return {
      currentTier,
      liveRoom,
      activeRec,
      activitySummary,
      usuallyMeta,
      reviewStatus,
      vaultRecordingsCount: recordings.length,
      vaultClipsCount: clips.length,
      vaultSnapshotsCount: snapshots.length,
      backedUpCount,
      vaultBytes: vaultStats?.vaultBytesUsed ?? 0,
      latestEvidence,
      tierAutoDvr: Boolean(currentTier?.autoDvr),
      analytics,
    };
  }, [
    activeRecordingsByUsername,
    data.inbox.name,
    data.models,
    data.settings.defaultReviewCadenceDays,
    data.settings.reviewSpreadDays,
    data.settings.staleOfflineDays,
    data.tiers,
    liveRoomsByUsername,
    model,
    tierPeerHoursIndex,
    vaultStats,
  ]);

  if (!model || !caseTelemetry) return null;

  const { analytics } = caseTelemetry;
  const cleanPreviewUsername = sanitizeUsername(username) || model.username;
  const generated = buildModelUrls(cleanPreviewUsername, data.settings.urlTemplates);
  const portraitSrc = resolveMediaSrc(thumbnail);
  const activeTierName = caseTelemetry.currentTier?.name ?? data.inbox.name;
  const activeTierColor = caseTelemetry.currentTier?.color ?? data.inbox.color;

  const handleAddLink = () => {
    const cleanedInput = cleanExternalVodInput(newLinkUrl);
    if (!cleanedInput) return;
    const isLocal = isLocalVodPath(cleanedInput);
    const clean = isLocal ? cleanedInput : normalizeExternalUrl(cleanedInput);
    if (!clean) return;
    if (isLocal && desktopBridge.isElectron()) {
      void desktopBridge.registerExternalVodLocalPath(clean);
    }
    setCustomLinks((prev) => [
      ...prev,
      {
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `lnk_${crypto.randomUUID().slice(0, 8)}`
            : `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: newLinkLabel.trim() || (isLocal ? 'Local Video' : 'External VOD'),
        url: clean,
        sourceType: isLocal ? 'local' : 'online',
      },
    ]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handlePickLocalVod = async () => {
    const picked = await desktopBridge.pickExternalVodFile();
    if (picked.canceled || !picked.filePath) return;
    setCustomLinks((prev) => [
      ...prev,
      {
        id:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? `lnk_${crypto.randomUUID().slice(0, 8)}`
            : `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label:
          newLinkLabel.trim() ||
          picked.fileName?.replace(/\.[a-z0-9]+$/i, '') ||
          'Local Video',
        url: picked.filePath!,
        sourceType: 'local',
      },
    ]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handleCancel = () => {
    const savedThumb = model.thumbnail;
    for (const picked of sessionPickedThumbsRef.current) {
      if (picked && picked !== savedThumb) {
        void desktopBridge.deleteThumbnail(picked);
      }
    }
    sessionPickedThumbsRef.current = [];
    onClose();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNextUsername = sanitizeUsername(username);
    if (!cleanNextUsername) {
      notify('Username cannot be empty or invalid.', 'error');
      return;
    }
    const cleanedLinks: CustomLink[] = [];
    for (const lnk of customLinks) {
      if (!lnk.url.trim()) continue;
      const cleanedUrl = cleanExternalVodInput(lnk.url);
      const isLocal = isLocalVodPath(cleanedUrl);
      const finalUrl = isLocal ? cleanedUrl : normalizeExternalUrl(cleanedUrl);
      if (!finalUrl) {
        notify(`Invalid External VOD link: ${lnk.url.trim()}`, 'warning');
        return;
      }
      cleanedLinks.push({
        ...lnk,
        url: finalUrl,
        sourceType: isLocal ? 'local' : 'online',
      });
    }

    const finalThumb = thumbnail.trim();
    const result = updateModel(
      model.id,
      {
        username: cleanNextUsername,
        displayName: displayName.trim(),
        originalLink: originalLink.trim() || buildOriginalProfileUrl(cleanNextUsername),
        tierId,
        cbexplorerAdded,
        autoDvr,
        dvrQualityCap: dvrQualityCap || undefined,
        thumbnailPinned,
        thumbnail: finalThumb,
        notes,
        tags,
        customLinks: cleanedLinks,
      },
      true
    );

    if (!result.ok) {
      notify(result.error || 'Could not save changes.', 'error');
      return;
    }

    for (const picked of sessionPickedThumbsRef.current) {
      if (picked && picked !== finalThumb && picked !== model.thumbnail) {
        void desktopBridge.deleteThumbnail(picked);
      }
    }
    sessionPickedThumbsRef.current = [];

    notify(`Saved Case File: @${cleanNextUsername}`, 'success');
    onClose();
  };

  const handleDelete = () => {
    const target = model;
    handleCancel();
    onRequestDelete([target], { skipConfirm: true });
  };

  const prevDemotedTier =
    tierId === 'inbox' && model.autoDemotedFromTierId
      ? data.tiers.find((t) => t.id === model.autoDemotedFromTierId)
      : undefined;
  const prevDemotedName = prevDemotedTier?.name || model.autoDemotedFromTierName;

  const showLabelRaw = (caseTelemetry.liveRoom?.currentShow || 'public').trim();
  const showLabel =
    showLabelRaw.charAt(0).toUpperCase() + showLabelRaw.slice(1).toLowerCase();
  const statusText = caseTelemetry.liveRoom
    ? `Online · ${showLabel} (${caseTelemetry.liveRoom.numUsers.toLocaleString()} viewers)`
    : model.lastSeenLiveAt
      ? `Offline · Last seen ${formatRelativeAge(model.lastSeenLiveAt)}`
      : 'Offline · Never recorded';

  const tabs: Array<{ id: CaseDossierTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'surveillance', label: 'Activity' },
    { id: 'conduct', label: 'Performance Strikes' },
    { id: 'evidence', label: 'Media Analytics & Links' },
  ];

  const selectTab = (nextTab: CaseDossierTab) => {
    const curIdx = tabs.findIndex((t) => t.id === activeTab);
    const nextIdx = tabs.findIndex((t) => t.id === nextTab);
    if (nextIdx >= 0 && curIdx >= 0 && nextIdx !== curIdx) {
      setTabDir(nextIdx > curIdx ? 'right' : 'left');
    }
    setActiveTab(nextTab);
  };

  const addedDateObj = new Date(model.createdAt);
  const addedDateLabel = Number.isNaN(addedDateObj.getTime())
    ? 'Unknown date'
    : addedDateObj.toLocaleDateString();

  return (
    <ModalShell
      open={Boolean(model)}
      onClose={handleCancel}
      title={`Model Case File — ${displayName || cleanPreviewUsername}`}
      subtitle={`@${cleanPreviewUsername} · Added ${addedDateLabel}`}
      maxWidthClass="max-w-6xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HoldToDeleteButton
              onConfirmDelete={handleDelete}
              label="Delete Model"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30"
            />
            {onStepModel && stepperPosition && stepperPosition.total > 1 && (
              <div className="inline-flex items-center gap-1 pl-2 border-l border-white/10">
                <button
                  type="button"
                  onClick={() => onStepModel(-1)}
                  title="Previous Model"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="text-[11px] font-mono text-slate-400 px-1.5">
                  {stepperPosition.index + 1}/{stepperPosition.total}
                </span>
                <button
                  type="button"
                  onClick={() => onStepModel(1)}
                  title="Next Model"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300"
            >
              Close
            </button>
            <button
              type="submit"
              form="model-editor-form"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-600/30"
            >
              Save Changes
            </button>
          </div>
        </div>
      }
    >
      <form id="model-editor-form" onSubmit={handleSave} className="space-y-4">
        {/* 1. Model Summary Banner + Urgent Action Ribbons */}
        <div className="rounded-xl bg-[#0B0E17] border border-white/10 px-3.5 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-indigo-300">
                @{cleanPreviewUsername}
              </span>
              <span className="text-slate-500">·</span>
              <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: activeTierColor }}
                />
                {activeTierName}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {caseTelemetry.activeRec && (
                <span className="px-2 py-0.5 rounded bg-rose-500/25 border border-rose-400/50 text-rose-200 text-[11px] font-semibold animate-pulse">
                  ● REC {Math.floor(caseTelemetry.activeRec.durationSec / 60)}m
                </span>
              )}
              <span
                className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
                  caseTelemetry.liveRoom
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/45'
                    : 'bg-white/[0.04] text-slate-300 border-white/10'
                }`}
              >
                {statusText}
              </span>
            </div>
          </div>

          {(model.pendingTierReview ||
            prevDemotedName ||
            caseTelemetry.reviewStatus.offlineBadgeLabel) && (
            <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-white/[0.06] text-[11px]">
              {model.pendingTierReview && (
                <button
                  type="button"
                  onClick={() => selectTab('conduct')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border cursor-pointer ${
                    model.pendingTierReview.kind === 'promotion'
                      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/45'
                      : 'bg-rose-500/20 text-rose-200 border-rose-400/45'
                  }`}
                >
                  <ShieldAlert className="w-3 h-3" />
                  {model.pendingTierReview.kind === 'promotion'
                    ? 'Promotion Review Ready'
                    : 'Demotion Review Ready'}
                </button>
              )}

              {caseTelemetry.reviewStatus.offlineBadgeLabel && (
                <span
                  className={`px-2 py-0.5 rounded-md border font-semibold ${
                    caseTelemetry.reviewStatus.offlineBadge === 'red'
                      ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                      : 'bg-pink-500/20 text-pink-200 border-pink-400/40'
                  }`}
                >
                  {caseTelemetry.reviewStatus.offlineBadgeLabel}
                </span>
              )}

              {prevDemotedName && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200 font-semibold">
                  <span>Previously: {prevDemotedName}</span>
                  {prevDemotedTier && (
                    <button
                      type="button"
                      onClick={() => {
                        moveModelToTier(model.id, prevDemotedTier.id);
                        setTierId(prevDemotedTier.id);
                        notify(
                          `Restored @${cleanPreviewUsername} to ${prevDemotedTier.name}`,
                          'success'
                        );
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/50 rounded text-emerald-100"
                    >
                      <RotateCcw className="w-2.5 h-2.5" /> Restore
                    </button>
                  )}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Main 2-Column Analytical Profile Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 2. Left Column: Thumbnail & Inline Quick Controls */}
          <div className="lg:col-span-4 space-y-3">
            {/* Thumbnail Card */}
            <div className="rounded-2xl overflow-hidden bg-black/40 border border-white/10">
              <div className="relative aspect-[4/3] bg-black/70 overflow-hidden">
                {portraitSrc ? (
                  <img
                    src={portraitSrc}
                    alt={cleanPreviewUsername}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className={`w-full h-full bg-gradient-to-br ${getAvatarGradient(
                      cleanPreviewUsername
                    )} flex items-center justify-center`}
                  >
                    <span className="text-4xl font-bold text-white/85 tracking-wider">
                      {getInitials(displayName || cleanPreviewUsername)}
                    </span>
                  </div>
                )}

                <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                  {caseTelemetry.liveRoom ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/90 text-white shadow">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                      LIVE
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/75 text-slate-300 border border-white/15">
                      OFFLINE
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border ${
                      thumbnailPinned
                        ? 'bg-emerald-950/85 text-emerald-200 border-emerald-400/40'
                        : 'bg-black/70 text-slate-300 border-white/15'
                    }`}
                  >
                    {thumbnailPinned ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
                    {thumbnailPinned ? 'Pinned' : 'Auto'}
                  </span>
                </div>

                {/* Quick Jumps on bottom bar */}
                <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/90 via-black/55 to-transparent flex items-center gap-1.5">
                  {onOpenStageForModel && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenStageForModel(model);
                      }}
                      className="flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold bg-indigo-600/90 hover:bg-indigo-500 text-white flex items-center justify-center gap-1 transition-colors"
                    >
                      <MonitorPlay className="w-3.5 h-3.5" />
                      Open Stage
                    </button>
                  )}
                  {onOpenVaultForModel && (
                    <button
                      type="button"
                      onClick={() => onOpenVaultForModel(cleanPreviewUsername)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold bg-white/15 hover:bg-white/25 border border-white/20 text-white flex items-center justify-center gap-1 transition-colors"
                    >
                      <Film className="w-3.5 h-3.5" />
                      Vault
                    </button>
                  )}
                </div>
              </div>

              {/* Inline Pin & Watchlist Controls */}
              <div className="p-2.5 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = !thumbnailPinned;
                    setThumbnailPinned(next);
                    updateModel(model.id, { thumbnailPinned: next });
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border ${
                    thumbnailPinned
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                      : 'bg-white/[0.06] border-white/10 text-slate-300'
                  }`}
                >
                  {thumbnailPinned ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {thumbnailPinned ? 'Pinned' : 'Pin Thumb'}
                </button>
                <CbexplorerToggle
                  checked={cbexplorerAdded}
                  onToggle={() => {
                    const next = !cbexplorerAdded;
                    setCbexplorerAdded(next);
                    updateModel(model.id, { cbexplorerAdded: next });
                  }}
                />
              </div>
            </div>

            {/* Immediate Auto-Saved Quick Controls */}
            <div className="p-3 rounded-2xl bg-black/35 border border-white/10 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                <span>Quick Controls</span>
                <span className="text-[10px] font-normal text-emerald-400/90">● Auto-saved</span>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Playlist / Tier
                </label>
                <select
                  value={tierId}
                  onChange={(e) => {
                    const nextTier = e.target.value;
                    setTierId(nextTier);
                    moveModelToTier(model.id, nextTier);
                  }}
                  className="studio-input text-xs py-1.5"
                >
                  <option value="inbox">{data.inbox.name}</option>
                  {sortedTiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Auto-DVR
                  </label>
                  {(() => {
                    const effectiveDvr = Boolean(autoDvr || caseTelemetry.tierAutoDvr);
                    const pausedLabel = formatDvrPauseRemaining(model.autoDvrPausedUntil);
                    const paused = Boolean(pausedLabel);
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAutoDvr((v) => !v);
                              toggleModelAutoDvr(model.id);
                            }}
                            className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 ${
                              paused
                                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                : effectiveDvr
                                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                                  : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                            }`}
                          >
                            <Radio
                              className={`w-3 h-3 ${
                                paused
                                  ? 'text-amber-300'
                                  : effectiveDvr
                                    ? 'text-rose-400 animate-pulse'
                                    : ''
                              }`}
                            />
                            {paused
                              ? `Paused (${pausedLabel})`
                              : autoDvr
                                ? 'ON'
                                : caseTelemetry.tierAutoDvr
                                  ? 'Tier ON'
                                  : 'OFF'}
                          </button>
                          {paused && (
                            <button
                              type="button"
                              onClick={() => pauseModelAutoDvr(model.id, null)}
                              title="Resume Auto-DVR immediately"
                              className="px-2 py-1.5 rounded-xl text-[10px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-200"
                            >
                              Resume
                            </button>
                          )}
                        </div>
                        {effectiveDvr && (
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="text-[10px] text-slate-400 mr-0.5">Pause:</span>
                            {DVR_PAUSE_PRESETS.slice(0, 5).map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => pauseModelAutoDvr(model.id, preset.durationMs)}
                                title={`Pause DVR for ${preset.label}`}
                                className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-white/5 hover:bg-amber-500/25 border border-white/10 hover:border-amber-400/45 text-slate-300 hover:text-amber-200"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Quality Cap
                  </label>
                  <select
                    value={dvrQualityCap}
                    onChange={(e) => {
                      const nextVal = (e.target.value as DvrQualityCap | '') || '';
                      setDvrQualityCap(nextVal);
                      updateModel(model.id, { dvrQualityCap: nextVal || undefined });
                    }}
                    className="studio-input text-xs py-1.5"
                  >
                    <option value="">
                      Global ({data.settings.dvr?.qualityCap || '1080p'})
                    </option>
                    <option value="source">Source</option>
                    <option value="1080p">1080p Max</option>
                    <option value="720p">720p Max</option>
                    <option value="480p">480p Max</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  updateModel(model.id, { geoProxyFallback: !model.geoProxyFallback })
                }
                title="Proxy Module Geo-Block Fallback: attempts natural direct route first; cascades lowest-ping CB-Verified proxy if blocked"
                className={`w-full py-1.5 px-2.5 rounded-xl text-[11px] font-semibold border flex items-center justify-between gap-2 transition-colors ${
                  model.geoProxyFallback
                    ? 'bg-orange-950/85 border-orange-400/60 text-orange-200'
                    : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Globe
                    className={`w-3.5 h-3.5 ${
                      model.geoProxyFallback ? 'text-orange-300' : 'text-slate-400'
                    }`}
                  />
                  <span>Proxy Module Geo-Fallback</span>
                </span>
                <span className="text-[10px] font-mono">
                  {model.geoProxyFallback
                    ? model.preferredProxyRegion || model.lastWorkingProxyRegion
                      ? `ON (${model.preferredProxyRegion || model.lastWorkingProxyRegion})`
                      : 'ON'
                    : 'OFF'}
                </span>
              </button>

              {model.geoProxyFallback && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-orange-950/40 border border-orange-400/35">
                  <span className="text-[11px] text-orange-200/90 whitespace-nowrap shrink-0">
                    Preferred Route
                  </span>
                  <select
                    value={model.preferredProxyRegion || ''}
                    onChange={(e) =>
                      updateModel(model.id, {
                        preferredProxyRegion: e.target.value || undefined,
                      })
                    }
                    className="studio-input !w-auto min-w-0 max-w-[180px] text-[11px] !py-0.5 shrink"
                  >
                    <option value="">
                      Auto (Fastest{model.lastWorkingProxyRegion ? ` · ${model.lastWorkingProxyRegion}` : ''})
                    </option>
                    {[
                      ...(proxyStatus?.customSlots ?? []).filter((s) => s.proxyUrl),
                      ...(proxyStatus?.zoneSlots ?? []),
                    ]
                      .filter(
                        (s) =>
                          s.eligibility === 'cb_verified' ||
                          s.id === model.preferredProxyRegion ||
                          s.zoneId === model.preferredProxyRegion
                      )
                      .map((slot) => (
                        <option key={slot.id} value={slot.id}>
                          {slot.kind === 'custom'
                            ? `${slot.zoneLabel}${slot.pingMs ? ` (${slot.pingMs}ms)` : ''}`
                            : `${slot.zoneId}${slot.countryCode ? ` · ${slot.countryCode}` : ''}${
                                slot.pingMs ? ` (${slot.pingMs}ms)` : ''
                              }`}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Tags
                </label>
                <TagInput
                  tags={tags}
                  onChange={(nextTags) => {
                    setTags(nextTags);
                    updateModel(model.id, { tags: nextTags });
                  }}
                  suggestions={allKnownTags}
                />
                {model.liveTags && model.liveTags.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="text-[10px] font-medium text-cyan-300/90">
                      Room #Tags (Auto-Synced)
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {model.liveTags.map((lt) => (
                        <span
                          key={lt}
                          title="Auto-synced from Chaturbate room (updates automatically without altering manual tags)"
                          className="px-1.5 py-0.5 rounded-md text-[10px] bg-cyan-500/12 text-cyan-200 border border-cyan-400/30"
                        >
                          #{lt}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Vault Footprint Bar */}
              <div className="pt-2 border-t border-white/[0.07] space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Vault Storage</span>
                  <span className="text-indigo-300 font-mono font-semibold">
                    {formatCaseBytes(caseTelemetry.vaultBytes)}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-200">
                  {caseTelemetry.vaultRecordingsCount} Rec · {caseTelemetry.vaultClipsCount} Clips ·{' '}
                  {caseTelemetry.vaultSnapshotsCount} Snaps
                </div>
              </div>
            </div>
          </div>

          {/* 3. Right Column: Analytical KPI Strip, Alerts & 4 Tabs */}
          <div className="lg:col-span-8 space-y-3">
            {/* Analytical KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl bg-black/35 border border-indigo-400/20 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-indigo-300">
                  Stream Pattern
                </div>
                <div
                  className="text-xs font-bold text-white mt-1 leading-snug break-words"
                  title={analytics.archetypeTag}
                >
                  {analytics.archetypeTag}
                </div>
                <div
                  className="text-[10px] text-slate-400 mt-0.5 leading-snug break-words"
                  title={analytics.archetypeDetail}
                >
                  {analytics.archetypeDetail}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-black/35 border border-white/10 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  7d vs 30d Trend
                </div>
                <div
                  className={`text-xs font-bold mt-1 flex items-center gap-1 min-w-0 ${
                    analytics.momentumTone === 'surge'
                      ? 'text-emerald-300'
                      : analytics.momentumTone === 'cooling'
                        ? 'text-rose-300'
                        : 'text-cyan-200'
                  }`}
                >
                  {analytics.momentumTone === 'surge' && <TrendingUp className="w-3.5 h-3.5 shrink-0" />}
                  {analytics.momentumTone === 'cooling' && <TrendingDown className="w-3.5 h-3.5 shrink-0" />}
                  <span className="leading-snug break-words">{analytics.momentumLabel}</span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5 leading-snug">
                  {analytics.recent7dHours}h last 7d · {analytics.daily7dAvg.toFixed(1)}h/d
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-black/35 border border-white/10 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Consistency
                </div>
                <div className="text-xs font-bold text-white mt-1 leading-snug">
                  <AnimatedNumber value={analytics.consistencyPct} suffix="% Regularity" />
                </div>
                <div className="text-[10px] font-mono text-emerald-300/90 mt-0.5 leading-snug">
                  Peak: {caseTelemetry.activitySummary.peakWindowLabel || 'N/A'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-black/35 border border-white/10 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Playlist &amp; Global Rank
                </div>
                <div
                  className="text-xs font-bold text-white mt-1 leading-snug break-words"
                  title={`${analytics.tierBenchmarkLabel} · Library Rank #${analytics.globalRank} of ${analytics.globalCount}`}
                >
                  #<AnimatedNumber value={analytics.tierRank} /> of{' '}
                  {analytics.tierPeerCount} (Top{' '}
                  <AnimatedNumber value={analytics.tierTopPct} suffix="%" />)
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5 leading-snug break-words">
                  Global #{analytics.globalRank}/{analytics.globalCount} ·{' '}
                  <AnimatedNumber
                    value={caseTelemetry.activitySummary.tracked30DayHours}
                    decimals={1}
                    suffix="h"
                  />{' '}
                  ·{' '}
                  <span
                    className={
                      analytics.strikeScore > 0
                        ? 'text-emerald-300'
                        : analytics.strikeScore < 0
                          ? 'text-rose-300'
                          : 'text-slate-400'
                    }
                  >
                    {analytics.strikeScore > 0 ? `+${analytics.strikeScore}` : analytics.strikeScore}
                  </span>
                </div>
              </div>
            </div>

            {/* Audience Viewership & Peak KPI Sub-Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl bg-black/35 border border-cyan-400/20 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-cyan-300 flex items-center gap-1">
                  <Users className="w-3 h-3 shrink-0" />
                  Audience &amp; Momentum
                </div>
                <div className="text-xs font-bold text-white mt-1 flex items-center gap-1.5 flex-wrap">
                  <span>
                    {analytics.viewerAnalytics.hasViewerData ? (
                      <>
                        <AnimatedNumber value={analytics.viewerAnalytics.avgViewers7d || analytics.viewerAnalytics.avgViewers30d} />{' '}
                        avg
                      </>
                    ) : (
                      'No signal yet'
                    )}
                  </span>
                  {analytics.viewerAnalytics.viewerMomentumTone !== 'dormant' &&
                    analytics.viewerAnalytics.dailyBaselineAvgViewers > 0 && (
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                          analytics.viewerAnalytics.viewerMomentumTone === 'surge'
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                            : analytics.viewerAnalytics.viewerMomentumTone === 'cooling'
                              ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                              : 'bg-white/5 border-white/10 text-slate-300'
                        }`}
                      >
                        {analytics.viewerAnalytics.viewerMomentumPct >= 0
                          ? `+${analytics.viewerAnalytics.viewerMomentumPct}%`
                          : `${analytics.viewerAnalytics.viewerMomentumPct}%`}
                      </span>
                    )}
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5 leading-snug">
                  Peak: {analytics.viewerAnalytics.peakViewersAllTime.toLocaleString()} all-time ·{' '}
                  {analytics.viewerAnalytics.peakViewers30d.toLocaleString()} (30d)
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-black/35 border border-white/10 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Playlist Audience Draw
                </div>
                <div className="text-xs font-bold text-white mt-1 leading-snug">
                  {analytics.tierViewerRatio > 0
                    ? `${analytics.tierViewerRatio}x Playlist Median`
                    : analytics.viewerAnalytics.avgViewers30d > 0
                      ? `${analytics.viewerAnalytics.avgViewers30d.toLocaleString()} avg (30d)`
                      : 'Awaiting samples'}
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5 leading-snug">
                  {caseTelemetry.liveRoom
                    ? `Live now: ${(caseTelemetry.liveRoom.numUsers || 0).toLocaleString()} viewers`
                    : analytics.tierViewerMedian > 0
                      ? `Tier median: ${analytics.tierViewerMedian.toLocaleString()} viewers`
                      : 'Rated into Playlist Rank'}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-black/35 border border-white/10 min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Best Crowd Window &amp; Spikes
                </div>
                <div className="text-xs font-bold text-white mt-1 leading-snug">
                  {analytics.viewerAnalytics.bestCrowdWindowLabel !== 'N/A'
                    ? `${analytics.viewerAnalytics.bestCrowdWindowLabel} · ${analytics.viewerAnalytics.bestCrowdAvgViewers.toLocaleString()} avg`
                    : 'Awaiting peak window'}
                </div>
                <div className="text-[10px] font-mono text-amber-300/90 mt-0.5 leading-snug">
                  {analytics.viewerAnalytics.recentSpikeCount30d} spikes ({analytics.viewerAnalytics.spikesPerHour.toFixed(2)}/hr)
                </div>
              </div>
            </div>

            {/* Alerts & Status Checks */}
            <div className="p-3 rounded-xl bg-[#0D111C] border border-white/10 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3" />
                Alerts &amp; Insights
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {analytics.intelFlags.slice(0, 6).map((flag, i) => {
                  const tone =
                    flag.severity === 'critical'
                      ? 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                      : flag.severity === 'warning'
                        ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                        : flag.severity === 'verified'
                          ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                          : 'bg-cyan-500/10 border-cyan-500/25 text-cyan-200';
                  return (
                    <div
                      key={`${flag.code}_${i}`}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-start gap-2 ${tone}`}
                    >
                      {flag.severity === 'verified' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 leading-snug">
                        <span className="font-mono font-bold text-[10px] block">{flag.code}</span>
                        <span className="opacity-90 text-[10px] block">{flag.message}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 4-Tab Navigation with Smooth Tab Pill Glide */}
            <SlidingPillTrack
              activeKey={activeTab}
              className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/45 border border-white/10"
              pillClassName="bg-indigo-600 border border-indigo-400/50 shadow-[0_2px_12px_rgba(99,102,241,0.32)]"
            >
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-pill-active={isActive ? 'true' : undefined}
                    onClick={() => selectTab(tab.id)}
                    className={`relative z-10 flex-1 min-w-[110px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center ${
                      isActive
                        ? 'text-white'
                        : 'text-slate-400 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </SlidingPillTrack>

            {/* Tab Body (Steady Outer Frame + Bidirectional Content Glide) */}
            <div className="p-4 rounded-2xl bg-black/30 border border-white/[0.08] overflow-hidden">
              <div
                key={`${model.id}-${activeTab}`}
                className={`space-y-4 ${
                  tabDir === 'left' ? 'animate-panel-enter-left' : 'animate-panel-enter'
                }`}
              >
              {activeTab === 'overview' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Username
                      </label>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="studio-input text-xs font-mono"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Optional friendly label"
                        className="studio-input text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Profile URL
                      </label>
                      <input
                        type="text"
                        value={originalLink}
                        onChange={(e) => setOriginalLink(e.target.value)}
                        placeholder="https://chaturbate.com/..."
                        className="studio-input text-xs font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Thumbnail URL / Local Path
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={thumbnail}
                          onChange={(e) => setThumbnail(e.target.value)}
                          placeholder="https://... or C:\path\to\avatar.jpg"
                          className="studio-input text-xs"
                        />
                        {thumbnail && (
                          <button
                            type="button"
                            onClick={() => setThumbnail('')}
                            className="px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white bg-white/[0.04] border border-white/10"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Generated & Profile Links */}
                  <div className="p-3 rounded-xl bg-black/25 border border-white/[0.07] space-y-2">
                    <div className="text-[11px] font-medium text-slate-400">
                      Profile &amp; Tracker Links
                    </div>
                    <LinkPillGroup
                      username={cleanPreviewUsername}
                      originalLink={originalLink}
                      customLinks={customLinks}
                    />
                    <div className="text-[10px] font-mono text-slate-500 pt-1 grid grid-cols-1 sm:grid-cols-3 gap-1">
                      <span className="truncate" title={generated.cbhours}>
                        CBHours: {generated.cbhours}
                      </span>
                      <span className="truncate" title={generated.cbexplorer}>
                        CBExplorer: {generated.cbexplorer}
                      </span>
                      <span className="truncate" title={generated.archivebate}>
                        ArchiveBate: {generated.archivebate}
                      </span>
                    </div>
                  </div>

                  {/* Latest Snaps Strip */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-indigo-400" />
                        Latest Snaps ({caseTelemetry.latestEvidence.length})
                      </span>
                      {onOpenVaultForModel && (
                        <button
                          type="button"
                          onClick={() => onOpenVaultForModel(cleanPreviewUsername)}
                          className="text-[11px] font-medium text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"
                        >
                          Open All in Vault <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {caseTelemetry.latestEvidence.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {caseTelemetry.latestEvidence.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => onOpenVaultForModel?.(cleanPreviewUsername)}
                            className="group relative aspect-video rounded-xl overflow-hidden bg-black/60 border border-white/10 hover:border-indigo-400/50 text-left"
                          >
                            <img
                              src={ev.thumbUrl}
                              alt={ev.label}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                              loading="lazy"
                            />
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-black/75 text-white border border-white/15">
                              {ev.label}
                            </span>
                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded text-[9px] font-mono bg-black/75 text-slate-300">
                              {formatRelativeAge(ev.createdAt)}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="p-3 rounded-xl bg-black/25 border border-white/[0.06] text-[11px] text-slate-400">
                        No Vault recordings or snapshots captured yet for @{cleanPreviewUsername}.
                      </div>
                    )}
                  </div>

                  {/* Notes */}
                  <div>
                    <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 mb-1">
                      <FileText className="w-3.5 h-3.5 text-cyan-400" />
                      Notes (Streaming hours, quality, preferences)
                    </label>
                    <textarea
                      rows={4}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Usual schedule, bitrate/audio quality, cam style, notes..."
                      className="studio-input text-xs leading-relaxed"
                    />
                  </div>
                </>
              )}

              {activeTab === 'surveillance' && (
                <>
                  <ActivityHeatmap model={model} />

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* 7d vs 30d Trend Card */}
                    <div className="p-3.5 rounded-xl bg-black/25 border border-white/[0.07] space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5" /> 7d vs 30d Activity Breakdown
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">Last 7d Volume</div>
                          <div className="text-white font-semibold">
                            {analytics.recent7dHours}h ({analytics.daily7dAvg.toFixed(1)}h/d)
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">Prior Baseline</div>
                          <div className="text-white font-semibold">
                            {analytics.dailyBaselineAvg.toFixed(1)}h/d
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">Review Cycle</div>
                          <div className="text-white font-semibold">
                            {caseTelemetry.reviewStatus.effectiveCadenceDays > 0
                              ? `${caseTelemetry.reviewStatus.daysSinceReview}d / ${caseTelemetry.reviewStatus.effectiveCadenceDays}d`
                              : 'Exempt'}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">Live Now Odds</div>
                          <div className="text-emerald-300 font-semibold">
                            {caseTelemetry.usuallyMeta.confidencePct}%
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">7d / 30d Viewers</div>
                          <div className="text-cyan-200 font-semibold">
                            {analytics.viewerAnalytics.avgViewers7d.toLocaleString()} /{' '}
                            {analytics.viewerAnalytics.avgViewers30d.toLocaleString()}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                          <div className="text-[10px] text-slate-400">All-Time Peak / Spikes</div>
                          <div className="text-amber-300 font-semibold">
                            {analytics.viewerAnalytics.peakViewersAllTime.toLocaleString()} ·{' '}
                            {analytics.viewerAnalytics.recentSpikeCount30d} spk
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 5-Source Cross-Check Detail */}
                    <div className="p-3.5 rounded-xl bg-black/25 border border-white/[0.07] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" /> 5-SOURCE VERIFICATION
                        </span>
                        <button
                          type="button"
                          disabled={syncingTelemetry}
                          onClick={() => {
                            setSyncingTelemetry(true);
                            void syncModelActivity(model.id, { force: true, silent: false }).finally(
                              () => setSyncingTelemetry(false)
                            );
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-mono font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${syncingTelemetry ? 'animate-spin' : ''}`}
                          />
                          {syncingTelemetry ? 'Syncing...' : 'Sync 5 Sources'}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        {analytics.verifiedSources.map((src) => (
                          <div
                            key={src.id}
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono flex items-center justify-between ${
                              src.active
                                ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                                : 'bg-white/[0.03] border-white/10 text-slate-500'
                            }`}
                          >
                            <span>{src.label}</span>
                            <span>{src.active ? 'VERIFIED' : 'NO DATA'}</span>
                          </div>
                        ))}
                      </div>

                      <div className="text-[10px] font-mono text-slate-400 flex items-center justify-between pt-0.5">
                        <span>
                          Last Synced:{' '}
                          {model.activitySyncedAt
                            ? formatRelativeAge(model.activitySyncedAt)
                            : 'Never'}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'conduct' && <TierReviewVerdictPanel model={model} />}

              {activeTab === 'evidence' && (
                <>
                  {/* Vault Metrics Breakdown */}
                  <div className="p-3.5 rounded-xl bg-indigo-950/20 border border-indigo-400/25 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <HardDrive className="w-4 h-4 text-indigo-400" />
                        <span className="text-xs font-semibold uppercase tracking-wider text-indigo-200">
                          Vault Storage Breakdown
                        </span>
                      </div>
                      {onOpenVaultForModel && (
                        <button
                          type="button"
                          onClick={() => onOpenVaultForModel(cleanPreviewUsername)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
                        >
                          <Film className="w-3.5 h-3.5" />
                          Open Vault
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center font-mono">
                      <div className="p-2 rounded-lg bg-black/35 border border-white/10">
                        <div className="text-sm font-bold text-white">
                          {formatCaseBytes(caseTelemetry.vaultBytes)}
                        </div>
                        <div className="text-[9px] text-slate-400">TOTAL DISK</div>
                      </div>
                      <div className="p-2 rounded-lg bg-black/35 border border-white/10">
                        <div className="text-sm font-bold text-white">
                          {caseTelemetry.vaultRecordingsCount}
                        </div>
                        <div className="text-[9px] text-slate-400">RECORDINGS</div>
                      </div>
                      <div className="p-2 rounded-lg bg-black/35 border border-white/10">
                        <div className="text-sm font-bold text-white">
                          {caseTelemetry.vaultClipsCount}
                        </div>
                        <div className="text-[9px] text-slate-400">CLIPS</div>
                      </div>
                      <div className="p-2 rounded-lg bg-black/35 border border-white/10">
                        <div className="text-sm font-bold text-white">
                          {caseTelemetry.vaultSnapshotsCount}
                        </div>
                        <div className="text-[9px] text-slate-400">SNAPSHOTS</div>
                      </div>
                      <div className="p-2 rounded-lg bg-black/35 border border-white/10">
                        <div className="text-sm font-bold text-emerald-300">
                          {caseTelemetry.backedUpCount}
                        </div>
                        <div className="text-[9px] text-slate-400">CLOUD BACKED</div>
                      </div>
                    </div>
                  </div>

                  {/* External VOD Manager */}
                  <div className="space-y-2.5">
                    <label className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                      <Link2 className="w-3.5 h-3.5 text-cyan-400" />
                      EXTERNAL CLOUD VOD &amp; LOCAL ARCHIVES ({customLinks.length})
                    </label>

                    {customLinks.map((lnk, idx) => {
                      const isLocal = lnk.sourceType === 'local' || isLocalVodPath(lnk.url);
                      return (
                        <div key={lnk.id} className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={lnk.label}
                            onChange={(e) =>
                              setCustomLinks((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, label: e.target.value } : item
                                )
                              )
                            }
                            placeholder="Label"
                            className="col-span-3 studio-input text-xs py-1.5"
                          />
                          <div className="col-span-7 flex items-center gap-1.5">
                            <span
                              title={isLocal ? 'Local File' : 'Online Link'}
                              className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase border shrink-0 inline-flex items-center gap-1 ${
                                isLocal
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                              }`}
                            >
                              {isLocal ? (
                                <HardDrive className="w-2.5 h-2.5" />
                              ) : (
                                <Globe className="w-2.5 h-2.5" />
                              )}
                              {isLocal ? 'Local' : 'Web'}
                            </span>
                            <input
                              type="text"
                              value={lnk.url}
                              onChange={(e) => {
                                const val = e.target.value;
                                setCustomLinks((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? {
                                          ...item,
                                          url: val,
                                          sourceType: isLocalVodPath(val) ? 'local' : 'online',
                                        }
                                      : item
                                  )
                                );
                              }}
                              placeholder="https://... or C:\Videos\..."
                              className="studio-input text-xs py-1.5"
                            />
                          </div>
                          <div className="col-span-2 flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                isLocal
                                  ? void desktopBridge.revealExternalFile(lnk.url)
                                  : void desktopBridge.openExternal(normalizeExternalUrl(lnk.url))
                              }
                              title={isLocal ? 'Reveal in Explorer' : 'Open link'}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                            >
                              {isLocal ? (
                                <FolderOpen className="w-3.5 h-3.5" />
                              ) : (
                                <ExternalLink className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCustomLinks((prev) => prev.filter((item) => item.id !== lnk.id))
                              }
                              title="Delete link"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={newLinkLabel}
                        onChange={(e) => setNewLinkLabel(e.target.value)}
                        placeholder="Label (optional)"
                        className="w-36 studio-input text-xs py-1.5"
                      />
                      <input
                        type="text"
                        value={newLinkUrl}
                        onChange={(e) => setNewLinkUrl(e.target.value)}
                        placeholder="Online link (https://...) or local file path"
                        className="flex-1 min-w-[180px] studio-input text-xs py-1.5"
                      />
                      <button
                        type="button"
                        onClick={handleAddLink}
                        disabled={!newLinkUrl.trim()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                      {desktopBridge.isElectron() && (
                        <button
                          type="button"
                          onClick={() => void handlePickLocalVod()}
                          title="Attach local video file from computer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Local File
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
              </div>
            </div>
          </div>
        </div>
      </form>
    </ModalShell>
  );
};
