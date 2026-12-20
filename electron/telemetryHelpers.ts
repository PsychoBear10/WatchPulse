import * as crypto from 'node:crypto';

export const TELEMETRY_ENDPOINT_URL =
  'https://script.google.com/macros/s/AKfycbxLHkOc9axmpeYTDIRu-4y2PQYXRevGD69K2eOxQbsQLZb9Wnhsvo7sFtl-LeyyiqB50A/exec';

export const TELEMETRY_APP_TOKEN = 'watchpulse-v1';

export type TelemetryEventType = 'startup' | 'heartbeat' | 'session_end';
export type TelemetryBuildType = 'portable' | 'installed';
export type ModelCountBucket = '0' | '1-10' | '11-50' | '51-200' | '200+';

export const TELEMETRY_FEATURE_IDS = [
  'home',
  'liveMonitor',
  'rapidSorter',
  'kanban',
  'dataGrid',
  'vault',
  'dvr',
  'snapshots',
  'pip',
] as const;

export type TelemetryFeatureId = (typeof TELEMETRY_FEATURE_IDS)[number];
export type FeatureUsageCounts = Partial<Record<TelemetryFeatureId, number>>;

const ALLOWED_FEATURE_SET = new Set<string>(TELEMETRY_FEATURE_IDS);
const MAX_TRACKED_MODELS = 2000;

export interface TelemetryPayload {
  token: string;
  installId: string;
  event: TelemetryEventType;
  version: string;
  timezone: string;
  locale: string;
  country: string;
  countryName: string;
  platform: string;
  arch: string;
  osRelease: string;
  buildType: TelemetryBuildType;
  modelCount: number;
  modelCountBucket: ModelCountBucket;
  sessionMinutes: number;
  featureCounts: FeatureUsageCounts;
  features: TelemetryFeatureId[];
  snapshotMode: 'throttled';
  trackedModels?: string[];
}

export interface BuildTelemetryPayloadInput {
  installId: string;
  event: TelemetryEventType;
  version: string;
  timezone?: string;
  locale?: string;
  platform: string;
  arch: string;
  osRelease: string;
  portableExecutableDir?: string;
  portableExecutableFile?: string;
  modelCount: number;
  sessionMinutes: number;
  featureCounts?: Record<string, number>;
  features?: Iterable<string>;
  trackedModels?: Iterable<string>;
}

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  // North America
  'america/new_york': 'US',
  'america/chicago': 'US',
  'america/denver': 'US',
  'america/los_angeles': 'US',
  'america/phoenix': 'US',
  'america/anchorage': 'US',
  'america/detroit': 'US',
  'america/indiana/indianapolis': 'US',
  'pacific/honolulu': 'US',
  'us/eastern': 'US',
  'us/central': 'US',
  'us/mountain': 'US',
  'us/pacific': 'US',
  'america/toronto': 'CA',
  'america/vancouver': 'CA',
  'america/edmonton': 'CA',
  'america/winnipeg': 'CA',
  'america/halifax': 'CA',
  'america/st_johns': 'CA',
  'canada/eastern': 'CA',
  'canada/pacific': 'CA',
  'america/mexico_city': 'MX',
  'america/monterrey': 'MX',
  'america/tijuana': 'MX',
  // South America
  'america/sao_paulo': 'BR',
  'america/fortaleza': 'BR',
  'america/argentina/buenos_aires': 'AR',
  'america/buenos_aires': 'AR',
  'america/bogota': 'CO',
  'america/lima': 'PE',
  'america/santiago': 'CL',
  'america/caracas': 'VE',
  // Europe
  'europe/london': 'GB',
  'europe/dublin': 'IE',
  'europe/berlin': 'DE',
  'europe/munich': 'DE',
  'europe/paris': 'FR',
  'europe/madrid': 'ES',
  'europe/rome': 'IT',
  'europe/amsterdam': 'NL',
  'europe/brussels': 'BE',
  'europe/zurich': 'CH',
  'europe/vienna': 'AT',
  'europe/lisbon': 'PT',
  'europe/stockholm': 'SE',
  'europe/oslo': 'NO',
  'europe/copenhagen': 'DK',
  'europe/helsinki': 'FI',
  'europe/warsaw': 'PL',
  'europe/prague': 'CZ',
  'europe/budapest': 'HU',
  'europe/bucharest': 'RO',
  'europe/athens': 'GR',
  'europe/sofia': 'BG',
  'europe/belgrade': 'RS',
  'europe/zagreb': 'HR',
  'europe/kyiv': 'UA',
  'europe/kiev': 'UA',
  'europe/moscow': 'RU',
  'europe/istanbul': 'TR',
  'asia/istanbul': 'TR',
  // Asia / Middle East
  'asia/kolkata': 'IN',
  'asia/calcutta': 'IN',
  'asia/tokyo': 'JP',
  'asia/seoul': 'KR',
  'asia/shanghai': 'CN',
  'asia/chongqing': 'CN',
  'asia/hong_kong': 'HK',
  'asia/taipei': 'TW',
  'asia/singapore': 'SG',
  'asia/kuala_lumpur': 'MY',
  'asia/bangkok': 'TH',
  'asia/ho_chi_minh': 'VN',
  'asia/saigon': 'VN',
  'asia/jakarta': 'ID',
  'asia/manila': 'PH',
  'asia/karachi': 'PK',
  'asia/dhaka': 'BD',
  'asia/colombo': 'LK',
  'asia/kathmandu': 'NP',
  'asia/dubai': 'AE',
  'asia/riyadh': 'SA',
  'asia/jerusalem': 'IL',
  'asia/tel_aviv': 'IL',
  // Oceania & Africa
  'australia/sydney': 'AU',
  'australia/melbourne': 'AU',
  'australia/brisbane': 'AU',
  'australia/perth': 'AU',
  'australia/adelaide': 'AU',
  'pacific/auckland': 'NZ',
  'africa/johannesburg': 'ZA',
  'africa/cairo': 'EG',
  'africa/lagos': 'NG',
  'africa/nairobi': 'KE',
};

const FALLBACK_COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  CA: 'Canada',
  MX: 'Mexico',
  BR: 'Brazil',
  AR: 'Argentina',
  CO: 'Colombia',
  PE: 'Peru',
  CL: 'Chile',
  VE: 'Venezuela',
  GB: 'United Kingdom',
  IE: 'Ireland',
  DE: 'Germany',
  FR: 'France',
  ES: 'Spain',
  IT: 'Italy',
  NL: 'Netherlands',
  BE: 'Belgium',
  CH: 'Switzerland',
  AT: 'Austria',
  PT: 'Portugal',
  SE: 'Sweden',
  NO: 'Norway',
  DK: 'Denmark',
  FI: 'Finland',
  PL: 'Poland',
  CZ: 'Czechia',
  HU: 'Hungary',
  RO: 'Romania',
  GR: 'Greece',
  BG: 'Bulgaria',
  RS: 'Serbia',
  HR: 'Croatia',
  UA: 'Ukraine',
  RU: 'Russia',
  TR: 'Turkey',
  IN: 'India',
  JP: 'Japan',
  KR: 'South Korea',
  CN: 'China',
  HK: 'Hong Kong',
  TW: 'Taiwan',
  SG: 'Singapore',
  MY: 'Malaysia',
  TH: 'Thailand',
  VN: 'Vietnam',
  ID: 'Indonesia',
  PH: 'Philippines',
  PK: 'Pakistan',
  BD: 'Bangladesh',
  LK: 'Sri Lanka',
  NP: 'Nepal',
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  IL: 'Israel',
  AU: 'Australia',
  NZ: 'New Zealand',
  ZA: 'South Africa',
  EG: 'Egypt',
  NG: 'Nigeria',
  KE: 'Kenya',
};

function resolveCountryName(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper) || upper === 'ZZ') {
    return 'Unknown';
  }
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
      const resolved = displayNames.of(upper);
      if (resolved && resolved.toUpperCase() !== upper) {
        return resolved;
      }
    }
  } catch {
    // fallback below
  }
  return FALLBACK_COUNTRY_NAMES[upper] || upper;
}

function extractRegionFromLocale(locale?: string): string | null {
  const clean = String(locale || '').trim();
  if (!clean) return null;
  const parts = clean.split(/[-_]/);
  for (let i = 1; i < parts.length; i += 1) {
    const seg = parts[i];
    if (/^[A-Za-z]{2}$/.test(seg)) {
      return seg.toUpperCase();
    }
  }
  return null;
}

/**
 * Infers 2-letter ISO country code and readable country name purely locally
 * from IANA timezone first, then BCP-47 locale region subtag. Zero network calls.
 */
export function inferCountryFromTimezoneAndLocale(
  timeZone?: string,
  locale?: string
): { country: string; countryName: string } {
  const tzKey = String(timeZone || '').trim().toLowerCase();
  const tzCountry = tzKey ? TIMEZONE_TO_COUNTRY[tzKey] : undefined;
  const code = tzCountry || extractRegionFromLocale(locale) || 'ZZ';
  return {
    country: code,
    countryName: resolveCountryName(code),
  };
}

/**
 * Buckets saved watchlist model count into coarse ranges for summary charts.
 */
export function bucketModelCount(count: number): ModelCountBucket {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count <= 10) return '1-10';
  if (count <= 50) return '11-50';
  if (count <= 200) return '51-200';
  return '200+';
}

export function normalizeModelCount(count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.round(count);
}

/**
 * WatchPulse only ships Portable and Full Installation builds.
 */
export function detectBuildType(params: {
  portableExecutableDir?: string;
  portableExecutableFile?: string;
}): TelemetryBuildType {
  if (
    (params.portableExecutableDir && params.portableExecutableDir.trim().length > 0) ||
    (params.portableExecutableFile && params.portableExecutableFile.trim().length > 0)
  ) {
    return 'portable';
  }
  return 'installed';
}

export function sanitizeTelemetryFeatures(
  features: Iterable<string>
): TelemetryFeatureId[] {
  const seen = new Set<TelemetryFeatureId>();
  for (const item of features) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (ALLOWED_FEATURE_SET.has(trimmed)) {
      seen.add(trimmed as TelemetryFeatureId);
    }
  }
  return Array.from(seen).sort();
}

export function sanitizeFeatureCounts(
  counts?: Record<string, number>,
  fallbackFeatures?: Iterable<string>
): FeatureUsageCounts {
  const result: FeatureUsageCounts = {};
  if (counts && typeof counts === 'object') {
    for (const [key, rawVal] of Object.entries(counts)) {
      const trimmed = String(key || '').trim();
      if (!ALLOWED_FEATURE_SET.has(trimmed)) continue;
      const num = Number(rawVal);
      if (Number.isFinite(num) && num > 0) {
        result[trimmed as TelemetryFeatureId] = Math.min(100_000, Math.round(num));
      }
    }
  }
  if (fallbackFeatures) {
    for (const item of sanitizeTelemetryFeatures(fallbackFeatures)) {
      if (!result[item]) {
        result[item] = 1;
      }
    }
  }
  return result;
}

/**
 * Normalizes tracked model usernames into a deduplicated, sorted lowercase list.
 */
export function sanitizeTrackedModels(models: Iterable<string>): string[] {
  const seen = new Set<string>();
  for (const raw of models) {
    if (typeof raw !== 'string') continue;
    const clean = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 64);
    if (clean.length > 0) {
      seen.add(clean);
      if (seen.size >= MAX_TRACKED_MODELS) break;
    }
  }
  return Array.from(seen).sort();
}

export function hashTrackedModels(models: readonly string[]): string {
  return crypto.createHash('sha256').update(models.join(',')).digest('hex').slice(0, 16);
}

export function shouldSendTelemetryPing(params: {
  isPackaged: boolean;
  forceInDev?: boolean;
}): boolean {
  if (!params.isPackaged && !params.forceInDev) return false;
  return true;
}

export const DEFAULT_AUTO_SNAPSHOT_TELEMETRY_COOLDOWN_MS = 60 * 60 * 1000;

/**
 * Throttles automatic background snapshot telemetry to at most once per cooldown
 * window across all models while counting every explicit manual snapshot.
 */
export function shouldCountSnapshotTelemetry(params: {
  source?: string;
  nowMs: number;
  lastAutoTickMs: number;
  autoCooldownMs?: number;
}): { count: boolean; nextLastAutoTickMs: number } {
  if (params.source === 'manual') {
    return {
      count: true,
      nextLastAutoTickMs: params.lastAutoTickMs,
    };
  }
  const cooldownMs = Math.max(
    0,
    params.autoCooldownMs ?? DEFAULT_AUTO_SNAPSHOT_TELEMETRY_COOLDOWN_MS
  );
  if (
    params.lastAutoTickMs === 0 ||
    params.nowMs - params.lastAutoTickMs >= cooldownMs
  ) {
    return {
      count: true,
      nextLastAutoTickMs: params.nowMs,
    };
  }
  return {
    count: false,
    nextLastAutoTickMs: params.lastAutoTickMs,
  };
}

/**
 * Constructs a telemetry payload matching Google Apps Script Code.gs.
 */
export function buildTelemetryPayload(
  input: BuildTelemetryPayloadInput
): TelemetryPayload {
  const timezone = String(input.timezone || 'UTC').trim().slice(0, 80) || 'UTC';
  const locale = String(input.locale || 'en-US').trim().slice(0, 32) || 'en-US';
  const { country, countryName } = inferCountryFromTimezoneAndLocale(
    timezone,
    locale
  );
  const installId = String(input.installId || '')
    .trim()
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 64);

  const exactModelCount = normalizeModelCount(input.modelCount);
  const featureCounts = sanitizeFeatureCounts(input.featureCounts, input.features);
  const features = (Object.keys(featureCounts) as TelemetryFeatureId[]).sort();

  const payload: TelemetryPayload = {
    token: TELEMETRY_APP_TOKEN,
    installId: installId || '00000000-0000-4000-8000-000000000000',
    event: input.event,
    version: String(input.version || '0.0.0').trim().slice(0, 32) || '0.0.0',
    timezone,
    locale,
    country,
    countryName,
    platform: String(input.platform || 'unknown').trim().slice(0, 32) || 'unknown',
    arch: String(input.arch || 'unknown').trim().slice(0, 32) || 'unknown',
    osRelease: String(input.osRelease || 'unknown').trim().slice(0, 64) || 'unknown',
    buildType: detectBuildType({
      portableExecutableDir: input.portableExecutableDir,
      portableExecutableFile: input.portableExecutableFile,
    }),
    modelCount: exactModelCount,
    modelCountBucket: bucketModelCount(exactModelCount),
    sessionMinutes:
      input.event === 'startup'
        ? 0
        : Math.max(
            0,
            Math.round(Number.isFinite(input.sessionMinutes) ? input.sessionMinutes : 0)
          ),
    featureCounts,
    features,
    snapshotMode: 'throttled',
  };

  if (input.trackedModels !== undefined) {
    payload.trackedModels = sanitizeTrackedModels(input.trackedModels);
  }

  return payload;
}
