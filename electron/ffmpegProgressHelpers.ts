export interface FfmpegProgressUpdate {
  outTimeSec?: number;
  bytes?: number;
  speedText?: string;
}

export function createFfmpegProgressParser(
  onUpdate: (patch: FfmpegProgressUpdate) => void
): (chunkText: string) => void {
  let stdoutBuf = '';
  return (chunkText: string) => {
    stdoutBuf += chunkText;
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? '';
    const patch: FfmpegProgressUpdate = {};
    let dirty = false;

    for (const line of lines) {
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      if (k === 'out_time_us' || k === 'out_time_ms') {
        const micro = Number.parseInt(v, 10);
        if (Number.isFinite(micro) && micro >= 0) {
          patch.outTimeSec = micro / 1_000_000;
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
            patch.outTimeSec = sec;
            dirty = true;
          }
        }
      } else if (k === 'total_size') {
        const sz = Number.parseInt(v, 10);
        if (Number.isFinite(sz) && sz >= 0) {
          patch.bytes = sz;
          dirty = true;
        }
      } else if (k === 'speed') {
        patch.speedText = v;
        dirty = true;
      }
    }

    if (dirty) {
      onUpdate(patch);
    }
  };
}

export function getStoryboardTileCount(durationSec: number): number {
  if (durationSec >= 12) return 20;
  if (durationSec >= 6) return 12;
  return 6;
}
