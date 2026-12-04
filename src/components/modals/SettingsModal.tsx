import React, { useEffect, useState } from 'react';
import {
  Activity,
  Camera,
  CheckCircle2,
  CircleDot,
  Film,
  FolderOpen,
  HardDrive,
  Keyboard,
  Link2,
  Moon,
  Palette,
  Power,
  Radio,
  RotateCcw,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Sun,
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
import { buildFeedPageUrl, extractRoomsFromPayload } from '../../utils/liveFeed';
import { ModalShell } from '../common/ModalShell';
import { TierPlaylistManagerPanel } from '../common/TierPlaylistManagerPanel';

export type SettingsTab = 'general' | 'playlists' | 'live' | 'dvr' | 'templates';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsTab;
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

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  initialTab = 'general',
}) => {
  const {
    data,
    appInfo,
    updateSettings,
    restoreBackupData,
    loadDemoModels,
    refreshLiveFeed,
    dvrStatus,
    notify,
  } = useAppStore();

  const trayCfg = data.settings.tray ?? DEFAULT_TRAY_SETTINGS;
  const dvrCfg = data.settings.dvr ?? DEFAULT_DVR_SETTINGS;
  const snapCfg = data.settings.snapshots ?? DEFAULT_SNAPSHOT_SETTINGS;

  const updateTray = (patch: Partial<typeof trayCfg>) =>
    updateSettings({ tray: { ...trayCfg, ...patch } });
  const updateDvr = (patch: Partial<typeof dvrCfg>) =>
    updateSettings({ dvr: { ...dvrCfg, ...patch } });
  const updateSnapshots = (patch: Partial<typeof snapCfg>) =>
    updateSettings({ snapshots: { ...snapCfg, ...patch } });

  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [testingFeed, setTestingFeed] = useState(false);
  const [feedTestResult, setFeedTestResult] = useState<
    (LiveFetchResult & { parsedCount?: number; testedUrl?: string }) | null
  >(null);

  const [isRecordingHotkey, setIsRecordingHotkey] = useState(false);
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
      onClick={() => setTab(id)}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
        tab === id
          ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-500/40'
          : 'text-slate-400 hover:text-white border border-transparent'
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
      title="Settings & Under-the-Hood Config"
      subtitle={`WatchPulse v${appInfo?.version ?? '4.0.7'}`}
      maxWidthClass="max-w-4xl"
      heightClass="h-[84vh] min-h-[580px] max-h-[820px]"
      disableEscapeClose={tab === 'playlists' && isRecordingHotkey}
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
        {/* Settings Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-black/40 border border-white/[0.08] w-fit">
          {tabButton('general', 'General & Tray', <Sliders className="w-3.5 h-3.5" />)}
          {tabButton('playlists', 'Playlists & Tiers', <SlidersHorizontal className="w-3.5 h-3.5" />)}
          {tabButton('live', 'Live Monitor & Re-Sort', <Radio className="w-3.5 h-3.5" />)}
          {tabButton('dvr', 'Auto-DVR & Vault', <Film className="w-3.5 h-3.5" />)}
          {tabButton('templates', 'URL Templates', <Link2 className="w-3.5 h-3.5" />)}
        </div>

        {tab === 'playlists' && (
          <TierPlaylistManagerPanel
            active={open && tab === 'playlists'}
            onRecordingChange={setIsRecordingHotkey}
          />
        )}

        {/* Tab 1: General & Shortcuts */}
        {tab === 'general' && (
          <div className="space-y-5">
            {/* Appearance & Theme (Dark, Grey, Light) */}
            <div className="p-4 rounded-xl liquid-glass border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Appearance &amp; Theme
                </h3>
              </div>
              <p className="text-[11px] text-slate-400">
                Choose between Deep Obsidian Dark, Frosted Grey, or Modern Light mode with Apple liquid glass materials.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                {(
                  [
                    {
                      id: 'dark',
                      label: 'Dark Mode',
                      desc: 'Deep obsidian acrylic',
                      icon: Moon,
                    },
                    {
                      id: 'grey',
                      label: 'Grey Mode',
                      desc: 'Subtle slate studio glass',
                      icon: CircleDot,
                    },
                    {
                      id: 'light',
                      label: 'Light Mode',
                      desc: 'Bright high-contrast liquid',
                      icon: Sun,
                    },
                  ] as const
                ).map(({ id, label, desc, icon: Icon }) => {
                  const active = (data.settings.themeMode ?? 'dark') === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => updateSettings({ themeMode: id })}
                      className={`flex flex-col items-start gap-1 p-3 rounded-xl border text-left transition-all ${
                        active
                          ? 'border-indigo-400/80 bg-indigo-500/15 shadow-[0_0_16px_rgba(99,102,241,0.25)] ring-1 ring-indigo-400/50'
                          : 'border-white/10 bg-black/20 hover:bg-white/[0.04] hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Icon
                          className={`w-4 h-4 ${
                            active ? 'text-indigo-300' : 'text-slate-400'
                          }`}
                        />
                        <span className="text-xs font-semibold text-white">
                          {label}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400">{desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Workflow Preferences
              </h3>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <span>Show keyboard hotkey badges across buttons and columns</span>
                <input
                  type="checkbox"
                  checked={data.settings.showKeyboardHints}
                  onChange={(e) =>
                    updateSettings({ showKeyboardHints: e.target.checked })
                  }
                  className="rounded border-white/20 bg-black/40 text-indigo-500"
                />
              </label>

              <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
                <span>Confirm before deleting models</span>
                <input
                  type="checkbox"
                  checked={data.settings.confirmDelete}
                  onChange={(e) =>
                    updateSettings({ confirmDelete: e.target.checked })
                  }
                  className="rounded border-white/20 bg-black/40 text-indigo-500"
                />
              </label>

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
                  Local Persistence & Backups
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

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-indigo-300" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Keyboard Shortcuts
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Live Monitor View</span>
                  <kbd className="kbd-cap">Ctrl+1</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Rapid Sorter View</span>
                  <kbd className="kbd-cap">Ctrl+2</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Kanban Board View</span>
                  <kbd className="kbd-cap">Ctrl+3</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Rapid Sorter → Data Grid</span>
                  <kbd className="kbd-cap">Ctrl+4</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Import / Add Models</span>
                  <kbd className="kbd-cap">Ctrl+I</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Skip Deck Card</span>
                  <kbd className="kbd-cap">Space</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Undo Deck Action</span>
                  <kbd className="kbd-cap">Z / ⌫</kbd>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-white/[0.05]">
                  <span className="text-slate-400">Exit Quick-Edit Input</span>
                  <kbd className="kbd-cap">Esc</kbd>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Live Monitor & Periodic Re-Sort */}
        {tab === 'live' && (
          <div className="space-y-5">
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Periodic Tier Re-Sort & Stale Thresholds
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Flag models whose tier hasn&apos;t been reviewed within N days, spreading re-sorts randomly across an additional window to prevent review spikes.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Default Review Cadence (Days, 0 = off)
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
                    Cadence Random Spread (Days)
                  </label>
                  <DraftNumberInput
                    min={0}
                    max={60}
                    fallback={0}
                    value={data.settings.reviewSpreadDays ?? 7}
                    onCommit={(val) => updateSettings({ reviewSpreadDays: val })}
                    className="studio-input text-xs"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Spreads re-sorting evenly over +N days
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    Stale Offline Threshold (Days)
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
                    Recycling Bin Retention (Days)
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
            </div>

            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Live Room Feed Poller (Zero-Config / Affiliate / Custom JSON)
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    By default, WatchPulse polls Chaturbate&apos;s native live rooms API (zero-config, no affiliate campaign code required) plus direct watchlist fallback verification. You can also switch to a Chaturbate Affiliate <code className="text-indigo-300">wm</code> URL or custom JSON feed. Placeholders:{' '}
                    <code className="text-indigo-300">{'{wm}'}</code>,{' '}
                    <code className="text-indigo-300">{'{limit}'}</code>,{' '}
                    <code className="text-indigo-300">{'{offset}'}</code>.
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
                      title="Direct Chaturbate API - Zero setup required"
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
                      title="Affiliate Program API - Requires wm code"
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

                <button
                  type="button"
                  onClick={() => void refreshLiveFeed(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white"
                >
                  Sync All Watchlist Now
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
          </div>
        )}

        {/* Tab: Auto-DVR, Guardrails & Smart Snapshots */}
        {tab === 'dvr' && (
          <div className="space-y-4">
            {/* Vault Folder & FFmpeg Status */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Vault Storage Folder &amp; MP4 Engine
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

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Custom Vault Destination Folder (Recordings .mp4 + Snapshots + Storyboards)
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

              {desktopBridge.isElectron() && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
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
            </div>

            {/* Auto-DVR Guardrails */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-rose-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Auto-DVR Watchlist Rules &amp; Guardrails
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
                Records flagged models &amp; tiers silently off-screen with full Audio + Video into crash-safe .ts segments and finalizes every capture to .mp4 (including automatic recovery after power loss).
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Stream Quality Cap
                  </label>
                  <select
                    value={dvrCfg.qualityCap}
                    onChange={(e) =>
                      updateDvr({ qualityCap: e.target.value as DvrQualityCap })
                    }
                    className="studio-input text-xs"
                  >
                    <option value="source">Source / Best Available</option>
                    <option value="1080p">1080p Max (Recommended)</option>
                    <option value="720p">720p Max (Space Saver)</option>
                    <option value="480p">480p Max (Ultra Light)</option>
                  </select>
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
                    Split Long Streams (Minutes, 0 = Off)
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
                    Max Vault Storage Cap (GB, 0 = Unlimited)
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

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Min Free Disk Space Safety Floor (GB)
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
                    <option value="prune_oldest">
                      Auto-Prune Oldest Unstarred Files
                    </option>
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

                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-5">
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
              </div>

              {/* Low-Storage Cloud Backup Reminder Controls */}
              <div className="pt-3 border-t border-white/10 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-amber-200">
                      Low-Storage Cloud Backup Reminder
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Shows a Vault banner + once-per-crossing Windows alert when Vault cap or drive headroom drops low so you can back up oldest unstarred videos to cloud.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={dvrCfg.backupReminderEnabled !== false}
                      onChange={(e) =>
                        updateDvr({ backupReminderEnabled: e.target.checked })
                      }
                      className="rounded border-white/20 bg-black/40 accent-amber-500"
                    />
                    <span>Enabled</span>
                  </label>
                </div>

                {dvrCfg.backupReminderEnabled !== false && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Warning Threshold (% Left)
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
                        Snooze Duration (Hours)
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
                  </div>
                )}
              </div>
            </div>

            {/* Smart Auto-Thumbnailer */}
            <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                    Smart Auto-Thumbnailer (Hands-Free Snapshot Library)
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
                Builds a crisp snapshot library inside the Vault whenever models stream online — even if Auto-DVR recording is off. Automatically selects an updated primary thumbnail unless you pin a specific snapshot.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Snapshot Scope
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

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Stream Settle Delay (90–240s): {snapCfg.initialDelaySec}s
                  </label>
                  <div className="flex items-center gap-2">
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
                      className="flex-1 accent-emerald-400"
                    />
                  </div>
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
                    <option value={30}>Every 30 Minutes</option>
                    <option value={45}>Every 45 Minutes</option>
                    <option value={60}>Every 60 Minutes</option>
                    <option value={90}>Every 90 Minutes</option>
                    <option value={120}>Every 2 Hours</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Max Snapshots Kept Per Model (0 = Unlimited)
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

                <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer sm:col-span-2 pt-4">
                  <input
                    type="checkbox"
                    checked={snapCfg.autoSelectPrimaryThumbnail}
                    onChange={(e) =>
                      updateSnapshots({ autoSelectPrimaryThumbnail: e.target.checked })
                    }
                    className="rounded border-white/20 bg-black/40 accent-emerald-500"
                  />
                  <span>
                    Auto-update card thumbnail unless I pin a favorite snapshot
                  </span>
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
          </div>
        )}

        {/* Tab 3: URL Templates */}
        {tab === 'templates' && (
          <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Automated URL & Silent Preview Templates
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Customize every dynamically generated URL. Use{' '}
                  <code className="text-indigo-300">{'{username}'}</code> where the sanitized handle belongs.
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

            <div className="space-y-3">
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
        )}
      </div>
    </ModalShell>
  );
};
