import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  Notification,
  protocol,
  screen,
  session as electronSession,
  shell,
} from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DvrManager } from './dvrManager';
import {
  buildCleanChromiumUserAgent,
  isCloudflareChallengeResponse,
} from './cbexplorerHelpers';
import {
  ActivitySyncSourceId,
  MultiSourceModelTelemetry,
  ParsedCbHoursStats,
  ParsedStatbateRoom,
  ParsedWebCamStats,
  mergeMultiSourceTelemetry,
  parseCbHoursHtml,
  parseCbexplorerStreamsJson,
  parseChaturfierOverviewJson,
  parseStatbateRoomHtml,
  parseWebCamStatsHtml,
} from './multiSourceActivityHelpers';
import { diagLog } from './diagnosticLogger';
import {
  classifyChaturbateVerifyResponse,
  ImportVerificationResult,
  normalizeVerifyUsername,
} from './importVerifyHelpers';
import { isGpuChildProcessCrash } from './gpuRecoveryHelpers';
import { detectFfmpeg } from './ffmpegUtils';
import { liveHlsRelay } from './liveHlsRelay';
import { ProxyModuleManager } from './proxyModule';
import { SnapshotManager } from './snapshotManager';
import { JsonStorageService } from './storage';
import { telemetryManager } from './telemetry';
import { shouldCountSnapshotTelemetry, detectBuildType } from './telemetryHelpers';
import {
  hasSilentBootFlag,
  sanitizeBootFlags,
  shouldShowWindowOnSecondInstance,
} from './trayBootHelpers';
import { TrayManager } from './trayManager';
import {
  AppData,
  AppInfo,
  DiagnosticExportResult,
  DiagnosticLogInput,
  DiagnosticLogLevel,
  DvrSyncPayload,
  FfmpegStatus,
  GitHubUpdateCheckResult,
  HygieneSweepResult,
  LiveFetchResult,
  LiveRoomInfo,
  LiveStreamResolveResult,
  OpenFileResult,
  OpenImageResult,
  PipParams,
  PipState,
  SaveFileResult,
} from './types';
import { checkGitHubForUpdates } from './updateChecker';
import {
  addManualMarkerToRecording,
  backfillMissingVaultStoryboards,
  deleteModelVaultFolder,
  deleteVaultMediaFile,
  downloadExternalVodToVault,
  getDefaultVaultFolder,
  getModelVaultDirs,
  isPathInsideRoot,
  listVaultOverview,
  markRecordingCloudBackup,
  pullExternalVodThumbnail,
  removeMarkerFromRecording,
  renameVaultClipFile,
  resolveVaultRoot,
  runVaultHygieneSweep,
  sanitizeVaultSegment,
  toggleVaultItemStar,
  trimVaultRecordingToClip,
  updateMarkerInRecording,
} from './vaultService';
import { VodDownloadManager } from './vodDownloadManager';
import { CrashLoopTracker } from './crashRecoveryHelpers';
import { externalVodProxy, resolveExternalVodStream } from './vodResolver';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

const ALLOWED_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.avif',
  '.bmp',
]);

const VIDEO_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.ts': 'video/mp2t',
  '.ogv': 'video/ogg',
};

const authorizedAppDataVodPaths = new Set<string>();
const authorizedSessionVodPaths = new Set<string>();

function normalizeVodAuthKey(resolvedPath: string): string {
  return process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
}

function isAuthorizedExternalPath(resolvedPath: string): boolean {
  const key = normalizeVodAuthKey(resolvedPath);
  if (authorizedAppDataVodPaths.has(key) || authorizedSessionVodPaths.has(key)) {
    return true;
  }
  try {
    const realKey = normalizeVodAuthKey(fsSync.realpathSync(resolvedPath));
    return authorizedAppDataVodPaths.has(realKey) || authorizedSessionVodPaths.has(realKey);
  } catch {
    return false;
  }
}

function cleanExternalFsPath(rawInput: string): string {
  let trimmed = String(rawInput || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return fileURLToPath(trimmed);
    } catch {
      try {
        const parsed = new URL(trimmed);
        let fsPath = decodeURIComponent(parsed.pathname);
        if (/^\/[a-zA-Z]:/.test(fsPath)) fsPath = fsPath.slice(1);
        return process.platform === 'win32' ? fsPath.replace(/\//g, '\\') : fsPath;
      } catch {
        return trimmed;
      }
    }
  }
  return trimmed;
}

function registerExternalPath(
  rawPath: string,
  targetSet: Set<string> = authorizedSessionVodPaths
): void {
  const cleaned = cleanExternalFsPath(rawPath);
  if (!cleaned || /^https?:\/\//i.test(cleaned)) return;
  try {
    targetSet.add(normalizeVodAuthKey(path.resolve(cleaned)));
  } catch {
    // ignore invalid path
  }
}

function registerExternalPathsFromAppData(appData: AppData | null | undefined): void {
  authorizedAppDataVodPaths.clear();
  if (!appData?.models) return;
  for (const m of appData.models) {
    for (const lnk of m.customLinks || []) {
      registerExternalPath(lnk.url, authorizedAppDataVodPaths);
    }
  }
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.modelsort.studio');
}

// Allow unmuted Stage HLS/embed playback triggered asynchronously after IPC stream resolution.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let startedSilentlyInTray = false;
let gpuProcessDegraded = false;
const rendererCrashTracker = new CrashLoopTracker(3, 30_000);

function computeStartedSilentlyInTray(initialData: AppData | null): boolean {
  const argvLower = process.argv.map((arg) => arg.toLowerCase());
  if (hasSilentBootFlag(process.argv)) {
    return true;
  }

  const trayCfg = initialData?.settings?.tray;
  const wantsSilentBoot = Boolean(trayCfg?.launchOnStartup && trayCfg?.startMinimizedInTray);
  if (!wantsSilentBoot) {
    return false;
  }

  try {
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
    const loginDefault = app.getLoginItemSettings();
    const loginTrayArgs = app.getLoginItemSettings({ path: exePath, args: ['--tray-boot'] });
    if (
      loginDefault.wasOpenedAsHidden ||
      loginTrayArgs.wasOpenedAsHidden ||
      loginDefault.wasOpenedAtLogin ||
      loginTrayArgs.wasOpenedAtLogin
    ) {
      return true;
    }
  } catch {
    // ignore unsupported platform login-item queries
  }

  // Fallback for Windows Run/Startup-folder entries launched right after OS boot without --tray-boot
  if (process.platform === 'win32' && os.uptime() < 120 && !argvLower.includes('--show-window')) {
    return true;
  }

  return false;
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function getThumbnailsDir(): string {
  return path.join(app.getPath('userData'), 'thumbnails');
}

function getBuildIconPath(): string | undefined {
  const isWin = process.platform === 'win32';
  const iconNames = isWin ? ['icon.ico', 'icon.png'] : ['icon.png', 'icon.ico'];
  const resPath = process.resourcesPath || '';
  // Check real filesystem (unpacked asar / resources) FIRST because Windows Win32
  // LoadImageW cannot read .ico reliably from inside app.asar archives.
  const baseDirs = [
    path.join(resPath, 'app.asar.unpacked', 'build'),
    path.join(resPath, 'build'),
    path.join(__dirname, '..', 'build'),
    path.join(__dirname, '..', 'dist'),
    path.join(resPath, 'dist'),
  ];
  for (const dir of baseDirs) {
    for (const name of iconNames) {
      const candidate = path.join(dir, name);
      if (fsSync.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

function isInsideDir(childPath: string, parentDir: string): boolean {
  return isPathInsideRoot(childPath, parentDir);
}

function getDistIndexPath(): string {
  return path.resolve(__dirname, '..', 'dist', 'index.html');
}

function isAllowedAppNavigation(targetUrl: string): boolean {
  const isDev = process.env.NODE_ENV === 'development';
  if (isDev && targetUrl.startsWith('http://localhost:5173')) {
    return true;
  }
  if (!isDev) {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol === 'file:') {
        const cleanFileUrl = `${parsed.protocol}//${parsed.host || ''}${parsed.pathname}`;
        const targetFilePath = path.resolve(fileURLToPath(cleanFileUrl));
        const allowedDistIndex = getDistIndexPath();
        if (process.platform === 'win32') {
          return targetFilePath.toLowerCase() === allowedDistIndex.toLowerCase();
        }
        return targetFilePath === allowedDistIndex;
      }
    } catch {
      return false;
    }
  }
  return false;
}

let mainWindow: BrowserWindow | null = null;
let pipWindow: BrowserWindow | null = null;
let currentPipUsername: string | null = null;
let currentPipMode: 'live' | 'video' = 'live';
let currentPipVideoSrc: string | null = null;
let lastPipVideoTimeSec = 0;
let pendingPipNavigate: PipParams | null = null;

function isSafePipVideoUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'local-media:' || parsed.protocol === 'https:') {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}
let storageService: JsonStorageService | null = null;
let dvrManager: DvrManager | null = null;
let snapshotManager: SnapshotManager | null = null;
let vodDownloadManager: VodDownloadManager | null = null;
let trayManager: TrayManager | null = null;
let proxyModule: ProxyModuleManager | null = null;
let currentVaultRoot = '';
let latestSyncPayload: DvrSyncPayload | null = null;
let isFinalizingQuit = false;

function broadcastPipState(): void {
  const state: PipState = {
    isOpen: Boolean(pipWindow && !pipWindow.isDestroyed()),
    username: currentPipUsername,
    mode: currentPipMode,
    videoSrc: currentPipVideoSrc,
    lastVideoTimeSec: lastPipVideoTimeSec,
  };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pip:stateChanged', state);
  }
}

function openPipWindow(params: PipParams): PipState {
  if (!params || typeof params !== 'object') {
    return { isOpen: false, username: null };
  }
  const isDev = process.env.NODE_ENV === 'development';
  const mode: 'live' | 'video' = params.mode === 'video' ? 'video' : 'live';
  const cleanUsername = String(params.username || '').trim().toLowerCase() || (mode === 'video' ? 'vault' : '');
  const cleanVideoSrc = mode === 'video' ? String(params.videoSrc || '').trim() : '';
  if (mode === 'live' && !cleanUsername) {
    return { isOpen: false, username: null };
  }
  if (mode === 'video' && !isSafePipVideoUrl(cleanVideoSrc)) {
    return { isOpen: false, username: null };
  }

  const cleanVideoTitle = mode === 'video' ? String(params.videoTitle || cleanUsername).trim() : '';
  const initialTimeSec =
    mode === 'video' && Number.isFinite(params.initialTimeSec) && Number(params.initialTimeSec) > 0
      ? Number(params.initialTimeSec)
      : 0;
  const volume =
    Number.isFinite(params.volume) && Number(params.volume) >= 0 && Number(params.volume) <= 1
      ? Number(params.volume)
      : 1;

  const queryParams = new URLSearchParams({
    pip: '1',
    mode,
    username: cleanUsername,
    muted: params.muted ? '1' : '0',
    videoOnly: params.videoOnly !== false ? '1' : '0',
    ...(params.embedTemplate ? { embedTemplate: params.embedTemplate } : {}),
    ...(mode === 'video'
      ? {
          videoSrc: cleanVideoSrc,
          videoTitle: cleanVideoTitle,
          initialTimeSec: String(initialTimeSec),
          volume: String(volume),
        }
      : {}),
  });
  const queryString = queryParams.toString();

  const navParams: PipParams = {
    username: cleanUsername,
    mode,
    muted: Boolean(params.muted),
    videoOnly: params.videoOnly !== false,
    embedTemplate: params.embedTemplate,
    ...(mode === 'video'
      ? {
          videoSrc: cleanVideoSrc,
          videoTitle: cleanVideoTitle,
          initialTimeSec,
          volume,
          markers: Array.isArray(params.markers) ? params.markers : undefined,
        }
      : {}),
  };

  if (pipWindow && !pipWindow.isDestroyed()) {
    currentPipUsername = cleanUsername;
    currentPipMode = mode;
    currentPipVideoSrc = mode === 'video' ? cleanVideoSrc : null;
    lastPipVideoTimeSec = initialTimeSec;
    pipWindow.setTitle(
      mode === 'video'
        ? `WatchPulse PiP — ${cleanVideoTitle || cleanUsername}`
        : `WatchPulse PiP — ${cleanUsername}`
    );
    if (pipWindow.webContents.isLoading()) {
      pendingPipNavigate = navParams;
    } else {
      pipWindow.webContents.send('pip:navigate', navParams);
      pendingPipNavigate = null;
    }
    if (pipWindow.isMinimized()) pipWindow.restore();
    pipWindow.show();
    broadcastPipState();
    diagLog.info('pip', 'Reused PiP window', {
      username: cleanUsername,
      muted: navParams.muted,
      videoOnly: navParams.videoOnly,
    });
    return {
      isOpen: true,
      username: cleanUsername,
      mode,
      videoSrc: currentPipVideoSrc,
      lastVideoTimeSec: lastPipVideoTimeSec,
    };
  }

  const primaryDisplay = screen.getPrimaryDisplay();
  const targetDisplay =
    mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayNearestPoint(mainWindow.getBounds())
      : primaryDisplay;
  const workArea = targetDisplay.workArea;

  const width = 480;
  const height = 295;
  const x = Math.round(workArea.x + workArea.width - width - 24);
  const y = Math.round(workArea.y + workArea.height - height - 24);

  const createdPipWin = new BrowserWindow({
    width,
    height,
    minWidth: 320,
    minHeight: 200,
    x,
    y,
    title:
      mode === 'video'
        ? `WatchPulse PiP — ${cleanVideoTitle || cleanUsername}`
        : `WatchPulse PiP — ${cleanUsername}`,
    backgroundColor: '#090B10',
    frame: false,
    alwaysOnTop: true,
    resizable: true,
    maximizable: false,
    skipTaskbar: false,
    show: false,
    icon: getBuildIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      backgroundThrottling: false,
    },
  });
  pipWindow = createdPipWin;

  currentPipUsername = cleanUsername;
  currentPipMode = mode;
  currentPipVideoSrc = mode === 'video' ? cleanVideoSrc : null;
  lastPipVideoTimeSec = initialTimeSec;
  pendingPipNavigate = navParams;

  try {
    pipWindow.setAlwaysOnTop(true, 'screen-saver');
  } catch {
    pipWindow.setAlwaysOnTop(true);
  }

  pipWindow.webContents.on('will-attach-webview', (event, webPreferences, p) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.backgroundThrottling = false;
    if (!p.src || !isSafeExternalUrl(p.src)) {
      event.preventDefault();
    }
  });

  pipWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppNavigation(navigationUrl)) {
      event.preventDefault();
      if (isSafeExternalUrl(navigationUrl)) {
        void shell.openExternal(navigationUrl);
      }
    }
  });

  pipWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[WatchPulse] PiP renderer process gone:', details.reason);
    const decision = rendererCrashTracker.recordCrash('pip');
    diagLog.error('renderer', 'PiP renderer process gone', {
      reason: details.reason,
      exitCode: details.exitCode,
      crashesInWindow: decision.crashesInWindow,
      circuitTripped: decision.circuitTripped,
    });
    if (details.reason !== 'clean-exit' && pipWindow === createdPipWin && !createdPipWin.isDestroyed()) {
      if (decision.circuitTripped) {
        createdPipWin.close();
        return;
      }
      if (isDev) {
        void createdPipWin.loadURL(`http://localhost:5173?${queryString}`);
      } else {
        void createdPipWin.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
          search: `?${queryString}`,
        });
      }
    }
  });

  pipWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  pipWindow.webContents.on('did-finish-load', () => {
    if (pendingPipNavigate && pipWindow === createdPipWin && !createdPipWin.isDestroyed()) {
      createdPipWin.webContents.send('pip:navigate', pendingPipNavigate);
      pendingPipNavigate = null;
    }
  });

  pipWindow.once('ready-to-show', () => {
    if (pipWindow === createdPipWin && !createdPipWin.isDestroyed()) {
      createdPipWin.show();
    }
  });

  pipWindow.on('closed', () => {
    if (pipWindow === createdPipWin) {
      const prevUser = currentPipUsername;
      const closedMode = currentPipMode;
      const closedTime = lastPipVideoTimeSec;
      pipWindow = null;
      currentPipUsername = null;
      currentPipVideoSrc = null;
      pendingPipNavigate = null;
      broadcastPipState();
      currentPipMode = 'live';
      lastPipVideoTimeSec = 0;
      diagLog.info('pip', 'Closed PiP window', {
        username: prevUser,
        mode: closedMode,
        lastVideoTimeSec: closedTime,
      });
    }
  });

  if (isDev) {
    void createdPipWin.loadURL(`http://localhost:5173?${queryString}`);
  } else {
    void createdPipWin.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      search: `?${queryString}`,
    });
  }

  broadcastPipState();
  diagLog.info('pip', 'Opened PiP window', {
    username: cleanUsername,
    mode,
    muted: navParams.muted,
    videoOnly: navParams.videoOnly,
  });
  return {
    isOpen: true,
    username: cleanUsername,
    mode,
    videoSrc: currentPipVideoSrc,
    lastVideoTimeSec: lastPipVideoTimeSec,
  };
}

function closePipWindow(): boolean {
  const win = pipWindow;
  if (win && !win.isDestroyed()) {
    pipWindow = null;
    currentPipUsername = null;
    currentPipVideoSrc = null;
    pendingPipNavigate = null;
    win.close();
    broadcastPipState();
    currentPipMode = 'live';
    lastPipVideoTimeSec = 0;
    return true;
  }
  return false;
}

interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

function getWindowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState(): WindowState {
  const defaultState: WindowState = {
    width: 1440,
    height: 920,
    isMaximized: false,
  };
  try {
    const filePath = getWindowStatePath();
    if (!fsSync.existsSync(filePath)) {
      return defaultState;
    }
    const raw = fsSync.readFileSync(filePath, 'utf8');
    const data = JSON.parse(raw) as Partial<WindowState>;
    if (!data || typeof data !== 'object') {
      return defaultState;
    }

    const width =
      typeof data.width === 'number' && Number.isFinite(data.width) && data.width >= 1024
        ? Math.round(data.width)
        : 1440;
    const height =
      typeof data.height === 'number' && Number.isFinite(data.height) && data.height >= 680
        ? Math.round(data.height)
        : 920;
    let x = typeof data.x === 'number' && Number.isFinite(data.x) ? Math.round(data.x) : undefined;
    let y = typeof data.y === 'number' && Number.isFinite(data.y) ? Math.round(data.y) : undefined;
    const isMaximized = Boolean(data.isMaximized);

    // Multi-display safety validation
    if (x !== undefined && y !== undefined) {
      const displays = screen.getAllDisplays();
      const targetDisplay = displays.find((display) => {
        const area = display.workArea;
        return (
          x! + width > area.x + 100 &&
          x! < area.x + area.width - 100 &&
          y! + height > area.y + 100 &&
          y! < area.y + area.height - 100
        );
      });

      if (!targetDisplay) {
        x = undefined;
        y = undefined;
      } else {
        const workArea = targetDisplay.workArea;
        y = Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - 100));
      }
    }

    return {
      x,
      y,
      width,
      height,
      isMaximized,
    };
  } catch (err) {
    console.error('[WatchPulse] Failed to load window state:', err);
    return defaultState;
  }
}

let saveWindowStateTimer: NodeJS.Timeout | null = null;
let lastKnownBounds = {
  x: undefined as number | undefined,
  y: undefined as number | undefined,
  width: 1440,
  height: 920,
};

function saveWindowState(immediate = false): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const isMaximized = mainWindow.isMaximized();
  const isFullScreen = mainWindow.isFullScreen();
  if (!isMaximized && !mainWindow.isMinimized() && !isFullScreen) {
    const bounds = mainWindow.getBounds();
    lastKnownBounds = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
  }

  const stateToSave: WindowState = {
    ...lastKnownBounds,
    isMaximized,
  };

  const doWrite = () => {
    try {
      const filePath = getWindowStatePath();
      fsSync.writeFileSync(filePath, JSON.stringify(stateToSave, null, 2), 'utf8');
    } catch (err) {
      console.error('[WatchPulse] Failed to save window state:', err);
    }
  };

  if (immediate) {
    if (saveWindowStateTimer) {
      clearTimeout(saveWindowStateTimer);
      saveWindowStateTimer = null;
    }
    doWrite();
  } else {
    if (saveWindowStateTimer) clearTimeout(saveWindowStateTimer);
    saveWindowStateTimer = setTimeout(doWrite, 500);
  }
}

function createWindow(): void {
  const isDev = process.env.NODE_ENV === 'development';
  const windowState = loadWindowState();
  lastKnownBounds = {
    x: windowState.x,
    y: windowState.y,
    width: windowState.width,
    height: windowState.height,
  };

  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    ...(windowState.x !== undefined && windowState.y !== undefined
      ? { x: windowState.x, y: windowState.y }
      : {}),
    minWidth: 1024,
    minHeight: 680,
    title: 'WatchPulse',
    backgroundColor: '#090B10',
    frame: false,
    show: false,
    skipTaskbar: startedSilentlyInTray,
    icon: getBuildIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    if (!params.src || !isSafeExternalUrl(params.src)) {
      event.preventDefault();
    }
  });

  // Prevent dragged links/files from navigating the main WatchPulse shell away from index.html
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedAppNavigation(navigationUrl)) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[WatchPulse] Renderer process gone:', details.reason);
    const decision = rendererCrashTracker.recordCrash('main');
    diagLog.error('renderer', 'Main renderer process gone', {
      reason: details.reason,
      exitCode: details.exitCode,
      crashesInWindow: decision.crashesInWindow,
      circuitTripped: decision.circuitTripped,
    });
    if (details.reason !== 'clean-exit' && mainWindow && !mainWindow.isDestroyed()) {
      if (decision.circuitTripped) {
        gpuProcessDegraded = true;
        return;
      }
      if (isDev) {
        void mainWindow.loadURL('http://localhost:5173');
      } else {
        void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
      }
    }
  });

  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
  }

  mainWindow.once('ready-to-show', () => {
    if (startedSilentlyInTray && trayManager) {
      trayManager.hideToTray('startup-tray-boot');
      mainWindow?.webContents.send('window:visibility-change', false);
      diagLog.info('window', 'Main window ready-to-show deferred silently to System Tray');
      return;
    }
    if (windowState.isMaximized) {
      mainWindow?.maximize();
      mainWindow?.show();
      diagLog.info('window', 'Main window ready-to-show maximized');
    } else {
      // Default startup opens cleanly in Complete Fullscreen view
      mainWindow?.setFullScreen(true);
      mainWindow?.show();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window:fullscreen-change', true);
      }
      diagLog.info('window', 'Main window ready-to-show fullscreen');
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:visibility-change', true);
    }
  });

  mainWindow.on('show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:visibility-change', true);
      if (gpuProcessDegraded) {
        mainWindow.webContents.send('app:gpuDegraded', true);
      }
    }
  });

  mainWindow.on('hide', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:visibility-change', false);
    }
  });

  mainWindow.on('minimize', () => {
    if (trayManager && trayManager.getTraySettings().minimizeToTray) {
      trayManager.hideToTray('minimize-button');
    }
  });

  mainWindow.on('resize', () => {
    saveWindowState(false);
  });

  mainWindow.on('move', () => {
    saveWindowState(false);
  });

  mainWindow.on('close', (event) => {
    saveWindowState(true);
    if (
      trayManager &&
      !trayManager.isAppQuitting() &&
      trayManager.getTraySettings().closeToTray
    ) {
      event.preventDefault();
      trayManager.hideToTray('close-button');
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximize-change', true);
    saveWindowState(false);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximize-change', false);
    saveWindowState(false);
  });

  mainWindow.on('enter-full-screen', () => {
    mainWindow?.webContents.send('window:fullscreen-change', true);
  });

  mainWindow.on('leave-full-screen', () => {
    mainWindow?.webContents.send('window:fullscreen-change', false);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (isDev) {
    void mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.on('before-input-event', (_event, input) => {
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        mainWindow?.webContents.toggleDevTools();
      }
    });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    if (pipWindow && !pipWindow.isDestroyed()) {
      pipWindow.close();
    }
    mainWindow = null;
  });
}

function registerMediaProtocol(): void {
  protocol.handle('local-media', async (request) => {
    try {
      const url = new URL(request.url);
      let targetPath = '';

      if (url.hostname === 'thumb') {
        const fileName = path.basename(decodeURIComponent(url.pathname));
        if (!fileName || fileName === '.' || fileName === '..') {
          return new Response('Forbidden', { status: 403 });
        }
        const thumbsDir = getThumbnailsDir();
        targetPath = path.resolve(thumbsDir, fileName);
        if (!isInsideDir(targetPath, thumbsDir)) {
          return new Response('Forbidden', { status: 403 });
        }
      } else if (url.hostname === 'local') {
        const rawPath = url.searchParams.get('path') || '';
        if (!rawPath) {
          return new Response('Bad Request', { status: 400 });
        }
        targetPath = path.resolve(rawPath);
        const userDataDir = app.getPath('userData');
        if (!isInsideDir(targetPath, userDataDir)) {
          return new Response('Forbidden', { status: 403 });
        }
      } else if (url.hostname === 'vault') {
        const rawPath = url.searchParams.get('path') || '';
        if (!rawPath) {
          return new Response('Bad Request', { status: 400 });
        }
        targetPath = path.resolve(rawPath);
        const vaultRoot = currentVaultRoot || resolveVaultRoot();
        if (!isPathInsideRoot(targetPath, vaultRoot)) {
          return new Response('Forbidden', { status: 403 });
        }
      } else if (url.hostname === 'ext') {
        const rawPath = url.searchParams.get('path') || '';
        if (!rawPath) {
          return new Response('Bad Request', { status: 400 });
        }
        targetPath = path.resolve(cleanExternalFsPath(rawPath));
        let isRegistered = isAuthorizedExternalPath(targetPath);
        if (!isRegistered && storageService) {
          const appData = await storageService.load();
          registerExternalPathsFromAppData(appData);
          isRegistered = isAuthorizedExternalPath(targetPath);
        }
        if (!isRegistered) {
          return new Response('Forbidden', { status: 403 });
        }
      } else {
        return new Response('Forbidden', { status: 403 });
      }

      const ext = path.extname(targetPath).toLowerCase();
      const videoMime = VIDEO_MIME_TYPES[ext];
      if (!ALLOWED_IMAGE_EXTS.has(ext) && !videoMime) {
        return new Response('Unsupported media type', { status: 415 });
      }

      const st = await fs.stat(targetPath);
      if (!videoMime) {
        return net.fetch(pathToFileURL(targetPath).toString());
      }

      // Range-aware streaming for instant MP4 seeking and timeline scrubbing
      const totalSize = st.size;
      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        if (totalSize === 0) {
          return new Response('Requested Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': 'bytes */0' },
          });
        }
        const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
        if (match && (match[1] || match[2])) {
          let start = 0;
          let end = totalSize - 1;
          if (!match[1] && match[2]) {
            const suffixLen = Number.parseInt(match[2], 10);
            if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
              return new Response('Requested Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` },
              });
            }
            start = Math.max(0, totalSize - suffixLen);
          } else {
            start = Number.parseInt(match[1], 10);
            if (match[2]) {
              end = Math.min(totalSize - 1, Number.parseInt(match[2], 10));
            }
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start >= totalSize || start > end) {
            return new Response('Requested Range Not Satisfiable', {
              status: 416,
              headers: { 'Content-Range': `bytes */${totalSize}` },
            });
          }
          const chunkSize = end - start + 1;
          const stream = Readable.toWeb(
            fsSync.createReadStream(targetPath, { start, end })
          ) as unknown as ReadableStream;
          return new Response(stream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${totalSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(chunkSize),
              'Content-Type': videoMime,
            },
          });
        }
      }

      const fullStream = Readable.toWeb(
        fsSync.createReadStream(targetPath)
      ) as unknown as ReadableStream;
      return new Response(fullStream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(totalSize),
          'Content-Type': videoMime,
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function getLegacyUserDataDirs(): string[] {
  return [path.join(app.getPath('appData'), 'modelsort-studio')];
}

const CHATURBATE_BROWSER_UA = buildCleanChromiumUserAgent(process.versions.chrome);

async function resolveLiveStreamDirect(
  rawUsername: string
): Promise<LiveStreamResolveResult> {
  const clean = String(rawUsername || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  if (!clean) {
    return { ok: false, error: 'Invalid username.' };
  }

  // Primary: Chaturbate clean JSON chatvideocontext API (CTBRec pattern)
  // Tries direct net.fetch first, falling back seamlessly to persistent Electron cookies
  // ('persist:live-preview' cf_clearance) if direct IP hits a 403/429 Cloudflare challenge.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  const fetchWithCookieFallback = async (
    url: string,
    headers: Record<string, string>
  ): Promise<{ res: Response; text: string; cf: boolean }> => {
    if (!isHostInDirectCfCooldown('chaturbate.com')) {
      const r = await net.fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const text = await r.text();
      const isRateLimit = r.status === 429;
      const cf =
        isCloudflareChallengeResponse(r.status, r.headers, text) ||
        r.status === 403 ||
        isRateLimit;
      if (!cf) {
        return { res: r, text, cf: false };
      }
      markHostDirectCfCooldown(
        'chaturbate.com',
        isRateLimit ? DIRECT_RATELIMIT_COOLDOWN_MS : DIRECT_CF_COOLDOWN_MS
      );
    }
    try {
      const ses = electronSession.fromPartition('persist:live-preview');
      const sr = await ses.fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const sText = await sr.text();
      const sCf =
        isCloudflareChallengeResponse(sr.status, sr.headers, sText) ||
        sr.status === 403 ||
        sr.status === 429;
      return { res: sr, text: sText, cf: sCf };
    } catch {
      return {
        res: new Response('', { status: 403 }),
        text: '',
        cf: true,
      };
    }
  };

  try {
    const apiAttempt = await fetchWithCookieFallback(
      `https://chaturbate.com/api/chatvideocontext/${encodeURIComponent(clean)}/`,
      {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': CHATURBATE_BROWSER_UA,
        Referer: `https://chaturbate.com/${encodeURIComponent(clean)}/`,
        'X-Requested-With': 'XMLHttpRequest',
      }
    );
    if (apiAttempt.cf) {
      return {
        ok: false,
        cfChallenge: true,
        error: 'Cloudflare challenge on direct route.',
      };
    }
    if (apiAttempt.res.ok) {
      let ctx: {
        hls_source?: string;
        room_status?: string;
        num_viewers?: number;
      } | null = null;
      try {
        ctx = JSON.parse(apiAttempt.text) as {
          hls_source?: string;
          room_status?: string;
          num_viewers?: number;
        };
      } catch {
        ctx = null;
      }
      const apiHlsUrl =
        ctx && typeof ctx.hls_source === 'string' && isSafeExternalUrl(ctx.hls_source)
          ? ctx.hls_source
          : '';
      if (apiHlsUrl) {
        return {
          ok: true,
          hlsUrl: apiHlsUrl,
          roomStatus:
            typeof ctx?.room_status === 'string'
              ? ctx.room_status.toLowerCase()
              : undefined,
          numViewers:
            typeof ctx?.num_viewers === 'number' ? ctx.num_viewers : undefined,
        };
      }
      if (
        ctx &&
        typeof ctx.room_status === 'string' &&
        ['offline', 'private', 'away', 'hidden'].includes(ctx.room_status.toLowerCase())
      ) {
        return {
          ok: false,
          roomStatus: ctx.room_status.toLowerCase(),
          numViewers:
            typeof ctx?.num_viewers === 'number' ? ctx.num_viewers : undefined,
          error: `Room is ${ctx.room_status.toLowerCase()}.`,
        };
      }
    }

    // Fallback: Embed room dossier extraction with proper browser headers
    const embedUrl = `https://chaturbate.com/embed/${encodeURIComponent(clean)}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black`;
    const embedAttempt = await fetchWithCookieFallback(embedUrl, {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': CHATURBATE_BROWSER_UA,
      Referer: 'https://chaturbate.com/',
    });
    if (embedAttempt.cf) {
      return {
        ok: false,
        cfChallenge: true,
        error: 'Cloudflare challenge on direct route.',
      };
    }
    if (!embedAttempt.res.ok) {
      return { ok: false, error: `HTTP ${embedAttempt.res.status}` };
    }
    const html = embedAttempt.text;
    const match = html.match(/window\.initialRoomDossier\s*=\s*"((?:\\.|[^"\\])*)"/);
    if (!match?.[1]) {
      return { ok: false, error: 'Stream metadata unavailable in embed.' };
    }
    const rawJsonStr = JSON.parse(`"${match[1]}"`) as string;
    const dossier = JSON.parse(rawJsonStr) as {
      hls_source?: string;
      room_status?: string;
      num_viewers?: number;
    };
    const hlsUrl =
      typeof dossier.hls_source === 'string' &&
      isSafeExternalUrl(dossier.hls_source)
        ? dossier.hls_source
        : '';
    return {
      ok: Boolean(hlsUrl),
      hlsUrl: hlsUrl || undefined,
      roomStatus:
        typeof dossier.room_status === 'string'
          ? dossier.room_status.toLowerCase()
          : undefined,
      numViewers:
        typeof dossier.num_viewers === 'number' ? dossier.num_viewers : undefined,
      error: hlsUrl ? undefined : 'No active HLS stream source.',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to resolve stream.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

const DIRECT_CF_COOLDOWN_MS = 10 * 60_000;
const DIRECT_RATELIMIT_COOLDOWN_MS = 3 * 60_000;
const DIRECT_OFFLINE_EMBED_COOLDOWN_MS = 3 * 60_000;
const directHostCfCooldownUntil = new Map<string, number>();
const directOfflineEmbedCooldowns = new Map<string, number>();
const hostDirectAttemptLocks = new Map<string, Promise<void>>();
let watchlistEmbedCursor = 0;

function extractUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function isHostInDirectCfCooldown(hostOrUrl: string): boolean {
  const host = hostOrUrl.includes('://')
    ? extractUrlHost(hostOrUrl)
    : hostOrUrl.replace(/^www\./, '');
  const until = directHostCfCooldownUntil.get(host) ?? 0;
  if (Date.now() < until) return true;
  if (until > 0) directHostCfCooldownUntil.delete(host);
  return false;
}

function markHostDirectCfCooldown(
  hostOrUrl: string,
  durationMs = DIRECT_CF_COOLDOWN_MS
): void {
  const host = hostOrUrl.includes('://')
    ? extractUrlHost(hostOrUrl)
    : hostOrUrl.replace(/^www\./, '');
  directHostCfCooldownUntil.set(host, Date.now() + durationMs);
}

async function fetchWithPersistentSessionCookies(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10_000
): Promise<{ ok: boolean; status: number; text: string; cfChallenge: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const ses = electronSession.fromPartition('persist:live-preview');
    const res = await ses.fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    const cfChallenge = isCloudflareChallengeResponse(res.status, res.headers, text);
    return { ok: res.ok, status: res.status, text, cfChallenge };
  } catch {
    return { ok: false, status: 0, text: '', cfChallenge: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Three-Layer Cloudflare Failsafe text/JSON fetcher:
 * 1) Direct net.fetch with single-flight per-host probe lock (prevents multi-poll WAF stampedes
 *    and applies 10m cooldown on CF 403 or 3m backoff on HTTP 429 / 503 rate limits)
 * 2) Proxy Module CB-Verified VPN Tunnel rescue (alternate exit IP)
 * 3) Persistent Electron session cookie store fallback (`persist:live-preview`)
 */
async function fetchExternalText(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10_000
): Promise<{
  ok: boolean;
  status: number;
  text: string;
  cfChallenge: boolean;
  viaProxyId?: string;
}> {
  const host = extractUrlHost(url);
  // If another request to this same host is currently testing direct reachability, wait for it
  // so 5 concurrent callers never stampede Cloudflare at cooldown expiry.
  const activeLock = hostDirectAttemptLocks.get(host);
  if (activeLock) {
    await activeLock.catch(() => {});
  }

  let lastStatus = 0;
  let lastText = '';
  let sawCf = isHostInDirectCfCooldown(host);

  if (!sawCf) {
    let releaseLock: () => void = () => {};
    const lockPromise = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    hostDirectAttemptLocks.set(host, lockPromise);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const text = await res.text();
      const cfChallenge = isCloudflareChallengeResponse(res.status, res.headers, text);
      const softRateLimited = res.status === 429 || (res.status === 503 && text.length < 2048);
      if (!cfChallenge && res.status !== 403 && !softRateLimited) {
        return { ok: res.ok, status: res.status, text, cfChallenge: false };
      }
      sawCf = true;
      lastStatus = res.status;
      lastText = text;
      markHostDirectCfCooldown(
        host,
        softRateLimited && !cfChallenge
          ? DIRECT_RATELIMIT_COOLDOWN_MS
          : DIRECT_CF_COOLDOWN_MS
      );
    } catch {
      lastStatus = 0;
    } finally {
      clearTimeout(timer);
      if (hostDirectAttemptLocks.get(host) === lockPromise) {
        hostDirectAttemptLocks.delete(host);
      }
      releaseLock();
    }
  }

  // Layer 2: Rescue via CB-Verified Proxy Module VPN pool if available
  if (sawCf && proxyModule?.hasVerifiedSlots()) {
    const proxied = await proxyModule.fetchViaVerifiedPool(url, headers, timeoutMs);
    if (
      !proxied.cfChallenge &&
      proxied.status !== 403 &&
      proxied.status !== 429 &&
      proxied.status > 0
    ) {
      return proxied;
    }
  }

  // Layer 3: Fallback to persistent Electron session cookies (`persist:live-preview` `cf_clearance`)
  if (sawCf) {
    const sesRes = await fetchWithPersistentSessionCookies(url, headers, timeoutMs);
    if (
      !sesRes.cfChallenge &&
      sesRes.status !== 403 &&
      sesRes.status !== 429 &&
      sesRes.status > 0
    ) {
      return sesRes;
    }
    return {
      ok: false,
      status: sesRes.status || lastStatus || 403,
      text: sesRes.text || lastText,
      cfChallenge: true,
    };
  }

  return { ok: false, status: lastStatus, text: lastText, cfChallenge: false };
}

function sendToMainWindow(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function resolveLiveStreamWithProxy(
  rawUsername: string,
  attachPlaybackRelay = false,
  options?: { forceProxyId?: string; excludeProxyIds?: string[] }
): Promise<LiveStreamResolveResult> {
  if (!proxyModule) {
    return resolveLiveStreamDirect(rawUsername);
  }
  return proxyModule.resolveStreamWithFallback(rawUsername, resolveLiveStreamDirect, {
    attachPlaybackRelay,
    forceProxyId: options?.forceProxyId,
    excludeProxyIds: options?.excludeProxyIds,
  });
}

async function initBackgroundManagers(initialData: AppData): Promise<void> {
  currentVaultRoot = resolveVaultRoot(initialData.settings.dvr?.vaultFolder);
  registerExternalPathsFromAppData(initialData);
  const ffmpeg = await detectFfmpeg(initialData.settings.dvr?.ffmpegPath);

  proxyModule = new ProxyModuleManager({
    onStatusChanged: (snap) => {
      sendToMainWindow('proxy:statusChanged', snap);
    },
    onModelRouteLearned: (username, proxyRegionId) => {
      sendToMainWindow('proxy:routeLearned', { username, proxyRegionId });
    },
  });
  proxyModule.updateConfig(initialData.settings.proxyModule, initialData.models);

  vodDownloadManager = new VodDownloadManager({
    getVaultRoot: () => currentVaultRoot || getDefaultVaultFolder(),
    getFfmpeg: () =>
      dvrManager?.getFfmpegStatus() ?? { available: false, source: 'none' },
    onDownloadsChanged: (list) => {
      sendToMainWindow('vod:downloadsChanged', list);
    },
    onFinished: (res) => {
      sendToMainWindow('dvr:recordingFinished', res);
    },
  });

  let lastActiveDvrUsernames = new Set<string>();
  dvrManager = new DvrManager({
    resolveStream: (uname) => resolveLiveStreamWithProxy(uname, false),
    getProxyFetcher: (proxyId) => proxyModule?.getFetcherForProxyId(proxyId),
    onStatusChanged: (status) => {
      sendToMainWindow('dvr:statusChanged', status);
      const nextActiveDvr = new Set(
        (status.active ?? []).map((item) => item.username).filter(Boolean)
      );
      for (const uname of nextActiveDvr) {
        if (!lastActiveDvrUsernames.has(uname)) {
          telemetryManager.markFeatureUsed('dvr');
        }
      }
      lastActiveDvrUsernames = nextActiveDvr;
      const liveCount = Object.keys(latestSyncPayload?.liveRooms || {}).length;
      trayManager?.updateStatus(liveCount, status);
    },
    onRecordingFinished: (evt) => {
      sendToMainWindow('dvr:recordingFinished', evt);
    },
    onRecoveryNotice: (msg) => {
      sendToMainWindow('dvr:recoveryNotice', msg);
    },
  });
  dvrManager.setFfmpegStatus(ffmpeg);
  dvrManager.start();

  let lastAutoSnapshotTelemetryMs = 0;
  snapshotManager = new SnapshotManager({
    getFfmpeg: () =>
      dvrManager?.getFfmpegStatus() ?? { available: false, source: 'none' },
    resolveStream: async (uname) => {
      const res = await resolveLiveStreamWithProxy(uname, true);
      if (res.ok && res.proxyRelayUrl) {
        return { ...res, hlsUrl: res.proxyRelayUrl };
      }
      return res;
    },
    onCaptured: (evt) => {
      const decision = shouldCountSnapshotTelemetry({
        source: evt.item?.source,
        nowMs: Date.now(),
        lastAutoTickMs: lastAutoSnapshotTelemetryMs,
      });
      lastAutoSnapshotTelemetryMs = decision.nextLastAutoTickMs;
      if (decision.count) {
        telemetryManager.markFeatureUsed('snapshots');
      }
      sendToMainWindow('vault:snapshotCaptured', evt);
    },
  });
  snapshotManager.start();

  trayManager = new TrayManager({
    getMainWindow: () => mainWindow,
    onOpenVault: () => {
      const target = currentVaultRoot || getDefaultVaultFolder();
      void fs.mkdir(target, { recursive: true }).then(() => shell.openPath(target));
    },
    onToggleDvrPause: () => {
      if (dvrManager) {
        void dvrManager.setPaused(!dvrManager.isPaused());
      }
    },
    onStopRecording: (uname) => {
      if (dvrManager) {
        void dvrManager.stopRecording(uname, false);
      }
    },
    onExplicitQuit: () => {
      trayManager?.setQuitting(true);
      app.quit();
    },
  });

  if (initialData.settings.tray) {
    trayManager.updateTraySettings(initialData.settings.tray);
  }
  trayManager.init();
  diagLog.info('dvr', 'Background managers initialized', {
    ffmpegAvailable: ffmpeg.available,
    ffmpegVersion: ffmpeg.version ?? null,
    vaultRoot: currentVaultRoot,
  });

  void dvrManager
    .recoverInterruptedRecordings(
      initialData.settings.dvr?.vaultFolder,
      initialData.settings.snapshots
    )
    .finally(() => {
      void backfillMissingVaultStoryboards({
        vaultRoot: currentVaultRoot,
        ffmpeg,
        onUpdated: () => {
          sendToMainWindow('dvr:recordingFinished', { username: '', recovered: true });
        },
      });
      void runVaultHygieneSweep(currentVaultRoot, dvrManager?.getActiveStagingPaths()).then((res) => {
        if (res.removedSidecars + res.removedStoryboards + res.removedStagingFiles > 0) {
          diagLog.info('vault', 'Startup hygiene sweep cleaned stale orphans', res);
        }
      });
    });
}

function registerIpcHandlers(): void {
  storageService = new JsonStorageService(
    app.getPath('userData'),
    getLegacyUserDataDirs(),
    (level, event, details) => diagLog.log(level, 'storage', event, details)
  );

  ipcMain.handle('store:load', async (): Promise<AppData> => {
    if (!storageService) {
      storageService = new JsonStorageService(
        app.getPath('userData'),
        getLegacyUserDataDirs(),
        (level, event, details) => diagLog.log(level, 'storage', event, details)
      );
    }
    return storageService.load();
  });

  ipcMain.handle('store:save', async (_event, data: AppData): Promise<AppData> => {
    if (!storageService) {
      storageService = new JsonStorageService(
        app.getPath('userData'),
        getLegacyUserDataDirs()
      );
    }
    const saved = await storageService.save(data);
    currentVaultRoot = resolveVaultRoot(saved.settings.dvr?.vaultFolder);
    registerExternalPathsFromAppData(saved);
    telemetryManager.setTrackedModels(
      saved.models
        .filter((m) => !m.deletedAt)
        .map((m) => m.username)
    );
    if (saved.settings.tray && trayManager) {
      trayManager.updateTraySettings(saved.settings.tray);
    }
    return saved;
  });

  ipcMain.on('store:saveSync', (event, data: AppData) => {
    try {
      if (!storageService) {
        storageService = new JsonStorageService(
          app.getPath('userData'),
          getLegacyUserDataDirs()
        );
      }
      const saved = storageService.saveSync(data);
      currentVaultRoot = resolveVaultRoot(saved.settings.dvr?.vaultFolder);
      registerExternalPathsFromAppData(saved);
      telemetryManager.setTrackedModels(
        saved.models
          .filter((m) => !m.deletedAt)
          .map((m) => m.username)
      );
      if (saved.settings.tray && trayManager) {
        trayManager.updateTraySettings(saved.settings.tray);
      }
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });

  ipcMain.handle('shell:openExternal', async (_event, rawUrl: string): Promise<boolean> => {
    if (!isSafeExternalUrl(rawUrl)) {
      return false;
    }
    await shell.openExternal(rawUrl);
    return true;
  });

  ipcMain.handle('shell:openDataFolder', async (): Promise<void> => {
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await shell.openPath(app.getPath('userData'));
  });

  ipcMain.handle('dialog:openCsvFile', async (): Promise<OpenFileResult> => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Import CSV or Model List',
          properties: ['openFile'],
          filters: [
            { name: 'CSV & Text Lists', extensions: ['csv', 'txt', 'tsv'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        })
      : await dialog.showOpenDialog({
          title: 'Import CSV or Model List',
          properties: ['openFile'],
          filters: [
            { name: 'CSV & Text Lists', extensions: ['csv', 'txt', 'tsv'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return { canceled: false, filePath, content };
    } catch {
      return { canceled: true };
    }
  });

  ipcMain.handle('dialog:openJsonBackup', async (): Promise<OpenFileResult> => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Restore Workspace JSON Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = result.filePaths[0];
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return { canceled: false, filePath, content };
    } catch {
      return { canceled: true };
    }
  });

  ipcMain.handle('dialog:openImageFile', async (): Promise<OpenImageResult> => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const options: Electron.OpenDialogOptions = {
      title: 'Choose Profile Thumbnail Image',
      properties: ['openFile'],
      filters: [
        {
          name: 'Images',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'],
        },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const sourcePath = result.filePaths[0];
    try {
      const ext = path.extname(sourcePath).toLowerCase() || '.png';
      const thumbsDir = getThumbnailsDir();
      await fs.mkdir(thumbsDir, { recursive: true });
      const fileName = `${crypto.randomUUID()}${ext}`;
      const destPath = path.join(thumbsDir, fileName);
      await fs.copyFile(sourcePath, destPath);

      return {
        canceled: false,
        mediaUrl: `local-media://thumb/${encodeURIComponent(fileName)}`,
        originalPath: sourcePath,
      };
    } catch {
      return { canceled: true };
    }
  });

  ipcMain.handle(
    'dialog:saveExportFile',
    async (
      _event,
      params: { defaultName: string; content: string; extension: 'csv' | 'json' | 'txt' }
    ): Promise<SaveFileResult> => {
      if (!params || typeof params !== 'object') {
        return { canceled: true, error: 'Invalid export parameters.' };
      }
      const defaultName = typeof params.defaultName === 'string' ? params.defaultName : 'export';
      const content = typeof params.content === 'string' ? params.content : '';
      const extension =
        params.extension === 'csv' || params.extension === 'json' || params.extension === 'txt'
          ? params.extension
          : 'txt';

      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const filterMap = {
        csv: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
        json: [{ name: 'JSON Backup', extensions: ['json'] }],
        txt: [{ name: 'Text Summary', extensions: ['txt', 'md'] }],
      };

      const options: Electron.SaveDialogOptions = {
        title: 'Export Models',
        defaultPath: defaultName,
        filters: filterMap[extension] || [{ name: 'All Files', extensions: ['*'] }],
      };

      const result = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options);

      if (result.canceled || !result.filePath) {
        return { canceled: true };
      }

      try {
        await fs.writeFile(result.filePath, content, 'utf-8');
        return { canceled: false, filePath: result.filePath };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : 'Failed to write export file',
        };
      }
    }
  );

  ipcMain.handle('clipboard:writeText', (_event, text: string): boolean => {
    clipboard.writeText(text);
    return true;
  });

  ipcMain.handle('clipboard:readText', (): string => {
    return clipboard.readText();
  });

  ipcMain.handle('app:getInfo', (): AppInfo => {
    return {
      version: app.getVersion(),
      dataFilePath: storageService?.getDataFilePath() ?? '',
      userDataPath: app.getPath('userData'),
      thumbnailsPath: getThumbnailsDir(),
      defaultVaultPath: getDefaultVaultFolder(),
      platform: process.platform,
      buildType: detectBuildType(process.env),
    };
  });

  ipcMain.handle('app:getGpuDegradedStatus', (): boolean => gpuProcessDegraded);

  ipcMain.handle(
    'media:deleteThumbnail',
    async (_event, mediaUrl: string): Promise<boolean> => {
      if (typeof mediaUrl !== 'string' || !mediaUrl.startsWith('local-media://thumb/')) {
        return false;
      }
      try {
        const parsed = new URL(mediaUrl);
        const fileName = path.basename(decodeURIComponent(parsed.pathname));
        if (!fileName || fileName === '.' || fileName === '..') return false;
        const thumbsDir = getThumbnailsDir();
        const targetPath = path.resolve(thumbsDir, fileName);
        if (!isInsideDir(targetPath, thumbsDir)) {
          return false;
        }
        await fs.unlink(targetPath);
        return true;
      } catch {
        return false;
      }
    }
  );

  ipcMain.handle(
    'live:fetchJson',
    async (
      _event,
      params: string | { url: string; authHeader?: string }
    ): Promise<LiveFetchResult> => {
      if (!params || (typeof params !== 'string' && typeof params !== 'object')) {
        return {
          ok: false,
          status: 0,
          latencyMs: 0,
          contentType: '',
          error: 'Invalid request parameters.',
        };
      }
      let rawUrl =
        typeof params === 'string'
          ? params
          : typeof params.url === 'string'
          ? params.url
          : '';
      if (!rawUrl) {
        return {
          ok: false,
          status: 0,
          latencyMs: 0,
          contentType: '',
          error: 'Invalid or missing URL parameter.',
        };
      }
      const authHeader =
        typeof params === 'object' && typeof params.authHeader === 'string'
          ? params.authHeader.trim()
          : '';

      // Auto-rewrite deprecated digitaloceanspaces & legacy cbexplorer URLs to Chaturbate native roomlist
      if (
        rawUrl.includes('digitaloceanspaces.com') ||
        rawUrl.includes('cbexplorer.com/cbexplorer_users_online_v3.json') ||
        rawUrl.includes('cbexplorer.com/api/cb_users_online_v3.json')
      ) {
        rawUrl =
          'https://chaturbate.com/api/ts/roomlist/room-list/?offset=0&limit=100';
      }

      if (!isSafeExternalUrl(rawUrl)) {
        return {
          ok: false,
          status: 0,
          latencyMs: 0,
          contentType: '',
          error: 'Only http:// or https:// URLs are permitted.',
        };
      }

      const started = Date.now();
      const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'User-Agent': CHATURBATE_BROWSER_UA,
      };
      if (authHeader) {
        headers.Authorization = authHeader;
      }

      try {
        const res = await fetchExternalText(rawUrl, headers, 12000);
        const latencyMs = Date.now() - started;

        if (!res.ok) {
          if (res.cfChallenge || res.status >= 500) {
            diagLog.warn('feed', 'Upstream JSON fetch non-OK', {
              host: extractUrlHost(rawUrl),
              status: res.status,
              cfChallenge: res.cfChallenge,
              latencyMs,
            });
          }
          return {
            ok: false,
            status: res.status,
            latencyMs,
            contentType: '',
            cfChallenge: res.cfChallenge || undefined,
            error: res.cfChallenge
              ? `Cloudflare verification required (HTTP ${res.status})`
              : `HTTP ${res.status || 0}`.trim(),
            rawSnippet: res.text.slice(0, 260),
          };
        }

        try {
          const data = JSON.parse(res.text);
          return {
            ok: true,
            status: res.status,
            latencyMs,
            contentType: 'application/json',
            data,
          };
        } catch {
          return {
            ok: false,
            status: res.status,
            latencyMs,
            contentType: 'application/json',
            error:
              'Endpoint returned non-JSON content (possibly HTML or an access gate).',
            rawSnippet: res.text.slice(0, 260),
          };
        }
      } catch (err) {
        return {
          ok: false,
          status: 0,
          latencyMs: Date.now() - started,
          contentType: '',
          error: err instanceof Error ? err.message : 'Network request failed.',
        };
      }
    }
  );

  ipcMain.handle(
    'live:checkWatchlistModels',
    async (_event, usernames: string[]): Promise<Record<string, LiveRoomInfo>> => {
      const results: Record<string, LiveRoomInfo> = {};
      if (!Array.isArray(usernames) || usernames.length === 0) return results;

      const cleanUsernames = usernames
        .map((u) => String(u || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, ''))
        .filter(Boolean);

      // Pace direct /embed/ checks to round-robin slices of 24 misses per tick (concurrency 2 + jitter)
      // so Watchlist fallback checks never burst Chaturbate and trigger Cloudflare 403 bans.
      const targetUsernames = cleanUsernames.slice(0, 200);
      let directCfTripped = isHostInDirectCfCooldown('chaturbate.com');
      const nowMs = Date.now();
      for (const [u, until] of directOfflineEmbedCooldowns.entries()) {
        if (nowMs >= until) directOfflineEmbedCooldowns.delete(u);
      }

      const eligibleForDirectEmbed = targetUsernames.filter(
        (u) => (directOfflineEmbedCooldowns.get(u) ?? 0) <= nowMs
      );
      const MAX_DIRECT_EMBED_PER_POLL = 24;
      const directSlice: string[] = [];
      if (eligibleForDirectEmbed.length <= MAX_DIRECT_EMBED_PER_POLL) {
        directSlice.push(...eligibleForDirectEmbed);
      } else {
        const len = eligibleForDirectEmbed.length;
        const start = watchlistEmbedCursor % len;
        for (let k = 0; k < MAX_DIRECT_EMBED_PER_POLL; k += 1) {
          directSlice.push(eligibleForDirectEmbed[(start + k) % len]);
        }
        watchlistEmbedCursor = (start + MAX_DIRECT_EMBED_PER_POLL) % len;
      }

      const checkOne = async (username: string) => {
        if (directCfTripped) return;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        try {
          const embedUrl = `https://chaturbate.com/embed/${encodeURIComponent(username)}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black`;
          const res = await net.fetch(embedUrl, {
            method: 'GET',
            headers: {
              Accept: 'text/html,application/xhtml+xml',
              'User-Agent': CHATURBATE_BROWSER_UA,
              Referer: 'https://chaturbate.com/',
            },
            signal: controller.signal,
          });
          const html = await res.text();
          if (
            isCloudflareChallengeResponse(res.status, res.headers, html) ||
            res.status === 403 ||
            res.status === 429
          ) {
            directCfTripped = true;
            markHostDirectCfCooldown(
              'chaturbate.com',
              res.status === 429 ? DIRECT_RATELIMIT_COOLDOWN_MS : DIRECT_CF_COOLDOWN_MS
            );
            return;
          }
          if (!res.ok) return;
          const match = html.match(/window\.initialRoomDossier\s*=\s*"((?:\\.|[^"\\])*)"/);
          if (!match?.[1]) return;
          const rawJsonStr = JSON.parse(`"${match[1]}"`) as string;
          const dossier = JSON.parse(rawJsonStr) as {
            room_status?: string;
            hls_source?: string;
            num_users?: number;
            room_title?: string;
            tags?: string[];
          };
          if (
            dossier.room_status === 'public' ||
            dossier.room_status === 'private' ||
            dossier.room_status === 'away' ||
            Boolean(dossier.hls_source)
          ) {
            directOfflineEmbedCooldowns.delete(username);
            results[username] = {
              username,
              currentShow: (dossier.room_status || 'public').toLowerCase(),
              numUsers: typeof dossier.num_users === 'number' ? dossier.num_users : 0,
              roomSubject: dossier.room_title || '',
              tags: Array.isArray(dossier.tags) ? dossier.tags : [],
              isHd: false,
              imageUrl: `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(username)}.jpg`,
              iframeEmbed: '',
              lastCheckedAt: new Date().toISOString(),
            };
          } else if (dossier.room_status === 'offline') {
            directOfflineEmbedCooldowns.set(
              username,
              Date.now() + DIRECT_OFFLINE_EMBED_COOLDOWN_MS
            );
          }
        } catch {
          // ignore individual timeout/fetch error
        } finally {
          clearTimeout(timer);
        }
      };

      if (!directCfTripped && directSlice.length > 0) {
        const concurrency = 2;
        for (let i = 0; i < directSlice.length; i += concurrency) {
          if (directCfTripped) break;
          const batch = directSlice.slice(i, i + concurrency);
          await Promise.all(batch.map((u) => checkOne(u)));
          if (!directCfTripped && i + concurrency < directSlice.length) {
            await new Promise((r) => setTimeout(r, 150 + Math.floor(Math.random() * 100)));
          }
        }
      }

      if (proxyModule) {
        const unresolved = targetUsernames.filter((u) => !results[u]);
        if (unresolved.length > 0) {
          try {
            const proxyLive = await proxyModule.checkLiveStatusesForOptedInModels(unresolved, {
              includeAllOnCfFailsafe: directCfTripped,
            });
            for (const [uname, room] of Object.entries(proxyLive)) {
              if (room && !results[uname]) {
                results[uname] = room;
              }
            }
          } catch {
            // ignore proxy live check errors
          }
        }
      }

      return results;
    }
  );

  ipcMain.handle(
    'live:resolveStream',
    async (
      _event,
      rawUsername: string,
      options?: { forceProxyId?: string; excludeProxyIds?: string[] }
    ): Promise<LiveStreamResolveResult> => {
      return resolveLiveStreamWithProxy(rawUsername, true, options);
    }
  );

  ipcMain.handle('pip:open', async (_event, params: PipParams): Promise<PipState> => {
    if (!params || typeof params !== 'object') {
      return { isOpen: false, username: null };
    }
    return openPipWindow(params);
  });

  ipcMain.handle('pip:close', async (): Promise<boolean> => {
    return closePipWindow();
  });

  ipcMain.on('pip:reportVideoTime', (_event, rawTimeSec: unknown) => {
    const t = Number(rawTimeSec);
    if (currentPipMode === 'video' && Number.isFinite(t) && t >= 0) {
      lastPipVideoTimeSec = t;
    }
  });

  ipcMain.handle('pip:toggle', async (_event, params: PipParams): Promise<PipState> => {
    if (!params || typeof params !== 'object') {
      return { isOpen: false, username: null };
    }
    const mode: 'live' | 'video' = params.mode === 'video' ? 'video' : 'live';
    const clean = String(params.username || '').trim().toLowerCase() || (mode === 'video' ? 'vault' : '');
    const cleanSrc = mode === 'video' ? String(params.videoSrc || '').trim() : '';
    const isSameTarget =
      mode === 'video'
        ? currentPipMode === 'video' && currentPipVideoSrc === cleanSrc
        : currentPipMode === 'live' && currentPipUsername === clean;

    if (pipWindow && !pipWindow.isDestroyed() && isSameTarget) {
      closePipWindow();
      return { isOpen: false, username: null };
    }
    telemetryManager.markFeatureUsed('pip');
    return openPipWindow(params);
  });

  ipcMain.handle('pip:getState', async (): Promise<PipState> => {
    return {
      isOpen: Boolean(pipWindow && !pipWindow.isDestroyed()),
      username: currentPipUsername,
      mode: currentPipMode,
      videoSrc: currentPipVideoSrc,
      lastVideoTimeSec: lastPipVideoTimeSec,
    };
  });

  ipcMain.handle('pip:focusMainWindow', async (): Promise<void> => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // Window Controls (iMac Style / Custom Title Bar)
  ipcMain.handle('window:minimize', async (): Promise<void> => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (trayManager && trayManager.getTraySettings().minimizeToTray) {
        trayManager.hideToTray('ipc-minimize');
      } else {
        mainWindow.minimize();
      }
    }
  });

  ipcMain.handle('window:maximize', async (): Promise<boolean> => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isFullScreen()) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        mainWindow?.once('leave-full-screen', done);
        setTimeout(done, 450);
        mainWindow?.setFullScreen(false);
      });
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMaximized()) {
        mainWindow.maximize();
      }
      return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    } else {
      mainWindow.maximize();
      return true;
    }
  });

  ipcMain.handle('window:close', async (): Promise<void> => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });

  ipcMain.handle('window:isMaximized', async (): Promise<boolean> => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
  });

  ipcMain.handle('window:setFullScreen', async (): Promise<boolean> => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(true);
    return true;
  });

  ipcMain.handle('window:setStandardMaximized', async (): Promise<boolean> => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isFullScreen()) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        mainWindow?.once('leave-full-screen', done);
        setTimeout(done, 450);
        mainWindow?.setFullScreen(false);
      });
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.maximize();
      return mainWindow.isMaximized();
    }
    return false;
  });

  ipcMain.handle('window:isFullScreen', async (): Promise<boolean> => {
    return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen());
  });

  // v4.0 DVR, Vault, Snapshot & Tray IPC
  ipcMain.handle('dialog:pickVaultFolder', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose WatchPulse Vault Folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: currentVaultRoot || getDefaultVaultFolder(),
    };
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const folderPath = path.resolve(result.filePaths[0]);
    return { canceled: false, folderPath };
  });

  ipcMain.handle('dialog:pickFfmpegBinary', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: 'Locate FFmpeg Executable',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executable', extensions: ['exe'] }]
          : [{ name: 'All Files', extensions: ['*'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { canceled: false, filePath: result.filePaths[0] };
  });

  ipcMain.handle('shell:openVaultFolder', async (_event, username?: string) => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    const target = username ? getModelVaultDirs(root, username).baseDir : root;
    await fs.mkdir(target, { recursive: true }).catch(() => {});
    await shell.openPath(target);
  });

  ipcMain.handle(
    'dvr:detectFfmpeg',
    async (_event, customPath?: string): Promise<FfmpegStatus> => {
      const detected = await detectFfmpeg(customPath);
      dvrManager?.setFfmpegStatus(detected);
      return detected;
    }
  );

  ipcMain.handle('dvr:syncState', async (_event, payload: DvrSyncPayload) => {
    latestSyncPayload = payload;
    telemetryManager.setTrackedModels(
      (payload.models ?? []).map((m) => m.username)
    );
    currentVaultRoot = resolveVaultRoot(payload.settings.dvr?.vaultFolder);
    if (proxyModule) {
      proxyModule.updateConfig(payload.settings.proxyModule, payload.models ?? []);
    }
    if (payload.settings.tray && trayManager) {
      trayManager.updateTraySettings(payload.settings.tray);
    }
    if (snapshotManager) {
      snapshotManager.updateState(payload);
    }
    if (dvrManager) {
      const status = await dvrManager.updateSyncState(payload);
      trayManager?.updateStatus(Object.keys(payload.liveRooms || {}).length, status);
      return status;
    }
    return null;
  });

  ipcMain.handle('proxy:getStatus', async () => {
    return proxyModule?.getStatusSnapshot() ?? null;
  });

  ipcMain.handle('proxy:refreshAll', async (_event, forceFetch?: boolean) => {
    if (!proxyModule) return null;
    return proxyModule.refreshAll(Boolean(forceFetch));
  });

  ipcMain.handle(
    'proxy:refreshZone',
    async (
      _event,
      params: { zoneId?: import('./types').ProxyZoneId; forceRotate?: boolean }
    ) => {
      if (!proxyModule || !params?.zoneId) return null;
      return proxyModule.refreshZoneSlot(params.zoneId, params.forceRotate !== false);
    }
  );

  ipcMain.handle('proxy:refreshCustom', async (_event, customId: string) => {
    if (!proxyModule || !customId) return null;
    return proxyModule.refreshCustomSlot(customId);
  });

  ipcMain.handle('proxy:installEngine', async () => {
    if (!proxyModule) return null;
    return proxyModule.installSingBoxEngine();
  });

  ipcMain.handle('proxy:detectLocalPorts', async () => {
    if (!proxyModule) return [];
    return proxyModule.detectLocalVpnPorts();
  });

  ipcMain.handle('dialog:pickSingBoxBinary', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: 'Locate sing-box Executable',
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executable', extensions: ['exe'] }]
          : [{ name: 'All Files', extensions: ['*'] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    return { canceled: false, filePath: result.filePaths[0] };
  });

  ipcMain.on('proxy:setMonitorActive', (_event, open: boolean) => {
    proxyModule?.setSettingsMonitorActive(Boolean(open));
  });

  ipcMain.handle('dvr:getStatus', async () => {
    if (!dvrManager) return null;
    return dvrManager.getStatusSnapshot();
  });

  ipcMain.handle('dvr:startRecording', async (_event, username: string) => {
    if (!dvrManager) return { ok: false, error: 'DVR manager not initialized.' };
    return dvrManager.startManualRecording(username);
  });

  ipcMain.handle('dvr:stopRecording', async (_event, username: string) => {
    if (!dvrManager) return false;
    return dvrManager.stopRecording(username, false);
  });

  ipcMain.handle('dvr:setPaused', async (_event, paused: boolean) => {
    if (!dvrManager) return false;
    return dvrManager.setPaused(Boolean(paused));
  });

  ipcMain.handle(
    'dvr:addLiveBookmark',
    async (_event, params: { username: string; label?: string }) => {
      if (!dvrManager) return false;
      return dvrManager.addBookmarkToLiveSession(params.username, params.label);
    }
  );

  ipcMain.handle(
    'vault:captureSnapshotNow',
    async (
      _event,
      params: { username: string; dataUrl?: string; source?: 'manual' | 'auto' | 'dvr' }
    ) => {
      if (!snapshotManager || !storageService) return null;
      const appData = await storageService.load();
      const uname = sanitizeVaultSegment(params.username);
      const liveModel = latestSyncPayload?.models.find(
        (m) => sanitizeVaultSegment(m.username) === uname
      );
      const diskModel = appData.models.find(
        (m) => sanitizeVaultSegment(m.username) === uname
      );
      const model = liveModel || diskModel;
      const snapCfg =
        latestSyncPayload?.settings.snapshots ||
        appData.settings.snapshots || {
          enabled: false,
          scope: 'off' as const,
          targetTierIds: [],
          initialDelaySec: 120,
          intervalMin: 15,
          maxSnapshotsPerModel: 60,
          autoSelectPrimaryThumbnail: false,
          generateDvrStoryboards: true,
        };
      const vaultRoot = resolveVaultRoot(
        latestSyncPayload?.settings.dvr?.vaultFolder || appData.settings.dvr?.vaultFolder
      );
      return snapshotManager.captureManualOrStreamSnapshot({
        username: uname,
        vaultRoot,
        snapCfg,
        dataUrl: params.dataUrl,
        source: params.source || 'manual',
        isPinned: Boolean(model?.thumbnailPinned),
        currentPrimaryThumb: model?.thumbnail || '',
      });
    }
  );

  ipcMain.handle('vault:listMedia', async (_event, filterUsername?: string) => {
    const appData = storageService ? await storageService.load() : null;
    const vaultRoot = resolveVaultRoot(appData?.settings.dvr?.vaultFolder);
    currentVaultRoot = vaultRoot;
    const primaryMap = new Map<string, string>();
    if (appData) {
      for (const m of appData.models) {
        if (m.thumbnail) {
          primaryMap.set(sanitizeVaultSegment(m.username), m.thumbnail);
        }
      }
    }
    const overview = await listVaultOverview(vaultRoot, primaryMap, filterUsername);
    const ffmpeg = dvrManager?.getFfmpegStatus();
    if (ffmpeg?.available && overview.recordings.some((r) => !r.storyboardUrl)) {
      void backfillMissingVaultStoryboards({
        vaultRoot,
        ffmpeg,
        onUpdated: () => {
          sendToMainWindow('dvr:recordingFinished', { username: '', recovered: true });
        },
      });
    }
    return overview;
  });

  ipcMain.handle('vault:toggleRecordingStar', async (_event, filePath: string) => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    return toggleVaultItemStar(filePath, root, 'recording');
  });

  ipcMain.handle('vault:toggleSnapshotStar', async (_event, filePath: string) => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    return toggleVaultItemStar(filePath, root, 'snapshot');
  });

  ipcMain.handle(
    'vault:addRecordingMarker',
    async (
      _event,
      params: {
        filePath: string;
        offsetSec: number;
        endSec?: number;
        label: string;
        description?: string;
        color?: string;
      }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      return addManualMarkerToRecording(
        params.filePath,
        root,
        params.offsetSec,
        params.label,
        params.description,
        params.endSec,
        params.color
      );
    }
  );

  ipcMain.handle(
    'vault:updateRecordingMarker',
    async (
      _event,
      params: {
        filePath: string;
        markerId: string;
        label: string;
        description?: string;
        offsetSec?: number;
        endSec?: number | null;
        color?: string | null;
      }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      return updateMarkerInRecording(
        params.filePath,
        root,
        params.markerId,
        params.label,
        params.description,
        params.offsetSec,
        params.endSec,
        params.color
      );
    }
  );

  ipcMain.handle(
    'vault:markCloudBackup',
    async (
      _event,
      params: { filePath: string; backedUp: boolean; cloudUrl?: string }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      return markRecordingCloudBackup({
        filePath: params.filePath,
        vaultRoot: root,
        backedUp: params.backedUp,
        cloudUrl: params.cloudUrl,
      });
    }
  );

  ipcMain.handle('vault:showItemInFolder', async (_event, filePath: string) => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    if (isPathInsideRoot(filePath, root) && fsSync.existsSync(filePath)) {
      shell.showItemInFolder(path.resolve(filePath));
    }
  });

  ipcMain.handle(
    'app:notify',
    async (_event, params: { title: string; body: string }) => {
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: params.title,
            body: params.body,
          }).show();
        }
      } catch {
        // ignore unsupported OS notification environments
      }
    }
  );

  ipcMain.handle(
    'vault:deleteRecordingMarker',
    async (_event, params: { filePath: string; markerId: string }) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      return removeMarkerFromRecording(params.filePath, root, params.markerId);
    }
  );

  ipcMain.handle(
    'vault:trimRecordingClip',
    async (
      _event,
      params: {
        filePath: string;
        startSec: number;
        endSec: number;
        label?: string;
        deleteOriginal?: boolean;
        frameAccurate?: boolean;
      }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      const ffmpeg = dvrManager?.getFfmpegStatus() ?? (await detectFfmpeg());
      return trimVaultRecordingToClip({
        vaultRoot: root,
        ffmpeg,
        filePath: params.filePath,
        startSec: params.startSec,
        endSec: params.endSec,
        label: params.label,
        deleteOriginal: params.deleteOriginal,
        frameAccurate: params.frameAccurate,
        generateStoryboard:
          latestSyncPayload?.settings.snapshots.generateDvrStoryboards ?? true,
      });
    }
  );

  ipcMain.handle(
    'vault:renameClip',
    async (_event, params: { filePath: string; newName: string }) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      return renameVaultClipFile(params.filePath, root, params.newName);
    }
  );

  ipcMain.handle('vault:deleteItem', async (_event, filePath: string) => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    return deleteVaultMediaFile(filePath, root);
  });

  ipcMain.handle(
    'vault:deleteModelFolder',
    async (_event, username: string): Promise<{ deleted: boolean; freedBytes: number }> => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      if (dvrManager) {
        try {
          await dvrManager.stopRecording(username, true);
        } catch {
          // ignore if no active session
        }
      }
      return deleteModelVaultFolder(username, root);
    }
  );

  ipcMain.handle('dialog:pickExternalVodFile', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const dialogOpts: Electron.OpenDialogOptions = {
      title: 'Select Local Video File for External VOD',
      properties: ['openFile'],
      filters: [
        {
          name: 'Video Files',
          extensions: ['mp4', 'mkv', 'webm', 'mov', 'm4v', 'avi', 'wmv', 'flv', 'ts', 'ogv'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true };
    }
    const filePath = res.filePaths[0];
    registerExternalPath(filePath);
    return {
      canceled: false,
      filePath,
      fileName: path.basename(filePath),
    };
  });

  ipcMain.handle('vod:registerLocalPath', async (_event, rawPath: string) => {
    const cleaned = cleanExternalFsPath(rawPath);
    if (!cleaned || /^https?:\/\//i.test(cleaned)) return false;
    registerExternalPath(cleaned);
    try {
      return fsSync.existsSync(path.resolve(cleaned));
    } catch {
      return false;
    }
  });

  ipcMain.handle('vod:resolveStream', async (_event, url: string) => {
    return resolveExternalVodStream(url);
  });

  ipcMain.handle(
    'vod:pullThumbnail',
    async (
      _event,
      params: { username: string; entryId: string; urlOrPath: string }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      const ffmpeg = dvrManager?.getFfmpegStatus() ?? (await detectFfmpeg());
      return pullExternalVodThumbnail({
        vaultRoot: root,
        ffmpeg,
        username: params.username,
        entryId: params.entryId,
        urlOrPath: params.urlOrPath,
      });
    }
  );

  ipcMain.handle(
    'vod:startDownload',
    async (
      _event,
      params: {
        username: string;
        entryId: string;
        urlOrPath: string;
        title?: string;
        rawStreamUrl?: string;
        headers?: Record<string, string>;
      }
    ) => {
      if (!vodDownloadManager) {
        return { started: false, error: 'Background download manager not ready.' };
      }
      return vodDownloadManager.startDownload({
        ...params,
        generateStoryboard:
          latestSyncPayload?.settings.snapshots.generateDvrStoryboards ?? true,
      });
    }
  );

  ipcMain.handle('vod:cancelDownload', async (_event, idOrEntryId: string) => {
    return vodDownloadManager?.cancelDownload(idOrEntryId) ?? false;
  });

  ipcMain.handle('vod:getDownloads', async () => {
    return vodDownloadManager?.getActiveDownloads() ?? [];
  });

  ipcMain.handle(
    'vod:downloadToVault',
    async (
      _event,
      params: {
        username: string;
        urlOrPath: string;
        title?: string;
        headers?: Record<string, string>;
      }
    ) => {
      const root = currentVaultRoot || getDefaultVaultFolder();
      const ffmpeg = dvrManager?.getFfmpegStatus() ?? (await detectFfmpeg());
      return downloadExternalVodToVault({
        vaultRoot: root,
        ffmpeg,
        username: params.username,
        urlOrPath: params.urlOrPath,
        title: params.title,
        headers: params.headers,
        generateStoryboard:
          latestSyncPayload?.settings.snapshots.generateDvrStoryboards ?? true,
      });
    }
  );

  ipcMain.handle('shell:revealExternalFile', async (_event, filePath: string) => {
    const resolved = path.resolve(String(filePath || ''));
    if (!fsSync.existsSync(resolved)) return false;
    shell.showItemInFolder(resolved);
    return true;
  });

  ipcMain.handle(
    'vod:exportChaptersJson',
    async (
      _event,
      params: { defaultFileName: string; jsonText: string }
    ) => {
      try {
        const win = mainWindow ?? BrowserWindow.getFocusedWindow();
        const safeBase =
          String(params.defaultFileName || 'chapters.chapters.json')
            .replace(/[<>:"/\\|?*]+/g, '_')
            .trim() || 'chapters.chapters.json';
        const opts: Electron.SaveDialogOptions = {
          title: 'Save VOD Chapter Datafile',
          defaultPath: path.join(app.getPath('documents'), safeBase),
          filters: [{ name: 'WatchPulse Chapter Datafile', extensions: ['json'] }],
        };
        const result = win
          ? await dialog.showSaveDialog(win, opts)
          : await dialog.showSaveDialog(opts);
        if (result.canceled || !result.filePath) {
          return { canceled: true };
        }
        await fs.writeFile(result.filePath, String(params.jsonText || '{}'), 'utf8');
        return { canceled: false, filePath: result.filePath };
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle('vod:pickChapterDatafile', async () => {
    try {
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const opts: Electron.OpenDialogOptions = {
        title: 'Link Chapter Datafile (.chapters.json or .meta.json)',
        properties: ['openFile'],
        filters: [{ name: 'Chapter Datafiles', extensions: ['json'] }],
      };
      const result = win
        ? await dialog.showOpenDialog(win, opts)
        : await dialog.showOpenDialog(opts);
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const pickedPath = result.filePaths[0];
      const st = await fs.stat(pickedPath);
      if (st.size > 5 * 1024 * 1024) {
        return { canceled: false, error: 'Chapter datafile exceeds 5 MB limit.' };
      }
      const content = await fs.readFile(pickedPath, 'utf8');
      return {
        canceled: false,
        fileName: path.basename(pickedPath),
        content,
      };
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.on('log:write', (_event, entry: DiagnosticLogInput) => {
    if (!entry || typeof entry !== 'object') return;
    const rawLevel = String(entry.level || 'INFO').toUpperCase();
    const level: DiagnosticLogLevel =
      rawLevel === 'ERROR' || rawLevel === 'WARN' || rawLevel === 'DEBUG' ? rawLevel : 'INFO';
    const source = String(entry.source || 'renderer').slice(0, 40);
    const event = String(entry.event || '').slice(0, 400);
    if (!event) return;
    diagLog.log(level, source, event, entry.details);
  });

  ipcMain.handle('log:export2h', async (): Promise<DiagnosticExportResult> => {
    try {
      const latest = latestSyncPayload;
      const dvrSnap = dvrManager ? await dvrManager.getStatusSnapshot() : undefined;
      const exePath = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
      let loginItemSnapshot: Record<string, unknown> | null = null;
      try {
        const liDefault = app.getLoginItemSettings();
        const liTray = app.getLoginItemSettings({ path: exePath, args: ['--tray-boot'] });
        loginItemSnapshot = {
          defaultWillLaunch: liDefault.executableWillLaunchAtLogin,
          defaultWasOpenedAtLogin: liDefault.wasOpenedAtLogin,
          trayBootWillLaunch: liTray.executableWillLaunchAtLogin,
          trayBootWasOpenedAtLogin: liTray.wasOpenedAtLogin,
          trayBootWasOpenedAsHidden: liTray.wasOpenedAsHidden,
        };
      } catch {
        loginItemSnapshot = null;
      }
      const envMeta: Record<string, unknown> = {
        appVersion: app.getVersion(),
        buildType: detectBuildType({
          portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
          portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
        }),
        electronVersion: process.versions.electron,
        chromeVersion: process.versions.chrome,
        nodeVersion: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        osUptimeSec: Math.round(os.uptime()),
        bootFlags: sanitizeBootFlags(process.argv),
        startedSilentlyInTray,
        gpuProcessDegraded,
        freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
        totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
        traySettings: trayManager?.getTraySettings() ?? null,
        loginItem: loginItemSnapshot,
        vaultRoot: currentVaultRoot || getDefaultVaultFolder(),
        ffmpegAvailable: dvrSnap?.ffmpeg.available ?? false,
        ffmpegVersion: dvrSnap?.ffmpeg.version ?? null,
        activeRecordingsCount: dvrSnap?.active.length ?? 0,
        finalizingTasksCount: dvrSnap?.finalizingTasks?.length ?? 0,
        recoveryInProgress: dvrSnap?.recoveryInProgress ?? 0,
        dvrEnabled: Boolean(latest?.settings.dvr.enabled),
        dvrQualityCap: latest?.settings.dvr.qualityCap ?? null,
        snapshotsEnabled: Boolean(latest?.settings.snapshots.enabled),
        snapshotIntervalMin: latest?.settings.snapshots.intervalMin ?? null,
        modelCount: latest?.models.length ?? null,
        tierCount: latest?.tiers.length ?? null,
      };
      const report = await diagLog.buildExportReport(envMeta);
      const stamp = new Date()
        .toISOString()
        .replace(/:/g, '-')
        .replace('T', '_')
        .slice(0, 16);
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const opts: Electron.SaveDialogOptions = {
        title: 'Export 2-Hour Developer Diagnostic Log',
        defaultPath: path.join(app.getPath('documents'), `watchpulse-diagnostics-${stamp}.txt`),
        filters: [{ name: 'Diagnostic Text Log', extensions: ['txt', 'log'] }],
      };
      const result = win
        ? await dialog.showSaveDialog(win, opts)
        : await dialog.showSaveDialog(opts);
      if (result.canceled || !result.filePath) {
        return { canceled: true };
      }
      await fs.writeFile(result.filePath, report.text, 'utf8');
      diagLog.info('diagnostics', 'Exported 2h diagnostic log', { entryCount: report.entryCount });
      return {
        canceled: false,
        filePath: result.filePath,
        entryCount: report.entryCount,
      };
    } catch (err) {
      return {
        canceled: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('vault:hygieneSweep', async (): Promise<HygieneSweepResult> => {
    const root = currentVaultRoot || getDefaultVaultFolder();
    const res = await runVaultHygieneSweep(root, dvrManager?.getActiveStagingPaths());
    diagLog.info('vault', 'Manual hygiene sweep completed', res);
    return res;
  });

  ipcMain.on('telemetry:markFeature', (_event, feature: unknown) => {
    if (typeof feature === 'string') {
      telemetryManager.markFeatureUsed(feature);
    }
  });

  ipcMain.handle(
    'app:checkForUpdates',
    async (_event, manual?: boolean): Promise<GitHubUpdateCheckResult> => {
      const res = await checkGitHubForUpdates(Boolean(manual));
      sendToMainWindow('app:updateStatusChanged', res);
      return res;
    }
  );

  ipcMain.handle(
    'import:verifyUsernames',
    async (_event, rawUsernames: unknown): Promise<ImportVerificationResult[]> => {
      const list = Array.isArray(rawUsernames) ? rawUsernames : [];
      const seen = new Set<string>();
      const targets: string[] = [];
      for (const item of list) {
        const clean = normalizeVerifyUsername(String(item || ''));
        if (clean && !seen.has(clean)) {
          seen.add(clean);
          targets.push(clean);
        }
        if (targets.length >= 250) break;
      }

      if (targets.length === 0) return [];

      const results: ImportVerificationResult[] = new Array(targets.length);
      let nextIdx = 0;
      const concurrency = Math.min(4, targets.length);

      const verifyOne = async (clean: string): Promise<ImportVerificationResult> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6500);
        try {
          const apiRes = await net.fetch(
            `https://chaturbate.com/api/chatvideocontext/${encodeURIComponent(clean)}/`,
            {
              method: 'GET',
              headers: {
                Accept: 'application/json, text/plain, */*',
                'User-Agent': CHATURBATE_BROWSER_UA,
                Referer: `https://chaturbate.com/${encodeURIComponent(clean)}/`,
                'X-Requested-With': 'XMLHttpRequest',
              },
              signal: controller.signal,
            }
          );
          let jsonBody: unknown = undefined;
          if (apiRes.ok) {
            jsonBody = await apiRes.json().catch(() => undefined);
          }
          return classifyChaturbateVerifyResponse(clean, apiRes.status, jsonBody);
        } catch (err) {
          return {
            username: clean,
            status: 'unverified',
            error:
              err instanceof Error && err.name === 'AbortError'
                ? 'Verification timed out.'
                : 'Network error during verification.',
          };
        } finally {
          clearTimeout(timeoutId);
        }
      };

      const worker = async () => {
        while (nextIdx < targets.length) {
          const idx = nextIdx++;
          results[idx] = await verifyOne(targets[idx]);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      let verified = 0;
      let notFound = 0;
      let unverified = 0;
      for (const r of results) {
        if (r.status === 'not_found') notFound++;
        else if (r.status === 'unverified') unverified++;
        else verified++;
      }
      diagLog.info('import', 'Verified bulk import usernames', {
        total: results.length,
        verified,
        notFound,
        unverified,
      });

      return results;
    }
  );

  ipcMain.handle(
    'activity:fetchModelSources',
    async (
      _event,
      params: { username: string; mode?: 'full' | 'fast' }
    ): Promise<MultiSourceModelTelemetry> => {
      const cleanUser = String(params?.username || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');
      const mode = params?.mode === 'fast' ? 'fast' : 'full';
      const nowMs = Date.now();
      const baseHeaders = {
        'User-Agent': CHATURBATE_BROWSER_UA,
      };

      const sourcesChecked: ActivitySyncSourceId[] = [];
      const sourcesSucceeded: ActivitySyncSourceId[] = [];
      const blockedSources: ActivitySyncSourceId[] = [];

      let chResult: ReturnType<typeof parseChaturfierOverviewJson> | undefined;
      let cbResult: ReturnType<typeof parseCbexplorerStreamsJson> | undefined;
      let wcsResult: ParsedWebCamStats | undefined;
      let sbResult: ParsedStatbateRoom | undefined;
      let cbhResult: ParsedCbHoursStats | undefined;

      const runChaturfier = async () => {
        sourcesChecked.push('chaturfier');
        const res = await fetchExternalText(
          `https://chaturfier.com/api/sessions/overview/${encodeURIComponent(cleanUser)}/`,
          {
            ...baseHeaders,
            Accept: 'application/json',
            Referer: `https://chaturfier.com/cams/${encodeURIComponent(cleanUser)}/`,
          }
        );
        if (res.cfChallenge || res.status === 403) {
          blockedSources.push('chaturfier');
          return;
        }
        if (res.ok && res.text) {
          try {
            const json = JSON.parse(res.text);
            const parsed = parseChaturfierOverviewJson(json, nowMs);
            if (parsed.sessions.length > 0 || (json && json.ok === true)) {
              chResult = parsed;
              if (parsed.sessions.length > 0) {
                sourcesSucceeded.push('chaturfier');
              }
            }
          } catch {
            // ignore non-JSON
          }
        }
      };

      const runWebCamStats = async () => {
        sourcesChecked.push('webcamstats');
        const res = await fetchExternalText(
          `https://webcamstats.com/user-${encodeURIComponent(cleanUser)}.html`,
          { ...baseHeaders, Accept: 'text/html,application/xhtml+xml' }
        );
        if (res.cfChallenge || res.status === 403) {
          blockedSources.push('webcamstats');
          return;
        }
        if (res.ok && res.text) {
          const parsed = parseWebCamStatsHtml(res.text, nowMs);
          if (parsed.calendarDailyMinutes || parsed.utcHeatmapCounts || parsed.lastSeenAt) {
            wcsResult = parsed;
            sourcesSucceeded.push('webcamstats');
          }
        }
      };

      const runStatbate = async () => {
        sourcesChecked.push('statbate');
        const res = await fetchExternalText(
          `https://plus.statbate.net/room/chaturbate/${encodeURIComponent(cleanUser)}`,
          { ...baseHeaders, Accept: 'text/html,application/xhtml+xml' }
        );
        if (res.cfChallenge || res.status === 403) {
          blockedSources.push('statbate');
          return;
        }
        if (res.ok && res.text) {
          const parsed = parseStatbateRoomHtml(res.text, nowMs);
          if (parsed.lastSeenAt || parsed.usualHours || parsed.daysPerWeek !== undefined) {
            sbResult = parsed;
            sourcesSucceeded.push('statbate');
          }
        }
      };

      const runCbexplorerOpportunistic = async () => {
        sourcesChecked.push('cbexplorer');
        const res = await fetchExternalText(
          `https://cbexplorer.com/api/internal/livestats/streams?modelName=${encodeURIComponent(
            cleanUser
          )}`,
          { ...baseHeaders, Accept: 'application/json' },
          6000
        );
        if (res.cfChallenge || res.status === 403) {
          blockedSources.push('cbexplorer');
          return;
        }
        if (res.ok && res.text) {
          try {
            const parsed = parseCbexplorerStreamsJson(JSON.parse(res.text), nowMs);
            if (parsed.sessions.length > 0) {
              cbResult = parsed;
              sourcesSucceeded.push('cbexplorer');
            }
          } catch {
            // ignore non-JSON
          }
        }
      };

      const runCbhoursOpportunistic = async () => {
        sourcesChecked.push('cbhours');
        const res = await fetchExternalText(
          `https://www.cbhours.com/user/${encodeURIComponent(cleanUser)}.html`,
          { ...baseHeaders, Accept: 'text/html,application/xhtml+xml' },
          6000
        );
        if (res.cfChallenge || res.status === 403) {
          blockedSources.push('cbhours');
          return;
        }
        if (res.ok && res.text) {
          const parsed = parseCbHoursHtml(res.text, nowMs);
          if (parsed.lastSeenAt || parsed.hours30d !== undefined) {
            cbhResult = parsed;
            sourcesSucceeded.push('cbhours');
          }
        }
      };

      if (!cleanUser) {
        return mergeMultiSourceTelemetry({
          username: cleanUser,
          nowMs,
          sourcesChecked,
          sourcesSucceeded,
          blockedSources,
        });
      }

      if (mode === 'fast') {
        await Promise.all([
          runChaturfier(),
          runCbexplorerOpportunistic(),
          runCbhoursOpportunistic(),
        ]);
        // Automatically verify via WebCamStats & Statbate when Chaturfier has no recent segments
        if ((chResult?.sessions.length ?? 0) === 0) {
          await Promise.all([runWebCamStats(), runStatbate()]);
        }
      } else {
        await Promise.all([
          runChaturfier(),
          runWebCamStats(),
          runStatbate(),
          runCbexplorerOpportunistic(),
          runCbhoursOpportunistic(),
        ]);
      }

      const mergedTelemetry = mergeMultiSourceTelemetry({
        username: cleanUser,
        nowMs,
        sourcesChecked,
        sourcesSucceeded,
        blockedSources,
        chaturfier: chResult,
        cbexplorer: cbResult,
        webcamstats: wcsResult,
        statbate: sbResult,
        cbhours: cbhResult,
      });
      if (mode === 'full' || sourcesSucceeded.length === 0 || blockedSources.length > 0) {
        diagLog.info('activity', 'Multi-source activity sync completed', {
          username: cleanUser,
          mode,
          sourcesChecked,
          sourcesSucceeded,
          blockedSources,
        });
      }
      return mergedTelemetry;
    }
  );
}

app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setAudioMuted(true);
    contents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });
  }
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const allowShow = shouldShowWindowOnSecondInstance(commandLine);
    const flags = sanitizeBootFlags(commandLine);
    diagLog.info(
      'app',
      allowShow
        ? 'Second instance requested window focus'
        : 'Suppressed window show on silent boot second instance',
      { flags, allowShow, uptimeSec: Math.round(os.uptime()) }
    );
    if (!allowShow) return;

    if (trayManager) {
      trayManager.showMainWindow('second-instance');
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    diagLog.init();
    process.on('uncaughtException', (err) => {
      diagLog.error('main', 'Uncaught exception', {
        message: err?.message,
        stack: err?.stack,
      });
    });
    process.on('unhandledRejection', (reason) => {
      diagLog.error(
        'main',
        'Unhandled rejection',
        reason instanceof Error ? { message: reason.message, stack: reason.stack } : { reason: String(reason) }
      );
    });
    app.on('child-process-gone', (_event, details) => {
      diagLog.error('main', 'Child process gone', details);
      if (isGpuChildProcessCrash(details)) {
        gpuProcessDegraded = true;
        sendToMainWindow('app:gpuDegraded', true);
      }
    });

    registerMediaProtocol();
    registerIpcHandlers();
    const initialData = storageService ? await storageService.load() : null;
    if (storageService && initialData) {
      const expiredUsers = storageService.consumeExpiredTrashUsernames();
      if (expiredUsers.length > 0) {
        const vaultRoot = resolveVaultRoot(initialData.settings?.dvr?.vaultFolder);
        for (const uname of expiredUsers) {
          void deleteModelVaultFolder(uname, vaultRoot);
        }
      }
    }
    startedSilentlyInTray = computeStartedSilentlyInTray(initialData);
    diagLog.info('app', 'App ready', {
      version: app.getVersion(),
      buildType: detectBuildType({
        portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
        portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
      }),
      osUptimeSec: Math.round(os.uptime()),
      bootFlags: sanitizeBootFlags(process.argv),
      startedSilentlyInTray,
      launchOnStartup: Boolean(initialData?.settings?.tray?.launchOnStartup),
      startMinimizedInTray: Boolean(initialData?.settings?.tray?.startMinimizedInTray),
      minimizeToTray: Boolean(initialData?.settings?.tray?.minimizeToTray),
      closeToTray: Boolean(initialData?.settings?.tray?.closeToTray),
    });
    if (initialData) {
      await initBackgroundManagers(initialData);
    }
    telemetryManager.init({
      trackedModels: (initialData?.models ?? [])
        .filter((m) => !m.deletedAt)
        .map((m) => m.username),
    });
    createWindow();

    if (initialData?.settings?.autoCheckUpdates !== false) {
      const updateTimer = setTimeout(() => {
        void checkGitHubForUpdates(false).then((res) => {
          sendToMainWindow('app:updateStatusChanged', res);
        });
      }, 8000);
      updateTimer.unref?.();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else {
        trayManager?.showMainWindow();
      }
    });
  });
}

app.on('before-quit', (event) => {
  diagLog.info('app', 'App before-quit', { activeDvr: dvrManager?.getActiveCount() ?? 0 });
  saveWindowState(true);
  dvrManager?.stopTimers();
  snapshotManager?.stop();
  externalVodProxy.close();
  vodDownloadManager?.stopAll();
  const needsDvrFinalize = Boolean(dvrManager && dvrManager.getActiveCount() > 0);
  const needsTelemetryFlush = telemetryManager.shouldFlushOnQuit();
  if ((needsDvrFinalize || needsTelemetryFlush) && !isFinalizingQuit) {
    event.preventDefault();
    isFinalizingQuit = true;
    trayManager?.setQuitting(true);
    void Promise.allSettled([
      needsDvrFinalize && dvrManager ? dvrManager.stopAllAndFinalize(5_500) : Promise.resolve(),
      needsTelemetryFlush ? telemetryManager.flushSessionEnd(2_000) : Promise.resolve(),
    ]).finally(async () => {
      await diagLog.flushNow();
      proxyModule?.dispose();
      liveHlsRelay.dispose();
      trayManager?.destroy();
      app.quit();
    });
    return;
  }
  telemetryManager.stopTimers();
  void diagLog.flushNow();
  proxyModule?.dispose();
  liveHlsRelay.dispose();
  trayManager?.setQuitting(true);
  trayManager?.destroy();
});

app.on('window-all-closed', () => {
  // Keep alive in Windows System Tray unless explicitly quit from Tray menu
  if (trayManager && !trayManager.isAppQuitting() && trayManager.getTraySettings().closeToTray) {
    return;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
