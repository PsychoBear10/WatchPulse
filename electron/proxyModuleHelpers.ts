import type { ProxyBaseZoneId, ProxyNodeDiagnostic, ProxyZoneId } from './types';

export interface ProxyBaseZoneDefinition {
  id: ProxyBaseZoneId;
  label: string;
  continentGroup: string;
  countries: string[];
}

export interface ProxyZoneDefinition {
  id: ProxyZoneId;
  baseZoneId: ProxyBaseZoneId;
  slotNumber: 1 | 2;
  baseLabel: string;
  label: string;
  continentGroup: string;
  countries: string[];
}

export const PROXY_BASE_ZONES: ProxyBaseZoneDefinition[] = [
  {
    id: 'AS-IN',
    label: 'Asia — Indian Subcontinent',
    continentGroup: 'Asia (Indian Subcontinent)',
    countries: ['IN', 'LK', 'BD', 'NP', 'PK'],
  },
  {
    id: 'AS-SEA',
    label: 'Asia — Southeast Asia',
    continentGroup: 'Asia (Southeast)',
    countries: ['SG', 'MY', 'TH', 'VN', 'ID', 'PH', 'KH', 'BN', 'LA', 'MM'],
  },
  {
    id: 'AS-ME',
    label: 'Asia — Middle East',
    continentGroup: 'Asia (Middle East)',
    countries: ['AE', 'SA', 'IL', 'TR', 'QA', 'OM', 'BH', 'KW', 'JO', 'LB', 'IQ'],
  },
  {
    id: 'AS-CA',
    label: 'Asia — Central Asia',
    continentGroup: 'Asia (Central)',
    countries: ['KZ', 'UZ', 'KG', 'TJ', 'TM'],
  },
  {
    id: 'EU',
    label: 'Europe',
    continentGroup: 'Europe',
    countries: [
      'DE', 'NL', 'GB', 'FR', 'PL', 'SE', 'CH', 'RO', 'ES', 'IT', 'CZ', 'FI',
      'AT', 'NO', 'DK', 'BE', 'IE', 'PT', 'GR', 'HU', 'BG', 'SK', 'UA', 'EE',
      'LV', 'LT', 'LU', 'HR', 'SI', 'RS', 'MD', 'IS', 'AL', 'BA',
    ],
  },
  {
    id: 'NA',
    label: 'North America',
    continentGroup: 'North America',
    countries: ['US', 'CA', 'MX', 'CR', 'PA'],
  },
  {
    id: 'SA',
    label: 'South America',
    continentGroup: 'South America',
    countries: ['BR', 'CL', 'AR', 'CO', 'PE', 'EC', 'UY', 'PY', 'BO', 'VE'],
  },
  {
    id: 'EA/O',
    label: 'East Asia & Oceania',
    continentGroup: 'East Asia & Oceania',
    countries: ['JP', 'KR', 'TW', 'HK', 'MO', 'AU', 'NZ'],
  },
];

/**
 * 16-slot doubled global pool (2 independent verified tunnels per geographic territory):
 * AS-IN-1/2, AS-SEA-1/2, ..., EA/O-1/2.
 */
export const PROXY_ZONES: ProxyZoneDefinition[] = PROXY_BASE_ZONES.flatMap((base) =>
  ([1, 2] as const).map((slotNumber) => ({
    id: `${base.id}-${slotNumber}` as ProxyZoneId,
    baseZoneId: base.id,
    slotNumber,
    baseLabel: base.label,
    label: `${base.label} (${slotNumber})`,
    continentGroup: base.continentGroup,
    countries: base.countries,
  }))
);

const BASE_ZONE_ID_SET = new Set<string>(PROXY_BASE_ZONES.map((b) => b.id));
const SLOT_ZONE_ID_SET = new Set<string>(PROXY_ZONES.map((z) => z.id));

export function getBaseZoneId(zoneId: string): ProxyBaseZoneId {
  const clean = String(zoneId || '').trim();
  const stripped = clean.replace(/-(?:1|2)$/, '');
  if (BASE_ZONE_ID_SET.has(stripped)) {
    return stripped as ProxyBaseZoneId;
  }
  return 'EU';
}

export function getSiblingSlotId(zoneId: ProxyZoneId): ProxyZoneId {
  const base = getBaseZoneId(zoneId);
  return (zoneId.endsWith('-2') ? `${base}-1` : `${base}-2`) as ProxyZoneId;
}

export function normalizeLegacyProxyZoneId(rawId?: string): string | undefined {
  if (!rawId || typeof rawId !== 'string') return undefined;
  const trimmed = rawId.trim();
  if (!trimmed) return undefined;
  if (BASE_ZONE_ID_SET.has(trimmed)) {
    return `${trimmed}-1`;
  }
  return trimmed;
}

export function normalizeDisabledProxyZones(rawList: unknown): ProxyZoneId[] {
  if (!Array.isArray(rawList)) return [];
  const out = new Set<ProxyZoneId>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (SLOT_ZONE_ID_SET.has(trimmed)) {
      out.add(trimmed as ProxyZoneId);
    } else if (BASE_ZONE_ID_SET.has(trimmed)) {
      out.add(`${trimmed}-1` as ProxyZoneId);
      out.add(`${trimmed}-2` as ProxyZoneId);
    }
  }
  return Array.from(out);
}

const COUNTRY_TO_ZONE_MAP = new Map<string, ProxyZoneId>();
const COUNTRY_TO_BASE_MAP = new Map<string, ProxyBaseZoneId>();
for (const base of PROXY_BASE_ZONES) {
  for (const cc of base.countries) {
    const upper = cc.toUpperCase();
    COUNTRY_TO_BASE_MAP.set(upper, base.id);
    COUNTRY_TO_ZONE_MAP.set(upper, `${base.id}-1` as ProxyZoneId);
  }
}

export function classifyCountryToBaseZone(countryCode?: string): ProxyBaseZoneId | null {
  if (!countryCode || typeof countryCode !== 'string') return null;
  const clean = countryCode.trim().toUpperCase();
  return COUNTRY_TO_BASE_MAP.get(clean) ?? null;
}

export function classifyCountryToProxyZone(countryCode?: string): ProxyZoneId | null {
  if (!countryCode || typeof countryCode !== 'string') return null;
  const clean = countryCode.trim().toUpperCase();
  return COUNTRY_TO_ZONE_MAP.get(clean) ?? null;
}

export function getProxyZoneDefinition(zoneId: ProxyZoneId): ProxyZoneDefinition {
  const norm = normalizeLegacyProxyZoneId(zoneId) || zoneId;
  return PROXY_ZONES.find((z) => z.id === norm) ?? PROXY_ZONES[0];
}

export type ProxyProtocol = 'http' | 'https' | 'socks4' | 'socks5';

export function normalizeProxyUrl(
  raw: string
):
  | { ok: true; url: string; protocol: ProxyProtocol; host: string; port: number }
  | { ok: false; error: string } {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Proxy address is empty.' };
  }
  const withScheme = /^[a-z0-9]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: 'Invalid proxy URL format.' };
  }

  const protoRaw = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (
    protoRaw !== 'http' &&
    protoRaw !== 'https' &&
    protoRaw !== 'socks4' &&
    protoRaw !== 'socks5'
  ) {
    return { ok: false, error: `Unsupported protocol "${protoRaw}". Use http, https, socks4, or socks5.` };
  }

  const host = parsed.hostname.trim();
  if (!host) {
    return { ok: false, error: 'Missing proxy host.' };
  }
  const lowerHost = host.toLowerCase();
  if (lowerHost === '0.0.0.0' || lowerHost === '::') {
    return { ok: false, error: 'Wildcard bind address is not a valid proxy destination.' };
  }

  const port = Number.parseInt(parsed.port, 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Valid port (1–65535) is required.' };
  }

  const authPrefix = parsed.username
    ? `${encodeURIComponent(decodeURIComponent(parsed.username))}${
        parsed.password ? `:${encodeURIComponent(decodeURIComponent(parsed.password))}` : ''
      }@`
    : '';

  const canonical = `${protoRaw}://${authPrefix}${host}:${port}`;
  return {
    ok: true,
    url: canonical,
    protocol: protoRaw,
    host,
    port,
  };
}

export function toChromiumProxyRules(proxyUrl: string): string {
  const norm = normalizeProxyUrl(proxyUrl);
  if (!norm.ok) return 'direct://';
  return `${norm.protocol}://${norm.host}:${norm.port}`;
}

export interface RawFreeProxyCandidate {
  proxyUrl: string;
  protocol: ProxyProtocol;
  countryCode: string;
  zoneId: ProxyZoneId;
  city?: string;
  timeoutMs?: number;
  uptimePct?: number;
  sourceName: 'proxyscrape' | 'geonode' | 'monosans';
}

function normalizeProtocol(raw: unknown): ProxyProtocol | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'http' || s === 'https' || s === 'socks4' || s === 'socks5') return s;
  return null;
}

export function parseProxyScrapeV4Json(payload: unknown): RawFreeProxyCandidate[] {
  const out: RawFreeProxyCandidate[] = [];
  const root = payload as { proxies?: unknown[] } | null;
  const rows = Array.isArray(root?.proxies) ? root!.proxies : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    if (rec.alive === false) continue;
    const proto = normalizeProtocol(rec.protocol);
    const ip = typeof rec.ip === 'string' ? rec.ip.trim() : '';
    const port = Number(rec.port);
    const ipData = rec.ip_data as Record<string, unknown> | undefined;
    const cc =
      (typeof rec.country === 'string' ? rec.country : undefined) ||
      (typeof ipData?.countryCode === 'string' ? ipData.countryCode : undefined) ||
      '';
    const zoneId = classifyCountryToProxyZone(cc);
    if (!proto || !ip || !Number.isFinite(port) || port < 1 || port > 65535 || !zoneId) {
      continue;
    }
    const norm = normalizeProxyUrl(`${proto}://${ip}:${Math.round(port)}`);
    if (!norm.ok) continue;
    const timeoutMs =
      typeof rec.timeout === 'number' && Number.isFinite(rec.timeout) ? rec.timeout : undefined;
    const uptime =
      typeof rec.uptime === 'number' && Number.isFinite(rec.uptime) ? rec.uptime : undefined;
    out.push({
      proxyUrl: norm.url,
      protocol: norm.protocol,
      countryCode: cc.trim().toUpperCase(),
      zoneId,
      city: typeof ipData?.city === 'string' ? ipData.city : undefined,
      timeoutMs,
      uptimePct: uptime,
      sourceName: 'proxyscrape',
    });
  }
  return out;
}

export function parseGeonodeProxyJson(payload: unknown): RawFreeProxyCandidate[] {
  const out: RawFreeProxyCandidate[] = [];
  const root = payload as { data?: unknown[] } | null;
  const rows = Array.isArray(root?.data) ? root!.data : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const ip = typeof rec.ip === 'string' ? rec.ip.trim() : '';
    const port = Number(rec.port);
    const cc = typeof rec.country === 'string' ? rec.country.trim().toUpperCase() : '';
    const zoneId = classifyCountryToProxyZone(cc);
    const protos = Array.isArray(rec.protocols) ? rec.protocols : [rec.protocols];
    const proto = protos.map(normalizeProtocol).find((p): p is ProxyProtocol => p !== null);
    if (!proto || !ip || !Number.isFinite(port) || port < 1 || port > 65535 || !zoneId) {
      continue;
    }
    const norm = normalizeProxyUrl(`${proto}://${ip}:${Math.round(port)}`);
    if (!norm.ok) continue;
    const latency =
      typeof rec.latency === 'number' && Number.isFinite(rec.latency) ? rec.latency : undefined;
    const uptime =
      typeof rec.upTime === 'number' && Number.isFinite(rec.upTime) ? rec.upTime : undefined;
    out.push({
      proxyUrl: norm.url,
      protocol: norm.protocol,
      countryCode: cc,
      zoneId,
      city: typeof rec.city === 'string' ? rec.city : undefined,
      timeoutMs: latency,
      uptimePct: uptime,
      sourceName: 'geonode',
    });
  }
  return out;
}

export function parseMonosansProxyJson(payload: unknown): RawFreeProxyCandidate[] {
  const out: RawFreeProxyCandidate[] = [];
  if (!Array.isArray(payload)) return out;
  for (const row of payload) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const proto = normalizeProtocol(rec.protocol);
    const ip = typeof rec.host === 'string' ? rec.host.trim() : '';
    const port = Number(rec.port);
    const geo = rec.geolocation as Record<string, unknown> | undefined;
    const countryObj = geo?.country as Record<string, unknown> | undefined;
    const cityObj = geo?.city as Record<string, unknown> | undefined;
    const cc =
      (typeof countryObj?.iso_code === 'string' ? countryObj.iso_code : undefined) ||
      (typeof rec.country === 'string' ? rec.country : undefined) ||
      '';
    const zoneId = classifyCountryToProxyZone(cc);
    if (!proto || !ip || !Number.isFinite(port) || port < 1 || port > 65535 || !zoneId) {
      continue;
    }
    const norm = normalizeProxyUrl(`${proto}://${ip}:${Math.round(port)}`);
    if (!norm.ok) continue;
    const timeoutSec =
      typeof rec.timeout === 'number' && Number.isFinite(rec.timeout) ? rec.timeout : undefined;
    const cityNames = cityObj?.names as Record<string, unknown> | undefined;
    out.push({
      proxyUrl: norm.url,
      protocol: norm.protocol,
      countryCode: cc.trim().toUpperCase(),
      zoneId,
      city: typeof cityNames?.en === 'string' ? cityNames.en : undefined,
      timeoutMs: timeoutSec !== undefined ? Math.round(timeoutSec * 1000) : undefined,
      sourceName: 'monosans',
    });
  }
  return out;
}

const PROTOCOL_PREFERENCE: Record<ProxyProtocol, number> = {
  socks5: 0,
  https: 1,
  http: 2,
  socks4: 3,
};

export function rankProxyCandidatesForZone(
  candidates: RawFreeProxyCandidate[],
  zoneId: ProxyZoneId,
  quarantinedUrls?: Set<string>
): RawFreeProxyCandidate[] {
  const targetBase = getBaseZoneId(zoneId);
  const seen = new Set<string>();
  const filtered: RawFreeProxyCandidate[] = [];
  for (const c of candidates) {
    if (getBaseZoneId(c.zoneId) !== targetBase) continue;
    if (quarantinedUrls?.has(c.proxyUrl)) continue;
    if (seen.has(c.proxyUrl)) continue;
    seen.add(c.proxyUrl);
    filtered.push(c);
  }
  return filtered.sort((a, b) => {
    const upDiff = (b.uptimePct ?? 50) - (a.uptimePct ?? 50);
    if (Math.abs(upDiff) >= 10) return upDiff;
    const protoDiff = PROTOCOL_PREFERENCE[a.protocol] - PROTOCOL_PREFERENCE[b.protocol];
    if (protoDiff !== 0) return protoDiff;
    return (a.timeoutMs ?? 2500) - (b.timeoutMs ?? 2500);
  });
}

/**
 * Unifies all 8 zone slots and user custom proxies into one sorted failover list:
 * closest working (cb_verified + lowest pingMs) goes first, with optional sticky last-working ID prioritized.
 */
export function rankUnifiedPoolForFailover(
  allSlots: ProxyNodeDiagnostic[],
  preferredId?: string,
  excludeIds?: Set<string>
): ProxyNodeDiagnostic[] {
  const eligible = allSlots.filter(
    (s) =>
      s.eligibility === 'cb_verified' &&
      Boolean(s.proxyUrl) &&
      (!excludeIds || (!excludeIds.has(s.id) && (!s.zoneId || !excludeIds.has(s.zoneId))))
  );
  return [...eligible].sort((a, b) => {
    if (preferredId) {
      const aPref = a.id === preferredId || a.zoneId === preferredId;
      const bPref = b.id === preferredId || b.zoneId === preferredId;
      if (aPref !== bPref) return aPref ? -1 : 1;
    }
    const pingA = typeof a.pingMs === 'number' && Number.isFinite(a.pingMs) ? a.pingMs : 99_999;
    const pingB = typeof b.pingMs === 'number' && Number.isFinite(b.pingMs) ? b.pingMs : 99_999;
    return pingA - pingB;
  });
}

export function detectGeoBlockSignal(
  httpStatus: number,
  roomStatus?: string,
  embedHtml?: string
): boolean {
  if (httpStatus === 403 || httpStatus === 451) return true;
  const rs = (roomStatus || '').trim().toLowerCase();
  if (rs === 'hidden' || rs === 'geoblocked' || rs === 'geo_blocked') return true;
  if (embedHtml && typeof embedHtml === 'string') {
    const lower = embedHtml.toLowerCase();
    if (
      lower.includes('not available in your country') ||
      lower.includes('blocked in your region') ||
      lower.includes('blocked your country') ||
      lower.includes('geo-restricted') ||
      lower.includes('access denied') ||
      lower.includes('room is not accessible from your location')
    ) {
      return true;
    }
  }
  return false;
}
