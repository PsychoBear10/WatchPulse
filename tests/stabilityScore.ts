import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import {
  computeActivitySummary,
  computeTopNavModelMetrics,
  computeWatchlistScheduleMatrix,
  getUsuallyLiveNowMeta,
} from '../src/utils/activityStats';
import { sanitizeClientAppData } from '../src/utils/appDataSanitizer';
import { buildModelPlaylistRankMap, computeCaseFileAnalytics } from '../src/utils/caseFileAnalytics';
import { parseImportInput } from '../src/utils/csvImporter';
import { createModelReviewStatusHelper } from '../src/utils/review';
import { normalizeExternalUrl } from '../src/utils/sanitizer';
import { applyModelStrike } from '../src/utils/strikes';
import {
  DEFAULT_USER_CHAPTER_COLOR,
  DEFAULT_VIEWER_SPIKE_COLOR,
  getChapterDisplayColor,
  parseChapterDatafileJson,
  sanitizeChapterColor,
  sanitizeVodChaptersList,
} from '../src/utils/vodChapters';
import { isPathInsideRoot } from '../electron/pathSafety';
import { CrashLoopTracker } from '../electron/crashRecoveryHelpers';
import { createDefaultAppData, sanitizeAppData } from '../electron/storage';
import { ModelRecord, TierDefinition } from '../src/types/models';

export interface HealthScoreReport {
  stabilityScore: number;
  optimizationScore: number;
  overallScore: number;
  pipelineDurationMs: number;
  breakdown: Record<string, boolean | number>;
}

function buildSyntheticScaleDataset(modelCount: number): {
  tiers: TierDefinition[];
  models: ModelRecord[];
  bulkCsvInput: string;
} {
  const tiers: TierDefinition[] = [
    { id: 't_top', name: 'Top Tier', color: '#10B981', hotkey: '1', description: '', order: 0 },
    { id: 't_mid', name: 'Routine', color: '#06B6D4', hotkey: '2', description: '', order: 1 },
    { id: 't_trial', name: 'Trial Phase', color: '#F59E0B', hotkey: '3', description: '', order: 2 },
  ];
  const nowMs = Date.now();
  const baseDate = new Date(nowMs - 14 * 86_400_000).toISOString();
  const presenceDates: string[] = [];
  for (let d = 0; d < 30; d += 1) {
    const dt = new Date(nowMs - d * 86_400_000);
    presenceDates.push(dt.toISOString().slice(0, 10));
  }

  const models: ModelRecord[] = [];
  const csvLines: string[] = [];

  for (let i = 0; i < modelCount; i += 1) {
    const username = `bench_model_${i}`;
    const presenceHours: Record<string, number> = {};
    for (let d = 0; d < 14; d += 1) {
      const dateKey = presenceDates[(i + d) % presenceDates.length];
      for (let slot = 0; slot < 3; slot += 1) {
        const hh = String((i + d + slot) % 24).padStart(2, '0');
        presenceHours[`${dateKey}T${hh}`] = 6;
      }
    }
    models.push({
      id: `m_${i}`,
      username,
      displayName: `Bench Model ${i}`,
      tierId: tiers[i % tiers.length].id,
      thumbnail: '',
      tags: ['hd', i % 2 === 0 ? 'asian' : 'latina'],
      notes: '',
      customLinks: [],
      cbexplorerAdded: i % 3 === 0,
      autoDvr: i % 4 === 0,
      strikeScore: (i % 5) - 2,
      strikeHistory: [],
      addedAt: baseDate,
      updatedAt: baseDate,
      lastReviewedAt: i % 6 === 0 ? new Date(nowMs - 10 * 86_400_000).toISOString() : undefined,
      activityLog: {
        presenceHours,
        lastSeenOnlineAt: new Date(nowMs - (i % 12) * 3_600_000).toISOString(),
        lastCheckedAt: new Date(nowMs - 60_000).toISOString(),
        totalSamples: 120,
      },
    });
    csvLines.push(username);
  }

  return {
    tiers,
    models,
    bulkCsvInput: csvLines.join(', '),
  };
}

function hasZeroBadNumbers(value: unknown, seen = new WeakSet<object>()): boolean {
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return true;
    seen.add(value);
    if (Array.isArray(value)) {
      return value.every((item) => hasZeroBadNumbers(item, seen));
    }
    return Object.values(value).every((val) => hasZeroBadNumbers(val, seen));
  }
  return true;
}

/**
 * Runs deterministic scale benchmarks, CSS compositor checks, and data-integrity assertions
 * to score WatchPulse's Optimization (0–100) and Stability (0–100) on every build.
 */
export function runStabilityAndOptimizationAudit(
  projectRoot: string
): HealthScoreReport {
  const { tiers, models, bulkCsvInput } = buildSyntheticScaleDataset(1000);
  const baseAppData = {
    ...createDefaultAppData(),
    tiers,
    models,
  };

  // --- Optimization Check 1: 1,000-Model Scale Pipeline Latency (35 pts) ---
  const t0 = performance.now();
  const rankMap = buildModelPlaylistRankMap(models, tiers);
  const reviewHelper = createModelReviewStatusHelper(models, tiers, 14, 14);
  const scheduleMatrix = computeWatchlistScheduleMatrix(models, { tiers });
  const parsedBulk = parseImportInput(bulkCsvInput);
  const sanitizedBulk = sanitizeClientAppData(baseAppData);
  const pipelineDurationMs = Number((performance.now() - t0).toFixed(2));

  const pipelineCorrect =
    rankMap.size === models.length &&
    Boolean(reviewHelper.getStatus(models[0])) &&
    scheduleMatrix.matrix.length === 7 &&
    scheduleMatrix.matrix[0].length === 24 &&
    parsedBulk.candidates.length === 1000 &&
    sanitizedBulk.models.length === 1000;

  let latencyPts = 0;
  if (pipelineCorrect) {
    if (pipelineDurationMs <= 650) {
      latencyPts = 35;
    } else if (pipelineDurationMs <= 1200) {
      latencyPts = 28;
    } else if (pipelineDurationMs <= 2200) {
      latencyPts = 18;
    }
  }

  // --- Optimization Check 2: CSS Compositor & Reduced-Motion Invariants (65 pts) ---
  const cssPath = path.join(projectRoot, 'src', 'index.css');
  const cssText = fs.readFileSync(cssPath, 'utf8');

  const morphBlockMatch = /@keyframes\s+modal-morph-in\s*\{[\s\S]*?\n\}/.exec(cssText);
  const morphFilterFree = Boolean(
    morphBlockMatch && !/filter\s*:/.test(morphBlockMatch[0])
  );

  const reducedMotionMatch =
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(cssText);
  const reducedMotionCoversAll = Boolean(
    reducedMotionMatch &&
      reducedMotionMatch[1].includes('.animate-panel-enter-left') &&
      reducedMotionMatch[1].includes('.animate-dune-sway-1') &&
      reducedMotionMatch[1].includes('.animate-prism-glide-1') &&
      reducedMotionMatch[1].includes('.animate-orbit-rotate-cw') &&
      reducedMotionMatch[1].includes('.wp-pill-glider')
  );

  const gpuDegradedDeactivates =
    cssText.includes('[data-gpu-degraded="true"] .animate-panel-enter-left') &&
    cssText.includes('[data-gpu-degraded="true"] .animate-dune-sway-3') &&
    cssText.includes('[data-gpu-degraded="true"] .animate-bokeh-float-3') &&
    cssText.includes('[data-gpu-degraded="true"] .wp-pill-glider');

  const closestSideMatches =
    cssText.match(/radial-gradient\(\s*ellipse\s+closest-side/g) || [];
  const legacyClippedAuraMatches =
    cssText.match(/--aura-(?:cyan|azure|violet|magenta|emerald|nexus)-gradient:[\s\S]*?radial-gradient\(ellipse at /g) ||
    [];
  const legacyGreyRuleRemoved = !cssText.includes('[data-theme="grey"]');
  const fivePalettesDefined =
    cssText.includes('[data-palette="smoky_lavender"]') &&
    cssText.includes('[data-palette="warm_mocha"]') &&
    cssText.includes('[data-palette="forest_olive"]') &&
    cssText.includes('[data-palette="midnight_slate"]') &&
    cssText.includes('[data-palette="burgundy_rose"]') &&
    cssText.includes('--pal-jewel:') &&
    cssText.includes('[data-theme-reveal="true"]::view-transition-new(root)');
  const auraNodesFeathered =
    closestSideMatches.length >= 25 &&
    legacyClippedAuraMatches.length === 0 &&
    legacyGreyRuleRemoved &&
    fivePalettesDefined;

  const optimizationScore = Math.min(
    100,
    latencyPts +
      (morphFilterFree ? 20 : 0) +
      (reducedMotionCoversAll && gpuDegradedDeactivates ? 25 : 0) +
      (auraNodesFeathered ? 20 : 0)
  );

  // --- Stability Check 1: Sanitizer Idempotence & Malformed Recovery (25 pts) ---
  const malformedPayload = {
    version: 'bad',
    models: [
      {
        id: 'bad_1',
        username: '   @@@TestModel  ',
        displayName: '',
        tierId: 'non_existent_tier',
        tags: ['valid', '', 123],
        strikeScore: Number.NaN,
        addedAt: 'not-a-date',
        updatedAt: null,
        customLinks: [
          {
            id: 'lnk1',
            label: 'XSS',
            url: 'javascript:alert(1)',
          },
          {
            id: 'lnk2',
            label: 'OkVOD',
            url: 'https://example.com/video.mp4',
            chapters: [
              { id: 'c1', offsetSec: -5, endSec: 30, label: 'Start', color: '#abc' },
              { offsetSec: 'oops', label: 'Invalid' },
            ],
          },
        ],
      },
    ],
    tiers: 'not-an-array',
    settings: {
      pollIntervalSeconds: -999,
      liveFeed: { pollSeconds: 999999 },
    },
  };
  const pass1Server = sanitizeAppData(malformedPayload);
  const pass2Server = sanitizeAppData(pass1Server);
  const pass3Server = sanitizeAppData(pass2Server);
  const pass1Client = sanitizeClientAppData(malformedPayload);
  const pass2Client = sanitizeClientAppData(pass1Client);
  const pass3Client = sanitizeClientAppData(pass2Client);
  const serverIdempotent = isDeepStrictEqual(pass2Server, pass3Server);
  const clientIdempotent = isDeepStrictEqual(pass2Client, pass3Client);
  const idempotentRecovery =
    serverIdempotent &&
    clientIdempotent &&
    pass1Server.tiers.length >= 1 &&
    pass1Server.models.length === 1 &&
    pass1Server.models[0].tierId === 'inbox';

  // --- Stability Check 2: Zero NaN/Infinity Across Analytics Helpers (25 pts) ---
  const activitySample = computeActivitySummary(models[0]);
  const topNavSample = computeTopNavModelMetrics(models, {});
  const caseSample = computeCaseFileAnalytics({
    model: models[0],
    allModels: models,
    tier: tiers[0],
    inboxName: 'Unsorted',
    staleOfflineDays: 14,
    defaultReviewCadenceDays: 14,
    reviewSpreadDays: 7,
    isLiveNow: true,
  });
  const usuallySample = getUsuallyLiveNowMeta(models[0]);
  const numericIntegrityOk =
    hasZeroBadNumbers(activitySample) &&
    hasZeroBadNumbers(topNavSample) &&
    hasZeroBadNumbers(caseSample) &&
    hasZeroBadNumbers(usuallySample) &&
    hasZeroBadNumbers(scheduleMatrix);

  // --- Stability Check 3: Path Traversal, Protocol & Hex Security + Bounded Strikes (25 pts) ---
  const safePathBlocks =
    !isPathInsideRoot('D:\\Vault\\..\\Windows\\System32\\cmd.exe', 'D:\\Vault') &&
    !isPathInsideRoot('D:\\VaultOther\\clip.mp4', 'D:\\Vault') &&
    isPathInsideRoot('D:\\Vault\\alice\\rec.mp4', 'D:\\Vault');
  const safeUrls =
    normalizeExternalUrl('javascript:alert(1)') === '' &&
    normalizeExternalUrl('data:text/html,<script>1</script>') === '' &&
    normalizeExternalUrl('https://chaturbate.com/alice/') === 'https://chaturbate.com/alice/';
  const safeHexColors =
    sanitizeChapterColor('red; background:url(x)') === undefined &&
    sanitizeChapterColor('#ec4899') === '#EC4899' &&
    sanitizeChapterColor('#f0a') === '#FF00AA';
  const strikeBounded = applyModelStrike(
    models[0],
    {
      delta: 1,
      reason: 'Consistent top stream',
      source: 'casefile',
    },
    tiers
  );
  const securityAndStrikeOk =
    safePathBlocks &&
    safeUrls &&
    safeHexColors &&
    Array.isArray(strikeBounded.strikeHistory) &&
    Number.isFinite(strikeBounded.strikeScore);

  // --- Stability Check 4: Timeline Chapter Color, Corrupt JSON & Crash-Loop Resilience (25 pts) ---
  const recoveredChapters = parseChapterDatafileJson({
    markers: [
      { id: 'u1', offsetSec: 42, endSec: 98, label: 'Dance', color: '#ec4899', kind: 'manual' },
      { id: 's1', offsetSec: 18, label: 'Viewer spike', kind: 'viewer_spike', viewers: 250 },
      { id: 'bad', offsetSec: 'broken' },
    ],
  });
  const corruptJsonSafe = parseChapterDatafileJson('{not valid json!!!');
  const sanitizedChapList = sanitizeVodChaptersList([
    { id: 'a', offsetSec: 10, endSec: 5, label: 'Inverted end clamped' },
  ]);
  const crashTracker = new CrashLoopTracker(3, 30_000);
  const c1 = crashTracker.recordCrash('main', 1_000);
  const c2 = crashTracker.recordCrash('main', 5_000);
  const c3 = crashTracker.recordCrash('main', 12_000);
  const crashBreakerOk =
    !c1.circuitTripped && !c2.circuitTripped && c3.circuitTripped && c3.crashesInWindow === 3;
  const chaptersResilient =
    recoveredChapters.markers.length === 2 &&
    corruptJsonSafe.markers.length === 0 &&
    getChapterDisplayColor(recoveredChapters.markers[0]) === DEFAULT_VIEWER_SPIKE_COLOR &&
    getChapterDisplayColor(recoveredChapters.markers[1]) === '#EC4899' &&
    getChapterDisplayColor({ kind: 'manual' }) === DEFAULT_USER_CHAPTER_COLOR &&
    sanitizedChapList.length === 1 &&
    sanitizedChapList[0].endSec === undefined &&
    crashBreakerOk;

  const stabilityScore =
    (idempotentRecovery ? 25 : 0) +
    (numericIntegrityOk ? 25 : 0) +
    (securityAndStrikeOk ? 25 : 0) +
    (chaptersResilient ? 25 : 0);

  const overallScore = Math.round((stabilityScore + optimizationScore) / 2);

  return {
    stabilityScore,
    optimizationScore,
    overallScore,
    pipelineDurationMs,
    breakdown: {
      pipelineCorrect,
      pipelineDurationMs,
      morphFilterFree,
      reducedMotionCoversAll,
      gpuDegradedDeactivates,
      auraNodesFeathered,
      idempotentRecovery,
      numericIntegrityOk,
      securityAndStrikeOk,
      chaptersResilient,
    },
  };
}
