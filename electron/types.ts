import {
  ActivitySyncSourceId,
  MultiSourceModelTelemetry,
} from './multiSourceActivityHelpers';

export type { ActivitySyncSourceId, MultiSourceModelTelemetry };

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
  strikePromoThreshold?: number;
  strikeDemoThreshold?: number;
}

export interface InboxConfig {
  id: 'inbox';
  name: string;
  color: string;
  hotkey: string;
  strikePromoThreshold?: number;
}

export interface CustomLink {
  id: string;
  label: string;
  url: string;
  sourceType?: 'online' | 'local';
  chapters?: VaultMarker[];
  linkedFromFile?: string;
  chaptersUpdatedAt?: string;
}

export interface ModelStrikeEntry {
  id: string;
  kind: 'positive' | 'negative';
  delta: 1 | -1;
  reason: string;
  note?: string;
  source: 'casefile' | 'stage' | 'wall' | 'vault' | 'triage' | 'home';
  createdAt: string;
  tierIdSnapshot: string;
  verdictAction?: 'approve' | 'custom_tier' | 'retain_reset' | 'retain_probation';
  verdictSummary?: string;
  resultingScore?: number;
}

export interface PendingTierReview {
  kind: 'promotion' | 'demotion';
  triggeredAt: string;
  fromTierId: string;
  suggestedTierId: string;
  strikeScoreAtTrigger: number;
}

export interface RenameVaultItemResult {
  ok: boolean;
  fileName?: string;
  filePath?: string;
  mediaUrl?: string;
  error?: string;
}

export interface ExternalVodResolveResult {
  ok: boolean;
  streamUrl?: string;
  rawStreamUrl?: string;
  streamType?: 'hls' | 'mp4' | 'webview';
  headers?: Record<string, string>;
  posterUrl?: string;
  error?: string;
}

export interface ViewerHourlyBucket {
  avg: number;
  peak: number;
  samples: number;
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
  liveTags?: string[];
  customLinks: CustomLink[];
  createdAt: string;
  updatedAt: string;
  lastReviewedAt?: string;
  lastSeenLiveAt?: string;
  presenceHours?: Record<string, number>;
  hourlyViewers?: Record<string, ViewerHourlyBucket>;
  peakViewersAllTime?: number;
  peakViewersAt?: string;
  recentSpikeCount30d?: number;
  activitySyncedAt?: string;
  activityVerifiedSources?: ActivitySyncSourceId[];
  activitySyncSummary?: string;
  manualActivityStats?: ManualActivityStats;
  autoDvr?: boolean;
  autoDvrPausedUntil?: string;
  dvrQualityCap?: DvrQualityCap;
  minProtectedRecordings?: number;
  geoProxyFallback?: boolean;
  preferredProxyRegion?: string;
  lastWorkingProxyRegion?: string;
  thumbnailPinned?: boolean;
  strikeScore?: number;
  strikeHistory?: ModelStrikeEntry[];
  pendingTierReview?: PendingTierReview;
  autoDemotedFromTierId?: string;
  autoDemotedFromTierName?: string;
  autoDemotedAt?: string;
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

export type ThemeMode = 'dark' | 'light';
export type ThemePalette =
  | 'smoky_lavender'
  | 'warm_mocha'
  | 'forest_olive'
  | 'midnight_slate'
  | 'burgundy_rose';
export type BackgroundPreset =
  | 'nebula_blooms'
  | 'silk_dunes'
  | 'prism_curtains'
  | 'celestial_orbit';

export type DvrQualityCap = 'source' | '1080p' | '720p' | '480p';
export type DvrDiskCapPolicy = 'stop' | 'prune_oldest';
export type SnapshotScope = 'all' | 'tiers' | 'off';

export type ProxyBaseZoneId =
  | 'AS-IN'
  | 'AS-SEA'
  | 'AS-ME'
  | 'AS-CA'
  | 'EU'
  | 'NA'
  | 'SA'
  | 'EA/O';

export type ProxyZoneId =
  | 'AS-IN-1'
  | 'AS-IN-2'
  | 'AS-SEA-1'
  | 'AS-SEA-2'
  | 'AS-ME-1'
  | 'AS-ME-2'
  | 'AS-CA-1'
  | 'AS-CA-2'
  | 'EU-1'
  | 'EU-2'
  | 'NA-1'
  | 'NA-2'
  | 'SA-1'
  | 'SA-2'
  | 'EA/O-1'
  | 'EA/O-2';

export type ProxyEligibilityStatus =
  | 'cb_verified'
  | 'cf_blocked'
  | 'age_gated'
  | 'offline'
  | 'probing'
  | 'untested';

export interface CustomProxyEntry {
  id: string;
  url: string;
  label?: string;
  enabled: boolean;
}

export interface ProxyNodeDiagnostic {
  id: string;
  kind: 'zone' | 'custom';
  zoneId?: ProxyZoneId;
  zoneLabel: string;
  proxyUrl: string;
  protocol:
    | 'http'
    | 'https'
    | 'socks4'
    | 'socks5'
    | 'vless'
    | 'trojan'
    | 'shadowsocks'
    | 'vmess'
    | 'hysteria2'
    | 'wireguard'
    | 'psiphon';
  transportLabel?: string;
  countryCode?: string;
  city?: string;
  sourceName?: string;
  pingMs: number | null;
  stabilityScore?: number;
  eligibility: ProxyEligibilityStatus;
  lastCheckedAt?: string;
  lastError?: string;
  candidatesAvailable?: number;
  autoDisabled?: boolean;
  autoDisabledReason?: string;
}

export interface ProxyModuleSettings {
  enabled: boolean;
  autoFreePoolEnabled: boolean;
  freeProxyQualityCap: DvrQualityCap;
  customProxies: CustomProxyEntry[];
  disabledZones?: ProxyZoneId[];
  singBoxPath?: string;
  customSubscriptions?: string[];
  psiphonEnabled?: boolean;
}

export type SingBoxEngineState =
  | 'not_installed'
  | 'downloading'
  | 'ready'
  | 'running'
  | 'error';

export interface ProxyModuleStatusSnapshot {
  enabled: boolean;
  autoFreePoolEnabled: boolean;
  scanning: boolean;
  lastPoolFetchAt?: string;
  engineState: SingBoxEngineState;
  engineVersion?: string;
  enginePath?: string;
  engineError?: string;
  supportsPsiphon?: boolean;
  vpnNodesAvailable?: number;
  zoneSlots: ProxyNodeDiagnostic[];
  customSlots: ProxyNodeDiagnostic[];
}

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
  defaultMinProtectedRecordings?: number;
  ffmpegPath?: string;
  backupReminderEnabled?: boolean;
  backupWarningPct?: number;
  backupCriticalPct?: number;
  backupSnoozeHours?: number;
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

export interface StrikePresetSettings {
  positive: string[];
  negative: string[];
}

export interface AppSettings {
  confirmDelete: boolean;
  deckSourceFilter: string;
  triageDefaultMigrated?: boolean;
  hasCompletedOnboarding?: boolean;
  trayDaemonDefaultsMigrated?: boolean;
  showKeyboardHints?: boolean;
  themeMode?: ThemeMode;
  themePalette?: ThemePalette;
  backgroundPreset?: BackgroundPreset;
  defaultReviewCadenceDays: number;
  reviewSpreadDays?: number;
  staleOfflineDays: number;
  trashRetentionDays: number;
  defaultPromoThreshold?: number;
  defaultDemoThreshold?: number;
  autoDropOfflineStreams?: boolean;
  autoCheckUpdates?: boolean;
  urlTemplates: UrlTemplates;
  liveFeed: LiveFeedConfig;
  tray?: TraySettings;
  dvr?: DvrSettings;
  snapshots?: SnapshotSettings;
  strikePresets?: StrikePresetSettings;
  proxyModule?: ProxyModuleSettings;
}

export interface AppData {
  version: number;
  inbox: InboxConfig;
  tiers: TierDefinition[];
  models: ModelRecord[];
  trashedModels?: ModelRecord[];
  settings: AppSettings;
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

export interface LiveFetchResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  contentType: string;
  data?: unknown;
  cfChallenge?: boolean;
  error?: string;
  rawSnippet?: string;
}

export interface LiveStreamResolveResult {
  ok: boolean;
  hlsUrl?: string;
  proxyRelayUrl?: string;
  proxyRouteLabel?: string;
  proxyId?: string;
  proxyIsFreePool?: boolean;
  roomStatus?: string;
  numViewers?: number;
  cfChallenge?: boolean;
  error?: string;
}

export interface PipParams {
  username: string;
  muted?: boolean;
  videoOnly?: boolean;
  embedTemplate?: string;
  mode?: 'live' | 'video';
  videoSrc?: string;
  videoTitle?: string;
  initialTimeSec?: number;
  volume?: number;
  markers?: VaultMarker[];
}

export interface PipState {
  isOpen: boolean;
  username: string | null;
  mode?: 'live' | 'video';
  videoSrc?: string | null;
  lastVideoTimeSec?: number;
}

export interface AppInfo {
  version: string;
  dataFilePath: string;
  userDataPath: string;
  thumbnailsPath: string;
  defaultVaultPath?: string;
  platform: string;
  buildType?: 'portable' | 'installed';
}

export interface FfmpegStatus {
  available: boolean;
  ffmpegPath?: string;
  ffprobePath?: string;
  version?: string;
  source?: 'custom' | 'bundled' | 'path' | 'winget' | 'none';
  error?: string;
}

export type VaultMarkerKind =
  | 'manual'
  | 'viewer_spike'
  | 'spike_surge'
  | 'spike_breakout'
  | 'spike_viral'
  | 'spike_peak'
  | 'spike_drop'
  | 'goal_change'
  | 'show_change';

export interface VaultMarker {
  id: string;
  offsetSec: number;
  endSec?: number;
  label: string;
  description?: string;
  kind: VaultMarkerKind;
  color?: string;
  viewers?: number;
  spikeDelta?: number;
  spikePct?: number;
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
  backedUpToCloud?: boolean;
  backedUpUrl?: string;
  backedUpAt?: string;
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
  burnRateMbPerMin?: number;
  qualityLabel: string;
  isManual: boolean;
  hasAudio: boolean;
  status: 'starting' | 'recording' | 'reconnecting' | 'finalizing';
  proxyRouteLabel?: string;
}

export interface FinalizingDvrTask {
  id: string;
  username: string;
  phase: 'probing' | 'remuxing' | 'transcoding' | 'storyboard';
  progressPct: number;
  outTimeSec: number;
  durationSec: number;
  speedText: string;
  sourceSizeBytes: number;
}

export interface DvrStatusSnapshot {
  active: ActiveRecordingStatus[];
  finalizingTasks?: FinalizingDvrTask[];
  totalBurnRateMbPerMin?: number;
  recoveryInProgress: number;
  ffmpeg: FfmpegStatus;
  vaultFolder: string;
  vaultBytesUsed: number;
  freeDiskBytes: number;
  totalDiskBytes?: number;
  pausedByGuardrail?: string;
  pausedManually?: boolean;
}

export interface VaultOverviewData {
  vaultFolder: string;
  vaultBytesUsed: number;
  freeDiskBytes: number;
  totalDiskBytes?: number;
  recordings: VaultRecordingItem[];
  snapshots: VaultSnapshotItem[];
}

export interface DvrPendingRemuxManifest {
  version: 1;
  username: string;
  stagingTsParts: string[];
  targetMp4Path?: string;
  startedAtIso: string;
  durationHintSec: number;
  sourceSizeBytes: number;
  qualityLabel: string;
  isManual: boolean;
  showType: string;
  generateStoryboard: boolean;
  vaultRoot: string;
  markers: VaultMarker[];
  viewerPeak?: number;
  viewerTimeline?: ViewerTimelinePoint[];
  endedAtIso: string;
}

export interface DvrSyncPayload {
  models: Array<{
    id: string;
    username: string;
    tierId: string;
    autoDvr?: boolean;
    autoDvrPausedUntil?: string;
    dvrQualityCap?: DvrQualityCap;
    minProtectedRecordings?: number;
    geoProxyFallback?: boolean;
    preferredProxyRegion?: string;
    lastWorkingProxyRegion?: string;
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
    proxyModule?: ProxyModuleSettings;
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

export interface ActiveExternalVodDownload {
  id: string;
  entryId: string;
  username: string;
  title: string;
  urlOrPath: string;
  phase: 'resolving' | 'downloading' | 'finalizing';
  progressPct: number;
  downloadedBytes: number;
  outTimeSec: number;
  durationSec: number;
  speedText: string;
  startedAtMs: number;
}

export interface ExternalVodThumbnailResult {
  ok: boolean;
  mediaUrl?: string;
  error?: string;
}

export interface ExternalVodDownloadResult {
  started: boolean;
  downloadId?: string;
  error?: string;
}

export interface HygieneSweepResult {
  removedSidecars: number;
  removedStoryboards: number;
  removedStagingFiles: number;
  freedBytes: number;
}

export interface GitHubUpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  buildType?: 'portable' | 'installed';
  releaseTitle?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  setupDownloadUrl?: string;
  portableDownloadUrl?: string;
  publishedAt?: string;
  checkedAt: string;
  error?: string;
}

export type DiagnosticLogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';

export interface DiagnosticLogInput {
  level: DiagnosticLogLevel;
  source: string;
  event: string;
  details?: unknown;
}

export interface DiagnosticExportResult {
  canceled: boolean;
  filePath?: string;
  entryCount?: number;
  error?: string;
}
