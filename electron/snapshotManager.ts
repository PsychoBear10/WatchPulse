import { net } from 'electron';
import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { captureHlsSingleFrame } from './ffmpegUtils';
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
  readSidecarMeta,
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
  lastHash?: string;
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
  private tickTimer: NodeJS.Timeout | null = null;
  private latestPayload: DvrSyncPayload | null = null;
  private getFfmpeg: () => FfmpegStatus;
  private resolveStream: (username: string) => Promise<{ ok: boolean; hlsUrl?: string }>;
  private onCaptured: (evt: SnapshotCapturedEvent) => void;

  constructor(opts: {
    getFfmpeg: () => FfmpegStatus;
    resolveStream: (username: string) => Promise<{ ok: boolean; hlsUrl?: string }>;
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
    for (const m of payload.models) {
      const uname = sanitizeVaultSegment(m.username);
      const live = payload.liveRooms[uname] || payload.liveRooms[m.username.toLowerCase()];
      const livePublic = Boolean(live && isPublicShow(live.currentShow));
      const existing = this.sessions.get(uname);

      if (livePublic) {
        if (!existing || now - existing.lastPublicSeenMs > SESSION_RESET_GAP_MS) {
          this.sessions.set(uname, {
            sessionStartedAtMs: now,
            lastPublicSeenMs: now,
            initialCaptured: false,
            lastCaptureAtMs: existing?.lastCaptureAtMs ?? 0,
            lastHash: existing?.lastHash,
          });
        } else {
          existing.lastPublicSeenMs = now;
        }
      }
    }
    void this.evaluateAutoSnapshots();
  }

  private async evaluateAutoSnapshots(): Promise<void> {
    const payload = this.latestPayload;
    if (!payload) return;
    const snapCfg: SnapshotSettings = payload.settings.snapshots;
    if (!snapCfg.enabled || snapCfg.scope === 'off') return;

    const now = Date.now();
    const initialDelayMs = Math.max(90, Math.min(240, snapCfg.initialDelaySec)) * 1000;
    const intervalMs = Math.max(5, snapCfg.intervalMin) * 60 * 1000;
    const targetTierSet = new Set(snapCfg.targetTierIds || []);
    const vaultRoot = resolveVaultRoot(payload.settings.dvr.vaultFolder);

    let launched = 0;
    for (const model of payload.models) {
      if (launched >= 2) break; // keep background light
      if (snapCfg.scope === 'tiers' && !targetTierSet.has(model.tierId)) continue;

      const uname = sanitizeVaultSegment(model.username);
      if (this.inFlight.has(uname)) continue;

      const live = payload.liveRooms[uname] || payload.liveRooms[model.username.toLowerCase()];
      if (!live || !isPublicShow(live.currentShow)) continue;

      const tracker = this.sessions.get(uname);
      if (!tracker) continue;

      const dueInitial =
        !tracker.initialCaptured && now - tracker.sessionStartedAtMs >= initialDelayMs;
      const duePeriodic =
        tracker.initialCaptured && now - tracker.lastCaptureAtMs >= intervalMs;

      if (!dueInitial && !duePeriodic) continue;

      launched += 1;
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
    await fs.mkdir(dirs.snapshotsDir, { recursive: true });

    const tsSlug = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .replace('T', '_')
      .slice(0, 19);
    const destPath = path.join(dirs.snapshotsDir, `${tsSlug}_auto.jpg`);
    const ffmpeg = this.getFfmpeg();

    let captured = false;
    if (ffmpeg.available) {
      const resolved = await this.resolveStream(username);
      if (resolved.ok && resolved.hlsUrl) {
        captured = await captureHlsSingleFrame(ffmpeg, resolved.hlsUrl, destPath);
      }
    }

    if (!captured && fallbackImageUrl && /^https?:\/\//i.test(fallbackImageUrl)) {
      try {
        const res = await net.fetch(fallbackImageUrl);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length >= MIN_VALID_IMAGE_BYTES) {
            await fs.writeFile(destPath, buf);
            captured = true;
          }
        }
      } catch {
        // ignore fallback image error
      }
    }

    tracker.initialCaptured = true;
    tracker.lastCaptureAtMs = Date.now();

    if (!captured || !fsSync.existsSync(destPath)) {
      return;
    }

    const bytes = await fs.readFile(destPath);
    if (bytes.length < MIN_VALID_IMAGE_BYTES) {
      await fs.unlink(destPath).catch(() => {});
      return;
    }

    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    if (tracker.lastHash && tracker.lastHash === hash) {
      // Static / duplicate frame — discard silently
      await fs.unlink(destPath).catch(() => {});
      return;
    }
    tracker.lastHash = hash;

    const item = await this.finalizeSnapshotFile({
      username,
      destPath,
      sizeBytes: bytes.length,
      source: 'auto',
      hash,
      isPinned,
      currentPrimaryThumb,
      snapCfg,
    });

    const autoSetPrimary = Boolean(snapCfg.autoSelectPrimaryThumbnail && !isPinned);
    this.onCaptured({ username, item, autoSetPrimary });

    if (snapCfg.maxSnapshotsPerModel > 0) {
      await this.enforcePerModelCap(
        dirs.snapshotsDir,
        snapCfg.maxSnapshotsPerModel,
        autoSetPrimary ? item.mediaUrl : currentPrimaryThumb
      );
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

    const tsSlug = new Date()
      .toISOString()
      .replace(/[:.]/g, '-')
      .replace('T', '_')
      .slice(0, 19);
    const suffix = params.source === 'manual' ? 'snap' : params.source;
    const destPath = path.join(dirs.snapshotsDir, `${tsSlug}_${suffix}.jpg`);

    let captured = false;
    if (params.dataUrl && params.dataUrl.startsWith('data:image/')) {
      const base64Part = params.dataUrl.split(',')[1];
      if (base64Part) {
        const buf = Buffer.from(base64Part, 'base64');
        if (buf.length > 512) {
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
      return null;
    }

    const bytes = await fs.readFile(destPath);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');

    const item = await this.finalizeSnapshotFile({
      username: uname,
      destPath,
      sizeBytes: bytes.length,
      source: params.source,
      hash,
      isPinned: params.isPinned,
      currentPrimaryThumb: params.currentPrimaryThumb,
      snapCfg: params.snapCfg,
    });

    const autoSetPrimary = Boolean(
      params.snapCfg.autoSelectPrimaryThumbnail && !params.isPinned
    );
    const evt: SnapshotCapturedEvent = {
      username: uname,
      item,
      autoSetPrimary,
    };
    this.onCaptured(evt);

    if (params.snapCfg.maxSnapshotsPerModel > 0) {
      await this.enforcePerModelCap(
        dirs.snapshotsDir,
        params.snapCfg.maxSnapshotsPerModel,
        autoSetPrimary ? item.mediaUrl : params.currentPrimaryThumb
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

  private async enforcePerModelCap(
    snapshotsDir: string,
    cap: number,
    primaryThumbUrl: string
  ): Promise<void> {
    let entries: fsSync.Dirent[] = [];
    try {
      entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
    } catch {
      return;
    }

    const items: Array<{ fullPath: string; mtimeMs: number; protected: boolean }> = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) continue;
      const fullPath = path.join(snapshotsDir, entry.name);
      const mediaUrl = buildVaultMediaUrl(fullPath);
      const st = await fs.stat(fullPath).catch(() => null);
      if (!st) continue;
      const meta = await readSidecarMeta<SnapshotSidecarMeta>(fullPath);
      const isProtected =
        Boolean(meta?.isStarred) ||
        Boolean(
          primaryThumbUrl &&
            (primaryThumbUrl === mediaUrl ||
              decodeURIComponent(primaryThumbUrl).includes(path.resolve(fullPath)))
        );
      items.push({ fullPath, mtimeMs: st.mtimeMs, protected: isProtected });
    }

    if (items.length <= cap) return;
    const removable = items
      .filter((i) => !i.protected)
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
    let excess = items.length - cap;
    for (const target of removable) {
      if (excess <= 0) break;
      await fs.unlink(target.fullPath).catch(() => {});
      await fs.unlink(`${target.fullPath}.meta.json`).catch(() => {});
      excess -= 1;
    }
  }
}
