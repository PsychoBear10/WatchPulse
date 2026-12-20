export const DIAGNOSTIC_WINDOW_MS = 2 * 60 * 60 * 1000;

export interface DiagnosticLogEntry {
  ts: string;
  ms: number;
  level: 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
  source: string;
  event: string;
  details?: unknown;
}

/**
 * Scrubs stream tokens, session UUIDs, affiliate wm codes, auth headers, and cookies
 * while preserving CDN hostnames, paths, usernames, exit codes, and stack traces.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return input;
  return input
    .replace(/([?&](?:token|session|wm|sig|signature|auth|key|password)=)[^&\s"'`]+/gi, '$1[REDACTED]')
    .replace(/((?:authorization|cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]');
}

export function sanitizeDiagnosticDetails(val: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') {
    const clean = redactSensitiveText(val);
    return clean.length > 4000 ? `${clean.slice(0, 4000)}...[truncated]` : clean;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Error) {
    return {
      name: val.name,
      message: redactSensitiveText(val.message),
      stack: val.stack ? redactSensitiveText(val.stack) : undefined,
    };
  }
  if (depth >= 4) return '[max-depth]';
  if (typeof val === 'object') {
    if (seen.has(val)) return '[circular]';
    seen.add(val);
    if (Array.isArray(val)) {
      return val.slice(0, 40).map((item) => sanitizeDiagnosticDetails(item, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    const entries = Object.entries(val as Record<string, unknown>).slice(0, 40);
    for (const [k, v] of entries) {
      if (/^(authHeader|cookie|password|token|secret)$/i.test(k)) {
        out[k] = v ? '[REDACTED]' : '';
      } else {
        out[k] = sanitizeDiagnosticDetails(v, depth + 1, seen);
      }
    }
    return out;
  }
  return String(val);
}

export function filterDiagnosticEntriesWithinWindow(
  entries: DiagnosticLogEntry[],
  nowMs = Date.now(),
  windowMs = DIAGNOSTIC_WINDOW_MS
): DiagnosticLogEntry[] {
  const cutoff = nowMs - windowMs;
  return entries.filter((entry) => Number.isFinite(entry.ms) && entry.ms >= cutoff && entry.ms <= nowMs + 60_000);
}

export function countDiagnosticLevels(
  entries: readonly DiagnosticLogEntry[]
): Record<DiagnosticLogEntry['level'], number> {
  const counts: Record<DiagnosticLogEntry['level'], number> = {
    ERROR: 0,
    WARN: 0,
    INFO: 0,
    DEBUG: 0,
  };
  for (const e of entries) {
    if (e.level in counts) {
      counts[e.level] += 1;
    }
  }
  return counts;
}

export function formatDiagnosticExportDocument(
  environment: Record<string, unknown>,
  entries: DiagnosticLogEntry[],
  exportedAtIso = new Date().toISOString()
): string {
  const counts = countDiagnosticLevels(entries);
  const lines: string[] = [
    '====================================================================',
    'WatchPulse 2-Hour Developer Diagnostic Report',
    `Exported At: ${exportedAtIso}`,
    `Included Entries (last 2h): ${entries.length} (ERROR=${counts.ERROR}, WARN=${counts.WARN}, INFO=${counts.INFO}, DEBUG=${counts.DEBUG})`,
    '====================================================================',
    '',
    '--- ENVIRONMENT & APP STATE ---',
    JSON.stringify(sanitizeDiagnosticDetails(environment), null, 2),
    '',
    '--- CHRONOLOGICAL TRACE (OLDEST -> NEWEST) ---',
  ];

  for (const e of entries) {
    const detailStr =
      e.details !== undefined ? ` | ${JSON.stringify(e.details)}` : '';
    lines.push(`[${e.ts}] [${e.level}] [${e.source}] ${e.event}${detailStr}`);
  }

  return lines.join('\n');
}
