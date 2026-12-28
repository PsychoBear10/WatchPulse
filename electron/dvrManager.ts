import { ChildProcess, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  generateStoryboardStrip,
  getPermissiveHlsFfmpegArgs,
  probeMediaFile,
  remuxTsToMp4,
  selectHlsStreamArgs,
} from './ffmpegUtils';
import { liveHlsRelay } from './liveHlsRelay';
import {
  ActiveRecordingStatus,
  DvrPendingRemuxManifest,
  DvrSettings,
  DvrStatusSnapshot,
  DvrSyncPayload,
  FfmpegStatus,
  FinalizingDvrTask,
  RecordingFinishedEvent,
  SnapshotSettings,
  VaultMarker,
  VaultRecordingItem,
  ViewerTimelinePoint,
} from './types';
import { diagLog } from './diagnosticLogger';
import {
  BurnRateSample,
  computeRollingBurnRateMbPerMin,
} from './dvrChapterHelpers';
import {
  createInitialSpikeTracker,
  evaluateViewerSpikeSample,
  SpikeTrackerState,
} from './viewerSpikeHelpers';
import {
  buildVaultMediaUrl,
  formatLocalRecordingBaseName,
  getModelVaultDirs,
  getVaultDiskStats,
  pruneOldestUnstarredRecordings,
  RecordingSidecarMeta,
  resolveUniqueMp4Path,
  resolveVaultRoot,
  sanitizeVaultSegment,
  STORYBOARD_FORMAT_VERSION,
  writeSidecarMeta,
} from './vaultService';
import type { VaultQuotaPolicy } from './vaultPruneHelpers';

const RECONNECT_WAIT_BEFORE_REMUX_MS = 30_000;
const RECONNECT_RETRY_OFFSETS_MS = [5_000, 12_000, 22_000];

interface ActiveSession {
  username: string;
  tierId: string;
  startedAtMs: number;
  startedAtIso: string;
  partStartedAtMs: number;
  baseRecordedDurationSec: number;
  completedPartsBytes: number;
  stagingTsPath: string;
  tsParts: string[];
  targetMp4Path: string;
  qualityLabel: string;
  isManual: boolean;
  showType: string;
  proc: ChildProcess;
  status: 'starting' | 'recording' | 'reconnecting' | 'finalizing';
  bytesWritten: number;
  rateSamples: BurnRateSample[];
  lastBytesGrewAtMs: number;
  lastTickMs: number;
  awaySinceMs: number | null;
  markers: VaultMarker[];
  viewerTimeline: ViewerTimelinePoint[];
  viewerPeak: number;
  spikeTracker: SpikeTrackerState;
  stderrTail: string;
  hasAudio: boolean;
  relayToken?: string;
  proxyRouteLabel?: string;
  audioProbed?: boolean;
  stopRequested?: boolean;
  stopPromise?: Promise<void>;
  finalizingPromise?: Promise<void>;
  discardOnStop?: boolean;
  requeueOnSplit?: boolean;
}

interface PendingReconnectSession {
  session: ActiveSession;
  graceTimer: NodeJS.Timeout;
  retryTimers: NodeJS.Timeout[];
  createdAtMs: number;
  attemptInFlight: boolean;
  settled: boolean;
}

const GIGABYTE = 1024 * 1024 * 1024;

function isPublicShow(show?: string): boolean {
  const s = (show || '').trim().toLowerCase();
  return s === '' || s === 'public' || s === 'free';
}

export function isModelDvrTemporarilyPaused(
  pausedUntil?: string,
  nowMs = Date.now()
): boolean {
  if (!pausedUntil || typeof pausedUntil !== 'string') return false;
  const ts = Date.parse(pausedUntil);
  return Number.isFinite(ts) && ts > nowMs;
}

export class DvrManager {
  private sessions = new Map<string, ActiveSession>();
  private pendingReconnects = new Map<string, PendingReconnectSession>();
  private startingUsers = new Set<string>();
  private failureCooldowns = new Map<string, { untilMs: number; attempts: number }>();
  private latestPayload: DvrSyncPayload | null = null;
  private ffmpegStatus: FfmpegStatus = { available: false, source: 'none' };
  private recoveryInProgress = 0;
  private evaluatingAutoDvr = false;
  private reEvaluatePending = false;
  private tickRunning = false;
  private deferFinalizationOnQuit = false;
  private observedPausedUsers = new Set<string>();
  private finalizingPaths = new Set<string>();
  private finalizingTasks = new Map<string, FinalizingDvrTask>();
  private lastFinalizingEmitMs = 0;
  private recoverPromise: Promise<number> | null = null;
  private pausedManually = false;
  private pausedByGuardrail: string | undefined;
  private monitorTimer: NodeJS.Timeout | null = null;
  private lastDiskStats = {
    vaultBytesUsed: 0,
    freeDiskBytes: 0,
    totalDiskBytes: 0,
    checkedAt: 0,
  };

  private resolveStream: (username: string) => Promise<{
    ok: boolean;
    hlsUrl?: string;
    proxyId?: string;
    proxyRouteLabel?: string;
    proxyIsFreePool?: boolean;
    roomStatus?: string;
    numViewers?: number;
    error?: string;
  }>;
  private getProxyFetcher?: (
    proxyId?: string
  ) => ((input: string, init?: RequestInit) => Promise<Response>) | undefined;
  private onStatusChanged: (status: DvrStatusSnapshot) => void;
  private onRecordingFinished: (evt: RecordingFinishedEvent) => void;
  private onRecoveryNotice: (message: string) => void;

  constructor(opts: {
    resolveStream: DvrManager['resolveStream'];
    getProxyFetcher?: DvrManager['getProxyFetcher'];
    onStatusChanged: (status: DvrStatusSnapshot) => void;
    onRecordingFinished: (evt: RecordingFinishedEvent) => void;
    onRecoveryNotice: (message: string) => void;
  }) {
    this.resolveStream = opts.resolveStream;
    this.getProxyFetcher = opts.getProxyFetcher;
    this.onStatusChanged = opts.onStatusChanged;
    this.onRecordingFinished = opts.onRecordingFinished;
    this.onRecoveryNotice = opts.onRecoveryNotice;
  }

  setFfmpegStatus(status: FfmpegStatus): void {
    this.ffmpegStatus = status;
    void this.emitStatus();
  }

  getFfmpegStatus(): FfmpegStatus {
    return this.ffmpegStatus;
  }

  isPaused(): boolean {
    return this.pausedManually;
  }

  async setPaused(paused: boolean): Promise<boolean> {
    this.pausedManually = paused;
    if (paused) {
      diagLog.info('dvr', 'Auto-DVR paused manually');
      for (const session of this.sessions.values()) {
        if (!session.isManual) {
          void this.stopRecording(session.username, false);
        }
      }
      for (const pending of Array.from(this.pendingReconnects.values())) {
        if (!pending.session.isManual) {
          void this.stopRecording(pending.session.username, false);
        }
      }
    } else {
      diagLog.info('dvr', 'Auto-DVR resumed');
      this.pausedByGuardrail = undefined;
      void this.evaluateAutoDvr();
    }
    await this.emitStatus();
    return this.pausedManually;
  }

  start(): void {
    if (this.monitorTimer) return;
    this.monitorTimer = setInterval(() => {
      void this.periodicTick();
    }, 5000);
  }

  stopTimers(): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
  }

  getActiveCount(): number {
    return this.sessions.size + this.pendingReconnects.size;
  }

  getActiveStagingPaths(): Set<string> {
    const out = new Set<string>();
    for (const s of this.sessions.values()) {
      out.add(path.resolve(s.stagingTsPath));
      for (const part of s.tsParts) {
        out.add(path.resolve(part));
      }
    }
    for (const p of this.pendingReconnects.values()) {
      out.add(path.resolve(p.session.stagingTsPath));
      for (const part of p.session.tsParts) {
        out.add(path.resolve(part));
      }
    }
    for (const fp of this.finalizingPaths) {
      out.add(path.resolve(fp));
    }
    return out;
  }

  private getSessionElapsedSec(session: ActiveSession, nowMs: number): number {
    const activePartSec =
      session.status === 'reconnecting'
        ? 0
        : Math.max(0, (nowMs - session.partStartedAtMs) / 1000);
    return Math.max(0, Math.round(session.baseRecordedDurationSec + activePartSec));
  }

  private getVaultQuotaPolicy(): VaultQuotaPolicy | undefined {
    const payload = this.latestPayload;
    if (!payload) return undefined;
    const perModelQuota: Record<string, number> = {};
    for (const m of payload.models) {
      if (
        typeof m.minProtectedRecordings === 'number' &&
        Number.isFinite(m.minProtectedRecordings) &&
        m.minProtectedRecordings >= 0
      ) {
        perModelQuota[sanitizeVaultSegment(m.username)] = Math.min(
          500,
          Math.round(m.minProtectedRecordings)
        );
      }
    }
    return {
      defaultMinProtectedRecordings: Math.min(
        500,
        Math.max(0, Math.round(payload.settings.dvr.defaultMinProtectedRecordings ?? 0))
      ),
      perModelQuota,
    };
  }

  private clearPendingReconnect(username: string): PendingReconnectSession | undefined {
    const pending = this.pendingReconnects.get(username);
    if (!pending) return undefined;
    pending.settled = true;
    clearTimeout(pending.graceTimer);
    for (const t of pending.retryTimers) {
      clearTimeout(t);
    }
    this.pendingReconnects.delete(username);
    return pending;
  }

  private recordByteSample(session: ActiveSession, bytes: number, nowMs: number): void {
    const samples = session.rateSamples;
    const prev = samples[samples.length - 1];
    if (!prev || nowMs - prev.atMs >= 1500) {
      samples.push({ atMs: nowMs, bytes });
    } else if (bytes > prev.bytes) {
      prev.bytes = bytes;
    }
    while (samples.length > 0 && nowMs - samples[0].atMs > 65_000) {
      samples.shift();
    }
  }

  async getStatusSnapshot(): Promise<DvrStatusSnapshot> {
    const vaultRoot = resolveVaultRoot(this.latestPayload?.settings.dvr.vaultFolder);
    const now = Date.now();
    if (now - this.lastDiskStats.checkedAt > 8000) {
      const stats = await getVaultDiskStats(vaultRoot).catch(() => ({
        vaultBytesUsed: this.lastDiskStats.vaultBytesUsed,
        freeDiskBytes: this.lastDiskStats.freeDiskBytes,
        totalDiskBytes: this.lastDiskStats.totalDiskBytes,
      }));
      this.lastDiskStats = { ...stats, checkedAt: now };
    }

    const active: ActiveRecordingStatus[] = [];
    let totalBurnRate = 0;
    for (const s of this.sessions.values()) {
      let currentBytes = 0;
      try {
        const st = fsSync.statSync(s.stagingTsPath);
        currentBytes = st.size;
      } catch {
        currentBytes = Math.max(0, s.bytesWritten - s.completedPartsBytes);
      }
      const bytes = s.completedPartsBytes + currentBytes;
      if (bytes > s.bytesWritten) {
        s.lastBytesGrewAtMs = now;
      }
      s.bytesWritten = bytes;
      this.recordByteSample(s, bytes, now);
      const durationSec = this.getSessionElapsedSec(s, now);
      const burnRateMbPerMin =
        s.status === 'recording'
          ? computeRollingBurnRateMbPerMin(s.rateSamples, now, durationSec, bytes)
          : 0;
      totalBurnRate += burnRateMbPerMin;
      active.push({
        username: s.username,
        tierId: s.tierId,
        startedAt: s.startedAtIso,
        durationSec,
        bytesWritten: bytes,
        burnRateMbPerMin,
        qualityLabel: s.qualityLabel,
        isManual: s.isManual,
        hasAudio: s.hasAudio,
        status: s.status,
        proxyRouteLabel: s.proxyRouteLabel,
      });
    }
    for (const pending of this.pendingReconnects.values()) {
      const s = pending.session;
      active.push({
        username: s.username,
        tierId: s.tierId,
        startedAt: s.startedAtIso,
        durationSec: Math.max(0, Math.round(s.baseRecordedDurationSec)),
        bytesWritten: s.completedPartsBytes,
        burnRateMbPerMin: 0,
        qualityLabel: s.qualityLabel,
        isManual: s.isManual,
        hasAudio: s.hasAudio,
        status: 'reconnecting',
        proxyRouteLabel: s.proxyRouteLabel,
      });
    }

    return {
      active,
      finalizingTasks: Array.from(this.finalizingTasks.values()),
      totalBurnRateMbPerMin: Math.round(totalBurnRate * 10) / 10,
      recoveryInProgress: this.recoveryInProgress,
      ffmpeg: this.ffmpegStatus,
      vaultFolder: vaultRoot,
      vaultBytesUsed: this.lastDiskStats.vaultBytesUsed,
      freeDiskBytes: this.lastDiskStats.freeDiskBytes,
      totalDiskBytes: this.lastDiskStats.totalDiskBytes,
      pausedByGuardrail: this.pausedByGuardrail,
      pausedManually: this.pausedManually,
    };
  }

  private async emitStatus(): Promise<void> {
    const snapshot = await this.getStatusSnapshot();
    this.onStatusChanged(snapshot);
  }

  async updateSyncState(payload: DvrSyncPayload): Promise<DvrStatusSnapshot> {
    const prevFolder = this.latestPayload?.settings.dvr.vaultFolder;
    this.latestPayload = payload;
    if (prevFolder !== payload.settings.dvr.vaultFolder) {
      this.lastDiskStats.checkedAt = 0;
    }

    const tierAutoMap = new Map<string, boolean>();
    for (const t of payload.tiers) {
      tierAutoMap.set(t.id, Boolean(t.autoDvr));
    }

    const now = Date.now();
    const nextObservedPaused = new Set<string>();
    const autoEligibleUsernames = new Set(
      payload.models
        .filter((m) => {
          const baseEligible = Boolean(m.autoDvr || tierAutoMap.get(m.tierId));
          if (!baseEligible) return false;
          if (isModelDvrTemporarilyPaused(m.autoDvrPausedUntil, now)) {
            nextObservedPaused.add(sanitizeVaultSegment(m.username));
            return false;
          }
          return true;
        })
        .map((m) => sanitizeVaultSegment(m.username))
    );
    this.observedPausedUsers = nextObservedPaused;

    for (const pending of Array.from(this.pendingReconnects.values())) {
      if (
        !pending.session.isManual &&
        (!payload.settings.dvr.enabled || !autoEligibleUsernames.has(pending.session.username))
      ) {
        void this.stopRecording(pending.session.username, false);
      }
    }

    // Record live viewer timeline samples + viewer spike markers for active sessions
    for (const session of this.sessions.values()) {
      if (
        !session.isManual &&
        (!payload.settings.dvr.enabled || !autoEligibleUsernames.has(session.username))
      ) {
        void this.stopRecording(session.username, false);
        continue;
      }
      const matchedModel = payload.models.find(
        (m) => sanitizeVaultSegment(m.username) === session.username
      );
      const rawName = matchedModel?.username || '';
      const live =
        payload.liveRooms[session.username] ||
        payload.liveRooms[session.username.toLowerCase()] ||
        (rawName
          ? payload.liveRooms[rawName] || payload.liveRooms[rawName.toLowerCase()]
          : undefined);
      if (live) {
        const offsetSec = this.getSessionElapsedSec(session, now);
        const viewers = live.numUsers || 0;
        const spikeStep = evaluateViewerSpikeSample({
          state: session.spikeTracker,
          markers: session.markers,
          timeline: session.viewerTimeline,
          offsetSec,
          viewers,
          previousPeak: session.viewerPeak,
          createdAtIso: new Date(now).toISOString(),
        });
        session.viewerPeak = spikeStep.nextPeak;

        // Trust active socket if bytes are flowing; only start away countdown on explicit non-public show OR true stall
        const isValidShow =
          !payload.settings.dvr.recordPublicOnly || isPublicShow(live.currentShow);
        if (isValidShow) {
          session.awaySinceMs = null;
        } else if (!session.isManual) {
          if (session.awaySinceMs === null) session.awaySinceMs = now;
        }
      } else if (!session.isManual) {
        const bytesStalled = now - session.lastBytesGrewAtMs >= 25_000;
        if (bytesStalled) {
          if (session.awaySinceMs === null) session.awaySinceMs = now;
        } else {
          session.awaySinceMs = null;
        }
      }
    }

    await this.evaluateAutoDvr();
    return this.getStatusSnapshot();
  }

  private async periodicTick(): Promise<void> {
    if (this.tickRunning || !this.latestPayload) return;
    this.tickRunning = true;
    try {
      await this.runPeriodicTick();
    } finally {
      this.tickRunning = false;
    }
  }

  private async runPeriodicTick(): Promise<void> {
    if (!this.latestPayload) return;
    const now = Date.now();
    const dvrCfg = this.latestPayload.settings.dvr;
    const vaultRoot = resolveVaultRoot(dvrCfg.vaultFolder);

    // Auto-resume Auto-DVR if any previously observed per-model timed pause just expired
    if (this.observedPausedUsers.size > 0) {
      let anyResumed = false;
      for (const m of this.latestPayload.models) {
        const uname = sanitizeVaultSegment(m.username);
        if (
          this.observedPausedUsers.has(uname) &&
          !isModelDvrTemporarilyPaused(m.autoDvrPausedUntil, now)
        ) {
          this.observedPausedUsers.delete(uname);
          anyResumed = true;
        }
      }
      if (anyResumed) {
        void this.evaluateAutoDvr();
      }
    }

    // Check active recordings against duration split, away grace window & disk guardrails
    if (this.sessions.size > 0) {
      const stats = await getVaultDiskStats(vaultRoot).catch(() => null);
      if (stats) {
        this.lastDiskStats = { ...stats, checkedAt: now };
        const minFreeBytes = dvrCfg.minFreeDiskSpaceGb * GIGABYTE;
        if (stats.freeDiskBytes > 0 && stats.freeDiskBytes < minFreeBytes) {
          this.pausedByGuardrail = `Paused: Free disk space dropped below ${dvrCfg.minFreeDiskSpaceGb} GB safety floor.`;
          diagLog.warn('dvr', 'Auto-DVR paused by low free disk space guardrail', {
            freeDiskGb: Number((stats.freeDiskBytes / GIGABYTE).toFixed(2)),
            minFreeDiskSpaceGb: dvrCfg.minFreeDiskSpaceGb,
          });
          for (const session of this.sessions.values()) {
            void this.stopRecording(session.username, false);
          }
          for (const pending of Array.from(this.pendingReconnects.values())) {
            void this.stopRecording(pending.session.username, false);
          }
          await this.emitStatus();
          return;
        }

        if (dvrCfg.maxVaultSizeGb > 0) {
          const maxBytes = dvrCfg.maxVaultSizeGb * GIGABYTE;
          if (stats.vaultBytesUsed >= maxBytes) {
            if (dvrCfg.diskCapPolicy === 'prune_oldest') {
              const freed = await pruneOldestUnstarredRecordings(
                vaultRoot,
                2 * GIGABYTE,
                this.getVaultQuotaPolicy()
              );
              if (freed === 0) {
                this.pausedByGuardrail = `Paused: Vault reached ${dvrCfg.maxVaultSizeGb} GB cap (starred & protected quota items preserved).`;
                diagLog.warn('dvr', 'Auto-DVR paused by Vault cap guardrail', {
                  maxVaultSizeGb: dvrCfg.maxVaultSizeGb,
                  policy: 'prune_oldest',
                });
                for (const s of this.sessions.values()) {
                  if (!s.isManual) void this.stopRecording(s.username, false);
                }
              }
            } else {
              this.pausedByGuardrail = `Paused: Vault size reached ${dvrCfg.maxVaultSizeGb} GB cap.`;
              diagLog.warn('dvr', 'Auto-DVR paused by Vault cap guardrail', {
                maxVaultSizeGb: dvrCfg.maxVaultSizeGb,
                policy: dvrCfg.diskCapPolicy,
              });
              for (const s of this.sessions.values()) {
                if (!s.isManual) void this.stopRecording(s.username, false);
              }
            }
          }
        }
      }

      for (const session of this.sessions.values()) {
        // Refresh written bytes from disk
        try {
          const st = fsSync.statSync(session.stagingTsPath);
          const totalBytes = session.completedPartsBytes + st.size;
          if (totalBytes > session.bytesWritten) {
            session.bytesWritten = totalBytes;
            session.lastBytesGrewAtMs = now;
            if (now - session.partStartedAtMs > 15_000) {
              this.failureCooldowns.delete(session.username);
            }
          }
          this.recordByteSample(session, totalBytes, now);
        } catch {
          // ignore if file not yet flushed
        }

        if (!session.audioProbed && session.bytesWritten > 65_536 && this.ffmpegStatus.available) {
          session.audioProbed = true;
          void probeMediaFile(this.ffmpegStatus, session.stagingTsPath)
            .then((info) => {
              session.hasAudio = info.hasAudio;
            })
            .catch(() => {});
        }

        if (session.status === 'finalizing' || session.stopRequested) {
          continue;
        }

        // Stall detection if no bytes arrived for > reconnectGraceSec (e.g. silent CDN stall)
        const stallMs = now - session.lastBytesGrewAtMs;
        if (stallMs >= Math.max(30, dvrCfg.reconnectGraceSec) * 1000) {
          void this.stopRecording(session.username, false);
          continue;
        }

        // Away / Offline grace timeout check
        if (!session.isManual && session.awaySinceMs !== null) {
          const graceMs = Math.max(15, dvrCfg.reconnectGraceSec) * 1000;
          if (now - session.awaySinceMs >= graceMs) {
            void this.stopRecording(session.username, false);
            continue;
          }
        }

        // Auto segment splitting
        if (dvrCfg.splitSegmentMinutes > 0) {
          const elapsedSec = (now - session.startedAtMs) / 1000;
          if (elapsedSec >= dvrCfg.splitSegmentMinutes * 60) {
            session.requeueOnSplit = true;
            void this.stopRecording(session.username, false);
          }
        }
      }

      await this.emitStatus();
    }

    await this.evaluateAutoDvr();
  }

  private async evaluateAutoDvr(): Promise<void> {
    if (this.evaluatingAutoDvr) {
      this.reEvaluatePending = true;
      return;
    }
    this.evaluatingAutoDvr = true;
    try {
      do {
        this.reEvaluatePending = false;
        await this.runEvaluateAutoDvrPass();
      } while (this.reEvaluatePending);
    } finally {
      this.evaluatingAutoDvr = false;
    }
  }

  private async runEvaluateAutoDvrPass(): Promise<void> {
    const payload = this.latestPayload;
    if (!payload) return;
    const dvrCfg: DvrSettings = payload.settings.dvr;
    if (!dvrCfg.enabled || this.pausedManually || !this.ffmpegStatus.available) {
      return;
    }

    const vaultRoot = resolveVaultRoot(dvrCfg.vaultFolder);
    const guardCheck = await this.checkDiskGuardrails(vaultRoot, dvrCfg);
    if (!guardCheck.ok) {
      this.pausedByGuardrail = guardCheck.reason;
      await this.emitStatus();
      return;
    }
    this.pausedByGuardrail = undefined;

    const tierOrderMap = new Map<string, number>();
    const tierAutoDvrMap = new Map<string, boolean>();
    for (const t of payload.tiers) {
      tierOrderMap.set(t.id, t.order);
      tierAutoDvrMap.set(t.id, Boolean(t.autoDvr));
    }

    // Eligible models sorted by Tier Priority (lower order = higher priority)
    const nowMs = Date.now();
    const eligible = payload.models
      .filter(
        (m) =>
          Boolean(m.autoDvr || tierAutoDvrMap.get(m.tierId)) &&
          !isModelDvrTemporarilyPaused(m.autoDvrPausedUntil, nowMs)
      )
      .map((m) => ({
        model: m,
        uname: sanitizeVaultSegment(m.username),
        tierRank: tierOrderMap.get(m.tierId) ?? 999,
      }))
      .filter(({ model, uname }) => {
        if (
          this.sessions.has(uname) ||
          this.startingUsers.has(uname) ||
          this.pendingReconnects.has(uname)
        ) {
          return false;
        }
        const cooldown = this.failureCooldowns.get(uname);
        if (cooldown && Date.now() < cooldown.untilMs) return false;
        const live =
          payload.liveRooms[uname] ||
          payload.liveRooms[uname.toLowerCase()] ||
          payload.liveRooms[model.username] ||
          payload.liveRooms[model.username.toLowerCase()];
        if (!live) {
          return Boolean(model.geoProxyFallback && payload.settings.proxyModule?.enabled);
        }
        return !dvrCfg.recordPublicOnly || isPublicShow(live.currentShow);
      })
      .sort((a, b) => a.tierRank - b.tierRank);

    for (const candidate of eligible) {
      const activeTotal =
        this.sessions.size + this.startingUsers.size + this.pendingReconnects.size;
      if (activeTotal >= dvrCfg.maxConcurrentRecordings) break;
      await this.launchRecording(candidate.uname, candidate.model.tierId, false);
    }
  }

  private async checkDiskGuardrails(
    vaultRoot: string,
    dvrCfg: DvrSettings
  ): Promise<{ ok: boolean; reason?: string }> {
    const stats = await getVaultDiskStats(vaultRoot).catch(() => null);
    if (!stats) return { ok: true };
    this.lastDiskStats = { ...stats, checkedAt: Date.now() };

    if (stats.freeDiskBytes > 0 && stats.freeDiskBytes < dvrCfg.minFreeDiskSpaceGb * GIGABYTE) {
      return {
        ok: false,
        reason: `Free space < ${dvrCfg.minFreeDiskSpaceGb} GB guardrail floor.`,
      };
    }

    if (dvrCfg.maxVaultSizeGb > 0 && stats.vaultBytesUsed >= dvrCfg.maxVaultSizeGb * GIGABYTE) {
      if (dvrCfg.diskCapPolicy === 'prune_oldest') {
        const freed = await pruneOldestUnstarredRecordings(
          vaultRoot,
          2 * GIGABYTE,
          this.getVaultQuotaPolicy()
        );
        if (freed > 0) return { ok: true };
      }
      return {
        ok: false,
        reason: `Vault reached ${dvrCfg.maxVaultSizeGb} GB cap (starred & protected quota items preserved).`,
      };
    }

    return { ok: true };
  }

  async startManualRecording(username: string): Promise<{ ok: boolean; error?: string }> {
    const uname = sanitizeVaultSegment(username);
    if (!uname) return { ok: false, error: 'Invalid username.' };
    this.failureCooldowns.delete(uname);
    if (!this.ffmpegStatus.available || !this.ffmpegStatus.ffmpegPath) {
      return { ok: false, error: 'FFmpeg is not detected. Configure it in Settings -> DVR & Vault.' };
    }
    if (this.sessions.has(uname) || this.startingUsers.has(uname)) {
      return { ok: true };
    }
    if (this.pendingReconnects.has(uname)) {
      void this.attemptReconnectSession(uname);
      return { ok: true };
    }

    const dvrCfg = this.latestPayload?.settings.dvr;
    const vaultRoot = resolveVaultRoot(dvrCfg?.vaultFolder);
    if (dvrCfg) {
      const guard = await this.checkDiskGuardrails(vaultRoot, dvrCfg);
      if (!guard.ok) {
        return { ok: false, error: guard.reason };
      }
    }

    const matchedModel = this.latestPayload?.models.find(
      (m) => sanitizeVaultSegment(m.username) === uname
    );
    return this.launchRecording(uname, matchedModel?.tierId || 'inbox', true);
  }

  private async spawnFfmpegPart(
    username: string,
    stagingTsPath: string,
    isManual: boolean,
    bypassCooldowns = false
  ): Promise<
    | {
        ok: true;
        proc: ChildProcess;
        relayToken: string;
        qualityLabel: string;
        roomStatus: string;
        numViewers: number;
        proxyRouteLabel?: string;
      }
    | { ok: false; error: string }
  > {
    if (!this.ffmpegStatus.ffmpegPath) {
      return { ok: false, error: 'FFmpeg not available.' };
    }

    const resolved = await this.resolveStream(username);
    if (!resolved.ok || !resolved.hlsUrl) {
      if (!isManual && !bypassCooldowns) {
        const prev = this.failureCooldowns.get(username);
        const attempts = (prev?.attempts ?? 0) + 1;
        const delayMs = Math.min(180_000, 20_000 * Math.pow(2, attempts - 1));
        this.failureCooldowns.set(username, {
          attempts,
          untilMs: Date.now() + delayMs,
        });
      }
      diagLog.warn('dvr', 'Stream resolve failed for recording', {
        username,
        isManual,
        error: resolved.error || 'no HLS URL',
      });
      return { ok: false, error: resolved.error || 'Model is not streaming live HLS.' };
    }

    const dvrCfg = this.latestPayload?.settings.dvr;
    if (!isManual && dvrCfg?.recordPublicOnly && !isPublicShow(resolved.roomStatus)) {
      return { ok: false, error: `Room status is ${resolved.roomStatus || 'private'}.` };
    }

    const modelCfg = this.latestPayload?.models.find(
      (m) => sanitizeVaultSegment(m.username) === username
    );
    const qualityCap = modelCfg?.dvrQualityCap || dvrCfg?.qualityCap || '1080p';
    const proxyCap = this.latestPayload?.settings.proxyModule?.freeProxyQualityCap;
    const capOrder = { '480p': 480, '720p': 720, '1080p': 1080, source: 99999 } as const;
    const effectiveCap =
      resolved.proxyIsFreePool && proxyCap && capOrder[proxyCap] < capOrder[qualityCap]
        ? proxyCap
        : qualityCap;
    const proxyFetcher = this.getProxyFetcher?.(resolved.proxyId);
    const selected = await selectHlsStreamArgs(resolved.hlsUrl, effectiveCap, proxyFetcher);
    diagLog.info('dvr', 'Spawning FFmpeg capture part', {
      username,
      qualityCap: effectiveCap,
      qualityLabel: selected.qualityLabel,
      hasSplitAudio: Boolean(selected.audioUrl),
      isManual,
      proxyRouteLabel: resolved.proxyRouteLabel,
      stagingTsPath: path.basename(stagingTsPath),
    });

    await fs.mkdir(path.dirname(stagingTsPath), { recursive: true });

    // Relay both video and audio chunklists through Chromium's net.fetch loopback proxy
    // (avoids edge CDN 403 rejections against FFmpeg's GnuTLS stack) and pass permissive
    // HLS segment flags so LL-HLS .m4s segments and relay URLs are accepted cleanly.
    const permissiveArgs = await getPermissiveHlsFfmpegArgs(this.ffmpegStatus.ffmpegPath);
    const relayHandle = await liveHlsRelay.registerStream(
      [
        resolved.hlsUrl,
        selected.videoUrl,
        ...(selected.audioUrl ? [selected.audioUrl] : []),
      ],
      proxyFetcher ? { fetcher: proxyFetcher } : undefined
    );
    const relayedVideoUrl = relayHandle.mapUrl(selected.videoUrl, true);
    const relayedAudioUrl = selected.audioUrl
      ? relayHandle.mapUrl(selected.audioUrl, true)
      : undefined;

    const inputHeadArgs = (url: string): string[] => [
      '-thread_queue_size',
      '1024',
      ...permissiveArgs,
      '-rw_timeout',
      '15000000',
      '-i',
      url,
    ];

    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'warning',
      // Preserve original CDN HLS PTS clock across separate video+audio inputs so live-edge
      // offsets never collapse independently, and zero out MPEG-TS default mux preload lag.
      '-copyts',
      '-fflags',
      '+discardcorrupt',
      ...inputHeadArgs(relayedVideoUrl),
      ...(relayedAudioUrl ? inputHeadArgs(relayedAudioUrl) : []),
      '-map',
      '0:v:0?',
      ...(relayedAudioUrl ? ['-map', '1:a:0?'] : ['-map', '0:a:0?']),
      '-c',
      'copy',
      '-muxdelay',
      '0',
      '-muxpreload',
      '0',
      '-max_muxing_queue_size',
      '1024',
      '-f',
      'mpegts',
      stagingTsPath,
    ];

    let proc: ChildProcess;
    try {
      proc = spawn(this.ffmpegStatus.ffmpegPath, args, {
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
    } catch (spawnErr) {
      relayHandle.unregister();
      throw spawnErr;
    }

    return {
      ok: true,
      proc,
      relayToken: relayHandle.token,
      qualityLabel: selected.qualityLabel,
      roomStatus: resolved.roomStatus || 'public',
      numViewers: resolved.numViewers ?? 0,
      proxyRouteLabel: resolved.proxyRouteLabel,
    };
  }

  private attachProcessListeners(session: ActiveSession, proc: ChildProcess): void {
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (session.proc !== proc) return;
      const text = chunk.toString('utf8');
      if (text) {
        session.stderrTail = (session.stderrTail + text).slice(-4096);
      }
    });

    proc.on('error', (err) => {
      if (session.proc !== proc) return;
      session.stderrTail = (session.stderrTail + `\nProcess error: ${err.message}`).slice(-4096);
      void this.handleProcessClosed(session, proc, 1);
    });

    proc.on('close', (code) => {
      if (session.proc !== proc) return;
      void this.handleProcessClosed(session, proc, code);
    });
  }

  private async launchRecording(
    username: string,
    tierId: string,
    isManual: boolean
  ): Promise<{ ok: boolean; error?: string }> {
    if (!this.ffmpegStatus.ffmpegPath) {
      return { ok: false, error: 'FFmpeg not available.' };
    }
    if (
      this.sessions.has(username) ||
      this.startingUsers.has(username) ||
      this.pendingReconnects.has(username)
    ) {
      return { ok: true };
    }

    this.startingUsers.add(username);
    try {
      const dvrCfg = this.latestPayload?.settings.dvr;
      const vaultRoot = resolveVaultRoot(dvrCfg?.vaultFolder);
      const dirs = getModelVaultDirs(vaultRoot, username);
      await fs.mkdir(dirs.stagingDir, { recursive: true });
      await fs.mkdir(dirs.recordingsDir, { recursive: true });

      const now = new Date();
      const tsSlug = now
        .toISOString()
        .replace(/[:.]/g, '-')
        .replace('T', '_')
        .slice(0, 19);
      const uniqueSuffix = Math.random().toString(36).slice(2, 6);
      const localBaseName = formatLocalRecordingBaseName(now);
      const stagingTsPath = resolveUniqueMp4Path(
        dirs.stagingDir,
        `${tsSlug}_${uniqueSuffix}`,
        '.recording',
        '.ts'
      );
      const targetMp4Path = resolveUniqueMp4Path(dirs.recordingsDir, localBaseName);

      const partRes = await this.spawnFfmpegPart(username, stagingTsPath, isManual, false);
      if (!partRes.ok) {
        return { ok: false, error: partRes.error };
      }

      const startedAtMs = Date.now();
      const session: ActiveSession = {
        username,
        tierId,
        startedAtMs,
        startedAtIso: now.toISOString(),
        partStartedAtMs: startedAtMs,
        baseRecordedDurationSec: 0,
        completedPartsBytes: 0,
        stagingTsPath,
        tsParts: [stagingTsPath],
        targetMp4Path,
        qualityLabel: partRes.qualityLabel,
        isManual,
        showType: partRes.roomStatus,
        proc: partRes.proc,
        status: 'recording',
        bytesWritten: 0,
        rateSamples: [{ atMs: startedAtMs, bytes: 0 }],
        lastBytesGrewAtMs: startedAtMs,
        lastTickMs: startedAtMs,
        awaySinceMs: null,
        markers: [],
        viewerTimeline: [
          {
            offsetSec: 0,
            viewers: partRes.numViewers,
          },
        ],
        viewerPeak: partRes.numViewers,
        spikeTracker: createInitialSpikeTracker(partRes.numViewers),
        stderrTail: '',
        hasAudio: true,
        relayToken: partRes.relayToken,
        proxyRouteLabel: partRes.proxyRouteLabel,
      };

      this.sessions.set(username, session);
      this.attachProcessListeners(session, partRes.proc);

      await this.emitStatus();
      return { ok: true };
    } finally {
      this.startingUsers.delete(username);
    }
  }

  addBookmarkToLiveSession(username: string, label?: string): boolean {
    const uname = sanitizeVaultSegment(username);
    const session = this.sessions.get(uname) || this.pendingReconnects.get(uname)?.session;
    if (!session) return false;
    const offsetSec = this.getSessionElapsedSec(session, Date.now());
    session.markers.push({
      id: `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      offsetSec,
      label: label?.trim() || 'Live Bookmark',
      kind: 'manual',
      createdAt: new Date().toISOString(),
    });
    return true;
  }

  async stopRecording(username: string, discard = false): Promise<boolean> {
    const uname = sanitizeVaultSegment(username);
    const pending = this.pendingReconnects.get(uname);
    if (pending) {
      this.clearPendingReconnect(uname);
      const session = pending.session;
      session.status = 'finalizing';
      session.stopRequested = true;
      session.discardOnStop = discard;
      for (const part of session.tsParts) {
        this.finalizingPaths.add(path.resolve(part));
      }
      await this.emitStatus();
      try {
        await this.finalizeStagingFile(session);
      } finally {
        for (const part of session.tsParts) {
          this.finalizingPaths.delete(path.resolve(part));
        }
        await this.emitStatus();
      }
      return true;
    }

    const session = this.sessions.get(uname);
    if (!session) return false;
    if (session.stopPromise) {
      await session.stopPromise;
      return true;
    }

    session.status = 'finalizing';
    session.stopRequested = true;
    session.discardOnStop = discard;
    diagLog.info('dvr', 'Recording stop requested', {
      username: uname,
      discard,
      durationSec: Math.max(0, Math.round((Date.now() - session.startedAtMs) / 1000)),
      bytesWritten: session.bytesWritten,
      isManual: session.isManual,
    });
    await this.emitStatus();

    session.stopPromise = new Promise<void>((resolve) => {
      if (session.proc.exitCode !== null || session.proc.signalCode !== null) {
        resolve();
        return;
      }
      let settled = false;
      let killTimer: NodeJS.Timeout | null = null;
      let forceKillTimer: NodeJS.Timeout | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        if (forceKillTimer) clearTimeout(forceKillTimer);
        session.proc.removeListener('close', finish);
        resolve();
      };

      session.proc.once('close', finish);
      try {
        session.proc.stdin?.write('q\n');
      } catch {
        // ignore
      }
      killTimer = setTimeout(() => {
        if (settled) return;
        try {
          if (session.proc.exitCode === null && session.proc.signalCode === null) {
            session.proc.kill('SIGTERM');
          }
        } catch {
          // ignore
        }
        // Wait up to 1.5s for OS process exit + file lock release, escalating to SIGKILL
        forceKillTimer = setTimeout(() => {
          if (settled) return;
          try {
            if (session.proc.exitCode === null && session.proc.signalCode === null) {
              session.proc.kill('SIGKILL');
            }
          } catch {
            // ignore
          }
          finish();
        }, 1500);
      }, 4500);
    });

    await session.stopPromise;
    return true;
  }

  private async handleProcessClosed(
    session: ActiveSession,
    proc: ChildProcess,
    exitCode: number | null
  ): Promise<void> {
    if (session.proc !== proc || !this.sessions.has(session.username)) return;
    liveHlsRelay.unregister(session.relayToken);
    this.sessions.delete(session.username);

    const canWaitForReconnect =
      !this.deferFinalizationOnQuit &&
      !session.stopRequested &&
      !session.discardOnStop &&
      !session.requeueOnSplit &&
      this.monitorTimer !== null &&
      (!this.pausedManually || session.isManual);

    if (canWaitForReconnect) {
      try {
        const partStat = fsSync.statSync(session.stagingTsPath);
        session.completedPartsBytes += partStat.size;
      } catch {
        // ignore if empty/unwritten part
      }
      session.bytesWritten = session.completedPartsBytes;
      session.status = 'reconnecting';
      this.failureCooldowns.delete(session.username);

      const retryTimers: NodeJS.Timeout[] = RECONNECT_RETRY_OFFSETS_MS.map((delayMs) =>
        setTimeout(() => {
          void this.attemptReconnectSession(session.username);
        }, delayMs)
      );
      const graceTimer = setTimeout(() => {
        void this.finalizePendingReconnect(session.username, exitCode);
      }, RECONNECT_WAIT_BEFORE_REMUX_MS);

      this.pendingReconnects.set(session.username, {
        session,
        graceTimer,
        retryTimers,
        createdAtMs: Date.now(),
        attemptInFlight: false,
        settled: false,
      });

      diagLog.info('dvr', 'Holding recording 30s for network/model reconnect before remuxing', {
        username: session.username,
        exitCode,
        capturedBytes: session.completedPartsBytes,
        partsSoFar: session.tsParts.length,
      });
      await this.emitStatus();
      return;
    }

    if (this.deferFinalizationOnQuit) {
      return;
    }

    const resolvedParts = session.tsParts.map((p) => path.resolve(p));
    for (const rp of resolvedParts) {
      this.finalizingPaths.add(rp);
    }

    // Apply exponential cooldown backoff if stream exited early / failed without manual stop
    const runDurationMs = Date.now() - session.partStartedAtMs;
    if (!session.stopRequested && (exitCode !== 0 || runDurationMs < 12_000)) {
      this.recordSessionFailureCooldown(session, exitCode, runDurationMs);
    }

    const shouldRequeue = Boolean(session.requeueOnSplit);
    try {
      await this.finalizeStagingFile(session);
    } finally {
      for (const rp of resolvedParts) {
        this.finalizingPaths.delete(rp);
      }
      await this.emitStatus();
      if (shouldRequeue) {
        void this.evaluateAutoDvr();
      }
    }
  }

  private recordSessionFailureCooldown(
    session: ActiveSession,
    exitCode: number | null,
    runDurationMs: number
  ): void {
    const prev = this.failureCooldowns.get(session.username);
    const attempts = (prev?.attempts ?? 0) + 1;
    const delayMs = Math.min(180_000, 20_000 * Math.pow(2, attempts - 1));
    this.failureCooldowns.set(session.username, {
      attempts,
      untilMs: Date.now() + delayMs,
    });
    if (session.stderrTail.trim()) {
      const lastLine =
        session.stderrTail
          .trim()
          .split(/\r?\n/)
          .slice(-2)
          .join(' | ') || `Exit code ${exitCode}`;
      diagLog.warn('dvr', 'FFmpeg capture stopped unexpectedly', {
        username: session.username,
        exitCode,
        runDurationSec: Math.round(runDurationMs / 1000),
        stderrTail: session.stderrTail,
        retryDelaySec: Math.round(delayMs / 1000),
      });
      this.onRecordingFinished({
        username: session.username,
        error: `Capture stopped (${lastLine}). Retry in ${Math.round(delayMs / 1000)}s.`,
      });
    }
  }

  private async attemptReconnectSession(username: string): Promise<void> {
    const pending = this.pendingReconnects.get(username);
    if (!pending || pending.settled || pending.attemptInFlight) return;
    const { session } = pending;

    const payload = this.latestPayload;
    if (payload && !session.isManual) {
      const dvrCfg = payload.settings.dvr;
      const tierAuto = payload.tiers.find((t) => t.id === session.tierId)?.autoDvr;
      const modelCfg = payload.models.find(
        (m) => sanitizeVaultSegment(m.username) === session.username
      );
      if (
        !dvrCfg.enabled ||
        this.pausedManually ||
        !(modelCfg?.autoDvr || tierAuto) ||
        isModelDvrTemporarilyPaused(modelCfg?.autoDvrPausedUntil)
      ) {
        return;
      }
    }

    pending.attemptInFlight = true;
    try {
      const dvrCfg = payload?.settings.dvr;
      const vaultRoot = resolveVaultRoot(dvrCfg?.vaultFolder);
      const dirs = getModelVaultDirs(vaultRoot, username);
      const slug = new Date()
        .toISOString()
        .replace(/[:.]/g, '-')
        .replace('T', '_')
        .slice(0, 19);
      const nextPartPath = resolveUniqueMp4Path(
        dirs.stagingDir,
        `${slug}_p${session.tsParts.length + 1}_${Math.random().toString(36).slice(2, 5)}`,
        '.recording',
        '.ts'
      );

      const partRes = await this.spawnFfmpegPart(username, nextPartPath, session.isManual, true);
      if (!partRes.ok) {
        return;
      }

      // If grace expired or user manually stopped while resolve/spawn was in flight, clean up new proc cleanly
      if (pending.settled || !this.pendingReconnects.has(username)) {
        liveHlsRelay.unregister(partRes.relayToken);
        try {
          partRes.proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        await fs.unlink(nextPartPath).catch(() => {});
        return;
      }

      // Probe captured duration of previous part so timeline offsets remain accurate when stitched
      let prevPartDuration = 0;
      if (fsSync.existsSync(session.stagingTsPath)) {
        const prevProbe = await probeMediaFile(this.ffmpegStatus, session.stagingTsPath).catch(
          () => ({ durationSec: 0 })
        );
        prevPartDuration =
          prevProbe.durationSec > 0
            ? prevProbe.durationSec
            : Math.max(0, (pending.createdAtMs - session.partStartedAtMs) / 1000);
      }
      session.baseRecordedDurationSec += prevPartDuration;

      this.clearPendingReconnect(username);
      const reconnectNow = Date.now();
      session.stagingTsPath = nextPartPath;
      session.tsParts.push(nextPartPath);
      session.proc = partRes.proc;
      session.relayToken = partRes.relayToken;
      session.qualityLabel = partRes.qualityLabel;
      session.showType = partRes.roomStatus;
      session.proxyRouteLabel = partRes.proxyRouteLabel;
      session.status = 'recording';
      session.partStartedAtMs = reconnectNow;
      session.lastBytesGrewAtMs = reconnectNow;
      session.awaySinceMs = null;
      session.audioProbed = false;
      session.stderrTail = '';

      this.failureCooldowns.delete(username);
      this.sessions.set(username, session);
      this.attachProcessListeners(session, partRes.proc);

      diagLog.info('dvr', 'Reconnected interrupted stream and appending to same recording', {
        username,
        partNumber: session.tsParts.length,
        priorDurationSec: Math.round(session.baseRecordedDurationSec),
      });
      await this.emitStatus();
    } catch {
      // swallow transient reconnect errors so remaining retries or 30s finalize proceed
    } finally {
      pending.attemptInFlight = false;
    }
  }

  private async finalizePendingReconnect(
    username: string,
    exitCode: number | null
  ): Promise<void> {
    const pending = this.clearPendingReconnect(username);
    if (!pending) return;
    const { session } = pending;
    session.status = 'finalizing';

    if (this.deferFinalizationOnQuit) {
      return;
    }

    const resolvedParts = session.tsParts.map((p) => path.resolve(p));
    for (const rp of resolvedParts) {
      this.finalizingPaths.add(rp);
    }

    const runDurationMs = Math.max(0, pending.createdAtMs - session.partStartedAtMs);
    if (!session.stopRequested && (exitCode !== 0 || runDurationMs < 12_000)) {
      this.recordSessionFailureCooldown(session, exitCode, runDurationMs);
    }

    try {
      await this.finalizeStagingFile(session);
    } finally {
      for (const rp of resolvedParts) {
        this.finalizingPaths.delete(rp);
      }
      await this.emitStatus();
    }
  }

  private async finalizeStagingFile(session: ActiveSession): Promise<void> {
    if (session.finalizingPromise) {
      return session.finalizingPromise;
    }
    session.finalizingPromise = this.runFinalizeStagingFile(session);
    return session.finalizingPromise;
  }

  private async finalizeTsFileWithProgress(opts: {
    taskId: string;
    username: string;
    stagingTsParts: string[];
    targetMp4Path: string;
    durationHintSec: number;
    sourceSizeBytes: number;
    startedAtIso: string;
    isRecovered: boolean;
    markers: VaultMarker[];
    viewerPeak?: number;
    viewerTimeline?: ViewerTimelinePoint[];
    sourceShowType?: string;
    generateStoryboard: boolean;
    vaultRoot: string;
  }): Promise<{ ok: boolean; item?: VaultRecordingItem; error?: string }> {
    const task: FinalizingDvrTask = {
      id: opts.taskId,
      username: opts.username,
      phase: 'probing',
      progressPct: 0,
      outTimeSec: 0,
      durationSec: Math.max(0, opts.durationHintSec),
      speedText: '',
      sourceSizeBytes: opts.sourceSizeBytes,
    };
    this.finalizingTasks.set(opts.taskId, task);
    await this.emitStatus();

    const maybeEmitThrottled = () => {
      const now = Date.now();
      if (now - this.lastFinalizingEmitMs >= 320) {
        this.lastFinalizingEmitMs = now;
        void this.emitStatus();
      }
    };

    try {
      const remuxRes = await remuxTsToMp4(
        this.ffmpegStatus,
        opts.stagingTsParts.length === 1 ? opts.stagingTsParts[0] : opts.stagingTsParts,
        opts.targetMp4Path,
        (prog) => {
          task.phase = prog.phase;
          task.outTimeSec = prog.outTimeSec;
          task.speedText = prog.speedText;
          if (task.durationSec > 0 && prog.outTimeSec > 0) {
            task.progressPct = Math.min(
              95,
              Math.max(1, Math.round((prog.outTimeSec / task.durationSec) * 95))
            );
          }
          maybeEmitThrottled();
        }
      );

      if (!remuxRes.ok) {
        diagLog.error('dvr', 'Remux .ts to .mp4 failed', {
          username: opts.username,
          error: remuxRes.error,
          sourceSizeBytes: opts.sourceSizeBytes,
          partCount: opts.stagingTsParts.length,
        });
        return { ok: false, error: remuxRes.error };
      }

      task.phase = 'storyboard';
      task.progressPct = 96;
      await this.emitStatus();

      for (const part of opts.stagingTsParts) {
        await fs.unlink(part).catch(() => {});
      }
      const item = await this.indexFinalizedMp4({
        username: opts.username,
        mp4Path: opts.targetMp4Path,
        createdAt: opts.startedAtIso,
        isRecovered: opts.isRecovered,
        markers: opts.markers,
        viewerPeak: opts.viewerPeak,
        viewerTimeline: opts.viewerTimeline,
        sourceShowType: opts.sourceShowType,
        generateStoryboard: opts.generateStoryboard,
        vaultRoot: opts.vaultRoot,
      });

      diagLog.info('dvr', 'Finalized MP4 recording', {
        username: opts.username,
        fileName: item.fileName,
        durationSec: item.durationSec,
        sizeBytes: item.sizeBytes,
        recovered: opts.isRecovered,
      });
      return { ok: true, item };
    } finally {
      this.finalizingTasks.delete(opts.taskId);
      await this.emitStatus();
    }
  }

  private async runFinalizeStagingFile(session: ActiveSession): Promise<void> {
    const { username } = session;
    const validParts: Array<{ path: string; sizeBytes: number }> = [];
    let totalBytes = 0;

    for (const part of session.tsParts) {
      if (!fsSync.existsSync(part)) continue;
      const st = await fs.stat(part).catch(() => null);
      if (st && st.size >= 4096) {
        validParts.push({ path: part, sizeBytes: st.size });
        totalBytes += st.size;
      } else {
        await fs.unlink(part).catch(() => {});
      }
    }

    if (validParts.length === 0 || totalBytes < 8192 || session.discardOnStop) {
      for (const p of validParts) {
        await fs.unlink(p.path).catch(() => {});
      }
      return;
    }

    const dvrCfg = this.latestPayload?.settings.dvr;
    const minDur = session.isManual ? 4 : (dvrCfg?.minValidDurationSec ?? 30);
    let probedDurationSec = 0;
    for (const p of validParts) {
      const partProbe = await probeMediaFile(this.ffmpegStatus, p.path);
      probedDurationSec += partProbe.durationSec;
    }
    const elapsedWall = (Date.now() - session.startedAtMs) / 1000;
    const effectiveDur = probedDurationSec > 0 ? probedDurationSec : elapsedWall;

    if (effectiveDur < minDur) {
      for (const p of validParts) {
        await fs.unlink(p.path).catch(() => {});
      }
      diagLog.info('dvr', 'Discarded brief recording under min duration threshold', {
        username,
        durationSec: Math.round(effectiveDur),
        minDurSec: minDur,
      });
      this.onRecordingFinished({
        username,
        discardedReason: `Discarded brief ${Math.round(effectiveDur)}s capture (< ${minDur}s guardrail).`,
      });
      return;
    }

    const vaultRoot = resolveVaultRoot(dvrCfg?.vaultFolder);
    const dirs = getModelVaultDirs(vaultRoot, username);
    await fs.mkdir(dirs.recordingsDir, { recursive: true });
    const targetMp4Path = resolveUniqueMp4Path(
      dirs.recordingsDir,
      formatLocalRecordingBaseName(new Date(session.startedAtMs))
    );

    const res = await this.finalizeTsFileWithProgress({
      taskId: `fin_${username}_${Date.now()}`,
      username,
      stagingTsParts: validParts.map((p) => p.path),
      targetMp4Path,
      durationHintSec: effectiveDur,
      sourceSizeBytes: totalBytes,
      startedAtIso: session.startedAtIso,
      isRecovered: false,
      markers: session.markers,
      viewerPeak: session.viewerPeak,
      viewerTimeline: session.viewerTimeline,
      sourceShowType: session.showType,
      generateStoryboard: this.latestPayload?.settings.snapshots.generateDvrStoryboards ?? true,
      vaultRoot,
    });
    if (!res.ok) {
      this.onRecordingFinished({
        username,
        error: `Could not convert .ts to .mp4 for ${username}: ${res.error}`,
      });
      return;
    }

    this.onRecordingFinished({ username, item: res.item });
  }

  private async indexFinalizedMp4(opts: {
    username: string;
    mp4Path: string;
    createdAt: string;
    isRecovered: boolean;
    markers: VaultMarker[];
    viewerPeak?: number;
    viewerTimeline?: ViewerTimelinePoint[];
    sourceShowType?: string;
    generateStoryboard: boolean;
    vaultRoot: string;
  }): Promise<VaultRecordingItem> {
    const probe = await probeMediaFile(this.ffmpegStatus, opts.mp4Path);
    const dirs = getModelVaultDirs(opts.vaultRoot, opts.username);
    const fileName = path.basename(opts.mp4Path);
    const storyboardName = `${fileName}.strip.jpg`;
    const storyboardPath = path.join(dirs.storyboardsDir, storyboardName);

    let hasStoryboard = false;
    if (opts.generateStoryboard) {
      hasStoryboard = await generateStoryboardStrip(
        this.ffmpegStatus,
        opts.mp4Path,
        probe.durationSec,
        storyboardPath
      );
    }

    const id = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const meta: RecordingSidecarMeta = {
      id,
      username: opts.username,
      createdAt: opts.createdAt,
      isClip: false,
      isRecovered: opts.isRecovered,
      isStarred: false,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      sizeBytes: probe.sizeBytes,
      storyboardFileName: hasStoryboard ? storyboardName : undefined,
      storyboardVersion: hasStoryboard ? STORYBOARD_FORMAT_VERSION : undefined,
      markers: opts.markers,
      viewerPeak: opts.viewerPeak,
      viewerTimeline: opts.viewerTimeline,
      sourceShowType: opts.sourceShowType,
    };
    await writeSidecarMeta(opts.mp4Path, meta);

    return {
      id,
      username: opts.username,
      fileName,
      filePath: opts.mp4Path,
      mediaUrl: buildVaultMediaUrl(opts.mp4Path),
      createdAt: opts.createdAt,
      durationSec: probe.durationSec,
      sizeBytes: probe.sizeBytes,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      isClip: false,
      isRecovered: opts.isRecovered,
      isStarred: false,
      storyboardUrl: hasStoryboard ? buildVaultMediaUrl(storyboardPath) : undefined,
      markers: opts.markers,
      viewerPeak: opts.viewerPeak,
      viewerTimeline: opts.viewerTimeline,
      sourceShowType: opts.sourceShowType,
    };
  }

  /**
   * Scans the Vault for orphaned *.recording.ts files after a sudden power failure or crash
   * and converts every recoverable stream cleanly into .mp4.
   */
  async recoverInterruptedRecordings(
    vaultFolder?: string,
    snapSettings?: SnapshotSettings
  ): Promise<number> {
    if (!this.ffmpegStatus.available) return 0;
    if (this.recoverPromise) {
      return this.recoverPromise;
    }
    this.recoverPromise = this.runRecoverInterruptedRecordings(vaultFolder, snapSettings).finally(
      () => {
        this.recoverPromise = null;
      }
    );
    return this.recoverPromise;
  }

  private async runRecoverInterruptedRecordings(
    vaultFolder?: string,
    snapSettings?: SnapshotSettings
  ): Promise<number> {
    const vaultRoot = resolveVaultRoot(vaultFolder);
    let userFolders: fsSync.Dirent[] = [];
    try {
      userFolders = await fs.readdir(vaultRoot, { withFileTypes: true });
    } catch {
      return 0;
    }

    const activePaths = this.getActiveStagingPaths();
    const pendingManifests: Array<{ manifestPath: string; manifest: DvrPendingRemuxManifest }> = [];
    const manifestHandledTsPaths = new Set<string>();
    const pendingFiles: Array<{ username: string; tsPath: string }> = [];

    for (const entry of userFolders) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) {
        continue;
      }
      const stagingDir = path.join(vaultRoot, entry.name, '.staging');
      let files: fsSync.Dirent[] = [];
      try {
        files = await fs.readdir(stagingDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of files) {
        if (f.isFile() && f.name.endsWith('.pending-remux.json')) {
          const manifestPath = path.resolve(path.join(stagingDir, f.name));
          try {
            const raw = await fs.readFile(manifestPath, 'utf8');
            const parsed = JSON.parse(raw) as DvrPendingRemuxManifest;
            if (parsed && Array.isArray(parsed.stagingTsParts) && parsed.stagingTsParts.length > 0) {
              pendingManifests.push({ manifestPath, manifest: parsed });
              for (const partPath of parsed.stagingTsParts) {
                manifestHandledTsPaths.add(path.resolve(partPath));
              }
            } else {
              await fs.unlink(manifestPath).catch(() => {});
            }
          } catch {
            // ignore unreadable manifest
          }
        }
      }
      for (const f of files) {
        if (!f.isFile() || !f.name.endsWith('.ts')) continue;
        const full = path.resolve(path.join(stagingDir, f.name));
        if (!activePaths.has(full) && !manifestHandledTsPaths.has(full)) {
          pendingFiles.push({ username: entry.name, tsPath: full });
        }
      }
    }

    const totalWork = pendingManifests.length + pendingFiles.length;
    if (totalWork === 0) return 0;

    this.recoveryInProgress = totalWork;
    this.onRecoveryNotice(
      pendingManifests.length > 0
        ? `Finishing ${pendingManifests.length} saved DVR remux job(s)${
            pendingFiles.length > 0 ? ` + ${pendingFiles.length} interrupted recording(s)` : ''
          }...`
        : `Recovering ${pendingFiles.length} interrupted recording(s) to MP4 after unexpected shutdown...`
    );
    await this.emitStatus();

    let recoveredCount = 0;

    // 1) Deferred clean-quit recordings with full audience timeline & spike metadata preserved
    for (const { manifestPath, manifest } of pendingManifests) {
      const validParts: Array<{ path: string; sizeBytes: number }> = [];
      let totalBytes = 0;
      for (const p of manifest.stagingTsParts) {
        const resolvedP = path.resolve(p);
        if (this.finalizingPaths.has(resolvedP)) continue;
        const st = await fs.stat(resolvedP).catch(() => null);
        if (st && st.size >= 4096) {
          validParts.push({ path: resolvedP, sizeBytes: st.size });
          totalBytes += st.size;
        } else {
          await fs.unlink(resolvedP).catch(() => {});
        }
      }

      try {
        if (validParts.length === 0 || totalBytes < 8192) {
          await fs.unlink(manifestPath).catch(() => {});
          continue;
        }

        const targetVaultRoot = manifest.vaultRoot || vaultRoot;
        const dirs = getModelVaultDirs(targetVaultRoot, manifest.username);
        await fs.mkdir(dirs.recordingsDir, { recursive: true });
        const startedDate = Number.isFinite(Date.parse(manifest.startedAtIso))
          ? new Date(manifest.startedAtIso)
          : new Date();
        const destMp4 = resolveUniqueMp4Path(
          dirs.recordingsDir,
          formatLocalRecordingBaseName(startedDate)
        );
        let probedDur = 0;
        for (const vp of validParts) {
          const pr = await probeMediaFile(this.ffmpegStatus, vp.path);
          probedDur += pr.durationSec;
        }
        const effectiveDur = probedDur > 0 ? probedDur : manifest.durationHintSec || 0;
        const res = await this.finalizeTsFileWithProgress({
          taskId: `deferred_${manifest.username}_${Date.now()}`,
          username: manifest.username,
          stagingTsParts: validParts.map((vp) => vp.path),
          targetMp4Path: destMp4,
          durationHintSec: effectiveDur,
          sourceSizeBytes: totalBytes,
          startedAtIso: manifest.startedAtIso,
          isRecovered: false,
          markers: Array.isArray(manifest.markers) ? manifest.markers : [],
          viewerPeak: manifest.viewerPeak,
          viewerTimeline: Array.isArray(manifest.viewerTimeline)
            ? manifest.viewerTimeline
            : undefined,
          sourceShowType: manifest.showType,
          generateStoryboard:
            manifest.generateStoryboard ?? snapSettings?.generateDvrStoryboards ?? true,
          vaultRoot: targetVaultRoot,
        });
        if (res.ok && res.item) {
          recoveredCount += 1;
          await fs.unlink(manifestPath).catch(() => {});
          this.onRecordingFinished({
            username: manifest.username,
            item: res.item,
            recovered: false,
          });
        } else {
          await fs.rename(manifestPath, `${manifestPath}.corrupt`).catch(async () => {
            await fs.unlink(manifestPath).catch(() => {});
          });
        }
      } catch {
        // leave manifest untouched on unexpected error
      } finally {
        this.recoveryInProgress = Math.max(0, this.recoveryInProgress - 1);
        await this.emitStatus();
      }
    }

    // 2) Legacy orphaned crash leftovers without a sidecar manifest
    for (const item of pendingFiles) {
      try {
        if (this.finalizingPaths.has(item.tsPath)) {
          continue;
        }
        const st = await fs.stat(item.tsPath).catch(() => null);
        if (!st || st.size < 16_384) {
          await fs.unlink(item.tsPath).catch(() => {});
          continue;
        }
        const dirs = getModelVaultDirs(vaultRoot, item.username);
        await fs.mkdir(dirs.recordingsDir, { recursive: true });
        const localBase = formatLocalRecordingBaseName(st.birthtime || new Date());
        const destMp4 = resolveUniqueMp4Path(dirs.recordingsDir, localBase, ' (recovered)');
        const recProbe = await probeMediaFile(this.ffmpegStatus, item.tsPath);
        const recRes = await this.finalizeTsFileWithProgress({
          taskId: `rec_${item.username}_${Date.now()}`,
          username: item.username,
          stagingTsParts: [item.tsPath],
          targetMp4Path: destMp4,
          durationHintSec: recProbe.durationSec,
          sourceSizeBytes: st.size,
          startedAtIso: st.birthtime.toISOString(),
          isRecovered: true,
          markers: [],
          generateStoryboard: snapSettings?.generateDvrStoryboards ?? true,
          vaultRoot,
        });
        if (recRes.ok && recRes.item) {
          recoveredCount += 1;
          this.onRecordingFinished({
            username: item.username,
            item: recRes.item,
            recovered: true,
          });
        } else {
          // Quarantine unrecoverable .ts files so startup doesn't loop 900s transcode on every boot
          await fs.rename(item.tsPath, `${item.tsPath}.corrupt`).catch(async () => {
            await fs.unlink(item.tsPath).catch(() => {});
          });
        }
      } catch {
        // leave file untouched if recovery threw unexpectedly
      } finally {
        this.recoveryInProgress = Math.max(0, this.recoveryInProgress - 1);
        await this.emitStatus();
      }
    }

    if (recoveredCount > 0) {
      this.onRecoveryNotice(
        `Saved ${recoveredCount} recording(s) to MP4 in Vault with metadata preserved.`
      );
    }
    return recoveredCount;
  }

  /**
   * Gracefully stops active FFmpeg processes on intentional quit, persists complete session metadata
   * (including viewerTimeline audience counts & spike markers) to *.pending-remux.json sidecars,
   * and defers heavy MP4 remux + storyboard generation until next WatchPulse startup.
   */
  async stopAllAndFinalize(timeoutMs = 5_500): Promise<void> {
    this.deferFinalizationOnQuit = true;
    this.stopTimers();

    const pendingSessions: ActiveSession[] = [];
    for (const [u, pending] of this.pendingReconnects.entries()) {
      this.clearPendingReconnect(u);
      pendingSessions.push(pending.session);
    }

    const activeList = Array.from(this.sessions.entries());
    const allToSave: ActiveSession[] = [...activeList.map(([, s]) => s), ...pendingSessions];
    if (allToSave.length === 0) return;

    if (activeList.length > 0) {
      const stopAllProcs = Promise.all(
        activeList.map(async ([u]) => {
          await this.stopRecording(u, false).catch(() => {});
        })
      );

      let timedOut = false;
      await Promise.race([
        stopAllProcs,
        new Promise<void>((resolve) =>
          setTimeout(() => {
            timedOut = true;
            resolve();
          }, timeoutMs)
        ),
      ]);

      if (timedOut) {
        for (const [, session] of activeList) {
          try {
            if (session.proc.exitCode === null && session.proc.signalCode === null) {
              session.proc.kill('SIGKILL');
            }
          } catch {
            // ignore
          }
        }
      }
    }

    const vaultRoot = resolveVaultRoot(this.latestPayload?.settings.dvr.vaultFolder);
    const generateStoryboard =
      this.latestPayload?.settings.snapshots.generateDvrStoryboards ?? true;

    for (const session of allToSave) {
      if (session.discardOnStop) continue;
      const existingParts: string[] = [];
      let totalBytes = 0;
      for (const p of session.tsParts) {
        const st = await fs.stat(p).catch(() => null);
        if (st && st.size >= 4096) {
          existingParts.push(path.resolve(p));
          totalBytes += st.size;
        }
      }
      if (existingParts.length === 0 || totalBytes < 8192) continue;

      const dirs = getModelVaultDirs(vaultRoot, session.username);
      await fs.mkdir(dirs.stagingDir, { recursive: true });
      const manifestName = `${Date.now()}_${session.username}_${Math.random()
        .toString(36)
        .slice(2, 6)}.pending-remux.json`;
      const manifestPath = path.join(dirs.stagingDir, manifestName);
      const tmpPath = `${manifestPath}.tmp`;
      const manifest: DvrPendingRemuxManifest = {
        version: 1,
        username: session.username,
        stagingTsParts: existingParts,
        targetMp4Path: session.targetMp4Path,
        startedAtIso: session.startedAtIso,
        durationHintSec: Math.max(1, Math.round((Date.now() - session.startedAtMs) / 1000)),
        sourceSizeBytes: totalBytes,
        qualityLabel: session.qualityLabel,
        isManual: session.isManual,
        showType: session.showType,
        generateStoryboard,
        vaultRoot,
        markers: session.markers,
        viewerPeak: session.viewerPeak,
        viewerTimeline: session.viewerTimeline,
        endedAtIso: new Date().toISOString(),
      };
      try {
        await fs.writeFile(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
        await fs.rename(tmpPath, manifestPath);
        diagLog.info('dvr', 'Saved deferred remux manifest with full metadata on quit', {
          username: session.username,
          parts: existingParts.length,
          bytes: totalBytes,
          markersCount: session.markers.length,
          timelinePoints: session.viewerTimeline.length,
          viewerPeak: session.viewerPeak,
        });
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {});
        diagLog.error('dvr', 'Failed to write deferred remux manifest on quit', {
          username: session.username,
          error: err instanceof Error ? err.message : 'Write failed',
        });
      }
    }
  }
}
