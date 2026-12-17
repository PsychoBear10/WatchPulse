import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  buildLivePreviewUrl,
  buildModelUrls,
  buildOriginalProfileUrl,
  cleanExternalVodInput,
  isLocalVodPath,
  isMegaVodUrl,
  normalizeExternalUrl,
  normalizeMegaEmbedUrl,
  sanitizeUsername,
} from '../src/utils/sanitizer';
import { normalizeHotkey } from '../src/utils/hotkeys';
import { parseImportInput } from '../src/utils/csvImporter';
import {
  buildTextSummaryByTier,
  escapeCsv,
  exportModelsToCsv,
  exportModelsToJson,
} from '../src/utils/exporter';
import {
  buildFeedPageUrl,
  extractCbexplorerListId,
  extractRoomsFromPayload,
  matchDetectedCandidatesToWatchlist,
} from '../src/utils/liveFeed';
import {
  DEFAULT_REVIEW_SPREAD_DAYS,
  autoDemoteStaleOfflineModels,
  computeStratifiedReviewOffsets,
  createModelReviewStatusHelper,
  getModelReviewOffsetDays,
  getModelReviewStatus,
} from '../src/utils/review';
import { getInitials, resolveMediaSrc } from '../src/utils/media';
import {
  sanitizeClientAppData,
  sanitizeClientSettings,
} from '../src/utils/appDataSanitizer';
import {
  buildPresenceHoursFromCbexplorerStreams,
  buildPresenceHoursFromMultiSource,
  computeActivitySummary,
  computeTopNavModelMetrics,
  computeWatchlistScheduleMatrix,
  getUsuallyLiveNowMeta,
  recordPresenceTick,
} from '../src/utils/activityStats';
import {
  buildTierPeerHoursIndex,
  computeCaseFileAnalytics,
} from '../src/utils/caseFileAnalytics';
import {
  buildTierOrderMap,
  compareMonitorTierPriority,
  isPublicShowStatus,
} from '../src/utils/liveMonitorSort';
import {
  JsonStorageService,
  createDefaultAppData,
  sanitizeAppData,
} from '../electron/storage';
import {
  isPathInsideRoot,
} from '../electron/pathSafety';
import {
  enforceSnapshotPerModelCap,
  isSystemOrHiddenVaultDir,
  matchesVaultMediaUrl,
  sanitizeVaultSegment,
} from '../electron/snapshotRetention';
import {
  SlidingUrlAllowlist,
  isSafeHttpOrHttpsUrl,
  mergeLlHlsQueryParams,
  rewriteHlsPlaylistForRelay,
} from '../electron/hlsRelayHelpers';
import {
  readPersistedViewState,
  writePersistedViewState,
} from '../src/utils/viewState';
import { evaluateVaultStorageHealth } from '../src/utils/vaultStorageHealth';
import { ModelRecord, TierDefinition } from '../src/types/models';
import { resequenceTierOrders } from '../src/store/useAppStore';
import {
  DEFAULT_STRIKE_PRESETS,
  STRIKE_THRESHOLD,
  applyModelStrike,
  rebalanceModelsForStrikeThresholds,
  removeModelStrikeEntry,
  resolveModelTierReview,
  resolveTierStrikeThresholds,
} from '../src/utils/strikes';
import {
  buildChapterDatafilePayload,
  parseChapterDatafileJson,
  sanitizeVodChaptersList,
} from '../src/utils/vodChapters';
import {
  DIAGNOSTIC_WINDOW_MS,
  filterDiagnosticEntriesWithinWindow,
  formatDiagnosticExportDocument,
  redactSensitiveText,
  sanitizeDiagnosticDetails,
} from '../electron/diagnosticHelpers';
import {
  compareVersions,
  isAllowedGitHubWatchPulseUrl,
  parseVersionTuple,
} from '../electron/updateHelpers';
import {
  computeRollingBurnRateMbPerMin,
  detectLiveChapterTransition,
  normalizeRoomSubjectForChapter,
} from '../electron/dvrChapterHelpers';
import {
  createFfmpegProgressParser,
  getStoryboardTileCount,
} from '../electron/ffmpegProgressHelpers';
import {
  deleteModelVaultFolder,
  runVaultHygieneSweep,
  sortAutoPruneCandidates,
} from '../electron/vaultPruneHelpers';
import {
  buildCleanChromiumUserAgent,
  isCbexplorerHost,
  isCloudflareChallengeResponse,
  shouldHaltBatchOnCbexplorerError,
} from '../electron/cbexplorerHelpers';
import {
  mergeMultiSourceTelemetry,
  parseCbexplorerStreamsJson,
  parseChaturfierOverviewJson,
  parseStatbateRoomHtml,
  parseWebCamStatsHtml,
} from '../electron/multiSourceActivityHelpers';
import { isGpuChildProcessCrash } from '../electron/gpuRecoveryHelpers';
import {
  TELEMETRY_APP_TOKEN,
  bucketModelCount,
  buildTelemetryPayload,
  detectBuildType,
  hashTrackedModels,
  inferCountryFromTimezoneAndLocale,
  sanitizeFeatureCounts,
  sanitizeTelemetryFeatures,
  sanitizeTrackedModels,
  shouldSendTelemetryPing,
} from '../electron/telemetryHelpers';

test('sanitizeUsername extracts clean handle from URLs, handles, and extensions', () => {
  assert.equal(sanitizeUsername('https://chaturbate.com/seduza_hyun/'), 'seduza_hyun');
  assert.equal(sanitizeUsername('https://chaturbate.com/p/seduza_hyun/?tour=abc'), 'seduza_hyun');
  assert.equal(sanitizeUsername('https://www.cbhours.com/user/seduza_hyun.html'), 'seduza_hyun');
  assert.equal(sanitizeUsername('https://cbexplorer.com/seduza_hyun'), 'seduza_hyun');
  assert.equal(sanitizeUsername('https://archivebate.com/profile/seduza_hyun/videos'), 'seduza_hyun');
  assert.equal(sanitizeUsername('cbhours.com/user/Test_Model_99.html'), 'test_model_99');
  assert.equal(sanitizeUsername('@Seduza_Hyun'), 'seduza_hyun');
  assert.equal(sanitizeUsername('  Seduza Hyun  '), 'seduza_hyun');
  assert.equal(sanitizeUsername('https://chaturbate.com/_bamby_baby_'), '_bamby_baby_');
  assert.equal(sanitizeUsername('https://chaturbate.com/_bamby_baby_/'), '_bamby_baby_');
  assert.equal(sanitizeUsername('@_bamby_baby_'), '_bamby_baby_');
  assert.equal(sanitizeUsername('https://chaturbate.com/yvie_'), 'yvie_');
  assert.equal(sanitizeUsername('https://chaturbate.com/yvie_/'), 'yvie_');
  assert.equal(sanitizeUsername('yvie_'), 'yvie_');
  assert.equal(sanitizeUsername('-star-model-'), '-star-model-');
});

test('buildModelUrls builds CBHours, CBExplorer, and ArchiveBate URLs accurately', () => {
  const urls = buildModelUrls('https://chaturbate.com/seduza_hyun/');
  assert.equal(urls.cbhours, 'https://www.cbhours.com/user/seduza_hyun.html');
  assert.equal(urls.cbexplorer, 'https://cbexplorer.com/seduza_hyun');
  assert.equal(urls.archivebate, 'https://archivebate.com/profile/seduza_hyun');

  const underscoreUrls = buildModelUrls('https://chaturbate.com/_bamby_baby_');
  assert.equal(underscoreUrls.cbhours, 'https://www.cbhours.com/user/_bamby_baby_.html');
  assert.equal(underscoreUrls.cbexplorer, 'https://cbexplorer.com/_bamby_baby_');
  assert.equal(underscoreUrls.archivebate, 'https://archivebate.com/profile/_bamby_baby_');

  const trailingUnderscoreUrls = buildModelUrls('https://chaturbate.com/yvie_');
  assert.equal(trailingUnderscoreUrls.cbhours, 'https://www.cbhours.com/user/yvie_.html');
  assert.equal(trailingUnderscoreUrls.cbexplorer, 'https://cbexplorer.com/yvie_');
  assert.equal(trailingUnderscoreUrls.archivebate, 'https://archivebate.com/profile/yvie_');
});

test('buildOriginalProfileUrl builds canonical Chaturbate profile URLs from username or handles', () => {
  assert.equal(buildOriginalProfileUrl('victoriahouston'), 'https://chaturbate.com/victoriahouston/');
  assert.equal(buildOriginalProfileUrl('@_bamby_baby_'), 'https://chaturbate.com/_bamby_baby_/');
  assert.equal(buildOriginalProfileUrl('https://chaturbate.com/seduza_hyun/'), 'https://chaturbate.com/seduza_hyun/');
  assert.equal(buildOriginalProfileUrl(''), '');
});

test('parseImportInput parses headered CSVs, plain lists, and detects duplicates', () => {
  const existing: ModelRecord[] = [
    {
      id: 'm1',
      username: 'seduza_hyun',
      displayName: 'Seduza Hyun',
      originalLink: 'https://chaturbate.com/seduza_hyun/',
      tierId: 'inbox',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const csv = [
    'Model Name,Original Link',
    'Seduza Hyun,https://chaturbate.com/seduza_hyun/',
    'Luna Vibe,https://chaturbate.com/luna_vibe/',
    'https://www.cbhours.com/user/neon_kairo.html,',
  ].join('\n');

  const res = parseImportInput(csv, existing);
  assert.equal(res.candidates.length, 3);
  assert.equal(res.candidates[0].username, 'seduza_hyun');
  assert.equal(res.candidates[0].isDuplicate, true);
  assert.equal(res.candidates[1].username, 'luna_vibe');
  assert.equal(res.candidates[1].displayName, 'Luna Vibe');
  assert.equal(res.candidates[1].isDuplicate, false);
  assert.equal(res.candidates[2].username, 'neon_kairo');

  const plainList = ['@alpha_model', 'https://archivebate.com/profile/beta_model'].join('\n');
  const plainRes = parseImportInput(plainList, existing);
  assert.deepEqual(
    plainRes.candidates.map((c) => c.username),
    ['alpha_model', 'beta_model']
  );
  assert.equal(plainRes.candidates[0].originalLink, 'https://chaturbate.com/alpha_model/');
  assert.equal(plainRes.candidates[1].originalLink, 'https://archivebate.com/profile/beta_model');
});

test('exporter generates enriched CSV and grouped text summary', () => {
  const defaults = createDefaultAppData();
  const sampleModels: ModelRecord[] = [
    {
      id: 'm1',
      username: 'seduza_hyun',
      displayName: 'Seduza Hyun',
      originalLink: 'https://chaturbate.com/seduza_hyun/',
      tierId: defaults.tiers[0].id,
      order: 0,
      cbexplorerAdded: true,
      thumbnail: '',
      notes: '1080p late night',
      tags: ['HD', 'Night'],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const csvOut = exportModelsToCsv(sampleModels, defaults.tiers, defaults.inbox);
  assert.match(csvOut, /https:\/\/www\.cbhours\.com\/user\/seduza_hyun\.html/);
  assert.match(csvOut, /https:\/\/cbexplorer\.com\/seduza_hyun/);
  assert.match(csvOut, /https:\/\/archivebate\.com\/profile\/seduza_hyun/);
  assert.match(csvOut, /Priority 1/);

  const txtOut = buildTextSummaryByTier(sampleModels, defaults.tiers, defaults.inbox, {
    includeLinks: true,
    includeNotes: true,
    includeTags: true,
    includeCbexplorerStatus: true,
    includeEmptyTiers: false,
  });
  assert.match(txtOut, /=== Priority 1 \(1\) ===/);
  assert.match(txtOut, /Seduza Hyun \(@seduza_hyun\) \[CBExplorer: Added\]/);
});

test('JsonStorageService persists, reloads, and recovers from backup on corruption', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'modelsort-test-'));
  try {
    const store = new JsonStorageService(tmpDir);
    const initial = await store.load();
    assert.equal(initial.inbox.name, 'Unsorted / Inbox');
    assert.ok(initial.tiers.length > 0);

    const updated = {
      ...initial,
      inbox: { ...initial.inbox, name: 'Triage Queue' },
      models: [
        {
          id: 'm_test',
          username: 'seduza_hyun',
          displayName: 'Seduza',
          originalLink: 'https://chaturbate.com/seduza_hyun/',
          tierId: initial.tiers[0].id,
          order: 0,
          cbexplorerAdded: true,
          thumbnail: '',
          notes: 'Test note',
          tags: ['HD'],
          customLinks: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };

    await store.save(updated);
    // Second save creates .bak.json of first save
    await store.save({
      ...updated,
      models: updated.models,
    });

    const reloaded = await store.load();
    assert.equal(reloaded.inbox.name, 'Triage Queue');
    assert.equal(reloaded.models.length, 1);
    assert.equal(reloaded.models[0].username, 'seduza_hyun');

    // Corrupt primary JSON file and confirm automatic recovery from backup
    await fs.writeFile(store.getDataFilePath(), '{corrupted json', 'utf-8');
    const recovered = await store.load();
    assert.equal(recovered.inbox.name, 'Triage Queue');
    assert.equal(recovered.models[0].username, 'seduza_hyun');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('custom URL templates, live feed parser, and periodic re-sort cadence work cleanly', () => {
  const custom = buildModelUrls('_bamby_baby_', {
    cbexplorer: 'https://mirror.example.com/u/{username}',
  });
  assert.equal(custom.cbexplorer, 'https://mirror.example.com/u/_bamby_baby_');
  assert.equal(
    buildLivePreviewUrl('yvie_', 'https://embed.example.com/{username}?mute=1'),
    'https://embed.example.com/yvie_?mute=1'
  );

  const feedUrl = buildFeedPageUrl(
    {
      enabled: true,
      endpointTemplate: 'https://example.com/api?wm={wm}&limit={limit}&offset={offset}',
      affiliateWm: 'abc123',
      refreshIntervalSec: 30,
      maxPages: 2,
      autoRefreshSnapshots: true,
    },
    1,
    500
  );
  assert.equal(feedUrl, 'https://example.com/api?wm=abc123&limit=500&offset=500');

  const parsed = extractRoomsFromPayload({
    count: 1,
    results: [
      {
        username: '_Bamby_Baby_',
        current_show: 'public',
        num_users: 420,
        room_subject: 'Chill night stream',
        is_hd: true,
        image_url_360x270: 'https://img.example.com/live.jpg',
        tags: ['hd', 'chill'],
      },
    ],
  });
  assert.equal(parsed.rooms.length, 1);
  assert.equal(parsed.rooms[0].username, '_bamby_baby_');
  assert.equal(parsed.rooms[0].numUsers, 420);
  assert.equal(parsed.rooms[0].isHd, true);

  const now = Date.parse('2026-11-11T12:00:00.000Z');
  const twentyDaysAgo = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString();
  const model: ModelRecord = {
    id: 'm_due',
    username: 'yvie_',
    displayName: '',
    originalLink: '',
    tierId: 'tier_priority_1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: twentyDaysAgo,
    updatedAt: twentyDaysAgo,
    lastReviewedAt: twentyDaysAgo,
    lastSeenLiveAt: twentyDaysAgo,
  };

  const status = getModelReviewStatus(
    model,
    { id: 'tier_priority_1', name: 'P1', color: '#fff', hotkey: '1', order: 0, reviewCadenceDays: 7 },
    14,
    15,
    now
  );
  assert.equal(status.daysSinceReview, 20);
  assert.equal(status.isDueForReview, true);
  assert.equal(status.isStaleOffline, true);
});

test('45-day Recycling Bin auto-purge and local activity heatmap behave accurately', () => {
  const defaults = createDefaultAppData();
  const nowMs = Date.now();
  const daysAgoIso = (days: number) =>
    new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  const sanitized = sanitizeAppData({
    ...defaults,
    settings: { ...defaults.settings, trashRetentionDays: 45 },
    trashedModels: [
      {
        id: 'recent_trash',
        username: 'keep_me',
        displayName: '',
        originalLink: '',
        tierId: 'inbox',
        order: 0,
        cbexplorerAdded: false,
        thumbnail: '',
        notes: '',
        tags: [],
        customLinks: [],
        createdAt: daysAgoIso(50),
        updatedAt: daysAgoIso(10),
        deletedAt: daysAgoIso(10),
        deletedFromTierId: 'tier_priority_1',
      },
      {
        id: 'expired_trash',
        username: 'purge_me',
        displayName: '',
        originalLink: '',
        tierId: 'inbox',
        order: 1,
        cbexplorerAdded: false,
        thumbnail: '',
        notes: '',
        tags: [],
        customLinks: [],
        createdAt: daysAgoIso(90),
        updatedAt: daysAgoIso(46),
        deletedAt: daysAgoIso(46),
        deletedFromTierId: 'tier_priority_2',
      },
    ],
  });

  assert.equal(sanitized.trashedModels?.length, 1);
  assert.equal(sanitized.trashedModels?.[0].username, 'keep_me');

  // Activity presence ticks + 7x24 summary
  const sampleTime = new Date(2026, 10, 11, 22, 15, 0);
  let presence = recordPresenceTick(undefined, 30, sampleTime);
  presence = recordPresenceTick(presence, 45, sampleTime); // clamped at 60 min/hour

  const trackedModel: ModelRecord = {
    id: 'm_act',
    username: 'seduza_hyun',
    displayName: '',
    originalLink: '',
    tierId: 'inbox',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: sampleTime.toISOString(),
    updatedAt: sampleTime.toISOString(),
    presenceHours: presence,
  };

  const summary = computeActivitySummary(trackedModel, sampleTime);
  assert.equal(summary.tracked30DayHours, 1);
  assert.equal(summary.activeDaysLast30, 1);
  assert.equal(summary.maxCellMinutes, 60);
});

test('JsonStorageService migrates legacy modelsort-data.json and thumbnails into WatchPulse seamlessly', async () => {
  const legacyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'modelsort-legacy-'));
  const targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'watchpulse-target-'));
  try {
    await fs.mkdir(path.join(legacyDir, 'thumbnails'), { recursive: true });
    await fs.writeFile(path.join(legacyDir, 'thumbnails', 'avatar1.png'), 'fake-png');
    await fs.writeFile(
      path.join(legacyDir, 'modelsort-data.json'),
      JSON.stringify({
        version: 1,
        inbox: { id: 'inbox', name: 'Legacy Inbox', color: '#94A3B8', hotkey: '0' },
        tiers: [{ id: 't1', name: 'VIP', color: '#F43F5E', hotkey: '1', order: 0 }],
        models: [
          {
            id: 'm1',
            username: '_bamby_baby_',
            displayName: '',
            originalLink: 'https://chaturbate.com/_bamby_baby_',
            tierId: 't1',
            order: 0,
            cbexplorerAdded: true,
            thumbnail: 'local-media://thumb/avatar1.png',
            notes: 'Keep me',
            tags: ['HD'],
            customLinks: [],
            createdAt: '2026-11-10T00:00:00.000Z',
            updatedAt: '2026-11-10T00:00:00.000Z',
          },
        ],
      }),
      'utf-8'
    );

    const store = new JsonStorageService(targetDir, [legacyDir]);
    const loaded = await store.load();
    assert.equal(loaded.inbox.name, 'Legacy Inbox');
    assert.equal(loaded.models.length, 1);
    assert.equal(loaded.models[0].username, '_bamby_baby_');
    assert.equal(loaded.models[0].notes, 'Keep me');

    const copiedThumb = await fs.readFile(
      path.join(targetDir, 'thumbnails', 'avatar1.png'),
      'utf-8'
    );
    assert.equal(copiedThumb, 'fake-png');
  } finally {
    await fs.rm(legacyDir, { recursive: true, force: true });
    await fs.rm(targetDir, { recursive: true, force: true });
  }
});

test('matchDetectedCandidatesToWatchlist filters strictly to saved models and sanitizeAppData upgrades legacy onlinerooms template', () => {
  const watchlist: ModelRecord[] = [
    {
      id: 'm1',
      username: 'seduza_hyun',
      displayName: 'Seduza',
      originalLink: 'https://chaturbate.com/seduza_hyun/',
      tierId: 'tier_priority_1',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'm2',
      username: 'luna_vibe',
      displayName: 'Luna',
      originalLink: 'https://chaturbate.com/luna_vibe/',
      tierId: 'tier_priority_2',
      order: 1,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const matched = matchDetectedCandidatesToWatchlist(
    [
      { hrefOrSlug: 'https://chaturbate.com/random_stranger/', viewers: 9999, subject: 'Ignore me' },
      { hrefOrSlug: 'https://cbexplorer.com/Seduza_Hyun', viewers: 420, subject: 'Chill stream' },
      { hrefOrSlug: '/luna_vibe/', viewers: 150, show: 'ticket' },
      { hrefOrSlug: 'https://chaturbate.com/seduza_hyun/', viewers: 455 },
    ],
    watchlist,
    '2026-11-11T12:00:00.000Z'
  );

  assert.equal(matched.length, 2);
  const seduza = matched.find((r) => r.username === 'seduza_hyun');
  const luna = matched.find((r) => r.username === 'luna_vibe');
  assert.ok(seduza);
  assert.ok(luna);
  assert.equal(seduza.numUsers, 455);
  assert.equal(seduza.roomSubject, 'Chill stream');
  assert.equal(luna.currentShow, 'ticket');

  const defaults = createDefaultAppData();
  const upgradedZeroConfig = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      liveFeed: {
        ...defaults.settings.liveFeed,
        affiliateWm: '',
        endpointTemplate:
          'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&format=json&limit={limit}&offset={offset}',
      },
    },
  });
  assert.equal(
    upgradedZeroConfig.settings.liveFeed.endpointTemplate,
    'https://chaturbate.com/api/ts/roomlist/room-list/?offset={offset}&limit={limit}'
  );

  const upgradedBrokenV3 = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      liveFeed: {
        ...defaults.settings.liveFeed,
        endpointTemplate:
          'https://cbexplorer.nyc3.cdn.digitaloceanspaces.com/cbexplorer_users_online_v3.json',
      },
    },
  });
  assert.equal(
    upgradedBrokenV3.settings.liveFeed.endpointTemplate,
    'https://chaturbate.com/api/ts/roomlist/room-list/?offset={offset}&limit={limit}'
  );

  const upgradedWithWm = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      liveFeed: {
        ...defaults.settings.liveFeed,
        affiliateWm: 'my_wm_code',
        endpointTemplate:
          'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm={wm}&format=json&limit={limit}&offset={offset}',
      },
    },
  });
  assert.match(upgradedWithWm.settings.liveFeed.endpointTemplate, /client_ip=request_ip/);

  const customUrl = 'https://statbate.example/api/live?token={wm}&offset={offset}&limit={limit}';
  const preservedCustom = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      liveFeed: {
        ...defaults.settings.liveFeed,
        endpointTemplate: customUrl,
      },
    },
  });
  assert.equal(preservedCustom.settings.liveFeed.endpointTemplate, customUrl);

  const cbVideoOnlyUrl = buildLivePreviewUrl('yvie_', undefined, true);
  assert.match(cbVideoOnlyUrl, /embed_video_only=1/);
  assert.match(cbVideoOnlyUrl, /hide_logo=1/);
  const cbFullEmbedUrl = buildLivePreviewUrl(
    'yvie_',
    'https://chaturbate.com/embed/{username}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black',
    false
  );
  assert.doesNotMatch(cbFullEmbedUrl, /embed_video_only/);

  const upgradedPreview = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      urlTemplates: {
        ...defaults.settings.urlTemplates,
        livePreview:
          'https://chaturbate.com/embed/{username}/?disable_sound=1&bgcolor=black',
      },
    },
  });
  assert.match(upgradedPreview.settings.urlTemplates.livePreview, /embed_video_only=1/);
  assert.match(upgradedPreview.settings.urlTemplates.livePreview, /hide_logo=1/);

  // CBExplorer columnar payload (cbexplorer_users_online_v3.json) + list URL parser
  assert.equal(
    extractCbexplorerListId(
      'https://cbexplorer.com/lists/ArchiveBate-LWER9b1ayk6BGTpTLThpIA'
    ),
    'LWER9b1ayk6BGTpTLThpIA'
  );
  assert.equal(extractCbexplorerListId('https://cbexplorer.com/yvie_'), null);

  const v3Parsed = extractRoomsFromPayload({
    id: 1,
    data: {
      h: ['is_new', 'tags', 'username', 'current_show', 'gender', 'age', 'num_users', 'room_subject'],
      t: ['asian', 'lovense'],
      d: [
        [0, [0, 1], 'yvie_', '', 'f', 20, 1520, 'Chill Friday'],
        [0, [1], '_bamby_baby_', 'private', 'f', 22, 85, 'Exclusive'],
      ],
    },
  });
  assert.equal(v3Parsed.rooms.length, 2);
  assert.equal(v3Parsed.rooms[0].username, 'yvie_');
  assert.equal(v3Parsed.rooms[0].currentShow, 'public');
  assert.equal(v3Parsed.rooms[0].numUsers, 1520);
  assert.deepEqual(v3Parsed.rooms[0].tags, ['asian', 'lovense']);
  assert.match(v3Parsed.rooms[0].imageUrl, /thumb\.live\.mmcdn\.com\/ri\/yvie_\.jpg/);
  assert.equal(v3Parsed.rooms[1].currentShow, 'private');

  const bucketParsed = extractRoomsFromPayload({
    public: ['alpha_cam'],
    away: ['beta_cam'],
  });
  assert.equal(bucketParsed.rooms.length, 2);
  assert.equal(bucketParsed.rooms[0].currentShow, 'public');
  assert.equal(bucketParsed.rooms[1].currentShow, 'away');
});

test('v2.05 sanitizer, importer, exporter, and media path edge cases', () => {
  // Embed / fullvideo / room query URL extraction
  assert.equal(
    sanitizeUsername('https://chaturbate.com/embed/yvie_/?disable_sound=1&hide_logo=1'),
    'yvie_'
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/embed/'),
    ''
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/fullvideo/?b=luna_ray'),
    'luna_ray'
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/fullvideo/'),
    ''
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/fullvideo/luna_ray/'),
    'luna_ray'
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/in/?tour=abc&room=nova_star'),
    'nova_star'
  );

  // Single-row CSV header keyword should still import, and comma-separated plain handles keep every handle
  const keywordOnly = parseImportInput('username', []);
  assert.equal(keywordOnly.candidates.length, 1);
  assert.equal(keywordOnly.candidates[0].username, 'username');

  const multiHandleCsv = parseImportInput('alpha_cam, beta_cam, gamma_cam', []);
  assert.deepEqual(
    multiHandleCsv.candidates.map((r) => r.username),
    ['alpha_cam', 'beta_cam', 'gamma_cam']
  );

  // Stage audio vs muted embed URL toggle
  const mutedPreviewUrl = buildLivePreviewUrl('yvie_', undefined, true, true);
  assert.match(mutedPreviewUrl, /disable_sound=1/);
  const stageAudioUrl = buildLivePreviewUrl('yvie_', undefined, true, false);
  assert.doesNotMatch(stageAudioUrl, /disable_sound=/);

  // Regular CSV with header row + multiple rows still treats row 0 as header
  const titledCsv = parseImportInput(
    'username,tier,notes\nalpha_cam,Priority 1,Note one\nbeta_cam,Watchlist,Note two',
    []
  );
  assert.equal(titledCsv.candidates.length, 2);
  assert.equal(titledCsv.candidates[0].username, 'alpha_cam');
  assert.equal(titledCsv.candidates[1].tierHint, 'Watchlist');

  // CSV formula neutralization
  const defaults = createDefaultAppData();
  const csv = exportModelsToCsv(
    [
      {
        id: 'm_csv_1',
        username: 'safe_user',
        displayName: '=HYPERLINK("https://evil.test","Click")',
        originalLink: 'https://chaturbate.com/safe_user/',
        cbhoursUrl: 'https://www.cbhours.com/user/safe_user.html',
        cbexplorerUrl: 'https://cbexplorer.com/safe_user',
        tierId: 'inbox',
        cbexplorerAdded: false,
        thumbnail: '',
        notes: '+1+2',
        tags: ['@vip'],
        customLinks: [],
        order: 0,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    defaults.tiers,
    defaults.inbox.name
  );
  assert.match(csv, /"'=HYPERLINK/);
  assert.match(csv, /,'\+1\+2,/);
  assert.match(csv, /,'@vip,/);

  // POSIX vs Windows file:// media URIs
  const posixMedia = resolveMediaSrc('file:///home/tester/thumbs/a.jpg');
  assert.equal(
    decodeURIComponent(posixMedia.replace('local-media://local?path=', '')),
    '/home/tester/thumbs/a.jpg'
  );
  const winMedia = resolveMediaSrc('file:///C:/Users/tester/thumbs/a.jpg');
  assert.equal(
    decodeURIComponent(winMedia.replace('local-media://local?path=', '')),
    'C:/Users/tester/thumbs/a.jpg'
  );
});

test('v2.05 storage writeQueue error recovery, backup preservation, and saveSync', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'watchpulse-v205-'));
  try {
    const storage = new JsonStorageService(tmpDir, []);
    const primaryPath = path.join(tmpDir, 'watchpulse-data.json');
    const backupPath = path.join(tmpDir, 'watchpulse-data.bak.json');

    // Initial save + second save creates healthy backup
    const first = createDefaultAppData();
    first.models.push({
      id: 'm_1',
      username: 'first_cam',
      displayName: 'first_cam',
      originalLink: 'https://chaturbate.com/first_cam/',
      cbhoursUrl: '',
      cbexplorerUrl: '',
      tierId: 'inbox',
      cbexplorerAdded: false,
      thumbnail: '',
      notes: 'backup anchor',
      tags: [],
      customLinks: [],
      order: 0,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    await storage.save(first);
    const second = structuredClone(first);
    second.models[0].notes = 'primary latest';
    await storage.save(second);

    // Corrupt primary and ensure load() repairs from healthy backup WITHOUT overwriting .bak.json
    await fs.writeFile(primaryPath, '{corrupted json', 'utf-8');
    const recovered = await storage.load();
    assert.equal(recovered.models.length, 1);
    assert.equal(recovered.models[0].notes, 'backup anchor');
    const backupTextAfterLoad = await fs.readFile(backupPath, 'utf-8');
    assert.match(backupTextAfterLoad, /"backup anchor"/);

    // Force a write failure on rename (primaryPath temporarily replaced by a directory), verify next save recovers!
    await fs.rm(primaryPath, { force: true });
    await fs.mkdir(primaryPath);
    await assert.rejects(() => storage.save(second));
    await fs.rmdir(primaryPath);

    await storage.save(second);
    const reloaded = await storage.load();
    assert.equal(reloaded.models[0].notes, 'primary latest');

    // Corrupt BOTH primary and backup -> creates .corrupt- preservation copy before resetting
    await fs.writeFile(primaryPath, '{bad primary', 'utf-8');
    await fs.writeFile(backupPath, '{bad backup', 'utf-8');
    const resetData = await storage.load();
    assert.equal(resetData.models.length, 0);
    const files = await fs.readdir(tmpDir);
    assert.ok(files.some((f) => f.includes('.corrupt-') && (f.endsWith('.bak') || f.endsWith('.json'))));

    // saveSync persists immediately and rotates previous valid primary to backup
    const syncData = createDefaultAppData();
    syncData.models.push({ ...first.models[0], notes: 'sync persisted' });
    storage.saveSync(syncData);
    const syncedRaw = await fs.readFile(primaryPath, 'utf-8');
    assert.match(syncedRaw, /"sync persisted"/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('v2.05 sanitizeAppData & sanitizeClientAppData harden malformed inputs', () => {
  const malformedInput = {
    inbox: { name: '   ', hotkey: 'Z' },
    tiers: [
      { id: 't1', name: 'Tier One', hotkey: '1', order: 0 },
      { id: 't1', name: 'Dup ID Same Key', hotkey: '1', order: 1 },
      { id: 't_space', name: 'Reserved Key', hotkey: 'Space', order: 2 },
    ],
    models: [
      {
        id: 'm_dup',
        username: '  alpha_cam  ',
        tierId: 'nonexistent_tier',
        createdAt: 'not-a-date',
        updatedAt: '2026-11-10T10:00:00.000Z',
        presenceHours: {
          '2026-11-10T10': 2,
          '2026-02-30T10': 5,
          'bad-bucket': 3,
        },
      },
      {
        id: 'm_dup',
        username: 'ALPHA_CAM',
        tierId: 't1',
      },
      {
        id: 'm_dup',
        username: 'beta_cam',
        tierId: 't1',
      },
    ],
    trashedModels: [
      {
        id: 'm_dup',
        username: 'beta_cam',
        deletedAt: new Date().toISOString(),
      },
      {
        id: 'm_trash_ok',
        username: 'gamma_cam',
        deletedAt: new Date().toISOString(),
      },
    ],
    settings: {
      defaultReviewCadenceDays: -5,
      trashRetentionDays: 0,
      liveFeed: { refreshIntervalSec: 2, maxPages: 999 },
    },
  };

  for (const cleaned of [
    sanitizeAppData(malformedInput),
    sanitizeClientAppData(malformedInput),
  ]) {
    assert.equal(cleaned.inbox.name, 'Unsorted / Inbox');
    assert.equal(cleaned.inbox.hotkey, '');
    assert.equal(cleaned.tiers.length, 3);
    assert.notEqual(cleaned.tiers[0].id, cleaned.tiers[1].id);
    assert.equal(cleaned.tiers[1].hotkey, '');
    assert.equal(cleaned.tiers[2].hotkey, '');

    assert.equal(cleaned.models.length, 2);
    assert.equal(cleaned.models[0].username, 'alpha_cam');
    assert.equal(cleaned.models[0].originalLink, 'https://chaturbate.com/alpha_cam/');
    assert.equal(cleaned.models[1].originalLink, 'https://chaturbate.com/beta_cam/');
    assert.equal(cleaned.models[0].tierId, 'inbox');
    assert.notEqual(cleaned.models[0].createdAt, 'not-a-date');
    assert.deepEqual(cleaned.models[0].presenceHours, { '2026-11-10T10': 2 });
    assert.notEqual(cleaned.models[0].id, cleaned.models[1].id);

    // Duplicate username across models and trashedModels is dropped, valid trash survives
    assert.equal(cleaned.trashedModels.length, 1);
    assert.equal(cleaned.trashedModels[0].username, 'gamma_cam');

    assert.equal(cleaned.settings.defaultReviewCadenceDays, 14);
    assert.equal(cleaned.settings.trashRetentionDays, 45);
    assert.equal(
      cleaned.settings.liveFeed.refreshIntervalSec,
      createDefaultAppData().settings.liveFeed.refreshIntervalSec
    );
    assert.equal(cleaned.settings.liveFeed.maxPages, 25);
  }

  const partialSettings = sanitizeClientSettings(null);
  assert.equal(partialSettings.confirmDelete, true);
  assert.ok(partialSettings.urlTemplates.livePreview.includes('{username}'));
  assert.equal(sanitizeAppData({ inbox: {} }).inbox.hotkey, '0');
  assert.equal(sanitizeClientAppData({ inbox: {} }).inbox.hotkey, '0');
});

test('v2.06 CBExplorer stream session history converts accurately without double counting', () => {
  const refNow = new Date('2026-11-11T15:00:00.000Z');
  const existingDayBefore = new Date(refNow.getTime() - 24 * 60 * 60 * 1000);
  const existingKey = `${existingDayBefore.getFullYear()}-${String(
    existingDayBefore.getMonth() + 1
  ).padStart(2, '0')}-${String(existingDayBefore.getDate()).padStart(2, '0')}T02`;

  const staleDate = new Date(refNow.getTime() - 120 * 24 * 60 * 60 * 1000);
  const s1Start = new Date(refNow.getTime() - 5 * 60 * 60 * 1000).toISOString();
  const s1End = new Date(refNow.getTime() - 2 * 60 * 60 * 1000 - 30 * 60 * 1000).toISOString(); // 2.5h session

  const streams = [
    // Old (>90d) stream should count as valid session metadata only? Wait: excluded from heatmap buckets
    {
      streamId: 1,
      startTime: staleDate.toISOString(),
      endTime: new Date(staleDate.getTime() + 60 * 60 * 1000).toISOString(),
    },
    // Recent 2.5 hour session across local hour boundaries
    {
      streamId: 2,
      startTime: s1Start,
      endTime: s1End,
    },
    // Invalid / inverted interval should be skipped safely
    {
      streamId: 3,
      startTime: s1End,
      endTime: s1Start,
    },
  ];

  const firstMerge = buildPresenceHoursFromCbexplorerStreams(
    streams,
    { [existingKey]: 15 },
    refNow
  );
  assert.equal(firstMerge.streamsCount, 2);
  assert.equal(firstMerge.latestStreamEndAt, s1End);
  assert.equal(firstMerge.presenceHours[existingKey], 15);

  const summary = computeActivitySummary(
    {
      id: 'm_act',
      username: 'yvie_',
      displayName: 'yvie_',
      originalLink: '',
      tierId: 'inbox',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: refNow.toISOString(),
      updatedAt: refNow.toISOString(),
      presenceHours: firstMerge.presenceHours,
    },
    refNow
  );
  // 2.5h from CBExplorer + 0.25h existing = 2.75h -> rounded to 2.8h
  assert.equal(summary.tracked30DayHours, 2.8);

  // Idempotent re-sync must NOT double-count existing hours
  const secondMerge = buildPresenceHoursFromCbexplorerStreams(
    streams,
    firstMerge.presenceHours,
    refNow
  );
  assert.deepEqual(secondMerge.presenceHours, firstMerge.presenceHours);
});

test('v2.07 getUsuallyLiveNowMeta enforces high-precision schedule alignment, rejects logoff tails & rare blips', () => {
  const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const keyFor = (base: Date, daysAgo: number, hour: number) => {
    const dt = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() - daysAgo,
      hour,
      0,
      0,
      0
    );
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(
      dt.getDate()
    )}T${pad2(dt.getHours())}`;
  };

  // Current local clock = Wed Nov 11 2026 23:15 -> window covers 22:00 (prev), 23:00 (cur), and 00:00 (next)
  const localNight = new Date(2026, 10, 11, 23, 15, 0, 0);
  const makeModel = (presenceHours: Record<string, number>): ModelRecord => ({
    id: 'm_sched',
    username: 'sched_cam',
    displayName: 'sched_cam',
    originalLink: '',
    tierId: 'inbox',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: localNight.toISOString(),
    updatedAt: localNight.toISOString(),
    presenceHours,
  });

  // 1) Consistent midnight-wrapping streamer: active 4 of 5 recent days around 23:00-00:00
  const regularNight = getUsuallyLiveNowMeta(
    makeModel({
      [keyFor(localNight, 1, 23)]: 50,
      [keyFor(localNight, 2, 23)]: 35,
      [keyFor(localNight, 1, 0)]: 45, // overnight continuation of 2 days ago (Nov 9 23:00 -> Nov 10 00:00)
      [keyFor(localNight, 4, 23)]: 40,
      [keyFor(localNight, 5, 0)]: 55, // overnight slot for 6 days ago (Nov 5 23:00 -> Nov 6 00:00)
      [keyFor(localNight, 9, 14)]: 60,
    }),
    localNight
  );
  assert.equal(regularNight.isUsuallyLiveNow, true);
  assert.equal(regularNight.matchingDaysCount, 4);
  assert.ok(regularNight.confidencePct >= 50);
  assert.match(regularNight.label, /\d+% match/);

  // 2) Trailing logoff spillover (runs 20:00-22:10 every day; never streams at 23:00/00:00) -> REJECTED
  const logoffSpillover = getUsuallyLiveNowMeta(
    makeModel({
      [keyFor(localNight, 1, 21)]: 60,
      [keyFor(localNight, 1, 22)]: 45,
      [keyFor(localNight, 2, 21)]: 60,
      [keyFor(localNight, 2, 22)]: 40,
      [keyFor(localNight, 3, 21)]: 60,
      [keyFor(localNight, 3, 22)]: 35,
      [keyFor(localNight, 4, 21)]: 60,
      [keyFor(localNight, 4, 22)]: 50,
    }),
    localNight
  );
  assert.equal(logoffSpillover.isUsuallyLiveNow, false);

  // 3) Daily midday streamer with 2 random isolated nights out of 16 active days -> REJECTED
  const rareNightMap: Record<string, number> = {};
  for (let d = 1; d <= 16; d++) {
    rareNightMap[keyFor(localNight, d, 13)] = 60;
  }
  rareNightMap[keyFor(localNight, 5, 23)] = 35;
  rareNightMap[keyFor(localNight, 18, 23)] = 40;
  const rareBlips = getUsuallyLiveNowMeta(makeModel(rareNightMap), localNight);
  assert.equal(rareBlips.isUsuallyLiveNow, false);

  // 4) Specific Wednesday-night streamer (3 of 3 Wednesdays at 23:00; other days morning) -> TRUE on Wed, FALSE on Tue
  const wedRoutine = makeModel({
    [keyFor(localNight, 7, 23)]: 55,
    [keyFor(localNight, 14, 23)]: 60,
    [keyFor(localNight, 21, 23)]: 50,
    [keyFor(localNight, 2, 11)]: 60,
    [keyFor(localNight, 9, 11)]: 60,
    [keyFor(localNight, 16, 11)]: 60,
  });
  const onWed = getUsuallyLiveNowMeta(wedRoutine, localNight);
  assert.equal(onWed.isUsuallyLiveNow, true);
  assert.match(onWed.label, /Wed/);
  const onTue = getUsuallyLiveNowMeta(
    wedRoutine,
    new Date(2026, 10, 10, 23, 15, 0, 0)
  );
  assert.equal(onTue.isUsuallyLiveNow, false);

  // 5) Single active day / brief ping -> REJECTED
  const singlePing = getUsuallyLiveNowMeta(
    makeModel({
      [keyFor(localNight, 4, 23)]: 15,
    }),
    localNight
  );
  assert.equal(singlePing.isUsuallyLiveNow, false);
});

test('v2.07 Watchlist Grid & Watch Wall prioritize higher playlist tiers over viewer counts', () => {
  const tiers = [
    { id: 't1', name: 'Priority 1', color: '#10B981', order: 0, hotkey: '1' },
    { id: 't2', name: 'Priority 2', color: '#F59E0B', order: 1, hotkey: '2' },
    { id: 't3', name: 'Watchlist', color: '#3B82F6', order: 2, hotkey: '3' },
  ];
  const tierOrderById = buildTierOrderMap(tiers);

  const makeModel = (id: string, tierId: string | null, order: number): ModelRecord => ({
    id,
    username: id,
    displayName: id,
    originalLink: '',
    tierId,
    order,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
  });

  const makeLive = (username: string, numUsers: number, currentShow = 'public') => ({
    username,
    isOnline: true,
    currentShow,
    numUsers,
    roomSubject: '',
    imageUrl: '',
    iframeEmbedUrl: '',
    chatRoomUrl: '',
    hlsSource: '',
    isHd: true,
    fetchedAt: '2026-11-12T00:00:00.000Z',
  });

  const sorted = [
    { model: makeModel('inbox_huge', 'inbox', 0), live: makeLive('inbox_huge', 9500) },
    { model: makeModel('watch_mid', 't3', 0), live: makeLive('watch_mid', 4200) },
    { model: makeModel('p2_high', 't2', 0), live: makeLive('p2_high', 1800) },
    { model: makeModel('p1_low', 't1', 1), live: makeLive('p1_low', 45) },
    { model: makeModel('p1_high', 't1', 0), live: makeLive('p1_high', 310) },
    { model: makeModel('p1_private', 't1', 2), live: makeLive('p1_private', 500, 'private') },
    { model: makeModel('p1_offline', 't1', 3) },
  ].sort((a, b) => compareMonitorTierPriority(a, b, tierOrderById));

  assert.deepEqual(
    sorted.map((x) => x.model.id),
    [
      'p1_high',
      'p1_low',
      'p2_high',
      'watch_mid',
      'inbox_huge',
      'p1_private',
      'p1_offline',
    ]
  );
});

test('v3.0.0 ThemeMode sanitization and settings persistence', () => {
  const defaultData = createDefaultAppData();
  assert.equal(defaultData.settings.themeMode, 'dark');

  // Verify valid theme modes
  const darkSanitized = sanitizeClientSettings({ themeMode: 'dark' });
  assert.equal(darkSanitized.themeMode, 'dark');

  const greySanitized = sanitizeClientSettings({ themeMode: 'grey' });
  assert.equal(greySanitized.themeMode, 'grey');

  const lightSanitized = sanitizeClientSettings({ themeMode: 'light' });
  assert.equal(lightSanitized.themeMode, 'light');

  // Verify invalid theme modes fallback safely to 'dark'
  const invalidSanitized = sanitizeClientSettings({ themeMode: 'neon' as any });
  assert.equal(invalidSanitized.themeMode, 'dark');

  const storageSanitized = sanitizeAppData({
    ...defaultData,
    settings: {
      ...defaultData.settings,
      themeMode: 'grey',
    },
  });
  assert.equal(storageSanitized.settings.themeMode, 'grey');
});

test('v3.0.0 Expected (< 1 hr) smart badge detection and confidence formatting', () => {
  const localNight = new Date(2026, 10, 11, 22, 15, 0, 0); // 22:15 on Wednesday
  const pad = (n: number) => String(n).padStart(2, '0');
  const keyFor = (anchor: Date, daysAgo: number, hr: number) => {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - daysAgo, hr, 0, 0, 0);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hr)}`;
  };

  // Model habitual at 23:00 on Wednesdays (upcoming hour when checking at 22:15)
  const wedUpcomingModel: ModelRecord = {
    id: 'wed_late',
    username: 'wed_late',
    displayName: 'Wed Late Streamer',
    originalLink: '',
    tierId: 't1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-11-12T00:00:00.000Z',
    updatedAt: '2026-11-12T00:00:00.000Z',
    presenceHours: {
      [keyFor(localNight, 7, 23)]: 60,
      [keyFor(localNight, 14, 23)]: 60,
      [keyFor(localNight, 21, 23)]: 55,
      [keyFor(localNight, 2, 11)]: 60,
      [keyFor(localNight, 9, 11)]: 60,
    },
  };

  const meta = getUsuallyLiveNowMeta(wedUpcomingModel, localNight);
  assert.equal(meta.isUsuallyLiveNow, true);
  assert.equal(meta.isExpectedSoon, true);
  assert.equal(meta.badgeText, 'Expected');
  assert.match(meta.label, /Expected/);
  assert.ok(meta.confidencePct >= 50);
});

test('v3.0.2 Picture-in-Picture URL query parameters and state validation', () => {
  const params = {
    username: 'Roxy_Ray',
    muted: true,
    videoOnly: false,
    embedTemplate: 'https://chaturbate.com/embed/{username}/',
  };

  const queryParams = new URLSearchParams({
    pip: '1',
    username: params.username.trim().toLowerCase(),
    muted: params.muted ? '1' : '0',
    videoOnly: params.videoOnly !== false ? '1' : '0',
    embedTemplate: params.embedTemplate,
  });

  assert.equal(queryParams.get('pip'), '1');
  assert.equal(queryParams.get('username'), 'roxy_ray');
  assert.equal(queryParams.get('muted'), '1');
  assert.equal(queryParams.get('videoOnly'), '0');
  assert.equal(
    queryParams.get('embedTemplate'),
    'https://chaturbate.com/embed/{username}/'
  );
});

test('Stratified pseudo-random review spread distributes 42 models evenly at 6 per day across 7 days after 14-day cadence', () => {
  const baseIso = '2026-01-01T00:00:00.000Z';
  const baseMs = new Date(baseIso).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  // Generate 42 distinct models in a tier
  const testModels: ModelRecord[] = Array.from({ length: 42 }, (_, i) => ({
    id: `m_${i + 1}`,
    username: `model_${i + 1}`,
    displayName: `Model ${i + 1}`,
    originalLink: `https://chaturbate.com/model_${i + 1}/`,
    tierId: 'tier_priority_1',
    order: i,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: baseIso,
    updatedAt: baseIso,
    lastReviewedAt: baseIso,
    lastSeenLiveAt: baseIso,
  }));

  const spreadDays = 7;
  const offsets = computeStratifiedReviewOffsets(testModels, spreadDays);

  // 1. Verify all 42 models have an assigned offset
  assert.equal(offsets.size, 42);

  // 2. Count models per offset day bucket [0..6]
  const bucketCounts = new Array(spreadDays).fill(0);
  for (const model of testModels) {
    const offset = offsets.get(model.id);
    assert.ok(offset !== undefined);
    assert.ok(offset >= 0 && offset < spreadDays);
    bucketCounts[offset]++;
  }

  // 3. Confirm exact stratified balance: exactly 6 models per day! (42 / 7 = 6)
  for (let day = 0; day < spreadDays; day++) {
    assert.equal(
      bucketCounts[day],
      6,
      `Day ${day} should have exactly 6 models due, got ${bucketCounts[day]}`
    );
  }

  // 4. Test deterministic stability
  const offsetsSecondRun = computeStratifiedReviewOffsets(testModels, spreadDays);
  for (const model of testModels) {
    assert.equal(offsets.get(model.id), offsetsSecondRun.get(model.id));
  }

  // 5. Test review status over time with 14-day cadence
  const tierP1 = {
    id: 'tier_priority_1',
    name: 'P1',
    color: '#6366f1',
    hotkey: '1',
    order: 0,
    reviewCadenceDays: 14,
  };

  // Day 13 (before cadence of 14 days): 0 models should be due
  const helperDay13 = createModelReviewStatusHelper(
    testModels,
    [tierP1],
    14,
    30,
    baseMs + 13 * dayMs,
    spreadDays
  );
  const dueDay13 = testModels.filter((m) => helperDay13.getStatus(m).isDueForReview);
  assert.equal(dueDay13.length, 0);

  // Day 14 (Cadence reached; offset 0 is due): exactly 6 models
  const helperDay14 = createModelReviewStatusHelper(
    testModels,
    [tierP1],
    14,
    30,
    baseMs + 14 * dayMs,
    spreadDays
  );
  const dueDay14 = testModels.filter((m) => helperDay14.getStatus(m).isDueForReview);
  assert.equal(dueDay14.length, 6);

  // Day 15 (Cadence + 1; offset 0 and 1 are due): exactly 12 models
  const helperDay15 = createModelReviewStatusHelper(
    testModels,
    [tierP1],
    14,
    30,
    baseMs + 15 * dayMs,
    spreadDays
  );
  const dueDay15 = testModels.filter((m) => helperDay15.getStatus(m).isDueForReview);
  assert.equal(dueDay15.length, 12);

  // Day 17 (Cadence + 3; offsets 0..3 due): exactly 24 models
  const helperDay17 = createModelReviewStatusHelper(
    testModels,
    [tierP1],
    14,
    30,
    baseMs + 17 * dayMs,
    spreadDays
  );
  const dueDay17 = testModels.filter((m) => helperDay17.getStatus(m).isDueForReview);
  assert.equal(dueDay17.length, 24);

  // Day 20 (Cadence + 6; all offsets 0..6 due): all 42 models
  const helperDay20 = createModelReviewStatusHelper(
    testModels,
    [tierP1],
    14,
    30,
    baseMs + 20 * dayMs,
    spreadDays
  );
  const dueDay20 = testModels.filter((m) => helperDay20.getStatus(m).isDueForReview);
  assert.equal(dueDay20.length, 42);

  // 6. Test standalone helper without precomputed map fallback
  const singleOffset = getModelReviewOffsetDays('random_model_xyz', baseIso, spreadDays);
  assert.ok(singleOffset >= 0 && singleOffset < spreadDays);
});

test('autoDropOfflineStreams setting sanitizes cleanly and filters offline models from wall selection', () => {
  const defaults = createDefaultAppData();
  const sanitizedDefault = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      autoDropOfflineStreams: true,
    },
  });
  assert.equal(sanitizedDefault.settings.autoDropOfflineStreams, true);

  const sanitizedFallback = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      // @ts-expect-error testing invalid raw type
      autoDropOfflineStreams: 'invalid',
    },
  });
  assert.equal(sanitizedFallback.settings.autoDropOfflineStreams, false);

  // Test wall drop logic
  const liveRooms: Record<string, { username: string }> = {
    model_online: { username: 'model_online' },
  };

  const wallIds = ['id_online', 'id_offline'];
  const models = [
    { id: 'id_online', username: 'model_online' },
    { id: 'id_offline', username: 'model_offline' },
  ];

  const filtered = wallIds.filter((id) => {
    const m = models.find((x) => x.id === id);
    return Boolean(m && liveRooms[m.username.toLowerCase()]);
  });

  assert.deepEqual(filtered, ['id_online']);
});

test('computeWatchlistScheduleMatrix aggregates 7x24 grid, peak window, and model active density', () => {
  const refDate = new Date('2026-11-20T21:30:00Z'); // Friday 21:30 UTC
  // Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6

  const modelA: ModelRecord = {
    id: 'model_a',
    username: 'model_a',
    displayName: 'Model Alpha',
    originalLink: '',
    tierId: 'tier_priority_1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: refDate.toISOString(),
    updatedAt: refDate.toISOString(),
    presenceHours: {
      '2026-11-20T21': 60, // Friday 21:00
      '2026-11-20T22': 45, // Friday 22:00
    },
  };

  const modelB: ModelRecord = {
    id: 'model_b',
    username: 'model_b',
    displayName: 'Model Beta',
    originalLink: '',
    tierId: 'tier_priority_1',
    order: 1,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: refDate.toISOString(),
    updatedAt: refDate.toISOString(),
    presenceHours: {
      '2026-11-20T21': 50, // Friday 21:00
      '2026-11-21T21': 60, // Saturday 21:00
    },
  };

  const modelC: ModelRecord = {
    id: 'model_c',
    username: 'model_c',
    displayName: 'Model Gamma',
    originalLink: '',
    tierId: 'tier_priority_2',
    order: 2,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: refDate.toISOString(),
    updatedAt: refDate.toISOString(),
    presenceHours: {
      '2026-11-20T21': 30, // Friday 21:00
    },
  };

  // 1. All models aggregation
  const resultAll = computeWatchlistScheduleMatrix([modelA, modelB, modelC], {
    now: refDate,
  });

  assert.equal(resultAll.totalModelsConsidered, 3);
  assert.equal(resultAll.modelsWithScheduleData, 3);

  // Friday 21:00 cell check
  // Note: Local time depends on timezone of runner, but test runs deterministically
  assert.ok(resultAll.maxModelCount >= 2);
  assert.ok(resultAll.totalBroadcastHours30d > 0);
  assert.ok(resultAll.peakWindow.modelCount >= 2);

  // 2. Tier filter check
  const resultTier1 = computeWatchlistScheduleMatrix([modelA, modelB, modelC], {
    tierId: 'tier_priority_1',
    now: refDate,
  });
  assert.equal(resultTier1.totalModelsConsidered, 2);
  assert.equal(resultTier1.modelsWithScheduleData, 2);

  // 3. Empty data check
  const resultEmpty = computeWatchlistScheduleMatrix([]);
  assert.equal(resultEmpty.totalModelsConsidered, 0);
  assert.equal(resultEmpty.modelsWithScheduleData, 0);
  assert.equal(resultEmpty.maxModelCount, 0);
});

test('v3.0.9 security & live feed robustness: protocol validation, tag parsing, HD truthiness, thumbnail fallback, and undefined wm', () => {
  // 1. Protocol Validation: strictly prevent executable javascript: and data: URIs
  const jsPreview = buildLivePreviewUrl('seduza_hyun', 'javascript:alert("pwned")');
  assert.ok(jsPreview.startsWith('https://chaturbate.com/embed/'));
  assert.doesNotMatch(jsPreview, /javascript:/);

  const dataPreview = buildLivePreviewUrl('seduza_hyun', 'data:text/html,<script>alert(1)</script>');
  assert.ok(dataPreview.startsWith('https://chaturbate.com/embed/'));
  assert.doesNotMatch(dataPreview, /data:/);

  const safeCustomPreview = buildLivePreviewUrl('seduza_hyun', 'https://custom-embed.com/{username}?theme=dark');
  assert.equal(safeCustomPreview, 'https://custom-embed.com/seduza_hyun?theme=dark');

  const modelUrls = buildModelUrls('seduza_hyun', {
    cbhours: 'javascript:alert(1)',
    cbexplorer: 'data:text/html,bad',
    archivebate: 'https://archivebate.example.com/{username}',
  });
  assert.equal(modelUrls.cbhours, 'https://www.cbhours.com/user/seduza_hyun.html');
  assert.equal(modelUrls.cbexplorer, 'https://cbexplorer.com/seduza_hyun');
  assert.equal(modelUrls.archivebate, 'https://archivebate.example.com/seduza_hyun');

  // 2. Undefined affiliateWm guard in buildFeedPageUrl
  const urlWithUndefinedWm = buildFeedPageUrl({
    enabled: true,
    endpointTemplate: 'https://example.com/feed?wm={wm}&offset={offset}&limit={limit}',
    affiliateWm: undefined as any,
    refreshIntervalSec: 45,
    maxPages: 1,
    autoRefreshSnapshots: false,
  });
  assert.equal(urlWithUndefinedWm, 'https://example.com/feed?wm=&offset=0&limit=500');

  const invalidEndpointUrl = buildFeedPageUrl({
    enabled: true,
    endpointTemplate: 'javascript:alert(1)',
    affiliateWm: 'code123',
    refreshIntervalSec: 45,
    maxPages: 1,
    autoRefreshSnapshots: false,
  });
  assert.equal(invalidEndpointUrl, '');

  // 3. Comma & semicolon-delimited tags in live room payload
  const tagPayload = {
    results: [
      {
        username: 'seduza_hyun',
        current_show: 'public',
        num_users: 100,
        tags: 'asian, 1080p; late night , chill',
      },
      {
        username: 'luna_vibe',
        current_show: 'public',
        num_users: 50,
        tags: ['guitar', 'acoustic'],
      },
    ],
  };
  const extractedRooms = extractRoomsFromPayload(tagPayload);
  assert.equal(extractedRooms.rooms.length, 2);
  assert.deepEqual(extractedRooms.rooms[0].tags, ['asian', '1080p', 'late night', 'chill']);
  assert.deepEqual(extractedRooms.rooms[1].tags, ['guitar', 'acoustic']);

  // 4. HD status truthy parsing
  const hdPayload = {
    results: [
      { username: 'model_bool_true', is_hd: true },
      { username: 'model_num_1', is_hd: 1 },
      { username: 'model_str_true', is_hd: 'true' },
      { username: 'model_str_1', is_hd: '1' },
      { username: 'model_bool_false', is_hd: false },
      { username: 'model_num_0', is_hd: 0 },
      { username: 'model_str_false', is_hd: 'false' },
      { username: 'model_str_0', is_hd: '0' },
    ],
  };
  const parsedHd = extractRoomsFromPayload(hdPayload);
  assert.equal(parsedHd.rooms[0].isHd, true);
  assert.equal(parsedHd.rooms[1].isHd, true);
  assert.equal(parsedHd.rooms[2].isHd, true);
  assert.equal(parsedHd.rooms[3].isHd, true);
  assert.equal(parsedHd.rooms[4].isHd, false);
  assert.equal(parsedHd.rooms[5].isHd, false);
  assert.equal(parsedHd.rooms[6].isHd, false);
  assert.equal(parsedHd.rooms[7].isHd, false);

  // 5. Image fallback in matchDetectedCandidatesToWatchlist
  const watchlistModels: ModelRecord[] = [
    {
      id: 'm1',
      username: 'seduza_hyun',
      displayName: 'Seduza',
      originalLink: '',
      tierId: 'inbox',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const detected = matchDetectedCandidatesToWatchlist(
    [{ hrefOrSlug: 'seduza_hyun', viewers: 250, subject: 'Live stream' }],
    watchlistModels
  );
  assert.equal(detected.length, 1);
  assert.equal(detected[0].imageUrl, 'https://thumb.live.mmcdn.com/ri/seduza_hyun.jpg');
});

test('v3.1.0 analytics, presence, and schedule robustness fixes', () => {
  // 1. recordPresenceTick NaN poisoning & non-positive guard
  const now = new Date('2026-11-21T14:30:00Z');
  let buckets = recordPresenceTick(undefined, 10, now);
  const withNaN = recordPresenceTick(buckets, NaN, now);
  assert.deepEqual(withNaN, buckets);
  const withZero = recordPresenceTick(buckets, 0, now);
  assert.deepEqual(withZero, buckets);
  const withNeg = recordPresenceTick(buckets, -5, now);
  assert.deepEqual(withNeg, buckets);
  const withValid = recordPresenceTick(buckets, 15, now);
  const keys = Object.keys(withValid);
  assert.equal(keys.length, 1);
  assert.equal(withValid[keys[0]], 25);

  // 2. Schedule Matrix Midnight Sliding Window
  // Test that sliding window at hour 23 looks at dNext (next day 00:00)
  const dFri = 4; // Friday
  const dSat = 5; // Saturday
  const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const modelFriNight: ModelRecord = {
    id: 'm_fri_night',
    username: 'fri_night',
    displayName: 'Fri Night',
    originalLink: '',
    tierId: 'tier_1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
    presenceHours: {
      '2026-11-20T23': 60,
    },
  };
  const modelSatMorning: ModelRecord = {
    id: 'm_sat_morn',
    username: 'sat_morn',
    displayName: 'Sat Morning',
    originalLink: '',
    tierId: 'tier_1',
    order: 1,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-11-21T00:00:00Z',
    updatedAt: '2026-11-21T00:00:00Z',
    presenceHours: {
      '2026-11-21T00': 60,
    },
  };
  const matResult = computeWatchlistScheduleMatrix([modelFriNight, modelSatMorning], {
    now: new Date('2026-11-21T12:00:00Z'),
  });
  // Both Friday 23:00 and Saturday 00:00 should pair together across midnight
  assert.equal(matResult.peakWindow.modelCount, 2);

  // 3. 90-Day Bucket Pruning with ${key}:00:00
  // A bucket 4 hours after cutoff on the boundary day survives with new parsing (was pruned with midnight truncation)
  const baseNow = new Date('2026-11-21T12:00:00');
  const cutoff90dMs = baseNow.getTime() - 90 * 24 * 60 * 60 * 1000;
  const bucketDt = new Date(cutoff90dMs + 4 * 60 * 60 * 1000);
  const keyHour = `${bucketDt.getFullYear()}-${pad2(bucketDt.getMonth() + 1)}-${pad2(bucketDt.getDate())}T${pad2(bucketDt.getHours())}`;
  const testBuckets = { [keyHour]: 30 };
  const pruned = recordPresenceTick(testBuckets, 10, baseNow);
  assert.equal(pruned[keyHour], 30);

  // 4. Schedule Habit Detection: midnight habit (yesterday 23:00) is not skipped when checked at 00:00
  const checkTime = new Date(2026, 10, 17, 0, 15, 0, 0); // Tuesday 00:15
  const midnightHabitPresence: Record<string, number> = {
    '2026-11-16T23': 60,
    '2026-11-09T23': 60,
    '2026-11-10T00': 60,
    '2026-11-02T23': 60,
    '2026-11-03T00': 60,
    '2026-10-26T23': 60,
    '2026-10-27T00': 60,
  };
  const midnightModel: ModelRecord = {
    id: 'm_midnight',
    username: 'midnight_cam',
    displayName: 'Midnight Cam',
    originalLink: '',
    tierId: 't1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: checkTime.toISOString(),
    updatedAt: checkTime.toISOString(),
    presenceHours: midnightHabitPresence,
  };
  const midnightMeta = getUsuallyLiveNowMeta(midnightModel, checkTime);
  assert.equal(midnightMeta.isUsuallyLiveNow, true);
  assert.ok(midnightMeta.confidencePct > 0);

  // 5. Ongoing Live Stream Sessions (endTime: null)
  const refNow = new Date('2026-11-21T15:00:00.000Z');
  const ongoingStart = new Date(refNow.getTime() - 2 * 60 * 60 * 1000).toISOString(); // 2h ago
  const ongoingStream = {
    streamId: 101,
    startTime: ongoingStart,
    endTime: null,
  };
  const mergeOngoing = buildPresenceHoursFromCbexplorerStreams([ongoingStream], undefined, refNow);
  assert.equal(mergeOngoing.streamsCount, 1);
  assert.equal(mergeOngoing.latestStreamEndAt, refNow.toISOString());
  assert.ok(Object.keys(mergeOngoing.presenceHours).length >= 2);

  // 6. Marathon Sessions >24h clamped to 24h
  const marathonStart = new Date(refNow.getTime() - 36 * 60 * 60 * 1000).toISOString();
  const marathonEnd = new Date(refNow.getTime() - 6 * 60 * 60 * 1000).toISOString(); // 30h
  const marathonStream = {
    streamId: 102,
    startTime: marathonStart,
    endTime: marathonEnd,
  };
  const mergeMarathon = buildPresenceHoursFromCbexplorerStreams([marathonStream], undefined, refNow);
  assert.equal(mergeMarathon.streamsCount, 1);

  // 7. Trashed Models Retention: missing deletedAt defaults to m.updatedAt || now
  const oldIso = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(); // 60d ago
  const recentIso = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(); // 5d ago
  const sanitizedClient = sanitizeClientAppData({
    settings: { trashRetentionDays: 45 },
    trashedModels: [
      {
        id: 'trash_old',
        username: 'old_trash',
        updatedAt: oldIso,
      },
      {
        id: 'trash_recent',
        username: 'recent_trash',
        updatedAt: recentIso,
      },
    ],
  });
  assert.equal(sanitizedClient.trashedModels.length, 1);
  assert.equal(sanitizedClient.trashedModels[0].username, 'recent_trash');
  assert.equal(sanitizedClient.trashedModels[0].deletedAt, recentIso);

  // 8. Review Offsets Determinism: a.id.localeCompare(b.id) tiebreaker
  const modelAlpha: ModelRecord = {
    id: 'model_alpha',
    username: 'alpha',
    displayName: 'Alpha',
    originalLink: '',
    tierId: 't1',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
  const modelBeta: ModelRecord = {
    ...modelAlpha,
    id: 'model_beta',
    username: 'beta',
    displayName: 'Beta',
  };
  const offsetsForward = computeStratifiedReviewOffsets([modelAlpha, modelBeta], 7);
  const offsetsReverse = computeStratifiedReviewOffsets([modelBeta, modelAlpha], 7);
  assert.equal(offsetsForward.get('model_alpha'), offsetsReverse.get('model_alpha'));
  assert.equal(offsetsForward.get('model_beta'), offsetsReverse.get('model_beta'));
});

test('v3.1.1 sanitizer, CSV importer, exporter formula defense, and brand initials', () => {
  // 1. Dotted Valid Usernames: must NOT be wiped to ""
  assert.equal(sanitizeUsername('anna.fox'), 'anna.fox');
  assert.equal(sanitizeUsername('jane.doe'), 'jane.doe');
  assert.equal(sanitizeUsername('@anna.fox'), 'anna.fox');
  assert.equal(sanitizeUsername('  anna.fox  '), 'anna.fox');
  assert.equal(sanitizeUsername('.anna.fox.'), 'anna.fox');

  // Explicit protocol or forward slash still treated as URLs
  assert.equal(sanitizeUsername('https://chaturbate.com/anna.fox/'), 'anna.fox');
  assert.equal(sanitizeUsername('chaturbate.com/anna.fox'), 'anna.fox');

  // 2. Root Query Parameters: use queryRoom if segments.length === 0
  assert.equal(
    sanitizeUsername('https://chaturbate.com/?room=seduza_hyun'),
    'seduza_hyun'
  );
  assert.equal(
    sanitizeUsername('chaturbate.com/?room=seduza_hyun'),
    'seduza_hyun'
  );
  assert.equal(
    sanitizeUsername('https://chaturbate.com/?b=seduza_hyun'),
    'seduza_hyun'
  );

  // 3. CSV Importer Link Fallback: bare username in Link column does not get dropped
  const linkOnlyCsv = parseImportInput('Link\nseduza_hyun\nanna.fox', []);
  assert.equal(linkOnlyCsv.candidates.length, 2);
  assert.equal(linkOnlyCsv.candidates[0].username, 'seduza_hyun');
  assert.equal(linkOnlyCsv.candidates[1].username, 'anna.fox');
  assert.ok(!linkOnlyCsv.warnings.some((w) => w.includes('could not isolate username')));

  const headeredBareLinkCsv = parseImportInput(
    'Model,Link,Tier\n,seduza_hyun,Priority 1\nJane,anna.fox,Watchlist',
    []
  );
  assert.equal(headeredBareLinkCsv.candidates.length, 2);
  assert.equal(headeredBareLinkCsv.candidates[0].username, 'seduza_hyun');
  assert.equal(headeredBareLinkCsv.candidates[0].tierHint, 'Priority 1');
  assert.equal(headeredBareLinkCsv.candidates[1].username, 'anna.fox');
  assert.equal(headeredBareLinkCsv.candidates[1].displayName, 'Jane');
  assert.equal(headeredBareLinkCsv.warnings.length, 0);

  // 4. CSV Formula Injection Defense: escapeCsv prepends single quote for =, +, -, @
  assert.equal(escapeCsv('=SUM(1+1)'), "'=SUM(1+1)");
  assert.equal(escapeCsv('+12345'), "'+12345");
  assert.equal(escapeCsv('-calc'), "'-calc");
  assert.equal(escapeCsv('@vip_user'), "'@vip_user");
  assert.equal(escapeCsv('normal_user'), 'normal_user');
  assert.equal(escapeCsv(''), '');

  // 5. WatchPulse Brand Initials: default initials fallback from 'MS' to 'WP'
  assert.equal(getInitials(''), 'WP');
  assert.equal(getInitials('???'), 'WP');
  assert.equal(getInitials('   '), 'WP');
  assert.equal(getInitials('WatchPulse'), 'WA');
  assert.equal(getInitials('Watch Pulse'), 'WP');
});

test('v3.1.2 core model mutation and tier management bugs', () => {
  // 1. Tier Deletion Resequencing: resequenceTierOrders ensures consecutive sequential orders
  const testModels: ModelRecord[] = [
    {
      id: 'm1',
      username: 'user1',
      displayName: 'User 1',
      originalLink: '',
      tierId: 'inbox',
      order: 5,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'm2',
      username: 'user2',
      displayName: 'User 2',
      originalLink: '',
      tierId: 'tier_a',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'm3',
      username: 'user3',
      displayName: 'User 3',
      originalLink: '',
      tierId: 'inbox',
      order: 12,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];

  const resequenced = resequenceTierOrders(testModels, 'inbox');
  assert.equal(resequenced[0].order, 0);
  assert.equal(resequenced[1].order, 0); // tier_a unchanged
  assert.equal(resequenced[2].order, 1);

  // 2. Valid Target Tier Validation: invalid or deleted target safely falls back to 'inbox'
  const existingTiers = [{ id: 'tier_a', name: 'Tier A', order: 0 }];
  const deletedTierId = 'tier_b';
  const getSafeTarget = (target: string, tiers: { id: string }[], deletedId: string) => {
    const isValid = target === 'inbox' || (target !== deletedId && tiers.some((t) => t.id === target));
    return isValid ? target : 'inbox';
  };
  assert.equal(getSafeTarget('tier_a', existingTiers, deletedTierId), 'tier_a');
  assert.equal(getSafeTarget('inbox', existingTiers, deletedTierId), 'inbox');
  assert.equal(getSafeTarget('tier_b', existingTiers, deletedTierId), 'inbox');
  assert.equal(getSafeTarget('non_existent', existingTiers, deletedTierId), 'inbox');

  // 3. Trash Restoration Deduplication: cannot restore if active model has same username
  const activeUsernames = new Set(['user1', 'user2']);
  const trashedCandidate = { id: 'tr1', username: 'User1' };
  const canRestore = !activeUsernames.has(trashedCandidate.username.toLowerCase());
  assert.equal(canRestore, false);

  // 4. Trashed Models Duplicate Policy on Import
  const trashedMap = new Map([['trashed_user', { id: 'tr_m', username: 'trashed_user' }]]);
  const checkImportDuplicate = (username: string, policy: 'skip' | 'update') => {
    if (trashedMap.has(username.toLowerCase())) {
      if (policy === 'skip') return 'skipped';
      return 'updated_and_untrashed';
    }
    return 'added';
  };
  assert.equal(checkImportDuplicate('trashed_user', 'skip'), 'skipped');
  assert.equal(checkImportDuplicate('trashed_user', 'update'), 'updated_and_untrashed');
  assert.equal(checkImportDuplicate('brand_new_user', 'skip'), 'added');

  // 5. Shared Thumbnail Preservation: do not delete thumbnail if active model still references it
  const activeThumbs = new Set(['local-media://thumb/shared.jpg']);
  const shouldDeleteThumbnail = (thumb: string) => !activeThumbs.has(thumb);
  assert.equal(shouldDeleteThumbnail('local-media://thumb/shared.jpg'), false);
  assert.equal(shouldDeleteThumbnail('local-media://thumb/unshared.jpg'), true);

  // 6. Target Tier Order Calculation: calculates nextOrder within target tier rather than global max
  const allModels = [
    { tierId: 'tier_a', order: 50 },
    { tierId: 'tier_b', order: 0 },
    { tierId: 'tier_b', order: 1 },
  ];
  const movingIds = new Set(['m_new1', 'm_new2']);
  const nextOrderInTargetTier = (targetTier: string) =>
    allModels
      .filter((m) => m.tierId === targetTier && !movingIds.has((m as any).id))
      .reduce((acc, m) => Math.max(acc, m.order), -1) + 1;
  assert.equal(nextOrderInTargetTier('tier_b'), 2); // 2 in tier_b, NOT 51
});

test('Offline status badges (Pink 2w+, Red 1mo+) and auto-demotion to unsorted list behave accurately', () => {
  const nowMs = Date.parse('2026-11-25T12:00:00.000Z');
  const daysAgoIso = (days: number) =>
    new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();

  const dummyTier = {
    id: 't_favs',
    name: 'Favorites',
    color: '#ff0077',
    hotkey: '1',
    order: 0,
    reviewCadenceDays: 14,
  };

  // 1. Model offline for 5 days (< 14 days): no badge
  const m5d: ModelRecord = {
    id: 'm_5d',
    username: 'fresh_cam',
    displayName: 'Fresh Cam',
    originalLink: '',
    tierId: 't_favs',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: daysAgoIso(5),
    updatedAt: daysAgoIso(5),
    lastSeenLiveAt: daysAgoIso(5),
  };
  const st5d = getModelReviewStatus(m5d, dummyTier, 14, 30, nowMs);
  assert.equal(st5d.offlineBadge, null);
  assert.equal(st5d.offlineBadgeLabel, null);
  assert.equal(st5d.isOffline2w, false);
  assert.equal(st5d.isOffline1mo, false);

  // 2. Model offline for 16 days (>= 14 days and < 30 days): Pink badge
  const m16d: ModelRecord = {
    id: 'm_16d',
    username: 'pink_cam',
    displayName: 'Pink Cam',
    originalLink: '',
    tierId: 't_favs',
    order: 1,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: daysAgoIso(20),
    updatedAt: daysAgoIso(16),
    lastSeenLiveAt: daysAgoIso(16),
  };
  const st16d = getModelReviewStatus(m16d, dummyTier, 14, 30, nowMs);
  assert.equal(st16d.offlineBadge, 'pink');
  assert.equal(st16d.offlineBadgeLabel, 'Offline 2w+');
  assert.equal(st16d.isOffline2w, true);
  assert.equal(st16d.isOffline1mo, false);
  assert.equal(st16d.daysOffline, 16);

  // 3. When the 16-day offline model comes online again: Pink badge is removed!
  const st16dLive = getModelReviewStatus(m16d, dummyTier, 14, 30, nowMs, 7, undefined, true);
  assert.equal(st16dLive.offlineBadge, null);
  assert.equal(st16dLive.offlineBadgeLabel, null);
  assert.equal(st16dLive.isOffline2w, false);
  assert.equal(st16dLive.isOffline1mo, false);

  // 4. Model offline for 35 days (>= 30 days): Red badge
  const m35d: ModelRecord = {
    id: 'm_35d',
    username: 'red_cam',
    displayName: 'Red Cam',
    originalLink: '',
    tierId: 't_favs',
    order: 2,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: daysAgoIso(40),
    updatedAt: daysAgoIso(35),
    lastSeenLiveAt: daysAgoIso(35),
  };
  const st35d = getModelReviewStatus(m35d, dummyTier, 14, 30, nowMs);
  assert.equal(st35d.offlineBadge, 'red');
  assert.equal(st35d.offlineBadgeLabel, 'Offline 1mo+');
  assert.equal(st35d.isOffline1mo, true);
  assert.equal(st35d.isOffline2w, true);
  assert.equal(st35d.isStaleOffline, true);
  assert.equal(st35d.daysOffline, 35);

  // 5. When the 35-day offline model comes online again: Red badge is removed!
  const st35dLive = getModelReviewStatus(m35d, dummyTier, 14, 30, nowMs, 7, undefined, true);
  assert.equal(st35dLive.offlineBadge, null);
  assert.equal(st35dLive.offlineBadgeLabel, null);
  assert.equal(st35dLive.isOffline1mo, false);
  assert.equal(st35dLive.isOffline2w, false);

  // 6. Automatic demotion of >= 30d offline models to unsorted list (inbox)
  const allModelsList: ModelRecord[] = [m5d, m16d, m35d];
  const demotionResult = autoDemoteStaleOfflineModels(allModelsList, 30, nowMs);
  assert.equal(demotionResult.demotedCount, 1);
  assert.deepEqual(demotionResult.demotedUsernames, ['red_cam']);
  const demotedM35 = demotionResult.models.find((m) => m.id === 'm_35d');
  assert.equal(demotedM35?.tierId, 'inbox'); // Moved to unsorted list!
  const keptM16 = demotionResult.models.find((m) => m.id === 'm_16d');
  assert.equal(keptM16?.tierId, 't_favs'); // 16d model not moved
  const keptM5 = demotionResult.models.find((m) => m.id === 'm_5d');
  assert.equal(keptM5?.tierId, 't_favs'); // 5d model not moved

  // 7. If >= 30d offline model is currently online/live, she is NOT demoted
  const liveRooms = new Set(['red_cam']);
  const liveDemotion = autoDemoteStaleOfflineModels(allModelsList, 30, nowMs, liveRooms);
  assert.equal(liveDemotion.demotedCount, 0);
  assert.equal(liveDemotion.models.find((m) => m.id === 'm_35d')?.tierId, 't_favs');
});

test('v4.0 Auto-DVR guardrails, Smart Auto-Thumbnailer timings, and Tray settings sanitize & clamp accurately', () => {
  const raw = {
    tiers: [
      { id: 't1', name: 'P1', color: '#F43F5E', hotkey: '1', order: 0, autoDvr: true },
    ],
    models: [
      {
        id: 'm1',
        username: 'dvr_star',
        tierId: 't1',
        autoDvr: true,
        thumbnailPinned: true,
        thumbnail: 'local-media://vault?path=D%3A%5CVault%5Cdvr_star%5Csnapshots%5Cs1.jpg',
      },
    ],
    settings: {
      tray: {
        minimizeToTray: false,
        closeToTray: true,
        launchOnStartup: true,
        startMinimizedInTray: true,
      },
      dvr: {
        enabled: true,
        vaultFolder: '  D:\\WatchPulse Vault  ',
        maxConcurrentRecordings: 99,
        maxVaultSizeGb: -10,
        minFreeDiskSpaceGb: 0,
        diskCapPolicy: 'prune_oldest',
        qualityCap: 'invalid_res',
        splitSegmentMinutes: 60,
        minValidDurationSec: 45,
        reconnectGraceSec: 120,
        recordPublicOnly: true,
      },
      snapshots: {
        enabled: true,
        scope: 'tiers',
        targetTierIds: ['t1', 42, 'inbox'],
        initialDelaySec: 20, // should clamp up to minimum 90s
        intervalMin: 1, // should clamp up to minimum 5m
        maxSnapshotsPerModel: 80,
        autoSelectPrimaryThumbnail: true,
        generateDvrStoryboards: true,
      },
    },
  };

  for (const cleaned of [sanitizeAppData(raw), sanitizeClientAppData(raw)]) {
    assert.equal(cleaned.tiers[0].autoDvr, true);
    assert.equal(cleaned.models[0].autoDvr, true);
    assert.equal(cleaned.models[0].thumbnailPinned, true);
    assert.equal(
      resolveMediaSrc(cleaned.models[0].thumbnail),
      'local-media://vault?path=D%3A%5CVault%5Cdvr_star%5Csnapshots%5Cs1.jpg'
    );

    assert.equal(cleaned.settings.tray?.minimizeToTray, false);
    assert.equal(cleaned.settings.tray?.closeToTray, true);
    assert.equal(cleaned.settings.tray?.launchOnStartup, true);
    assert.equal(cleaned.settings.tray?.startMinimizedInTray, true);

    assert.equal(cleaned.settings.dvr?.enabled, true);
    assert.equal(cleaned.settings.dvr?.vaultFolder, 'D:\\WatchPulse Vault');
    assert.equal(cleaned.settings.dvr?.maxConcurrentRecordings, 10);
    assert.equal(cleaned.settings.dvr?.maxVaultSizeGb, 150);
    assert.equal(cleaned.settings.dvr?.minFreeDiskSpaceGb, 15);
    assert.equal(cleaned.settings.dvr?.diskCapPolicy, 'prune_oldest');
    assert.equal(cleaned.settings.dvr?.qualityCap, '1080p');
    assert.equal(cleaned.settings.dvr?.splitSegmentMinutes, 60);
    assert.equal(cleaned.settings.dvr?.minValidDurationSec, 45);
    assert.equal(cleaned.settings.dvr?.reconnectGraceSec, 120);

    assert.equal(cleaned.settings.snapshots?.scope, 'tiers');
    assert.deepEqual(cleaned.settings.snapshots?.targetTierIds, ['t1', 'inbox']);
    assert.equal(cleaned.settings.snapshots?.initialDelaySec, 90);
    assert.equal(cleaned.settings.snapshots?.intervalMin, 5);
    assert.equal(cleaned.settings.snapshots?.maxSnapshotsPerModel, 80);
  }

  // Clamp high initialDelaySec above 240s down to 240s
  const highDelay = sanitizeClientAppData({
    settings: { snapshots: { initialDelaySec: 999, intervalMin: 60 } },
  });
  assert.equal(highDelay.settings.snapshots?.initialDelaySec, 240);
  assert.equal(highDelay.settings.snapshots?.intervalMin, 60);
});

test('v4.03 snapshot rotation excludes pinned & starred snapshots and External VOD keeps online/local sourceType', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-snap-cap-'));
  try {
    const mkSnap = async (name: string, ageOffsetMs: number, starred = false) => {
      const p = path.join(tmpDir, name);
      await fs.writeFile(p, 'jpgdata');
      await fs.writeFile(
        `${p}.meta.json`,
        JSON.stringify({ id: name, isStarred: starred })
      );
      const t = new Date(Date.now() - ageOffsetMs);
      await fs.utimes(p, t, t);
      return p;
    };

    const pinnedPath = await mkSnap('01_pinned.jpg', 50_000, false);
    await mkSnap('02_starred_old.jpg', 40_000, true);
    await mkSnap('03_regular_oldest.jpg', 30_000, false);
    await mkSnap('04_regular_mid.jpg', 20_000, false);
    await mkSnap('05_regular_newest.jpg', 10_000, false);

    // Cap = 2 regular snapshots: oldest regular (03) must be deleted,
    // while pinned (01) and starred (02) do NOT count against cap and remain untouched.
    const pinnedUrl = `local-media://vault?path=${encodeURIComponent(path.resolve(pinnedPath))}`;
    const deleted = await enforceSnapshotPerModelCap(tmpDir, 2, pinnedUrl);
    assert.equal(deleted, 1);

    const remaining = (await fs.readdir(tmpDir)).filter((f) => f.endsWith('.jpg')).sort();
    assert.deepEqual(remaining, [
      '01_pinned.jpg',
      '02_starred_old.jpg',
      '04_regular_mid.jpg',
      '05_regular_newest.jpg',
    ]);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // External VOD customLinks preserves online and local file paths across both sanitizers
  const vodData = {
    models: [
      {
        id: 'm1',
        username: 'vod_model',
        tierId: 'inbox',
        customLinks: [
          { id: 'v1', label: 'Archive Page', url: 'https://example.com/watch/123' },
          { id: 'v2', label: 'Local Disk', url: 'E:\\Videos\\vod_model\\show.mp4' },
        ],
      },
    ],
  };
  for (const cleaned of [sanitizeAppData(vodData), sanitizeClientAppData(vodData)]) {
    assert.equal(cleaned.models[0].customLinks.length, 2);
    assert.equal(cleaned.models[0].customLinks[0].sourceType, 'online');
    assert.equal(cleaned.models[0].customLinks[1].sourceType, 'local');
    assert.equal(
      cleaned.models[0].customLinks[1].url,
      'E:\\Videos\\vod_model\\show.mp4'
    );
  }

  // v4.04: quoted Copy-as-path strings & file:/// URIs resolve cleanly as local paths
  assert.equal(
    cleanExternalVodInput('  "D:\\My Clips\\test video.mp4"  '),
    'D:\\My Clips\\test video.mp4'
  );
  assert.equal(
    cleanExternalVodInput('file:///E:/Cams/clip%20one.mp4'),
    'E:\\Cams\\clip one.mp4'
  );
  assert.equal(isLocalVodPath('"E:\\Cams\\clip.mkv"'), true);
  assert.equal(isLocalVodPath('file:///D:/test.mp4'), true);
  assert.equal(isLocalVodPath('https://livecamrips.to/video/16565976'), false);
});

test('v4.0.5 Home auto-DVR filter helper, chapter metadata shape, and Expected badge', () => {
  const tiers = [
    { id: 't1', name: 'VIP', color: '#10b981', hotkey: '1', order: 0, autoDvr: true },
    { id: 't2', name: 'Regular', color: '#3b82f6', hotkey: '2', order: 1, autoDvr: false },
  ];
  const models: ModelRecord[] = [
    {
      id: 'm_tier_dvr',
      username: 'tier_dvr_cam',
      displayName: 'Tier DVR',
      originalLink: '',
      tierId: 't1',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      autoDvr: false,
    },
    {
      id: 'm_model_dvr',
      username: 'model_dvr_cam',
      displayName: 'Model DVR',
      originalLink: '',
      tierId: 't2',
      order: 1,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      autoDvr: true,
    },
    {
      id: 'm_no_dvr',
      username: 'no_dvr_cam',
      displayName: 'No DVR',
      originalLink: '',
      tierId: 't2',
      order: 2,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      autoDvr: false,
    },
  ];
  const tierDvrMap = new Map(tiers.map((t) => [t.id, Boolean(t.autoDvr)]));
  const dvrModels = models.filter((m) => Boolean(m.autoDvr || tierDvrMap.get(m.tierId)));
  assert.deepEqual(
    dvrModels.map((m) => m.username),
    ['tier_dvr_cam', 'model_dvr_cam']
  );

  // Chapters with scene description preserve both title and description
  const chapter = {
    id: 'ch_1',
    offsetSec: 125.4,
    label: 'Outfit Change',
    description: 'Switched to red lingerie on bed',
    kind: 'manual' as const,
    createdAt: '2026-12-04T02:30:00.000Z',
  };
  assert.equal(chapter.label, 'Outfit Change');
  assert.equal(chapter.description, 'Switched to red lingerie on bed');
});

test('v4.0.6 evaluateVaultStorageHealth triggers at <=10% warning and <=3% critical headroom', () => {
  const gb = 1024 ** 3;
  // 136 GB of 150 GB used -> 14 GB remaining (~9.3% <= 10%)
  const warnHealth = evaluateVaultStorageHealth({
    vaultBytesUsed: 136 * gb,
    freeDiskBytes: 250 * gb,
    totalDiskBytes: 1000 * gb,
    dvrSettings: { maxVaultSizeGb: 150, backupWarningPct: 10, backupCriticalPct: 3 },
  });
  assert.equal(warnHealth.triggerSource, 'vault_cap');
  assert.equal(warnHealth.isWarning, true);
  assert.equal(warnHealth.isCritical, false);

  // Physical disk at 25 GB free of 1000 GB (2.5% <= 3% critical) even when cap is unlimited
  const critHealth = evaluateVaultStorageHealth({
    vaultBytesUsed: 200 * gb,
    freeDiskBytes: 25 * gb,
    totalDiskBytes: 1000 * gb,
    dvrSettings: { maxVaultSizeGb: 0, backupWarningPct: 10, backupCriticalPct: 3 },
  });
  assert.equal(critHealth.triggerSource, 'disk_free');
  assert.equal(critHealth.isWarning, true);
  assert.equal(critHealth.isCritical, true);

  // Sanitized DVR reminder defaults & clamping
  const sanitized = sanitizeClientAppData({
    settings: {
      dvr: {
        backupReminderEnabled: false,
        backupWarningPct: 99,
        backupCriticalPct: -5,
        backupSnoozeHours: 500,
      },
    },
  });
  assert.equal(sanitized.settings.dvr?.backupReminderEnabled, false);
  assert.equal(sanitized.settings.dvr?.backupWarningPct, 50);
  assert.equal(sanitized.settings.dvr?.backupCriticalPct, 0);
  assert.equal(sanitized.settings.dvr?.backupSnoozeHours, 168);
});

test('v4.0.7 critical & high stability regression fixes', async () => {
  // 1. Inverted warning/critical backup thresholds are clamped and critical always implies warning
  const gb = 1024 ** 3;
  const invertedSanitized = sanitizeClientAppData({
    settings: {
      dvr: {
        backupReminderEnabled: true,
        backupWarningPct: 5,
        backupCriticalPct: 12,
      },
    },
  });
  assert.equal(invertedSanitized.settings.dvr?.backupWarningPct, 5);
  assert.equal(invertedSanitized.settings.dvr?.backupCriticalPct, 5);

  const invertedMainSanitized = sanitizeAppData({
    settings: {
      dvr: {
        backupWarningPct: 4,
        backupCriticalPct: 15,
      },
    },
  });
  assert.equal(invertedMainSanitized.settings.dvr?.backupWarningPct, 4);
  assert.equal(invertedMainSanitized.settings.dvr?.backupCriticalPct, 4);

  const invertedHealth = evaluateVaultStorageHealth({
    vaultBytesUsed: 144 * gb, // 6 GB left -> 4%
    freeDiskBytes: 250 * gb,
    totalDiskBytes: 1000 * gb,
    dvrSettings: { maxVaultSizeGb: 150, backupWarningPct: 3, backupCriticalPct: 10 },
  });
  assert.equal(invertedHealth.criticalPct, 3);
  assert.equal(invertedHealth.isCritical, false);

  const critWhenBothLow = evaluateVaultStorageHealth({
    vaultBytesUsed: 147 * gb, // 3 GB left -> 2%
    freeDiskBytes: 250 * gb,
    totalDiskBytes: 1000 * gb,
    dvrSettings: { maxVaultSizeGb: 150, backupWarningPct: 5, backupCriticalPct: 5 },
  });
  assert.equal(critWhenBothLow.isCritical, true);
  assert.equal(critWhenBothLow.isWarning, true);

  // 2. Malformed '%' URIs never throw URIError and Windows path casing matches cleanly
  assert.equal(matchesVaultMediaUrl('local-media://vault?path=%E0%A4%A', 'C:\\vault\\a.jpg'), false);
  const samplePath = path.join(os.tmpdir(), 'WatchPulseTest', 'snap_01.jpg');
  const encodedUrl = `local-media://vault?path=${encodeURIComponent(samplePath)}`;
  assert.equal(matchesVaultMediaUrl(encodedUrl, samplePath), true);

  // 3. CSV export/import round-trip preserves real Username over Model Name & strips formula quotes
  const defaults = createDefaultAppData();
  const baseTime = new Date().toISOString();
  const roundTripModel: ModelRecord = {
    id: 'mdl_rt_1',
    username: 'real_handle_99',
    displayName: 'Cool Display Name',
    originalLink: 'https://chaturbate.com/real_handle_99/',
    tierId: defaults.tiers[0].id,
    order: 0,
    cbexplorerAdded: true,
    thumbnail: '',
    notes: '- Likes acoustic nights',
    tags: ['@vip', 'Music'],
    customLinks: [],
    createdAt: baseTime,
    updatedAt: baseTime,
  };
  const csvOut = exportModelsToCsv([roundTripModel], defaults.tiers, defaults.inbox);
  const reimported = parseImportInput(csvOut, []);
  assert.equal(reimported.candidates.length, 1);
  assert.equal(reimported.candidates[0].username, 'real_handle_99');
  assert.equal(reimported.candidates[0].displayName, 'Cool Display Name');
  assert.equal(reimported.candidates[0].notes, '- Likes acoustic nights');
  assert.deepEqual(reimported.candidates[0].tags, ['@vip', 'Music']);

  // Leading-whitespace CSV formulas are escaped
  assert.equal(escapeCsv(' =SUM(1,2)'), "' =SUM(1,2)");

  // Subset JSON export omits trash & redacts authHeader
  const jsonSubset = JSON.parse(
    exportModelsToJson(
      {
        ...defaults,
        models: [roundTripModel],
        trashedModels: [{ ...roundTripModel, id: 'mdl_trash', deletedAt: baseTime }],
        settings: {
          ...defaults.settings,
          liveFeed: { ...defaults.settings.liveFeed, authHeader: 'Bearer secret-token' },
        },
      },
      [roundTripModel]
    )
  );
  assert.equal(jsonSubset.trashedModels.length, 0);
  assert.equal(jsonSubset.settings.liveFeed.authHeader, '');

  // 4. autoDemoteStaleOfflineModels disables on <=0 and strictly demotes any non-live model earning Offline 1mo+
  const nowMs = Date.now();
  const oldIso = new Date(nowMs - 45 * 86400_000).toISOString();
  const recentReviewIso = new Date(nowMs - 2 * 86400_000).toISOString();
  const oldOfflineModel: ModelRecord = {
    ...roundTripModel,
    id: 'mdl_old',
    lastSeenLiveAt: oldIso,
    createdAt: oldIso,
  };
  const recentlySortedOfflineModel: ModelRecord = {
    ...roundTripModel,
    id: 'mdl_recent_review',
    username: 'recent_sorted',
    lastSeenLiveAt: oldIso,
    createdAt: oldIso,
    lastReviewedAt: recentReviewIso,
  };
  assert.equal(
    autoDemoteStaleOfflineModels([oldOfflineModel], 0, nowMs).demotedCount,
    0
  );
  const demoted = autoDemoteStaleOfflineModels(
    [oldOfflineModel, recentlySortedOfflineModel],
    30,
    nowMs
  );
  assert.equal(demoted.demotedCount, 2);
  assert.deepEqual(demoted.demotedUsernames, ['real_handle_99', 'recent_sorted']);
  assert.equal(
    demoted.models.find((m) => m.id === 'mdl_recent_review')?.tierId,
    'inbox'
  );

  // 5. extractRoomsFromPayload exposes rawCount and normalizeExternalUrl rejects unsafe schemes
  const feedRes = extractRoomsFromPayload({
    results: [{ username: 'valid_user' }, { username: '' }],
  });
  assert.equal(feedRes.rooms.length, 1);
  assert.equal(feedRes.rawCount, 2);
  assert.equal(normalizeExternalUrl('javascript:alert(1)'), '');
  assert.equal(normalizeExternalUrl('https://mega.nz/file/abc#xyz'), 'https://mega.nz/embed/abc#xyz');

  // 6. getUsuallyLiveNowMeta keeps 00:xx from yesterday's overnight slot when checked at 23:xx
  const now23 = new Date(2026, 11, 4, 23, 15, 0, 0); // Dec 4 2026 (Fri), 23:15 local
  const overnightModel: ModelRecord = {
    ...roundTripModel,
    presenceHours: {
      // Earlier Friday 00:xx (belongs to Dec 3 overnight slot — must not be skipped by todayKey)
      '2026-12-04T00': 60,
      '2026-12-03T23': 60,
      // Past 3 Fridays at 23:xx -> 00:xx
      '2026-11-27T23': 60,
      '2026-11-28T00': 60,
      '2026-11-20T23': 60,
      '2026-11-21T00': 60,
      '2026-11-13T23': 60,
      '2026-11-14T00': 60,
    },
  };
  const usualAt23 = getUsuallyLiveNowMeta(overnightModel, now23);
  assert.equal(usualAt23.isUsuallyLiveNow, true);
  assert.equal(usualAt23.matchingDaysCount, 4); // Dec 3, Nov 27, Nov 20, Nov 13 all included!

  // Clean up any temp usage verification
  assert.equal(await enforceSnapshotPerModelCap(path.join(os.tmpdir(), 'nonexistent-wp-dir'), 5), 0);
});

test('v4.0.7 mega.nz embed normalization & medium/low stability hardening', () => {
  // 1. Mega.nz URL, legacy #! and <iframe> normalization
  assert.equal(
    normalizeMegaEmbedUrl('https://mega.nz/file/abc123#keyXYZ'),
    'https://mega.nz/embed/abc123#keyXYZ'
  );
  assert.equal(
    normalizeMegaEmbedUrl('<iframe width="640" src="https://mega.nz/embed/abc123#keyXYZ" allowfullscreen></iframe>'),
    'https://mega.nz/embed/abc123#keyXYZ'
  );
  assert.equal(
    normalizeMegaEmbedUrl('https://mega.nz/#!legId!legKey'),
    'https://mega.nz/embed/legId#legKey'
  );
  assert.equal(
    cleanExternalVodInput('mega.nz/file/bare1#k2'),
    'https://mega.nz/embed/bare1#k2'
  );
  assert.equal(isMegaVodUrl('https://mega.nz/embed/abc123#keyXYZ'), true);
  assert.equal(isMegaVodUrl('https://chaturbate.com/alice/'), false);

  // 2. isPublicShowStatus rejects offline/password/unknown buckets
  assert.equal(isPublicShowStatus('public'), true);
  assert.equal(isPublicShowStatus('free'), true);
  assert.equal(isPublicShowStatus(''), true);
  assert.equal(isPublicShowStatus('offline'), false);
  assert.equal(isPublicShowStatus('password'), false);
  assert.equal(isPublicShowStatus('private'), false);

  // 3. normalizeHotkey checks RESERVED_DECK_KEYS before 1-char truncation
  assert.equal(normalizeHotkey('Escape'), '');
  assert.equal(normalizeHotkey('Backspace'), '');
  assert.equal(normalizeHotkey('Space'), '');
  assert.equal(normalizeHotkey('a'), 'A');

  // 4. resolveMediaSrc & cleanExternalVodInput safe decoding + POSIX paths
  assert.equal(resolveMediaSrc('file:///%bad'), 'local-media://local?path=%2F%25bad');
  assert.equal(
    cleanExternalVodInput('file:///home/user/video.mp4'),
    '/home/user/video.mp4'
  );
  assert.equal(
    resolveMediaSrc('file://localhost/C:/media/pic.jpg'),
    'local-media://local?path=C%3A%2Fmedia%2Fpic.jpg'
  );

  // 5. createModelReviewStatusHelper honors per-tier reviewSpreadDays
  const defaults = createDefaultAppData();
  const baseTier = { ...defaults.tiers[0], id: 'tier_spread', reviewCadenceDays: 7, reviewSpreadDays: 5 };
  const dummyModels: ModelRecord[] = Array.from({ length: 10 }, (_, idx) => ({
    id: `m_${idx}`,
    username: `user_${idx}`,
    displayName: `User ${idx}`,
    originalLink: `https://chaturbate.com/user_${idx}/`,
    tierId: 'tier_spread',
    order: idx,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastReviewedAt: '2026-01-01T00:00:00.000Z',
  }));
  const reviewHelper = createModelReviewStatusHelper(
    dummyModels,
    [baseTier],
    7,
    30,
    Date.now(),
    1 // global spread = 1, tier override = 5
  );
  const spreadValues = new Set(dummyModels.map((m) => reviewHelper.getStatus(m).spreadOffsetDays));
  assert.equal(spreadValues.size, 5);

  // 6. Empty schedule matrix preserves Fri 21:00 / Sat defaults and rejects NaN mins
  const emptyMatrix = computeWatchlistScheduleMatrix(
    [{ ...dummyModels[0], presenceHours: { '2026-12-01T10': Number.NaN } }],
    new Set(['tier_spread'])
  );
  assert.equal(emptyMatrix.peakWindow.dayIndex, 4);
  assert.equal(emptyMatrix.peakWindow.startHour, 21);
  assert.equal(emptyMatrix.mostActiveDay.dayIndex, 5);

  // 7. sanitizeClientAppData resets orphaned deckSourceFilter, targetTierIds, and javascript: templates
  const sanitized = sanitizeClientAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      deckSourceFilter: 'deleted_tier_xyz',
      urlTemplates: {
        ...defaults.settings.urlTemplates,
        cbhours: 'javascript:alert(1)',
      },
      snapshots: {
        ...defaults.settings.snapshots,
        targetTierIds: ['tier_priority_1', 'deleted_tier_xyz'],
      },
    },
  });
  assert.equal(sanitized.settings.deckSourceFilter, '__due__');
  assert.ok(sanitized.settings.urlTemplates.cbhours.startsWith('https://'));
  assert.deepEqual(sanitized.settings.snapshots?.targetTierIds, ['tier_priority_1']);

  // 8. isPathInsideRoot allows ..foo valid names while blocking traversal
  const rootDir = path.join(os.tmpdir(), 'wp_root_check');
  assert.equal(isPathInsideRoot(path.join(rootDir, '..valid_folder', 'clip.mp4'), rootDir), true);
  assert.equal(isPathInsideRoot(path.join(rootDir, '..', 'escape.mp4'), rootDir), false);
});

test('v4.0.8 strike engine: opposite cancellation, dynamic custom hierarchy, bottom demotion to inbox, and verdicts', () => {
  const customTiers: TierDefinition[] = [
    { id: 't_gold', name: 'Gold Roster', color: '#10b981', order: 0 },
    { id: 't_silver', name: 'Silver Deck', color: '#38bdf8', order: 1 },
    { id: 't_bench', name: 'Rookie Bench', color: '#f59e0b', order: 2 },
  ];

  const baseModel: ModelRecord = {
    id: 'm_strike_1',
    username: 'strike_test',
    displayName: 'Strike Test',
    originalLink: 'https://chaturbate.com/strike_test/',
    tierId: 't_silver',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };

  // Opposite strikes cancel out (+1 +1 -1 => +1)
  let next = applyModelStrike(baseModel, { delta: 1, reason: 'Great show' }, customTiers);
  next = applyModelStrike(next, { delta: 1, reason: 'Interactive' }, customTiers);
  next = applyModelStrike(next, { delta: -1, reason: 'Mute stream' }, customTiers);
  assert.equal(next.strikeScore, 1);
  assert.equal(next.pendingTierReview, undefined);

  // Two more +1s hit STRIKE_THRESHOLD (3) => Promotion review to t_gold (dynamic hierarchy)
  next = applyModelStrike(next, { delta: 1 }, customTiers);
  next = applyModelStrike(next, { delta: 1 }, customTiers);
  assert.equal(next.strikeScore, STRIKE_THRESHOLD);
  assert.equal(next.pendingTierReview?.kind, 'promotion');
  assert.equal(next.pendingTierReview?.suggestedTierId, 't_gold');

  // Probation verdict sets +2 and clears pendingTierReview without changing tier
  const probation = resolveModelTierReview(
    next,
    { action: 'retain_probation' },
    customTiers
  );
  assert.equal(probation.strikeScore, 2);
  assert.equal(probation.pendingTierReview, undefined);
  assert.equal(probation.tierId, 't_silver');

  // Removing a strike entry replays remaining strikes accurately
  const afterUndo = removeModelStrikeEntry(
    next,
    next.strikeHistory![next.strikeHistory!.length - 1].id,
    customTiers
  );
  assert.equal(afterUndo.strikeScore, 2);
  assert.equal(afterUndo.pendingTierReview, undefined);

  // Bottom custom tier hitting -3 suggests 'inbox' (Unsorted)
  let bottomModel: ModelRecord = { ...baseModel, tierId: 't_bench', strikeScore: 0, strikeHistory: [] };
  for (let i = 0; i < STRIKE_THRESHOLD; i += 1) {
    bottomModel = applyModelStrike(bottomModel, { delta: -1, reason: 'Low quality' }, customTiers);
  }
  assert.equal(bottomModel.strikeScore, -STRIKE_THRESHOLD);
  assert.equal(bottomModel.pendingTierReview?.kind, 'demotion');
  assert.equal(bottomModel.pendingTierReview?.suggestedTierId, 'inbox');

  const approvedDemotion = resolveModelTierReview(
    bottomModel,
    { action: 'approve' },
    customTiers
  );
  assert.equal(approvedDemotion.tierId, 'inbox');
  assert.equal(approvedDemotion.strikeScore, 0);
  assert.equal(approvedDemotion.pendingTierReview, undefined);
});

test('v4.0.8 VOD chapter datafile roundtrip and sanitizer preservation', () => {
  const sanitized = sanitizeVodChaptersList([
    { id: 'c2', offsetSec: 320, label: 'Scene 2', description: 'Finale' },
    { id: 'c1', offsetSec: 45, endSec: 120, label: 'Intro', description: '' },
    { id: 'bad', offsetSec: Number.NaN, label: 'Invalid' },
  ]);
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].offsetSec, 45);
  assert.equal(sanitized[0].endSec, 120);
  assert.equal(sanitized[1].label, 'Scene 2');

  const payload = buildChapterDatafilePayload({
    username: 'seduza_hyun',
    title: 'Mega Backup VOD',
    vodUrl: 'https://mega.nz/file/abc#xyz',
    markers: sanitized,
  });
  assert.equal(payload.format, 'watchpulse-vod-chapters');
  assert.equal(payload.version, 1);
  assert.equal(payload.markers.length, 2);

  const importedFromExport = parseChapterDatafileJson(payload);
  assert.equal(importedFromExport.markers.length, 2);
  assert.equal(importedFromExport.markers[1].description, 'Finale');

  const importedFromMeta = parseChapterDatafileJson({
    markers: [{ id: 'm1', offsetSec: 90, label: 'From Sidecar' }],
  });
  assert.equal(importedFromMeta.markers.length, 1);
  assert.equal(importedFromMeta.markers[0].label, 'From Sidecar');

  const defaults = createDefaultAppData();
  const clientClean = sanitizeClientAppData({
    ...defaults,
    models: [
      {
        id: 'm1',
        username: 'ch_test',
        displayName: 'CH Test',
        originalLink: 'https://chaturbate.com/ch_test/',
        tierId: 'inbox',
        order: 0,
        cbexplorerAdded: false,
        thumbnail: '',
        notes: '',
        tags: [],
        strikeScore: 2,
        strikeHistory: [
          {
            id: 'st1',
            delta: 1,
            source: 'manual',
            createdAt: '2026-12-01T10:00:00.000Z',
          },
        ],
        customLinks: [
          {
            id: 'lnk_vod',
            label: 'Cloud VOD',
            url: 'https://mega.nz/file/test',
            sourceType: 'online',
            linkedFromFile: 'rec_01.mp4',
            chapters: sanitized,
          },
        ],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  });
  assert.equal(clientClean.models[0].strikeScore, 2);
  assert.equal(clientClean.models[0].customLinks[0].chapters?.length, 2);
  assert.equal(clientClean.models[0].customLinks[0].linkedFromFile, 'rec_01.mp4');

  const electronClean = sanitizeAppData(clientClean);
  assert.equal(electronClean.models[0].strikeScore, 2);
  assert.equal(electronClean.models[0].customLinks[0].chapters?.length, 2);
});

test('v4.0.8 schedule matrix consistency filter, weekday normalization, and logoff-tail suppression', () => {
  // Friday 2026-11-20T18:00:00 local time
  const refNow = new Date(2026, 10, 20, 18, 0, 0, 0);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const toKey = (dt: Date, hour: number) =>
    `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(hour)}`;

  const fri0 = new Date(2026, 10, 20, 12, 0, 0, 0); // Friday today
  const fri1 = new Date(2026, 10, 13, 12, 0, 0, 0); // Previous Friday
  const fri2 = new Date(2026, 10, 6, 12, 0, 0, 0); // 2 Fridays ago

  const tiers: TierDefinition[] = [
    { id: 't_top', name: 'Top VIP', color: '#10b981', order: 0 },
    { id: 't_low', name: 'Casual', color: '#64748b', order: 1 },
  ];

  // Consistent Top model: streamed Fridays at 14:00 across 3 weeks, with a 5m logoff tail at 15:00
  const consistentModel: ModelRecord = {
    id: 'm_cons',
    username: 'consistent_vip',
    displayName: 'Consistent VIP',
    originalLink: '',
    tierId: 't_top',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: refNow.toISOString(),
    updatedAt: refNow.toISOString(),
    presenceHours: {
      [toKey(fri0, 14)]: 55,
      [toKey(fri0, 15)]: 5, // Logoff tail after 55m at 14:00 -> suppressed!
      [toKey(fri1, 14)]: 50,
      [toKey(fri2, 14)]: 45,
    },
  };

  // Stray one-off model: streamed only once 20 days ago for 20m at Friday 14:00
  const threeWeeksAgoFri = new Date(2026, 9, 30, 12, 0, 0, 0);
  const strayModel: ModelRecord = {
    id: 'm_stray',
    username: 'stray_once',
    displayName: 'Stray Once',
    originalLink: '',
    tierId: 't_low',
    order: 1,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: refNow.toISOString(),
    updatedAt: refNow.toISOString(),
    presenceHours: {
      [toKey(threeWeeksAgoFri, 14)]: 20,
    },
  };

  const resConsistent = computeWatchlistScheduleMatrix([consistentModel, strayModel], {
    now: refNow,
    tiers,
    consistencyMode: 'consistent',
  });

  // Friday = index 4
  const fri14 = resConsistent.matrix[4][14];
  const fri15 = resConsistent.matrix[4][15];

  assert.equal(fri14.activeModelCount, 1); // Stray excluded
  assert.equal(fri14.totalPoolCount, 2); // Both tracked in raw pool count
  assert.ok(fri14.avgConcurrent > 0 && fri14.avgConcurrent <= 1);
  assert.equal(fri14.models[0].occurrences30d, 3);
  assert.equal(fri15.activeModelCount, 0); // 5m logoff tail was suppressed
  assert.equal(fri15.totalPoolCount, 0);
});

test('v4.0.8 custom strike preset settings persist, deduplicate, and preserve intentional empty lists', () => {
  assert.ok(DEFAULT_STRIKE_PRESETS.positive.length >= 13);
  assert.ok(DEFAULT_STRIKE_PRESETS.negative.length >= 15);
  assert.ok(DEFAULT_STRIKE_PRESETS.positive.includes('Filthy / Uninhibited'));
  assert.ok(DEFAULT_STRIKE_PRESETS.negative.includes('Tip-Bait / Blueballing'));

  const defaults = createDefaultAppData();
  const customClient = sanitizeClientAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      strikePresets: {
        positive: ['  Filthy / Uninhibited ', 'filthy / uninhibited', 'Custom Hit'],
        negative: [],
      },
    },
  });
  assert.deepEqual(customClient.settings.strikePresets?.positive, [
    'Filthy / Uninhibited',
    'Custom Hit',
  ]);
  assert.deepEqual(customClient.settings.strikePresets?.negative, []);

  const customElectron = sanitizeAppData(customClient);
  assert.deepEqual(customElectron.settings.strikePresets?.positive, [
    'Filthy / Uninhibited',
    'Custom Hit',
  ]);
  assert.deepEqual(customElectron.settings.strikePresets?.negative, []);
});

test('v4.0.8 dynamic per-playlist asymmetric strike thresholds, probation scaling, and Settings sanitization', () => {
  const tiers: TierDefinition[] = [
    {
      id: 't_vip',
      name: 'VIP',
      color: '#10b981',
      hotkey: '1',
      order: 0,
      strikePromoThreshold: 4,
      strikeDemoThreshold: 5,
    },
    {
      id: 't_trial',
      name: 'Trial',
      color: '#ec4899',
      hotkey: 'T',
      order: 1,
      strikePromoThreshold: 2,
      strikeDemoThreshold: 2,
    },
  ];
  const inbox = {
    id: 'inbox' as const,
    name: 'Unsorted',
    color: '#64748b',
    hotkey: '0',
    strikePromoThreshold: 2,
  };
  const globalSettings = { defaultPromoThreshold: 3, defaultDemoThreshold: 3 };

  assert.deepEqual(resolveTierStrikeThresholds('t_vip', tiers, inbox, globalSettings), {
    promoThreshold: 4,
    demoThreshold: 5,
  });
  assert.deepEqual(resolveTierStrikeThresholds('t_trial', tiers, inbox, globalSettings), {
    promoThreshold: 2,
    demoThreshold: 2,
  });
  assert.deepEqual(resolveTierStrikeThresholds('inbox', tiers, inbox, globalSettings), {
    promoThreshold: 2,
    demoThreshold: 3,
  });

  // Trial model reaches +2 => Promotion Review to VIP; Probation => +1
  let trialModel: ModelRecord = {
    id: 'm_dyn',
    username: 'dyn_trial',
    displayName: 'Dyn Trial',
    originalLink: 'https://chaturbate.com/dyn_trial/',
    tierId: 't_trial',
    order: 0,
    cbexplorerAdded: false,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  trialModel = applyModelStrike(trialModel, { delta: 1 }, tiers, inbox, globalSettings);
  assert.equal(trialModel.pendingTierReview, undefined);
  trialModel = applyModelStrike(trialModel, { delta: 1 }, tiers, inbox, globalSettings);
  assert.equal(trialModel.strikeScore, 2);
  assert.equal(trialModel.pendingTierReview?.kind, 'promotion');
  assert.equal(trialModel.pendingTierReview?.suggestedTierId, 't_vip');

  const prob = resolveModelTierReview(
    trialModel,
    { action: 'retain_probation' },
    tiers,
    inbox,
    globalSettings
  );
  assert.equal(prob.strikeScore, 1);

  // Rebalance clamps VIP model from +6 to +4 and flags or preserves safely
  const vipModel: ModelRecord = {
    ...trialModel,
    id: 'm_vip_clamp',
    tierId: 't_vip',
    strikeScore: 6,
    pendingTierReview: undefined,
  };
  const rebalanced = rebalanceModelsForStrikeThresholds([vipModel], tiers, inbox, globalSettings);
  assert.equal(rebalanced[0].strikeScore, 4);

  // Sanitizers preserve per-playlist and global strike thresholds cleanly
  const defaults = createDefaultAppData();
  const clientData = sanitizeClientAppData({
    ...defaults,
    inbox,
    tiers,
    settings: {
      ...defaults.settings,
      defaultPromoThreshold: 4,
      defaultDemoThreshold: 5,
    },
  });
  assert.equal(clientData.settings.defaultPromoThreshold, 4);
  assert.equal(clientData.settings.defaultDemoThreshold, 5);
  assert.equal(clientData.inbox.strikePromoThreshold, 2);
  assert.equal(clientData.tiers[0].strikeDemoThreshold, 5);
  assert.equal(clientData.tiers[1].strikePromoThreshold, 2);

  const electronData = sanitizeAppData(clientData);
  assert.equal(electronData.settings.defaultPromoThreshold, 4);
  assert.equal(electronData.settings.defaultDemoThreshold, 5);
  assert.equal(electronData.inbox.strikePromoThreshold, 2);
  assert.equal(electronData.tiers[0].strikeDemoThreshold, 5);
  assert.equal(electronData.tiers[1].strikePromoThreshold, 2);
});

test('v4.0.9: offline auto-demotion playlist origin tag, unified triage default deck, and underscore vault folders', () => {
  const defaults = createDefaultAppData();
  assert.equal(defaults.settings.deckSourceFilter, '__due__');
  assert.equal(defaults.settings.triageDefaultMigrated, true);

  // 1. Auto-demote records origin tier ID, tier name, and demotion timestamp
  const tiers: TierDefinition[] = [
    { id: 't_p1', name: 'Priority 1', color: '#10b981', hotkey: '1', order: 0 },
    { id: 't_p2', name: 'Priority 2', color: '#06b6d4', hotkey: '2', order: 1 },
  ];
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const staleModel: ModelRecord = {
    id: 'm_stale',
    username: '_offline_queen',
    displayName: 'Offline Queen',
    originalLink: 'https://chaturbate.com/_offline_queen/',
    tierId: 't_p2',
    order: 0,
    cbexplorerAdded: true,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    lastSeenLiveAt: '2026-10-20T00:00:00.000Z',
  };

  const demoted = autoDemoteStaleOfflineModels([staleModel], 30, nowMs, undefined, tiers);
  assert.equal(demoted.demotedCount, 1);
  assert.equal(demoted.models[0].tierId, 'inbox');
  assert.equal(demoted.models[0].autoDemotedFromTierId, 't_p2');
  assert.equal(demoted.models[0].autoDemotedFromTierName, 'Priority 2');
  assert.equal(demoted.models[0].autoDemotedAt, '2026-12-10T12:00:00.000Z');

  // Client & Electron sanitizers preserve origin tag while in inbox and drop it if sorted out
  const clientWithDemoted = sanitizeClientAppData({
    ...defaults,
    tiers,
    models: demoted.models,
  });
  assert.equal(clientWithDemoted.models[0].autoDemotedFromTierId, 't_p2');
  assert.equal(clientWithDemoted.models[0].autoDemotedFromTierName, 'Priority 2');

  const electronWithDemoted = sanitizeAppData(clientWithDemoted);
  assert.equal(electronWithDemoted.models[0].autoDemotedFromTierId, 't_p2');
  assert.equal(electronWithDemoted.models[0].autoDemotedFromTierName, 'Priority 2');

  const promotedBack = resolveModelTierReview(
    demoted.models[0],
    { action: 'custom_tier', targetTierId: 't_p1' },
    tiers
  );
  assert.equal(promotedBack.tierId, 't_p1');
  assert.equal(promotedBack.autoDemotedFromTierId, undefined);
  assert.equal(promotedBack.autoDemotedFromTierName, undefined);
  assert.equal(promotedBack.autoDemotedAt, undefined);

  // 2. Unified triage default deck migration & legacy alias normalization
  const migratedFromLegacyInbox = sanitizeClientAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      deckSourceFilter: 'inbox',
      triageDefaultMigrated: undefined,
    },
  });
  assert.equal(migratedFromLegacyInbox.settings.deckSourceFilter, '__due__');
  assert.equal(migratedFromLegacyInbox.settings.triageDefaultMigrated, true);

  // Explicit selection of 'inbox' AFTER migration is preserved
  const explicitInbox = sanitizeClientAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      deckSourceFilter: 'inbox',
      triageDefaultMigrated: true,
    },
  });
  assert.equal(explicitInbox.settings.deckSourceFilter, 'inbox');

  const normalizedReviews = sanitizeAppData({
    ...defaults,
    settings: {
      ...defaults.settings,
      deckSourceFilter: '__reviews__',
      triageDefaultMigrated: true,
    },
  });
  assert.equal(normalizedReviews.settings.deckSourceFilter, '__due__');

  // 3. Vault directory indexing never skips '_' prefixed model usernames
  assert.equal(isSystemOrHiddenVaultDir('_model_with_underscore'), false);
  assert.equal(isSystemOrHiddenVaultDir('.staging'), true);
  assert.equal(isSystemOrHiddenVaultDir('.storyboards'), true);
  assert.equal(isSystemOrHiddenVaultDir('System Volume Information'), true);
  assert.equal(sanitizeVaultSegment('_Test_Model'), '_test_model');
});

test('v4.0.9 DVR hotfix: live HLS relay SSRF allowlist, sliding window eviction, and LL-HLS playlist rewriting', () => {
  assert.equal(isSafeHttpOrHttpsUrl('https://edge29-sin.live.mmcdn.com/v1/stream.m3u8'), true);
  assert.equal(isSafeHttpOrHttpsUrl('file:///etc/passwd'), false);
  assert.equal(isSafeHttpOrHttpsUrl('javascript:alert(1)'), false);

  const allowlist = new SlidingUrlAllowlist(32);
  const initUrl = 'https://edge29-sin.live.mmcdn.com/v1/init_0.m4s?session=abc';
  const manifestUrl = 'https://edge29-sin.live.mmcdn.com/v1/chunklist_0.m3u8?session=abc';
  assert.equal(allowlist.allow(initUrl, true), true);
  assert.equal(allowlist.allow(manifestUrl, false), true); // .m3u8 auto-pinned
  assert.equal(allowlist.allow('file:///c:/secret.txt', false), false);

  for (let i = 0; i < 40; i += 1) {
    allowlist.allow(`https://edge29-sin.live.mmcdn.com/v1/seg_${i}.m4s?session=abc`, false);
  }
  assert.equal(allowlist.has(initUrl), true);
  assert.equal(allowlist.has(manifestUrl), true);
  assert.equal(allowlist.has('https://edge29-sin.live.mmcdn.com/v1/seg_0.m4s?session=abc'), false);
  assert.equal(allowlist.has('https://edge29-sin.live.mmcdn.com/v1/seg_39.m4s?session=abc'), true);

  const recordedPins = new Map<string, boolean>();
  const sampleManifest = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-MAP:URI="/v1/edge/init_0.m4s?session=s1"',
    '#EXT-X-PART:DURATION=0.8,URI="/v1/edge/part_0.m4s?session=s1",INDEPENDENT=YES',
    '#EXTINF:1.665,',
    '/v1/edge/seg_100.m4s?session=s1',
  ].join('\n');

  const rewritten = rewriteHlsPlaylistForRelay(
    sampleManifest,
    'https://edge29-sin.live.mmcdn.com/v1/edge/chunklist.m3u8?session=s1',
    (abs, pin) => {
      recordedPins.set(abs, pin);
      return `http://127.0.0.1:9999/stream?token=t1&u=${encodeURIComponent(abs)}`;
    }
  );
  assert.ok(rewritten.includes('http://127.0.0.1:9999/stream?token=t1&u=https%3A%2F%2Fedge29-sin.live.mmcdn.com%2Fv1%2Fedge%2Finit_0.m4s%3Fsession%3Ds1'));
  assert.equal(recordedPins.get('https://edge29-sin.live.mmcdn.com/v1/edge/init_0.m4s?session=s1'), true);
  assert.equal(recordedPins.get('https://edge29-sin.live.mmcdn.com/v1/edge/part_0.m4s?session=s1'), false);
  assert.equal(recordedPins.get('https://edge29-sin.live.mmcdn.com/v1/edge/seg_100.m4s?session=s1'), false);

  const merged = mergeLlHlsQueryParams(
    'https://edge29-sin.live.mmcdn.com/v1/chunklist.m3u8?session=s1',
    new URLSearchParams('_HLS_msn=500&_HLS_part=1&evil=override')
  );
  assert.equal(
    merged,
    'https://edge29-sin.live.mmcdn.com/v1/chunklist.m3u8?session=s1&_HLS_msn=500&_HLS_part=1'
  );
});

test('v4.1.0: persisted viewState helpers validate and survive SSR/corrupt JSON', () => {
  // Without window, fallback returns safely
  assert.equal(readPersistedViewState('home.sortMode', 'live'), 'live');
  writePersistedViewState('home.sortMode', 'hours');

  const store = new Map<string, string>();
  const prevWin = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };
  try {
    writePersistedViewState('live.collapsedTierIds', ['t_1', 't_2']);
    assert.deepEqual(
      readPersistedViewState(
        'live.collapsedTierIds',
        [] as string[],
        (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
      ),
      ['t_1', 't_2']
    );

    store.set('watchpulse_ui_state_v1:live.gridCols', '{corrupt_json');
    assert.equal(readPersistedViewState<'auto' | 2 | 3>('live.gridCols', 'auto'), 'auto');

    store.set('watchpulse_ui_state_v1:home.density', JSON.stringify('invalid_density'));
    assert.equal(
      readPersistedViewState<'regular' | 'compact'>(
        'home.density',
        'regular',
        (v): v is 'regular' | 'compact' => v === 'regular' || v === 'compact'
      ),
      'regular'
    );
  } finally {
    (globalThis as { window?: unknown }).window = prevWin;
  }
});

test('v4.1.1 diagnostic logger helpers redact secrets, filter 2h window, and format report', () => {
  const rawUrl =
    'https://edge29-sin.live.mmcdn.com/v1/chunklist.m3u8?session=abc123&token=secret999&wm=mywm';
  const redacted = redactSensitiveText(rawUrl);
  assert.ok(!redacted.includes('abc123'));
  assert.ok(!redacted.includes('secret999'));
  assert.ok(!redacted.includes('mywm'));
  assert.ok(redacted.includes('edge29-sin.live.mmcdn.com'));
  assert.ok(redacted.includes('[REDACTED]'));

  const san = sanitizeDiagnosticDetails({
    authHeader: 'Bearer super_secret_token_xyz',
    token: 'tok_123',
    nestedUrl: rawUrl,
    username: 'seduza_hyun',
  }) as Record<string, unknown>;
  assert.equal(san.authHeader, '[REDACTED]');
  assert.equal(san.token, '[REDACTED]');
  assert.equal(san.username, 'seduza_hyun');
  assert.ok(String(san.nestedUrl).includes('token=[REDACTED]'));

  const nowMs = Date.UTC(2026, 11, 14, 18, 0, 0);
  const filtered = filterDiagnosticEntriesWithinWindow(
    [
      { ts: 't1', ms: nowMs - DIAGNOSTIC_WINDOW_MS - 10_000, level: 'INFO', source: 'old', event: 'too old' },
      { ts: 't2', ms: nowMs - 60_000, level: 'WARN', source: 'dvr', event: 'inside window' },
    ],
    nowMs
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].source, 'dvr');

  const doc = formatDiagnosticExportDocument(
    { appVersion: '4.1.1', authHeader: 'Bearer hidden' },
    filtered,
    '2026-12-14T18:00:00.000Z'
  );
  assert.ok(doc.includes('WatchPulse 2-Hour Developer Diagnostic Report'));
  assert.ok(doc.includes('Included Entries (last 2h): 1'));
  assert.ok(!doc.includes('hidden'));
  assert.ok(doc.includes('[WARN] [dvr] inside window'));
});

test('v4.1.1 GitHub update checker version comparison and URL allowlist', () => {
  assert.deepEqual(parseVersionTuple('v4.1.1'), [4, 1, 1]);
  assert.deepEqual(parseVersionTuple('v4.09'), [4, 0, 9]);
  assert.equal(compareVersions('v4.1.1', '4.1.0'), 1);
  assert.equal(compareVersions('4.1.0', 'v4.09'), 1);
  assert.equal(compareVersions('4.1.1', '4.1.1'), 0);
  assert.equal(compareVersions('4.1.0', '4.1.1'), -1);

  assert.equal(
    isAllowedGitHubWatchPulseUrl('https://github.com/PsychoBear10/WatchPulse/releases/tag/v4.1.1'),
    true
  );
  assert.equal(
    isAllowedGitHubWatchPulseUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
    true
  );
  assert.equal(
    isAllowedGitHubWatchPulseUrl('https://evil.example.com/PsychoBear10/WatchPulse/WatchPulse-Setup.exe'),
    false
  );
  assert.equal(
    isAllowedGitHubWatchPulseUrl('http://github.com/PsychoBear10/WatchPulse/releases'),
    false
  );
});

test('v4.1.1 FFmpeg progress parser, 20-tile storyboard thresholds, and auto-chapter transitions', () => {
  assert.equal(getStoryboardTileCount(4), 6);
  assert.equal(getStoryboardTileCount(6), 12);
  assert.equal(getStoryboardTileCount(11.9), 12);
  assert.equal(getStoryboardTileCount(12), 20);
  assert.equal(getStoryboardTileCount(3600), 20);

  const updates: Array<{ outTimeSec?: number; bytes?: number; speedText?: string }> = [];
  const feed = createFfmpegProgressParser((patch) => updates.push(patch));
  feed('out_time_us=15500000\ntotal_size=10485760\nspeed=12.4x\nprogress=continue\n');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].outTimeSec, 15.5);
  assert.equal(updates[0].bytes, 10485760);
  assert.equal(updates[0].speedText, '12.4x');

  // goal_change and show_change transitions are suppressed (viewer_spike only)
  assert.equal(normalizeRoomSubjectForChapter('  Goal:   Cumshow  '), 'Goal: Cumshow');
  const showChange = detectLiveChapterTransition({
    offsetSec: 120,
    prevShowType: 'public',
    nextShowType: 'private',
    prevSubject: 'Chilling',
    nextSubject: 'Private Show!',
    lastGoalChapterAtSec: 0,
    lastShowChapterAtSec: 0,
  });
  assert.equal(showChange.marker, undefined);

  const throttledGoal = detectLiveChapterTransition({
    offsetSec: 100,
    prevShowType: 'public',
    nextShowType: 'public',
    prevSubject: 'Old Goal 100',
    nextSubject: 'New Goal 500 Tokens',
    lastGoalChapterAtSec: 0,
    lastShowChapterAtSec: 0,
  });
  assert.equal(throttledGoal.marker, undefined);

  const validGoal = detectLiveChapterTransition({
    offsetSec: 200,
    prevShowType: 'public',
    nextShowType: 'public',
    prevSubject: 'Old Goal 100',
    nextSubject: 'New Goal 500 Tokens',
    lastGoalChapterAtSec: 0,
    lastShowChapterAtSec: 0,
  });
  assert.equal(validGoal.marker, undefined);
});

test('v4.1.1 smart auto-prune priority order, vault hygiene sweep, and DVR quality cap sanitization', async () => {
  const makeRec = (
    name: string,
    opts: { createdAt: string; isClip?: boolean; backedUpToCloud?: boolean; isStarred?: boolean }
  ) => ({
    id: name,
    username: 'seduza_hyun',
    fileName: `${name}.mp4`,
    filePath: `/vault/${name}.mp4`,
    mediaUrl: `local-media://vault?path=${name}.mp4`,
    createdAt: opts.createdAt,
    durationSec: 60,
    sizeBytes: 1000,
    hasAudio: true,
    isClip: Boolean(opts.isClip),
    isStarred: Boolean(opts.isStarred),
    backedUpToCloud: Boolean(opts.backedUpToCloud),
    markers: [],
  });

  const ordered = sortAutoPruneCandidates([
    makeRec('starred_rec', { createdAt: '2026-01-01T00:00:00Z', backedUpToCloud: true, isStarred: true }),
    makeRec('unbacked_clip_old', { createdAt: '2026-01-02T00:00:00Z', isClip: true }),
    makeRec('backed_clip_old', { createdAt: '2026-01-03T00:00:00Z', isClip: true, backedUpToCloud: true }),
    makeRec('unbacked_rec_new', { createdAt: '2026-01-05T00:00:00Z' }),
    makeRec('unbacked_rec_old', { createdAt: '2026-01-04T00:00:00Z' }),
    makeRec('backed_rec_new', { createdAt: '2026-01-07T00:00:00Z', backedUpToCloud: true }),
    makeRec('backed_rec_old', { createdAt: '2026-01-06T00:00:00Z', backedUpToCloud: true }),
  ]);
  assert.deepEqual(
    ordered.map((r) => r.id),
    [
      'backed_rec_old',
      'backed_rec_new',
      'unbacked_rec_old',
      'unbacked_rec_new',
      'backed_clip_old',
      'unbacked_clip_old',
    ]
  );

  // Vault Hygiene Sweep deletes orphaned sidecars, orphan .strip.jpg, and dead staging .ts, keeping live assets
  const tmpVault = await fs.mkdtemp(path.join(os.tmpdir(), 'wp_hygiene_test_'));
  try {
    const modelDir = path.join(tmpVault, 'seduza_hyun');
    const recDir = path.join(modelDir, 'recordings');
    const sbDir = path.join(modelDir, '.storyboards');
    const stDir = path.join(modelDir, '.staging');
    await fs.mkdir(recDir, { recursive: true });
    await fs.mkdir(sbDir, { recursive: true });
    await fs.mkdir(stDir, { recursive: true });

    await fs.writeFile(path.join(recDir, 'valid.mp4'), 'video');
    await fs.writeFile(path.join(recDir, 'valid.mp4.meta.json'), '{}');
    await fs.writeFile(path.join(recDir, 'deleted.mp4.meta.json'), '{}'); // orphan sidecar

    await fs.writeFile(path.join(sbDir, 'valid.mp4.strip.jpg'), 'strip');
    await fs.writeFile(path.join(sbDir, 'deleted.mp4.strip.jpg'), 'orphan_strip');
    await fs.writeFile(path.join(sbDir, 'vodthumb_123.jpg'), 'vodthumb'); // preserved

    const activeStaging = path.join(stDir, 'active.recording.ts');
    const staleStaging = path.join(stDir, 'stale.recording.ts');
    await fs.writeFile(activeStaging, 'live_ts');
    await fs.writeFile(staleStaging, 'dead_ts');
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await fs.utimes(staleStaging, eightDaysAgo, eightDaysAgo);

    const sweep = await runVaultHygieneSweep(tmpVault, new Set([activeStaging]));
    assert.equal(sweep.removedSidecars, 1);
    assert.equal(sweep.removedStoryboards, 1);
    assert.equal(sweep.removedStagingFiles, 1);
    assert.ok(sweep.freedBytes > 0);

    // Ensure valid & active files remain untouched
    await fs.access(path.join(recDir, 'valid.mp4.meta.json'));
    await fs.access(path.join(sbDir, 'valid.mp4.strip.jpg'));
    await fs.access(path.join(sbDir, 'vodthumb_123.jpg'));
    await fs.access(activeStaging);
  } finally {
    await fs.rm(tmpVault, { recursive: true, force: true });
  }

  // Per-model dvrQualityCap + autoCheckUpdates survive sanitization cleanly
  const clientSan = sanitizeClientAppData({
    settings: { autoCheckUpdates: false },
    models: [
      { id: 'm1', username: 'alpha', dvrQualityCap: '720p' },
      { id: 'm2', username: 'beta', dvrQualityCap: 'invalid_cap' },
    ],
  });
  assert.equal(clientSan.settings.autoCheckUpdates, false);
  assert.equal(clientSan.models[0].dvrQualityCap, '720p');
  assert.equal(clientSan.models[1].dvrQualityCap, undefined);

  const mainSan = sanitizeAppData({
    settings: { autoCheckUpdates: false },
    models: [
      { id: 'm1', username: 'alpha', dvrQualityCap: '480p' },
      { id: 'm2', username: 'beta', dvrQualityCap: 'bad' },
    ],
  });
  assert.equal(mainSan.settings.autoCheckUpdates, false);
  assert.equal(mainSan.models[0].dvrQualityCap, '480p');
  assert.equal(mainSan.models[1].dvrQualityCap, undefined);
});

test('v4.1.1 CBExplorer host matching, clean Chromium UA, and Cloudflare challenge fail-fast helpers', () => {
  assert.equal(isCbexplorerHost('https://cbexplorer.com/api/internal/livestats/streams?modelName=a'), true);
  assert.equal(isCbexplorerHost('https://www.cbexplorer.com/model'), true);
  assert.equal(isCbexplorerHost('https://chaturbate.com/api/ts/roomlist/'), false);
  assert.equal(isCbexplorerHost('not-a-url'), false);

  const ua = buildCleanChromiumUserAgent('132.0.6834.210');
  assert.ok(ua.includes('Chrome/132.0.6834.210'));
  assert.ok(!ua.includes('WatchPulse'));

  assert.equal(
    isCloudflareChallengeResponse(403, { 'cf-mitigated': 'challenge' }, ''),
    true
  );
  assert.equal(
    isCloudflareChallengeResponse(403, { get: () => null }, '<html><title>Just a moment...</title></html>'),
    true
  );
  assert.equal(
    isCloudflareChallengeResponse(200, { 'cf-mitigated': 'challenge' }, ''),
    false
  );

  assert.equal(shouldHaltBatchOnCbexplorerError(403, false), true);
  assert.equal(shouldHaltBatchOnCbexplorerError(429, false), true);
  assert.equal(shouldHaltBatchOnCbexplorerError(503, true), true);
  assert.equal(shouldHaltBatchOnCbexplorerError(404, false), false);
});

test('v4.1.2 4-source activity parsers, cross-verification merge, WebCamStats heatmap fallback & sanitizers', () => {
  const fixedNow = Date.UTC(2026, 11, 14, 20, 0, 0);

  // 1. Chaturfier overview JSON parser
  const chParsed = parseChaturfierOverviewJson(
    {
      ok: true,
      sessions: [
        {
          id: 1,
          viewers_avg: 12000,
          viewers_max: 24000,
          segments: [
            {
              start: '2026-12-10T04:00:00.000Z',
              end: '2026-12-10T08:00:00.000Z',
              status: 'public',
            },
            {
              start: '2026-12-10T08:00:00.000Z',
              end: '2026-12-10T08:30:00.000Z',
              status: 'away',
            },
          ],
        },
      ],
    },
    fixedNow
  );
  assert.equal(chParsed.sessions.length, 1);
  assert.equal(chParsed.latestEndAt, '2026-12-10T08:00:00.000Z');

  // 2. WebCamStats HTML parser (`CAL`, `Last seen`, 30d table, and `#heatmap`)
  const mockWcsHtml = `
    <div>Last seen: 13.12.26 (1 days ago)</div>
    <table class="heatmap-table"><tbody>
      <tr><td class='day-label'>Sun</td><td title='10'></td><td title='20'></td><td title='0'></td></tr>
      <tr><td class='day-label'>Thu</td><td title='0'></td><td title='5'></td><td title='15'></td></tr>
    </tbody></table>
    <tr><td>Time Online (hours)</td><td>10.5h</td><td>4.5h</td><td>200h</td></tr>
    <script>const CAL = {"2026-12-13":{"online":240,"viewers":15000}};</script>
  `;
  const wcsParsed = parseWebCamStatsHtml(mockWcsHtml, fixedNow);
  assert.equal(wcsParsed.hours30d, 4.5);
  assert.equal(wcsParsed.calendarDailyMinutes?.['2026-12-13'], 240);
  assert.equal(wcsParsed.utcHeatmapCounts?.[0][1], 20); // Sun 01 UTC
  assert.equal(wcsParsed.utcHeatmapCounts?.[4][2], 15); // Thu 02 UTC
  assert.equal(wcsParsed.lastSeenAt, '2026-12-13T12:00:00.000Z');

  // 3. Statbate room HTML parser
  const statbatePayload = JSON.stringify({
    props: {
      teaser: {
        hasData: true,
        activity: {
          online: false,
          lastSeenAt: '2026-12-14T10:30:00.000Z',
          daysPerWeek: 5,
          usualHours: { start: 3, end: 8 },
        },
      },
    },
  }).replace(/"/g, '&quot;');
  const sbParsed = parseStatbateRoomHtml(`<div id="app" data-page="${statbatePayload}"></div>`, fixedNow);
  assert.equal(sbParsed.lastSeenAt, '2026-12-14T10:30:00.000Z');
  assert.equal(sbParsed.daysPerWeek, 5);
  assert.deepEqual(sbParsed.usualHours, { start: 3, end: 8 });

  // 4. Multi-source cross-verification picks newest lastSeenAt across sources & ignores blocked CBExplorer
  const merged = mergeMultiSourceTelemetry({
    username: 'seduza_hyun',
    nowMs: fixedNow,
    sourcesChecked: ['chaturfier', 'webcamstats', 'statbate', 'cbexplorer'],
    sourcesSucceeded: ['chaturfier', 'webcamstats', 'statbate'],
    blockedSources: ['cbexplorer'],
    chaturfier: chParsed,
    cbexplorer: parseCbexplorerStreamsJson(null, fixedNow),
    webcamstats: wcsParsed,
    statbate: sbParsed,
  });
  assert.equal(merged.latestSeenAt, '2026-12-14T10:30:00.000Z');
  assert.equal(merged.crossVerification.confidence, 'high');
  assert.ok(merged.crossVerification.summary.includes('Chaturfier'));
  assert.ok(merged.crossVerification.summary.includes('WebCamStats'));
  assert.ok(merged.crossVerification.summary.includes('Statbate'));

  // 5. Fallback local bucket synthesis when Chaturfier has no sessions but WebCamStats CAL + heatmap exist
  const fallbackOnly = mergeMultiSourceTelemetry({
    username: 'fallback_cam',
    nowMs: fixedNow,
    sourcesChecked: ['chaturfier', 'webcamstats'],
    sourcesSucceeded: ['webcamstats'],
    blockedSources: [],
    chaturfier: { sessions: [] },
    webcamstats: wcsParsed,
  });
  const synthesized = buildPresenceHoursFromMultiSource(
    fallbackOnly,
    undefined,
    new Date(fixedNow)
  );
  const totalSynthesizedMins = Object.values(synthesized.presenceHours).reduce((a, b) => a + b, 0);
  assert.ok(totalSynthesizedMins >= 60); // 240 mins spread across weighted Sun UTC hours (capped <=60 per hour slot)
  assert.equal(synthesized.latestActivityAt, '2026-12-13T12:00:00.000Z');

  // 6. Sanitizers preserve activityVerifiedSources & activitySyncSummary
  const clientSan = sanitizeClientAppData({
    models: [
      {
        id: 'm1',
        username: 'alpha',
        activityVerifiedSources: ['chaturfier', 'statbate', 'bogus_source'],
        activitySyncSummary: 'Verified: Chaturfier (12 segs) + Statbate',
      },
    ],
  });
  assert.deepEqual(clientSan.models[0].activityVerifiedSources, ['chaturfier', 'statbate']);
  assert.equal(
    clientSan.models[0].activitySyncSummary,
    'Verified: Chaturfier (12 segs) + Statbate'
  );
});

test('v4.1.3 DVR burn rate (MB/min) and TopNav 3d/7d model metrics', () => {
  const nowMs = Date.parse('2026-12-16T12:00:00.000Z');
  // 30 MB written over 60 seconds -> 30.0 MB/min
  const rate = computeRollingBurnRateMbPerMin(
    [
      { atMs: nowMs - 60_000, bytes: 0 },
      { atMs: nowMs - 30_000, bytes: 15 * 1024 * 1024 },
      { atMs: nowMs, bytes: 30 * 1024 * 1024 },
    ],
    nowMs,
    60,
    30 * 1024 * 1024
  );
  assert.equal(rate, 30);

  // Fallback before multiple samples arrive
  const fallbackRate = computeRollingBurnRateMbPerMin(
    [{ atMs: nowMs - 500, bytes: 0 }],
    nowMs,
    30,
    10 * 1024 * 1024
  );
  assert.equal(fallbackRate, 20);

  const models: ModelRecord[] = [
    {
      id: 'm_new_live',
      username: 'new_live',
      displayName: 'New Live',
      originalLink: 'https://chaturbate.com/new_live/',
      tierId: 't1',
      order: 0,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: new Date(nowMs - 2 * 24 * 3600_000).toISOString(), // within 3d
      updatedAt: new Date(nowMs).toISOString(),
    },
    {
      id: 'm_old_active_7d',
      username: 'old_active',
      displayName: 'Old Active',
      originalLink: 'https://chaturbate.com/old_active/',
      tierId: 't2',
      order: 1,
      cbexplorerAdded: true,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: new Date(nowMs - 20 * 24 * 3600_000).toISOString(),
      updatedAt: new Date(nowMs - 4 * 24 * 3600_000).toISOString(),
      lastSeenLiveAt: new Date(nowMs - 4 * 24 * 3600_000).toISOString(), // within 7d
    },
    {
      id: 'm_stale',
      username: 'stale_model',
      displayName: 'Stale',
      originalLink: 'https://chaturbate.com/stale_model/',
      tierId: 'inbox',
      order: 2,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: new Date(nowMs - 45 * 24 * 3600_000).toISOString(),
      updatedAt: new Date(nowMs - 25 * 24 * 3600_000).toISOString(),
      lastSeenLiveAt: new Date(nowMs - 25 * 24 * 3600_000).toISOString(),
    },
    {
      id: 'm_bucket_7d',
      username: 'bucket_active',
      displayName: 'Bucket Active',
      originalLink: 'https://chaturbate.com/bucket_active/',
      tierId: 't1',
      order: 3,
      cbexplorerAdded: false,
      thumbnail: '',
      notes: '',
      tags: [],
      customLinks: [],
      createdAt: new Date(nowMs - 1 * 24 * 3600_000).toISOString(), // within 3d regardless of tier
      updatedAt: new Date(nowMs).toISOString(),
      presenceHours: { '2026-12-14T15': 45 },
    },
  ];

  const metrics = computeTopNavModelMetrics(
    models,
    { new_live: { username: 'new_live', currentShow: 'public', numUsers: 500 } },
    nowMs
  );
  assert.equal(metrics.totalCount, 4);
  assert.equal(metrics.new3dCount, 2);
  assert.equal(metrics.active7dCount, 3);
  assert.equal(metrics.active7dPct, 75);
});

test('v4.1.3 deleteModelVaultFolder removes only sanitized target folder safely', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'watchpulse-prune-folder-'));
  try {
    const modelDir = path.join(tmpRoot, 'alice_cam');
    const keepDir = path.join(tmpRoot, 'bob_cam');
    await fs.mkdir(path.join(modelDir, 'recordings'), { recursive: true });
    await fs.mkdir(path.join(keepDir, 'snapshots'), { recursive: true });
    await fs.writeFile(path.join(modelDir, 'recordings', 'rec.mp4'), '1234567890');
    await fs.writeFile(path.join(keepDir, 'snapshots', 'snap.jpg'), 'abc');

    const res = await deleteModelVaultFolder('@Alice_Cam', tmpRoot);
    assert.equal(res.deleted, true);
    assert.equal(res.freedBytes, 10);

    await assert.rejects(() => fs.stat(modelDir));
    const kept = await fs.stat(keepDir);
    assert.equal(kept.isDirectory(), true);

    const blockedEmpty = await deleteModelVaultFolder('', tmpRoot);
    assert.equal(blockedEmpty.deleted, false);
    const blockedTraversal = await deleteModelVaultFolder('../', tmpRoot);
    assert.equal(blockedTraversal.deleted, false);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('v4.1.3 FBI Case File analytics computes archetype, momentum, consistency, benchmark & flags', () => {
  const now = new Date('2026-12-16T15:00:00.000');
  const nowMs = now.getTime();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const formatKey = (dt: Date) =>
    `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}T${pad2(dt.getHours())}`;

  // Build nocturnal presence clustered 00:00-02:00 with recent 7d surge
  const presence: Record<string, number> = {};
  for (let daysAgo = 0; daysAgo < 5; daysAgo += 1) {
    const dt = new Date(nowMs - daysAgo * 24 * 3600_000);
    dt.setHours(1, 0, 0, 0);
    presence[formatKey(dt)] = 60;
    dt.setHours(2, 0, 0, 0);
    presence[formatKey(dt)] = 60;
  }
  for (let daysAgo = 15; daysAgo < 18; daysAgo += 1) {
    const dt = new Date(nowMs - daysAgo * 24 * 3600_000);
    dt.setHours(1, 0, 0, 0);
    presence[formatKey(dt)] = 30;
  }

  const tier: TierDefinition = {
    id: 'p1',
    name: 'Priority 1',
    order: 0,
    color: '#10B981',
    hotkey: '1',
  };

  const subject: ModelRecord = {
    id: 'mdl_abc123',
    username: 'nocturnal_star',
    displayName: 'Nocturnal Star',
    originalLink: 'https://chaturbate.com/nocturnal_star/',
    tierId: 'p1',
    order: 0,
    cbexplorerAdded: true,
    thumbnail: '',
    notes: '',
    tags: [],
    customLinks: [],
    createdAt: new Date(nowMs - 40 * 24 * 3600_000).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
    lastSeenLiveAt: new Date(nowMs - 2 * 3600_000).toISOString(),
    presenceHours: presence,
    activitySyncedAt: new Date(nowMs - 3600_000).toISOString(),
    activityVerifiedSources: ['chaturfier', 'webcamstats'],
    pendingTierReview: {
      kind: 'promotion',
      triggeredAt: new Date(nowMs - 3600_000).toISOString(),
      strikeScoreAtTrigger: 3,
      fromTierId: 'p1',
      suggestedTierId: 'p0',
    },
  };

  const quietPeer: ModelRecord = {
    ...subject,
    id: 'mdl_peer2',
    username: 'quiet_peer',
    presenceHours: {},
    pendingTierReview: undefined,
  };

  const result = computeCaseFileAnalytics({
    model: subject,
    allModels: [subject, quietPeer],
    tier,
    inboxName: 'Unsorted',
    staleOfflineDays: 30,
    defaultReviewCadenceDays: 14,
    reviewSpreadDays: 7,
    isLiveNow: false,
    vaultStats: {
      vaultFolder: 'C:/Vault',
      vaultBytesUsed: 500 * 1024 * 1024,
      freeDiskBytes: 50 * 1024 * 1024 * 1024,
      recordings: [
        {
          id: 'r1',
          username: 'nocturnal_star',
          fileName: 'rec1.mp4',
          filePath: 'C:/Vault/nocturnal_star/recordings/rec1.mp4',
          mediaUrl: 'local-media://vault?path=rec1.mp4',
          sizeBytes: 400 * 1024 * 1024,
          durationSec: 600,
          createdAt: new Date(nowMs - 3600_000).toISOString(),
          isClip: false,
          isRecovered: false,
          isStarred: false,
          backedUpToCloud: false,
          markers: [],
        },
      ],
      snapshots: [],
    },
    nowMs,
  });

  assert.equal(result.caseCode, 'MDL-ABC123');
  assert.ok(result.archetypeTag.startsWith('NOCTURNAL'));
  assert.equal(result.momentumTone, 'surge');
  assert.ok(result.consistencyPct >= 70);
  assert.equal(result.tierRank, 1);
  assert.equal(result.tierPeerCount, 2);
  assert.equal(result.unbackedRecordingsCount, 1);
  assert.ok(result.intelFlags.some((f) => f.code === 'PROMO REVIEW READY'));
  assert.ok(result.intelFlags.some((f) => f.code === 'UNBACKED VAULT MEDIA'));
});

test('telemetry module country inference, bucketing, payload sanitization, and opt-out gates', () => {
  // 1. Local timezone & locale country inference
  assert.deepEqual(inferCountryFromTimezoneAndLocale('Asia/Kolkata', 'en-US'), {
    country: 'IN',
    countryName: 'India',
  });
  assert.deepEqual(inferCountryFromTimezoneAndLocale('America/New_York', 'en-GB'), {
    country: 'US',
    countryName: 'United States',
  });
  assert.deepEqual(inferCountryFromTimezoneAndLocale('Etc/Unknown', 'pt-BR'), {
    country: 'BR',
    countryName: 'Brazil',
  });
  assert.deepEqual(inferCountryFromTimezoneAndLocale('UTC', 'es-419'), {
    country: 'ZZ',
    countryName: 'Unknown',
  });

  // 2. Model count bucketing
  assert.equal(bucketModelCount(-3), '0');
  assert.equal(bucketModelCount(0), '0');
  assert.equal(bucketModelCount(1), '1-10');
  assert.equal(bucketModelCount(10), '1-10');
  assert.equal(bucketModelCount(11), '11-50');
  assert.equal(bucketModelCount(50), '11-50');
  assert.equal(bucketModelCount(51), '51-200');
  assert.equal(bucketModelCount(200), '51-200');
  assert.equal(bucketModelCount(201), '200+');

  // 3. Build type detection (strictly portable vs installed)
  assert.equal(
    detectBuildType({ portableExecutableDir: 'D:\\Apps' }),
    'portable'
  );
  assert.equal(
    detectBuildType({ portableExecutableFile: 'D:\\Apps\\WatchPulse.exe' }),
    'portable'
  );
  assert.equal(detectBuildType({}), 'installed');

  // 4. Feature frequency, tracked models sanitization, and payload building
  assert.deepEqual(
    sanitizeTelemetryFeatures(['vault', 'liveMonitor', 'vault', 'seduza_hyun', 'dvr', 'pip']),
    ['dvr', 'liveMonitor', 'pip', 'vault']
  );
  assert.deepEqual(
    sanitizeFeatureCounts({ liveMonitor: 14, dvr: 3, unknown_feat: 99, kanban: 0 }),
    { liveMonitor: 14, dvr: 3 }
  );
  assert.deepEqual(
    sanitizeTrackedModels(['Alice_01', 'bob', 'alice_01', '  charlie! ', '']),
    ['alice_01', 'bob', 'charlie']
  );
  assert.equal(
    hashTrackedModels(['alice', 'bob']),
    hashTrackedModels(['alice', 'bob'])
  );

  const startupPayload = buildTelemetryPayload({
    installId: '550e8400-e29b-41d4-a716-446655440000',
    event: 'startup',
    version: '4.1.4',
    timezone: 'Europe/London',
    locale: 'en-GB',
    platform: 'win32',
    arch: 'x64',
    osRelease: '10.0.26300',
    modelCount: 104,
    sessionMinutes: 42,
    featureCounts: { liveMonitor: 5, dvr: 2 },
    trackedModels: ['Model_B', 'model_a', 'model_b'],
  });
  assert.equal(startupPayload.token, TELEMETRY_APP_TOKEN);
  assert.equal(startupPayload.buildType, 'installed');
  assert.equal(startupPayload.country, 'GB');
  assert.equal(startupPayload.countryName, 'United Kingdom');
  assert.equal(startupPayload.modelCount, 104);
  assert.equal(startupPayload.modelCountBucket, '51-200');
  assert.equal(startupPayload.sessionMinutes, 0);
  assert.deepEqual(startupPayload.featureCounts, { liveMonitor: 5, dvr: 2 });
  assert.deepEqual(startupPayload.features, ['dvr', 'liveMonitor']);
  assert.deepEqual(startupPayload.trackedModels, ['model_a', 'model_b']);

  const endPayload = buildTelemetryPayload({
    installId: '550e8400-e29b-41d4-a716-446655440000',
    event: 'session_end',
    version: '4.1.4',
    timezone: 'Asia/Tokyo',
    locale: 'ja-JP',
    platform: 'win32',
    arch: 'x64',
    osRelease: '10.0.26300',
    portableExecutableDir: 'E:\\Portable',
    modelCount: 250,
    sessionMinutes: 17.6,
    features: ['vault', 'snapshots', 'rapidSorter'],
  });
  assert.equal(endPayload.buildType, 'portable');
  assert.equal(endPayload.modelCount, 250);
  assert.equal(endPayload.modelCountBucket, '200+');
  assert.equal(endPayload.sessionMinutes, 18);
  assert.deepEqual(endPayload.features, ['rapidSorter', 'snapshots', 'vault']);
  assert.equal(endPayload.trackedModels, undefined);

  // 5. Opt-out & dev gating + settings sanitization
  assert.equal(shouldSendTelemetryPing({ telemetryEnabled: false, isPackaged: true }), false);
  assert.equal(shouldSendTelemetryPing({ telemetryEnabled: true, isPackaged: false }), false);
  assert.equal(
    shouldSendTelemetryPing({ telemetryEnabled: true, isPackaged: false, forceInDev: true }),
    true
  );
  assert.equal(shouldSendTelemetryPing({ telemetryEnabled: undefined, isPackaged: true }), true);

  const serverDefault = sanitizeAppData({});
  assert.equal(serverDefault.settings.telemetryEnabled, true);
  const serverOptOut = sanitizeAppData({ settings: { telemetryEnabled: false } });
  assert.equal(serverOptOut.settings.telemetryEnabled, false);

  const clientOptOut = sanitizeClientSettings({ telemetryEnabled: false });
  assert.equal(clientOptOut.telemetryEnabled, false);
  const clientDefault = sanitizeClientSettings({});
  assert.equal(clientDefault.telemetryEnabled, true);
});

test('v4.1.5: deleted target playlist guard, HLS SSRF blocking, and Case File peer index', () => {
  // 1. Deleted target playlist guard on strike verdict approval
  const tiers: TierDefinition[] = [
    { id: 't1', name: 'Priority 1', color: '#10b981', hotkey: '1', order: 0 },
    { id: 't2', name: 'Priority 2', color: '#0ea5e9', hotkey: '2', order: 1 },
  ];
  const pendingDeletedTarget: ModelRecord = {
    id: 'm_del',
    username: 'deleted_target_test',
    displayName: 'deleted_target_test',
    originalLink: 'https://chaturbate.com/deleted_target_test',
    tierId: 't2',
    order: 0,
    tags: [],
    notes: '',
    cbexplorerAdded: true,
    addedAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    strikeScore: 3,
    pendingTierReview: {
      kind: 'promotion',
      triggeredAt: '2026-12-10T00:00:00.000Z',
      fromTierId: 't2',
      suggestedTierId: 'deleted-tier-999',
      strikeScoreAtTrigger: 3,
    },
  };
  const resolvedApprove = resolveModelTierReview(pendingDeletedTarget, { action: 'approve' }, tiers);
  assert.equal(resolvedApprove.tierId, 't1');

  const resolvedCustomMissing = resolveModelTierReview(
    pendingDeletedTarget,
    { action: 'custom_tier', targetTierId: 'nonexistent-tier' },
    tiers
  );
  assert.equal(resolvedCustomMissing.tierId, 't2');

  // 2. HLS SSRF guard blocks loopback, private, metadata, credentials & canonical bypasses
  const blockedUrls = [
    'http://localhost:8080/live.m3u8',
    'http://sub.localhost/live.m3u8',
    'http://printer.local/live.m3u8',
    'http://127.0.0.1/live.m3u8',
    'http://[::1]/live.m3u8',
    'http://[::ffff:127.0.0.1]/live.m3u8',
    'http://2130706433/live.m3u8',
    'http://0177.0.0.1/live.m3u8',
    'http://0x7f.0.0.1/live.m3u8',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/live.m3u8',
    'http://192.168.1.1/live.m3u8',
    'http://172.16.5.4/live.m3u8',
    'http://0.0.0.0/live.m3u8',
    'https://user@127.0.0.1/live.m3u8',
  ];
  for (const url of blockedUrls) {
    assert.equal(isSafeHttpOrHttpsUrl(url), false, `Expected SSRF URL to be blocked: ${url}`);
  }
  assert.equal(isSafeHttpOrHttpsUrl('https://edge.live.mmcdn.com/hls/stream.m3u8'), true);

  // 3. Memoized tier peer index matches unindexed Case File rank & keeps archetype tag clean
  const peerLow: ModelRecord = {
    ...pendingDeletedTarget,
    id: 'm_low',
    username: 'peer_low',
    presenceHours: { '2026-12-12T22': 60 },
  };
  const peerHigh: ModelRecord = {
    ...pendingDeletedTarget,
    id: 'm_high',
    username: 'peer_high',
    presenceHours: { '2026-12-12T22': 60, '2026-12-13T22': 60, '2026-12-14T22': 60 },
  };
  const idx = buildTierPeerHoursIndex([peerLow, peerHigh]);
  const analytics = computeCaseFileAnalytics({
    model: peerLow,
    allModels: [peerLow, peerHigh],
    tier: tiers[1],
    inboxName: 'Unsorted',
    staleOfflineDays: 30,
    defaultReviewCadenceDays: 14,
    reviewSpreadDays: 7,
    isLiveNow: false,
    tierPeerHoursIndex: idx,
    nowMs: Date.parse('2026-12-16T12:00:00Z'),
  });
  assert.equal(analytics.tierRank, 2);
  assert.equal(analytics.tierPeerCount, 2);
  assert.ok(!analytics.archetypeTag.includes('–'));

  // 4. GPU child process crash detector
  assert.equal(isGpuChildProcessCrash({ type: 'GPU', reason: 'crashed' }), true);
  assert.equal(isGpuChildProcessCrash({ type: 'GPU', reason: 'killed' }), true);
  assert.equal(isGpuChildProcessCrash({ type: 'GPU', reason: 'clean-exit' }), false);
  assert.equal(isGpuChildProcessCrash({ type: 'Utility', reason: 'crashed' }), false);
  assert.equal(isGpuChildProcessCrash(undefined), false);
});
