/**
 * Pure detection helper for Chromium GPU child-process crashes in Electron main.
 */
export function isGpuChildProcessCrash(details: {
  type?: string;
  reason?: string;
} | null | undefined): boolean {
  if (!details) return false;
  return details.type === 'GPU' && details.reason !== 'clean-exit';
}
