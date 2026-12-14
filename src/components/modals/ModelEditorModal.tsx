import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Clock,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Link2,
  Lock,
  Plus,
  Radio,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import { CustomLink, DvrQualityCap, ModelRecord, VaultOverviewData } from '../../types/models';
import {
  computeActivitySummary,
  getUsuallyLiveNowMeta,
} from '../../utils/activityStats';
import { formatRelativeAge, getModelReviewStatus } from '../../utils/review';
import {
  buildModelUrls,
  buildOriginalProfileUrl,
  cleanExternalVodInput,
  isLocalVodPath,
  normalizeExternalUrl,
  sanitizeUsername,
} from '../../utils/sanitizer';
import { ActivityHeatmap } from '../common/ActivityHeatmap';
import { CbexplorerToggle } from '../common/CbexplorerToggle';
import { LinkPillGroup } from '../common/LinkPillGroup';
import { ModalShell } from '../common/ModalShell';
import { ModelAvatar } from '../common/ModelAvatar';
import { TagInput } from '../common/TagInput';
import { TierReviewVerdictPanel } from '../common/TierReviewVerdictPanel';

function formatCaseBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

interface ModelEditorModalProps {
  model: ModelRecord | null;
  onClose: () => void;
  onRequestDelete: (models: ModelRecord[]) => void;
  onOpenVaultForModel?: (username: string) => void;
}

export const ModelEditorModal: React.FC<ModelEditorModalProps> = ({
  model,
  onClose,
  onRequestDelete,
  onOpenVaultForModel,
}) => {
  const {
    data,
    allKnownTags,
    liveRoomsByUsername,
    activeRecordingsByUsername,
    updateModel,
    moveModelToTier,
    toggleModelAutoDvr,
    notify,
  } = useAppStore();

  const [vaultStats, setVaultStats] = useState<VaultOverviewData | null>(null);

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
  const [monthlyHours, setMonthlyHours] = useState('');
  const [avgHoursPerDay, setAvgHoursPerDay] = useState('');
  const [usualSchedule, setUsualSchedule] = useState('');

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
    setMonthlyHours(
      model.manualActivityStats?.monthlyHours !== undefined
        ? String(model.manualActivityStats.monthlyHours)
        : ''
    );
    setAvgHoursPerDay(
      model.manualActivityStats?.avgHoursPerDay !== undefined
        ? String(model.manualActivityStats.avgHoursPerDay)
        : ''
    );
    setUsualSchedule(model.manualActivityStats?.usualSchedule ?? '');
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
    if (model) {
      setTierId(model.tierId);
    }
  }, [model?.tierId]);

  useEffect(() => {
    if (model) {
      setAutoDvr(Boolean(model.autoDvr));
    }
  }, [model?.autoDvr]);

  useEffect(() => {
    if (model) {
      setDvrQualityCap(model.dvrQualityCap ?? '');
    }
  }, [model?.dvrQualityCap]);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const activeTierForPreview = useMemo(() => {
    return data.tiers.find((t) => t.id === tierId);
  }, [data.tiers, tierId]);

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
    const vaultRecordingsCount = (vaultStats?.recordings ?? []).filter(
      (r) => !r.isClip
    ).length;
    const vaultClipsCount = (vaultStats?.recordings ?? []).filter(
      (r) => r.isClip
    ).length;
    const vaultSnapshotsCount = (vaultStats?.snapshots ?? []).length;
    const allDates = [
      ...(vaultStats?.recordings ?? []).map((r) => Date.parse(r.createdAt)),
      ...(vaultStats?.snapshots ?? []).map((s) => Date.parse(s.createdAt)),
    ].filter((ms) => Number.isFinite(ms));
    const latestCaptureAt =
      allDates.length > 0 ? new Date(Math.max(...allDates)).toISOString() : null;

    return {
      currentTier,
      liveRoom,
      activeRec,
      activitySummary,
      usuallyMeta,
      reviewStatus,
      vaultRecordingsCount,
      vaultClipsCount,
      vaultSnapshotsCount,
      vaultBytes: vaultStats?.vaultBytesUsed ?? 0,
      latestCaptureAt,
      tierAutoDvr: Boolean(currentTier?.autoDvr),
    };
  }, [
    activeRecordingsByUsername,
    data.settings.defaultReviewCadenceDays,
    data.settings.reviewSpreadDays,
    data.settings.staleOfflineDays,
    data.tiers,
    liveRoomsByUsername,
    model,
    vaultStats,
  ]);

  if (!model) return null;

  const cleanPreviewUsername = sanitizeUsername(username) || model.username;
  const generated = buildModelUrls(
    cleanPreviewUsername,
    data.settings.urlTemplates
  );

  const handleBrowseImage = async () => {
    const res = await desktopBridge.openImageFile();
    if (!res.canceled && res.mediaUrl) {
      sessionPickedThumbsRef.current.push(res.mediaUrl);
      setThumbnail(res.mediaUrl);
    }
  };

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
        label:
          newLinkLabel.trim() || (isLocal ? 'Local Video' : 'External VOD'),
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

    const parsedMonthly = Number.parseFloat(monthlyHours);
    const parsedDaily = Number.parseFloat(avgHoursPerDay);
    const hasManualStats =
      Number.isFinite(parsedMonthly) ||
      Number.isFinite(parsedDaily) ||
      usualSchedule.trim().length > 0;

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
        manualActivityStats: hasManualStats
          ? {
              monthlyHours: Number.isFinite(parsedMonthly)
                ? Math.max(0, parsedMonthly)
                : undefined,
              avgHoursPerDay: Number.isFinite(parsedDaily)
                ? Math.max(0, parsedDaily)
                : undefined,
              usualSchedule: usualSchedule.trim() || undefined,
            }
          : undefined,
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

    notify(`Saved changes to ${cleanNextUsername}`, 'success');
    onClose();
  };

  const handleDelete = () => {
    const target = model;
    handleCancel();
    onRequestDelete([target]);
  };

  return (
    <ModalShell
      open={Boolean(model)}
      onClose={handleCancel}
      title={`Model Case File — ${model.displayName || model.username}`}
      subtitle={`@${cleanPreviewUsername} · ${caseTelemetry?.currentTier?.name ?? data.inbox.name}`}
      maxWidthClass="max-w-4xl"
      footer={
        <div className="w-full flex items-center justify-between">
          <button
            type="button"
            onClick={handleDelete}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Model
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="model-editor-form"
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              Save Changes
            </button>
          </div>
        </div>
      }
    >
      <form id="model-editor-form" onSubmit={handleSave} className="space-y-5">
        {/* Case File Header: Identity, Live State, Quick Switches */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 p-4 rounded-2xl bg-black/35 border border-white/[0.08]">
          <div className="flex items-center gap-3.5 min-w-0">
            <ModelAvatar
              username={cleanPreviewUsername}
              displayName={displayName}
              thumbnail={thumbnail}
              size="lg"
            />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold text-white truncate">
                  {displayName || cleanPreviewUsername}
                </span>
                {caseTelemetry?.liveRoom && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    {(caseTelemetry.liveRoom.currentShow || 'public').toUpperCase()} ·{' '}
                    {caseTelemetry.liveRoom.numUsers.toLocaleString()} viewers
                  </span>
                )}
                {caseTelemetry?.activeRec && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/25 text-rose-200 border border-rose-400/50 animate-pulse">
                    ● REC ({Math.floor(caseTelemetry.activeRec.durationSec / 60)}m)
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-indigo-300">
                <span>@{cleanPreviewUsername}</span>
                {caseTelemetry?.currentTier && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-white/5 border border-white/10 text-slate-200">
                    <span
                      className="w-1.5 h-1.5 rounded-full"
                      style={{ backgroundColor: caseTelemetry.currentTier.color }}
                    />
                    {caseTelemetry.currentTier.name}
                  </span>
                )}
                {tierId === 'inbox' &&
                  (model.autoDemotedFromTierName || model.autoDemotedFromTierId) &&
                  (() => {
                    const prevTier = model.autoDemotedFromTierId
                      ? data.tiers.find((t) => t.id === model.autoDemotedFromTierId)
                      : undefined;
                    const prevName = prevTier?.name || model.autoDemotedFromTierName;
                    if (!prevName) return null;
                    return (
                      <span className="inline-flex items-center gap-1.5 flex-wrap">
                        <span
                          title={
                            model.autoDemotedAt
                              ? `Auto-demoted to Unsorted from ${prevName} on ${new Date(model.autoDemotedAt).toLocaleDateString()} after 1mo+ offline`
                              : `Previously belonged to ${prevName} before 1mo+ offline demotion`
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold border bg-amber-500/15 text-amber-200 border-amber-400/40"
                        >
                          {prevTier?.color && (
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: prevTier.color }}
                            />
                          )}
                          Prev: {prevName}
                        </span>
                        {prevTier && (
                          <button
                            type="button"
                            onClick={() => {
                              moveModelToTier(model.id, prevTier.id);
                              setTierId(prevTier.id);
                              notify(`Restored @${cleanPreviewUsername} to ${prevTier.name}`, 'success');
                            }}
                            title={`Restore @${cleanPreviewUsername} back to ${prevTier.name}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/45 transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Restore to {prevTier.name}
                          </button>
                        )}
                      </span>
                    );
                  })()}
                {caseTelemetry?.reviewStatus.offlineBadgeLabel && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                      caseTelemetry.reviewStatus.offlineBadge === 'red'
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                        : 'bg-pink-500/20 text-pink-200 border-pink-400/40'
                    }`}
                  >
                    {caseTelemetry.reviewStatus.offlineBadgeLabel}
                  </span>
                )}
              </div>
              {caseTelemetry?.liveRoom?.roomSubject && (
                <p className="text-[11px] text-slate-400 truncate max-w-lg">
                  {caseTelemetry.liveRoom.roomSubject}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(() => {
              const tierDvrActive = Boolean(activeTierForPreview?.autoDvr);
              const effectiveDvr = Boolean(autoDvr || tierDvrActive);
              return (
                <button
                  type="button"
                  onClick={() => {
                    const nextVal = !autoDvr;
                    setAutoDvr(nextVal);
                    toggleModelAutoDvr(model.id);
                  }}
                  title={
                    autoDvr
                      ? 'Model Auto-DVR is ON (synced immediately). Click to turn off.'
                      : tierDvrActive
                        ? `Inherited via Tier "${activeTierForPreview?.name}" Auto-DVR (recording automatically when live). Click to also pin model-level Auto-DVR.`
                        : 'Enable Auto-DVR for this model (records Audio + Video -> MP4 when Public Live)'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                    effectiveDvr
                      ? 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                      : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  <Radio
                    className={`w-3.5 h-3.5 ${
                      effectiveDvr ? 'text-rose-400 animate-pulse' : ''
                    }`}
                  />
                  <span>
                    {autoDvr
                      ? 'Auto-DVR ON'
                      : tierDvrActive
                        ? 'Tier Auto-DVR'
                        : 'Auto-DVR Off'}
                  </span>
                </button>
              );
            })()}

            <CbexplorerToggle
              checked={cbexplorerAdded}
              onToggle={() => setCbexplorerAdded((v) => !v)}
            />

            <select
              value={dvrQualityCap}
              onChange={(e) => {
                const nextVal = (e.target.value as DvrQualityCap | '') || '';
                setDvrQualityCap(nextVal);
                updateModel(model.id, { dvrQualityCap: nextVal || undefined });
              }}
              title="Per-model DVR recording quality cap (inherits Global DVR Setting by default)"
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 focus:outline-none focus:border-indigo-400/50 cursor-pointer"
            >
              <option value="">
                Quality: Global (
                {data.settings.dvr?.qualityCap === 'source'
                  ? 'Source'
                  : data.settings.dvr?.qualityCap || '1080p'}
                )
              </option>
              <option value="source">Quality: Source (Max)</option>
              <option value="1080p">Quality: 1080p Max</option>
              <option value="720p">Quality: 720p Max</option>
              <option value="480p">Quality: 480p Max</option>
            </select>
          </div>
        </div>

        {/* Full Case File Stats Dashboard (All Telemetry — Zero Embedded Media) */}
        {caseTelemetry && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* 1. Activity & Schedule Analytics */}
            <div className="p-3.5 rounded-xl bg-black/30 border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5" /> Activity Intelligence
                </span>
                {caseTelemetry.usuallyMeta.isUsuallyLiveNow && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-950/85 text-indigo-200 border border-indigo-400/55">
                    Usually Now ({caseTelemetry.usuallyMeta.confidencePct}%)
                  </span>
                )}
                {!caseTelemetry.usuallyMeta.isUsuallyLiveNow &&
                  caseTelemetry.usuallyMeta.isExpectedSoon && (
                    <span
                      title="Expected live within ~1 hr based on 30d schedule"
                      className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-950/85 text-cyan-200 border border-cyan-400/55"
                    >
                      Expected
                    </span>
                  )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                  <div className="text-[10px] text-slate-400">30d Hours</div>
                  <div className="font-mono font-semibold text-white">
                    {caseTelemetry.activitySummary.tracked30DayHours.toFixed(1)}h
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                  <div className="text-[10px] text-slate-400">Active Days</div>
                  <div className="font-mono font-semibold text-white">
                    {caseTelemetry.activitySummary.activeDaysLast30} / 30d
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                  <div className="text-[10px] text-slate-400">Avg / Day (30d)</div>
                  <div className="font-mono font-semibold text-white">
                    {caseTelemetry.activitySummary.trackedAvgHoursPerDay.toFixed(1)}h
                  </div>
                </div>
                <div className="p-2 rounded-lg bg-white/[0.03] border border-white/[0.05]">
                  <div className="text-[10px] text-slate-400">Peak Window</div>
                  <div className="font-mono font-semibold text-emerald-300 truncate">
                    {caseTelemetry.activitySummary.peakWindowLabel || 'N/A'}
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Lifecycle, Offline & Review Retention */}
            <div className="p-3.5 rounded-xl bg-black/30 border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Lifecycle &amp; Retention
                </span>
                {caseTelemetry.reviewStatus.isDueForReview && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-orange-950/85 text-orange-200 border border-orange-400/50">
                    Review Due
                  </span>
                )}
              </div>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Added to Studio:</span>
                  <span className="font-mono text-slate-200">
                    {new Date(model.createdAt).toLocaleDateString()} (
                    {formatRelativeAge(model.createdAt)})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Last Seen Live:</span>
                  <span className="font-mono text-slate-200">
                    {model.lastSeenLiveAt
                      ? formatRelativeAge(model.lastSeenLiveAt)
                      : 'Never recorded live'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Auto-Demote (30d):</span>
                  <span className="font-mono text-slate-200 flex items-center gap-1">
                    {caseTelemetry.liveRoom ? (
                      <span className="text-emerald-300">Live Now</span>
                    ) : caseTelemetry.reviewStatus.daysOffline !== null ? (
                      caseTelemetry.reviewStatus.daysOffline >=
                      (data.settings.staleOfflineDays || 30) ? (
                        <span className="text-rose-300 inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3" /> Demotion Due
                        </span>
                      ) : (
                        `${Math.max(
                          0,
                          (data.settings.staleOfflineDays || 30) -
                            caseTelemetry.reviewStatus.daysOffline
                        )}d left`
                      )
                    ) : (
                      'Tracking'
                    )}
                  </span>
                </div>
                {tierId === 'inbox' &&
                  (model.autoDemotedFromTierName || model.autoDemotedFromTierId) &&
                  (() => {
                    const prevTier = model.autoDemotedFromTierId
                      ? data.tiers.find((t) => t.id === model.autoDemotedFromTierId)
                      : undefined;
                    const prevName = prevTier?.name || model.autoDemotedFromTierName;
                    if (!prevName) return null;
                    return (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Previously From:</span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex items-center gap-1 font-medium text-amber-200 truncate">
                            {prevTier?.color && (
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: prevTier.color }}
                              />
                            )}
                            {prevName}
                          </span>
                          {prevTier && (
                            <button
                              type="button"
                              onClick={() => {
                                moveModelToTier(model.id, prevTier.id);
                                setTierId(prevTier.id);
                                notify(`Restored @${cleanPreviewUsername} to ${prevTier.name}`, 'success');
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/40 shrink-0 transition-colors"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              Restore
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Review Cycle:</span>
                  <span className="font-mono text-slate-200">
                    {caseTelemetry.reviewStatus.effectiveCadenceDays > 0
                      ? `${caseTelemetry.reviewStatus.daysSinceReview}d / ${caseTelemetry.reviewStatus.effectiveCadenceDays}d`
                      : 'Exempt'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Last Synced:</span>
                  <span className="font-mono text-slate-200">
                    {model.activitySyncedAt
                      ? formatRelativeAge(model.activitySyncedAt)
                      : 'Not synced'}
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Vault Media Summary (Stats Only + Go To Vault Button) */}
            <div className="p-3.5 rounded-xl bg-indigo-950/20 border border-indigo-400/25 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-200 flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-indigo-400" /> Vault Summary
                  </span>
                  <span className="text-[10px] font-mono text-indigo-200 px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/30">
                    {formatCaseBytes(caseTelemetry.vaultBytes)}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center">
                  <div className="p-1.5 rounded-lg bg-black/30 border border-white/10">
                    <div className="text-xs font-bold font-mono text-white">
                      {caseTelemetry.vaultRecordingsCount}
                    </div>
                    <div className="text-[9px] text-slate-400">Recordings</div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-black/30 border border-white/10">
                    <div className="text-xs font-bold font-mono text-white">
                      {caseTelemetry.vaultClipsCount}
                    </div>
                    <div className="text-[9px] text-slate-400">Clips</div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-black/30 border border-white/10">
                    <div className="text-xs font-bold font-mono text-white">
                      {caseTelemetry.vaultSnapshotsCount}
                    </div>
                    <div className="text-[9px] text-slate-400">Snapshots</div>
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 flex justify-between">
                  <span>Latest Capture:</span>
                  <span className="font-mono text-slate-200">
                    {caseTelemetry.latestCaptureAt
                      ? formatRelativeAge(caseTelemetry.latestCaptureAt)
                      : 'None yet'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 flex justify-between">
                  <span>Thumbnail Mode:</span>
                  <span className="font-mono text-emerald-300 flex items-center gap-1">
                    {thumbnailPinned ? (
                      <>
                        <Lock className="w-2.5 h-2.5" /> Pinned Primary
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-2.5 h-2.5" /> Auto-Thumbnail
                      </>
                    )}
                  </span>
                </div>
              </div>

              {onOpenVaultForModel && (
                <button
                  type="button"
                  onClick={() => onOpenVaultForModel(cleanPreviewUsername)}
                  className="w-full py-2 px-3 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-md flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Media Vault</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Core Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Clean Username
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

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Tier Assignment
            </label>
            <select
              value={tierId}
              onChange={(e) => setTierId(e.target.value)}
              className="studio-input text-xs"
            >
              <option value="inbox">{data.inbox.name}</option>
              {sortedTiers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-400 mb-1">
              Original Profile Link
            </label>
            <input
              type="text"
              value={originalLink}
              onChange={(e) => setOriginalLink(e.target.value)}
              placeholder="https://chaturbate.com/..."
              className="studio-input text-xs"
            />
          </div>
        </div>

        {/* Thumbnail */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-medium text-slate-400">
            Profile Thumbnail (Image URL or Local File Path)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={thumbnail}
              onChange={(e) => setThumbnail(e.target.value)}
              placeholder="https://... or C:\path\to\avatar.jpg"
              className="studio-input text-xs"
            />
            <button
              type="button"
              onClick={handleBrowseImage}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Browse Image...
            </button>
            <button
              type="button"
              onClick={() => setThumbnailPinned((v) => !v)}
              title={
                thumbnailPinned
                  ? 'Primary thumbnail is pinned (Auto-Thumbnailer will not overwrite it)'
                  : 'Pin current thumbnail so Auto-Thumbnailer never replaces it'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border shrink-0 transition-colors ${
                thumbnailPinned
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                  : 'bg-white/[0.06] border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              {thumbnailPinned ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span>{thumbnailPinned ? 'Pinned' : 'Auto-Thumb'}</span>
            </button>
            {thumbnail && (
              <button
                type="button"
                onClick={() => setThumbnail('')}
                className="px-2.5 py-2 rounded-lg text-xs text-slate-400 hover:text-white bg-white/[0.04] border border-white/10"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Enriched Links Preview */}
        <div className="p-3.5 rounded-xl bg-black/25 border border-white/[0.07] space-y-2">
          <div className="text-[11px] font-medium text-slate-400">
            Generated & Profile Links
          </div>
          <LinkPillGroup
            username={cleanPreviewUsername}
            originalLink={originalLink}
            customLinks={customLinks}
          />
          <div className="text-[10px] font-mono text-slate-500 pt-1 space-y-0.5">
            <div>CBHours: {generated.cbhours}</div>
            <div>CBExplorer: {generated.cbexplorer}</div>
            <div>ArchiveBate: {generated.archivebate}</div>
          </div>
        </div>

        {/* Activity Heatmap & Pinned Stats */}
        <div className="space-y-2.5">
          <ActivityHeatmap model={model} />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-400 mb-1">
                Monthly Hours (optional override)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={monthlyHours}
                onChange={(e) => setMonthlyHours(e.target.value)}
                placeholder="From CBHours"
                className="studio-input text-xs py-1.5"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-400 mb-1">
                Avg Hours / Day (optional)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={avgHoursPerDay}
                onChange={(e) => setAvgHoursPerDay(e.target.value)}
                placeholder="e.g. 3.5"
                className="studio-input text-xs py-1.5"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-400 mb-1">
                Usual Schedule (optional)
              </label>
              <input
                type="text"
                value={usualSchedule}
                onChange={(e) => setUsualSchedule(e.target.value)}
                placeholder="e.g. 22:00–02:00"
                className="studio-input text-xs py-1.5"
              />
            </div>
          </div>
        </div>

        {/* Standing, Strikes & Promotion/Demotion Review */}
        <TierReviewVerdictPanel model={model} />

        {/* Activity Notes */}
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1">
            Activity Notes (Streaming Hours, Quality, Preferences)
          </label>
          <textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Usual schedule, bitrate/audio quality, cam style..."
            className="studio-input text-xs leading-relaxed"
          />
        </div>

        {/* Tags */}
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
            Niche Tags
          </label>
          <TagInput
            tags={tags}
            onChange={setTags}
            suggestions={allKnownTags}
          />
        </div>

        {/* External VOD (Online Links & Local Computer Paths) */}
        <div className="space-y-2">
          <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
            <Link2 className="w-3.5 h-3.5" />
            External VOD ({customLinks.length})
          </label>

          {customLinks.map((lnk, idx) => {
            const isLocal =
              lnk.sourceType === 'local' || isLocalVodPath(lnk.url);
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
                                sourceType: isLocalVodPath(val)
                                  ? 'local'
                                  : 'online',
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
                        : void desktopBridge.openExternal(
                            normalizeExternalUrl(lnk.url)
                          )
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
                      setCustomLinks((prev) =>
                        prev.filter((item) => item.id !== lnk.id)
                      )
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
      </form>
    </ModalShell>
  );
};
