import { net } from 'electron';
import { execFile, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { DvrQualityCap, FfmpegStatus } from './types';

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
  const dir = path.dirname(ffmpegPath);
  const ext = process.platform === 'win32' ? '.exe' : '';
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
  timeoutMs = 120_000
): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    let stderr = '';
    const proc = spawn(ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });

    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve({ ok: false, stderr: `${stderr}\nTimed out after ${timeoutMs}ms` });
    }, timeoutMs);

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 16_384) {
        stderr += chunk.toString('utf8');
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
  qualityCap: DvrQualityCap
): Promise<HlsSelectionResult> {
  const capHeight =
    qualityCap === '480p'
      ? 480
      : qualityCap === '720p'
        ? 720
        : qualityCap === '1080p'
          ? 1080
          : 99999;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await net.fetch(masterUrl, {
      headers: {
        'User-Agent': STREAM_BROWSER_UA,
        Referer: 'https://chaturbate.com/',
        Origin: 'https://chaturbate.com',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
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

    // Pick highest resolution <= capHeight, else lowest available variant
    const withinCap = variants
      .filter((v) => v.height > 0 && v.height <= capHeight)
      .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    const best =
      withinCap[0] ||
      [...variants].sort((a, b) => a.height - b.height || a.bandwidth - b.bandwidth)[0];

    const resolvedAudioUrl = best.audioGroupId
      ? audioGroupUrls.get(best.audioGroupId) || defaultAudioUrl
      : undefined;

    return {
      videoUrl: best.url,
      audioUrl: resolvedAudioUrl,
      qualityLabel: best.height ? `${best.height}p` : qualityCap,
    };
  } catch {
    return { videoUrl: masterUrl, qualityLabel: qualityCap };
  }
}

export async function remuxTsToMp4(
  ffmpegStatus: FfmpegStatus,
  tsPath: string,
  mp4Path: string
): Promise<{ ok: boolean; error?: string }> {
  if (!ffmpegStatus.ffmpegPath) {
    return { ok: false, error: 'FFmpeg unavailable.' };
  }

  await fs.mkdir(path.dirname(mp4Path), { recursive: true });

  // Attempt 1: Lossless remux with AAC ADTS bitstream filter (fastest + zero quality loss)
  const fastArgs = [
    '-y',
    '-err_detect',
    'ignore_err',
    '-fflags',
    '+genpts+discardcorrupt',
    '-i',
    tsPath,
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c',
    'copy',
    '-bsf:a',
    'aac_adtstoasc',
    '-movflags',
    '+faststart',
    mp4Path,
  ];
  const r1 = await runFfmpegCommand(ffmpegStatus.ffmpegPath, fastArgs, 300_000);
  if (r1.ok && fsSync.existsSync(mp4Path)) {
    const st = await fs.stat(mp4Path);
    if (st.size > 1024) return { ok: true };
  }

  // Attempt 2: Lossless remux without bsf (handles non-ADTS streams)
  const plainCopyArgs = [
    '-y',
    '-err_detect',
    'ignore_err',
    '-fflags',
    '+genpts+discardcorrupt',
    '-i',
    tsPath,
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    mp4Path,
  ];
  const r2 = await runFfmpegCommand(ffmpegStatus.ffmpegPath, plainCopyArgs, 300_000);
  if (r2.ok && fsSync.existsSync(mp4Path)) {
    const st = await fs.stat(mp4Path);
    if (st.size > 1024) return { ok: true };
  }

  // Attempt 3: Clean H.264/AAC transcode fallback guaranteeing standard playable .mp4
  const transcodeArgs = [
    '-y',
    '-err_detect',
    'ignore_err',
    '-i',
    tsPath,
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
    '-movflags',
    '+faststart',
    mp4Path,
  ];
  const r3 = await runFfmpegCommand(ffmpegStatus.ffmpegPath, transcodeArgs, 900_000);
  if (r3.ok && fsSync.existsSync(mp4Path)) {
    const st = await fs.stat(mp4Path);
    if (st.size > 1024) return { ok: true };
  }

  return { ok: false, error: r3.stderr || r2.stderr || r1.stderr || 'Remux failed' };
}

export async function generateStoryboardStrip(
  ffmpegStatus: FfmpegStatus,
  mp4Path: string,
  durationSec: number,
  destJpgPath: string
): Promise<boolean> {
  if (!ffmpegStatus.ffmpegPath || durationSec < 4) return false;
  try {
    await fs.mkdir(path.dirname(destJpgPath), { recursive: true });
    const cols = 6;
    const interval = Math.max(1, durationSec / cols);
    const args = [
      '-y',
      '-i',
      mp4Path,
      '-vf',
      `fps=1/${interval.toFixed(2)},scale=240:-1,tile=${cols}x1`,
      '-frames:v',
      '1',
      '-q:v',
      '5',
      destJpgPath,
    ];
    const res = await runFfmpegCommand(ffmpegStatus.ffmpegPath, args, 60_000);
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
  try {
    await fs.mkdir(path.dirname(destJpgPath), { recursive: true });
    const resolved = await selectHlsStreamArgs(hlsUrl, '1080p');
    const args = [
      '-y',
      '-user_agent',
      STREAM_BROWSER_UA,
      '-headers',
      STREAM_FFMPEG_HEADERS,
      '-rw_timeout',
      '10000000',
      '-i',
      resolved.videoUrl,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      destJpgPath,
    ];
    const res = await runFfmpegCommand(ffmpegStatus.ffmpegPath, args, 20_000);
    return res.ok && fsSync.existsSync(destJpgPath);
  } catch {
    return false;
  }
}

export async function trimMp4Clip(
  ffmpegStatus: FfmpegStatus,
  sourcePath: string,
  startSec: number,
  endSec: number,
  destPath: string
): Promise<{ ok: boolean; error?: string }> {
  if (!ffmpegStatus.ffmpegPath) {
    return { ok: false, error: 'FFmpeg unavailable.' };
  }
  const safeStart = Math.max(0, startSec);
  const safeDuration = Math.max(0.5, endSec - safeStart);
  await fs.mkdir(path.dirname(destPath), { recursive: true });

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

  // Fallback keyframe-accurate transcode if stream copy cut cleanly failed
  const encArgs = [
    '-y',
    '-ss',
    safeStart.toFixed(2),
    '-i',
    sourcePath,
    '-t',
    safeDuration.toFixed(2),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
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
