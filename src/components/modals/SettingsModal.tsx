import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Link2,
  Minus,
  Moon,
  Palette,
  Pencil,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEFAULT_DVR_SETTINGS,
  DEFAULT_LIVE_FEED,
  DEFAULT_SNAPSHOT_SETTINGS,
  DEFAULT_TRAY_SETTINGS,
  DEFAULT_URL_TEMPLATES,
  desktopBridge,
} from '../../services/bridge';
import { useAppStore } from '../../store/useAppStore';
import { AppData, DvrDiskCapPolicy, DvrQualityCap, FfmpegStatus, LiveFetchResult, SnapshotScope } from '../../types/models';
import { OriginRect, getElementCenterOrigin } from '../../utils/viewTransition';
import {
  BACKGROUND_DESIGNS,
  THEME_PALETTE_DEFINITIONS,
  buildBackgroundDesignPreview,
  getPaletteDefinition,
  sanitizeBackgroundPreset,
  sanitizeThemePalette,
} from '../../utils/themePalettes';
import { MarkdownLite } from '../common/MarkdownLite';
import { ProxyModuleTab } from '../settings/ProxyModuleTab';
import { SlidingPillTrack } from '../common/SlidingPillTrack';
import { buildFeedPageUrl, extractRoomsFromPayload } from '../../utils/liveFeed';
import {
  DEFAULT_STRIKE_PRESETS,
  MAX_STRIKE_THRESHOLD,
  MIN_STRIKE_THRESHOLD,
  NEGATIVE_STRIKE_PRESETS,
  POSITIVE_STRIKE_PRESETS,
  STRIKE_THRESHOLD,
  getAdjacentTierTarget,
  resolveTierStrikeThresholds,
  sanitizeStrikeThresholdValue,
} from '../../utils/strikes';
import { ModalShell } from '../common/ModalShell';
import { TierPlaylistManagerPanel } from '../common/TierPlaylistManagerPanel';

export type SettingsTab = 'general' | 'playlists' | 'live' | 'proxy' | 'advanced';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
  originRect?: OriginRect | null;
  onOpenReleaseNotes?: () => void;
  onReplayTour?: () => void;
}

const DraftNumberInput: React.FC<{
  value: number;
  min: number;
  max: number;
  fallback: number;
  onCommit: (next: number) => void;
  className?: string;
}> = ({ value, min, max, fallback, onCommit, className }) => {
  const [draft, setDraft] = React.useState(String(value));
  const focusedRef = React.useRef(false);

  React.useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  const commit = () => {
    const parsed = Number.parseInt(draft.trim(), 10);
    const next = Number.isFinite(parsed)
      ? Math.min(max, Math.max(min, parsed))
      : fallback;
    setDraft(String(next));
    if (next !== value) {
      onCommit(next);
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      onBlur={() => {
        focusedRef.current = false;
        commit();
      }}
      className={className}
    />
  );
};

const DraftTextInput: React.FC<{
  value: string;
  type?: string;
  placeholder?: string;
  onCommit: (next: string) => void;
  className?: string;
}> = ({ value, type = 'text', placeholder, onCommit, className }) => {
  const [draft, setDraft] = React.useState(value);
  const focusedRef = React.useRef(false);

  React.useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
    }
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed !== value) {
      onCommit(trimmed);
    } else {
      setDraft(trimmed);
    }
  };

  return (
    <input
      type={type}
      value={draft}
      placeholder={placeholder}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      onBlur={() => {
        focusedRef.current = false;
        commit();
      }}
      className={className}
    />
  );
};

const DraftOptionalThresholdInput: React.FC<{
  value?: number;
  placeholder: string;
  onCommit: (next: number | undefined) => void;
  title?: string;
}> = ({ value, placeholder, onCommit, title }) => {
  const [draft, setDraft] = React.useState(value !== undefined ? String(value) : '');
  const focusedRef = React.useRef(false);

  React.useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value !== undefined ? String(value) : '');
    }
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft('');
      onCommit(undefined);
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    const sanitized = sanitizeStrikeThresholdValue(parsed);
    if (sanitized === undefined) {
      setDraft(value !== undefined ? String(value) : '');
      return;
    }
    setDraft(String(sanitized));
    onCommit(sanitized);
  };

  return (
    <input
      type="number"
      min={MIN_STRIKE_THRESHOLD}
      max={MAX_STRIKE_THRESHOLD}
      value={draft}
      placeholder={placeholder}
      title={title}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      onBlur={() => {
        focusedRef.current = false;
        commit();
      }}
      className="w-16 studio-input !px-2 !py-1 text-xs text-center font-mono"
    />
  );
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  initialTab = 'general',
  originRect,
  onOpenReleaseNotes,
  onReplayTour,
}) => {
  const {
    data,
    appInfo,
    updateInbox,
    updateTier,
    updateSettings,
    setThemeMode,
    setThemePalette,
    restoreBackupData,
    loadDemoModels,
    refreshLiveFeed,
    dvrStatus,
    notify,
    updateInfo,
    isCheckingUpdates,
    checkForUpdates,
    runVaultHygieneSweep,
  } = useAppStore();
  const [exportingDiag, setExportingDiag] = useState(false);
  const [runningHygiene, setRunningHygiene] = useState(false);

  const sortedTiers = React.useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const trayCfg = data.settings.tray ?? DEFAULT_TRAY_SETTINGS;
  const dvrCfg = data.settings.dvr ?? DEFAULT_DVR_SETTINGS;
  const snapCfg = data.settings.snapshots ?? DEFAULT_SNAPSHOT_SETTINGS;
  const strikePresetsCfg = data.settings.strikePresets ?? {
    positive: [...POSITIVE_STRIKE_PRESETS],
    negative: [...NEGATIVE_STRIKE_PRESETS],
  };

  const updateTray = (patch: Partial<typeof trayCfg>) =>
    updateSettings({ tray: { ...trayCfg, ...patch } });
  const updateDvr = (patch: Partial<typeof dvrCfg>) =>
    updateSettings({ dvr: { ...dvrCfg, ...patch } });
  const updateSnapshots = (patch: Partial<typeof snapCfg>) =>
    updateSettings({ snapshots: { ...snapCfg, ...patch } });
  const updateStrikePresets = (patch: Partial<typeof strikePresetsCfg>) =>
    updateSettings({ strikePresets: { ...strikePresetsCfg, ...patch } });

  const [newPresetDraft, setNewPresetDraft] = useState<{
    positive: string;
    negative: string;
  }>({ positive: '', negative: '' });
  const [editingPreset, setEditingPreset] = useState<{
    kind: 'positive' | 'negative';
    index: number;
    draft: string;
  } | null>(null);

  const handleAddPreset = (kind: 'positive' | 'negative') => {
    const clean = newPresetDraft[kind].trim().slice(0, 60);
    if (!clean) return;
    const current = strikePresetsCfg[kind];
    if (current.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      notify(`Preset "${clean}" already exists.`, 'warning');
      return;
    }
    updateStrikePresets({ [kind]: [...current, clean] });
    setNewPresetDraft((prev) => ({ ...prev, [kind]: '' }));
    notify(`Added ${kind === 'positive' ? '+1' : '−1'} preset "${clean}".`, 'success');
  };

  const handleSaveEditPreset = () => {
    if (!editingPreset) return;
    const clean = editingPreset.draft.trim().slice(0, 60);
    if (!clean) {
      notify('Preset name cannot be empty.', 'warning');
      return;
    }
    const { kind, index } = editingPreset;
    const current = strikePresetsCfg[kind];
    if (
      current.some(
        (item, idx) => idx !== index && item.toLowerCase() === clean.toLowerCase()
      )
    ) {
      notify(`Preset "${clean}" already exists.`, 'warning');
      return;
    }
    const next = [...current];
    next[index] = clean;
    updateStrikePresets({ [kind]: next });
    setEditingPreset(null);
    notify(`Updated preset to "${clean}".`, 'success');
  };

  const handleDeletePreset = (kind: 'positive' | 'negative', index: number) => {
    const current = strikePresetsCfg[kind];
    const removed = current[index];
    updateStrikePresets({ [kind]: current.filter((_, idx) => idx !== index) });
    if (editingPreset?.kind === kind && editingPreset.index === index) {
      setEditingPreset(null);
    }
    if (removed) {
      notify(`Removed preset "${removed}".`, 'info');
    }
  };

  const handleMovePreset = (
    kind: 'positive' | 'negative',
    index: number,
    dir: -1 | 1
  ) => {
    const current = [...strikePresetsCfg[kind]];
    const target = index + dir;
    if (target < 0 || target >= current.length) return;
    const [moved] = current.splice(index, 1);
    current.splice(target, 0, moved);
    updateStrikePresets({ [kind]: current });
    setEditingPreset(null);
  };

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [testingFeed, setTestingFeed] = useState(false);
  const [feedTestResult, setFeedTestResult] = useState<
    (LiveFetchResult & { parsedCount?: number; testedUrl?: string }) | null
  >(null);

  const [scannedFfmpeg, setScannedFfmpeg] = useState<FfmpegStatus | null>(null);
  const effectiveFfmpeg = scannedFfmpeg ?? dvrStatus?.ffmpeg;

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setFeedTestResult(null);
      setScannedFfmpeg(null);
    }
  }, [open, initialTab]);

  const handleRestoreJson = async () => {
    const res = await desktopBridge.openJsonBackup();
    if (res.canceled || !res.content) return;
    try {
      const parsed = JSON.parse(res.content) as AppData;
      if (!parsed || !Array.isArray(parsed.models) || !Array.isArray(parsed.tiers)) {
        notify('Selected JSON file is not a valid WatchPulse backup.', 'error');
        return;
      }
      restoreBackupData(parsed);
      onClose();
    } catch {
      notify('Could not parse JSON backup file.', 'error');
    }
  };

  const handleTestFeed = async () => {
    setTestingFeed(true);
    setFeedTestResult(null);
    const testedUrl = buildFeedPageUrl(data.settings.liveFeed, 0, 100);
    const res = await desktopBridge.fetchLiveJson(
      testedUrl,
      data.settings.liveFeed.authHeader
    );
    let parsedCount = 0;
    if (res.ok && res.data !== undefined) {
      parsedCount = extractRoomsFromPayload(res.data).rooms.length;
    }
    setFeedTestResult({ ...res, parsedCount, testedUrl });
    setTestingFeed(false);
  };

  const tabButton = (id: SettingsTab, label: string, icon: React.ReactNode) => (
    <button
      key={id}
      type="button"
      data-pill-active={tab === id ? 'true' : undefined}
      onClick={() => setTab(id)}
      className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-transparent transition-colors ${
        tab === id
          ? 'text-indigo-200'
          : 'text-slate-400 hover:text-white'
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      originRect={originRect}
      title="Settings & Under-the-Hood Config"
      subtitle={`WatchPulse v${appInfo?.version ?? '4.0.8'}`}
      maxWidthClass="max-w-4xl"
      heightClass="h-[84vh] min-h-[580px] max-h-[820px]"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
        >
          Done
        </button>
      }
    >
      <div className="space-y-5">
        {/* Merged 4-Tab Settings Bar */}
        <SlidingPillTrack
          activeKey={tab}
          className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-black/40 border border-white/[0.08] w-fit"
          pillClassName="rounded-lg bg-indigo-500/25 border border-indigo-500/40 shadow-sm"
        >
          {tabButton('general', 'General', <Sliders className="w-3.5 h-3.5" />)}
          {tabButton('playlists', 'Playlists, Strikes & Review', <SlidersHorizontal className="w-3.5 h-3.5" />)}
          {tabButton('live', 'Live, DVR & Snapshots', <Radio className="w-3.5 h-3.5" />)}
          {tabButton('proxy', 'Proxy Module', <Globe className="w-3.5 h-3.5" />)}
          {tabButton('advanced', 'Advanced', <Wrench className="w-3.5 h-3.5" />)}
        </SlidingPillTrack>

        {tab === 'playlists' && (
          <div key="settings-playlists" className="space-y-6 animate-panel-enter">
            <TierPlaylistManagerPanel
              active={open && tab === 'playlists'}
            />

            {/* Dynamic Per-Playlist Strike Thresholds & Global Review Cadence */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                    <Scale className="w-4 h-4 text-indigo-400" />
                    <span>Dynamic Strike Thresholds &amp; Re-Sort Rules</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Configure per-playlist Promotion (+) and Demotion (−) strike bars (1–10), plus periodic re-sort and stale thresholds. Leave per-playlist boxes blank to inherit the global defaults.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({
                      defaultPromoThreshold: STRIKE_THRESHOLD,
                      defaultDemoThreshold: STRIKE_THRESHOLD,
                    });
                    sortedTiers.forEach((t) =>
                      updateTier(t.id, {
                        strikePromoThreshold: undefined,
                        strikeDemoThreshold: undefined,
                      })
                    );
                    updateInbox({ strikePromoThreshold: undefined });
                    notify('Reset all playlist strike thresholds to global default (3).', 'info');
                  }}
                  className="text-[11px] text-slate-400 hover:text-white underline"
                >
                  Reset Strike Defaults
                </button>
              </div>

              {/* Global Defaults Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-emerald-300/90 mb-1">
                    Default +Promo At
                  </label>
                  <DraftNumberInput
                    min={MIN_STRIKE_THRESHOLD}
                    max={MAX_STRIKE_THRESHOLD}
                    fallback={STRIKE_THRESHOLD}
                    value={data.settings.defaultPromoThreshold ?? STRIKE_THRESHOLD}
                    onCommit={(val) => updateSettings({ defaultPromoThreshold: val })}
                    className="studio-input text-xs text-center font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-rose-300/90 mb-1">
                    Default −Demo At
                  </label>
                  <DraftNumberInput
                    min={MIN_STRIKE_THRESHOLD}
                    max={MAX_STRIKE_THRESHOLD}
                    fallback={STRIKE_THRESHOLD}
                    value={data.settings.defaultDemoThreshold ?? STRIKE_THRESHOLD}
                    onCommit={(val) => updateSettings({ defaultDemoThreshold: val })}
                    className="studio-input text-xs text-center font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Review Cadence (d)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={365}
                    fallback={0}
                    value={data.settings.defaultReviewCadenceDays}
                    onCommit={(val) => updateSettings({ defaultReviewCadenceDays: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Spread Window (d)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={60}
                    fallback={0}
                    value={data.settings.reviewSpreadDays ?? 7}
                    onCommit={(val) => updateSettings({ reviewSpreadDays: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Stale Offline (d)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={365}
                    fallback={0}
                    value={data.settings.staleOfflineDays}
                    onCommit={(val) => updateSettings({ staleOfflineDays: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Trash Retention (d)
                  </label>
                  <DraftNumberInput
                    min={1}
                    max={365}
                    fallback={45}
                    value={data.settings.trashRetentionDays}
                    onCommit={(val) => updateSettings({ trashRetentionDays: val })}
                    className="studio-input text-xs"
                  />
                </div>
              </div>

              {/* Per-Playlist Threshold Override Matrix */}
              <div className="rounded-xl border border-white/[0.08] overflow-hidden bg-black/25">
                <div className="grid grid-cols-12 gap-2 px-3 py-2 border-b border-white/[0.08] text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-white/[0.02]">
                  <div className="col-span-4">Playlist (Hierarchy Order)</div>
                  <div className="col-span-2 text-center text-emerald-300">+Promote At</div>
                  <div className="col-span-2 text-center text-rose-300">−Demote At</div>
                  <div className="col-span-4">Dynamic Flow Preview</div>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {sortedTiers.map((tier, idx) => {
                    const effective = resolveTierStrikeThresholds(
                      tier.id,
                      data.tiers,
                      data.inbox,
                      data.settings
                    );
                    const upTarget = getAdjacentTierTarget(
                      tier.id,
                      'promotion',
                      data.tiers,
                      data.inbox
                    );
                    const downTarget = getAdjacentTierTarget(
                      tier.id,
                      'demotion',
                      data.tiers,
                      data.inbox
                    );
                    const gPromo = data.settings.defaultPromoThreshold ?? STRIKE_THRESHOLD;
                    const gDemo = data.settings.defaultDemoThreshold ?? STRIKE_THRESHOLD;
                    return (
                      <div
                        key={tier.id}
                        className="grid grid-cols-12 gap-2 px-3 py-2 items-center text-xs hover:bg-white/[0.02]"
                      >
                        <div className="col-span-4 flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono text-slate-500 w-4">
                            #{idx + 1}
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: tier.color }}
                          />
                          <span className="font-medium text-white truncate">
                            {tier.name}
                          </span>
                        </div>
                        <div className="col-span-2 flex justify-center">
                          <DraftOptionalThresholdInput
                            value={tier.strikePromoThreshold}
                            placeholder={`${gPromo}`}
                            title={`+Promote strikes for ${tier.name} (blank = default ${gPromo})`}
                            onCommit={(nextVal) =>
                              updateTier(tier.id, { strikePromoThreshold: nextVal })
                            }
                          />
                        </div>
                        <div className="col-span-2 flex justify-center">
                          <DraftOptionalThresholdInput
                            value={tier.strikeDemoThreshold}
                            placeholder={`${gDemo}`}
                            title={`−Demote strikes for ${tier.name} (blank = default ${gDemo})`}
                            onCommit={(nextVal) =>
                              updateTier(tier.id, { strikeDemoThreshold: nextVal })
                            }
                          />
                        </div>
                        <div className="col-span-4 text-[11px] text-slate-400 truncate">
                          <span className="text-emerald-300 font-mono">
                            +{effective.promoThreshold}
                          </span>{' '}
                          {upTarget ? `→ ${upTarget.name}` : '· Top MVP'}{' '}
                          <span className="text-slate-600 mx-1">|</span>
                          <span className="text-rose-300 font-mono">
                            −{effective.demoThreshold}
                          </span>{' '}
                          {downTarget ? `→ ${downTarget.name}` : ''}
                        </div>
                      </div>
                    );
                  })}

                  {/* Unsorted / Inbox Row */}
                  {(() => {
                    const effectiveInbox = resolveTierStrikeThresholds(
                      'inbox',
                      data.tiers,
                      data.inbox,
                      data.settings
                    );
                    const upFromInbox = getAdjacentTierTarget(
                      'inbox',
                      'promotion',
                      data.tiers,
                      data.inbox
                    );
                    const gPromo = data.settings.defaultPromoThreshold ?? STRIKE_THRESHOLD;
                    return (
                      <div className="grid grid-cols-12 gap-2 px-3 py-2 items-center text-xs bg-white/[0.015]">
                        <div className="col-span-4 flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono text-slate-500 w-4">
                            —
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: data.inbox.color }}
                          />
                          <span className="font-medium text-slate-200 truncate">
                            {data.inbox.name}
                          </span>
                        </div>
                        <div className="col-span-2 flex justify-center">
                          <DraftOptionalThresholdInput
                            value={data.inbox.strikePromoThreshold}
                            placeholder={`${gPromo}`}
                            title={`+Promote strikes out of ${data.inbox.name} (blank = default ${gPromo})`}
                            onCommit={(nextVal) =>
                              updateInbox({ strikePromoThreshold: nextVal })
                            }
                          />
                        </div>
                        <div className="col-span-2 text-center text-[11px] text-slate-500 font-mono">
                          N/A
                        </div>
                        <div className="col-span-4 text-[11px] text-slate-400 truncate">
                          <span className="text-emerald-300 font-mono">
                            +{effectiveInbox.promoThreshold}
                          </span>{' '}
                          {upFromInbox ? `→ ${upFromInbox.name}` : 'No tiers'}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* Case File Strike Reason Presets */}
            <div className="space-y-3">
              <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                    <Scale className="w-4 h-4 text-indigo-400" />
                    <span>Case File Strike Reason Presets</span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Customize the quick +1 / −1 strike chips shown in every Model Case File.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({
                      strikePresets: {
                        positive: [...DEFAULT_STRIKE_PRESETS.positive],
                        negative: [...DEFAULT_STRIKE_PRESETS.negative],
                      },
                    });
                    setEditingPreset(null);
                    notify('Restored all default Positive & Negative strike presets.', 'info');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-300" />
                  Reset All Presets
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(['positive', 'negative'] as const).map((kind) => {
                  const isPos = kind === 'positive';
                  const list = strikePresetsCfg[kind];
                  return (
                    <div
                      key={kind}
                      className={`p-4 rounded-xl border space-y-3 ${
                        isPos
                          ? 'bg-emerald-950/15 border-emerald-500/25'
                          : 'bg-rose-950/15 border-rose-500/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-xs font-bold ${
                              isPos
                                ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                                : 'bg-rose-500/25 text-rose-200 border border-rose-400/40'
                            }`}
                          >
                            {isPos ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                          </span>
                          <div>
                            <div className="text-xs font-semibold text-white">
                              {isPos ? '+1 Positive Strike Presets' : '−1 Negative Strike Presets'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {list.length} preset{list.length === 1 ? '' : 's'} active
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            updateStrikePresets({
                              [kind]: [...DEFAULT_STRIKE_PRESETS[kind]],
                            });
                            if (editingPreset?.kind === kind) setEditingPreset(null);
                            notify(
                              `Reset ${isPos ? 'Positive' : 'Negative'} presets to defaults.`,
                              'info'
                            );
                          }}
                          className="text-[11px] text-slate-400 hover:text-white underline"
                        >
                          Reset
                        </button>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAddPreset(kind);
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={newPresetDraft[kind]}
                          onChange={(e) =>
                            setNewPresetDraft((prev) => ({
                              ...prev,
                              [kind]: e.target.value,
                            }))
                          }
                          maxLength={60}
                          placeholder={
                            isPos
                              ? 'Add positive strike reason...'
                              : 'Add negative strike reason...'
                          }
                          className="studio-input text-xs py-1.5 flex-1"
                        />
                        <button
                          type="submit"
                          disabled={!newPresetDraft[kind].trim()}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-40 ${
                            isPos
                              ? 'bg-emerald-600 hover:bg-emerald-500'
                              : 'bg-rose-600 hover:bg-rose-500'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add
                        </button>
                      </form>

                      {list.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-400 rounded-lg bg-black/25 border border-white/[0.06]">
                          No presets configured. Add a custom preset above or click Reset.
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
                          {list.map((preset, idx) => {
                            const isEditing =
                              editingPreset?.kind === kind && editingPreset.index === idx;
                            return (
                              <div
                                key={`${kind}-${idx}-${preset}`}
                                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/35 border border-white/[0.08] hover:border-white/20 transition-colors"
                              >
                                {isEditing ? (
                                  <div className="flex items-center gap-1.5 flex-1">
                                    <input
                                      type="text"
                                      autoFocus
                                      maxLength={60}
                                      value={editingPreset.draft}
                                      onChange={(e) =>
                                        setEditingPreset({
                                          kind,
                                          index: idx,
                                          draft: e.target.value,
                                        })
                                      }
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          handleSaveEditPreset();
                                        } else if (e.key === 'Escape') {
                                          e.preventDefault();
                                          setEditingPreset(null);
                                        }
                                      }}
                                      className="studio-input text-xs py-1 flex-1"
                                    />
                                    <button
                                      type="button"
                                      onClick={handleSaveEditPreset}
                                      title="Save preset"
                                      className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/35"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingPreset(null)}
                                      title="Cancel"
                                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <span
                                      className={`text-xs font-medium truncate flex-1 ${
                                        isPos ? 'text-emerald-200' : 'text-rose-200'
                                      }`}
                                    >
                                      {isPos ? '+ ' : '− '}
                                      {preset}
                                    </span>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => handleMovePreset(kind, idx, -1)}
                                        title="Move up"
                                        className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-25"
                                      >
                                        <ArrowUp className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === list.length - 1}
                                        onClick={() => handleMovePreset(kind, idx, 1)}
                                        title="Move down"
                                        className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/10 disabled:opacity-25"
                                      >
                                        <ArrowDown className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingPreset({
                                            kind,
                                            index: idx,
                                            draft: preset,
                                          })
                                        }
                                        title="Edit preset"
                                        className="p-1 rounded text-slate-400 hover:text-indigo-300 hover:bg-indigo-500/15"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeletePreset(kind, idx)}
                                        title="Remove preset"
                                        className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Tab 1: General */}
        {tab === 'general' && (
          <div key="settings-general" className="space-y-5 animate-panel-enter">
            {/* Appearance, 5 Signature Palettes & Palette-Driven Dynamic Backgrounds */}
            <div className="p-4 rounded-xl liquid-glass border border-white/[0.08] space-y-4">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Appearance &amp; Color Palette
                </h3>
              </div>
              <p className="text-[11px] text-slate-400">
                Choose Dark or Light polarity paired with any of the 5 curated palettes. Surfaces, accents, controls, and dynamic wallpapers adapt cohesively from your chosen palette.
              </p>

              {/* Polarity Switch (Dark Mode / Light Mode) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(() => {
                  const activeMode = data.settings.themeMode === 'light' ? 'light' : 'dark';
                  const activePal = getPaletteDefinition(data.settings.themePalette);
                  return (
                    [
                      {
                        id: 'dark' as const,
                        label: 'Dark Mode',
                        desc: `${activePal.name} · Base ${activePal.darkMain}`,
                        swatch: activePal.darkMain,
                        icon: Moon,
                      },
                      {
                        id: 'light' as const,
                        label: 'Light Mode',
                        desc: `${activePal.name} · Base ${activePal.lightMain}`,
                        swatch: activePal.lightMain,
                        icon: Sun,
                      },
                    ] as const
                  ).map(({ id, label, desc, swatch, icon: Icon }) => {
                    const active = activeMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={(e) =>
                          setThemeMode(id, getElementCenterOrigin(e.currentTarget))
                        }
                        className={`flex items-center justify-between gap-2.5 p-3 rounded-xl border text-left transition-all ${
                          active
                            ? 'border-indigo-400/80 bg-indigo-500/15 shadow-[0_0_16px_rgba(99,102,241,0.22)] ring-1 ring-indigo-400/50'
                            : 'border-white/10 bg-black/20 hover:bg-white/[0.04] hover:border-white/20'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                active ? 'text-indigo-300' : 'text-slate-400'
                              }`}
                            />
                            <span className="text-xs font-semibold text-white">
                              {label}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono block mt-0.5 truncate">
                            {desc}
                          </span>
                        </div>
                        <span
                          aria-hidden="true"
                          className="w-7 h-7 rounded-lg shrink-0 border border-white/20 shadow-inner"
                          style={{ backgroundColor: swatch }}
                        />
                      </button>
                    );
                  });
                })()}
              </div>

              {/* 5 Signature Color Palettes */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                    Theme Color Palette
                  </div>
                  <p className="text-[10px] text-slate-400">
                    Updates canvas, cards, frosted glass borders, buttons, pills, and every dynamic background in unison.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {THEME_PALETTE_DEFINITIONS.map((pal) => {
                    const currentPalette = sanitizeThemePalette(data.settings.themePalette);
                    const active = currentPalette === pal.id;
                    return (
                      <button
                        key={pal.id}
                        type="button"
                        onClick={(e) =>
                          setThemePalette(pal.id, getElementCenterOrigin(e.currentTarget))
                        }
                        className={`flex flex-col gap-2 p-2.5 rounded-xl border text-left transition-all ${
                          active
                            ? 'border-indigo-400/80 bg-indigo-500/15 ring-1 ring-indigo-400/45 shadow-sm'
                            : 'border-white/10 bg-black/20 hover:bg-white/[0.04] hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-white truncate">
                              {pal.indexLabel}. {pal.name}
                            </div>
                            <div className="text-[9.5px] text-slate-400 truncate">
                              {pal.tagline}
                            </div>
                          </div>
                          {active && (
                            <Check className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                          )}
                        </div>
                        <div className="flex items-center gap-1 w-full">
                          {pal.stops.map((hex) => (
                            <span
                              key={hex}
                              title={hex}
                              className="h-3.5 flex-1 rounded-full border border-white/15"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4 Distinct Palette-Harmonized Dynamic Motion Backgrounds */}
              <div className="pt-3 border-t border-white/[0.08] space-y-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                    Dynamic Background Designs
                  </div>
                  <p className="text-[10px] text-slate-400">
                    4 distinct silhouettes &amp; neighboring color moods — each tuned dynamically to your active palette &amp; Dark/Light mode.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {BACKGROUND_DESIGNS.map((bg) => {
                    const currentBg = sanitizeBackgroundPreset(data.settings.backgroundPreset);
                    const active = currentBg === bg.id;
                    const activeMode = data.settings.themeMode === 'light' ? 'light' : 'dark';
                    const activePal = getPaletteDefinition(data.settings.themePalette);
                    const swatchGradient = buildBackgroundDesignPreview(
                      bg.id,
                      activePal,
                      activeMode
                    );
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => updateSettings({ backgroundPreset: bg.id })}
                        className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all ${
                          active
                            ? 'border-indigo-400/80 bg-indigo-500/15 ring-1 ring-indigo-400/45 shadow-sm'
                            : 'border-white/10 bg-black/20 hover:bg-white/[0.04] hover:border-white/20'
                        }`}
                      >
                        <span
                          className="w-8 h-8 rounded-lg shrink-0 border border-white/20 shadow-inner"
                          style={{ background: swatchGradient }}
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-white truncate">
                            {bg.label}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {bg.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Workflow Preferences
                </h3>
                {onReplayTour && (
                  <button
                    type="button"
                    onClick={onReplayTour}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                    Replay Guided Tour
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 text-xs text-slate-300 bg-white/[0.03] border border-white/10 rounded-lg px-2.5 py-2">
                <div>
                  <span className="font-medium text-slate-200">5s Hold-to-Delete Safeguard</span>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Left-click and hold any Delete Model button for 5s to move directly to the Recycling Bin
                  </p>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <div>
                  <span>Auto-Drop Offline Streams on Watch Wall</span>
                  <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                    Automatically remove stream tiles from the Watch Wall as soon as a model logs off
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(data.settings.autoDropOfflineStreams)}
                  onChange={(e) =>
                    updateSettings({ autoDropOfflineStreams: e.target.checked })
                  }
                  className="rounded border-white/20 bg-black/40 text-indigo-500 shrink-0"
                />
              </label>
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-cyan-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Developer Diagnostics &amp; Vault Hygiene
                </h3>
              </div>
              <p className="text-[11px] text-slate-400">
                WatchPulse maintains a rolling 2-hour diagnostic log buffer of crashes, DVR/FFmpeg processes, snapshot captures, tray boot state, and feed errors. Tokens and secret query parameters are automatically redacted on export.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {desktopBridge.isElectron() && (
                  <>
                    <button
                      type="button"
                      disabled={exportingDiag}
                      onClick={async () => {
                        setExportingDiag(true);
                        try {
                          const res = await desktopBridge.exportDiagnosticLog();
                          if (!res.canceled) {
                            if (res.error) {
                              notify(`Diagnostic export failed: ${res.error}`, 'error');
                            } else {
                              notify(
                                `Exported ${res.entryCount ?? 0} diagnostic event(s) from the last 2 hours.`,
                                'success'
                              );
                            }
                          }
                        } finally {
                          setExportingDiag(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-100 disabled:opacity-50"
                    >
                      <FileText className="w-3.5 h-3.5 text-cyan-300" />
                      {exportingDiag ? 'Exporting...' : 'Export 2h Diagnostic Log...'}
                    </button>

                    <button
                      type="button"
                      disabled={runningHygiene}
                      onClick={async () => {
                        setRunningHygiene(true);
                        try {
                          await runVaultHygieneSweep();
                        } finally {
                          setRunningHygiene(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-slate-200 disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      {runningHygiene ? 'Scanning Vault...' : 'Run Vault Hygiene Sweep'}
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void desktopBridge.openExternal('https://forms.gle/Aur6ud5ffrFTT4MM6')
                  }
                  title="Open Google Form in browser to report a bug/issue, suggest a new feature or improvement, or share general feedback"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-indigo-300" />
                  Bug Report / Feedback Form
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Use the <strong className="text-slate-300">Bug Report / Feedback Form</strong> to report an issue, suggest a new feature or improvement, or share general feedback (opens in your browser).
              </p>
            </div>

            {desktopBridge.isElectron() && (
              <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Download className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                      Updates (GitHub Releases)
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono text-slate-400">
                      Installed: v{appInfo?.version || '5.0.4'}
                      {(appInfo?.buildType || updateInfo?.buildType) === 'portable'
                        ? ' · Portable'
                        : (appInfo?.buildType || updateInfo?.buildType) === 'installed'
                          ? ' · Installed'
                          : ''}
                    </span>
                    {updateInfo?.hasUpdate ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                        v{updateInfo.latestVersion} available
                      </span>
                    ) : updateInfo && !updateInfo.error ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/5 text-slate-300 border border-white/10">
                        Up to date
                      </span>
                    ) : null}
                  </div>
                </div>

                <label className="flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <span className="text-xs font-medium text-white block">
                      Check GitHub automatically on startup
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Silently checks PsychoBear10/WatchPulse releases once per session without blocking startup.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={data.settings.autoCheckUpdates !== false}
                    onChange={(e) => updateSettings({ autoCheckUpdates: e.target.checked })}
                    className="mt-1 accent-indigo-500"
                  />
                </label>

                {updateInfo?.error && (
                  <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-400/30 text-[11px] text-rose-200">
                    Update check error: {updateInfo.error}
                  </div>
                )}

                {updateInfo?.hasUpdate && (updateInfo.releaseTitle || updateInfo.releaseNotes) && (
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30 text-[11px] text-emerald-100 space-y-1">
                    {updateInfo.releaseTitle && (
                      <div className="font-semibold">{updateInfo.releaseTitle}</div>
                    )}
                    {updateInfo.releaseNotes && (
                      <MarkdownLite
                        compact
                        text={updateInfo.releaseNotes}
                        className="line-clamp-4 overflow-hidden text-emerald-100/90"
                      />
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isCheckingUpdates}
                    onClick={() => void checkForUpdates(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-white disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-emerald-300 ${isCheckingUpdates ? 'animate-spin' : ''}`} />
                    {isCheckingUpdates ? 'Checking...' : 'Check for Updates'}
                  </button>

                  {updateInfo?.hasUpdate ? (
                    <div className="flex items-center gap-2">
                      {onOpenReleaseNotes && (
                        <button
                          type="button"
                          onClick={onOpenReleaseNotes}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-100"
                        >
                          View Release Notes
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void desktopBridge.openExternal(
                            updateInfo.downloadUrl || updateInfo.releaseUrl
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-100"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download v{updateInfo.latestVersion}{' '}
                        {(appInfo?.buildType || updateInfo.buildType) === 'portable'
                          ? 'Portable'
                          : 'Installer'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void desktopBridge.openExternal(
                          'https://github.com/PsychoBear10/WatchPulse/releases'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.10] border border-white/10 text-slate-300"
                    >
                      View GitHub Releases
                    </button>
                  )}

                  {updateInfo?.checkedAt && (
                    <span className="text-[10px] text-slate-500 ml-auto">
                      Last checked {new Date(updateInfo.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              </div>
            )}

          </div>
        )}

        {/* Tab 3: Live, DVR & Snapshots (Everyday Monitoring & Capture) */}
        {tab === 'live' && (
          <div key="settings-live" className="space-y-4 animate-panel-enter">
            {/* Live Monitor Quick Controls */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Live Room Monitor &amp; Sync
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => void refreshLiveFeed(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  Sync All Watchlist Now
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-200 cursor-pointer">
                  <span>Enable Live Monitor Polling</span>
                  <input
                    type="checkbox"
                    checked={data.settings.liveFeed.enabled}
                    onChange={(e) =>
                      updateSettings({
                        liveFeed: {
                          ...data.settings.liveFeed,
                          enabled: e.target.checked,
                        },
                      })
                    }
                    className="rounded border-white/20 bg-black/40 text-indigo-500"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-200 cursor-pointer">
                  <span>Auto-Refresh Snapshots on Timer</span>
                  <input
                    type="checkbox"
                    checked={data.settings.liveFeed.autoRefreshSnapshots}
                    onChange={(e) =>
                      updateSettings({
                        liveFeed: {
                          ...data.settings.liveFeed,
                          autoRefreshSnapshots: e.target.checked,
                        },
                      })
                    }
                    className="rounded border-white/20 bg-black/40 text-indigo-500"
                  />
                </label>
              </div>
            </div>

            {/* Auto-DVR Recording & Vault Folder */}
            <div
              data-tour="settings-autodvr-box"
              className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Film className="w-4 h-4 text-rose-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Auto-DVR Recording &amp; Local Vault
                  </h3>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dvrCfg.enabled}
                    onChange={(e) => updateDvr({ enabled: e.target.checked })}
                    className="rounded border-white/20 bg-black/40 accent-rose-500"
                  />
                  <span>Enable Background Auto-DVR</span>
                </label>
              </div>
              <p className="text-[11px] text-slate-400">
                Records flagged models &amp; playlists silently into crash-safe .ts segments and finalizes them to .mp4 in your Vault.
              </p>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Vault Destination Folder (Recordings .mp4 + Snapshots + Storyboards)
                </label>
                <div className="flex gap-2">
                  <DraftTextInput
                    value={dvrCfg.vaultFolder}
                    onCommit={(val) => updateDvr({ vaultFolder: val })}
                    placeholder={
                      appInfo?.defaultVaultPath || 'Default: Videos\\WatchPulse Vault'
                    }
                    className="studio-input text-xs font-mono"
                  />
                  {desktopBridge.isElectron() && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await desktopBridge.pickVaultFolder();
                          if (!res.canceled && res.folderPath) {
                            updateDvr({ vaultFolder: res.folderPath });
                            notify('Updated Vault folder.', 'success');
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-200 whitespace-nowrap"
                      >
                        Browse Folder...
                      </button>
                      <button
                        type="button"
                        onClick={() => void desktopBridge.openVaultFolder()}
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200"
                      >
                        Open
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Stream Quality Cap &amp; Est. Burn Rate
                  </label>
                  <select
                    value={dvrCfg.qualityCap}
                    onChange={(e) =>
                      updateDvr({ qualityCap: e.target.value as DvrQualityCap })
                    }
                    className="studio-input text-xs"
                  >
                    <option value="source">
                      Source / Best (~35–60 MB/min · ~2.1–3.6 GB/hr)
                    </option>
                    <option value="1080p">
                      1080p Max (~25–45 MB/min · ~1.5–2.7 GB/hr)
                    </option>
                    <option value="720p">
                      720p Max (~12–22 MB/min · ~0.7–1.3 GB/hr)
                    </option>
                    <option value="480p">
                      480p Max (~6–11 MB/min · ~0.35–0.65 GB/hr)
                    </option>
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Actual MB/min depends on streamer bitrate; live burn rate displays in the TopNav DVR monitor.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Max Simultaneous Recordings
                  </label>
                  <DraftNumberInput
                    min={1}
                    max={10}
                    fallback={3}
                    value={dvrCfg.maxConcurrentRecordings}
                    onCommit={(val) => updateDvr({ maxConcurrentRecordings: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Max Vault Storage Cap (GB, 0 = ∞)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={10000}
                    fallback={0}
                    value={dvrCfg.maxVaultSizeGb}
                    onCommit={(val) => updateDvr({ maxVaultSizeGb: val })}
                    className="studio-input text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dvrCfg.recordPublicOnly}
                    onChange={(e) =>
                      updateDvr({ recordPublicOnly: e.target.checked })
                    }
                    className="rounded border-white/20 bg-black/40 accent-indigo-500"
                  />
                  <span>Auto-record Public Live shows only</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dvrCfg.backupReminderEnabled !== false}
                    onChange={(e) =>
                      updateDvr({ backupReminderEnabled: e.target.checked })
                    }
                    className="rounded border-white/20 bg-black/40 accent-amber-500"
                  />
                  <span>Low-Storage Cloud Backup Reminders</span>
                </label>
              </div>
            </div>

            {/* Smart Auto-Thumbnailer */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Smart Auto-Thumbnailer
                  </h3>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={snapCfg.enabled}
                    onChange={(e) => updateSnapshots({ enabled: e.target.checked })}
                    className="rounded border-white/20 bg-black/40 accent-emerald-500"
                  />
                  <span>Enabled</span>
                </label>
              </div>
              <p className="text-[11px] text-slate-400">
                Builds a clean snapshot gallery whenever models stream online and updates card thumbnails automatically unless pinned.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Snapshot Capture Scope
                  </label>
                  <select
                    value={snapCfg.scope}
                    onChange={(e) =>
                      updateSnapshots({ scope: e.target.value as SnapshotScope })
                    }
                    className="studio-input text-xs"
                  >
                    <option value="all">All Tracked Models</option>
                    <option value="tiers">Selected Tiers Only</option>
                    <option value="off">Manual Capture Only</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pb-1.5">
                  <input
                    type="checkbox"
                    checked={snapCfg.autoSelectPrimaryThumbnail}
                    onChange={(e) =>
                      updateSnapshots({ autoSelectPrimaryThumbnail: e.target.checked })
                    }
                    className="rounded border-white/20 bg-black/40 accent-emerald-500"
                  />
                  <span>Auto-update card thumbnail unless pinned</span>
                </label>
              </div>

              {snapCfg.scope === 'tiers' && (
                <div className="pt-1 flex flex-wrap gap-1.5">
                  {data.tiers.map((tier) => {
                    const selected = (snapCfg.targetTierIds || []).includes(tier.id);
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        onClick={() => {
                          const current = new Set(snapCfg.targetTierIds || []);
                          if (current.has(tier.id)) current.delete(tier.id);
                          else current.add(tier.id);
                          updateSnapshots({ targetTierIds: Array.from(current) });
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                          selected
                            ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                            : 'bg-white/5 border-white/10 text-slate-400'
                        }`}
                      >
                        {tier.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'proxy' && (
          <ProxyModuleTab
            open={open && tab === 'proxy'}
            proxyModule={data.settings.proxyModule}
            onUpdateProxyModule={(next) => updateSettings({ proxyModule: next })}
          />
        )}

        {/* Tab 5: Advanced Technical Settings */}
        {tab === 'advanced' && (
          <div key="settings-advanced" className="space-y-4 animate-panel-enter">
            {/* Windows System Tray & Startup Behaviour */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <Power className="w-4 h-4 text-cyan-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  System Tray &amp; Background Daemon
                </h3>
              </div>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <div>
                  <span>Minimize to Windows System Tray (Hide off Taskbar)</span>
                  <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                    Minimizing hides WatchPulse off the taskbar while Auto-DVR &amp; Smart Snapshots keep running
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={trayCfg.minimizeToTray}
                  onChange={(e) => updateTray({ minimizeToTray: e.target.checked })}
                  className="rounded border-white/20 bg-black/40 text-indigo-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <div>
                  <span>Close Button Hides to System Tray (Unless Quit from Tray)</span>
                  <p className="text-[11px] text-slate-500 font-normal mt-0.5">
                    Clicking X keeps WatchPulse active in tray; right-click tray icon -&gt; Quit WatchPulse to exit completely
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={trayCfg.closeToTray}
                  onChange={(e) => updateTray({ closeToTray: e.target.checked })}
                  className="rounded border-white/20 bg-black/40 text-indigo-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <span>Launch WatchPulse automatically when Windows starts</span>
                <input
                  type="checkbox"
                  checked={trayCfg.launchOnStartup}
                  onChange={(e) => updateTray({ launchOnStartup: e.target.checked })}
                  className="rounded border-white/20 bg-black/40 text-indigo-500 shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <span className={!trayCfg.launchOnStartup ? 'text-slate-500' : ''}>
                  Start silently inside System Tray on PC boot (no window popup)
                </span>
                <input
                  type="checkbox"
                  disabled={!trayCfg.launchOnStartup}
                  checked={trayCfg.startMinimizedInTray}
                  onChange={(e) => updateTray({ startMinimizedInTray: e.target.checked })}
                  className="rounded border-white/20 bg-black/40 text-indigo-500 shrink-0 disabled:opacity-40"
                />
              </label>
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Local Persistence &amp; Backups
                </h3>
              </div>

              <div className="p-2.5 rounded-lg bg-[#0A0C12] border border-white/[0.06] text-[11px] font-mono text-slate-400 break-all">
                {appInfo?.dataFilePath || 'Local browser storage fallback'}
              </div>

              <div className="flex flex-wrap gap-2">
                {desktopBridge.isElectron() && (
                  <button
                    type="button"
                    onClick={() => void desktopBridge.openDataFolder()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-300" />
                    Open Data Folder
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleRestoreJson}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-indigo-300" />
                  Restore JSON Backup...
                </button>

                <button
                  type="button"
                  onClick={() => {
                    loadDemoModels();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  Load Sample Models
                </button>
              </div>
            </div>

            {/* FFmpeg & Low-Level DVR Engine */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-rose-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    FFmpeg Binary &amp; Low-Level DVR Engine
                  </h3>
                </div>
                {effectiveFfmpeg?.available ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3 h-3" /> FFmpeg Ready ({effectiveFfmpeg.version?.slice(0, 14)})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    FFmpeg Not Detected
                  </span>
                )}
              </div>

              {desktopBridge.isElectron() && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const status = await desktopBridge.detectFfmpeg(dvrCfg.ffmpegPath);
                      setScannedFfmpeg(status);
                      notify(
                        status.available
                          ? `Detected FFmpeg (${status.version})`
                          : status.error || 'FFmpeg not found',
                        status.available ? 'success' : 'error'
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200"
                  >
                    Re-scan FFmpeg
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await desktopBridge.pickFfmpegBinary();
                      if (!picked.canceled && picked.filePath) {
                        const status = await desktopBridge.detectFfmpeg(picked.filePath);
                        setScannedFfmpeg(status);
                        if (status.available) {
                          updateDvr({ ffmpegPath: picked.filePath });
                          notify(`Configured FFmpeg: ${status.version}`, 'success');
                        } else {
                          notify('Selected file is not a working ffmpeg binary.', 'error');
                        }
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200"
                  >
                    Locate ffmpeg.exe Manually...
                  </button>
                  {dvrCfg.ffmpegPath && (
                    <span className="text-[10px] font-mono text-slate-400 truncate max-w-xs">
                      {dvrCfg.ffmpegPath}
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Split Long Streams (Minutes)
                  </label>
                  <select
                    value={dvrCfg.splitSegmentMinutes}
                    onChange={(e) =>
                      updateDvr({
                        splitSegmentMinutes: Number.parseInt(e.target.value, 10) || 0,
                      })
                    }
                    className="studio-input text-xs"
                  >
                    <option value={0}>Single File (No Split)</option>
                    <option value={30}>Every 30 Minutes</option>
                    <option value={60}>Every 60 Minutes</option>
                    <option value={120}>Every 2 Hours</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Discard Blips Shorter Than (Seconds)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={600}
                    fallback={30}
                    value={dvrCfg.minValidDurationSec}
                    onCommit={(val) => updateDvr({ minValidDurationSec: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Away / Reconnect Grace Window (Seconds)
                  </label>
                  <DraftNumberInput
                    min={15}
                    max={600}
                    fallback={90}
                    value={dvrCfg.reconnectGraceSec}
                    onCommit={(val) => updateDvr({ reconnectGraceSec: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Min Free Disk Safety Floor (GB)
                  </label>
                  <DraftNumberInput
                    min={2}
                    max={1000}
                    fallback={15}
                    value={dvrCfg.minFreeDiskSpaceGb}
                    onCommit={(val) => updateDvr({ minFreeDiskSpaceGb: val })}
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    When Vault Size Cap Is Reached
                  </label>
                  <select
                    value={dvrCfg.diskCapPolicy}
                    onChange={(e) =>
                      updateDvr({ diskCapPolicy: e.target.value as DvrDiskCapPolicy })
                    }
                    className="studio-input text-xs"
                  >
                    <option value="stop">Stop &amp; Alert (Never Auto-Delete)</option>
                    <option value="prune_oldest">Auto-Prune Oldest Unstarred Files</option>
                  </select>
                </div>

                <div>
                  <label
                    className="block text-[11px] text-slate-400 mb-1"
                    title="Auto-purge shields the newest N unstarred recordings per model (starred excluded). Can also be overridden per model in Vault."
                  >
                    Protected Recordings / Model (Excl. Starred)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={500}
                    fallback={0}
                    value={dvrCfg.defaultMinProtectedRecordings ?? 0}
                    onCommit={(val) => updateDvr({ defaultMinProtectedRecordings: val })}
                    className="studio-input text-xs"
                  />
                </div>

                {dvrCfg.backupReminderEnabled !== false && (
                  <>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Low-Space Warning (% Left)
                      </label>
                      <DraftNumberInput
                        min={1}
                        max={50}
                        fallback={10}
                        value={dvrCfg.backupWarningPct ?? 10}
                        onCommit={(val) =>
                          updateDvr({
                            backupWarningPct: val,
                            backupCriticalPct: Math.min(dvrCfg.backupCriticalPct ?? 3, val),
                          })
                        }
                        className="studio-input text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Critical Re-alert (% Left, 0 = Off)
                      </label>
                      <DraftNumberInput
                        min={0}
                        max={Math.min(25, dvrCfg.backupWarningPct ?? 10)}
                        fallback={0}
                        value={dvrCfg.backupCriticalPct ?? 3}
                        onCommit={(val) =>
                          updateDvr({
                            backupCriticalPct: Math.min(val, dvrCfg.backupWarningPct ?? 10),
                          })
                        }
                        className="studio-input text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Backup Snooze Duration (Hours)
                      </label>
                      <DraftNumberInput
                        min={1}
                        max={168}
                        fallback={24}
                        value={dvrCfg.backupSnoozeHours ?? 24}
                        onCommit={(val) => updateDvr({ backupSnoozeHours: val })}
                        className="studio-input text-xs"
                      />
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Snapshot Capture Timings & Storyboards */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Snapshot Timings, Retention &amp; Storyboards
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Stream Settle Delay (90–240s): {snapCfg.initialDelaySec}s
                  </label>
                  <input
                    type="range"
                    min={90}
                    max={240}
                    step={15}
                    value={snapCfg.initialDelaySec}
                    onChange={(e) =>
                      updateSnapshots({
                        initialDelaySec: Number.parseInt(e.target.value, 10),
                      })
                    }
                    className="w-full accent-emerald-400"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Recurring Live Interval
                  </label>
                  <select
                    value={snapCfg.intervalMin}
                    onChange={(e) =>
                      updateSnapshots({
                        intervalMin: Number.parseInt(e.target.value, 10) || 30,
                      })
                    }
                    className="studio-input text-xs"
                  >
                    <option value={10}>Every 10 Minutes</option>
                    <option value={15}>Every 15 Minutes</option>
                    <option value={30}>Every 30 Minutes</option>
                    <option value={45}>Every 45 Minutes</option>
                    <option value={60}>Every 60 Minutes</option>
                    <option value={90}>Every 90 Minutes</option>
                    <option value={120}>Every 2 Hours</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Max Snapshots Kept / Model (0 = ∞)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={500}
                    fallback={60}
                    value={snapCfg.maxSnapshotsPerModel}
                    onCommit={(val) => updateSnapshots({ maxSnapshotsPerModel: val })}
                    className="studio-input text-xs"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={snapCfg.generateDvrStoryboards}
                  onChange={(e) =>
                    updateSnapshots({ generateDvrStoryboards: e.target.checked })
                  }
                  className="rounded border-white/20 bg-black/40 accent-indigo-500"
                />
                <span>
                  Generate 6-frame hover-to-scrub storyboards for saved .mp4 videos
                </span>
              </label>
            </div>

            {/* Live Room Feed API Poller & Diagnostics */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                    <Activity className="w-4 h-4 text-sky-400" />
                    <span>Live Room Feed API Poller &amp; Diagnostics</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Configure polling cadence, affiliate <code className="text-indigo-300">wm</code> code, custom JSON endpoint placeholders (<code className="text-indigo-300">{'{wm}'}</code>, <code className="text-indigo-300">{'{limit}'}</code>, <code className="text-indigo-300">{'{offset}'}</code>), and auth headers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({
                      liveFeed: { ...DEFAULT_LIVE_FEED },
                    })
                  }
                  className="text-[11px] text-slate-400 hover:text-white underline"
                >
                  Reset Feed Defaults
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Affiliate Campaign Code (wm)
                  </label>
                  <input
                    type="text"
                    value={data.settings.liveFeed.affiliateWm}
                    onChange={(e) =>
                      updateSettings({
                        liveFeed: {
                          ...data.settings.liveFeed,
                          affiliateWm: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g. your_wm_code"
                    className="studio-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Refresh Interval (Seconds, min 10)
                  </label>
                  <DraftNumberInput
                    min={10}
                    max={600}
                    fallback={30}
                    value={data.settings.liveFeed.refreshIntervalSec}
                    onCommit={(val) =>
                      updateSettings({
                        liveFeed: {
                          ...data.settings.liveFeed,
                          refreshIntervalSec: val,
                        },
                      })
                    }
                    className="studio-input text-xs"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Max Pages per Poll (500/page, up to 25)
                  </label>
                  <DraftNumberInput
                    min={1}
                    max={25}
                    fallback={1}
                    value={data.settings.liveFeed.maxPages}
                    onCommit={(val) =>
                      updateSettings({
                        liveFeed: {
                          ...data.settings.liveFeed,
                          maxPages: val,
                        },
                      })
                    }
                    className="studio-input text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-medium text-slate-400">
                    Online Rooms API Endpoint Template
                  </label>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span className="text-slate-500">Presets:</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          liveFeed: {
                            ...data.settings.liveFeed,
                            endpointTemplate:
                              'https://chaturbate.com/api/ts/roomlist/room-list/?offset={offset}&limit={limit}',
                            maxPages: 10,
                          },
                        })
                      }
                      className="px-2 py-0.5 rounded bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/30 text-indigo-300 font-medium transition-colors"
                    >
                      Chaturbate Native
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          liveFeed: {
                            ...data.settings.liveFeed,
                            endpointTemplate:
                              'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&format=json&limit={limit}&offset={offset}',
                            maxPages: 5,
                          },
                        })
                      }
                      className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/10 border border-white/10 text-slate-300 transition-colors"
                    >
                      Affiliate API
                    </button>
                  </div>
                </div>
                <DraftTextInput
                  value={data.settings.liveFeed.endpointTemplate}
                  onCommit={(val) =>
                    updateSettings({
                      liveFeed: {
                        ...data.settings.liveFeed,
                        endpointTemplate: val,
                      },
                    })
                  }
                  className="studio-input text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Authorization Header (optional — e.g. Bearer token for Statbate Plus / custom feed)
                </label>
                <DraftTextInput
                  type="password"
                  value={data.settings.liveFeed.authHeader ?? ''}
                  onCommit={(val) =>
                    updateSettings({
                      liveFeed: {
                        ...data.settings.liveFeed,
                        authHeader: val,
                      },
                    })
                  }
                  placeholder="Bearer your_api_token"
                  className="studio-input text-xs font-mono"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void handleTestFeed()}
                  disabled={testingFeed}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-white disabled:opacity-50"
                >
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  {testingFeed ? 'Testing...' : 'Test Feed Connection'}
                </button>
              </div>

              {feedTestResult && (
                <div
                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                    feedTestResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                  }`}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>
                      {feedTestResult.ok
                        ? `Connected cleanly — parsed ${feedTestResult.parsedCount ?? 0} rooms`
                        : `Connection check failed: ${feedTestResult.error}`}
                    </span>
                    <span className="font-mono text-[11px] opacity-80">
                      HTTP {feedTestResult.status} · {feedTestResult.latencyMs}ms
                    </span>
                  </div>
                  {feedTestResult.testedUrl && (
                    <div className="text-[10px] font-mono opacity-75 break-all">
                      {feedTestResult.testedUrl}
                    </div>
                  )}
                  {feedTestResult.rawSnippet && (
                    <pre className="mt-1 p-2 rounded bg-black/40 text-[10px] font-mono overflow-x-auto">
                      {feedTestResult.rawSnippet}
                    </pre>
                  )}
                </div>
              )}
            </div>

            {/* Automated URL & Silent Preview Templates */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-indigo-400" />
                    <span>Automated URL &amp; Silent Preview Templates</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Customize generated profile and embed URLs using{' '}
                    <code className="text-indigo-300">{'{username}'}</code>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ urlTemplates: { ...DEFAULT_URL_TEMPLATES } })
                  }
                  className="text-xs text-slate-400 hover:text-white underline"
                >
                  Reset Defaults
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    CBHours Tracker Template
                  </label>
                  <DraftTextInput
                    value={data.settings.urlTemplates.cbhours}
                    onCommit={(val) =>
                      updateSettings({
                        urlTemplates: {
                          ...data.settings.urlTemplates,
                          cbhours: val,
                        },
                      })
                    }
                    className="studio-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    CBExplorer Watchlist Template
                  </label>
                  <DraftTextInput
                    value={data.settings.urlTemplates.cbexplorer}
                    onCommit={(val) =>
                      updateSettings({
                        urlTemplates: {
                          ...data.settings.urlTemplates,
                          cbexplorer: val,
                        },
                      })
                    }
                    className="studio-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    ArchiveBate Recordings Template
                  </label>
                  <DraftTextInput
                    value={data.settings.urlTemplates.archivebate}
                    onCommit={(val) =>
                      updateSettings({
                        urlTemplates: {
                          ...data.settings.urlTemplates,
                          archivebate: val,
                        },
                      })
                    }
                    className="studio-input text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Silent Live View Embed Template (Muted Webview)
                  </label>
                  <DraftTextInput
                    value={data.settings.urlTemplates.livePreview}
                    onCommit={(val) =>
                      updateSettings({
                        urlTemplates: {
                          ...data.settings.urlTemplates,
                          livePreview: val,
                        },
                      })
                    }
                    className="studio-input text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
};
