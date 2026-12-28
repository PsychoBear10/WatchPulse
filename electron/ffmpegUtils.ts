import { net } from 'electron';
import { execFile, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { DvrQualityCap, FfmpegStatus } from './types';
import {
  FfmpegProgressUpdate,
  createFfmpegProgressParser,
  getStoryboardTileCount,
} from './ffmpegProgressHelpers';
import { liveHlsRelay } from './liveHlsRelay';

export { createFfmpegProgressParser, getStoryboardTileCount };
export type { FfmpegProgressUpdate };

const execFileAsync = promisify(execFile);

export interface MediaProbeInfo {
  durationSec: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  sizeBytes: number;
}

function findCompanionFfprobe(ffmpegPath: string): string | undefined {
  if (!ffmpegPath) return undefined;
  const ext = process.platform === 'win32' ? '.exe' : '';
  const hasDir = path.dirname(ffmpegPath) !== '.' && (ffmpegPath.includes('/') || ffmpegPath.includes('\\'));
  if (!hasDir) {
    // When resolved via bare 'ffmpeg', look up sibling ffprobe on PATH instead of CWD
    const pathEnv = process.env.PATH || '';
    for (const dirEntry of pathEnv.split(path.delimiter)) {
      const cleanDir = dirEntry.trim();
      if (!cleanDir) continue;
      const candidate = path.join(cleanDir, `ffprobe${ext}`);
      if (fsSync.existsSync(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }
  const dir = path.dirname(ffmpegPath);
  const candidate = path.join(dir, `ffprobe${ext}`);
  if (fsSync.existsSync(candidate)) {
    return candidate;
  }
  return undefined;
}

function findWingetFfmpeg(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const commonStaticDirs = [
    path.join(localAppData, 'Microsoft', 'WinGet', 'Packages'),
    'C:\\ffmpeg\\bin',
    'C:\\Program Files\\ffmpeg\\bin',
    path.join(os.homedir(), 'scoop', 'apps', 'ffmpeg', 'current', 'bin'),
    'C:\\ProgramData\\chocolatey\\bin',
  ];

  for (const base of commonStaticDirs) {
    if (!fsSync.existsSync(base)) continue;
    const direct = path.join(base, 'ffmpeg.exe');
    if (fsSync.existsSync(direct)) return direct;

    // Look 2 levels deep inside WinGet packages (e.g. Gyan.FFmpeg.../ffmpeg-x.y-full_build/bin/ffmpeg.exe)
    try {
      const entries = fsSync.readdirSync(base, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.toLowerCase().includes('ffmpeg')) continue;
        const pkgDir = path.join(base, entry.name);
        const subBin = path.join(pkgDir, 'bin', 'ffmpeg.exe');
        if (fsSync.existsSync(subBin)) return subBin;

        try {
          const nested = fsSync.readdirSync(pkgDir, { withFileTypes: true });
          for (const inner of nested) {
            if (!inner.isDirectory()) continue;
            const nestedBin = path.join(pkgDir, inner.name, 'bin', 'ffmpeg.exe');
            if (fsSync.existsSync(nestedBin)) return nestedBin;
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
  return undefined;
}

async function testFfmpegBinary(
  binPath: string
): Promise<{ ok: boolean; version?: string }> {
  try {
    const { stdout } = await execFileAsync(binPath, ['-version'], {
      timeout: 5000,
      windowsHide: true,
    });
    const firstLine = stdout.split(/\r?\n/)[0] || '';
    const verMatch = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    return {
      ok: true,
      version: verMatch?.[1] || firstLine.trim() || 'Detected',
    };
  } catch {
    return { ok: false };
  }
}

export async function detectFfmpeg(customPath?: string): Promise<FfmpegStatus> {
  const candidates: Array<{
    bin: string;
    source: FfmpegStatus['source'];
  }> = [];

  if (customPath && customPath.trim()) {
    candidates.push({ bin: customPath.trim(), source: 'custom' });
  }

  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (process.resourcesPath) {
    const resBin = path.join(process.resourcesPath, exeName);
    if (fsSync.existsSync(resBin)) {
      candidates.push({ bin: resBin, source: 'bundled' });
    }
  }

  // Try system PATH via `where.exe` on Windows or `which` on POSIX
  try {
    const locator = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = await execFileAsync(locator, ['ffmpeg'], {
      timeout: 3000,
      windowsHide: true,
    });
    const found = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && fsSync.existsSync(l));
    for (const p of found) {
      candidates.push({ bin: p, source: 'path' });
    }
  } catch {
    // not in PATH
  }

  const wingetBin = findWingetFfmpeg();
  if (wingetBin) {
    candidates.push({ bin: wingetBin, source: 'winget' });
  }

  // Also test bare command as fallback
  candidates.push({ bin: 'ffmpeg', source: 'path' });

  const seen = new Set<string>();
  for (const item of candidates) {
    const normalized = item.bin.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);

    const check = await testFfmpegBinary(item.bin);
    if (check.ok) {
      return {
        available: true,
        ffmpegPath: item.bin,
        ffprobePath: findCompanionFfprobe(item.bin),
        version: check.version,
        source: item.source,
      };
    }
  }

  return {
    available: false,
    source: 'none',
    error: 'FFmpeg not found. Install FFmpeg or browse to ffmpeg.exe in Settings.',
  };
}

export async function runFfmpegCommand(
  ffmpegPath: string,
  args: string[],
  timeoutMs = 120_000,
  onProgress?: (update: FfmpegProgressUpdate) => void
): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = '';
    const proc = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', onProgress ? 'pipe' : 'ignore', 'pipe'],
    });

    if (onProgress && proc.stdout) {
      const feed = createFfmpegProgressParser(onProgress);
      proc.stdout.on('data', (chunk: Buffer) => {
        feed(chunk.toString('utf8'));
      });
    }

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve({ ok: false, stderr: `${stderr}\nTimed out after ${timeoutMs}ms` });
    }, timeoutMs);

    proc.stderr?.on('data', (chunk: Buffer) => {
      const txt = chunk.toString('utf8');
      if (txt) {
        stderr = (stderr + txt).slice(-16_384);
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stderr: err.message });
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stderr });
    });
  });
}

export async function probeMediaFile(
  ffmpegStatus: FfmpegStatus,
  filePath: string
): Promise<MediaProbeInfo> {
  let sizeBytes = 0;
  try {
    const st = await fs.stat(filePath);
    sizeBytes = st.size;
  } catch {
    // ignore
  }

  if (ffmpegStatus.ffprobePath) {
    try {
      const { stdout } = await execFileAsync(
        ffmpegStatus.ffprobePath,
        [
          '-v',
          'quiet',
          '-print_format',
          'json',
          '-show_format',
          '-show_streams',
          filePath,
        ],
        { timeout: 15_000, windowsHide: true }
      );
      const parsed = JSON.parse(stdout) as {
        format?: { duration?: string };
        streams?: Array<{
          codec_type?: string;
          width?: number;
          height?: number;
        }>;
      };
      const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
      const videoStream = streams.find((s) => s.codec_type === 'video');
      const audioStream = streams.find((s) => s.codec_type === 'audio');
      const dur = Number.parseFloat(parsed.format?.duration || '0');
      return {
        durationSec: Number.isFinite(dur) && dur > 0 ? Math.round(dur * 10) / 10 : 0,
        width: videoStream?.width,
        height: videoStream?.height,
        hasAudio: Boolean(audioStream),
        sizeBytes,
      };
    } catch {
      // fall through to ffmpeg stderr probe
    }
  }

  if (ffmpegStatus.ffmpegPath) {
    const res = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      ['-hide_banner', '-i', filePath],
      10_000
    );
    const durMatch = res.stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    let durationSec = 0;
    if (durMatch) {
      durationSec =
        Number.parseInt(durMatch[1], 10) * 3600 +
        Number.parseInt(durMatch[2], 10) * 60 +
        Number.parseFloat(durMatch[3]);
    }
    const dimMatch = res.stderr.match(/Video:.*?(\d{3,4})x(\d{3,4})/);
    const hasAudio = /Stream #.*Audio:/i.test(res.stderr);
    return {
      durationSec: Number.isFinite(durationSec) ? Math.round(durationSec * 10) / 10 : 0,
      width: dimMatch ? Number.parseInt(dimMatch[1], 10) : undefined,
      height: dimMatch ? Number.parseInt(dimMatch[2], 10) : undefined,
      hasAudio,
      sizeBytes,
    };
  }

  return { durationSec: 0, hasAudio: false, sizeBytes };
}

export const STREAM_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export const STREAM_FFMPEG_HEADERS =
  'Referer: https://chaturbate.com/\r\nOrigin: https://chaturbate.com\r\n';

export interface HlsSelectionResult {
  videoUrl: string;
  audioUrl?: string;
  qualityLabel: string;
}

export async function selectHlsStreamArgs(
  masterUrl: string,
  qualityCap: DvrQualityCap,
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>
): Promise<HlsSelectionResult> {
  const capHeight =
    qualityCap === '480p'
      ? 480
      : qualityCap === '720p'
        ? 720
        : qualityCap === '1080p'
          ? 1080
          : 99999;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const fetchImpl = fetcher ?? (net.fetch as unknown as (input: string, init?: RequestInit) => Promise<Response>);
    const res = await fetchImpl(masterUrl, {
      headers: {
        'User-Agent': STREAM_BROWSER_UA,
        Referer: 'https://chaturbate.com/',
        Origin: 'https://chaturbate.com',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { videoUrl: masterUrl, qualityLabel: qualityCap };
    }
    const text = await res.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // Map GROUP-ID -> resolved audio chunklist URL (handles Chaturbate split LL-HLS tracks)
    const audioGroupUrls = new Map<string, string>();
    let defaultAudioUrl: string | undefined;

    for (const line of lines) {
      if (!line.startsWith('#EXT-X-MEDIA:') || !line.includes('TYPE=AUDIO')) continue;
      const grpId = line.match(/GROUP-ID="([^"]+)"/i)?.[1];
      const uri = line.match(/URI="([^"]+)"/i)?.[1];
      if (uri) {
        const resolvedAudio = new URL(uri, masterUrl).toString();
        if (grpId) audioGroupUrls.set(grpId, resolvedAudio);
        if (!defaultAudioUrl || line.includes('DEFAULT=YES')) {
          defaultAudioUrl = resolvedAudio;
        }
      }
    }

    const variants: Array<{
      height: number;
      bandwidth: number;
      url: string;
      audioGroupId?: string;
    }> = [];

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
      const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      const audioGrpMatch = line.match(/AUDIO="([^"]+)"/i);
      const height = resMatch ? Number.parseInt(resMatch[1], 10) : 0;
      const bandwidth = bwMatch ? Number.parseInt(bwMatch[1], 10) : 0;

      // Advance to the next non-comment URI line (robust against blank lines or extra tags)
      for (let j = i + 1; j < lines.length; j += 1) {
        const candidate = lines[j];
        if (candidate.startsWith('#')) {
          if (candidate.startsWith('#EXT-X-STREAM-INF:')) break;
          continue;
        }
        variants.push({
          height,
          bandwidth,
          url: new URL(candidate, masterUrl).toString(),
          audioGroupId: audioGrpMatch?.[1],
        });
        break;
      }
    }

    if (variants.length === 0) {
      return { videoUrl: masterUrl, audioUrl: defaultAudioUrl, qualityLabel: 'Source' };
    }

    // Pick highest resolution <= capHeight, else lowest available resolution, or highest-bandwidth unresolutioned variant
    const withHeight = variants.filter((v) => v.height > 0);
    const withinCap = withHeight
      .filter((v) => v.height <= capHeight)
      .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const best =
      withinCap[0] ||
      [...withHeight].sort((a, b) => a.height - b.height || b.bandwidth - a.bandwidth)[0] ||
      [...variants].sort((a, b) => b.bandwidth - a.bandwidth)[0];

    const resolvedAudioUrl = best.audioGroupId
      ? audioGroupUrls.get(best.audioGroupId)
      : undefined;

    return {
      videoUrl: best.url,
      audioUrl: resolvedAudioUrl,
      qualityLabel: best.height ? `${best.height}p` : qualityCap,
    };
  } catch {
    return { videoUrl: masterUrl, qualityLabel: qualityCap };
  } finally {
    clearTimeout(timer);
  }
}

async function probeTsSyncOffsets(
  ffmpegStatus: FfmpegStatus,
  tsPath: string
): Promise<{
  hasVideo: boolean;
  hasAudio: boolean;
  commonSeekSec: number;
}> {
  if (!ffmpegStatus.ffprobePath) {
    return { hasVideo: true, hasAudio: true, commonSeekSec: 0 };
  }
  try {
    const { stdout: streamJson } = await execFileAsync(
      ffmpegStatus.ffprobePath,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_streams',
        '-show_format',
        tsPath,
      ],
      { timeout: 15_000, windowsHide: true }
    );
    const parsed = JSON.parse(streamJson) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; start_time?: string }>;
    };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const vStream = streams.find((s) => s.codec_type === 'video');
    const aStream = streams.find((s) => s.codec_type === 'audio');
    const totalDur = Number.parseFloat(parsed.format?.duration || '0') || 0;
    if (!vStream || !aStream) {
      return { hasVideo: Boolean(vStream), hasAudio: Boolean(aStream), commonSeekSec: 0 };
    }
    const vStart = Number.parseFloat(vStream.start_time || '0');
    const aStart = Number.parseFloat(aStream.start_time || '0');
    if (!Number.isFinite(vStart) || !Number.isFinite(aStart)) {
      return { hasVideo: true, hasAudio: true, commonSeekSec: 0 };
    }
    const baseStart = Math.min(vStart, aStart);
    const overlapTarget = Math.max(vStart, aStart);
    if (overlapTarget - baseStart <= 0.05) {
      return { hasVideo: true, hasAudio: true, commonSeekSec: 0 };
    }

    // Find the first video keyframe at or after overlapTarget so -c:v copy aligns cleanly
    const { stdout: kfRaw } = await execFileAsync(
      ffmpegStatus.ffprobePath,
      [
        '-v',
        'error',
        '-read_intervals',
        '%+15',
        '-select_streams',
        'v:0',
        '-skip_frame',
        'nokey',
        '-show_entries',
        'frame=pts_time',
        '-of',
        'csv=p=0',
        tsPath,
      ],
      { timeout: 15_000, windowsHide: true }
    );
    const kfs = kfRaw
      .split(/\r?\n/)
      .map((s) => Number.parseFloat(s.trim().replace(/,$/, '')))
      .filter((n) => Number.isFinite(n));
    const alignedKf = kfs.find((kf) => kf >= overlapTarget - 0.04);
    if (alignedKf === undefined) {
      return { hasVideo: true, hasAudio: true, commonSeekSec: 0 };
    }
    const seekSec = Math.max(0, alignedKf - baseStart);
    const safeSeek =
      seekSec > 0.05 && seekSec <= 12 && (totalDur <= 0 || seekSec < totalDur * 0.4)
        ? Math.round(seekSec * 1000) / 1000
        : 0;
    return { hasVideo: true, hasAudio: true, commonSeekSec: safeSeek };
  } catch {
    return { hasVideo: true, hasAudio: true, commonSeekSec: 0 };
  }
}

export async function remuxTsToMp4(
  ffmpegStatus: FfmpegStatus,
  tsInput: string | string[],
  mp4Path: string,
  onProgress?: (info: {
    phase: 'remuxing' | 'transcoding';
    outTimeSec: number;
    speedText: string;
  }) => void
): Promise<{ ok: boolean; error?: string }> {
  if (!ffmpegStatus.ffmpegPath) {
    return { ok: false, error: 'FFmpeg unavailable.' };
  }

  const tsParts = (Array.isArray(tsInput) ? tsInput : [tsInput]).filter(Boolean);
  if (tsParts.length === 0) {
    return { ok: false, error: 'No staging .ts parts provided.' };
  }

  await fs.mkdir(path.dirname(mp4Path), { recursive: true });

  let concatFilePath: string | null = null;
  let inputArgs: string[];
  if (tsParts.length === 1) {
    inputArgs = ['-i', tsParts[0]];
  } else {
    concatFilePath = path.join(
      path.dirname(tsParts[0]),
      `.concat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.txt`
    );
    const listBody = tsParts
      .map((p) => `file '${path.resolve(p).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
      .join('\n');
    await fs.writeFile(concatFilePath, `${listBody}\n`, 'utf8');
    inputArgs = ['-f', 'concat', '-safe', '0', '-i', concatFilePath];
  }

  const syncMeta = await probeTsSyncOffsets(ffmpegStatus, tsParts[0]);

  let lastTimeSec = 0;
  let lastSpeed = '';
  const makeProgressHandler = (phase: 'remuxing' | 'transcoding') =>
    onProgress
      ? (u: FfmpegProgressUpdate) => {
          if (u.outTimeSec !== undefined) lastTimeSec = u.outTimeSec;
          if (u.speedText !== undefined) lastSpeed = u.speedText;
          onProgress({ phase, outTimeSec: lastTimeSec, speedText: lastSpeed });
        }
      : undefined;

  try {
    // Attempt 1 (When Audio exists): Lossless video (-c:v copy, near-zero CPU) + exact
    // keyframe-overlap trim & clock-locked AAC audio resampling to eliminate A/V drift & lag.
    if (syncMeta.hasAudio) {
      const syncAudioArgs = [
        '-y',
        '-err_detect',
        'ignore_err',
        '-fflags',
        '+discardcorrupt',
        ...inputArgs,
        ...(syncMeta.commonSeekSec > 0 ? ['-ss', syncMeta.commonSeekSec.toFixed(3)] : []),
        '-map',
        '0:v:0?',
        '-map',
        '0:a:0?',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-af',
        'aresample=async=1:first_pts=0',
        '-avoid_negative_ts',
        'make_zero',
        '-movflags',
        '+faststart',
        ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
        mp4Path,
      ];
      const rSync = await runFfmpegCommand(
        ffmpegStatus.ffmpegPath,
        syncAudioArgs,
        600_000,
        makeProgressHandler('remuxing')
      );
      if (rSync.ok && fsSync.existsSync(mp4Path)) {
        const st = await fs.stat(mp4Path);
        if (st.size > 1024) return { ok: true };
      }
    }

    // Attempt 2: Lossless remux with AAC ADTS bitstream filter
    const fastArgs = [
      '-y',
      '-err_detect',
      'ignore_err',
      '-fflags',
      '+discardcorrupt',
      ...inputArgs,
      '-map',
      '0:v:0?',
      '-map',
      '0:a:0?',
      '-c',
      'copy',
      '-bsf:a',
      'aac_adtstoasc',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
      mp4Path,
    ];
    const r1 = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      fastArgs,
      300_000,
      makeProgressHandler('remuxing')
    );
    if (r1.ok && fsSync.existsSync(mp4Path)) {
      const st = await fs.stat(mp4Path);
      if (st.size > 1024) return { ok: true };
    }

    // Attempt 3: Plain lossless remux without bsf (handles non-ADTS streams)
    const plainCopyArgs = [
      '-y',
      '-err_detect',
      'ignore_err',
      '-fflags',
      '+discardcorrupt',
      ...inputArgs,
      '-map',
      '0:v:0?',
      '-map',
      '0:a:0?',
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
      mp4Path,
    ];
    const r2 = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      plainCopyArgs,
      300_000,
      makeProgressHandler('remuxing')
    );
    if (r2.ok && fsSync.existsSync(mp4Path)) {
      const st = await fs.stat(mp4Path);
      if (st.size > 1024) return { ok: true };
    }

    // Attempt 4: Clean H.264/AAC transcode fallback with explicit async A/V clock alignment
    lastTimeSec = 0;
    lastSpeed = '';
    const transcodeArgs = [
      '-y',
      '-err_detect',
      'ignore_err',
      ...inputArgs,
      '-map',
      '0:v:0?',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '21',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-af',
      'aresample=async=1:first_pts=0',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []),
      mp4Path,
    ];
    const r3 = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      transcodeArgs,
      900_000,
      makeProgressHandler('transcoding')
    );
    if (r3.ok && fsSync.existsSync(mp4Path)) {
      const st = await fs.stat(mp4Path);
      if (st.size > 1024) return { ok: true };
    }

    await fs.unlink(mp4Path).catch(() => {});
    return { ok: false, error: r3.stderr || r2.stderr || r1.stderr || 'Remux failed' };
  } finally {
    if (concatFilePath) {
      await fs.unlink(concatFilePath).catch(() => {});
    }
  }
}

export const HLS_FFMPEG_PERMISSIVE_ARGS = [
  '-protocol_whitelist',
  'file,http,https,tcp,tls,crypto',
  '-allowed_extensions',
  'ALL',
  '-allowed_segment_extensions',
  'ALL',
  '-extension_picky',
  '0',
];

export const HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS = [
  '-protocol_whitelist',
  'file,http,https,tcp,tls,crypto',
  '-allowed_extensions',
  'ALL',
];

const extensionPickySupportCache = new Map<string, boolean>();

export async function getPermissiveHlsFfmpegArgs(ffmpegPath: string): Promise<string[]> {
  if (!ffmpegPath) return HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS;
  let supported = extensionPickySupportCache.get(ffmpegPath);
  if (supported === undefined) {
    try {
      const { stdout, stderr } = await execFileAsync(
        ffmpegPath,
        ['-hide_banner', '-h', 'demuxer=hls'],
        { timeout: 5000, windowsHide: true }
      );
      supported = /-extension_picky\b/.test(`${stdout}\n${stderr}`);
    } catch {
      supported = false;
    }
    extensionPickySupportCache.set(ffmpegPath, supported);
  }
  return supported ? HLS_FFMPEG_PERMISSIVE_ARGS : HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS;
}

export async function generateStoryboardStrip(
  ffmpegStatus: FfmpegStatus,
  mp4Path: string,
  durationSec: number,
  destJpgPath: string
): Promise<boolean> {
  if (!ffmpegStatus.ffmpegPath) return false;
  try {
    await fs.mkdir(path.dirname(destJpgPath), { recursive: true });
    // Normalize pixel SAR=1 and aspect-preserve inside exact 320x180 (16:9) letterboxed tiles
    // so 720p/1080p/4K, portrait, 4:3, and anamorphic videos never stretch inside Vault cards.
    const tileFilter =
      'setsar=1,scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:black';
    if (durationSec >= 3) {
      const cols = getStoryboardTileCount(durationSec);
      // Fast input-side seeks avoid decoding entire multi-hour recordings sequentially
      const seekInputs: string[] = [];
      const filterParts: string[] = [];
      for (let i = 0; i < cols; i += 1) {
        const pct = 0.04 + (i / (cols - 1)) * 0.9;
        const t = Math.max(0, Math.min(durationSec - 0.5, durationSec * pct));
        seekInputs.push('-ss', t.toFixed(2), '-i', mp4Path);
        filterParts.push(`[${i}:v]${tileFilter}[v${i}]`);
      }
      const stackInputs = Array.from({ length: cols }, (_, i) => `[v${i}]`).join('');
      const filterComplex = `${filterParts.join(';')};${stackInputs}hstack=inputs=${cols}[out]`;
      const fastArgs = [
        '-y',
        ...seekInputs,
        '-filter_complex',
        filterComplex,
        '-map',
        '[out]',
        '-frames:v',
        '1',
        '-q:v',
        '4',
        destJpgPath,
      ];
      const fastRes = await runFfmpegCommand(ffmpegStatus.ffmpegPath, fastArgs, 55_000);
      if (fastRes.ok && fsSync.existsSync(destJpgPath)) {
        return true;
      }

      const fpsExpr = `${cols}/${Math.max(1, durationSec).toFixed(2)}`;
      const args = [
        '-y',
        '-i',
        mp4Path,
        '-vf',
        `fps=${fpsExpr},${tileFilter},tile=${cols}x1`,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        destJpgPath,
      ];
      const res = await runFfmpegCommand(ffmpegStatus.ffmpegPath, args, 90_000);
      if (res.ok && fsSync.existsSync(destJpgPath)) {
        return true;
      }
    }
    // Single-frame thumbnail fallback for very short videos (<3s) or edge streams
    const seekSec = durationSec > 1.5 ? Math.min(3, durationSec * 0.25) : 0;
    const singleArgs = [
      '-y',
      ...(seekSec > 0 ? ['-ss', seekSec.toFixed(2)] : []),
      '-i',
      mp4Path,
      '-vf',
      'setsar=1,scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:black',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      destJpgPath,
    ];
    const r2 = await runFfmpegCommand(ffmpegStatus.ffmpegPath, singleArgs, 30_000);
    return r2.ok && fsSync.existsSync(destJpgPath);
  } catch {
    return false;
  }
}

export async function captureSingleFrameFromMedia(
  ffmpegStatus: FfmpegStatus,
  inputPathOrUrl: string,
  destJpgPath: string,
  headers?: Record<string, string>
): Promise<boolean> {
  if (!ffmpegStatus.ffmpegPath || !inputPathOrUrl) return false;
  try {
    await fs.mkdir(path.dirname(destJpgPath), { recursive: true });
    const isRemote = /^https?:\/\//i.test(inputPathOrUrl);
    const hdrLines = Object.entries(headers || {})
      .filter(([k, v]) => Boolean(v) && k.toLowerCase() !== 'user-agent')
      .map(([k, v]) => `${k}: ${v}`)
      .join('\r\n');
    const ffmpegHeaders = hdrLines ? `${hdrLines}\r\n` : '';
    const uaEntry = Object.entries(headers || {}).find(
      ([k, v]) => k.toLowerCase() === 'user-agent' && Boolean(v)
    );
    const ua = uaEntry?.[1] || STREAM_BROWSER_UA;

    const buildArgs = (permissiveArgs: string[], seekSec: number): string[] => [
      '-y',
      ...(isRemote
        ? [
            ...permissiveArgs,
            '-user_agent',
            ua,
            ...(ffmpegHeaders ? ['-headers', ffmpegHeaders] : []),
            '-rw_timeout',
            '12000000',
          ]
        : []),
      ...(seekSec > 0 ? ['-ss', String(seekSec)] : []),
      '-i',
      inputPathOrUrl,
      '-vf',
      'scale=640:-1',
      '-frames:v',
      '1',
      '-q:v',
      '3',
      destJpgPath,
    ];

    let res = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      buildArgs(HLS_FFMPEG_PERMISSIVE_ARGS, 2),
      25_000
    );
    if (
      isRemote &&
      !res.ok &&
      /Unrecognized option|Option not found/i.test(res.stderr)
    ) {
      res = await runFfmpegCommand(
        ffmpegStatus.ffmpegPath,
        buildArgs(HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, 2),
        25_000
      );
    }
    if (!res.ok || !fsSync.existsSync(destJpgPath)) {
      res = await runFfmpegCommand(
        ffmpegStatus.ffmpegPath,
        buildArgs(HLS_FFMPEG_PERMISSIVE_ARGS, 0),
        25_000
      );
      if (
        isRemote &&
        !res.ok &&
        /Unrecognized option|Option not found/i.test(res.stderr)
      ) {
        res = await runFfmpegCommand(
          ffmpegStatus.ffmpegPath,
          buildArgs(HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS, 0),
          25_000
        );
      }
    }
    return res.ok && fsSync.existsSync(destJpgPath);
  } catch {
    return false;
  }
}

export async function captureHlsSingleFrame(
  ffmpegStatus: FfmpegStatus,
  hlsUrl: string,
  destJpgPath: string
): Promise<boolean> {
  if (!ffmpegStatus.ffmpegPath || !hlsUrl) return false;
  let relayHandle: Awaited<ReturnType<typeof liveHlsRelay.registerStream>> | null = null;
  try {
    await fs.mkdir(path.dirname(destJpgPath), { recursive: true });
    const resolved = await selectHlsStreamArgs(hlsUrl, '1080p');
    relayHandle = await liveHlsRelay.registerStream([hlsUrl, resolved.videoUrl]);
    const inputUrl = relayHandle.mapUrl(resolved.videoUrl, true);
    const permissiveArgs = await getPermissiveHlsFfmpegArgs(ffmpegStatus.ffmpegPath);
    const buildSnapArgs = (hlsArgs: string[]): string[] => [
      '-y',
      ...hlsArgs,
      '-rw_timeout',
      '10000000',
      '-i',
      inputUrl,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      destJpgPath,
    ];
    let res = await runFfmpegCommand(
      ffmpegStatus.ffmpegPath,
      buildSnapArgs(permissiveArgs),
      20_000
    );
    if (!res.ok && /Unrecognized option|Option not found/i.test(res.stderr)) {
      res = await runFfmpegCommand(
        ffmpegStatus.ffmpegPath,
        buildSnapArgs(HLS_FFMPEG_LEGACY_PERMISSIVE_ARGS),
        20_000
      );
    }
    return res.ok && fsSync.existsSync(destJpgPath);
  } catch {
    return false;
  } finally {
    relayHandle?.unregister();
  }
}

export async function trimMp4Clip(
  ffmpegStatus: FfmpegStatus,
  sourcePath: string,
  startSec: number,
  endSec: number,
  destPath: string,
  frameAccurate = false
): Promise<{ ok: boolean; error?: string }> {
  if (!ffmpegStatus.ffmpegPath) {
    return { ok: false, error: 'FFmpeg unavailable.' };
  }
  const safeStart = Math.max(0, startSec);
  const safeDuration = Math.max(0.5, endSec - safeStart);
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  if (!frameAccurate) {
    const copyArgs = [
      '-y',
      '-ss',
      safeStart.toFixed(2),
      '-i',
      sourcePath,
      '-t',
      safeDuration.toFixed(2),
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-movflags',
      '+faststart',
      destPath,
    ];
    const res = await runFfmpegCommand(ffmpegStatus.ffmpegPath, copyArgs, 120_000);
    if (res.ok && fsSync.existsSync(destPath)) {
      return { ok: true };
    }
  }

  // Frame-accurate synchronous cut: fast coarse pre-seek followed by accurate decode+resample
  // avoids keyframe-snap A/V desync completely.
  const preSeek = Math.max(0, safeStart - 4);
  const fineSeek = safeStart - preSeek;
  const encArgs = [
    '-y',
    ...(preSeek > 0 ? ['-ss', preSeek.toFixed(2)] : []),
    '-i',
    sourcePath,
    '-ss',
    fineSeek.toFixed(2),
    '-t',
    safeDuration.toFixed(2),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '19',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-af',
    'aresample=async=1',
    '-avoid_negative_ts',
    'make_zero',
    '-movflags',
    '+faststart',
    destPath,
  ];
  const res2 = await runFfmpegCommand(ffmpegStatus.ffmpegPath, encArgs, 300_000);
  return {
    ok: res2.ok && fsSync.existsSync(destPath),
    error: res2.ok ? undefined : res2.stderr,
  };
}
