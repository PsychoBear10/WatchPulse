import { contextBridge, ipcRenderer } from 'electron';
import { ImportVerificationResult } from './importVerifyHelpers';
import {
  ActiveExternalVodDownload,
  AppData,
  AppInfo,
  DiagnosticExportResult,
  DiagnosticLogInput,
  DvrStatusSnapshot,
  DvrSyncPayload,
  ExternalVodDownloadResult,
  ExternalVodResolveResult,
  ExternalVodThumbnailResult,
  FfmpegStatus,
  GitHubUpdateCheckResult,
  HygieneSweepResult,
  LiveFetchResult,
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
  VaultMarker,
  VaultOverviewData,
  VaultRecordingItem,
} from './types';

// Prevent MaxListenersExceededWarning when 16+ streams or listeners are active
ipcRenderer.setMaxListeners(50);

const electronAPI = {
  loadData: (): Promise<AppData> => ipcRenderer.invoke('store:load'),
  saveData: (data: AppData): Promise<AppData> => ipcRenderer.invoke('store:save', data),
  saveDataSync: (data: AppData): boolean =>
    Boolean(ipcRenderer.sendSync('store:saveSync', data)),
  openExternal: (url: string): Promise<boolean> =>
    ipcRenderer.invoke('shell:openExternal', url),
  openDataFolder: (): Promise<void> => ipcRenderer.invoke('shell:openDataFolder'),
  openCsvFile: (): Promise<OpenFileResult> => ipcRenderer.invoke('dialog:openCsvFile'),
  openJsonBackup: (): Promise<OpenFileResult> =>
    ipcRenderer.invoke('dialog:openJsonBackup'),
  openImageFile: (): Promise<OpenImageResult> =>
    ipcRenderer.invoke('dialog:openImageFile'),
  saveExportFile: (params: {
    defaultName: string;
    content: string;
    extension: 'csv' | 'json' | 'txt';
  }): Promise<SaveFileResult> => ipcRenderer.invoke('dialog:saveExportFile', params),
  copyText: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:writeText', text),
  readClipboardText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText'),
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:getInfo'),
  fetchLiveJson: (url: string, authHeader?: string): Promise<LiveFetchResult> =>
    ipcRenderer.invoke('live:fetchJson', { url, authHeader }),
  checkWatchlistModels: (usernames: string[]): Promise<Record<string, LiveRoomInfo>> =>
    ipcRenderer.invoke('live:checkWatchlistModels', usernames),
  resolveLiveStream: (
    username: string,
    options?: { forceProxyId?: string; excludeProxyIds?: string[] }
  ): Promise<LiveStreamResolveResult> =>
    ipcRenderer.invoke('live:resolveStream', username, options),
  deleteThumbnail: (mediaUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('media:deleteThumbnail', mediaUrl),
  openPip: (params: PipParams): Promise<PipState> =>
    ipcRenderer.invoke('pip:open', params),
  closePip: (): Promise<boolean> => ipcRenderer.invoke('pip:close'),
  togglePip: (params: PipParams): Promise<PipState> =>
    ipcRenderer.invoke('pip:toggle', params),
  getPipState: (): Promise<PipState> => ipcRenderer.invoke('pip:getState'),
  focusMainWindow: (): Promise<void> => ipcRenderer.invoke('pip:focusMainWindow'),
  onPipStateChanged: (callback: (state: PipState) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: PipState) => callback(state);
    ipcRenderer.on('pip:stateChanged', handler);
    return () => ipcRenderer.removeListener('pip:stateChanged', handler);
  },
  onPipNavigate: (callback: (params: PipParams) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, params: PipParams) => callback(params);
    ipcRenderer.on('pip:navigate', handler);
    return () => ipcRenderer.removeListener('pip:navigate', handler);
  },
  minimizeWindow: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:maximize'),
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  isWindowMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
  onWindowMaximizeChange: (callback: (isMaximized: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean) =>
      callback(isMaximized);
    ipcRenderer.on('window:maximize-change', handler);
    return () => ipcRenderer.removeListener('window:maximize-change', handler);
  },
  setFullscreenWindow: (): Promise<boolean> => ipcRenderer.invoke('window:setFullScreen'),
  setStandardMaximizedWindow: (): Promise<boolean> =>
    ipcRenderer.invoke('window:setStandardMaximized'),
  isWindowFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:isFullScreen'),
  onWindowFullscreenChange: (callback: (isFullScreen: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isFullScreen: boolean) =>
      callback(isFullScreen);
    ipcRenderer.on('window:fullscreen-change', handler);
    return () => ipcRenderer.removeListener('window:fullscreen-change', handler);
  },

  // v4.0 DVR, Vault, Snapshot & Tray IPC
  pickVaultFolder: (): Promise<{ canceled: boolean; folderPath?: string }> =>
    ipcRenderer.invoke('dialog:pickVaultFolder'),
  pickFfmpegBinary: (): Promise<{ canceled: boolean; filePath?: string }> =>
    ipcRenderer.invoke('dialog:pickFfmpegBinary'),
  openVaultFolder: (username?: string): Promise<void> =>
    ipcRenderer.invoke('shell:openVaultFolder', username),
  detectFfmpeg: (customPath?: string): Promise<FfmpegStatus> =>
    ipcRenderer.invoke('dvr:detectFfmpeg', customPath),
  syncDvrState: (payload: DvrSyncPayload): Promise<DvrStatusSnapshot | null> =>
    ipcRenderer.invoke('dvr:syncState', payload),
  getDvrStatus: (): Promise<DvrStatusSnapshot | null> =>
    ipcRenderer.invoke('dvr:getStatus'),
  startRecording: (username: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('dvr:startRecording', username),
  stopRecording: (username: string): Promise<boolean> =>
    ipcRenderer.invoke('dvr:stopRecording', username),
  setDvrPaused: (paused: boolean): Promise<boolean> =>
    ipcRenderer.invoke('dvr:setPaused', paused),
  addLiveBookmark: (username: string, label?: string): Promise<boolean> =>
    ipcRenderer.invoke('dvr:addLiveBookmark', { username, label }),
  captureSnapshotNow: (params: {
    username: string;
    dataUrl?: string;
    source?: 'manual' | 'auto' | 'dvr';
  }): Promise<SnapshotCapturedEvent | null> =>
    ipcRenderer.invoke('vault:captureSnapshotNow', params),
  listVaultMedia: (username?: string): Promise<VaultOverviewData> =>
    ipcRenderer.invoke('vault:listMedia', username),
  toggleRecordingStar: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('vault:toggleRecordingStar', filePath),
  toggleSnapshotStar: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('vault:toggleSnapshotStar', filePath),
  addRecordingMarker: (params: {
    filePath: string;
    offsetSec: number;
    endSec?: number;
    label: string;
    description?: string;
    color?: string;
  }): Promise<VaultMarker | null> => ipcRenderer.invoke('vault:addRecordingMarker', params),
  updateRecordingMarker: (params: {
    filePath: string;
    markerId: string;
    label: string;
    description?: string;
    offsetSec?: number;
    endSec?: number | null;
    color?: string | null;
  }): Promise<VaultMarker | null> => ipcRenderer.invoke('vault:updateRecordingMarker', params),
  deleteRecordingMarker: (params: { filePath: string; markerId: string }): Promise<boolean> =>
    ipcRenderer.invoke('vault:deleteRecordingMarker', params),
  markVaultCloudBackup: (params: {
    filePath: string;
    backedUp: boolean;
    cloudUrl?: string;
  }): Promise<boolean> => ipcRenderer.invoke('vault:markCloudBackup', params),
  showVaultItemInFolder: (filePath: string): Promise<void> =>
    ipcRenderer.invoke('vault:showItemInFolder', filePath),
  showDesktopNotification: (params: { title: string; body: string }): Promise<void> =>
    ipcRenderer.invoke('app:notify', params),
  trimRecordingClip: (params: {
    filePath: string;
    startSec: number;
    endSec: number;
    label?: string;
    deleteOriginal?: boolean;
    frameAccurate?: boolean;
  }): Promise<{ ok: boolean; clip?: VaultRecordingItem; error?: string }> =>
    ipcRenderer.invoke('vault:trimRecordingClip', params),
  renameVaultClip: (params: {
    filePath: string;
    newName: string;
  }): Promise<RenameVaultItemResult> => ipcRenderer.invoke('vault:renameClip', params),
  deleteVaultItem: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('vault:deleteItem', filePath),
  deleteModelVaultFolder: (
    username: string
  ): Promise<{ deleted: boolean; freedBytes: number }> =>
    ipcRenderer.invoke('vault:deleteModelFolder', username),
  pickExternalVodFile: (): Promise<{ canceled: boolean; filePath?: string; fileName?: string }> =>
    ipcRenderer.invoke('dialog:pickExternalVodFile'),
  resolveExternalVodStream: (url: string): Promise<ExternalVodResolveResult> =>
    ipcRenderer.invoke('vod:resolveStream', url),
  downloadExternalVod: (params: {
    username: string;
    entryId?: string;
    urlOrPath: string;
    title?: string;
    headers?: Record<string, string>;
  }): Promise<ExternalVodDownloadResult> => ipcRenderer.invoke('vod:downloadToVault', params),
  startExternalVodDownload: (params: {
    username: string;
    entryId: string;
    urlOrPath: string;
    title?: string;
    rawStreamUrl?: string;
    headers?: Record<string, string>;
  }): Promise<{ started: boolean; downloadId?: string; error?: string }> =>
    ipcRenderer.invoke('vod:startDownload', params),
  cancelExternalVodDownload: (idOrEntryId: string): Promise<boolean> =>
    ipcRenderer.invoke('vod:cancelDownload', idOrEntryId),
  getExternalVodDownloads: (): Promise<ActiveExternalVodDownload[]> =>
    ipcRenderer.invoke('vod:getDownloads'),
  onExternalVodDownloadsChanged: (
    callback: (downloads: ActiveExternalVodDownload[]) => void
  ): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, downloads: ActiveExternalVodDownload[]) =>
      callback(downloads);
    ipcRenderer.on('vod:downloadsChanged', handler);
    return () => ipcRenderer.removeListener('vod:downloadsChanged', handler);
  },
  registerExternalVodLocalPath: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('vod:registerLocalPath', filePath),
  pullExternalVodThumbnail: (params: {
    username: string;
    entryId: string;
    urlOrPath: string;
  }): Promise<ExternalVodThumbnailResult> => ipcRenderer.invoke('vod:pullThumbnail', params),
  revealExternalFile: (filePath: string): Promise<boolean> =>
    ipcRenderer.invoke('shell:revealExternalFile', filePath),
  exportVodChaptersJson: (params: {
    defaultFileName: string;
    jsonText: string;
  }): Promise<{ canceled: boolean; filePath?: string; error?: string }> =>
    ipcRenderer.invoke('vod:exportChaptersJson', params),
  pickChapterDatafile: (): Promise<{
    canceled: boolean;
    fileName?: string;
    content?: string;
    error?: string;
  }> => ipcRenderer.invoke('vod:pickChapterDatafile'),
  onDvrStatusChanged: (callback: (status: DvrStatusSnapshot) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: DvrStatusSnapshot) =>
      callback(status);
    ipcRenderer.on('dvr:statusChanged', handler);
    return () => ipcRenderer.removeListener('dvr:statusChanged', handler);
  },
  onRecordingFinished: (callback: (evt: RecordingFinishedEvent) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, evt: RecordingFinishedEvent) =>
      callback(evt);
    ipcRenderer.on('dvr:recordingFinished', handler);
    return () => ipcRenderer.removeListener('dvr:recordingFinished', handler);
  },
  onSnapshotCaptured: (callback: (evt: SnapshotCapturedEvent) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, evt: SnapshotCapturedEvent) =>
      callback(evt);
    ipcRenderer.on('vault:snapshotCaptured', handler);
    return () => ipcRenderer.removeListener('vault:snapshotCaptured', handler);
  },
  onRecoveryNotice: (callback: (msg: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, msg: string) => callback(msg);
    ipcRenderer.on('dvr:recoveryNotice', handler);
    return () => ipcRenderer.removeListener('dvr:recoveryNotice', handler);
  },
  writeDiagnosticLog: (entry: DiagnosticLogInput): void => {
    ipcRenderer.send('log:write', entry);
  },
  exportDiagnosticLog: (): Promise<DiagnosticExportResult> =>
    ipcRenderer.invoke('log:export2h'),
  runVaultHygieneSweep: (): Promise<HygieneSweepResult> =>
    ipcRenderer.invoke('vault:hygieneSweep'),
  checkForUpdates: (manual = false): Promise<GitHubUpdateCheckResult> =>
    ipcRenderer.invoke('app:checkForUpdates', manual),
  onUpdateStatusChanged: (
    callback: (info: GitHubUpdateCheckResult) => void
  ): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: GitHubUpdateCheckResult) =>
      callback(info);
    ipcRenderer.on('app:updateStatusChanged', handler);
    return () => ipcRenderer.removeListener('app:updateStatusChanged', handler);
  },
  fetchModelActivitySources: (params: {
    username: string;
    mode?: 'full' | 'fast';
  }): Promise<MultiSourceModelTelemetry> => ipcRenderer.invoke('activity:fetchModelSources', params),
  markTelemetryFeature: (feature: string): void => {
    ipcRenderer.send('telemetry:markFeature', feature);
  },
  getGpuDegradedStatus: (): Promise<boolean> =>
    ipcRenderer.invoke('app:getGpuDegradedStatus'),
  onGpuDegradedChanged: (callback: (degraded: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, degraded: boolean) =>
      callback(Boolean(degraded));
    ipcRenderer.on('app:gpuDegraded', handler);
    return () => ipcRenderer.removeListener('app:gpuDegraded', handler);
  },
  onWindowVisibilityChanged: (callback: (visible: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, visible: boolean) =>
      callback(Boolean(visible));
    ipcRenderer.on('window:visibility-change', handler);
    return () => ipcRenderer.removeListener('window:visibility-change', handler);
  },
  verifyImportUsernames: (usernames: string[]): Promise<ImportVerificationResult[]> =>
    ipcRenderer.invoke('import:verifyUsernames', usernames),
  reportPipVideoTime: (timeSec: number): void => {
    ipcRenderer.send('pip:reportVideoTime', timeSec);
  },
  getProxyStatus: (): Promise<import('./types').ProxyModuleStatusSnapshot | null> =>
    ipcRenderer.invoke('proxy:getStatus'),
  refreshProxyPool: (forceFetch?: boolean): Promise<import('./types').ProxyModuleStatusSnapshot | null> =>
    ipcRenderer.invoke('proxy:refreshAll', Boolean(forceFetch)),
  refreshProxyZone: (
    zoneId: import('./types').ProxyZoneId,
    forceRotate = true
  ): Promise<import('./types').ProxyNodeDiagnostic | null> =>
    ipcRenderer.invoke('proxy:refreshZone', { zoneId, forceRotate }),
  refreshProxyCustom: (customId: string): Promise<import('./types').ProxyNodeDiagnostic | null> =>
    ipcRenderer.invoke('proxy:refreshCustom', customId),
  installSingBoxEngine: (): Promise<import('./types').ProxyModuleStatusSnapshot | null> =>
    ipcRenderer.invoke('proxy:installEngine'),
  detectLocalVpnPorts: (): Promise<Array<{ port: number; url: string; hint: string }>> =>
    ipcRenderer.invoke('proxy:detectLocalPorts'),
  pickSingBoxBinary: (): Promise<{ canceled: boolean; filePath?: string }> =>
    ipcRenderer.invoke('dialog:pickSingBoxBinary'),
  setProxyMonitorActive: (open: boolean): void => {
    ipcRenderer.send('proxy:setMonitorActive', Boolean(open));
  },
  onProxyStatusChanged: (
    callback: (snapshot: import('./types').ProxyModuleStatusSnapshot) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      snapshot: import('./types').ProxyModuleStatusSnapshot
    ) => callback(snapshot);
    ipcRenderer.on('proxy:statusChanged', handler);
    return () => ipcRenderer.removeListener('proxy:statusChanged', handler);
  },
  onProxyRouteLearned: (
    callback: (evt: { username: string; proxyRegionId: string }) => void
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      evt: { username: string; proxyRegionId: string }
    ) => callback(evt);
    ipcRenderer.on('proxy:routeLearned', handler);
    return () => ipcRenderer.removeListener('proxy:routeLearned', handler);
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

export type ElectronAPI = typeof electronAPI;
