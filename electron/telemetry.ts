import { app, net } from 'electron';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  FeatureUsageCounts,
  TELEMETRY_ENDPOINT_URL,
  TelemetryEventType,
  TelemetryFeatureId,
  buildTelemetryPayload,
  hashTrackedModels,
  sanitizeTelemetryFeatures,
  sanitizeTrackedModels,
  shouldSendTelemetryPing,
} from './telemetryHelpers';

const TELEMETRY_STATE_FILE = 'watchpulse-telemetry.json';
const STARTUP_DELAY_MS = 20_000;
const HEARTBEAT_INTERVAL_MS = 60 * 60 * 1000; // Hourly heartbeat for accurate daily active hours
const PING_TIMEOUT_MS = 8_000;
const MIN_SESSION_END_MS = 60_000;

class TelemetryManager {
  private installId: string | null = null;
  private installIdPromise: Promise<string> | null = null;
  private startedAtMs = Date.now();
  private lastReportedAtMs = Date.now();
  private enabled = true;
  private modelCount = 0;
  private trackedModels: string[] = [];
  private trackedModelsHash: string = hashTrackedModels([]);
  private lastSyncedModelsHash: string | null = null;
  private featureCounts = new Map<TelemetryFeatureId, number>();
  private startupTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private initialized = false;
  private startupSent = false;
  private sessionEndSent = false;

  private isForceInDev(): boolean {
    return process.env.WATCHPULSE_TEST_TELEMETRY === '1';
  }

  private getStateFilePath(): string {
    return path.join(app.getPath('userData'), TELEMETRY_STATE_FILE);
  }

  private async ensureInstallId(): Promise<string> {
    if (this.installId) return this.installId;
    if (this.installIdPromise) return this.installIdPromise;

    this.installIdPromise = (async () => {
      const statePath = this.getStateFilePath();
      try {
        const raw = await fs.readFile(statePath, 'utf8');
        const parsed = JSON.parse(raw) as { installId?: unknown };
        if (
          typeof parsed.installId === 'string' &&
          /^[0-9a-f-]{16,64}$/i.test(parsed.installId.trim())
        ) {
          this.installId = parsed.installId.trim();
          return this.installId;
        }
      } catch {
        // First run or unreadable state file -> generate new anonymous UUID
      }

      const generated = crypto.randomUUID();
      this.installId = generated;
      try {
        await fs.mkdir(path.dirname(statePath), { recursive: true });
        await fs.writeFile(
          statePath,
          JSON.stringify({ installId: generated }, null, 2),
          'utf8'
        );
      } catch {
        // Never fail startup if telemetry state file write fails
      }
      return generated;
    })();

    return this.installIdPromise;
  }

  public init(options: {
    telemetryEnabled?: boolean;
    modelCount?: number;
    trackedModels?: Iterable<string>;
  }): void {
    const now = Date.now();
    this.startedAtMs = now;
    this.lastReportedAtMs = now;
    this.enabled = options.telemetryEnabled !== false;
    if (options.trackedModels !== undefined) {
      this.setTrackedModels(options.trackedModels);
    } else if (typeof options.modelCount === 'number' && Number.isFinite(options.modelCount)) {
      this.modelCount = Math.max(0, Math.round(options.modelCount));
    }
    this.initialized = true;
    void this.ensureInstallId();
    this.syncTimers();
  }

  public setEnabled(enabled: boolean): void {
    const next = enabled !== false;
    if (this.enabled === next) return;
    this.enabled = next;
    if (!next) {
      this.clearTimers();
    } else if (this.initialized) {
      this.syncTimers();
    }
  }

  public setModelCount(count: number): void {
    if (Number.isFinite(count) && count >= 0) {
      this.modelCount = Math.round(count);
    }
  }

  public setTrackedModels(models: Iterable<string>): void {
    const clean = sanitizeTrackedModels(models);
    this.trackedModels = clean;
    this.trackedModelsHash = hashTrackedModels(clean);
    this.modelCount = clean.length;
  }

  public markFeatureUsed(feature: string): void {
    const cleaned = sanitizeTelemetryFeatures([feature]);
    for (const f of cleaned) {
      this.featureCounts.set(f, (this.featureCounts.get(f) ?? 0) + 1);
    }
  }

  public stopTimers(): void {
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private canPing(): boolean {
    return shouldSendTelemetryPing({
      telemetryEnabled: this.enabled,
      isPackaged: app.isPackaged,
      forceInDev: this.isForceInDev(),
    });
  }

  private syncTimers(): void {
    this.clearTimers();
    if (!this.canPing()) return;

    if (!this.startupSent) {
      this.startupTimer = setTimeout(() => {
        this.startupTimer = null;
        if (!this.canPing() || this.startupSent) return;
        this.startupSent = true;
        void this.sendPing('startup', PING_TIMEOUT_MS);
      }, STARTUP_DELAY_MS);
      this.startupTimer.unref?.();
    }

    this.heartbeatTimer = setInterval(() => {
      if (!this.canPing()) {
        this.clearTimers();
        return;
      }
      void this.sendPing('heartbeat', PING_TIMEOUT_MS);
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  public shouldFlushOnQuit(): boolean {
    if (this.sessionEndSent || !this.canPing()) return false;
    return Date.now() - this.startedAtMs >= MIN_SESSION_END_MS;
  }

  public async flushSessionEnd(maxWaitMs = 2_000): Promise<void> {
    this.clearTimers();
    if (this.sessionEndSent || !this.canPing()) return;
    if (Date.now() - this.startedAtMs < MIN_SESSION_END_MS) return;

    this.sessionEndSent = true;
    await Promise.race([
      this.sendPing('session_end', maxWaitMs),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, maxWaitMs);
        timer.unref?.();
      }),
    ]).catch(() => {});
  }

  private snapshotPendingFeatureCounts(): FeatureUsageCounts {
    const out: FeatureUsageCounts = {};
    for (const [k, v] of this.featureCounts.entries()) {
      if (v > 0) out[k] = v;
    }
    return out;
  }

  private commitSentFeatureCounts(sent: FeatureUsageCounts): void {
    for (const [k, sentCount] of Object.entries(sent) as Array<[TelemetryFeatureId, number]>) {
      const current = this.featureCounts.get(k) ?? 0;
      const remaining = current - sentCount;
      if (remaining > 0) {
        this.featureCounts.set(k, remaining);
      } else {
        this.featureCounts.delete(k);
      }
    }
  }

  private async sendPing(
    event: TelemetryEventType,
    timeoutMs = PING_TIMEOUT_MS
  ): Promise<boolean> {
    if (!this.canPing()) return false;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    try {
      const installId = await this.ensureInstallId();
      const version = app.getVersion();
      let timezone = 'UTC';
      try {
        timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        timezone = 'UTC';
      }

      const nowMs = Date.now();
      const deltaMinutes =
        event === 'startup'
          ? 0
          : Math.max(0, Math.round((nowMs - this.lastReportedAtMs) / 60_000));

      const featureSnapshot = this.snapshotPendingFeatureCounts();
      const currentModelsHash = this.trackedModelsHash;
      const shouldSendModels =
        this.lastSyncedModelsHash === null || currentModelsHash !== this.lastSyncedModelsHash;

      const payload = buildTelemetryPayload({
        installId,
        event,
        version,
        timezone,
        locale: app.getLocale() || 'en-US',
        platform: process.platform,
        arch: process.arch,
        osRelease: os.release(),
        portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
        portableExecutableFile: process.env.PORTABLE_EXECUTABLE_FILE,
        modelCount: this.modelCount,
        sessionMinutes: deltaMinutes,
        featureCounts: featureSnapshot,
        trackedModels: shouldSendModels ? this.trackedModels : undefined,
      });

      const res = await net.fetch(TELEMETRY_ENDPOINT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': `WatchPulse/${version}`,
        },
        body: JSON.stringify(payload),
        redirect: 'follow',
        signal: controller.signal,
      });

      if (res.ok) {
        this.commitSentFeatureCounts(featureSnapshot);
        if (event !== 'startup' && deltaMinutes > 0) {
          this.lastReportedAtMs = nowMs;
        }
        if (shouldSendModels) {
          this.lastSyncedModelsHash = currentModelsHash;
        }
      }

      return res.ok;
    } catch {
      // Fail silently — telemetry must never crash or throw
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const telemetryManager = new TelemetryManager();
