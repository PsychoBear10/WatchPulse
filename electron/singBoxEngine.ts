import { ChildProcess, execFile, spawn } from 'node:child_process';
import { app, net } from 'electron';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as netSocket from 'node:net';
import * as path from 'node:path';
import { diagLog } from './diagnosticLogger';
import {
  buildSingBoxMultiRouteConfig,
  selectHiddifyCoreWindowsAsset,
  selectSingBoxWindowsAsset,
  SingBoxRouteEntry,
} from './singBoxConfigHelpers';
import type { SingBoxEngineState } from './types';

export interface SingBoxStatusInfo {
  state: SingBoxEngineState;
  version?: string;
  binaryPath?: string;
  error?: string;
  supportsPsiphon: boolean;
  activeRouteCount: number;
}

interface BinaryCapabilities {
  runSubcmd: 'srun' | 'run';
  supportsCheck: boolean;
  supportsPsiphon: boolean;
}

export class SingBoxEngine {
  private proc: ChildProcess | null = null;
  private state: SingBoxEngineState = 'not_installed';
  private version: string | undefined;
  private binaryPath: string | undefined;
  private capabilities: BinaryCapabilities = {
    runSubcmd: 'run',
    supportsCheck: true,
    supportsPsiphon: false,
  };
  private lastError: string | undefined;
  private customPath: string | undefined;
  private routes = new Map<string, SingBoxRouteEntry>();
  private installPromise: Promise<boolean> | null = null;
  private psiphonUpgradeAttempted = false;
  private syncLock: Promise<void> = Promise.resolve();
  private lastConfigJson = '';
  private lastConfigPath = '';
  private configFileName = 'active-config.json';
  private isStopping = false;
  private isDisposed = false;
  private crashTimestampsMs: number[] = [];
  private static orphanSweepRan = false;
  private onStatusChanged: ((info: SingBoxStatusInfo) => void) | null = null;

  constructor(opts?: {
    onStatusChanged?: (info: SingBoxStatusInfo) => void;
    configFileName?: string;
  }) {
    this.onStatusChanged = opts?.onStatusChanged ?? null;
    this.configFileName = opts?.configFileName?.trim() || 'active-config.json';
    this.detectExistingBinary();
  }

  private getDefaultBinDir(): string {
    return path.join(app.getPath('userData'), 'bin');
  }

  private getDefaultConfigDir(): string {
    return path.join(app.getPath('userData'), 'singbox');
  }

  getPsiphonDataDir(zoneKey: string): string {
    return path.join(
      this.getDefaultConfigDir(),
      `psiphon_${zoneKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    );
  }

  setCustomPath(customPath?: string): void {
    const clean = customPath?.trim() || undefined;
    if (clean === this.customPath) return;
    this.customPath = clean;
    this.detectExistingBinary();
  }

  detectExistingBinary(): string | undefined {
    const binDir = this.getDefaultBinDir();
    const resBinDir = process.resourcesPath ? path.join(process.resourcesPath, 'bin') : undefined;
    const exeNames =
      process.platform === 'win32'
        ? ['HiddifyCore.exe', 'HiddifyCli.exe', 'hiddify-core.exe', 'sing-box.exe']
        : ['HiddifyCore', 'HiddifyCli', 'hiddify-core', 'sing-box'];

    const candidates: string[] = [];
    if (this.customPath) candidates.push(this.customPath);
    if (resBinDir) {
      for (const n of exeNames) candidates.push(path.join(resBinDir, n));
    }
    for (const n of exeNames) candidates.push(path.join(binDir, n));

    for (const candidate of candidates) {
      if (fsSync.existsSync(candidate)) {
        const changed = this.binaryPath !== candidate;
        this.binaryPath = candidate;
        if (changed) {
          this.version = undefined;
          const isHiddify = /hiddify/i.test(path.basename(candidate));
          this.capabilities = {
            runSubcmd: isHiddify ? 'srun' : 'run',
            supportsCheck: !isHiddify,
            supportsPsiphon: isHiddify,
          };
        }
        if (this.state === 'not_installed' || this.state === 'error') {
          this.state = this.proc ? 'running' : 'ready';
          this.lastError = undefined;
        }
        return candidate;
      }
    }

    this.binaryPath = undefined;
    if (this.state !== 'downloading') {
      this.state = 'not_installed';
    }
    return undefined;
  }

  getStatus(): SingBoxStatusInfo {
    return {
      state: this.state,
      version: this.version,
      binaryPath: this.binaryPath,
      error: this.lastError,
      supportsPsiphon: this.capabilities.supportsPsiphon,
      activeRouteCount: this.routes.size,
    };
  }

  private emit(): void {
    this.onStatusChanged?.(this.getStatus());
  }

  async ensureInstalled(preferPsiphon = true): Promise<boolean> {
    if (!SingBoxEngine.orphanSweepRan) {
      SingBoxEngine.orphanSweepRan = true;
      void this.cleanupOrphanedCoreProcesses();
    }
    const existing = this.detectExistingBinary();
    if (existing) {
      if (!this.version) {
        const metaOk = await this.probeBinaryMeta(existing);
        if (!metaOk && existing === path.join(this.getDefaultBinDir(), path.basename(existing))) {
          // Broken / missing sidecar DLLs from partial copy — clean up and re-install
          await fs.unlink(existing).catch(() => {});
          this.binaryPath = undefined;
          this.version = undefined;
        }
      }
      if (this.binaryPath) {
        if (
          preferPsiphon &&
          !this.capabilities.supportsPsiphon &&
          !this.psiphonUpgradeAttempted &&
          !this.customPath &&
          process.platform === 'win32'
        ) {
          this.psiphonUpgradeAttempted = true;
          const upgraded = await this.downloadPreferredBinary(true);
          if (upgraded) {
            return true;
          }
          this.detectExistingBinary();
          if (this.binaryPath) {
            this.state = this.proc ? 'running' : 'ready';
            this.emit();
            return true;
          }
        }
        this.emit();
        return true;
      }
    }
    if (this.installPromise) {
      return this.installPromise;
    }

    this.installPromise = this.downloadPreferredBinary(false)
      .finally(() => {
        this.installPromise = null;
      });
    return this.installPromise;
  }

  private async probeBinaryMeta(binPath: string): Promise<boolean> {
    const [verOut, helpOut] = await Promise.all([
      new Promise<string>((resolve) => {
        execFile(binPath, ['version'], { windowsHide: true, timeout: 5000 }, (_err, stdout, stderr) => {
          resolve(`${stdout || ''}\n${stderr || ''}`);
        });
      }),
      new Promise<string>((resolve) => {
        execFile(binPath, ['--help'], { windowsHide: true, timeout: 5000 }, (_err, stdout, stderr) => {
          resolve(`${stdout || ''}\n${stderr || ''}`);
        });
      }),
    ]);

    if (!verOut.trim() && !helpOut.trim()) {
      return false;
    }

    const verMatch =
      /(?:sing-box|hiddify(?:-core|cli)?)\s+version\s+([^\s\r\n]+)/i.exec(verOut) ||
      /v?(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)/i.exec(verOut);
    this.version = verMatch?.[1] || 'installed';

    const hasSrun = /^\s+srun(?:\s|$)/m.test(helpOut);
    const isHiddify = /hiddify/i.test(path.basename(binPath)) || /hiddify/i.test(`${verOut}\n${helpOut}`);
    const hasCheck = !isHiddify && /^\s+check(?:\s|$)/m.test(helpOut);

    this.capabilities = {
      runSubcmd: hasSrun ? 'srun' : 'run',
      supportsCheck: hasCheck,
      supportsPsiphon: isHiddify || hasSrun,
    };
    return true;
  }

  private async downloadPreferredBinary(hiddifyOnly = false): Promise<boolean> {
    if (process.platform !== 'win32') {
      this.state = 'error';
      this.lastError = 'Automatic VPN engine download currently targets Windows x64.';
      this.emit();
      return false;
    }

    this.state = 'downloading';
    this.lastError = undefined;
    this.emit();

    const binDir = this.getDefaultBinDir();
    await fs.mkdir(binDir, { recursive: true });

    // Primary: Open-source Hiddify Core (HiddifyCore.exe + DLLs — sing-box + built-in Psiphon outbounds)
    const installedHiddify = await this.tryDownloadFromGitHubRepo(
      'https://api.github.com/repos/hiddify/hiddify-core/releases/latest',
      (assets) => selectHiddifyCoreWindowsAsset(assets),
      ['HiddifyCore.exe', 'HiddifyCli.exe', 'hiddify-core.exe'],
      path.join(binDir, 'HiddifyCore.exe'),
      'hiddify-core'
    );
    if (installedHiddify) {
      return true;
    }
    if (hiddifyOnly) {
      return false;
    }

    // Fallback: Official SagerNet sing-box (VLESS/Trojan/Shadowsocks/WireGuard without Psiphon)
    const installedSingBox = await this.tryDownloadFromGitHubRepo(
      'https://api.github.com/repos/SagerNet/sing-box/releases/latest',
      (assets) => {
        const picked = selectSingBoxWindowsAsset(assets);
        return picked ? { ...picked, archiveType: 'zip' as const } : null;
      },
      ['sing-box.exe'],
      path.join(binDir, 'sing-box.exe'),
      'sing-box'
    );
    if (installedSingBox) {
      return true;
    }

    this.state = 'error';
    this.lastError =
      this.lastError || 'Could not download HiddifyCli.exe or sing-box.exe from GitHub.';
    this.emit();
    return false;
  }

  private async tryDownloadFromGitHubRepo(
    apiUrl: string,
    pickAsset: (
      assets: Array<{ name?: unknown; browser_download_url?: unknown }>
    ) => { name: string; downloadUrl: string; archiveType: 'zip' | 'tar.gz' } | null,
    targetExeNames: string[],
    destExePath: string,
    logLabel: string
  ): Promise<boolean> {
    const binDir = path.dirname(destExePath);
    const stamp = Date.now();
    let tempArchive = '';
    const extractDir = path.join(binDir, `extract_${stamp}`);

    try {
      const ac = new AbortController();
      const metaTimer = setTimeout(() => ac.abort(), 15_000);
      const apiRes = await net
        .fetch(apiUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'WatchPulse-VPN-Engine-Updater',
          },
          signal: ac.signal,
        })
        .finally(() => clearTimeout(metaTimer));

      if (!apiRes.ok) {
        this.lastError = `${logLabel} GitHub API HTTP ${apiRes.status}`;
        return false;
      }

      const rel = (await apiRes.json()) as {
        tag_name?: string;
        assets?: Array<{ name?: unknown; browser_download_url?: unknown }>;
      };
      const picked = pickAsset(rel.assets ?? []);
      if (!picked) {
        this.lastError = `No matching Windows x64 archive in ${logLabel} release.`;
        return false;
      }

      tempArchive = path.join(
        binDir,
        `${logLabel}_${stamp}.${picked.archiveType === 'tar.gz' ? 'tar.gz' : 'zip'}`
      );
      const dlAc = new AbortController();
      const dlTimer = setTimeout(() => dlAc.abort(), 75_000);
      const zipRes = await net
        .fetch(picked.downloadUrl, {
          headers: { 'User-Agent': 'WatchPulse-VPN-Engine-Updater' },
          redirect: 'follow',
          signal: dlAc.signal,
        })
        .finally(() => clearTimeout(dlTimer));

      if (!zipRes.ok) {
        this.lastError = `${logLabel} download failed (HTTP ${zipRes.status})`;
        return false;
      }

      const arrBuf = await zipRes.arrayBuffer();
      await fs.writeFile(tempArchive, Buffer.from(arrBuf));
      await fs.mkdir(extractDir, { recursive: true });

      if (picked.archiveType === 'tar.gz') {
        await new Promise<void>((resolve, reject) => {
          execFile(
            'tar.exe',
            ['-xzf', tempArchive, '-C', extractDir],
            { windowsHide: true, timeout: 45_000 },
            (err) => (err ? reject(err) : resolve())
          );
        });
      } else {
        await new Promise<void>((resolve, reject) => {
          execFile(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `Expand-Archive -LiteralPath '${tempArchive.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
            ],
            { windowsHide: true, timeout: 45_000 },
            (err) => (err ? reject(err) : resolve())
          );
        });
      }

      const foundExe = await this.findAnyExeRecursive(extractDir, targetExeNames);
      if (!foundExe) {
        this.lastError = `Expected executable missing inside ${picked.name}.`;
        return false;
      }

      await this.stopProcess();
      this.lastConfigJson = '';
      await fs.copyFile(foundExe, destExePath);
      // Copy sidecar DLLs (e.g. hiddify-core.dll, libcronet.dll) required by HiddifyCore.exe
      const exeSourceDir = path.dirname(foundExe);
      const siblingFiles = await fs.readdir(exeSourceDir, { withFileTypes: true }).catch(() => []);
      for (const sibling of siblingFiles) {
        if (sibling.isFile() && /\.dll$/i.test(sibling.name)) {
          await fs.copyFile(path.join(exeSourceDir, sibling.name), path.join(binDir, sibling.name));
        }
      }

      const metaOk = await this.probeBinaryMeta(destExePath);
      if (!metaOk) {
        await fs.unlink(destExePath).catch(() => {});
        this.lastError = `${path.basename(destExePath)} failed startup verification (missing runtime DLL).`;
        return false;
      }
      this.binaryPath = destExePath;
      if (!this.version || this.version === 'installed') {
        this.version = rel.tag_name?.replace(/^v/i, '') || 'installed';
      }
      this.state = 'ready';
      this.lastError = undefined;
      diagLog.info('sing-box', `Installed ${logLabel} binary`, {
        version: this.version,
        path: destExePath,
        supportsPsiphon: this.capabilities.supportsPsiphon,
      });
      this.emit();
      return true;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : `Failed to install ${logLabel}`;
      diagLog.warn('sing-box', `${logLabel} auto-install failed`, { error: this.lastError });
      return false;
    } finally {
      if (tempArchive) await fs.unlink(tempArchive).catch(() => {});
      await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async findAnyExeRecursive(
    dir: string,
    targetNames: string[]
  ): Promise<string | null> {
    const wanted = new Set(targetNames.map((n) => n.toLowerCase()));
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isFile() && wanted.has(ent.name.toLowerCase())) {
        return full;
      }
      if (ent.isDirectory()) {
        const nested = await this.findAnyExeRecursive(full, targetNames);
        if (nested) return nested;
      }
    }
    return null;
  }

  private async checkConfigValid(cfgObj: Record<string, unknown>): Promise<boolean> {
    if (!this.binaryPath || !this.capabilities.supportsCheck) return true;
    const cfgDir = this.getDefaultConfigDir();
    await fs.mkdir(cfgDir, { recursive: true });
    const tempPath = path.join(
      cfgDir,
      `check_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.json`
    );
    try {
      await fs.writeFile(tempPath, JSON.stringify(cfgObj), 'utf8');
      return await new Promise<boolean>((resolve) => {
        execFile(
          this.binaryPath!,
          ['check', '-c', tempPath],
          { windowsHide: true, timeout: 5000 },
          (err) => resolve(!err)
        );
      });
    } finally {
      await fs.unlink(tempPath).catch(() => {});
    }
  }

  /**
   * Filters a route list using binary bisection (`check -c`) so 1 malformed community
   * node never crashes an entire probe batch.
   */
  async filterValidRoutes(routes: SingBoxRouteEntry[]): Promise<SingBoxRouteEntry[]> {
    const filteredByCap = routes.filter((r) => {
      if (r.outbound?.type === 'psiphon' && !this.capabilities.supportsPsiphon) {
        return false;
      }
      return true;
    });
    if (filteredByCap.length === 0 || !this.capabilities.supportsCheck) {
      return filteredByCap;
    }

    const wholeOk = await this.checkConfigValid(buildSingBoxMultiRouteConfig(filteredByCap));
    if (wholeOk) return filteredByCap;

    if (filteredByCap.length === 1) {
      return [];
    }

    const mid = Math.floor(filteredByCap.length / 2);
    const [leftValid, rightValid] = await Promise.all([
      this.filterValidRoutes(filteredByCap.slice(0, mid)),
      this.filterValidRoutes(filteredByCap.slice(mid)),
    ]);
    return [...leftValid, ...rightValid];
  }

  async setRoutes(entries: SingBoxRouteEntry[]): Promise<boolean> {
    const op = this.syncLock.then(() => this.applyRoutes(entries));
    this.syncLock = op.then(
      () => undefined,
      () => undefined
    );
    return op;
  }

  async upsertRoutes(upserts: SingBoxRouteEntry[], removeTags: string[] = []): Promise<boolean> {
    const op = this.syncLock.then(async () => {
      const nextMap = new Map(this.routes);
      for (const rem of removeTags) {
        nextMap.delete(rem);
      }
      for (const u of upserts) {
        nextMap.set(u.inboundTag, u);
      }
      return this.applyRoutes(Array.from(nextMap.values()));
    });
    this.syncLock = op.then(
      () => undefined,
      () => undefined
    );
    return op;
  }

  private async applyRoutes(rawEntries: SingBoxRouteEntry[]): Promise<boolean> {
    this.routes.clear();

    if (rawEntries.length === 0) {
      await this.stopProcess();
      this.lastConfigJson = '';
      if (this.binaryPath) {
        this.state = 'ready';
      }
      this.emit();
      return true;
    }

    const okBin = await this.ensureInstalled();
    if (!okBin || !this.binaryPath) {
      return false;
    }

    // Ensure Psiphon data directories exist ahead of spawn
    for (const r of rawEntries) {
      if (r.outbound?.type === 'psiphon' && typeof r.outbound.data_directory === 'string') {
        await fs.mkdir(r.outbound.data_directory, { recursive: true }).catch(() => {});
      }
    }

    const entries = await this.filterValidRoutes(rawEntries);
    for (const e of entries) {
      this.routes.set(e.inboundTag, e);
    }

    if (entries.length === 0) {
      diagLog.warn('sing-box', 'All candidate routes filtered out', {
        rawCount: rawEntries.length,
        supportsCheck: this.capabilities.supportsCheck,
        supportsPsiphon: this.capabilities.supportsPsiphon,
      });
      await this.stopProcess();
      this.lastConfigJson = '';
      if (this.binaryPath) this.state = 'ready';
      this.emit();
      return false;
    }

    const cfgObj = buildSingBoxMultiRouteConfig(entries);
    const cfgJson = JSON.stringify(cfgObj, null, 2);
    if (cfgJson === this.lastConfigJson && this.proc && this.proc.exitCode === null) {
      this.state = 'running';
      this.emit();
      return true;
    }

    const cfgDir = this.getDefaultConfigDir();
    await fs.mkdir(cfgDir, { recursive: true });
    const cfgPath = path.join(cfgDir, this.configFileName);
    await fs.writeFile(cfgPath, cfgJson, 'utf8');

    await this.stopProcess();
    let spawned = await this.spawnCoreProcess(
      this.binaryPath,
      cfgPath,
      entries.map((e) => e.listenPort)
    );
    if (!spawned && !this.capabilities.supportsCheck && entries.some((e) => e.inboundTag.startsWith('probe_'))) {
      // Fall back to persistent non-probe routes so 1 malformed community probe never breaks active Psiphon zones
      const safeEntries = entries.filter((e) => !e.inboundTag.startsWith('probe_'));
      this.routes.clear();
      for (const e of safeEntries) {
        this.routes.set(e.inboundTag, e);
      }
      if (safeEntries.length > 0) {
        const safeObj = buildSingBoxMultiRouteConfig(safeEntries);
        const safeJson = JSON.stringify(safeObj, null, 2);
        await fs.writeFile(cfgPath, safeJson, 'utf8');
        spawned = await this.spawnCoreProcess(
          this.binaryPath,
          cfgPath,
          safeEntries.map((e) => e.listenPort)
        );
        if (spawned) {
          this.lastConfigJson = safeJson;
        }
        return false;
      }
      return false;
    }
    if (spawned) {
      this.lastConfigJson = cfgJson;
    }
    return spawned;
  }

  private async cleanupOrphanedCoreProcesses(): Promise<void> {
    if (process.platform !== 'win32') return;
    const binDir = this.getDefaultBinDir().replace(/'/g, "''");
    try {
      await new Promise<void>((resolve) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${binDir}', [System.StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
          ],
          { windowsHide: true, timeout: 4000 },
          () => resolve()
        );
      });
    } catch {
      // non-fatal orphan sweep
    }
  }

  private killPidTreeWindows(pid?: number): void {
    if (process.platform !== 'win32' || !pid || pid <= 0) return;
    try {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 3000,
      });
    } catch {
      // ignore taskkill error
    }
  }

  private async spawnCoreProcess(
    binPath: string,
    cfgPath: string,
    portsToWait: number[]
  ): Promise<boolean> {
    let stderrTail = '';
    this.isStopping = false;
    this.lastConfigPath = cfgPath;
    const args = [this.capabilities.runSubcmd, '-c', cfgPath];
    const child = spawn(binPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    this.proc = child;
    this.state = 'running';
    this.lastError = undefined;

    child.stderr?.on('data', (buf: Buffer) => {
      stderrTail = (stderrTail + buf.toString('utf8')).slice(-2048);
    });

    child.once('exit', (code) => {
      if (this.proc === child) {
        this.proc = null;
        if (
          !this.isStopping &&
          !this.isDisposed &&
          this.routes.size > 0 &&
          code !== 0 &&
          code !== null
        ) {
          this.state = 'error';
          this.lastError =
            stderrTail.trim().split(/\r?\n/).slice(-2).join(' | ') || `Exited (${code})`;
          diagLog.warn('sing-box', 'Core process exited unexpectedly', {
            config: this.configFileName,
            code,
            error: this.lastError,
          });
          this.emit();

          // Bounded self-heal auto-restart (max 3 times per 60s) on persistent engine crash
          const now = Date.now();
          this.crashTimestampsMs = this.crashTimestampsMs.filter((t) => now - t < 60_000);
          if (
            this.crashTimestampsMs.length < 3 &&
            this.configFileName === 'active-config.json' &&
            this.lastConfigPath
          ) {
            this.crashTimestampsMs.push(now);
            const ports = Array.from(this.routes.values()).map((r) => r.listenPort);
            this.syncLock = this.syncLock.then(async () => {
              if (this.isDisposed || this.isStopping || this.routes.size === 0 || this.proc) {
                return;
              }
              diagLog.info('sing-box', 'Auto-restarting persistent core after unexpected exit', {
                attemptInWindow: this.crashTimestampsMs.length,
                routeCount: this.routes.size,
              });
              await this.spawnCoreProcess(binPath, this.lastConfigPath, ports);
            });
          }
        } else if (this.binaryPath && this.state !== 'downloading') {
          this.state = 'ready';
          this.emit();
        }
      }
    });

    const firstPort = portsToWait[0];
    if (firstPort) {
      const bound = await this.waitForLocalPort(firstPort, 3000, child);
      if (!bound && child.exitCode !== null) {
        this.lastError =
          stderrTail.trim().split(/\r?\n/).slice(-2).join(' | ') ||
          'Engine exited before binding local port';
        this.state = 'error';
        this.emit();
        return false;
      }
    }
    this.emit();
    return true;
  }

  private waitForLocalPort(port: number, timeoutMs: number, child: ChildProcess): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
      const tryConnect = () => {
        if (child.exitCode !== null || Date.now() >= deadline) {
          resolve(false);
          return;
        }
        const sock = netSocket.createConnection({ host: '127.0.0.1', port });
        sock.once('connect', () => {
          sock.destroy();
          resolve(true);
        });
        sock.once('error', () => {
          sock.destroy();
          setTimeout(tryConnect, 80);
        });
      };
      tryConnect();
    });
  }

  private async stopProcess(): Promise<void> {
    const cur = this.proc;
    this.isStopping = true;
    if (!cur) return;
    this.proc = null;
    if (cur.exitCode !== null || cur.signalCode !== null) return;

    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        try {
          cur.kill('SIGKILL');
        } catch {
          // ignore
        }
        this.killPidTreeWindows(cur.pid);
        resolve();
      }, 1200);
      cur.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      try {
        cur.kill('SIGTERM');
      } catch {
        clearTimeout(t);
        this.killPidTreeWindows(cur.pid);
        resolve();
      }
    });
  }

  dispose(): void {
    this.isDisposed = true;
    this.isStopping = true;
    this.routes.clear();
    if (this.proc) {
      const pid = this.proc.pid;
      try {
        this.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      this.killPidTreeWindows(pid);
      this.proc = null;
    }
  }
}

export async function detectListeningLocalVpnPorts(
  ports = [1080, 10808, 10809, 2080, 7890, 7897, 9050, 40000]
): Promise<Array<{ port: number; url: string; hint: string }>> {
  const hints: Record<number, string> = {
    1080: 'Local SOCKS5 (Psiphon / Generic)',
    10808: 'v2rayN / Xray SOCKS5',
    10809: 'v2rayN / Xray HTTP',
    2080: 'NekoBox / sing-box Local',
    7890: 'Clash / Mihomo Mixed',
    7897: 'Clash Verge Rev',
    9050: 'Tor SOCKS5',
    40000: 'Cloudflare WARP Proxy',
  };

  const results = await Promise.all(
    ports.map(
      (port) =>
        new Promise<{ port: number; open: boolean }>((resolve) => {
          const sock = netSocket.createConnection({ host: '127.0.0.1', port });
          const t = setTimeout(() => {
            sock.destroy();
            resolve({ port, open: false });
          }, 260);
          sock.once('connect', () => {
            clearTimeout(t);
            sock.destroy();
            resolve({ port, open: true });
          });
          sock.once('error', () => {
            clearTimeout(t);
            sock.destroy();
            resolve({ port, open: false });
          });
        })
    )
  );

  return results
    .filter((r) => r.open)
    .map((r) => ({
      port: r.port,
      url: r.port === 10809 ? `http://127.0.0.1:${r.port}` : `socks5://127.0.0.1:${r.port}`,
      hint: hints[r.port] || `Local Port ${r.port}`,
    }));
}
