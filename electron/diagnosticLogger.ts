import { app } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  DIAGNOSTIC_WINDOW_MS,
  DiagnosticLogEntry,
  filterDiagnosticEntriesWithinWindow,
  formatDiagnosticExportDocument,
  sanitizeDiagnosticDetails,
} from './diagnosticHelpers';
import { DiagnosticLogLevel } from './types';

const BUCKET_MS = 15 * 60 * 1000;
const CHUNK_RETENTION_MS = DIAGNOSTIC_WINDOW_MS + BUCKET_MS;
const MAX_TOTAL_LOG_BYTES = 50 * 1024 * 1024;
const LOG_FILE_PREFIX = 'watchpulse-diag-';
const LOG_FILE_EXT = '.jsonl';

export class DiagnosticLogger {
  private logsDir: string | null = null;
  private pendingLines: string[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private lastPruneAtMs = 0;

  init(customDir?: string): void {
    if (customDir) {
      this.logsDir = customDir;
    } else {
      try {
        this.logsDir = path.join(app.getPath('userData'), 'logs');
      } catch {
        this.logsDir = null;
      }
    }
    if (this.logsDir) {
      void fs.mkdir(this.logsDir, { recursive: true }).catch(() => {});
    }
  }

  private resolveDir(): string | null {
    if (!this.logsDir) {
      try {
        this.logsDir = path.join(app.getPath('userData'), 'logs');
      } catch {
        return null;
      }
    }
    return this.logsDir;
  }

  private bucketFilename(ms: number): string {
    const bucketStart = Math.floor(ms / BUCKET_MS) * BUCKET_MS;
    return `${LOG_FILE_PREFIX}${bucketStart}${LOG_FILE_EXT}`;
  }

  log(level: DiagnosticLogLevel, source: string, event: string, details?: unknown): void {
    const ms = Date.now();
    const entry: DiagnosticLogEntry = {
      ts: new Date(ms).toISOString(),
      ms,
      level,
      source: String(source || 'app').slice(0, 40),
      event: String(sanitizeDiagnosticDetails(event)).slice(0, 400),
      ...(details !== undefined ? { details: sanitizeDiagnosticDetails(details) } : {}),
    };

    try {
      this.pendingLines.push(JSON.stringify(entry));
    } catch {
      return;
    }

    if (this.pendingLines.length > 500) {
      this.pendingLines = this.pendingLines.slice(-500);
    }

    if (level === 'ERROR' || this.pendingLines.length >= 25) {
      this.scheduleFlush(true);
    } else {
      this.scheduleFlush(false);
    }
  }

  error(source: string, event: string, details?: unknown): void {
    this.log('ERROR', source, event, details);
  }

  warn(source: string, event: string, details?: unknown): void {
    this.log('WARN', source, event, details);
  }

  info(source: string, event: string, details?: unknown): void {
    this.log('INFO', source, event, details);
  }

  debug(source: string, event: string, details?: unknown): void {
    this.log('DEBUG', source, event, details);
  }

  private scheduleFlush(immediate: boolean): void {
    if (immediate) {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      this.enqueueFlush();
      return;
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.enqueueFlush();
    }, 600);
    this.flushTimer.unref?.();
  }

  private enqueueFlush(): void {
    if (this.pendingLines.length === 0) return;
    const batch = this.pendingLines.splice(0, this.pendingLines.length);
    const dir = this.resolveDir();
    if (!dir) return;
    const fileName = this.bucketFilename(Date.now());
    const targetPath = path.join(dir, fileName);
    const payload = `${batch.join('\n')}\n`;

    this.writeQueue = this.writeQueue
      .catch(() => {})
      .then(async () => {
        try {
          await fs.mkdir(dir, { recursive: true });
          await fs.appendFile(targetPath, payload, 'utf8');
          const now = Date.now();
          if (now - this.lastPruneAtMs >= 60_000) {
            this.lastPruneAtMs = now;
            await this.pruneChunks(dir, now);
          }
        } catch {
          // never crash host app due to disk log errors
        }
      });
  }

  async flushNow(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.enqueueFlush();
    await this.writeQueue;
  }

  private async pruneChunks(dir: string, nowMs: number): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const files: Array<{ fullPath: string; bucketMs: number; size: number }> = [];
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.startsWith(LOG_FILE_PREFIX) || !ent.name.endsWith(LOG_FILE_EXT)) {
        continue;
      }
      const rawMs = ent.name.slice(LOG_FILE_PREFIX.length, -LOG_FILE_EXT.length);
      const bucketMs = Number.parseInt(rawMs, 10);
      const fullPath = path.join(dir, ent.name);
      if (!Number.isFinite(bucketMs) || nowMs - bucketMs > CHUNK_RETENTION_MS) {
        await fs.unlink(fullPath).catch(() => {});
        continue;
      }
      const st = await fs.stat(fullPath).catch(() => null);
      if (st) {
        files.push({ fullPath, bucketMs, size: st.size });
      }
    }

    // Hard 50 MB total cap safety guardrail
    let totalBytes = files.reduce((acc, f) => acc + f.size, 0);
    if (totalBytes > MAX_TOTAL_LOG_BYTES) {
      files.sort((a, b) => a.bucketMs - b.bucketMs);
      for (const f of files) {
        if (totalBytes <= MAX_TOTAL_LOG_BYTES) break;
        await fs.unlink(f.fullPath).catch(() => {});
        totalBytes -= f.size;
      }
    }
  }

  async getRecentEntries(nowMs = Date.now()): Promise<DiagnosticLogEntry[]> {
    await this.flushNow();
    const dir = this.resolveDir();
    if (!dir) return [];

    const dirEntries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    const validFiles: Array<{ fullPath: string; bucketMs: number }> = [];
    for (const ent of dirEntries) {
      if (!ent.isFile() || !ent.name.startsWith(LOG_FILE_PREFIX) || !ent.name.endsWith(LOG_FILE_EXT)) {
        continue;
      }
      const rawMs = ent.name.slice(LOG_FILE_PREFIX.length, -LOG_FILE_EXT.length);
      const bucketMs = Number.parseInt(rawMs, 10);
      if (!Number.isFinite(bucketMs)) continue;
      if (nowMs - bucketMs <= CHUNK_RETENTION_MS) {
        validFiles.push({ fullPath: path.join(dir, ent.name), bucketMs });
      }
    }

    validFiles.sort((a, b) => a.bucketMs - b.bucketMs);
    const parsed: DiagnosticLogEntry[] = [];
    for (const f of validFiles) {
      const content = await fs.readFile(f.fullPath, 'utf8').catch(() => '');
      if (!content) continue;
      for (const line of content.split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line) as DiagnosticLogEntry;
          if (obj && typeof obj.ms === 'number') {
            parsed.push(obj);
          }
        } catch {
          // ignore partial trailing line
        }
      }
    }

    parsed.sort((a, b) => a.ms - b.ms);
    return filterDiagnosticEntriesWithinWindow(parsed, nowMs);
  }

  async buildExportReport(environment: Record<string, unknown>): Promise<{
    text: string;
    entryCount: number;
  }> {
    const entries = await this.getRecentEntries(Date.now());
    return {
      text: formatDiagnosticExportDocument(environment, entries),
      entryCount: entries.length,
    };
  }
}

export const diagLog = new DiagnosticLogger();
