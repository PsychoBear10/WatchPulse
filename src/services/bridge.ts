import {
  ActiveExternalVodDownload,
  AppData,
  AppInfo,
  DiagnosticExportResult,
  DiagnosticLogInput,
  DvrSettings,
  DvrStatusSnapshot,
  DvrSyncPayload,
  ExternalVodDownloadResult,
  ExternalVodResolveResult,
  ExternalVodThumbnailResult,
  FfmpegStatus,
  GitHubUpdateCheckResult,
  HygieneSweepResult,
  ImportVerificationResult,
  LiveFetchResult,
  LiveFeedConfig,
  LiveRoomInfo,
  LiveStreamResolveResult,
  MultiSourceModelTelemetry,
  OpenFileResult,
  OpenImageResult,
  PipParams,
  PipState,
  RecordingFinishedEvent,
  RenameVaultItemResult,
  SaveFileResult,
  SnapshotCapturedEvent,
  SnapshotSettings,
  TraySettings,
  UrlTemplates,
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
} from '../types/models';
import { DEFAULT_STRIKE_PRESETS } from '../utils/strikes';

const LOCAL_STORAGE_KEY = 'watchpulse_fallback_v1';
const LEGACY_LOCAL_STORAGE_KEY = 'modelsort_studio_fallback_v1';

export const DEFAULT_URL_TEMPLATES: UrlTemplates = {
  cbhours: 'https://www.cbhours.com/user/{username}.html',
  cbexplorer: 'https://cbexplorer.com/{username}',
  archivebate: 'https://archivebate.com/profile/{username}',
  livePreview:
    'https://chaturbate.com/embed/{username}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black',
};

export const DEFAULT_LIVE_FEED: LiveFeedConfig = {
  enabled: true,
  endpointTemplate:
    'https://chaturbate.com/api/ts/roomlist/room-list/?offset={offset}&limit={limit}',
  affiliateWm: '',
  authHeader: '',
  refreshIntervalSec: 45,
  maxPages: 10,
  autoRefreshSnapshots: true,
};

export const DEFAULT_TRAY_SETTINGS: TraySettings = {
  minimizeToTray: true,
  closeToTray: true,
  launchOnStartup: true,
  startMinimizedInTray: true,
};

export const DEFAULT_DVR_SETTINGS: DvrSettings = {
  enabled: false,
  vaultFolder: '',
  maxConcurrentRecordings: 3,
  maxVaultSizeGb: 150,
  minFreeDiskSpaceGb: 15,
  diskCapPolicy: 'stop',
  qualityCap: '1080p',
  splitSegmentMinutes: 0,
  minValidDurationSec: 30,
  reconnectGraceSec: 90,
  recordPublicOnly: true,
  defaultMinProtectedRecordings: 0,
  ffmpegPath: '',
  backupReminderEnabled: true,
  backupWarningPct: 10,
  backupCriticalPct: 3,
  backupSnoozeHours: 24,
};

export const DEFAULT_SNAPSHOT_SETTINGS: SnapshotSettings = {
  enabled: true,
  scope: 'all',
  targetTierIds: [],
  initialDelaySec: 150,
  intervalMin: 30,
  maxSnapshotsPerModel: 60,
  autoSelectPrimaryThumbnail: true,
  generateDvrStoryboards: true,
};

export const DEFAULT_PROXY_MODULE_SETTINGS: import('../types/models').ProxyModuleSettings = {
  enabled: false,
  autoFreePoolEnabled: true,
  psiphonEnabled: true,
  freeProxyQualityCap: '480p',
  customProxies: [],
  disabledZones: [],
};

export function createDefaultAppData(): AppData {
  return {
    version: 2,
    inbox: {
      id: 'inbox',
      name: 'Unsorted / Inbox',
      color: '#94A3B8',
      hotkey: '0',
    },
    tiers: [
      {
        id: 'tier_priority_1',
        name: 'Priority 1',
        color: '#F43F5E',
        hotkey: '1',
        order: 0,
        description: 'Top-priority models to monitor closely',
        reviewCadenceDays: 7,
      },
      {
        id: 'tier_priority_2',
        name: 'Priority 2',
        color: '#F59E0B',
        hotkey: '2',
        order: 1,
        description: 'Strong favorites and frequent streams',
        reviewCadenceDays: 14,
      },
      {
        id: 'tier_watchlist',
        name: 'Watchlist',
        color: '#10B981',
        hotkey: 'W',
        order: 2,
        description: 'Active discovery and schedule tracking',
        reviewCadenceDays: 21,
      },
      {
        id: 'tier_backlog',
        name: 'Backlog',
        color: '#6366F1',
        hotkey: 'B',
        order: 3,
        description: 'Review later when time permits',
        reviewCadenceDays: 30,
      },
      {
        id: 'tier_inactive',
        name: 'Inactive',
        color: '#64748B',
        hotkey: 'X',
        order: 4,
        description: 'Archived or rarely online',
        reviewCadenceDays: 0,
      },
    ],
    models: [],
    trashedModels: [],
    settings: {
      confirmDelete: true,
      deckSourceFilter: '__due__',
      triageDefaultMigrated: true,
      hasCompletedOnboarding: false,
      trayDaemonDefaultsMigrated: true,
      defaultReviewCadenceDays: 14,
      reviewSpreadDays: 7,
      staleOfflineDays: 30,
      trashRetentionDays: 45,
      defaultPromoThreshold: 3,
      defaultDemoThreshold: 3,
      autoDropOfflineStreams: false,
      autoCheckUpdates: true,
      urlTemplates: { ...DEFAULT_URL_TEMPLATES },
      liveFeed: { ...DEFAULT_LIVE_FEED },
      themeMode: 'dark',
      themePalette: 'smoky_lavender',
      backgroundPreset: 'nebula_blooms',
      tray: { ...DEFAULT_TRAY_SETTINGS },
      dvr: { ...DEFAULT_DVR_SETTINGS },
      snapshots: { ...DEFAULT_SNAPSHOT_SETTINGS, targetTierIds: [] },
      strikePresets: {
        positive: [...DEFAULT_STRIKE_PRESETS.positive],
        negative: [...DEFAULT_STRIKE_PRESETS.negative],
      },
    },
  };
}

export const desktopBridge = {
  isElectron(): boolean {
    return typeof window !== 'undefined' && Boolean(window.electronAPI);
  },

  async loadData(): Promise<AppData> {
    if (window.electronAPI) {
      return window.electronAPI.loadData();
    }
    try {
      const raw =
        localStorage.getItem(LOCAL_STORAGE_KEY) ||
        localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as AppData;
      }
    } catch {
      // ignore corrupted fallback storage
    }
    const defaults = createDefaultAppData();
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(defaults));
    } catch {
      // ignore storage quota/privacy mode failures
    }
    return defaults;
  },

  async saveData(data: AppData): Promise<AppData> {
    if (window.electronAPI) {
      return window.electronAPI.saveData(data);
    }
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore storage quota/privacy mode failures
    }
    return data;
  },

  saveDataSync(data: AppData): boolean {
    if (window.electronAPI?.saveDataSync) {
      return window.electronAPI.saveDataSync(data);
    }
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  },

  async openExternal(url: string): Promise<boolean> {
    if (!url) return false;
    if (window.electronAPI) {
      return window.electronAPI.openExternal(url);
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      return false;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  },

  async openDataFolder(): Promise<void> {
    if (window.electronAPI) {
      await window.electronAPI.openDataFolder();
    }
  },

  async openCsvFile(): Promise<OpenFileResult> {
    if (window.electronAPI) {
      return window.electronAPI.openCsvFile();
    }
    return { canceled: true };
  },

  async openJsonBackup(): Promise<OpenFileResult> {
    if (window.electronAPI) {
      return window.electronAPI.openJsonBackup();
    }
    return { canceled: true };
  },

  async openImageFile(): Promise<OpenImageResult> {
    if (window.electronAPI) {
      return window.electronAPI.openImageFile();
    }
    return { canceled: true };
  },

  async saveExportFile(params: {
    defaultName: string;
    content: string;
    extension: 'csv' | 'json' | 'txt';
  }): Promise<SaveFileResult> {
    if (window.electronAPI) {
      return window.electronAPI.saveExportFile(params);
    }
    const blob = new Blob([params.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = params.defaultName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { canceled: false, filePath: params.defaultName };
  },

  async copyText(text: string): Promise<boolean> {
    if (window.electronAPI) {
      return window.electronAPI.copyText(text);
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  },

  async readClipboardText(): Promise<string> {
    if (window.electronAPI) {
      return window.electronAPI.readClipboardText();
    }
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  },

  async getAppInfo(): Promise<AppInfo> {
    if (window.electronAPI) {
      return window.electronAPI.getAppInfo();
    }
    return {
      version: '1.0.0-web',
      dataFilePath: 'Browser localStorage',
      userDataPath: '',
      thumbnailsPath: '',
      platform: 'browser',
    };
  },

  async fetchLiveJson(url: string, authHeader?: string): Promise<LiveFetchResult> {
    if (window.electronAPI) {
      return window.electronAPI.fetchLiveJson(url, authHeader);
    }
    const started = Date.now();
    if (!/^https?:\/\//i.test(String(url || '').trim())) {
      return {
        ok: false,
        status: 0,
        latencyMs: 0,
        contentType: '',
        error: 'Only http:// and https:// URLs are permitted.',
      };
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const headers: Record<string, string> = {};
      if (authHeader?.trim()) {
        headers.Authorization = authHeader.trim();
      }
      const res = await fetch(url, { headers, signal: controller.signal });
      const latencyMs = Date.now() - started;
      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          latencyMs,
          contentType,
          error: `HTTP ${res.status} ${res.statusText}`.trim(),
          rawSnippet: text.slice(0, 260),
        };
      }
      let data: unknown = text;
      if (text.trim().startsWith('{') || text.trim().startsWith('[') || contentType.includes('json')) {
        try {
          data = JSON.parse(text);
        } catch (parseErr) {
          return {
            ok: false,
            status: res.status,
            latencyMs,
            contentType,
            error:
              parseErr instanceof Error
                ? `Invalid JSON response: ${parseErr.message}`
                : 'Invalid JSON response',
            rawSnippet: text.slice(0, 260),
          };
        }
      }
      return {
        ok: true,
        status: res.status,
        latencyMs,
        contentType,
        data,
        rawSnippet: text.slice(0, 260),
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - started,
        contentType: '',
        error: err instanceof Error ? err.message : 'Fetch failed',
      };
    } finally {
      window.clearTimeout(timer);
    }
  },

  async checkWatchlistModels(
    usernames: string[]
  ): Promise<Record<string, LiveRoomInfo>> {
    if (window.electronAPI?.checkWatchlistModels) {
      return (await window.electronAPI.checkWatchlistModels(
        usernames
      )) as Record<string, LiveRoomInfo>;
    }
    return {};
  },

  async resolveLiveStream(
    username: string,
    options?: { forceProxyId?: string; excludeProxyIds?: string[] }
  ): Promise<LiveStreamResolveResult> {
    if (window.electronAPI) {
      return window.electronAPI.resolveLiveStream(username, options);
    }
    return {
      ok: false,
      error: 'Direct HLS stream resolver requires WatchPulse desktop app.',
    };
  },

  async deleteThumbnail(mediaUrl: string): Promise<boolean> {
    if (window.electronAPI) {
      return window.electronAPI.deleteThumbnail(mediaUrl);
    }
    return false;
  },

  async openPip(params: PipParams): Promise<PipState> {
    if (window.electronAPI?.openPip) {
      return window.electronAPI.openPip(params);
    }
    return { isOpen: false, username: null };
  },

  async closePip(): Promise<boolean> {
    if (window.electronAPI?.closePip) {
      return window.electronAPI.closePip();
    }
    return false;
  },

  async togglePip(params: PipParams): Promise<PipState> {
    if (window.electronAPI?.togglePip) {
      return window.electronAPI.togglePip(params);
    }
    return { isOpen: false, username: null };
  },

  async getPipState(): Promise<PipState> {
    if (window.electronAPI?.getPipState) {
      return window.electronAPI.getPipState();
    }
    return { isOpen: false, username: null };
  },

  async focusMainWindow(): Promise<void> {
    if (window.electronAPI?.focusMainWindow) {
      return window.electronAPI.focusMainWindow();
    }
  },

  onPipStateChanged(callback: (state: PipState) => void): (() => void) {
    if (window.electronAPI?.onPipStateChanged) {
      return window.electronAPI.onPipStateChanged(callback);
    }
    return () => {};
  },

  onPipNavigate(callback: (params: PipParams) => void): (() => void) {
    if (window.electronAPI?.onPipNavigate) {
      return window.electronAPI.onPipNavigate(callback);
    }
    return () => {};
  },

  async minimizeWindow(): Promise<void> {
    if (window.electronAPI?.minimizeWindow) {
      return window.electronAPI.minimizeWindow();
    }
  },

  async maximizeWindow(): Promise<boolean> {
    if (window.electronAPI?.maximizeWindow) {
      return window.electronAPI.maximizeWindow();
    }
    return false;
  },

  async closeWindow(): Promise<void> {
    if (window.electronAPI?.closeWindow) {
      return window.electronAPI.closeWindow();
    }
  },

  async isWindowMaximized(): Promise<boolean> {
    if (window.electronAPI?.isWindowMaximized) {
      return window.electronAPI.isWindowMaximized();
    }
    return false;
  },

  async setFullscreenWindow(): Promise<boolean> {
    if (window.electronAPI?.setFullscreenWindow) {
      return window.electronAPI.setFullscreenWindow();
    }
    return false;
  },

  async setStandardMaximizedWindow(): Promise<boolean> {
    if (window.electronAPI?.setStandardMaximizedWindow) {
      return window.electronAPI.setStandardMaximizedWindow();
    }
    return false;
  },

  async isWindowFullscreen(): Promise<boolean> {
    if (window.electronAPI?.isWindowFullscreen) {
      return window.electronAPI.isWindowFullscreen();
    }
    return false;
  },

  onWindowFullscreenChange(callback: (isFullScreen: boolean) => void): (() => void) {
    if (window.electronAPI?.onWindowFullscreenChange) {
      return window.electronAPI.onWindowFullscreenChange(callback);
    }
    return () => {};
  },

  onWindowMaximizeChange(callback: (isMaximized: boolean) => void): (() => void) {
    if (window.electronAPI?.onWindowMaximizeChange) {
      return window.electronAPI.onWindowMaximizeChange(callback);
    }
    return () => {};
  },

  async pickVaultFolder(): Promise<{ canceled: boolean; folderPath?: string }> {
    if (window.electronAPI?.pickVaultFolder) {
      return window.electronAPI.pickVaultFolder();
    }
    return { canceled: true };
  },

  async pickFfmpegBinary(): Promise<{ canceled: boolean; filePath?: string }> {
    if (window.electronAPI?.pickFfmpegBinary) {
      return window.electronAPI.pickFfmpegBinary();
    }
    return { canceled: true };
  },

  async openVaultFolder(username?: string): Promise<void> {
    if (window.electronAPI?.openVaultFolder) {
      await window.electronAPI.openVaultFolder(username);
    }
  },

  async detectFfmpeg(customPath?: string): Promise<FfmpegStatus> {
    if (window.electronAPI?.detectFfmpeg) {
      return window.electronAPI.detectFfmpeg(customPath);
    }
    return { available: false, source: 'none', error: 'Requires desktop mode.' };
  },

  async syncDvrState(payload: DvrSyncPayload): Promise<DvrStatusSnapshot | null> {
    if (window.electronAPI?.syncDvrState) {
      return window.electronAPI.syncDvrState(payload);
    }
    return null;
  },

  async getDvrStatus(): Promise<DvrStatusSnapshot | null> {
    if (window.electronAPI?.getDvrStatus) {
      return window.electronAPI.getDvrStatus();
    }
    return null;
  },

  async startRecording(username: string): Promise<{ ok: boolean; error?: string }> {
    if (window.electronAPI?.startRecording) {
      return window.electronAPI.startRecording(username);
    }
    return { ok: false, error: 'DVR requires WatchPulse desktop app.' };
  },

  async stopRecording(username: string): Promise<boolean> {
    if (window.electronAPI?.stopRecording) {
      return window.electronAPI.stopRecording(username);
    }
    return false;
  },

  async setDvrPaused(paused: boolean): Promise<boolean> {
    if (window.electronAPI?.setDvrPaused) {
      return window.electronAPI.setDvrPaused(paused);
    }
    return false;
  },

  async addLiveBookmark(username: string, label?: string): Promise<boolean> {
    if (window.electronAPI?.addLiveBookmark) {
      return window.electronAPI.addLiveBookmark(username, label);
    }
    return false;
  },

  async captureSnapshotNow(params: {
    username: string;
    dataUrl?: string;
    source?: 'manual' | 'auto' | 'dvr';
  }): Promise<SnapshotCapturedEvent | null> {
    if (window.electronAPI?.captureSnapshotNow) {
      return window.electronAPI.captureSnapshotNow(params);
    }
    return null;
  },

  async listVaultMedia(username?: string): Promise<VaultOverviewData> {
    if (window.electronAPI?.listVaultMedia) {
      return window.electronAPI.listVaultMedia(username);
    }
    return {
      vaultFolder: '',
      vaultBytesUsed: 0,
      freeDiskBytes: 0,
      recordings: [],
      snapshots: [],
    };
  },

  async toggleRecordingStar(filePath: string): Promise<boolean> {
    if (window.electronAPI?.toggleRecordingStar) {
      return window.electronAPI.toggleRecordingStar(filePath);
    }
    return false;
  },

  async toggleSnapshotStar(filePath: string): Promise<boolean> {
    if (window.electronAPI?.toggleSnapshotStar) {
      return window.electronAPI.toggleSnapshotStar(filePath);
    }
    return false;
  },

  async addRecordingMarker(params: {
    filePath: string;
    offsetSec: number;
    endSec?: number;
    label: string;
    description?: string;
    color?: string;
  }): Promise<VaultMarker | null> {
    if (window.electronAPI?.addRecordingMarker) {
      return window.electronAPI.addRecordingMarker(params);
    }
    return null;
  },

  async updateRecordingMarker(params: {
    filePath: string;
    markerId: string;
    label: string;
    description?: string;
    offsetSec?: number;
    endSec?: number | null;
    color?: string | null;
  }): Promise<VaultMarker | null> {
    if (window.electronAPI?.updateRecordingMarker) {
      return window.electronAPI.updateRecordingMarker(params);
    }
    return null;
  },

  async deleteRecordingMarker(params: {
    filePath: string;
    markerId: string;
  }): Promise<boolean> {
    if (window.electronAPI?.deleteRecordingMarker) {
      return window.electronAPI.deleteRecordingMarker(params);
    }
    return false;
  },

  async markVaultCloudBackup(params: {
    filePath: string;
    backedUp: boolean;
    cloudUrl?: string;
  }): Promise<boolean> {
    if (window.electronAPI?.markVaultCloudBackup) {
      return window.electronAPI.markVaultCloudBackup(params);
    }
    return false;
  },

  async showVaultItemInFolder(filePath: string): Promise<void> {
    if (window.electronAPI?.showVaultItemInFolder) {
      await window.electronAPI.showVaultItemInFolder(filePath);
    }
  },

  async showDesktopNotification(title: string, body: string): Promise<void> {
    if (window.electronAPI?.showDesktopNotification) {
      await window.electronAPI.showDesktopNotification({ title, body });
    }
  },

  async trimRecordingClip(params: {
    filePath: string;
    startSec: number;
    endSec: number;
    label?: string;
    deleteOriginal?: boolean;
    frameAccurate?: boolean;
  }): Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }> {
    if (window.electronAPI?.trimRecordingClip) {
      return window.electronAPI.trimRecordingClip(params);
    }
    return { ok: false, error: 'Trim requires desktop app.' };
  },

  async renameVaultClip(params: {
    filePath: string;
    newName: string;
  }): Promise<RenameVaultItemResult> {
    if (window.electronAPI?.renameVaultClip) {
      return window.electronAPI.renameVaultClip(params);
    }
    return { ok: false, error: 'Rename requires desktop app.' };
  },

  async deleteVaultItem(filePath: string): Promise<boolean> {
    if (window.electronAPI?.deleteVaultItem) {
      return window.electronAPI.deleteVaultItem(filePath);
    }
    return false;
  },

  async deleteModelVaultFolder(
    username: string
  ): Promise<{ deleted: boolean; freedBytes: number }> {
    if (window.electronAPI?.deleteModelVaultFolder) {
      return window.electronAPI.deleteModelVaultFolder(username);
    }
    return { deleted: false, freedBytes: 0 };
  },

  async pickExternalVodFile(): Promise<{
    canceled: boolean;
    filePath?: string;
    fileName?: string;
  }> {
    if (window.electronAPI?.pickExternalVodFile) {
      return window.electronAPI.pickExternalVodFile();
    }
    return { canceled: true };
  },

  async resolveExternalVodStream(url: string): Promise<ExternalVodResolveResult> {
    if (window.electronAPI?.resolveExternalVodStream) {
      return window.electronAPI.resolveExternalVodStream(url);
    }
    return { ok: false, error: 'External VOD resolver requires desktop app.' };
  },

  async downloadExternalVod(params: {
    username: string;
    entryId?: string;
    urlOrPath: string;
    title?: string;
    headers?: Record<string, string>;
  }): Promise<ExternalVodDownloadResult> {
    if (window.electronAPI?.downloadExternalVod) {
      return window.electronAPI.downloadExternalVod(params);
    }
    return { ok: false, error: 'External VOD download requires desktop app.' };
  },

  async startExternalVodDownload(params: {
    username: string;
    entryId: string;
    urlOrPath: string;
    title?: string;
    rawStreamUrl?: string;
    headers?: Record<string, string>;
  }): Promise<{ started: boolean; downloadId?: string; error?: string }> {
    if (window.electronAPI?.startExternalVodDownload) {
      return window.electronAPI.startExternalVodDownload(params);
    }
    return { started: false, error: 'Background download requires desktop app.' };
  },

  async cancelExternalVodDownload(idOrEntryId: string): Promise<boolean> {
    if (window.electronAPI?.cancelExternalVodDownload) {
      return window.electronAPI.cancelExternalVodDownload(idOrEntryId);
    }
    return false;
  },

  async getExternalVodDownloads(): Promise<ActiveExternalVodDownload[]> {
    if (window.electronAPI?.getExternalVodDownloads) {
      return window.electronAPI.getExternalVodDownloads();
    }
    return [];
  },

  onExternalVodDownloadsChanged(
    callback: (downloads: ActiveExternalVodDownload[]) => void
  ): (() => void) {
    if (window.electronAPI?.onExternalVodDownloadsChanged) {
      return window.electronAPI.onExternalVodDownloadsChanged(callback);
    }
    return () => {};
  },

  async registerExternalVodLocalPath(filePath: string): Promise<boolean> {
    if (window.electronAPI?.registerExternalVodLocalPath) {
      return window.electronAPI.registerExternalVodLocalPath(filePath);
    }
    return false;
  },

  async pullExternalVodThumbnail(params: {
    username: string;
    entryId: string;
    urlOrPath: string;
  }): Promise<ExternalVodThumbnailResult> {
    if (window.electronAPI?.pullExternalVodThumbnail) {
      return window.electronAPI.pullExternalVodThumbnail(params);
    }
    return { ok: false, error: 'Thumbnail extractor requires desktop app.' };
  },

  getExternalVodMediaUrl(filePath: string): string {
    return `local-media://ext?path=${encodeURIComponent(filePath)}`;
  },

  async revealExternalFile(filePath: string): Promise<boolean> {
    if (window.electronAPI?.revealExternalFile) {
      return window.electronAPI.revealExternalFile(filePath);
    }
    return false;
  },

  async exportVodChaptersJson(params: {
    defaultFileName: string;
    jsonText: string;
  }): Promise<{ canceled: boolean; filePath?: string; error?: string }> {
    if (window.electronAPI?.exportVodChaptersJson) {
      return window.electronAPI.exportVodChaptersJson(params);
    }
    try {
      const blob = new Blob([params.jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = params.defaultFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      return { canceled: false, filePath: params.defaultFileName };
    } catch (err) {
      return { canceled: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async pickChapterDatafile(): Promise<{
    canceled: boolean;
    fileName?: string;
    content?: string;
    error?: string;
  }> {
    if (window.electronAPI?.pickChapterDatafile) {
      return window.electronAPI.pickChapterDatafile();
    }
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) {
          resolve({ canceled: true });
          return;
        }
        const reader = new FileReader();
        reader.onload = () =>
          resolve({
            canceled: false,
            fileName: file.name,
            content: typeof reader.result === 'string' ? reader.result : '',
          });
        reader.onerror = () => resolve({ canceled: false, error: 'Failed to read file.' });
        reader.readAsText(file);
      };
      input.click();
    });
  },

  onDvrStatusChanged(callback: (status: DvrStatusSnapshot) => void): (() => void) {
    if (window.electronAPI?.onDvrStatusChanged) {
      return window.electronAPI.onDvrStatusChanged(callback);
    }
    return () => {};
  },

  onRecordingFinished(callback: (event: RecordingFinishedEvent) => void): (() => void) {
    if (window.electronAPI?.onRecordingFinished) {
      return window.electronAPI.onRecordingFinished(callback);
    }
    return () => {};
  },

  onSnapshotCaptured(callback: (event: SnapshotCapturedEvent) => void): (() => void) {
    if (window.electronAPI?.onSnapshotCaptured) {
      return window.electronAPI.onSnapshotCaptured(callback);
    }
    return () => {};
  },

  onRecoveryNotice(callback: (message: string) => void): (() => void) {
    if (window.electronAPI?.onRecoveryNotice) {
      return window.electronAPI.onRecoveryNotice(callback);
    }
    return () => {};
  },

  writeDiagnosticLog(entry: DiagnosticLogInput): void {
    try {
      window.electronAPI?.writeDiagnosticLog?.(entry);
    } catch {
      // ignore
    }
  },

  async exportDiagnosticLog(): Promise<DiagnosticExportResult> {
    if (window.electronAPI?.exportDiagnosticLog) {
      return window.electronAPI.exportDiagnosticLog();
    }
    return { canceled: false, error: 'Diagnostic log export requires the desktop app.' };
  },

  async runVaultHygieneSweep(): Promise<HygieneSweepResult> {
    if (window.electronAPI?.runVaultHygieneSweep) {
      return window.electronAPI.runVaultHygieneSweep();
    }
    return {
      removedSidecars: 0,
      removedStoryboards: 0,
      removedStagingFiles: 0,
      freedBytes: 0,
    };
  },

  async checkForUpdates(manual = false): Promise<GitHubUpdateCheckResult> {
    if (window.electronAPI?.checkForUpdates) {
      return window.electronAPI.checkForUpdates(manual);
    }
    return {
      hasUpdate: false,
      currentVersion: 'web',
      latestVersion: 'web',
      releaseUrl: 'https://github.com/PsychoBear10/WatchPulse/releases',
      checkedAt: new Date().toISOString(),
      error: 'GitHub update check requires the desktop app.',
    };
  },

  onUpdateStatusChanged(callback: (info: GitHubUpdateCheckResult) => void): (() => void) {
    if (window.electronAPI?.onUpdateStatusChanged) {
      return window.electronAPI.onUpdateStatusChanged(callback);
    }
    return () => {};
  },

  async fetchModelActivitySources(params: {
    username: string;
    mode?: 'full' | 'fast';
  }): Promise<MultiSourceModelTelemetry> {
    if (window.electronAPI?.fetchModelActivitySources) {
      return window.electronAPI.fetchModelActivitySources(params);
    }
    return {
      username: params.username,
      fetchedAt: new Date().toISOString(),
      sourcesChecked: [],
      sourcesSucceeded: [],
      blockedSources: [],
      sessions: [],
      crossVerification: {
        confidence: 'none',
        sourcesCount: 0,
        summary: '4-source schedule sync requires the desktop app.',
      },
    };
  },

  markTelemetryFeature(feature: string): void {
    try {
      window.electronAPI?.markTelemetryFeature?.(feature);
    } catch {
      // ignore
    }
  },

  async getGpuDegradedStatus(): Promise<boolean> {
    if (window.electronAPI?.getGpuDegradedStatus) {
      return Boolean(await window.electronAPI.getGpuDegradedStatus());
    }
    return false;
  },

  onGpuDegradedChanged(callback: (degraded: boolean) => void): (() => void) {
    if (window.electronAPI?.onGpuDegradedChanged) {
      return window.electronAPI.onGpuDegradedChanged(callback);
    }
    return () => {};
  },

  onWindowVisibilityChanged(callback: (visible: boolean) => void): (() => void) {
    if (window.electronAPI?.onWindowVisibilityChanged) {
      return window.electronAPI.onWindowVisibilityChanged(callback);
    }
    return () => {};
  },

  async verifyImportUsernames(
    usernames: string[]
  ): Promise<ImportVerificationResult[]> {
    if (window.electronAPI?.verifyImportUsernames) {
      return window.electronAPI.verifyImportUsernames(usernames);
    }
    return usernames.map((u) => ({
      username: u.trim().toLowerCase(),
      status: 'unverified' as const,
      error: 'Username verification requires the desktop app.',
    }));
  },

  reportPipVideoTime(timeSec: number): void {
    try {
      window.electronAPI?.reportPipVideoTime?.(timeSec);
    } catch {
      // ignore
    }
  },

  async getProxyStatus(): Promise<import('../types/models').ProxyModuleStatusSnapshot | null> {
    if (window.electronAPI?.getProxyStatus) {
      return window.electronAPI.getProxyStatus();
    }
    return null;
  },

  async refreshProxyPool(
    forceFetch = false
  ): Promise<import('../types/models').ProxyModuleStatusSnapshot | null> {
    if (window.electronAPI?.refreshProxyPool) {
      return window.electronAPI.refreshProxyPool(forceFetch);
    }
    return null;
  },

  async refreshProxyZone(
    zoneId: import('../types/models').ProxyZoneId,
    forceRotate = true
  ): Promise<import('../types/models').ProxyNodeDiagnostic | null> {
    if (window.electronAPI?.refreshProxyZone) {
      return window.electronAPI.refreshProxyZone(zoneId, forceRotate);
    }
    return null;
  },

  async refreshProxyCustom(
    customId: string
  ): Promise<import('../types/models').ProxyNodeDiagnostic | null> {
    if (window.electronAPI?.refreshProxyCustom) {
      return window.electronAPI.refreshProxyCustom(customId);
    }
    return null;
  },

  async installSingBoxEngine(): Promise<import('../types/models').ProxyModuleStatusSnapshot | null> {
    if (window.electronAPI?.installSingBoxEngine) {
      return window.electronAPI.installSingBoxEngine();
    }
    return null;
  },

  async detectLocalVpnPorts(): Promise<Array<{ port: number; url: string; hint: string }>> {
    if (window.electronAPI?.detectLocalVpnPorts) {
      return window.electronAPI.detectLocalVpnPorts();
    }
    return [];
  },

  async pickSingBoxBinary(): Promise<{ canceled: boolean; filePath?: string }> {
    if (window.electronAPI?.pickSingBoxBinary) {
      return window.electronAPI.pickSingBoxBinary();
    }
    return { canceled: true };
  },

  setProxyMonitorActive(open: boolean): void {
    try {
      window.electronAPI?.setProxyMonitorActive?.(open);
    } catch {
      // ignore
    }
  },

  onProxyStatusChanged(
    callback: (snapshot: import('../types/models').ProxyModuleStatusSnapshot) => void
  ): (() => void) {
    if (window.electronAPI?.onProxyStatusChanged) {
      return window.electronAPI.onProxyStatusChanged(callback);
    }
    return () => {};
  },

  onProxyRouteLearned(
    callback: (evt: { username: string; proxyRegionId: string }) => void
  ): (() => void) {
    if (window.electronAPI?.onProxyRouteLearned) {
      return window.electronAPI.onProxyRouteLearned(callback);
    }
    return () => {};
  },
};
