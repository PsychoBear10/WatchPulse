import { ChildProcess, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS,
  HLS_FFMPEG_PERMISSIVE_ARGS,
  STREAM_BROWSER_UA,
  generateStoryboardStrip,
  probeMediaFile,
  runFfmpegCommand,
} from './ffmpegUtils';
import {
  ActiveExternalVodDownload,
  FfmpegStatus,
  VaultRecordingItem,
} from './types';
import {
  RecordingSidecarMeta,
  STORYBOARD_FORMAT_VERSION,
  buildVaultMediaUrl,
  getModelVaultDirs,
  resolveUniqueMp4Path,
  sanitizeEditableClipName,
  sanitizeVaultSegment,
  writeSidecarMeta,
} from './vaultService';
import { resolveExternalVodStream } from './vodResolver';

interface InternalDownloadJob {
  state: ActiveExternalVodDownload;
  proc: ChildProcess | null;
  canceled: boolean;
  destPath: string;
}

function parseHmsDuration(text: string): number {
  const m = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return (
    Number.parseInt(m[1], 10) * 3600 +
    Number.parseInt(m[2], 10) * 60 +
    Number.parseFloat(m[3])
  );
}

export class VodDownloadManager {
  private jobs = new Map<string, InternalDownloadJob>();
  private getVaultRoot: () => string;
  private getFfmpeg: () => FfmpegStatus;
  private onDownloadsChanged: (list: ActiveExternalVodDownload[]) => void;
  private onFinished: (res: {
    username: string;
    item?: VaultRecordingItem;
    error?: string;
  }) => void;

  constructor(opts: {
    getVaultRoot: () => string;
    getFfmpeg: () => FfmpegStatus;
    onDownloadsChanged: (list: ActiveExternalVodDownload[]) => void;
    onFinished: (res: {
      username: string;
      item?: VaultRecordingItem;
      error?: string;
    }) => void;
  }) {
    this.getVaultRoot = opts.getVaultRoot;
    this.getFfmpeg = opts.getFfmpeg;
    this.onDownloadsChanged = opts.onDownloadsChanged;
    this.onFinished = opts.onFinished;
  }

  getActiveDownloads(): ActiveExternalVodDownload[] {
    return Array.from(this.jobs.values()).map((j) => ({ ...j.state }));
  }

  private emitChanged(): void {
    this.onDownloadsChanged(this.getActiveDownloads());
  }

  async startDownload(params: {
    username: string;
    entryId: string;
    urlOrPath: string;
    title?: string;
    rawStreamUrl?: string;
    headers?: Record<string, string>;
    generateStoryboard?: boolean;
  }): Promise<{ started: boolean; downloadId?: string; error?: string }> {
    // Deduplicate active download of the same entry
    for (const j of this.jobs.values()) {
      if (j.state.entryId === params.entryId) {
        return { started: true, downloadId: j.state.id };
      }
    }

    const ffmpeg = this.getFfmpeg();
    if (!ffmpeg.available || !ffmpeg.ffmpegPath) {
      return { started: false, error: 'FFmpeg is required to download External VOD streams.' };
    }
    if (/^https?:\/\/(?:[^/]+\.)?mega\.(?:nz|co\.nz)\//i.test(params.urlOrPath)) {
      return {
        started: false,
        error: 'Mega.nz embeds use browser decryption and stream directly inside WatchPulse.',
      };
    }

    const id = `voddl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const safeUser = sanitizeVaultSegment(params.username);
    const title = params.title?.trim() || 'External VOD';

    const state: ActiveExternalVodDownload = {
      id,
      entryId: params.entryId,
      username: safeUser,
      title,
      urlOrPath: params.urlOrPath,
      phase: params.rawStreamUrl ? 'downloading' : 'resolving',
      progressPct: 0,
      downloadedBytes: 0,
      outTimeSec: 0,
      durationSec: 0,
      speedText: '',
      startedAtMs: Date.now(),
    };

    const job: InternalDownloadJob = {
      state,
      proc: null,
      canceled: false,
      destPath: '',
    };
    this.jobs.set(id, job);
    this.emitChanged();

    void this.runJob(job, params, ffmpeg);
    return { started: true, downloadId: id };
  }

  cancelDownload(idOrEntryId: string): boolean {
    for (const [id, job] of this.jobs.entries()) {
      if (id === idOrEntryId || job.state.entryId === idOrEntryId) {
        job.canceled = true;
        const proc = job.proc;
        const destPath = job.destPath;
        const unlinkAfterClose = async () => {
          if (!destPath) return;
          for (let i = 0; i < 6; i++) {
            try {
              if (!fsSync.existsSync(destPath)) return;
              await fs.unlink(destPath);
              return;
            } catch {
              await new Promise((r) => setTimeout(r, 80 * (i + 1)));
            }
          }
        };
        if (proc && proc.exitCode === null && proc.signalCode === null) {
          proc.once('close', () => {
            void unlinkAfterClose();
          });
          try {
            proc.kill('SIGKILL');
          } catch {
            void unlinkAfterClose();
          }
        } else if (destPath && fsSync.existsSync(destPath)) {
          void unlinkAfterClose();
        }
        this.jobs.delete(id);
        this.emitChanged();
        return true;
      }
    }
    return false;
  }

  stopAll(): void {
    for (const id of Array.from(this.jobs.keys())) {
      this.cancelDownload(id);
    }
  }

  private async runJob(
    job: InternalDownloadJob,
    params: {
      username: string;
      entryId: string;
      urlOrPath: string;
      title?: string;
      rawStreamUrl?: string;
      headers?: Record<string, string>;
      generateStoryboard?: boolean;
    },
    ffmpeg: FfmpegStatus
  ): Promise<void> {
    const safeUser = job.state.username;
    try {
      let targetUrl = params.rawStreamUrl || '';
      let targetHeaders = params.headers;
      let proxyFallbackUrl = '';

      if (!targetUrl) {
        let localCandidate = String(params.urlOrPath || '').trim();
        if (
          (localCandidate.startsWith('"') && localCandidate.endsWith('"')) ||
          (localCandidate.startsWith("'") && localCandidate.endsWith("'"))
        ) {
          localCandidate = localCandidate.slice(1, -1).trim();
        }
        if (/^file:\/\//i.test(localCandidate)) {
          try {
            localCandidate = fileURLToPath(localCandidate);
          } catch {
            // keep localCandidate as-is
          }
        }
        if (localCandidate && !/^https?:\/\//i.test(localCandidate)) {
          const resolvedPath = path.resolve(localCandidate);
          if (!fsSync.existsSync(resolvedPath)) {
            this.jobs.delete(job.state.id);
            this.emitChanged();
            this.onFinished({
              username: safeUser,
              error: 'Local video file does not exist.',
            });
            return;
          }
          targetUrl = resolvedPath;
        } else {
          const resolved = await resolveExternalVodStream(params.urlOrPath);
          if (job.canceled) return;
          if (!resolved.ok || (!resolved.rawStreamUrl && !resolved.streamUrl)) {
            this.jobs.delete(job.state.id);
            this.emitChanged();
            this.onFinished({
              username: safeUser,
              error: resolved.error || 'Could not resolve playable stream URL.',
            });
            return;
          }
          targetUrl = resolved.rawStreamUrl || resolved.streamUrl || '';
          proxyFallbackUrl = resolved.streamUrl || '';
          targetHeaders = resolved.headers;
        }
      }

      const vaultRoot = this.getVaultRoot();
      const dirs = getModelVaultDirs(vaultRoot, safeUser);
      await fs.mkdir(dirs.recordingsDir, { recursive: true });
      await fs.mkdir(dirs.storyboardsDir, { recursive: true });

      const tsSlug = new Date()
        .toISOString()
        .replace(/[:.]/g, '-')
        .replace('T', '_')
        .slice(0, 19);
      const titleSlug = params.title
        ? '_' +
          sanitizeEditableClipName(params.title)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .slice(0, 32)
        : '';
      const destPath = resolveUniqueMp4Path(dirs.recordingsDir, `${tsSlug}_vod${titleSlug}`);
      const destFileName = path.basename(destPath);
      job.destPath = destPath;

      job.state.phase = 'downloading';
      this.emitChanged();

      // Quick probe for total duration when remote URL doesn't emit it fast enough
      const isRemoteTarget = /^https?:\/\//i.test(targetUrl);
      const hdrLines = Object.entries(targetHeaders || {})
        .filter(([k, v]) => Boolean(v) && k.toLowerCase() !== 'user-agent')
        .map(([k, v]) => `${k}: ${v}`)
        .join('\r\n');
      const ffmpegHeaders = hdrLines ? `${hdrLines}\r\n` : '';
      const uaEntry = Object.entries(targetHeaders || {}).find(
        ([k, v]) => k.toLowerCase() === 'user-agent' && Boolean(v)
      );
      const ua = uaEntry?.[1] || STREAM_BROWSER_UA;

      const probeRemote = async (inputUrl: string, perm: string[]) => {
        const res = await runFfmpegCommand(
          ffmpeg.ffmpegPath!,
          [
            '-hide_banner',
            ...(/^https?:\/\//i.test(inputUrl)
              ? [
                  ...perm,
                  '-user_agent',
                  ua,
                  ...(ffmpegHeaders ? ['-headers', ffmpegHeaders] : []),
                  '-rw_timeout',
                  '10000000',
                ]
              : []),
            '-i',
            inputUrl,
          ],
          10_000
        );
        return parseHmsDuration(res.stderr);
      };

      const probedDur = await probeRemote(
        targetUrl,
        isRemoteTarget ? HLS_FFMPEG_PERMISSIVE_ARGS : []
      ).catch(() => 0);
      if (job.canceled) return;
      if (probedDur > 0) {
        job.state.durationSec = probedDur;
        this.emitChanged();
      }

      const spawnDownload = (
        inputUrl: string,
        permissiveArgs: string[],
        withBsf: boolean
      ): Promise<{ ok: boolean; stderr: string }> => {
        return new Promise((resolve) => {
          const isRemoteInput = /^https?:\/\//i.test(inputUrl);
          const args = [
            '-y',
            '-hide_banner',
            '-loglevel',
            'info',
            ...(isRemoteInput
              ? [
                  ...permissiveArgs,
                  '-user_agent',
                  ua,
                  ...(ffmpegHeaders ? ['-headers', ffmpegHeaders] : []),
                  '-rw_timeout',
                  '20000000',
                ]
              : []),
            '-i',
            inputUrl,
            '-c',
            'copy',
            ...(withBsf ? ['-bsf:a', 'aac_adtstoasc'] : []),
            '-avoid_negative_ts',
            'make_zero',
            '-movflags',
            '+faststart',
            '-progress',
            'pipe:1',
            '-nostats',
            destPath,
          ];

          let stderr = '';
          let lastEmitMs = 0;
          const proc = spawn(ffmpeg.ffmpegPath!, args, {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          job.proc = proc;

          let stdoutBuf = '';
          proc.stdout?.on('data', (chunk: Buffer) => {
            stdoutBuf += chunk.toString('utf8');
            const lines = stdoutBuf.split(/\r?\n/);
            stdoutBuf = lines.pop() ?? '';
            let dirty = false;
            for (const line of lines) {
              const eq = line.indexOf('=');
              if (eq <= 0) continue;
              const k = line.slice(0, eq).trim();
              const v = line.slice(eq + 1).trim();
              if (k === 'out_time_us' || k === 'out_time_ms') {
                const micro = Number.parseInt(v, 10);
                if (Number.isFinite(micro) && micro >= 0) {
                  job.state.outTimeSec = micro / 1_000_000;
                  if (job.state.durationSec > 0) {
                    job.state.progressPct = Math.min(
                      99,
                      Math.round((job.state.outTimeSec / job.state.durationSec) * 100)
                    );
                  }
                  dirty = true;
                }
              } else if (k === 'out_time') {
                const hm = v.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
                if (hm) {
                  const sec =
                    Number.parseInt(hm[1], 10) * 3600 +
                    Number.parseInt(hm[2], 10) * 60 +
                    Number.parseFloat(hm[3]);
                  if (Number.isFinite(sec) && sec >= 0) {
                    job.state.outTimeSec = sec;
                    if (job.state.durationSec > 0) {
                      job.state.progressPct = Math.min(
                        99,
                        Math.round((sec / job.state.durationSec) * 100)
                      );
                    }
                    dirty = true;
                  }
                }
              } else if (k === 'total_size') {
                const sz = Number.parseInt(v, 10);
                if (Number.isFinite(sz) && sz >= 0) {
                  job.state.downloadedBytes = sz;
                  dirty = true;
                }
              } else if (k === 'speed') {
                job.state.speedText = v;
              }
            }
            const now = Date.now();
            if (dirty && now - lastEmitMs > 350) {
              lastEmitMs = now;
              this.emitChanged();
            }
          });

          proc.stderr?.on('data', (chunk: Buffer) => {
            const txt = chunk.toString('utf8');
            if (stderr.length < 16_384) stderr += txt;
            if (job.state.durationSec <= 0) {
              const d = parseHmsDuration(txt);
              if (d > 0) {
                job.state.durationSec = d;
                this.emitChanged();
              }
            }
          });

          proc.on('error', (err) => {
            resolve({ ok: false, stderr: err.message });
          });

          proc.on('close', (code) => {
            job.proc = null;
            resolve({ ok: code === 0, stderr });
          });
        });
      };

      // Attempt 1: permissive FFmpeg 8.1+ flags + aac_adtstoasc
      let runRes = await spawnDownload(targetUrl, HLS_FFMPEG_PERMISSIVE_ARGS, true);
      if (job.canceled) return;
      if (!runRes.ok && /Unrecognized option|Option not found/i.test(runRes.stderr)) {
        runRes = await spawnDownload(targetUrl, HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, true);
      }
      // Attempt 2: without aac_adtstoasc bsf filter
      if (!runRes.ok || !fsSync.existsSync(destPath)) {
        runRes = await spawnDownload(targetUrl, HLS_FFMPEG_PERMISSIVE_ARGS, false);
        if (!runRes.ok && /Unrecognized option|Option not found/i.test(runRes.stderr)) {
          runRes = await spawnDownload(targetUrl, HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, false);
        }
      }
      // Attempt 3: loopback proxy URL fallback if CDN rejected FFmpeg headers/TLS directly
      if ((!runRes.ok || !fsSync.existsSync(destPath)) && proxyFallbackUrl && proxyFallbackUrl !== targetUrl) {
        runRes = await spawnDownload(proxyFallbackUrl, HLS_FFMPEG_PERMISSIVE_ARGS, false);
        if (!runRes.ok && /Unrecognized option|Option not found/i.test(runRes.stderr)) {
          runRes = await spawnDownload(proxyFallbackUrl, HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, false);
        }
      }
      if (job.canceled) {
        await fs.unlink(destPath).catch(() => {});
        return;
      }

      const finalStat = fsSync.existsSync(destPath)
        ? await fs.stat(destPath).catch(() => null)
        : null;
      if (!runRes.ok || !finalStat || finalStat.size <= 1024) {
        await fs.unlink(destPath).catch(() => {});
        this.jobs.delete(job.state.id);
        this.emitChanged();
        this.onFinished({
          username: safeUser,
          error: runRes.stderr || 'Failed to download External VOD.',
        });
        return;
      }

      job.state.phase = 'finalizing';
      job.state.progressPct = 100;
      this.emitChanged();

      const probe = await probeMediaFile(ffmpeg, destPath);
      if (job.canceled) {
        await fs.unlink(destPath).catch(() => {});
        return;
      }
      const storyboardName = `${destFileName}.strip.jpg`;
      const storyboardPath = path.join(dirs.storyboardsDir, storyboardName);
      const hasStoryboard =
        params.generateStoryboard !== false
          ? await generateStoryboardStrip(
              ffmpeg,
              destPath,
              probe.durationSec,
              storyboardPath
            )
          : false;

      if (job.canceled) {
        await fs.unlink(destPath).catch(() => {});
        if (hasStoryboard) await fs.unlink(storyboardPath).catch(() => {});
        return;
      }

      const meta: RecordingSidecarMeta = {
        id: `vod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        username: safeUser,
        createdAt: new Date().toISOString(),
        isClip: false,
        isRecovered: false,
        isStarred: false,
        durationSec: probe.durationSec,
        width: probe.width,
        height: probe.height,
        hasAudio: probe.hasAudio,
        sizeBytes: probe.sizeBytes,
        storyboardFileName: hasStoryboard ? storyboardName : undefined,
        storyboardVersion: hasStoryboard ? STORYBOARD_FORMAT_VERSION : undefined,
        markers: [],
        sourceShowType: 'external_vod',
      };
      await writeSidecarMeta(destPath, meta);

      const item: VaultRecordingItem = {
        id: meta.id,
        username: safeUser,
        fileName: destFileName,
        filePath: destPath,
        mediaUrl: buildVaultMediaUrl(destPath),
        createdAt: meta.createdAt,
        durationSec: probe.durationSec,
        sizeBytes: probe.sizeBytes,
        width: probe.width,
        height: probe.height,
        hasAudio: probe.hasAudio,
        isClip: false,
        isRecovered: false,
        isStarred: false,
        storyboardUrl: hasStoryboard ? buildVaultMediaUrl(storyboardPath) : undefined,
        markers: [],
        sourceShowType: 'external_vod',
      };

      this.jobs.delete(job.state.id);
      this.emitChanged();
      this.onFinished({ username: safeUser, item });
    } catch (err) {
      if (job.destPath) {
        await fs.unlink(job.destPath).catch(() => {});
      }
      if (job.canceled) return;
      this.jobs.delete(job.state.id);
      this.emitChanged();
      this.onFinished({
        username: safeUser,
        error: err instanceof Error ? err.message : 'External VOD download failed.',
      });
    }
  }
}
