export interface TierDefinition {
  id: string;
  name: string;
  color: string;
  hotkey: string;
  order: number;
  description?: string;
  reviewCadenceDays?: number;
  reviewSpreadDays?: number;
  autoDvr?: boolean;
}

export interface InboxConfig {
  id: 'inbox';
  name: string;
  color: string;
  hotkey: string;
}

export interface CustomLink {
  id: string;
  label: string;
  url: string;
}

export interface ManualActivityStats {
  monthlyHours?: number;
  avgHoursPerDay?: number;
  usualSchedule?: string;
}

export interface ModelRecord {
  id: string;
  username: string;
  displayName: string;
  originalLink: string;
  tierId: string;
  order: number;
  cbexplorerAdded: boolean;
  thumbnail: string;
  notes: string;
  tags: string[];
  customLinks: CustomLink[];
  createdAt: string;
  updatedAt: string;
  lastReviewedAt?: string;
  lastSeenLiveAt?: string;
  presenceHours?: Record<string, number>;
  activitySyncedAt?: string;
  manualActivityStats?: ManualActivityStats;
  autoDvr?: boolean;
  thumbnailPinned?: boolean;
  deletedAt?: string;
  deletedFromTierId?: string;
}

export interface UrlTemplates {
  cbhours: string;
  cbexplorer: string;
  archivebate: string;
  livePreview: string;
}

export interface LiveFeedConfig {
  enabled: boolean;
  endpointTemplate: string;
  affiliateWm: string;
  authHeader?: string;
  refreshIntervalSec: number;
  maxPages: number;
  autoRefreshSnapshots: boolean;
}

export type ThemeMode = 'dark' | 'grey' | 'light';

export type DvrQualityCap = 'source' | '1080p' | '720p' | '480p';
export type DvrDiskCapPolicy = 'stop' | 'prune_oldest';
export type SnapshotScope = 'all' | 'tiers' | 'off';

export interface TraySettings {
  minimizeToTray: boolean;
  closeToTray: boolean;
  launchOnStartup: boolean;
  startMinimizedInTray: boolean;
}

export interface DvrSettings {
  enabled: boolean;
  vaultFolder: string;
  maxConcurrentRecordings: number;
  maxVaultSizeGb: number;
  minFreeDiskSpaceGb: number;
  diskCapPolicy: DvrDiskCapPolicy;
  qualityCap: DvrQualityCap;
  splitSegmentMinutes: number;
  minValidDurationSec: number;
  reconnectGraceSec: number;
  recordPublicOnly: boolean;
  ffmpegPath?: string;
}

export interface SnapshotSettings {
  enabled: boolean;
  scope: SnapshotScope;
  targetTierIds: string[];
  initialDelaySec: number;
  intervalMin: number;
  maxSnapshotsPerModel: number;
  autoSelectPrimaryThumbnail: boolean;
  generateDvrStoryboards: boolean;
}

export interface AppSettings {
  confirmDelete: boolean;
  deckSourceFilter: string;
  showKeyboardHints: boolean;
  defaultReviewCadenceDays: number;
  reviewSpreadDays?: number;
  staleOfflineDays: number;
  trashRetentionDays: number;
  autoDropOfflineStreams?: boolean;
  urlTemplates: UrlTemplates;
  liveFeed: LiveFeedConfig;
  themeMode?: ThemeMode;
  tray?: TraySettings;
  dvr?: DvrSettings;
  snapshots?: SnapshotSettings;
}

export interface AppData {
  version: number;
  inbox: InboxConfig;
  tiers: TierDefinition[];
  models: ModelRecord[];
  trashedModels?: ModelRecord[];
  settings: AppSettings;
}

export interface ModelUrls {
  cbhours: string;
  cbexplorer: string;
  archivebate: string;
}

export interface LiveRoomInfo {
  username: string;
  currentShow: string;
  numUsers: number;
  roomSubject: string;
  tags: string[];
  isHd: boolean;
  imageUrl: string;
  iframeEmbed: string;
  lastCheckedAt: string;
}

export type ActiveView = 'live' | 'sorter' | 'kanban' | 'grid' | 'vault';

export interface ImportCandidate {
  tempId: string;
  rawInput: string;
  username: string;
  displayName: string;
  originalLink: string;
  tierHint?: string;
  notes?: string;
  tags: string[];
  cbexplorerAdded: boolean;
  thumbnail?: string;
  isDuplicate: boolean;
  existingModelId?: string;
}

export interface UndoEntry {
  id: string;
  label: string;
  previousModels: ModelRecord[];
  previousTrashedModels?: ModelRecord[];
  previousTiers?: TierDefinition[];
  previousDeckSourceFilter?: string;
}

export interface ToastNotice {
  id: string;
  message: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
  undoAction?: () => void;
}

export interface OpenFileResult {
  canceled: boolean;
  filePath?: string;
  content?: string;
}

export interface OpenImageResult {
  canceled: boolean;
  mediaUrl?: string;
  originalPath?: string;
}

export interface SaveFileResult {
  canceled: boolean;
  filePath?: string;
  error?: string;
}

export interface LiveFetchResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  contentType: string;
  data?: unknown;
  error?: string;
  rawSnippet?: string;
}

export interface LiveStreamResolveResult {
  ok: boolean;
  hlsUrl?: string;
  roomStatus?: string;
  numViewers?: number;
  error?: string;
}

export interface PipParams {
  username: string;
  muted?: boolean;
  videoOnly?: boolean;
  embedTemplate?: string;
}

export interface PipState {
  isOpen: boolean;
  username: string | null;
}

export interface AppInfo {
  version: string;
  dataFilePath: string;
  userDataPath: string;
  thumbnailsPath: string;
  defaultVaultPath?: string;
  platform: string;
}

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath?: string;
  ffprobePath?: string;
  version?: string;
  source?: 'custom' | 'bundled' | 'path' | 'winget' | 'none';
  error?: string;
}

export interface VaultMarker {
  id: string;
  offsetSec: number;
  label: string;
  kind: 'manual' | 'viewer_spike';
  viewers?: number;
  createdAt: string;
}

export interface ViewerTimelinePoint {
  offsetSec: number;
  viewers: number;
}

export interface VaultRecordingItem {
  id: string;
  username: string;
  fileName: string;
  filePath: string;
  mediaUrl: string;
  createdAt: string;
  durationSec: number;
  sizeBytes: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  isClip: boolean;
  isRecovered: boolean;
  isStarred: boolean;
  storyboardUrl?: string;
  markers: VaultMarker[];
  viewerPeak?: number;
  viewerTimeline?: ViewerTimelinePoint[];
  sourceShowType?: string;
}

export interface VaultSnapshotItem {
  id: string;
  username: string;
  fileName: string;
  filePath: string;
  mediaUrl: string;
  createdAt: string;
  sizeBytes: number;
  isStarred: boolean;
  isPrimary: boolean;
  source: 'auto' | 'manual' | 'dvr';
}

export interface ActiveRecordingStatus {
  username: string;
  tierId: string;
  startedAt: string;
  durationSec: number;
  bytesWritten: number;
  qualityLabel: string;
  isManual: boolean;
  hasAudio: boolean;
  status: 'starting' | 'recording' | 'finalizing';
}

export interface DvrStatusSnapshot {
  active: ActiveRecordingStatus[];
  recoveryInProgress: number;
  ffmpeg: FfmpegStatus;
  vaultFolder: string;
  vaultBytesUsed: number;
  freeDiskBytes: number;
  pausedByGuardrail?: string;
  pausedManually?: boolean;
}

export interface VaultOverviewData {
  vaultFolder: string;
  vaultBytesUsed: number;
  freeDiskBytes: number;
  recordings: VaultRecordingItem[];
  snapshots: VaultSnapshotItem[];
}

export interface DvrSyncPayload {
  models: Array<{
    id: string;
    username: string;
    tierId: string;
    autoDvr?: boolean;
    thumbnailPinned?: boolean;
    thumbnail?: string;
  }>;
  tiers: Array<{
    id: string;
    name: string;
    order: number;
    autoDvr?: boolean;
  }>;
  settings: {
    dvr: DvrSettings;
    snapshots: SnapshotSettings;
    tray: TraySettings;
  };
  liveRooms: Record<string, LiveRoomInfo>;
}

export interface SnapshotCapturedEvent {
  username: string;
  item: VaultSnapshotItem;
  autoSetPrimary: boolean;
}

export interface RecordingFinishedEvent {
  username: string;
  item?: VaultRecordingItem;
  discardedReason?: string;
  recovered?: boolean;
  error?: string;
}

export interface ElectronBridgeAPI {
  loadData: () => Promise<AppData>;
  saveData: (data: AppData) => Promise<AppData>;
  saveDataSync?: (data: AppData) => boolean;
  openExternal: (url: string) => Promise<boolean>;
  openDataFolder: () => Promise<void>;
  openCsvFile: () => Promise<OpenFileResult>;
  openJsonBackup: () => Promise<OpenFileResult>;
  openImageFile: () => Promise<OpenImageResult>;
  saveExportFile: (params: {
    defaultName: string;
    content: string;
    extension: 'csv' | 'json' | 'txt';
  }) => Promise<SaveFileResult>;
  copyText: (text: string) => Promise<boolean>;
  readClipboardText: () => Promise<string>;
  getAppInfo: () => Promise<AppInfo>;
  fetchLiveJson: (url: string, authHeader?: string) => Promise<LiveFetchResult>;
  checkWatchlistModels?: (usernames: string[]) => Promise<Record<string, LiveRoomInfo>>;
  resolveLiveStream: (username: string) => Promise<LiveStreamResolveResult>;
  deleteThumbnail: (mediaUrl: string) => Promise<boolean>;
  openPip?: (params: PipParams) => Promise<PipState>;
  closePip?: () => Promise<boolean>;
  togglePip?: (params: PipParams) => Promise<PipState>;
  getPipState?: () => Promise<PipState>;
  focusMainWindow?: () => Promise<void>;
  onPipStateChanged?: (callback: (state: PipState) => void) => () => void;
  onPipNavigate?: (callback: (params: PipParams) => void) => () => void;
  minimizeWindow?: () => Promise<void>;
  maximizeWindow?: () => Promise<boolean>;
  closeWindow?: () => Promise<void>;
  isWindowMaximized?: () => Promise<boolean>;
  onWindowMaximizeChange?: (callback: (isMaximized: boolean) => void) => () => void;

  // v4.0 DVR, Vault, Snapshot & Tray IPC
  pickVaultFolder?: () => Promise<{ canceled: boolean; folderPath?: string }>;
  pickFfmpegBinary?: () => Promise<{ canceled: boolean; filePath?: string }>;
  openVaultFolder?: (username?: string) => Promise<void>;
  detectFfmpeg?: (customPath?: string) => Promise<FfmpegStatus>;
  syncDvrState?: (payload: DvrSyncPayload) => Promise<DvrStatusSnapshot>;
  getDvrStatus?: () => Promise<DvrStatusSnapshot>;
  startRecording?: (username: string) => Promise<{ ok: boolean; error?: string }>;
  stopRecording?: (username: string) => Promise<boolean>;
  setDvrPaused?: (paused: boolean) => Promise<boolean>;
  addLiveBookmark?: (username: string, label?: string) => Promise<boolean>;
  captureSnapshotNow?: (params: {
    username: string;
    dataUrl?: string;
    source?: 'manual' | 'auto' | 'dvr';
  }) => Promise<SnapshotCapturedEvent | null>;
  listVaultMedia?: (username?: string) => Promise<VaultOverviewData>;
  toggleRecordingStar?: (filePath: string) => Promise<boolean>;
  toggleSnapshotStar?: (filePath: string) => Promise<boolean>;
  addRecordingMarker?: (params: {
    filePath: string;
    offsetSec: number;
    label: string;
  }) => Promise<VaultMarker | null>;
  deleteRecordingMarker?: (params: {
    filePath: string;
    markerId: string;
  }) => Promise<boolean>;
  trimRecordingClip?: (params: {
    filePath: string;
    startSec: number;
    endSec: number;
    label?: string;
    deleteOriginal?: boolean;
  }) => Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }>;
  deleteVaultItem?: (filePath: string) => Promise<boolean>;
  onDvrStatusChanged?: (callback: (status: DvrStatusSnapshot) => void) => () => void;
  onRecordingFinished?: (callback: (event: RecordingFinishedEvent) => void) => () => void;
  onSnapshotCaptured?: (callback: (event: SnapshotCapturedEvent) => void) => () => void;
  onRecoveryNotice?: (callback: (message: string) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridgeAPI;
  }
}
