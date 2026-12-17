export function normalizeRoomSubjectForChapter(raw?: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LiveChapterTransitionInput {
  offsetSec: number;
  prevSubject?: string;
  nextSubject?: string;
  prevShowType?: string;
  nextShowType?: string;
  lastGoalChapterAtSec: number;
  lastShowChapterAtSec: number;
}

export interface LiveChapterTransitionResult {
  marker?: {
    kind: 'goal_change' | 'show_change';
    label: string;
    description?: string;
  };
  nextSubject?: string;
  nextShowType?: string;
  nextGoalChapterAtSec: number;
  nextShowChapterAtSec: number;
}

/**
 * Automatic goal_change and show_change chapters are disabled per user request;
 * live auto-chapters are strictly limited to viewer_spike (handled in DvrManager).
 */
export function detectLiveChapterTransition(
  input: LiveChapterTransitionInput
): LiveChapterTransitionResult {
  const normNextShow = (input.nextShowType || 'public').trim().toLowerCase();
  const normNextSub = normalizeRoomSubjectForChapter(input.nextSubject);
  return {
    nextSubject: normNextSub || input.prevSubject,
    nextShowType: normNextShow,
    nextGoalChapterAtSec: input.lastGoalChapterAtSec,
    nextShowChapterAtSec: input.lastShowChapterAtSec,
  };
}

export interface BurnRateSample {
  atMs: number;
  bytes: number;
}

const MEGABYTE = 1024 * 1024;

/**
 * Computes rolling write burn-rate in MB/min from recent byte-offset samples.
 */
export function computeRollingBurnRateMbPerMin(
  samples: BurnRateSample[],
  nowMs: number,
  fallbackElapsedSec: number,
  totalBytes: number
): number {
  const windowSamples = samples.filter(
    (s) => Number.isFinite(s.atMs) && Number.isFinite(s.bytes) && nowMs - s.atMs <= 60_000
  );
  if (windowSamples.length >= 2) {
    const oldest = windowSamples[0];
    const newest = windowSamples[windowSamples.length - 1];
    const dtSec = (newest.atMs - oldest.atMs) / 1000;
    const dBytes = newest.bytes - oldest.bytes;
    if (dtSec >= 3 && dBytes >= 0) {
      const mbPerMin = (dBytes / MEGABYTE / dtSec) * 60;
      return Math.round(mbPerMin * 10) / 10;
    }
  }
  if (fallbackElapsedSec >= 2 && totalBytes > 0) {
    const mbPerMin = (totalBytes / MEGABYTE / fallbackElapsedSec) * 60;
    return Math.round(mbPerMin * 10) / 10;
  }
  return 0;
}
