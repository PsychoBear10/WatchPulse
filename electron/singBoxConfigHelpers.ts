import { classifyCountryToProxyZone, getBaseZoneId, PROXY_ZONES } from './proxyModuleHelpers';
import type { ProxyBaseZoneId, ProxyNodeDiagnostic, ProxyZoneId } from './types';

export type VpnProtocol =
  | 'vless'
  | 'trojan'
  | 'shadowsocks'
  | 'vmess'
  | 'hysteria2'
  | 'wireguard';

export interface ParsedVpnNode {
  id: string;
  protocol: VpnProtocol;
  transportLabel: string;
  server: string;
  serverPort: number;
  label: string;
  countryCode?: string;
  zoneId?: ProxyZoneId;
  sourceName: string;
  outbound: Record<string, unknown>;
}

const KNOWN_COUNTRY_SET = new Set<string>(
  PROXY_ZONES.flatMap((z) => z.countries.map((c) => c.toUpperCase()))
);

const COUNTRY_NAME_TO_ISO: Array<[RegExp, string]> = [
  [/\bindia\b|mumbai|delhi|bangalore|chennai|hyderabad/i, 'IN'],
  [/\bsingapore\b/i, 'SG'],
  [/\bmalaysia\b|kuala lumpur/i, 'MY'],
  [/\bthailand\b|bangkok/i, 'TH'],
  [/\bvietnam\b|hanoi|ho chi minh/i, 'VN'],
  [/\bindonesia\b|jakarta/i, 'ID'],
  [/\bphilippines\b|manila/i, 'PH'],
  [/\bunited arab emirates\b|\buae\b|dubai|abu dhabi/i, 'AE'],
  [/\bsaudi\b|riyadh|jeddah/i, 'SA'],
  [/\bisrael\b|tel aviv/i, 'IL'],
  [/\bturkey\b|\bturkiye\b|istanbul|ankara/i, 'TR'],
  [/\bqatar\b|doha/i, 'QA'],
  [/\bkazakhstan\b|almaty|astana/i, 'KZ'],
  [/\buzbekistan\b|tashkent/i, 'UZ'],
  [/\bkyrgyzstan\b|bishkek/i, 'KG'],
  [/\bgermany\b|\bdeutschland\b|frankfurt|berlin|munich/i, 'DE'],
  [/\bnetherlands\b|\bholland\b|amsterdam/i, 'NL'],
  [/\bunited kingdom\b|\bengland\b|\bbritain\b|london|manchester/i, 'GB'],
  [/\bfrance\b|paris|marseille/i, 'FR'],
  [/\bpoland\b|warsaw/i, 'PL'],
  [/\bsweden\b|stockholm/i, 'SE'],
  [/\bswitzerland\b|zurich|geneva/i, 'CH'],
  [/\bromania\b|bucharest/i, 'RO'],
  [/\bspain\b|madrid|barcelona/i, 'ES'],
  [/\bitaly\b|milan|rome/i, 'IT'],
  [/\bfinland\b|helsinki/i, 'FI'],
  [/\baustria\b|vienna/i, 'AT'],
  [/\bireland\b|dublin/i, 'IE'],
  [/\bczech\b|prague/i, 'CZ'],
  [/\bunited states\b|\busa\b|new york|los angeles|chicago|dallas|miami|seattle|ashburn|silicon valley|san jose|phoenix|atlanta/i, 'US'],
  [/\bcanada\b|toronto|vancouver|montreal/i, 'CA'],
  [/\bmexico\b|mexico city/i, 'MX'],
  [/\bbrazil\b|\bbrasil\b|sao paulo|rio de janeiro/i, 'BR'],
  [/\bargentina\b|buenos aires/i, 'AR'],
  [/\bchile\b|santiago/i, 'CL'],
  [/\bcolombia\b|bogota/i, 'CO'],
  [/\bperu\b|lima/i, 'PE'],
  [/\bjapan\b|tokyo|osaka/i, 'JP'],
  [/\bkorea\b|seoul/i, 'KR'],
  [/\btaiwan\b|taipei/i, 'TW'],
  [/\bhong kong\b/i, 'HK'],
  [/\baustralia\b|sydney|melbourne/i, 'AU'],
  [/\bnew zealand\b|auckland/i, 'NZ'],
];

/**
 * Decodes Unicode regional indicator flag emojis (e.g. 🇩🇪 -> DE, 🇸🇬 -> SG).
 */
export function decodeFlagEmojiToCountry(text: string): string | undefined {
  if (!text) return undefined;
  const codepoints = Array.from(text).map((ch) => ch.codePointAt(0) ?? 0);
  for (let i = 0; i < codepoints.length - 1; i++) {
    const a = codepoints[i];
    const b = codepoints[i + 1];
    if (a >= 0x1f1e6 && a <= 0x1f1ff && b >= 0x1f1e6 && b <= 0x1f1ff) {
      const c1 = String.fromCharCode(65 + (a - 0x1f1e6));
      const c2 = String.fromCharCode(65 + (b - 0x1f1e6));
      const iso = `${c1}${c2}`;
      if (iso === 'UK') return 'GB';
      return iso;
    }
  }
  return undefined;
}

export function inferCountryCodeFromNodeName(name?: string, serverHost?: string): string | undefined {
  const combined = `${name || ''} ${serverHost || ''}`.trim();
  if (!combined) return undefined;

  const flagIso = decodeFlagEmojiToCountry(combined);
  if (flagIso && KNOWN_COUNTRY_SET.has(flagIso)) return flagIso;

  // Match explicit ISO markers like [DE], (US), |SG|, _NL_, US-01, UK-LON
  const isoTokens = combined.match(/(?:^|[^A-Za-z])([A-Z]{2})(?=[^A-Za-z0-9]|[-_]?\d|$)/g);
  if (isoTokens) {
    for (const tok of isoTokens) {
      const clean = tok.replace(/[^A-Z]/g, '');
      const normalized = clean === 'UK' ? 'GB' : clean;
      if (KNOWN_COUNTRY_SET.has(normalized)) {
        return normalized;
      }
    }
  }

  for (const [rx, iso] of COUNTRY_NAME_TO_ISO) {
    if (rx.test(combined)) return iso;
  }

  // Fallback ccTLD on hostname (.jp, .de, .nl, .br, .sg, .in, .au, .uk)
  if (serverHost) {
    const tldMatch = /\.([a-z]{2})$/i.exec(serverHost.trim());
    if (tldMatch?.[1]) {
      const tld = tldMatch[1].toUpperCase() === 'UK' ? 'GB' : tldMatch[1].toUpperCase();
      if (KNOWN_COUNTRY_SET.has(tld)) return tld;
    }
  }

  return undefined;
}

export function inferZoneFromNodeInfo(
  name?: string,
  serverHost?: string
): { countryCode?: string; zoneId?: ProxyZoneId } {
  const cc = inferCountryCodeFromNodeName(name, serverHost);
  if (!cc) return {};
  const zoneId = classifyCountryToProxyZone(cc) ?? undefined;
  return { countryCode: cc, zoneId };
}

function isBlockedServerHost(host: string): boolean {
  const lower = host.trim().toLowerCase();
  return (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0'
  );
}

function safeDecodeBase64Utf8(input: string): string | null {
  try {
    const cleaned = input.trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = cleaned.length % 4 === 0 ? cleaned : cleaned + '='.repeat(4 - (cleaned.length % 4));
    return Buffer.from(pad, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

function buildTransportBlock(params: URLSearchParams): {
  transport?: Record<string, unknown>;
  transportDesc: string;
} {
  const netType = (params.get('type') || 'tcp').toLowerCase();
  if (netType === 'ws') {
    const wsHeaders: Record<string, string> = {};
    const host = params.get('host');
    if (host) wsHeaders.Host = host;
    return {
      transport: {
        type: 'ws',
        path: params.get('path') || '/',
        ...(Object.keys(wsHeaders).length > 0 ? { headers: wsHeaders } : {}),
      },
      transportDesc: 'WS',
    };
  }
  if (netType === 'grpc') {
    return {
      transport: {
        type: 'grpc',
        service_name: params.get('serviceName') || params.get('path') || '',
      },
      transportDesc: 'gRPC',
    };
  }
  if (netType === 'http' || netType === 'h2') {
    const host = params.get('host');
    return {
      transport: {
        type: 'http',
        ...(host ? { host: [host] } : {}),
        path: params.get('path') || '/',
      },
      transportDesc: 'H2',
    };
  }
  return { transportDesc: 'TCP' };
}

function buildTlsBlock(
  params: URLSearchParams,
  fallbackServerName: string
): { tls?: Record<string, unknown>; securityDesc: string } {
  const sec = (params.get('security') || '').toLowerCase();
  const sni = params.get('sni') || params.get('peer') || fallbackServerName;
  const insecure = params.get('allowInsecure') === '1' || params.get('insecure') === '1';
  const fp = params.get('fp') || 'chrome';

  if (sec === 'reality') {
    const pbk = params.get('pbk') || '';
    if (!pbk) return { securityDesc: '' };
    const sid = params.get('sid') || '';
    return {
      tls: {
        enabled: true,
        server_name: sni,
        utls: { enabled: true, fingerprint: fp },
        reality: {
          enabled: true,
          public_key: pbk,
          ...(sid ? { short_id: sid } : {}),
        },
      },
      securityDesc: 'Reality',
    };
  }
  if (sec === 'tls') {
    return {
      tls: {
        enabled: true,
        server_name: sni,
        insecure,
        utls: { enabled: true, fingerprint: fp },
      },
      securityDesc: 'TLS',
    };
  }
  return { securityDesc: '' };
}

export function isVpnSchemeUri(raw: string): boolean {
  const s = String(raw || '').trim().toLowerCase();
  return (
    s.startsWith('vless://') ||
    s.startsWith('trojan://') ||
    s.startsWith('ss://') ||
    s.startsWith('vmess://') ||
    s.startsWith('hy2://') ||
    s.startsWith('hysteria2://') ||
    s.includes('[interface]')
  );
}

export function parseVpnNodeUri(
  rawUri: string,
  sourceName: ParsedVpnNode['sourceName'] = 'custom_uri'
): ParsedVpnNode | null {
  const trimmed = String(rawUri || '').trim();
  if (!trimmed) return null;

  try {
    if (/^vmess:\/\//i.test(trimmed)) {
      const b64 = trimmed.slice('vmess://'.length).trim();
      const decoded = safeDecodeBase64Utf8(b64);
      if (!decoded) return null;
      const cfg = JSON.parse(decoded) as Record<string, unknown>;
      const host = String(cfg.add || '').trim();
      const port = Number.parseInt(String(cfg.port || ''), 10);
      const uuid = String(cfg.id || '').trim();
      if (isBlockedServerHost(host) || !uuid || !Number.isFinite(port) || port < 1 || port > 65535) {
        return null;
      }
      const label = String(cfg.ps || `${host}:${port}`).trim();
      const netType = String(cfg.net || 'tcp').toLowerCase();
      const tlsOn = String(cfg.tls || '').toLowerCase() === 'tls';
      const sni = String(cfg.sni || cfg.host || host).trim();
      const outbound: Record<string, unknown> = {
        type: 'vmess',
        server: host,
        server_port: port,
        uuid,
        alter_id: Number.parseInt(String(cfg.aid || '0'), 10) || 0,
        security: String(cfg.scy || 'auto'),
        ...(tlsOn
          ? {
              tls: {
                enabled: true,
                server_name: sni,
                insecure: true,
                utls: { enabled: true, fingerprint: 'chrome' },
              },
            }
          : {}),
        ...(netType === 'ws'
          ? {
              transport: {
                type: 'ws',
                path: String(cfg.path || '/'),
                ...(cfg.host ? { headers: { Host: String(cfg.host) } } : {}),
              },
            }
          : {}),
      };
      const geo = inferZoneFromNodeInfo(label, host);
      return {
        id: `vmess_${host}_${port}`,
        protocol: 'vmess',
        transportLabel: `VMess${tlsOn ? ' TLS' : ''}`,
        server: host,
        serverPort: port,
        label,
        ...geo,
        sourceName,
        outbound,
      };
    }

    if (/^ss:\/\//i.test(trimmed)) {
      const hashIdx = trimmed.indexOf('#');
      const remark = hashIdx >= 0 ? decodeURIComponent(trimmed.slice(hashIdx + 1)) : '';
      const mainPart = (hashIdx >= 0 ? trimmed.slice(5, hashIdx) : trimmed.slice(5)).split('?')[0];
      let method = '';
      let password = '';
      let hostPort = '';

      if (mainPart.includes('@')) {
        const atIdx = mainPart.lastIndexOf('@');
        const userInfoRaw = mainPart.slice(0, atIdx);
        hostPort = mainPart.slice(atIdx + 1);
        const decodedUserInfo = userInfoRaw.includes(':')
          ? userInfoRaw
          : safeDecodeBase64Utf8(userInfoRaw) || userInfoRaw;
        const colonIdx = decodedUserInfo.indexOf(':');
        if (colonIdx <= 0) return null;
        method = decodeURIComponent(decodedUserInfo.slice(0, colonIdx));
        password = decodeURIComponent(decodedUserInfo.slice(colonIdx + 1));
      } else {
        const fullDecoded = safeDecodeBase64Utf8(mainPart);
        if (!fullDecoded || !fullDecoded.includes('@')) return null;
        const atIdx = fullDecoded.lastIndexOf('@');
        const creds = fullDecoded.slice(0, atIdx);
        hostPort = fullDecoded.slice(atIdx + 1);
        const colonIdx = creds.indexOf(':');
        if (colonIdx <= 0) return null;
        method = creds.slice(0, colonIdx);
        password = creds.slice(colonIdx + 1);
      }

      const lastColon = hostPort.lastIndexOf(':');
      if (lastColon <= 0) return null;
      const host = hostPort.slice(0, lastColon).replace(/^\[|\]$/g, '').trim();
      const port = Number.parseInt(hostPort.slice(lastColon + 1), 10);
      if (isBlockedServerHost(host) || !method || !Number.isFinite(port) || port < 1 || port > 65535) {
        return null;
      }
      const label = remark.trim() || `${host}:${port}`;
      const geo = inferZoneFromNodeInfo(label, host);
      return {
        id: `ss_${host}_${port}`,
        protocol: 'shadowsocks',
        transportLabel: 'Shadowsocks',
        server: host,
        serverPort: port,
        label,
        ...geo,
        sourceName,
        outbound: {
          type: 'shadowsocks',
          server: host,
          server_port: port,
          method,
          password,
        },
      };
    }

    const u = new URL(trimmed.replace(/^hy2:\/\//i, 'hysteria2://'));
    const scheme = u.protocol.replace(/:$/, '').toLowerCase();
    const host = u.hostname.trim();
    const port = Number.parseInt(u.port, 10);
    if (isBlockedServerHost(host) || !Number.isFinite(port) || port < 1 || port > 65535) {
      return null;
    }
    const label = decodeURIComponent(u.hash.replace(/^#/, '')).trim() || `${host}:${port}`;
    const geo = inferZoneFromNodeInfo(label, host);

    if (scheme === 'vless') {
      const uuid = decodeURIComponent(u.username || '').trim();
      if (!uuid) return null;
      const { tls, securityDesc } = buildTlsBlock(u.searchParams, host);
      const { transport, transportDesc } = buildTransportBlock(u.searchParams);
      const flow = u.searchParams.get('flow') || undefined;
      return {
        id: `vless_${host}_${port}`,
        protocol: 'vless',
        transportLabel: `VLESS${securityDesc ? ` · ${securityDesc}` : ''}${
          transportDesc !== 'TCP' ? ` · ${transportDesc}` : ''
        }`,
        server: host,
        serverPort: port,
        label,
        ...geo,
        sourceName,
        outbound: {
          type: 'vless',
          server: host,
          server_port: port,
          uuid,
          ...(flow ? { flow } : {}),
          ...(tls ? { tls } : {}),
          ...(transport ? { transport } : {}),
        },
      };
    }

    if (scheme === 'trojan') {
      const password = decodeURIComponent(u.username || '').trim();
      if (!password) return null;
      const { tls } = buildTlsBlock(
        new URLSearchParams(
          u.searchParams.has('security') ? u.searchParams : `${u.searchParams.toString()}&security=tls`
        ),
        host
      );
      const { transport, transportDesc } = buildTransportBlock(u.searchParams);
      return {
        id: `trojan_${host}_${port}`,
        protocol: 'trojan',
        transportLabel: `Trojan${transportDesc !== 'TCP' ? ` · ${transportDesc}` : ' · TLS'}`,
        server: host,
        serverPort: port,
        label,
        ...geo,
        sourceName,
        outbound: {
          type: 'trojan',
          server: host,
          server_port: port,
          password,
          ...(tls ? { tls } : {}),
          ...(transport ? { transport } : {}),
        },
      };
    }

    if (scheme === 'hysteria2') {
      const password = decodeURIComponent(u.username || '').trim();
      if (!password) return null;
      const sni = u.searchParams.get('sni') || u.searchParams.get('peer') || host;
      const insecure = u.searchParams.get('insecure') === '1' || u.searchParams.get('allowInsecure') === '1';
      return {
        id: `hy2_${host}_${port}`,
        protocol: 'hysteria2',
        transportLabel: 'Hysteria2',
        server: host,
        serverPort: port,
        label,
        ...geo,
        sourceName,
        outbound: {
          type: 'hysteria2',
          server: host,
          server_port: port,
          password,
          tls: {
            enabled: true,
            server_name: sni,
            insecure,
          },
        },
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function parseWireGuardConfToSingBoxOutbound(
  confText: string,
  fallbackLabel = 'WireGuard VPN'
): ParsedVpnNode | null {
  if (!confText || !/\[Interface\]/i.test(confText) || !/\[Peer\]/i.test(confText)) {
    return null;
  }
  const fields: Record<string, string> = {};
  for (const rawLine of confText.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].split(';')[0].trim();
    if (!line || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (key && val && !(key in fields)) {
      fields[key] = val;
    }
  }
  const privateKey = fields.privatekey;
  const peerPublicKey = fields.publickey;
  const endpointRaw = fields.endpoint;
  if (!privateKey || !peerPublicKey || !endpointRaw) return null;

  const colonIdx = endpointRaw.lastIndexOf(':');
  if (colonIdx <= 0) return null;
  const host = endpointRaw.slice(0, colonIdx).replace(/^\[|\]$/g, '').trim();
  const port = Number.parseInt(endpointRaw.slice(colonIdx + 1), 10);
  if (isBlockedServerHost(host) || !Number.isFinite(port) || port < 1 || port > 65535) {
    return null;
  }

  const localAddress = (fields.address || '10.66.66.2/32')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const mtu = fields.mtu ? Number.parseInt(fields.mtu, 10) : 1420;
  const geo = inferZoneFromNodeInfo(fallbackLabel, host);

  return {
    id: `wg_${host}_${port}`,
    protocol: 'wireguard',
    transportLabel: 'WireGuard',
    server: host,
    serverPort: port,
    label: fallbackLabel,
    ...geo,
    sourceName: 'wireguard',
    outbound: {
      type: 'wireguard',
      server: host,
      server_port: port,
      local_address: localAddress,
      private_key: privateKey,
      peer_public_key: peerPublicKey,
      ...(fields.presharedkey ? { pre_shared_key: fields.presharedkey } : {}),
      ...(Number.isFinite(mtu) && mtu >= 1200 && mtu <= 1500 ? { mtu } : {}),
    },
  };
}

export function parseSingBoxSubscriptionJson(
  payload: unknown,
  sourceName: ParsedVpnNode['sourceName'] = 'au1rxx'
): ParsedVpnNode[] {
  const root = payload as { outbounds?: unknown[] } | null;
  const rows = Array.isArray(root?.outbounds) ? root!.outbounds : [];
  const out: ParsedVpnNode[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const type = String(rec.type || '').toLowerCase();
    const protoMap: Record<string, VpnProtocol> = {
      vless: 'vless',
      trojan: 'trojan',
      shadowsocks: 'shadowsocks',
      vmess: 'vmess',
      hysteria2: 'hysteria2',
      wireguard: 'wireguard',
    };
    const proto = protoMap[type];
    if (!proto) continue;

    const server = String(rec.server || '').trim();
    const port = Number(rec.server_port);
    if (isBlockedServerHost(server) || !Number.isFinite(port) || port < 1 || port > 65535) {
      continue;
    }

    const label = String(rec.tag || `${server}:${port}`).trim();
    const geo = inferZoneFromNodeInfo(label, server);
    const cleanOutbound = { ...rec };
    delete cleanOutbound.tag;

    const tlsObj = rec.tls as Record<string, unknown> | undefined;
    const realityObj = tlsObj?.reality as Record<string, unknown> | undefined;
    const secLabel = realityObj?.enabled ? ' · Reality' : tlsObj?.enabled ? ' · TLS' : '';

    out.push({
      id: `${proto}_${server}_${port}`,
      protocol: proto,
      transportLabel: `${proto.toUpperCase()}${secLabel}`,
      server,
      serverPort: port,
      label,
      ...geo,
      sourceName,
      outbound: cleanOutbound,
    });
  }
  return out;
}

export function parseVpnSubscriptionText(
  text: string,
  sourceName: ParsedVpnNode['sourceName'] = 'barryfar'
): ParsedVpnNode[] {
  const clean = String(text || '').trim();
  if (!clean) return [];

  if (clean.startsWith('{')) {
    try {
      return parseSingBoxSubscriptionJson(JSON.parse(clean), sourceName);
    } catch {
      return [];
    }
  }

  let body = clean;
  if (!body.includes('://')) {
    const decoded = safeDecodeBase64Utf8(body);
    if (decoded && decoded.includes('://')) {
      body = decoded;
    }
  }

  const seen = new Set<string>();
  const parsed: ParsedVpnNode[] = [];
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !isVpnSchemeUri(line)) continue;
    const node = parseVpnNodeUri(line, sourceName);
    if (!node) continue;
    const key = `${node.protocol}:${node.server}:${node.serverPort}`;
    if (seen.has(key)) continue;
    seen.add(key);
    parsed.push(node);
    if (parsed.length >= 1600) break;
  }
  if (parsed.length <= 1000) return parsed;
  const tagged = parsed.filter((n) => Boolean(n.zoneId));
  const untagged = parsed.filter((n) => !n.zoneId);
  return [...tagged, ...untagged].slice(0, 1000);
}

const VPN_PROTOCOL_RANK: Record<VpnProtocol, number> = {
  vless: 0,
  trojan: 1,
  hysteria2: 2,
  wireguard: 3,
  vmess: 4,
  shadowsocks: 5,
};

export function rankVpnCandidatesForZone(
  nodes: ParsedVpnNode[],
  zoneId: ProxyZoneId,
  quarantinedIds?: Set<string>,
  excludeServerKeys?: Set<string>,
  sourceScores?: Record<string, number>
): ParsedVpnNode[] {
  const targetBase = getBaseZoneId(zoneId);
  const seen = new Set<string>();
  const filtered: ParsedVpnNode[] = [];
  for (const n of nodes) {
    if (!n.zoneId || getBaseZoneId(n.zoneId) !== targetBase) continue;
    if (quarantinedIds?.has(n.id)) continue;
    const srvKey = `${n.server}:${n.serverPort}`;
    if (excludeServerKeys?.has(srvKey)) continue;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    filtered.push(n);
  }
  const sourceTier = (src: string): number => {
    const score = sourceScores?.[src] ?? 0;
    if (score >= 2) return 0; // Proven CB-Verified producer
    if (score <= -8) return 2; // Repeated CF/dead loser
    return 1;
  };
  return filtered.sort((a, b) => {
    if (sourceScores) {
      const sDiff = sourceTier(a.sourceName) - sourceTier(b.sourceName);
      if (sDiff !== 0) return sDiff;
      const rawDiff = (sourceScores[b.sourceName] ?? 0) - (sourceScores[a.sourceName] ?? 0);
      if (Math.abs(rawDiff) >= 3) return rawDiff;
    }
    const aReality = a.transportLabel.includes('Reality') ? 0 : 1;
    const bReality = b.transportLabel.includes('Reality') ? 0 : 1;
    if (aReality !== bReality) return aReality - bReality;
    return VPN_PROTOCOL_RANK[a.protocol] - VPN_PROTOCOL_RANK[b.protocol];
  });
}

export const ZONE_PSIPHON_REGIONS: Record<ProxyBaseZoneId, string[]> = {
  'AS-IN': ['IN'],
  'AS-SEA': ['SG'],
  'AS-ME': [],
  'AS-CA': [],
  EU: ['RO', 'AT', 'SE', 'CZ', 'BE', 'IE', 'DK', 'NO', 'ES'],
  NA: ['CA', 'US'],
  SA: [],
  'EA/O': ['JP'],
};

export function getPsiphonRegionsForSlot(
  zoneId: ProxyZoneId,
  excludeCountries?: Set<string>
): string[] {
  const base = getBaseZoneId(zoneId);
  const list = ZONE_PSIPHON_REGIONS[base] ?? [];
  return excludeCountries ? list.filter((cc) => !excludeCountries.has(cc)) : list;
}

export function buildPsiphonOutbound(
  egressRegion: string,
  dataDirectory: string
): Record<string, unknown> {
  return {
    type: 'psiphon',
    data_directory: dataDirectory,
    ...(egressRegion ? { egress_region: egressRegion } : {}),
  };
}

export function selectHiddifyCoreWindowsAsset(
  assets: Array<{ name?: unknown; browser_download_url?: unknown }>
): { name: string; downloadUrl: string; archiveType: 'zip' | 'tar.gz' } | null {
  const candidates: Array<{ name: string; url: string; score: number; archiveType: 'zip' | 'tar.gz' }> = [];
  for (const asset of Array.isArray(assets) ? assets : []) {
    const name = typeof asset?.name === 'string' ? asset.name : '';
    const url = typeof asset?.browser_download_url === 'string' ? asset.browser_download_url : '';
    if (!/^https:\/\/(?:github\.com|objects\.githubusercontent\.com)\//i.test(url)) continue;
    const lower = name.toLowerCase();
    if (!lower.includes('windows') || !(lower.includes('amd64') || lower.includes('x64'))) continue;
    if (lower.endsWith('.sha256') || lower.endsWith('.sig') || lower.endsWith('.pdb')) continue;

    const isZip = lower.endsWith('.zip');
    const isTarGz = lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
    if (!isZip && !isTarGz) continue;

    let score = 0;
    if (lower.includes('cli') || lower.includes('core')) score += 10;
    if (lower.includes('lib')) score -= 5;
    if (isZip) score += 3;
    candidates.push({
      name,
      url,
      score,
      archiveType: isZip ? 'zip' : 'tar.gz',
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0];
  return top ? { name: top.name, downloadUrl: top.url, archiveType: top.archiveType } : null;
}

export interface SingBoxRouteEntry {
  inboundTag: string;
  listenPort: number;
  outbound: Record<string, unknown>;
}

function sanitizeSingBoxOutbound(outbound: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = { ...outbound };
  delete clean.tag;
  // Remove empty/legacy fields that trigger strict validation errors in sing-box 1.11+
  if (clean.packet_encoding === '') delete clean.packet_encoding;
  if (clean.domain_strategy !== undefined) delete clean.domain_strategy;
  if (clean.tls && typeof clean.tls === 'object') {
    const tlsClean = { ...(clean.tls as Record<string, unknown>) };
    if (Array.isArray(tlsClean.alpn) && tlsClean.alpn.length === 0) {
      delete tlsClean.alpn;
    }
    clean.tls = tlsClean;
  }
  return clean;
}

function toWireGuardEndpoint(
  outTag: string,
  outbound: Record<string, unknown>
): Record<string, unknown> {
  // Already sing-box 1.11+ endpoint schema
  if (Array.isArray(outbound.peers) && Array.isArray(outbound.address)) {
    return { ...outbound, type: 'wireguard', tag: outTag };
  }
  const server = String(outbound.server || '').trim();
  const port = Number(outbound.server_port) || 51820;
  const localAddress = Array.isArray(outbound.local_address)
    ? outbound.local_address
    : ['10.66.66.2/32'];
  const peer: Record<string, unknown> = {
    address: server,
    port,
    public_key: outbound.peer_public_key,
    allowed_ips: ['0.0.0.0/0', '::/0'],
  };
  if (outbound.pre_shared_key) {
    peer.pre_shared_key = outbound.pre_shared_key;
  }
  return {
    type: 'wireguard',
    tag: outTag,
    address: localAddress,
    private_key: outbound.private_key,
    ...(typeof outbound.mtu === 'number' ? { mtu: outbound.mtu } : {}),
    peers: [peer],
  };
}

export function buildSingBoxMultiRouteConfig(routes: SingBoxRouteEntry[]): Record<string, unknown> {
  const inbounds: Array<Record<string, unknown>> = [];
  const endpoints: Array<Record<string, unknown>> = [];
  const outbounds: Array<Record<string, unknown>> = [];
  const rules: Array<Record<string, unknown>> = [];

  for (const route of routes) {
    const outTag = `out_${route.inboundTag}`;
    inbounds.push({
      type: 'mixed',
      tag: route.inboundTag,
      listen: '127.0.0.1',
      listen_port: route.listenPort,
      users: [],
    });

    if (route.outbound?.type === 'wireguard') {
      endpoints.push(toWireGuardEndpoint(outTag, route.outbound));
    } else {
      outbounds.push({
        ...sanitizeSingBoxOutbound(route.outbound),
        tag: outTag,
      });
    }

    rules.push({
      inbound: [route.inboundTag],
      outbound: outTag,
    });
  }

  outbounds.push({ type: 'direct', tag: 'direct' });

  return {
    log: {
      level: 'warn',
      timestamp: true,
    },
    ...(endpoints.length > 0 ? { endpoints } : {}),
    inbounds,
    outbounds,
    route: {
      rules,
      final: 'direct',
    },
  };
}

export function selectSingBoxWindowsAsset(
  assets: Array<{ name?: unknown; browser_download_url?: unknown }>
): { name: string; downloadUrl: string } | null {
  for (const asset of Array.isArray(assets) ? assets : []) {
    const name = typeof asset?.name === 'string' ? asset.name : '';
    const url = typeof asset?.browser_download_url === 'string' ? asset.browser_download_url : '';
    if (
      /windows-amd64\.zip$/i.test(name) &&
      !/legacy/i.test(name) &&
      /^https:\/\/(?:github\.com|objects\.githubusercontent\.com)\//i.test(url)
    ) {
      return { name, downloadUrl: url };
    }
  }
  return null;
}

export function isVpnProtocol(
  proto: ProxyNodeDiagnostic['protocol']
): proto is VpnProtocol {
  return (
    proto === 'vless' ||
    proto === 'trojan' ||
    proto === 'shadowsocks' ||
    proto === 'vmess' ||
    proto === 'hysteria2' ||
    proto === 'wireguard'
  );
}
