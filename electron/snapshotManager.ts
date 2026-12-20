import { net } from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { captureHlsSingleFrame } from './ffmpegUtils';
import { diagLog } from './diagnosticLogger';
import { enforceSnapshotPerModelCap } from './snapshotRetention';
import {
  DvrSyncPayload,
  FfmpegStatus,
  SnapshotCapturedEvent,
  SnapshotSettings,
  VaultSnapshotItem,
} from './types';
import {
  buildVaultMediaUrl,
  getModelVaultDirs,
  resolveVaultRoot,
  sanitizeVaultSegment,
  SnapshotSidecarMeta,
  writeSidecarMeta,
} from './vaultService';

interface ModelSessionTracker {
  sessionStartedAtMs: number;
  lastPublicSeenMs: number;
  initialCaptured: boolean;
  lastCaptureAtMs: number;
  retryAfterMs?: number;
  lastHash?: string;
}

function buildSnapshotTimestampSlug(): string {
  const now = new Date();
  const base = now
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .slice(0, 19);
  const ms = String(now.getMilliseconds()).padStart(3, '0');
  const rnd = Math.random().toString(36).slice(2, 5);
  return `${base}_${ms}_${rnd}`;
}

const SESSION_RESET_GAP_MS = 10 * 60 * 1000; // 10 min offline gap starts a new stream session
const MIN_VALID_IMAGE_BYTES = 4096;

function isPublicShow(show?: string): boolean {
  const s = (show || '').trim().toLowerCase();
  return s === '' || s === 'public' || s === 'free';
}

export class SnapshotManager {
  private sessions = new Map<string, ModelSessionTracker>();
  private inFlight = new Set<string>();
  private evaluating = false;
  private reEvaluatePending = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private latestPayload: DvrSyncPayload | null = null;
  private getFfmpeg: () => FfmpegStatus;
  private resolveStream: (username: string) => Promise<{ ok: boolean; hlsUrl?: string; error?: string }>;
  private onCaptured: (evt: SnapshotCapturedEvent) => void;

  constructor(opts: {
    getFfmpeg: () => FfmpegStatus;
    resolveStream: (username: string) => Promise<{ ok: boolean; hlsUrl?: string; error?: string }>;
    onCaptured: (evt: SnapshotCapturedEvent) => void;
  }) {
    this.getFfmpeg = opts.getFfmpeg;
    this.resolveStream = opts.resolveStream;
    this.onCaptured = opts.onCaptured;
  }

  start(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      void this.evaluateAutoSnapshots();
    }, 15_000);
  }

  stop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  updateState(payload: DvrSyncPayload): void {
    this.latestPayload = payload;
    const now = Date.now();
    const activeUsernames = new Set<string>();
    for (const m of payload.models) {
      const uname = sanitizeVaultSegment(m.username);
      activeUsernames.add(uname);
      const live =
        payload.liveRooms[uname] ||
        payload.liveRooms[m.username] ||
        payload.liveRooms[m.username.toLowerCase()];
      const livePublic = Boolean(live && isPublicShow(live.currentShow));
      const existing = this.sessions.get(uname);

      if (livePublic) {
        if (!existing || now - existing.lastPublicSeenMs > SESSION_RESET_GAP_MS) {
          this.sessions.set(uname, {
            sessionStartedAtMs: now,
            lastPublicSeenMs: now,
            initialCaptured: false,
            lastCaptureAtMs: existing?.lastCaptureAtMs ?? 0,
            retryAfterMs: undefined,
            lastHash: existing?.lastHash,
          });
        } else {
          existing.lastPublicSeenMs = now;
        }
      }
    }
    for (const key of this.sessions.keys()) {
      if (!activeUsernames.has(key)) {
        this.sessions.delete(key);
      }
    }
    void this.evaluateAutoSnapshots();
  }

  private async evaluateAutoSnapshots(): Promise<void> {
    if (this.evaluating) {
      this.reEvaluatePending = true;
      return;
    }
    this.evaluating = true;
    try {
      do {
        this.reEvaluatePending = false;
        await this.runEvaluateAutoSnapshotsPass();
      } while (this.reEvaluatePending);
    } finally {
      this.evaluating = false;
    }
  }

  private async runEvaluateAutoSnapshotsPass(): Promise<void> {
    const payload = this.latestPayload;
    if (!payload) return;
    const snapCfg: SnapshotSettings | undefined = payload.settings?.snapshots;
    if (!snapCfg || !snapCfg.enabled || snapCfg.scope === 'off') return;

    const now = Date.now();
    const initialDelayMs = Math.max(90, Math.min(240, snapCfg.initialDelaySec)) * 1000;
    const intervalMs = Math.max(5, snapCfg.intervalMin) * 60 * 1000;
    const targetTierSet = new Set(snapCfg.targetTierIds || []);
    const vaultRoot = resolveVaultRoot(payload.settings?.dvr?.vaultFolder);
    let dispatchedCount = 0;

    for (const model of payload.models) {
      if (this.inFlight.size >= 2) break; // keep background light across overlapping ticks
      if (snapCfg.scope === 'tiers' && !targetTierSet.has(model.tierId)) continue;

      const uname = sanitizeVaultSegment(model.username);
      if (this.inFlight.has(uname)) continue;

      const live =
        payload.liveRooms[uname] ||
        payload.liveRooms[model.username] ||
        payload.liveRooms[model.username.toLowerCase()];
      if (!live || !isPublicShow(live.currentShow)) continue;

      const tracker = this.sessions.get(uname);
      if (!tracker) continue;
      if (tracker.retryAfterMs && now < tracker.retryAfterMs) continue;

      const dueInitial =
        !tracker.initialCaptured && now - tracker.sessionStartedAtMs >= initialDelayMs;
      const duePeriodic =
        tracker.initialCaptured && now - tracker.lastCaptureAtMs >= intervalMs;

      if (!dueInitial && !duePeriodic) continue;

      dispatchedCount += 1;
      this.inFlight.add(uname);
      void this.captureBackgroundSnapshot(
        uname,
        vaultRoot,
        snapCfg,
        live.imageUrl,
        Boolean(model.thumbnailPinned),
        model.thumbnail || '',
        tracker
      ).finally(() => {
        this.inFlight.delete(uname);
      });
    }
    if (dispatchedCount > 0) {
      diagLog.info('snapshot', 'Dispatched auto-snapshot pass', {
        dispatchedCount,
        activeSessions: this.sessions.size,
      });
    }
  }

  private async captureBackgroundSnapshot(
    username: string,
    vaultRoot: string,
    snapCfg: SnapshotSettings,
    fallbackImageUrl: string,
    isPinned: boolean,
    currentPrimaryThumb: string,
    tracker: ModelSessionTracker
  ): Promise<void> {
    const dirs = getModelVaultDirs(vaultRoot, username);
    const destPath = path.join(dirs.snapshotsDir, `${buildSnapshotTimestampSlug()}_auto.jpg`);
    try {
      await fs.mkdir(dirs.snapshotsDir, { recursive: true });
      const ffmpeg = this.getFfmpeg();

      let captured = false;
      let streamFailReason: string | undefined;
      if (ffmpeg.available) {
        const resolved = await this.resolveStream(username);
        if (resolved.ok && resolved.hlsUrl) {
          captured = await captureHlsSingleFrame(ffmpeg, resolved.hlsUrl, destPath);
          if (!captured) streamFailReason = 'ffmpeg single-frame capture returned false';
        } else {
          streamFailReason = resolved.error || 'HLS resolve returned no URL';
        }
      }

      if (!captured && fallbackImageUrl && /^https?:\/\//i.test(fallbackImageUrl)) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10_000);
        try {
          const res = await net.fetch(fallbackImageUrl, { signal: controller.signal });
          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          if (res.ok && (!contentType || contentType.startsWith('image/'))) {
            const buf = Buffer.from(await res.arrayBuffer());
            if (buf.length >= MIN_VALID_IMAGE_BYTES) {
              await fs.writeFile(destPath, buf);
              captured = true;
            }
          }
        } catch (fallbackErr) {
          diagLog.warn('snapshot', 'Fallback thumbnail fetch failed', {
            username,
            error: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
          });
        } finally {
          clearTimeout(timer);
        }
      }

      if (!captured || !fsSync.existsSync(destPath)) {
        diagLog.warn('snapshot', 'Auto snapshot failed', {
          username,
          reason: streamFailReason || 'no fallback image captured',
        });
        tracker.retryAfterMs = Date.now() + 90_000;
        return;
      }

      const bytes = await fs.readFile(destPath);
      if (bytes.length < MIN_VALID_IMAGE_BYTES) {
        await fs.unlink(destPath).catch(() => {});
        tracker.retryAfterMs = Date.now() + 90_000;
        return;
      }

      tracker.initialCaptured = true;
      tracker.retryAfterMs = undefined;
      tracker.lastCaptureAtMs = Date.now();

      const hash = crypto.createHash('sha256').update(bytes).digest('hex');
      if (tracker.lastHash && tracker.lastHash === hash) {
        // Static / duplicate frame — discard silently
        await fs.unlink(destPath).catch(() => {});
        return;
      }
      tracker.lastHash = hash;

      const liveModel = this.latestPayload?.models.find(
        (m) => sanitizeVaultSegment(m.username) === username
      );
      const livePinned = liveModel ? Boolean(liveModel.thumbnailPinned) : isPinned;
      const livePrimaryThumb = liveModel?.thumbnail ?? currentPrimaryThumb;

      const item = await this.finalizeSnapshotFile({
        username,
        destPath,
        sizeBytes: bytes.length,
        source: 'auto',
        hash,
        isPinned: livePinned,
        currentPrimaryThumb: livePrimaryThumb,
        snapCfg,
      });

      const autoSetPrimary = Boolean(snapCfg.autoSelectPrimaryThumbnail && !livePinned);
      this.onCaptured({ username, item, autoSetPrimary });

      if (snapCfg.maxSnapshotsPerModel > 0) {
        await enforceSnapshotPerModelCap(
          dirs.snapshotsDir,
          snapCfg.maxSnapshotsPerModel,
          livePrimaryThumb
        );
      }
    } catch (err) {
      await fs.unlink(destPath).catch(() => {});
      diagLog.error('snapshot', 'Auto snapshot capture exception', {
        username,
        error: err instanceof Error ? err.message : String(err),
      });
      tracker.retryAfterMs = Date.now() + 90_000;
    }
  }

  async captureManualOrStreamSnapshot(params: {
    username: string;
    vaultRoot: string;
    snapCfg: SnapshotSettings;
    dataUrl?: string;
    source: 'manual' | 'auto' | 'dvr';
    isPinned: boolean;
    currentPrimaryThumb: string;
  }): Promise<SnapshotCapturedEvent | null> {
    const uname = sanitizeVaultSegment(params.username);
    const dirs = getModelVaultDirs(params.vaultRoot, uname);
    await fs.mkdir(dirs.snapshotsDir, { recursive: true });

    const suffix = params.source === 'manual' ? 'snap' : params.source;
    const destPath = path.join(dirs.snapshotsDir, `${buildSnapshotTimestampSlug()}_${suffix}.jpg`);

    let captured = false;
    if (params.dataUrl && params.dataUrl.startsWith('data:image/')) {
      const base64Part = params.dataUrl.split(',')[1];
      if (base64Part) {
        const buf = Buffer.from(base64Part, 'base64');
        if (buf.length >= MIN_VALID_IMAGE_BYTES) {
          await fs.writeFile(destPath, buf);
          captured = true;
        }
      }
    }

    if (!captured) {
      const ffmpeg = this.getFfmpeg();
      if (ffmpeg.available) {
        const resolved = await this.resolveStream(uname);
        if (resolved.ok && resolved.hlsUrl) {
          captured = await captureHlsSingleFrame(ffmpeg, resolved.hlsUrl, destPath);
        }
      }
    }

    if (!captured || !fsSync.existsSync(destPath)) {
      await fs.unlink(destPath).catch(() => {});
      diagLog.warn('snapshot', 'Manual/stream snapshot failed', {
        username: uname,
        source: params.source,
      });
      return null;
    }

    const bytes = await fs.readFile(destPath);
    if (bytes.length < MIN_VALID_IMAGE_BYTES) {
      await fs.unlink(destPath).catch(() => {});
      return null;
    }
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');

    const liveModel = this.latestPayload?.models.find(
      (m) => sanitizeVaultSegment(m.username) === uname
    );
    const livePinned = liveModel ? Boolean(liveModel.thumbnailPinned) : params.isPinned;
    const livePrimaryThumb = liveModel?.thumbnail ?? params.currentPrimaryThumb;

    const item = await this.finalizeSnapshotFile({
      username: uname,
      destPath,
      sizeBytes: bytes.length,
      source: params.source,
      hash,
      isPinned: livePinned,
      currentPrimaryThumb: livePrimaryThumb,
      snapCfg: params.snapCfg,
    });

    const autoSetPrimary = Boolean(
      params.snapCfg.autoSelectPrimaryThumbnail && !livePinned
    );
    const evt: SnapshotCapturedEvent = {
      username: uname,
      item,
      autoSetPrimary,
    };
    this.onCaptured(evt);

    if (params.snapCfg.maxSnapshotsPerModel > 0) {
      await enforceSnapshotPerModelCap(
        dirs.snapshotsDir,
        params.snapCfg.maxSnapshotsPerModel,
        livePrimaryThumb
      );
    }

    return evt;
  }

  private async finalizeSnapshotFile(opts: {
    username: string;
    destPath: string;
    sizeBytes: number;
    source: 'auto' | 'manual' | 'dvr';
    hash: string;
    isPinned: boolean;
    currentPrimaryThumb: string;
    snapCfg: SnapshotSettings;
  }): Promise<VaultSnapshotItem> {
    const id = `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const createdAt = new Date().toISOString();
    const meta: SnapshotSidecarMeta = {
      id,
      username: opts.username,
      createdAt,
      isStarred: false,
      source: opts.source,
      hash: opts.hash,
    };
    await writeSidecarMeta(opts.destPath, meta);
    const mediaUrl = buildVaultMediaUrl(opts.destPath);
    const willBecomePrimary = Boolean(
      opts.snapCfg.autoSelectPrimaryThumbnail && !opts.isPinned
    );

    return {
      id,
      username: opts.username,
      fileName: path.basename(opts.destPath),
      filePath: opts.destPath,
      mediaUrl,
      createdAt,
      sizeBytes: opts.sizeBytes,
      isStarred: false,
      isPrimary: willBecomePrimary || opts.currentPrimaryThumb === mediaUrl,
      source: opts.source,
    };
  }

  // Retention logic delegated to standalone exported helper enforceSnapshotPerModelCap in snapshotRetention.ts.
}
