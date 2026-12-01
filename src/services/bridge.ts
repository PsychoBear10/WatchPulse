import {
  AppData,
  AppInfo,
  DvrSettings,
  DvrStatusSnapshot,
  DvrSyncPayload,
  FfmpegStatus,
  LiveFetchResult,
  LiveFeedConfig,
  LiveRoomInfo,
  LiveStreamResolveResult,
  OpenFileResult,
  OpenImageResult,
  PipParams,
  PipState,
  RecordingFinishedEvent,
  SaveFileResult,
  SnapshotCapturedEvent,
  SnapshotSettings,
  TraySettings,
  UrlTemplates,
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
} from '../types/models';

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
  launchOnStartup: false,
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
  ffmpegPath: '',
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
      deckSourceFilter: 'inbox',
      showKeyboardHints: true,
      defaultReviewCadenceDays: 14,
      reviewSpreadDays: 7,
      staleOfflineDays: 30,
      trashRetentionDays: 45,
      autoDropOfflineStreams: false,
      urlTemplates: { ...DEFAULT_URL_TEMPLATES },
      liveFeed: { ...DEFAULT_LIVE_FEED },
      themeMode: 'dark',
      tray: { ...DEFAULT_TRAY_SETTINGS },
      dvr: { ...DEFAULT_DVR_SETTINGS },
      snapshots: { ...DEFAULT_SNAPSHOT_SETTINGS, targetTierIds: [] },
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
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(defaults));
    return defaults;
  },

  async saveData(data: AppData): Promise<AppData> {
    if (window.electronAPI) {
      return window.electronAPI.saveData(data);
    }
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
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
    URL.revokeObjectURL(url);
    return { canceled: false, filePath: params.defaultName };
  },

  async copyText(text: string): Promise<boolean> {
    if (window.electronAPI) {
      return window.electronAPI.copyText(text);
    }
    await navigator.clipboard.writeText(text);
    return true;
  },

  async readClipboardText(): Promise<string> {
    if (window.electronAPI) {
      return window.electronAPI.readClipboardText();
    }
    return navigator.clipboard.readText();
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
    try {
      const headers: Record<string, string> = {};
      if (authHeader?.trim()) {
        headers.Authorization = authHeader.trim();
      }
      const res = await fetch(url, { headers });
      const data = await res.json();
      return {
        ok: res.ok,
        status: res.status,
        latencyMs: Date.now() - started,
        contentType: res.headers.get('content-type') || '',
        data,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - started,
        contentType: '',
        error: err instanceof Error ? err.message : 'Fetch failed',
      };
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

  async resolveLiveStream(username: string): Promise<LiveStreamResolveResult> {
    if (window.electronAPI) {
      return window.electronAPI.resolveLiveStream(username);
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
    label: string;
  }): Promise<VaultMarker | null> {
    if (window.electronAPI?.addRecordingMarker) {
      return window.electronAPI.addRecordingMarker(params);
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

  async trimRecordingClip(params: {
    filePath: string;
    startSec: number;
    endSec: number;
    label?: string;
    deleteOriginal?: boolean;
  }): Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }> {
    if (window.electronAPI?.trimRecordingClip) {
      return window.electronAPI.trimRecordingClip(params);
    }
    return { ok: false, error: 'Trim requires desktop app.' };
  },

  async deleteVaultItem(filePath: string): Promise<boolean> {
    if (window.electronAPI?.deleteVaultItem) {
      return window.electronAPI.deleteVaultItem(filePath);
    }
    return false;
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
};
