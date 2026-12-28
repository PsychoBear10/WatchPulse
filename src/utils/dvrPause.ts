export interface DvrPausePreset {
  label: string;
  durationMs: number;
}

export const DVR_PAUSE_PRESETS: DvrPausePreset[] = [
  { label: '15m', durationMs: 15 * 60_000 },
  { label: '30m', durationMs: 30 * 60_000 },
  { label: '1h', durationMs: 60 * 60_000 },
  { label: '2h', durationMs: 2 * 60 * 60_000 },
  { label: '4h', durationMs: 4 * 60 * 60_000 },
  { label: '8h', durationMs: 8 * 60 * 60_000 },
];

export function getDvrPauseRemainingMs(
  pausedUntil?: string,
  nowMs = Date.now()
): number {
  if (!pausedUntil || typeof pausedUntil !== 'string') return 0;
  const parsed = Date.parse(pausedUntil);
  if (!Number.isFinite(parsed) || parsed <= nowMs) return 0;
  return parsed - nowMs;
}

export function isModelDvrPaused(
  pausedUntil?: string,
  nowMs = Date.now()
): boolean {
  return getDvrPauseRemainingMs(pausedUntil, nowMs) > 0;
}

export function formatDvrPauseRemaining(
  pausedUntil?: string,
  nowMs = Date.now()
): string {
  const remMs = getDvrPauseRemainingMs(pausedUntil, nowMs);
  if (remMs <= 0) return '';
  const totalMin = Math.ceil(remMs / 60_000);
  if (totalMin < 60) {
    return `${totalMin}m left`;
  }
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m left` : `${hrs}h left`;
}
