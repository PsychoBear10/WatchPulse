/**
 * Tracks rapid consecutive renderer process crashes within a rolling window so an unhandled
 * crash loop trips into safe GPU-degraded mode instead of spinning endlessly.
 */
export class CrashLoopTracker {
  private readonly timestamps = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxCrashesInWindow: number;

  constructor(maxCrashesInWindow = 3, windowMs = 30_000) {
    this.maxCrashesInWindow = Math.max(2, maxCrashesInWindow);
    this.windowMs = Math.max(5_000, windowMs);
  }

  recordCrash(
    targetKey: string,
    nowMs = Date.now()
  ): { crashesInWindow: number; circuitTripped: boolean } {
    const prev = this.timestamps.get(targetKey) ?? [];
    const recent = prev.filter((ts) => nowMs - ts <= this.windowMs);
    recent.push(nowMs);
    this.timestamps.set(targetKey, recent);
    return {
      crashesInWindow: recent.length,
      circuitTripped: recent.length >= this.maxCrashesInWindow,
    };
  }

  reset(targetKey: string): void {
    this.timestamps.delete(targetKey);
  }
}
