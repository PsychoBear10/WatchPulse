import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import { diagLog } from './diagnosticLogger';
import { DvrStatusSnapshot, TraySettings } from './types';

function resolveTrayIcon(): Electron.NativeImage {
  const resPath = process.resourcesPath || '';
  const candidates = [
    path.join(resPath, 'app.asar.unpacked', 'build', 'icon.png'),
    path.join(resPath, 'app.asar.unpacked', 'build', 'icon.ico'),
    path.join(resPath, 'build', 'icon.png'),
    path.join(resPath, 'build', 'icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.png'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'dist', 'icon.png'),
  ];
  for (const p of candidates) {
    if (p && fsSync.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) {
        return img.resize({ width: 16, height: 16 });
      }
    }
  }
  return nativeImage.createEmpty();
}

export class TrayManager {
  private tray: Tray | null = null;
  private isQuitting = false;
  private traySettings: TraySettings = {
    minimizeToTray: true,
    closeToTray: true,
    launchOnStartup: true,
    startMinimizedInTray: true,
  };
  private startupSyncedOnce = false;
  private liveCount = 0;
  private activeDvrStatus: DvrStatusSnapshot | null = null;

  private getMainWindow: () => BrowserWindow | null;
  private onOpenVault: () => void;
  private onToggleDvrPause: () => void;
  private onStopRecording: (username: string) => void;
  private onExplicitQuit: () => void;

  constructor(opts: {
    getMainWindow: () => BrowserWindow | null;
    onOpenVault: () => void;
    onToggleDvrPause: () => void;
    onStopRecording: (username: string) => void;
    onExplicitQuit: () => void;
  }) {
    this.getMainWindow = opts.getMainWindow;
    this.onOpenVault = opts.onOpenVault;
    this.onToggleDvrPause = opts.onToggleDvrPause;
    this.onStopRecording = opts.onStopRecording;
    this.onExplicitQuit = opts.onExplicitQuit;
  }

  init(): void {
    if (this.tray) return;
    const icon = resolveTrayIcon();
    this.tray = new Tray(icon);
    this.tray.setToolTip('WatchPulse — Background Monitor');
    this.tray.on('click', () => this.showMainWindow('tray-click'));
    this.tray.on('double-click', () => this.showMainWindow('tray-double-click'));
    this.rebuildMenu();
    if (!this.startupSyncedOnce) {
      this.startupSyncedOnce = true;
      this.applyStartupSettings(this.traySettings);
    }
  }

  destroy(): void {
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }

  setQuitting(val: boolean): void {
    this.isQuitting = val;
  }

  isAppQuitting(): boolean {
    return this.isQuitting;
  }

  updateTraySettings(settings: TraySettings): void {
    const prevStartup = this.traySettings.launchOnStartup;
    const prevBootHidden = this.traySettings.startMinimizedInTray;
    this.traySettings = { ...settings };

    if (
      !this.startupSyncedOnce ||
      prevStartup !== settings.launchOnStartup ||
      prevBootHidden !== settings.startMinimizedInTray
    ) {
      this.startupSyncedOnce = true;
      this.applyStartupSettings(settings);
    }
  }

  getTraySettings(): TraySettings {
    return this.traySettings;
  }

  applyStartupSettings(settings: TraySettings): void {
    // Only register Electron login item in packaged production or standard Windows exe
    if (process.platform !== 'win32' && process.platform !== 'darwin') return;
    const isDev = process.env.NODE_ENV === 'development';
    if (isDev) return;
    try {
      const exePath = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe');
      const openAtLogin = Boolean(settings.launchOnStartup);
      const startSilent = Boolean(openAtLogin && settings.startMinimizedInTray);
      const bootArgs = startSilent ? ['--tray-boot'] : [];

      if (process.platform === 'win32') {
        // Clear any legacy/unnamed (`electron.app.Electron`) or older Run entries across both empty and --tray-boot args
        const argVariants: string[][] = [[], ['--tray-boot']];
        const staleNames: Array<string | undefined> = [
          undefined,
          'electron.app.Electron',
          'electron.app.WatchPulse',
          'WatchPulse',
        ];
        for (const entryName of staleNames) {
          for (const entryArgs of argVariants) {
            app.setLoginItemSettings({
              openAtLogin: false,
              ...(entryName ? { name: entryName } : {}),
              path: exePath,
              args: entryArgs,
            });
          }
        }
      }

      app.setLoginItemSettings({
        openAtLogin,
        openAsHidden: startSilent,
        name: 'WatchPulse',
        path: exePath,
        args: bootArgs,
      });

      const verifyDefault = app.getLoginItemSettings({ path: exePath, args: bootArgs });
      diagLog.info('tray', 'Applied startup login item settings', {
        openAtLogin,
        startSilent,
        bootArgs,
        executableWillLaunchAtLogin: verifyDefault.executableWillLaunchAtLogin,
        openAsHidden: verifyDefault.openAsHidden,
      });
    } catch (err) {
      diagLog.error('tray', 'Failed to update startup login setting', {
        error: err instanceof Error ? err.message : String(err),
      });
      console.error('[WatchPulse] Failed to update startup login setting:', err);
    }
  }

  updateStatus(liveCount: number, dvrStatus: DvrStatusSnapshot): void {
    this.liveCount = liveCount;
    this.activeDvrStatus = dvrStatus;
    if (this.tray) {
      const recCount = dvrStatus.active.length;
      const tip =
        recCount > 0
          ? `WatchPulse · ${liveCount} Live · ● REC (${recCount})`
          : `WatchPulse · ${liveCount} Live · Standby`;
      this.tray.setToolTip(tip);
      this.rebuildMenu();
    }
  }

  hideToTray(reason = 'action'): void {
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (process.platform === 'win32') {
      win.setSkipTaskbar(true);
    }
    win.hide();
    diagLog.info('tray', 'Hid main window to System Tray', { reason });
  }

  showMainWindow(reason = 'action'): void {
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (process.platform === 'win32') {
      win.setSkipTaskbar(false);
    }
    if (win.isMinimized()) {
      win.restore();
    }
    win.show();
    win.focus();
    diagLog.info('tray', 'Showed main window from System Tray', { reason });
  }

  private rebuildMenu(): void {
    if (!this.tray) return;
    const activeRecs = this.activeDvrStatus?.active ?? [];
    const isPaused = Boolean(this.activeDvrStatus?.pausedManually);

    const activeSubmenu: Electron.MenuItemConstructorOptions[] =
      activeRecs.length > 0
        ? activeRecs.map((rec) => ({
            label: `● @${rec.username} (${Math.floor(rec.durationSec / 60)}m · ${(rec.bytesWritten / (1024 * 1024)).toFixed(0)} MB) — Stop`,
            click: () => this.onStopRecording(rec.username),
          }))
        : [{ label: 'No active recordings', enabled: false }];

    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: 'Open WatchPulse',
        click: () => this.showMainWindow('tray-menu'),
      },
      { type: 'separator' },
      {
        label: `Live: ${this.liveCount} · Recording: ${activeRecs.length}`,
        enabled: false,
      },
      {
        label: 'Active Recordings',
        submenu: activeSubmenu,
      },
      {
        label: isPaused ? 'Resume Auto-DVR' : 'Pause Auto-DVR',
        click: () => this.onToggleDvrPause(),
      },
      {
        label: 'Open Vault Folder',
        click: () => this.onOpenVault(),
      },
      { type: 'separator' },
      {
        label: 'Quit WatchPulse',
        click: () => this.onExplicitQuit(),
      },
    ];

    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }
}
