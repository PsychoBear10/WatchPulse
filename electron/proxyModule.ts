import * as fs from 'node:fs/promises';
import * as netSocket from 'node:net';
import * as path from 'node:path';
import { app, net, session as electronSession } from 'electron';
import { isCloudflareChallengeResponse } from './cbexplorerHelpers';
import { diagLog } from './diagnosticLogger';
import { liveHlsRelay, RelayFetcher } from './liveHlsRelay';
import {
  classifyCountryToProxyZone,
  detectGeoBlockSignal,
  getBaseZoneId,
  getProxyZoneDefinition,
  getSiblingSlotId,
  normalizeDisabledProxyZones,
  normalizeProxyUrl,
  PROXY_ZONES,
  rankUnifiedPoolForFailover,
  toChromiumProxyRules,
} from './proxyModuleHelpers';
import {
  buildPsiphonOutbound,
  getPsiphonRegionsForSlot,
  isVpnSchemeUri,
  ParsedVpnNode,
  parseSingBoxSubscriptionJson,
  parseVpnNodeUri,
  parseVpnSubscriptionText,
  parseWireGuardConfToSingBoxOutbound,
  rankVpnCandidatesForZone,
  SingBoxRouteEntry,
} from './singBoxConfigHelpers';
import { detectListeningLocalVpnPorts, SingBoxEngine } from './singBoxEngine';
import {
  LiveRoomInfo,
  LiveStreamResolveResult,
  ProxyEligibilityStatus,
  ProxyModuleSettings,
  ProxyModuleStatusSnapshot,
  ProxyNodeDiagnostic,
  ProxyZoneId,
} from './types';

export const DEFAULT_PROXY_MODULE_SETTINGS: ProxyModuleSettings = {
  enabled: false,
  autoFreePoolEnabled: true,
  psiphonEnabled: true,
  freeProxyQualityCap: '480p',
  customProxies: [],
  disabledZones: [],
};

const POOL_CACHE_TTL_MS = 25 * 60_000;
const QUARANTINE_TTL_MS = 45 * 60_000;
const PSIPHON_QUARANTINE_TTL_MS = 3 * 60_000;
const OFFLINE_MODEL_COOLDOWN_MS = 90_000;
const PROBE_TIMEOUT_MS = 5_500;
const SETTINGS_POLL_MS = 45_000;
const BG_POLL_MS = 5 * 60_000;
const BG_HUNT_TICK_MS = 35_000;
const HOST_PROXY_CF_COOLDOWN_MS = 5 * 60_000;
const MAX_HUNT_VPN_CANDIDATES = 24;
const PROBE_BATCH_SIZE = 8;
const TCP_PRESCREEN_MAX = 48;
const TCP_PRESCREEN_TIMEOUT_MS = 1_100;
const TCP_PRESCREEN_CONCURRENCY = 16;
const GEO_IP_CACHE_LIMIT = 4_000;
const PROXY_CACHE_FILE_NAME = 'proxy-cache.json';

const BASE_ZONE_PORT = 28101;
const BASE_CUSTOM_PORT = 28130;
const BASE_PROBE_PORT = 28200;

const ZONE_INDEX_MAP = new Map<ProxyZoneId, number>(
  PROXY_ZONES.map((z, idx) => [z.id, idx])
);

const DEFAULT_COMMUNITY_SUBSCRIPTIONS: Array<{
  name: string;
  url: string;
  fallbackUrl?: string;
  kind: 'singbox_json' | 'uri_text';
  timeoutMs?: number;
}> = [
  // Existing core feeds (jsDelivr CDN primary + raw fallback)
  {
    name: 'au1rxx',
    url: 'https://cdn.jsdelivr.net/gh/Au1rxx/free-vpn-subscriptions@main/output/singbox.json',
    kind: 'singbox_json',
  },
  {
    name: 'barryfar',
    url: 'https://cdn.jsdelivr.net/gh/barry-far/V2ray-Config@main/All_Configs_Sub.txt',
    fallbackUrl: 'https://raw.githubusercontent.com/barry-far/V2ray-Config/main/All_Configs_Sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'barryfar_vless',
    url: 'https://cdn.jsdelivr.net/gh/barry-far/V2ray-Config@main/Splitted-By-Protocol/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'barryfar_trojan',
    url: 'https://cdn.jsdelivr.net/gh/barry-far/V2ray-Config@main/Splitted-By-Protocol/trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'nomorewalls',
    url: 'https://cdn.jsdelivr.net/gh/peasoft/NoMoreWalls@master/list.txt',
    fallbackUrl: 'https://raw.githubusercontent.com/peasoft/NoMoreWalls/master/list.txt',
    kind: 'uri_text',
  },
  {
    name: 'v2rayaggregator',
    url: 'https://cdn.jsdelivr.net/gh/mahdibland/V2RayAggregator@master/sub/sub_merge.txt',
    fallbackUrl: 'https://raw.githubusercontent.com/mahdibland/V2RayAggregator/master/sub/sub_merge.txt',
    kind: 'uri_text',
  },
  {
    name: 'epodonios',
    url: 'https://raw.githubusercontent.com/Epodonios/v2ray-configs/main/All_Configs_Sub.txt',
    kind: 'uri_text',
    timeoutMs: 6_000,
  },
  // Added 26+ live-verified open-source repositories via fast jsDelivr CDN
  {
    name: 'kamaji',
    url: 'https://cdn.jsdelivr.net/gh/shabane/kamaji@master/hub/merged.txt',
    kind: 'uri_text',
  },
  {
    name: 'mineral',
    url: 'https://cdn.jsdelivr.net/gh/LalatinaHub/Mineral@master/result/nodes',
    kind: 'uri_text',
  },
  {
    name: 'solispirit',
    url: 'https://cdn.jsdelivr.net/gh/SoliSpirit/v2ray-configs@main/all_configs.txt',
    kind: 'uri_text',
  },
  {
    name: 'tgparse',
    url: 'https://cdn.jsdelivr.net/gh/Surfboardv2ray/TGParse@main/splitted/mixed',
    kind: 'uri_text',
  },
  {
    name: 'coldwater',
    url: 'https://cdn.jsdelivr.net/gh/coldwater-10/V2RayAggregator@master/sub/sub_merge.txt',
    kind: 'uri_text',
  },
  {
    name: 'hamedcode',
    url: 'https://cdn.jsdelivr.net/gh/hamedcode/port-based-v2ray-configs@main/sub/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'matinghanbari',
    url: 'https://cdn.jsdelivr.net/gh/MatinGhanbari/v2ray-configs@main/subscriptions/v2ray/all_sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'mrvcoder',
    url: 'https://cdn.jsdelivr.net/gh/mrvcoder/V2rayCollector@main/mixed_iran.txt',
    kind: 'uri_text',
  },
  {
    name: 'aliilapro_sub',
    url: 'https://cdn.jsdelivr.net/gh/ALIILAPRO/v2rayNG-Config@main/sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'aliilapro_srv',
    url: 'https://cdn.jsdelivr.net/gh/ALIILAPRO/v2rayNG-Config@main/server.txt',
    kind: 'uri_text',
  },
  {
    name: 'nyeinkokoaung',
    url: 'https://cdn.jsdelivr.net/gh/nyeinkokoaung404/V2ray-Configs@main/All_Configs_Sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'kobabi_sb',
    url: 'https://cdn.jsdelivr.net/gh/liketolivefree/kobabi@main/singbox.json',
    kind: 'singbox_json',
  },
  {
    name: 'kobabi_txt',
    url: 'https://cdn.jsdelivr.net/gh/liketolivefree/kobabi@main/sub_all.txt',
    kind: 'uri_text',
  },
  {
    name: 'ssaggregator',
    url: 'https://cdn.jsdelivr.net/gh/mahdibland/ShadowsocksAggregator@master/sub/sub_merge.txt',
    kind: 'uri_text',
  },
  {
    name: 'nirevil',
    url: 'https://cdn.jsdelivr.net/gh/NiREvil/vless@main/sub/SSTime',
    kind: 'uri_text',
  },
  {
    name: 'subcrawler',
    url: 'https://cdn.jsdelivr.net/gh/Leon406/SubCrawler@main/sub/share/v2',
    kind: 'uri_text',
  },
  {
    name: 'argh94',
    url: 'https://cdn.jsdelivr.net/gh/Argh94/V2RayAutoConfig@main/configs/Vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'youfoundamin',
    url: 'https://cdn.jsdelivr.net/gh/youfoundamin/V2rayCollector@main/mixed_iran.txt',
    kind: 'uri_text',
  },
  {
    name: 'danialsamadi',
    url: 'https://cdn.jsdelivr.net/gh/Danialsamadi/v2go@main/Splitted-By-Protocol/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'ermaozi',
    url: 'https://cdn.jsdelivr.net/gh/ermaozi/get_subscribe@main/subscribe/v2ray.txt',
    kind: 'uri_text',
  },
  {
    name: 'iboxz',
    url: 'https://cdn.jsdelivr.net/gh/iboxz/free-v2ray-collector@main/main/mix',
    kind: 'uri_text',
  },
  {
    name: 'v2rayroot',
    url: 'https://cdn.jsdelivr.net/gh/V2RayRoot/V2RayConfig@main/Config/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'surfboard_eternity',
    url: 'https://cdn.jsdelivr.net/gh/Surfboardv2ray/v2ray-worker-sub@main/Eternity',
    kind: 'uri_text',
  },
  {
    name: 'patterniha',
    url: 'https://cdn.jsdelivr.net/gh/patterniha/Free-Configs@main/configs.txt',
    kind: 'uri_text',
  },
  {
    name: 'radikal_top100',
    url: 'https://cdn.jsdelivr.net/gh/0xRadikal/Free-v2ray-Configs@main/top100.txt',
    kind: 'uri_text',
  },
  {
    name: 'pawdroid',
    url: 'https://cdn.jsdelivr.net/gh/Pawdroid/Free-servers@main/sub',
    kind: 'uri_text',
  },
  {
    name: 'freefq',
    url: 'https://cdn.jsdelivr.net/gh/freefq/free@master/v2',
    kind: 'uri_text',
  },
  {
    name: 'wlget',
    url: 'https://cdn.jsdelivr.net/gh/WLget/V2Ray_configs_64@master/content.txt',
    kind: 'uri_text',
  },
  // Extra verified protocol splits on core repositories
  {
    name: 'au1rxx_b64',
    url: 'https://cdn.jsdelivr.net/gh/Au1rxx/free-vpn-subscriptions@main/output/v2ray-base64.txt',
    kind: 'uri_text',
  },
  {
    name: 'nomorewalls_raw',
    url: 'https://cdn.jsdelivr.net/gh/peasoft/NoMoreWalls@master/list_raw.txt',
    kind: 'uri_text',
  },
  {
    name: 'v2rayaggregator_eternity',
    url: 'https://cdn.jsdelivr.net/gh/mahdibland/V2RayAggregator@master/Eternity',
    kind: 'uri_text',
  },
  {
    name: 'danialsamadi_sub1',
    url: 'https://cdn.jsdelivr.net/gh/Danialsamadi/v2go@main/Sub1.txt',
    kind: 'uri_text',
  },
  {
    name: 'danialsamadi_sub2',
    url: 'https://cdn.jsdelivr.net/gh/Danialsamadi/v2go@main/Sub2.txt',
    kind: 'uri_text',
  },
  {
    name: 'tgparse_vless',
    url: 'https://cdn.jsdelivr.net/gh/Surfboardv2ray/TGParse@main/splitted/vless',
    kind: 'uri_text',
  },
  {
    name: 'hamedcode_trojan',
    url: 'https://cdn.jsdelivr.net/gh/hamedcode/port-based-v2ray-configs@main/sub/trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'hamedcode_ss',
    url: 'https://cdn.jsdelivr.net/gh/hamedcode/port-based-v2ray-configs@main/sub/ss.txt',
    kind: 'uri_text',
  },
  {
    name: 'youfoundamin_vless',
    url: 'https://cdn.jsdelivr.net/gh/youfoundamin/V2rayCollector@main/vless_iran.txt',
    kind: 'uri_text',
  },
  {
    name: 'argh94_trojan',
    url: 'https://cdn.jsdelivr.net/gh/Argh94/V2RayAutoConfig@main/configs/Trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'v2rayroot_trojan',
    url: 'https://cdn.jsdelivr.net/gh/V2RayRoot/V2RayConfig@main/Config/trojan.txt',
    kind: 'uri_text',
  },
  // +50 newly verified open-source repositories via cdn.jsdelivr.net (81 total unique repos)
  {
    name: 'kort0881',
    url: 'https://cdn.jsdelivr.net/gh/kort0881/vpn-vless-configs-russia@main/data/githubmirror/clean/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'dukemehdi',
    url: 'https://cdn.jsdelivr.net/gh/DukeMehdi/FreeList-V2ray-Configs@main/Configs/All-DukeMehdi-Configs.txt',
    kind: 'uri_text',
  },
  {
    name: 'mashreghi',
    url: 'https://cdn.jsdelivr.net/gh/M-Mashreghi/Free-V2ray-Collector@main/All_Configs_Sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'vestranet',
    url: 'https://cdn.jsdelivr.net/gh/MustafaBaqer/VestraNet-Nodes@main/subscriptions/mix-base64.txt',
    kind: 'uri_text',
  },
  {
    name: 'looomix',
    url: 'https://cdn.jsdelivr.net/gh/looomix/Node-Configs@main/configs/protocols/AllProtocols.b64.txt',
    kind: 'uri_text',
  },
  {
    name: 'pypscfg',
    url: 'https://cdn.jsdelivr.net/gh/AmazingCoderA/PypsCFG@main/output/WhiteFiltredHy2VlessTrojan.b64',
    kind: 'uri_text',
  },
  {
    name: 'barabama',
    url: 'https://cdn.jsdelivr.net/gh/Barabama/FreeNodes@main/nodes/nodev2ray.txt',
    kind: 'uri_text',
  },
  {
    name: 'freenodess_sb',
    url: 'https://cdn.jsdelivr.net/gh/freenodess/freenodess@main/nodes/singbox.json',
    kind: 'singbox_json',
  },
  {
    name: 'proxify',
    url: 'https://cdn.jsdelivr.net/gh/Firmfox/Proxify@main/v2ray_configs/separated_by_protocol/mixed.txt',
    kind: 'uri_text',
  },
  {
    name: 'sylphnet',
    url: 'https://cdn.jsdelivr.net/gh/ProblemTheCode/SylphNet-public@main/sub/sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'configforge',
    url: 'https://cdn.jsdelivr.net/gh/ShatakVPN/ConfigForge-V2Ray@main/configs/all.txt',
    kind: 'uri_text',
  },
  {
    name: 'configforge_vless',
    url: 'https://cdn.jsdelivr.net/gh/ShatakVPN/ConfigForge-V2Ray@main/configs/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'topfreeproxy',
    url: 'https://cdn.jsdelivr.net/gh/VPN-Subcription-Links/ClashX-V2Ray-TopFreeProxy@main/combine/v2ray.config.txt',
    kind: 'uri_text',
  },
  {
    name: 'yawstar_sb',
    url: 'https://cdn.jsdelivr.net/gh/YawStar/Proxy-Hunter@main/configs/singbox_configs_all.json',
    kind: 'singbox_json',
  },
  {
    name: 'kasesm',
    url: 'https://cdn.jsdelivr.net/gh/kasesm/Free-Config@main/vless_sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'derafsh',
    url: 'https://cdn.jsdelivr.net/gh/Mehinator/Derafsh@main/derafsh_sub.txt',
    kind: 'uri_text',
  },
  {
    name: 't3stacc',
    url: 'https://cdn.jsdelivr.net/gh/T3stAcc/V2Ray@main/All_Configs_Sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'miladtahanian',
    url: 'https://cdn.jsdelivr.net/gh/miladtahanian/Config-Collector@main/mixed_iran.txt',
    kind: 'uri_text',
  },
  {
    name: 'bahemmat',
    url: 'https://cdn.jsdelivr.net/gh/MohammadBahemmat/V2ray-Collector@main/servers/vless_servers.txt',
    kind: 'uri_text',
  },
  {
    name: 'aviamastersgh',
    url: 'https://cdn.jsdelivr.net/gh/aviamastersgh/vpn-free-russia@main/verified_configs.txt',
    kind: 'uri_text',
  },
  {
    name: 'tssf_fly',
    url: 'https://cdn.jsdelivr.net/gh/ts-sf/fly@main/v2',
    kind: 'uri_text',
  },
  {
    name: 'mosifree',
    url: 'https://cdn.jsdelivr.net/gh/Mosifree/-FREE2CONFIG@main/Reality',
    kind: 'uri_text',
  },
  {
    name: 'mosifree_vless',
    url: 'https://cdn.jsdelivr.net/gh/Mosifree/-FREE2CONFIG@main/Vless',
    kind: 'uri_text',
  },
  {
    name: 'v2rayextractor',
    url: 'https://cdn.jsdelivr.net/gh/arshiacomplus/v2rayExtractor@main/mix/sub.html',
    kind: 'uri_text',
  },
  {
    name: 'r3zarahimi',
    url: 'https://cdn.jsdelivr.net/gh/R3ZARAHIMI/tg-v2ray-configs-every2h@main/Original-Configs.txt',
    kind: 'uri_text',
  },
  {
    name: 'mahankenway',
    url: 'https://cdn.jsdelivr.net/gh/MahanKenway/Freedom-V2Ray@main/configs/vless_sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'scalavpn',
    url: 'https://cdn.jsdelivr.net/gh/zxcDeadinsulte/scalavpn-configs@main/sub/free_sub',
    kind: 'uri_text',
  },
  {
    name: 'alirewa',
    url: 'https://cdn.jsdelivr.net/gh/Alirewa/V2ray-Configs@main/sub1.txt',
    kind: 'uri_text',
  },
  {
    name: 'morteza_v2',
    url: 'https://cdn.jsdelivr.net/gh/morteza-v2/free-v2ray-irancell-config@main/Sub1.txt',
    kind: 'uri_text',
  },
  {
    name: 'roosterkid',
    url: 'https://cdn.jsdelivr.net/gh/roosterkid/openproxylist@main/V2RAY_RAW.txt',
    kind: 'uri_text',
  },
  {
    name: 'thordata',
    url: 'https://cdn.jsdelivr.net/gh/Thordata/awesome-free-proxy-list@main/proxies/v2ray/all.txt',
    kind: 'uri_text',
  },
  {
    name: 'idolvpn',
    url: 'https://cdn.jsdelivr.net/gh/Idolvpn/Automate-V2ray-Config-Collector@main/configs/mix.txt',
    kind: 'uri_text',
  },
  {
    name: 'shayanthn_sb',
    url: 'https://cdn.jsdelivr.net/gh/Shayanthn/V2ray-Tester-Pro@main/subscriptions/singbox.json',
    kind: 'singbox_json',
  },
  {
    name: 'freeharbor_sb',
    url: 'https://cdn.jsdelivr.net/gh/Leechuihui/FreeHarbor@main/clients/singbox.json',
    kind: 'singbox_json',
  },
  {
    name: 'snakem982',
    url: 'https://cdn.jsdelivr.net/gh/snakem982/proxypool@main/source/v2ray-2.txt',
    kind: 'uri_text',
  },
  {
    name: 'solvpn',
    url: 'https://cdn.jsdelivr.net/gh/SoliSpirit/SolVPN@main/Subscribes/sub1.txt',
    kind: 'uri_text',
  },
  {
    name: 'flarefeed',
    url: 'https://cdn.jsdelivr.net/gh/svinakraft-maker/FlareFeed@main/public/trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'andrejewild',
    url: 'https://cdn.jsdelivr.net/gh/Andrejewild/hiddify-singbox-configs-ru@main/sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'lm705_vair',
    url: 'https://cdn.jsdelivr.net/gh/lm705/vair@dev/vless_alive.txt',
    kind: 'uri_text',
  },
  {
    name: 'igareck',
    url: 'https://cdn.jsdelivr.net/gh/igareck/vpn-configs-for-russia@main/Export/Base64/PROXIES_ONLY/WHITE-CIDR-RU-all-base64.txt',
    kind: 'uri_text',
  },
  {
    name: 'mhditaheri',
    url: 'https://cdn.jsdelivr.net/gh/MhdiTaheri/V2rayCollector@main/sub/trojan',
    kind: 'uri_text',
  },
  {
    name: 'morpheusadam_sb',
    url: 'https://cdn.jsdelivr.net/gh/morpheusadam/v2ray-config@main/tools/SpoonBoy/custom-singbox-sub.json',
    kind: 'singbox_json',
  },
  {
    name: 'geekspot',
    url: 'https://cdn.jsdelivr.net/gh/geek-spot/Free-Config@main/trojan',
    kind: 'uri_text',
  },
  {
    name: 'gfpcom',
    url: 'https://cdn.jsdelivr.net/gh/gfpcom/free-proxy-list@main/sources/vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'mohammadaz2',
    url: 'https://cdn.jsdelivr.net/gh/mohammadaz2/v2rayConfigsForYou@main/sub/trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'vxiaov',
    url: 'https://cdn.jsdelivr.net/gh/vxiaov/free_proxies@main/links.txt',
    kind: 'uri_text',
  },
  {
    name: 'mohamadfg',
    url: 'https://cdn.jsdelivr.net/gh/mohamadfg-dev/telegram-v2ray-configs-collector@main/category/trojan.txt',
    kind: 'uri_text',
  },
  {
    name: 'leilaomi',
    url: 'https://cdn.jsdelivr.net/gh/LeilaoMi/AutoMergePublicNodes-Optimized@main/output/by_protocol/verified_vless.txt',
    kind: 'uri_text',
  },
  {
    name: 'wenxig_alvin',
    url: 'https://cdn.jsdelivr.net/gh/wenxig/alvin9999-sub@main/data/sub.txt',
    kind: 'uri_text',
  },
  {
    name: 'such757_sb',
    url: 'https://cdn.jsdelivr.net/gh/such757/freeip@main/output/by-country/singbox-AT.json',
    kind: 'singbox_json',
  },
  {
    name: 'mokafela',
    url: 'https://cdn.jsdelivr.net/gh/Mokafela/Config-Finder@master/split/sub-AF.txt',
    kind: 'uri_text',
  },
  {
    name: 'everyday_vpn',
    url: 'https://cdn.jsdelivr.net/gh/Everyday-VPN/Everyday-VPN@main/subscription/main.txt',
    kind: 'uri_text',
  },
];

const CB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

interface ActivePartitionEntry {
  proxyUrl: string;
  partitionName: string;
  ses: Electron.Session;
  fetcher: RelayFetcher;
  username?: string;
  password?: string;
}

interface CachedVerifiedZoneOutbound {
  outbound: Record<string, unknown>;
  protocol: ProxyNodeDiagnostic['protocol'];
  transportLabel: string;
  countryCode?: string;
  sourceName: string;
}

interface PersistedProxyCacheFile {
  version: 1;
  savedAt: string;
  geoIp: Record<string, string>;
  quarantined: Record<string, number>;
  lastVerifiedZoneOutbounds: Partial<Record<ProxyZoneId, CachedVerifiedZoneOutbound>>;
  sourceStats: Record<string, { wins: number; fails: number }>;
}

export class ProxyModuleManager {
  private settings: ProxyModuleSettings = { ...DEFAULT_PROXY_MODULE_SETTINGS };
  private optedInModels = new Map<
    string,
    { geoProxyFallback: boolean; preferredProxyRegion?: string; lastWorkingProxyRegion?: string }
  >();
  private geoIpCache = new Map<string, string>();
  /** Persistent daemon strictly for locked CB-Verified & custom tunnels (28101..28199). Zero restarts while hunting! */
  private singBox: SingBoxEngine;
  /** Isolated background hunter daemon for probing candidates (28200+) without disturbing active tunnels. */
  private hunterEngine: SingBoxEngine;
  private zoneSlots = new Map<ProxyZoneId, ProxyNodeDiagnostic>();
  private customSlots = new Map<string, ProxyNodeDiagnostic>();
  private zoneOutbounds = new Map<ProxyZoneId, Record<string, unknown>>();
  private customOutbounds = new Map<string, Record<string, unknown>>();
  private autoDisabledZones = new Map<ProxyZoneId, number>();
  private poolGeneration = 0;
  private lastPoolDigest = '';
  private bgHuntCursor = 0;
  private lastVerifiedZoneOutbounds = new Map<ProxyZoneId, CachedVerifiedZoneOutbound>();
  private sourceStats = new Map<string, { wins: number; fails: number }>();
  private cacheLoaded = false;
  private cacheLoadPromise: Promise<void> | null = null;
  private cacheFlushTimer: NodeJS.Timeout | null = null;
  private hostProxyCfCooldowns = new Map<string, number>();
  private partitions = new Map<string, ActivePartitionEntry>();
  private vpnPoolCache: ParsedVpnNode[] = [];
  private vpnPoolFetchedAtMs = 0;
  private poolFetchPromise: Promise<ParsedVpnNode[]> | null = null;
  private lastPoolFetchAtIso: string | undefined;
  private quarantinedIds = new Map<string, number>();
  private modelOfflineCooldowns = new Map<string, number>();
  private scanningCount = 0;
  private refreshAllPromise: Promise<ProxyModuleStatusSnapshot> | null = null;
  private zoneHuntInFlight = new Map<ProxyZoneId, Promise<ProxyNodeDiagnostic>>();
  private proxyAuthByHostPort = new Map<string, { username: string; password: string }>();
  private settingsMonitorTimer: NodeJS.Timeout | null = null;
  private settingsMonitorOpen = false;
  private bgMonitorTimer: NodeJS.Timeout | null = null;
  private bgHuntTimer: NodeJS.Timeout | null = null;
  private onStatusChanged: ((snap: ProxyModuleStatusSnapshot) => void) | null = null;
  private onModelRouteLearned:
    | ((username: string, proxyRegionId: string) => void)
    | null = null;

  constructor(opts?: {
    onStatusChanged?: (snap: ProxyModuleStatusSnapshot) => void;
    onModelRouteLearned?: (username: string, proxyRegionId: string) => void;
  }) {
    this.onStatusChanged = opts?.onStatusChanged ?? null;
    this.onModelRouteLearned = opts?.onModelRouteLearned ?? null;
    this.singBox = new SingBoxEngine({
      onStatusChanged: () => this.emitStatus(),
      configFileName: 'active-config.json',
    });
    this.hunterEngine = new SingBoxEngine({
      configFileName: 'hunter-config.json',
    });
    app.on('login', this.handleAppProxyLogin);
    for (const z of PROXY_ZONES) {
      this.zoneSlots.set(z.id, {
        id: z.id,
        kind: 'zone',
        zoneId: z.id,
        zoneLabel: z.label,
        proxyUrl: '',
        protocol: 'vless',
        pingMs: null,
        eligibility: 'untested',
      });
    }
    void this.ensureCacheLoaded();
  }

  private getCacheFilePath(): string {
    return path.join(app.getPath('userData'), PROXY_CACHE_FILE_NAME);
  }

  private ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return Promise.resolve();
    if (this.cacheLoadPromise) return this.cacheLoadPromise;
    this.cacheLoadPromise = (async () => {
      try {
        const raw = await fs.readFile(this.getCacheFilePath(), 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedProxyCacheFile>;
        const now = Date.now();
        if (parsed?.geoIp && typeof parsed.geoIp === 'object') {
          for (const [ip, cc] of Object.entries(parsed.geoIp)) {
            if (typeof cc === 'string' && cc.length === 2 && this.geoIpCache.size < GEO_IP_CACHE_LIMIT) {
              this.geoIpCache.set(ip, cc.toUpperCase());
            }
          }
        }
        if (parsed?.quarantined && typeof parsed.quarantined === 'object') {
          for (const [k, until] of Object.entries(parsed.quarantined)) {
            if (typeof until === 'number' && Number.isFinite(until) && until > now) {
              this.quarantinedIds.set(k, until);
            }
          }
        }
        if (parsed?.lastVerifiedZoneOutbounds && typeof parsed.lastVerifiedZoneOutbounds === 'object') {
          for (const [zId, rec] of Object.entries(parsed.lastVerifiedZoneOutbounds)) {
            if (rec && typeof rec === 'object' && rec.outbound) {
              this.lastVerifiedZoneOutbounds.set(
                zId as ProxyZoneId,
                rec as CachedVerifiedZoneOutbound
              );
            }
          }
        }
        if (parsed?.sourceStats && typeof parsed.sourceStats === 'object') {
          for (const [src, st] of Object.entries(parsed.sourceStats)) {
            if (st && typeof st.wins === 'number' && typeof st.fails === 'number') {
              this.sourceStats.set(src, {
                wins: Math.max(0, Math.min(500, st.wins)),
                fails: Math.max(0, Math.min(500, st.fails)),
              });
            }
          }
        }
      } catch {
        // first boot or unreadable cache
      } finally {
        this.cacheLoaded = true;
      }
    })();
    return this.cacheLoadPromise;
  }

  private scheduleCacheFlush(): void {
    if (this.cacheFlushTimer) return;
    this.cacheFlushTimer = setTimeout(() => {
      this.cacheFlushTimer = null;
      void this.flushCacheNow();
    }, 10_000);
    this.cacheFlushTimer.unref?.();
  }

  private async flushCacheNow(): Promise<void> {
    if (this.cacheFlushTimer) {
      clearTimeout(this.cacheFlushTimer);
      this.cacheFlushTimer = null;
    }
    try {
      this.pruneExpiredQuarantines();
      const geoEntries = Array.from(this.geoIpCache.entries()).slice(-GEO_IP_CACHE_LIMIT);
      const quarantinedEntries = Array.from(this.quarantinedIds.entries()).slice(-GEO_IP_CACHE_LIMIT);
      const payload: PersistedProxyCacheFile = {
        version: 1,
        savedAt: new Date().toISOString(),
        geoIp: Object.fromEntries(geoEntries),
        quarantined: Object.fromEntries(quarantinedEntries),
        lastVerifiedZoneOutbounds: Object.fromEntries(this.lastVerifiedZoneOutbounds.entries()),
        sourceStats: Object.fromEntries(this.sourceStats.entries()),
      };
      const filePath = this.getCacheFilePath();
      const tmpPath = `${filePath}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(payload), 'utf8');
      await fs.rename(tmpPath, filePath);
    } catch {
      // non-fatal cache flush error
    }
  }

  private recordSourceOutcome(sourceName: string | undefined, won: boolean): void {
    if (!sourceName) return;
    const prev = this.sourceStats.get(sourceName) ?? { wins: 0, fails: 0 };
    const next = won
      ? { wins: Math.min(500, prev.wins + 1), fails: prev.fails }
      : { wins: prev.wins, fails: Math.min(500, prev.fails + 1) };
    this.sourceStats.set(sourceName, next);
    this.scheduleCacheFlush();
  }

  private getSourceScoreMap(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [src, st] of this.sourceStats.entries()) {
      out[src] = st.wins * 3 - st.fails;
    }
    return out;
  }

  private async preScreenTcpNodes(
    candidates: ParsedVpnNode[]
  ): Promise<Array<{ node: ParsedVpnNode; tcpPingMs: number }>> {
    const slice = candidates.slice(0, TCP_PRESCREEN_MAX);
    if (slice.length === 0) return [];
    const results: Array<{ node: ParsedVpnNode; tcpPingMs: number }> = [];
    let cursor = 0;

    const testOne = (node: ParsedVpnNode): Promise<number | null> =>
      new Promise((resolve) => {
        const started = Date.now();
        const sock = netSocket.createConnection({
          host: node.server,
          port: node.serverPort,
        });
        let settled = false;
        const done = (val: number | null) => {
          if (settled) return;
          settled = true;
          sock.destroy();
          resolve(val);
        };
        sock.setTimeout(TCP_PRESCREEN_TIMEOUT_MS);
        sock.once('connect', () => done(Math.max(1, Date.now() - started)));
        sock.once('timeout', () => done(null));
        sock.once('error', () => done(null));
      });

    const workers = Array.from(
      { length: Math.min(TCP_PRESCREEN_CONCURRENCY, slice.length) },
      async () => {
        while (cursor < slice.length) {
          const node = slice[cursor++];
          const rtt = await testOne(node);
          if (rtt !== null) {
            results.push({ node, tcpPingMs: rtt });
          } else {
            this.quarantineKey(node.id);
            this.recordSourceOutcome(node.sourceName, false);
          }
        }
      }
    );
    await Promise.all(workers);
    return results.sort((a, b) => a.tcpPingMs - b.tcpPingMs);
  }

  private handleAppProxyLogin = (
    event: Electron.Event,
    _webContents: Electron.WebContents,
    _request: Electron.AuthenticationResponseDetails,
    authInfo: Electron.AuthInfo,
    callback: (username?: string, password?: string) => void
  ): void => {
    if (!authInfo?.isProxy || !authInfo.host) return;
    const creds = this.proxyAuthByHostPort.get(
      `${authInfo.host.toLowerCase()}:${authInfo.port}`
    );
    if (creds) {
      event.preventDefault();
      callback(creds.username, creds.password);
    }
  };

  getSettings(): ProxyModuleSettings {
    return this.settings;
  }

  updateConfig(
    nextSettings: ProxyModuleSettings | undefined,
    models: Array<{
      username: string;
      geoProxyFallback?: boolean;
      preferredProxyRegion?: string;
      lastWorkingProxyRegion?: string;
    }>
  ): void {
    const clean = nextSettings ?? DEFAULT_PROXY_MODULE_SETTINGS;
    const prevCustomIds = new Set(this.settings.customProxies.map((c) => c.id));
    const wasEnabled = this.settings.enabled;
    this.settings = {
      enabled: Boolean(clean.enabled),
      autoFreePoolEnabled: clean.autoFreePoolEnabled !== false,
      psiphonEnabled: clean.psiphonEnabled !== false,
      freeProxyQualityCap: clean.freeProxyQualityCap || '480p',
      customProxies: Array.isArray(clean.customProxies) ? clean.customProxies : [],
      disabledZones: normalizeDisabledProxyZones(clean.disabledZones),
      singBoxPath: clean.singBoxPath,
      customSubscriptions: Array.isArray(clean.customSubscriptions)
        ? clean.customSubscriptions
        : [],
    };
    this.singBox.setCustomPath(this.settings.singBoxPath);
    this.hunterEngine.setCustomPath(this.settings.singBoxPath);

    const activeCustomIds = new Set<string>();
    const newlyAddedCustomIds: string[] = [];
    let customPortOffset = 0;

    for (const entry of this.settings.customProxies) {
      activeCustomIds.add(entry.id);
      const parsedVpn = isVpnSchemeUri(entry.url)
        ? entry.url.includes('[Interface]')
          ? parseWireGuardConfToSingBoxOutbound(entry.url, entry.label?.trim() || 'WireGuard VPN')
          : parseVpnNodeUri(entry.url, 'custom_uri')
        : null;
      const prev = this.customSlots.get(entry.id);

      if (parsedVpn) {
        const localPort = BASE_CUSTOM_PORT + customPortOffset++;
        const localMixedUrl = `http://127.0.0.1:${localPort}`;
        this.customOutbounds.set(entry.id, parsedVpn.outbound);
        this.customSlots.set(entry.id, {
          id: entry.id,
          kind: 'custom',
          zoneLabel: entry.label?.trim() || parsedVpn.label,
          proxyUrl: localMixedUrl,
          protocol: parsedVpn.protocol,
          transportLabel: parsedVpn.transportLabel,
          countryCode: parsedVpn.countryCode,
          pingMs: prev?.proxyUrl === localMixedUrl ? prev.pingMs : null,
          eligibility: prev?.proxyUrl === localMixedUrl ? prev.eligibility : 'untested',
          lastCheckedAt: prev?.lastCheckedAt,
          lastError: prev?.lastError,
        });
        if (!prevCustomIds.has(entry.id) && entry.enabled) {
          newlyAddedCustomIds.push(entry.id);
        }
      } else {
        this.customOutbounds.delete(entry.id);
        const norm = normalizeProxyUrl(entry.url);
        const urlStr = norm.ok ? norm.url : entry.url;
        this.customSlots.set(entry.id, {
          id: entry.id,
          kind: 'custom',
          zoneLabel: entry.label?.trim() || 'Custom Proxy',
          proxyUrl: urlStr,
          protocol: norm.ok ? norm.protocol : 'http',
          transportLabel: norm.ok ? norm.protocol.toUpperCase() : undefined,
          pingMs: prev?.proxyUrl === urlStr ? prev.pingMs : null,
          eligibility: prev?.proxyUrl === urlStr ? prev.eligibility : 'untested',
          lastCheckedAt: prev?.lastCheckedAt,
          lastError: norm.ok ? prev?.lastError : norm.error,
        });
        if (!prevCustomIds.has(entry.id) && entry.enabled && norm.ok) {
          newlyAddedCustomIds.push(entry.id);
        }
      }
    }

    for (const existingId of Array.from(this.customSlots.keys())) {
      if (!activeCustomIds.has(existingId)) {
        this.customSlots.delete(existingId);
        this.customOutbounds.delete(existingId);
      }
    }

    this.optedInModels.clear();
    for (const m of models) {
      if (m.geoProxyFallback) {
        const cleanU = m.username.trim().toLowerCase();
        this.optedInModels.set(cleanU, {
          geoProxyFallback: true,
          preferredProxyRegion: m.preferredProxyRegion?.trim() || undefined,
          lastWorkingProxyRegion: m.lastWorkingProxyRegion?.trim() || undefined,
        });
      }
    }

    this.reconcileBackgroundTimer();

    const disabledSet = new Set(this.settings.disabledZones);
    if ((!wasEnabled && this.settings.enabled) || (this.settings.enabled && this.settingsMonitorOpen)) {
      const anyFreshUntested = PROXY_ZONES.some((z) => {
        if (disabledSet.has(z.id)) return false;
        const slot = this.zoneSlots.get(z.id);
        return !slot || (slot.eligibility === 'untested' && !slot.lastCheckedAt);
      });
      if (anyFreshUntested) {
        void this.refreshAll(false);
      }
    }
    if (this.settings.enabled && newlyAddedCustomIds.length > 0) {
      for (const cid of newlyAddedCustomIds) {
        void this.refreshCustomSlot(cid);
      }
    }

    this.emitStatus();
  }

  getStatusSnapshot(): ProxyModuleStatusSnapshot {
    const sb = this.singBox.getStatus();
    return {
      enabled: this.settings.enabled,
      autoFreePoolEnabled: this.settings.autoFreePoolEnabled,
      scanning: this.scanningCount > 0,
      lastPoolFetchAt: this.lastPoolFetchAtIso,
      engineState: sb.state,
      engineVersion: sb.version,
      enginePath: sb.binaryPath,
      engineError: sb.error,
      supportsPsiphon: sb.supportsPsiphon,
      vpnNodesAvailable: this.vpnPoolCache.length,
      zoneSlots: PROXY_ZONES.map((z) => this.zoneSlots.get(z.id)!),
      customSlots: this.settings.customProxies
        .map((c) => this.customSlots.get(c.id))
        .filter((s): s is ProxyNodeDiagnostic => Boolean(s)),
    };
  }

  private emitStatus(): void {
    this.onStatusChanged?.(this.getStatusSnapshot());
  }

  async installSingBoxEngine(): Promise<ProxyModuleStatusSnapshot> {
    await this.singBox.ensureInstalled(this.settings.psiphonEnabled !== false);
    this.hunterEngine.detectExistingBinary();
    return this.getStatusSnapshot();
  }

  async detectLocalVpnPorts(): Promise<Array<{ port: number; url: string; hint: string }>> {
    return detectListeningLocalVpnPorts();
  }

  setSettingsMonitorActive(open: boolean): void {
    this.settingsMonitorOpen = open;
    if (this.settingsMonitorTimer) {
      clearInterval(this.settingsMonitorTimer);
      this.settingsMonitorTimer = null;
    }
    if (open) {
      // Only trigger initial discovery if no enabled zones have ever been scanned yet;
      // otherwise show the current diagnostics without re-hunting on every Settings open.
      if (this.settings.enabled) {
        const disabledSet = new Set(this.settings.disabledZones);
        const neverChecked = PROXY_ZONES.every((z) => {
          if (disabledSet.has(z.id)) return true;
          const slot = this.zoneSlots.get(z.id);
          return !slot?.lastCheckedAt;
        });
        if (neverChecked && this.settings.autoFreePoolEnabled) {
          void this.refreshAll(false);
        }
      }
      this.settingsMonitorTimer = setInterval(() => {
        if (this.settingsMonitorOpen && this.settings.enabled) {
          // Silently re-ping only already-verified routes in-place (zero daemon restarts)
          void this.pingVerifiedSlotsInPlace(false);
        }
      }, SETTINGS_POLL_MS);
      this.settingsMonitorTimer.unref?.();
    }
  }

  private reconcileBackgroundTimer(): void {
    if (this.bgMonitorTimer) {
      clearInterval(this.bgMonitorTimer);
      this.bgMonitorTimer = null;
    }
    if (this.bgHuntTimer) {
      clearInterval(this.bgHuntTimer);
      this.bgHuntTimer = null;
    }
    if (this.settings.enabled) {
      if (this.optedInModels.size > 0) {
        this.bgMonitorTimer = setInterval(() => {
          void this.refreshUnhealthyOrStaleSlots();
        }, BG_POLL_MS);
        this.bgMonitorTimer.unref?.();
      }
      if (this.settings.autoFreePoolEnabled) {
        this.bgHuntTimer = setInterval(() => {
          void this.stepBackgroundHunter();
        }, BG_HUNT_TICK_MS);
        this.bgHuntTimer.unref?.();
      }
    }
  }

  dispose(): void {
    app.removeListener('login', this.handleAppProxyLogin);
    if (this.settingsMonitorTimer) {
      clearInterval(this.settingsMonitorTimer);
      this.settingsMonitorTimer = null;
    }
    if (this.bgMonitorTimer) {
      clearInterval(this.bgMonitorTimer);
      this.bgMonitorTimer = null;
    }
    if (this.bgHuntTimer) {
      clearInterval(this.bgHuntTimer);
      this.bgHuntTimer = null;
    }
    void this.flushCacheNow();
    this.singBox.dispose();
    this.hunterEngine.dispose();
    this.partitions.clear();
  }

  private pruneExpiredQuarantines(): void {
    const now = Date.now();
    for (const [key, until] of this.quarantinedIds.entries()) {
      if (now >= until) {
        this.quarantinedIds.delete(key);
      }
    }
  }

  private quarantineKey(key: string): void {
    if (!key) return;
    const isPsiphon = key.startsWith('psiphon_');
    this.quarantinedIds.set(
      key,
      Date.now() + (isPsiphon ? PSIPHON_QUARANTINE_TTL_MS : QUARANTINE_TTL_MS)
    );
    if (isPsiphon) {
      // Clear cached Psiphon state dir so next retry negotiates a fresh server IP in that country
      const rest = key.slice('psiphon_'.length);
      const dataDir = this.singBox.getPsiphonDataDir(rest);
      void fs.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private getSiblingExclusionContext(zoneId: ProxyZoneId): {
    excludeCountries: Set<string>;
    excludeServerKeys: Set<string>;
  } {
    const excludeCountries = new Set<string>();
    const excludeServerKeys = new Set<string>();
    const siblingId = getSiblingSlotId(zoneId);
    const siblingDiag = this.zoneSlots.get(siblingId);
    const siblingOut = this.zoneOutbounds.get(siblingId);

    if (siblingOut) {
      if (siblingOut.type === 'psiphon' && typeof siblingOut.egress_region === 'string') {
        excludeCountries.add(siblingOut.egress_region.toUpperCase());
      } else if (typeof siblingOut.server === 'string' && typeof siblingOut.server_port === 'number') {
        excludeServerKeys.add(`${siblingOut.server}:${siblingOut.server_port}`);
      }
    }
    if (siblingDiag?.countryCode && siblingDiag.eligibility === 'cb_verified') {
      excludeCountries.add(siblingDiag.countryCode.toUpperCase());
    }
    return { excludeCountries, excludeServerKeys };
  }

  private countAvailableFeedForSlot(zoneId: ProxyZoneId, pool: ParsedVpnNode[]): number {
    this.pruneExpiredQuarantines();
    const quarantinedSet = new Set(this.quarantinedIds.keys());
    const { excludeServerKeys } = this.getSiblingExclusionContext(zoneId);
    return rankVpnCandidatesForZone(pool, zoneId, quarantinedSet, excludeServerKeys).length;
  }

  private collectPersistentSingBoxRoutes(): SingBoxRouteEntry[] {
    const routes: SingBoxRouteEntry[] = [];
    for (const [zoneId, outbound] of this.zoneOutbounds.entries()) {
      const idx = ZONE_INDEX_MAP.get(zoneId) ?? 0;
      routes.push({
        inboundTag: `zone_${zoneId}`,
        listenPort: BASE_ZONE_PORT + idx,
        outbound,
      });
    }
    let customIdx = 0;
    for (const [cid, outbound] of this.customOutbounds.entries()) {
      const slot = this.customSlots.get(cid);
      const matchPort = slot?.proxyUrl ? Number(new URL(slot.proxyUrl).port) : BASE_CUSTOM_PORT + customIdx;
      customIdx += 1;
      routes.push({
        inboundTag: `custom_${cid}`,
        listenPort: Number.isFinite(matchPort) && matchPort > 0 ? matchPort : BASE_CUSTOM_PORT + customIdx,
        outbound,
      });
    }
    return routes;
  }

  private async ensureSlotSession(
    slotKey: string,
    proxyUrl: string
  ): Promise<ActivePartitionEntry | null> {
    const norm = normalizeProxyUrl(proxyUrl);
    if (!norm.ok) return null;

    const existing = this.partitions.get(slotKey);
    if (existing && existing.proxyUrl === norm.url) {
      return existing;
    }

    const partitionName = `watchpulse-proxy-${slotKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const ses = electronSession.fromPartition(partitionName, { cache: false });

    let parsedCreds: { username?: string; password?: string } = {};
    try {
      const u = new URL(norm.url);
      if (u.username) {
        parsedCreds.username = decodeURIComponent(u.username);
        parsedCreds.password = decodeURIComponent(u.password || '');
        this.proxyAuthByHostPort.set(`${norm.host.toLowerCase()}:${norm.port}`, {
          username: parsedCreds.username,
          password: parsedCreds.password,
        });
      }
    } catch {
      // ignore
    }

    await ses.setProxy({
      proxyRules: toChromiumProxyRules(norm.url),
      proxyBypassRules: '<local>',
    });

    const entry: ActivePartitionEntry = {
      proxyUrl: norm.url,
      partitionName,
      ses,
      fetcher: (input: string, init?: RequestInit) =>
        (ses.fetch as unknown as RelayFetcher)(input, init),
      username: parsedCreds.username,
      password: parsedCreds.password,
    };
    this.partitions.set(slotKey, entry);
    return entry;
  }

  getFetcherForProxyId(proxyId?: string): RelayFetcher | undefined {
    if (!proxyId) return undefined;
    return this.partitions.get(proxyId)?.fetcher;
  }

  private async fetchCommunityVpnPool(forceRefresh = false): Promise<ParsedVpnNode[]> {
    const now = Date.now();
    if (!forceRefresh && this.vpnPoolCache.length > 0 && now - this.vpnPoolFetchedAtMs < POOL_CACHE_TTL_MS) {
      return this.vpnPoolCache;
    }
    if (this.poolFetchPromise) {
      return this.poolFetchPromise;
    }

    this.poolFetchPromise = (async () => {
      const collected: ParsedVpnNode[] = [];
      const seenKeys = new Set<string>();

      const MAX_NODES_PER_FEED = 280;
      const MAX_TOTAL_POOL_NODES = 22_000;
      const MAX_FEED_TEXT_BYTES = 3 * 1024 * 1024;

      const addNodes = (nodes: ParsedVpnNode[]) => {
        let addedFromFeed = 0;
        for (const n of nodes) {
          if (addedFromFeed >= MAX_NODES_PER_FEED || collected.length >= MAX_TOTAL_POOL_NODES) {
            break;
          }
          const key = `${n.protocol}:${n.server}:${n.serverPort}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          collected.push(n);
          addedFromFeed += 1;
        }
      };

      const fetchText = async (url: string, timeoutMs = 10_000): Promise<string | null> => {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), timeoutMs);
        try {
          const res = await net.fetch(url, {
            method: 'GET',
            cache: 'no-store',
            headers: {
              Accept: 'application/json, text/plain, */*',
              'User-Agent': CB_UA,
            },
            signal: ac.signal,
          });
          if (!res.ok) return null;
          const rawText = await res.text();
          if (rawText.length <= MAX_FEED_TEXT_BYTES) {
            return rawText;
          }
          // Cap multi-megabyte files at clean line boundary to protect main-process RAM
          const cutIdx = rawText.lastIndexOf('\n', MAX_FEED_TEXT_BYTES);
          return cutIdx > 0 ? rawText.slice(0, cutIdx) : rawText.slice(0, MAX_FEED_TEXT_BYTES);
        } catch {
          return null;
        } finally {
          clearTimeout(t);
        }
      };

      const allFeeds: Array<{
        name: string;
        url: string;
        fallbackUrl?: string;
        kind: 'singbox_json' | 'uri_text';
        timeoutMs?: number;
      }> = [
        ...DEFAULT_COMMUNITY_SUBSCRIPTIONS,
        ...(this.settings.customSubscriptions ?? []).map((u) => ({
          name: 'custom_sub',
          url: u,
          kind: 'uri_text' as const,
        })),
      ];

      let nextFeedIdx = 0;
      const feedWorkers = Array.from({ length: Math.min(8, allFeeds.length) }, async () => {
        while (nextFeedIdx < allFeeds.length) {
          const feed = allFeeds[nextFeedIdx++];
          if (collected.length >= MAX_TOTAL_POOL_NODES) return;
          let body = await fetchText(feed.url, feed.timeoutMs ?? 10_000);
          if (!body && feed.fallbackUrl) {
            body = await fetchText(feed.fallbackUrl, 8_000);
          }
          if (!body) continue;
          if (feed.kind === 'singbox_json' || body.trim().startsWith('{')) {
            try {
              addNodes(parseSingBoxSubscriptionJson(JSON.parse(body), feed.name));
              await new Promise<void>((r) => setImmediate(r));
              continue;
            } catch {
              // fallback to URI text parse
            }
          }
          addNodes(parseVpnSubscriptionText(body, feed.name));
          // Yield between feeds so parsing 81 repositories never stutters UI or playback
          await new Promise<void>((r) => setImmediate(r));
        }
      });
      await Promise.all(feedWorkers);

      // Batch-resolve country codes for untagged raw-IP nodes (up to 600 unique IPs per fetch)
      const ipv4Re = /^(?:\d{1,3}\.){3}\d{1,3}$/;
      const ipsToLookup: string[] = [];
      const ipSeen = new Set<string>();
      for (const n of collected) {
        if (n.zoneId && n.countryCode) continue;
        if (!ipv4Re.test(n.server)) continue;
        if (this.geoIpCache.has(n.server) || ipSeen.has(n.server)) continue;
        ipSeen.add(n.server);
        ipsToLookup.push(n.server);
        if (ipsToLookup.length >= 600) break;
      }

      if (ipsToLookup.length > 0) {
        const chunks: string[][] = [];
        for (let i = 0; i < ipsToLookup.length; i += 100) {
          chunks.push(ipsToLookup.slice(i, i + 100));
        }
        await Promise.allSettled(
          chunks.map(async (chunk) => {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 5_500);
            try {
              const res = await net.fetch('http://ip-api.com/batch?fields=query,countryCode', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(chunk.map((q) => ({ query: q }))),
                signal: ac.signal,
              });
              if (!res.ok) return;
              const rows = (await res.json()) as Array<{ query?: string; countryCode?: string }>;
              for (const row of Array.isArray(rows) ? rows : []) {
                if (typeof row?.query === 'string' && typeof row?.countryCode === 'string' && row.countryCode.length === 2) {
                  this.geoIpCache.set(row.query, row.countryCode.toUpperCase());
                }
              }
            } catch {
              // non-fatal best-effort GeoIP
            } finally {
              clearTimeout(timer);
            }
          })
        );
      }

      for (const n of collected) {
        if (n.zoneId) continue;
        const cc = n.countryCode || this.geoIpCache.get(n.server);
        if (cc) {
          const zId = classifyCountryToProxyZone(cc);
          if (zId) {
            n.countryCode = cc;
            n.zoneId = zId;
          }
        }
      }

      if (collected.length > 0) {
        this.vpnPoolCache = collected;
        this.vpnPoolFetchedAtMs = Date.now();
        this.lastPoolFetchAtIso = new Date().toISOString();
        const digest = `${collected.length}:${collected.slice(0, 12).map((n) => n.id).join(',')}`;
        if (digest !== this.lastPoolDigest) {
          this.lastPoolDigest = digest;
          this.poolGeneration += 1;
          // Clear auto-paused zones when fresh candidates arrive for that base zone
          for (const autoZone of Array.from(this.autoDisabledZones.keys())) {
            const avail = this.countAvailableFeedForSlot(autoZone, collected);
            if (avail > 0) {
              this.autoDisabledZones.delete(autoZone);
            }
          }
        }
      }
      diagLog.info('proxy-module', 'Fetched community VPN subscription pool', {
        totalNodes: collected.length,
        zoneTaggedCount: collected.filter((c) => Boolean(c.zoneId)).length,
      });
      return this.vpnPoolCache;
    })().finally(() => {
      this.poolFetchPromise = null;
    });

    return this.poolFetchPromise;
  }

  private async probeEndpoint(
    partitionKey: string,
    proxyUrl: string,
    timeoutMs = PROBE_TIMEOUT_MS,
    bootstrapWaitMs = 0
  ): Promise<{
    eligibility: ProxyEligibilityStatus;
    pingMs: number | null;
    error?: string;
  }> {
    const entry = await this.ensureSlotSession(`probe_${partitionKey}`, proxyUrl);
    if (!entry) {
      return { eligibility: 'offline', pingMs: null, error: 'Invalid proxy endpoint.' };
    }

    const probeOnce = async (
      singleTimeoutMs: number
    ): Promise<{
      eligibility: ProxyEligibilityStatus;
      pingMs: number | null;
      error?: string;
      transientTunnelError?: boolean;
    }> => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), singleTimeoutMs);
      const startMs = Date.now();
      try {
        const res = await entry.fetcher(
          'https://chaturbate.com/api/chatvideocontext/chaturbate/',
          {
            method: 'GET',
            headers: {
              Accept: 'application/json, text/plain, */*',
              'User-Agent': CB_UA,
              Referer: 'https://chaturbate.com/',
              'X-Requested-With': 'XMLHttpRequest',
            },
            signal: ac.signal,
          }
        );
        const pingMs = Math.max(1, Date.now() - startMs);
        const body = await res.text();
        if (isCloudflareChallengeResponse(res.status, res.headers, body)) {
          return {
            eligibility: 'cf_blocked',
            pingMs,
            error: `Cloudflare challenge (HTTP ${res.status})`,
          };
        }
        try {
          const parsed = JSON.parse(body) as {
            code?: unknown;
            detail?: unknown;
            room_status?: unknown;
            is_age_verified?: unknown;
          };
          if (
            parsed?.code === 'age-gate-required' ||
            /age verification required/i.test(String(parsed?.detail || ''))
          ) {
            return {
              eligibility: 'age_gated',
              pingMs,
              error: 'Region requires Chaturbate age verification',
            };
          }
          if (
            res.ok &&
            parsed &&
            typeof parsed === 'object' &&
            ('room_status' in parsed || 'is_age_verified' in parsed)
          ) {
            return { eligibility: 'cb_verified', pingMs };
          }
        } catch {
          // non-JSON HTML page
        }
        if (res.status === 403 || res.status === 451 || res.status === 503) {
          return {
            eligibility: 'cf_blocked',
            pingMs,
            error: `Blocked (HTTP ${res.status})`,
          };
        }
        return {
          eligibility: 'offline',
          pingMs,
          error: `HTTP ${res.status}`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Timeout / Tunnel unreachable';
        return {
          eligibility: 'offline',
          pingMs: null,
          error: msg,
          transientTunnelError: true,
        };
      } finally {
        clearTimeout(timer);
      }
    };

    if (bootstrapWaitMs <= 0) {
      return probeOnce(timeoutMs);
    }

    const deadline = Date.now() + bootstrapWaitMs;
    let lastRes: {
      eligibility: ProxyEligibilityStatus;
      pingMs: number | null;
      error?: string;
      transientTunnelError?: boolean;
    } = { eligibility: 'offline', pingMs: null, error: 'Psiphon bootstrap timeout' };

    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      const attempt = await probeOnce(Math.min(timeoutMs, Math.max(2500, remaining)));
      lastRes = attempt;
      if (
        attempt.eligibility === 'cb_verified' ||
        attempt.eligibility === 'cf_blocked' ||
        attempt.eligibility === 'age_gated' ||
        !attempt.transientTunnelError
      ) {
        return {
          eligibility: attempt.eligibility,
          pingMs: attempt.pingMs,
          error: attempt.error,
        };
      }
      if (Date.now() + 1400 >= deadline) break;
      await new Promise((r) => setTimeout(r, 1200));
    }

    return {
      eligibility: lastRes.eligibility,
      pingMs: lastRes.pingMs,
      error: lastRes.error,
    };
  }

  /**
   * Auto-hunts inside one geographic zone through sing-box VPN tunnels until a fast,
   * Cloudflare-passing Chaturbate-Verified node locks into that zone.
   */
  async refreshZoneSlot(
    zoneId: ProxyZoneId,
    forceRotateCurrent = false
  ): Promise<ProxyNodeDiagnostic> {
    const existingHunt = this.zoneHuntInFlight.get(zoneId);
    if (existingHunt && !forceRotateCurrent) {
      return existingHunt;
    }

    const run = async (): Promise<ProxyNodeDiagnostic> => {
      this.scanningCount += 1;
      const zoneDef = getProxyZoneDefinition(zoneId);
      const zoneIdx = ZONE_INDEX_MAP.get(zoneId) ?? 0;
      const persistentPort = BASE_ZONE_PORT + zoneIdx;
      const localZoneUrl = `http://127.0.0.1:${persistentPort}`;
      const prev = this.zoneSlots.get(zoneId);
      const disabledZones = new Set(this.settings.disabledZones ?? []);

      if (forceRotateCurrent) {
        this.autoDisabledZones.delete(zoneId);
      }

      if (disabledZones.has(zoneId) || !this.settings.autoFreePoolEnabled) {
        const hadPersistent = this.zoneOutbounds.delete(zoneId);
        this.autoDisabledZones.delete(zoneId);
        if (hadPersistent) {
          await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
        }
        const disabledDiag: ProxyNodeDiagnostic = {
          id: zoneId,
          kind: 'zone',
          zoneId,
          zoneLabel: zoneDef.label,
          proxyUrl: '',
          protocol: 'vless',
          pingMs: null,
          eligibility: 'untested',
          autoDisabled: false,
          lastCheckedAt: new Date().toISOString(),
          lastError: disabledZones.has(zoneId)
            ? 'Zone disabled by user'
            : 'Auto Community VPN Pool disabled',
        };
        this.zoneSlots.set(zoneId, disabledDiag);
        this.emitStatus();
        return disabledDiag;
      }

      let removedOldPersistent = false;
      if (forceRotateCurrent && prev?.proxyUrl && this.zoneOutbounds.has(zoneId)) {
        const curOut = this.zoneOutbounds.get(zoneId)!;
        if (curOut.type === 'psiphon') {
          this.quarantineKey(`psiphon_${zoneId}_${curOut.egress_region || 'AUTO'}`);
        } else {
          this.quarantineKey(`${curOut.type}_${curOut.server}_${curOut.server_port}`);
        }
        this.zoneOutbounds.delete(zoneId);
        removedOldPersistent = true;
      }

      this.zoneSlots.set(zoneId, {
        ...(prev || {
          id: zoneId,
          kind: 'zone',
          zoneId,
          zoneLabel: zoneDef.label,
          proxyUrl: '',
          protocol: 'vless',
          pingMs: null,
        }),
        eligibility: 'probing',
        autoDisabled: false,
        autoDisabledReason: undefined,
      });
      this.emitStatus();

      try {
        // Ensure HiddifyCore / sing-box binary is ready on both persistent & hunter engines
        const psiphonRequested = this.settings.psiphonEnabled !== false;
        const engineReady = await this.singBox.ensureInstalled(psiphonRequested);
        if (engineReady) {
          await this.hunterEngine.ensureInstalled(psiphonRequested);
        }
        if (!engineReady) {
          const errDiag: ProxyNodeDiagnostic = {
            id: zoneId,
            kind: 'zone',
            zoneId,
            zoneLabel: zoneDef.label,
            proxyUrl: '',
            protocol: 'vless',
            pingMs: null,
            eligibility: 'offline',
            autoDisabled: false,
            lastCheckedAt: new Date().toISOString(),
            lastError:
              this.singBox.getStatus().error || 'sing-box VPN engine unavailable',
          };
          this.zoneSlots.set(zoneId, errDiag);
          this.emitStatus();
          return errDiag;
        }

        this.pruneExpiredQuarantines();
        let quarantinedSet = new Set(this.quarantinedIds.keys());

        // Fast re-check of currently locked VPN tunnel if not rotating (zero disruption!)
        if (!forceRotateCurrent && prev?.eligibility === 'cb_verified' && this.zoneOutbounds.has(zoneId)) {
          await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
          const checkCur =
            prev.protocol === 'psiphon'
              ? await this.probeEndpoint(`zone_${zoneId}`, localZoneUrl, PROBE_TIMEOUT_MS, 13_500)
              : await this.probeEndpoint(`zone_${zoneId}`, localZoneUrl, PROBE_TIMEOUT_MS);
          if (checkCur.eligibility === 'cb_verified') {
            this.autoDisabledZones.delete(zoneId);
            await this.ensureSlotSession(zoneId, localZoneUrl);
            const refreshed: ProxyNodeDiagnostic = {
              ...prev,
              pingMs: checkCur.pingMs,
              eligibility: 'cb_verified',
              autoDisabled: false,
              autoDisabledReason: undefined,
              lastCheckedAt: new Date().toISOString(),
              lastError: undefined,
            };
            this.zoneSlots.set(zoneId, refreshed);
            this.emitStatus();
            return refreshed;
          }
          const badOut = this.zoneOutbounds.get(zoneId)!;
          if (badOut.type === 'psiphon') {
            this.quarantineKey(`psiphon_${zoneId}_${badOut.egress_region || 'AUTO'}`);
          } else {
            this.quarantineKey(`${badOut.type}_${badOut.server}_${badOut.server_port}`);
          }
          this.zoneOutbounds.delete(zoneId);
          removedOldPersistent = true;
          quarantinedSet = new Set(this.quarantinedIds.keys());
        }

        if (removedOldPersistent) {
          await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
        }

        const { excludeCountries, excludeServerKeys } = this.getSiblingExclusionContext(zoneId);
        await this.ensureCacheLoaded();

        // Stage 0 (Fast-Boot Cached Winner): re-verify last known CB-Verified node first on launch (<1-2s)
        const cachedWin = !forceRotateCurrent
          ? this.lastVerifiedZoneOutbounds.get(zoneId)
          : undefined;
        if (cachedWin) {
          const cachedServerKey =
            cachedWin.protocol === 'psiphon'
              ? ''
              : `${String(cachedWin.outbound.server || '')}:${String(cachedWin.outbound.server_port || '')}`;
          const cachedKey =
            cachedWin.protocol === 'psiphon'
              ? `psiphon_${zoneId}_${cachedWin.countryCode || 'AUTO'}`
              : `${cachedWin.protocol}_${String(cachedWin.outbound.server || '')}_${String(cachedWin.outbound.server_port || '')}`;
          const conflictWithSibling =
            (cachedWin.countryCode &&
              cachedWin.protocol === 'psiphon' &&
              excludeCountries.has(cachedWin.countryCode.toUpperCase())) ||
            (cachedServerKey && excludeServerKeys.has(cachedServerKey));
          if (!quarantinedSet.has(cachedKey) && !conflictWithSibling) {
            const probeTag = `probe_${zoneIdx}_cached`;
            const probePort = BASE_PROBE_PORT + zoneIdx * 10 + 8;
            const probeUrl = `http://127.0.0.1:${probePort}`;
            const cachedOut =
              cachedWin.protocol === 'psiphon'
                ? buildPsiphonOutbound(
                    cachedWin.countryCode || 'RO',
                    this.hunterEngine.getPsiphonDataDir(`${zoneId}_${cachedWin.countryCode || 'RO'}`)
                  )
                : cachedWin.outbound;
            const started = await this.hunterEngine.setRoutes([
              { inboundTag: probeTag, listenPort: probePort, outbound: cachedOut },
            ]);
            if (started) {
              const probe = await this.probeEndpoint(
                `zone_${zoneId}_cached`,
                probeUrl,
                PROBE_TIMEOUT_MS,
                cachedWin.protocol === 'psiphon' ? 13_500 : 0
              );
              await this.hunterEngine.setRoutes([]);
              if (probe.eligibility === 'cb_verified') {
                const persistentOut =
                  cachedWin.protocol === 'psiphon'
                    ? buildPsiphonOutbound(
                        cachedWin.countryCode || 'RO',
                        this.singBox.getPsiphonDataDir(`${zoneId}_${cachedWin.countryCode || 'RO'}`)
                      )
                    : cachedWin.outbound;
                this.zoneOutbounds.set(zoneId, persistentOut);
                this.autoDisabledZones.delete(zoneId);
                await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
                await this.ensureSlotSession(zoneId, localZoneUrl);
                const restoredDiag: ProxyNodeDiagnostic = {
                  id: zoneId,
                  kind: 'zone',
                  zoneId,
                  zoneLabel: zoneDef.label,
                  proxyUrl: localZoneUrl,
                  protocol: cachedWin.protocol,
                  transportLabel: cachedWin.transportLabel,
                  countryCode: cachedWin.countryCode,
                  sourceName: cachedWin.sourceName,
                  pingMs: probe.pingMs,
                  eligibility: 'cb_verified',
                  autoDisabled: false,
                  autoDisabledReason: undefined,
                  lastCheckedAt: new Date().toISOString(),
                };
                this.zoneSlots.set(zoneId, restoredDiag);
                this.emitStatus();
                return restoredDiag;
              }
            }
            this.lastVerifiedZoneOutbounds.delete(zoneId);
            this.quarantineKey(cachedKey);
          }
        }

        // Priority Stage 1: Built-In Psiphon Multi-Region Tunnels using isolated hunterEngine
        const allPsiphonForSlot =
          this.settings.psiphonEnabled !== false && this.singBox.getStatus().supportsPsiphon
            ? getPsiphonRegionsForSlot(zoneId, excludeCountries)
            : [];

        for (const cc of allPsiphonForSlot) {
          const pKey = `psiphon_${zoneId}_${cc}`;
          if (quarantinedSet.has(pKey)) continue;

          const psiphonOut = buildPsiphonOutbound(
            cc,
            this.hunterEngine.getPsiphonDataDir(`${zoneId}_${cc}`)
          );
          const probeTag = `probe_${zoneIdx}_psi_${cc}`;
          const probePort = BASE_PROBE_PORT + zoneIdx * 10 + 9;
          const probeUrl = `http://127.0.0.1:${probePort}`;

          const started = await this.hunterEngine.setRoutes([
            { inboundTag: probeTag, listenPort: probePort, outbound: psiphonOut },
          ]);
          if (started) {
            const probe = await this.probeEndpoint(
              `zone_${zoneId}_psi`,
              probeUrl,
              PROBE_TIMEOUT_MS,
              14_500
            );
            await this.hunterEngine.setRoutes([]);
            if (probe.eligibility === 'cb_verified') {
              const persistentOut = buildPsiphonOutbound(
                cc,
                this.singBox.getPsiphonDataDir(`${zoneId}_${cc}`)
              );
              this.zoneOutbounds.set(zoneId, persistentOut);
              this.autoDisabledZones.delete(zoneId);
              this.lastVerifiedZoneOutbounds.set(zoneId, {
                outbound: persistentOut,
                protocol: 'psiphon',
                transportLabel: 'Psiphon · Built-In',
                countryCode: cc,
                sourceName: 'psiphon',
              });
              this.recordSourceOutcome('psiphon', true);
              this.scheduleCacheFlush();
              await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
              await this.ensureSlotSession(zoneId, localZoneUrl);
              const psiDiag: ProxyNodeDiagnostic = {
                id: zoneId,
                kind: 'zone',
                zoneId,
                zoneLabel: zoneDef.label,
                proxyUrl: localZoneUrl,
                protocol: 'psiphon',
                transportLabel: 'Psiphon · Built-In',
                countryCode: cc,
                sourceName: 'psiphon',
                pingMs: probe.pingMs,
                eligibility: 'cb_verified',
                autoDisabled: false,
                autoDisabledReason: undefined,
                lastCheckedAt: new Date().toISOString(),
              };
              this.zoneSlots.set(zoneId, psiDiag);
              this.emitStatus();
              return psiDiag;
            }
          }
          this.quarantineKey(pKey);
        }

        // Priority Stage 2: Community VPN Subscription Nodes via isolated hunterEngine
        const poolStaleForRotate =
          forceRotateCurrent &&
          (this.vpnPoolCache.length === 0 || Date.now() - this.vpnPoolFetchedAtMs > 120_000);
        const pool = await this.fetchCommunityVpnPool(poolStaleForRotate);
        quarantinedSet = new Set(this.quarantinedIds.keys());
        const candidates = rankVpnCandidatesForZone(
          pool,
          zoneId,
          quarantinedSet,
          excludeServerKeys,
          this.getSourceScoreMap()
        );
        // Fast TCP pre-screen (1.1s timeout, concurrency 16) prunes dead servers before spawning HiddifyCore
        const tcpAlive = await this.preScreenTcpNodes(candidates);
        const toTest = tcpAlive.map((entry) => entry.node).slice(0, MAX_HUNT_VPN_CANDIDATES);

        let lastAttemptDiag: ProxyNodeDiagnostic = {
          id: zoneId,
          kind: 'zone',
          zoneId,
          zoneLabel: zoneDef.label,
          proxyUrl: '',
          protocol: 'vless',
          pingMs: null,
          eligibility: 'offline',
          autoDisabled: false,
          lastCheckedAt: new Date().toISOString(),
          candidatesAvailable: candidates.length,
          lastError:
            candidates.length === 0
              ? 'No free VPN nodes currently listed for this slot'
              : toTest.length === 0
                ? 'Checked VPN servers were unreachable (TCP); hunting remaining nodes'
                : 'No Cloudflare-clean CB-Verified VPN responded in this batch',
        };

        try {
          for (let i = 0; i < toTest.length; i += PROBE_BATCH_SIZE) {
            const batch = toTest.slice(i, i + PROBE_BATCH_SIZE);
            const batchRoutes: SingBoxRouteEntry[] = batch.map((cand, bIdx) => ({
              inboundTag: `probe_${zoneIdx}_${bIdx}`,
              listenPort: BASE_PROBE_PORT + zoneIdx * 10 + bIdx,
              outbound: cand.outbound,
            }));

            const started = await this.hunterEngine.setRoutes(batchRoutes);
            if (!started) {
              continue;
            }

            const batchResults = await Promise.all(
              batch.map(async (cand, bIdx) => {
                const probeUrl = `http://127.0.0.1:${BASE_PROBE_PORT + zoneIdx * 10 + bIdx}`;
                const res = await this.probeEndpoint(`zone_${zoneId}_p${bIdx}`, probeUrl);
                return { cand, res };
              })
            );

            const verifiedHits = batchResults
              .filter((b) => b.res.eligibility === 'cb_verified')
              .sort((a, b) => (a.res.pingMs ?? 99_999) - (b.res.pingMs ?? 99_999));

            if (verifiedHits.length > 0) {
              const best = verifiedHits[0];
              this.zoneOutbounds.set(zoneId, best.cand.outbound);
              this.autoDisabledZones.delete(zoneId);
              this.lastVerifiedZoneOutbounds.set(zoneId, {
                outbound: best.cand.outbound,
                protocol: best.cand.protocol,
                transportLabel: best.cand.transportLabel,
                countryCode: best.cand.countryCode,
                sourceName: best.cand.sourceName,
              });
              this.recordSourceOutcome(best.cand.sourceName, true);
              this.scheduleCacheFlush();
              await this.hunterEngine.setRoutes([]);
              await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
              await this.ensureSlotSession(zoneId, localZoneUrl);

              const okDiag: ProxyNodeDiagnostic = {
                id: zoneId,
                kind: 'zone',
                zoneId,
                zoneLabel: zoneDef.label,
                proxyUrl: localZoneUrl,
                protocol: best.cand.protocol,
                transportLabel: best.cand.transportLabel,
                countryCode: best.cand.countryCode,
                sourceName: best.cand.sourceName,
                pingMs: best.res.pingMs,
                eligibility: 'cb_verified',
                autoDisabled: false,
                autoDisabledReason: undefined,
                lastCheckedAt: new Date().toISOString(),
                candidatesAvailable: candidates.length,
              };
              this.zoneSlots.set(zoneId, okDiag);
              this.emitStatus();
              return okDiag;
            }

            for (const item of batchResults) {
              this.quarantineKey(item.cand.id);
              this.recordSourceOutcome(item.cand.sourceName, false);
              if (item.res.eligibility === 'cf_blocked') {
                lastAttemptDiag = {
                  id: zoneId,
                  kind: 'zone',
                  zoneId,
                  zoneLabel: zoneDef.label,
                  proxyUrl: '',
                  protocol: item.cand.protocol,
                  transportLabel: item.cand.transportLabel,
                  countryCode: item.cand.countryCode,
                  sourceName: item.cand.sourceName,
                  pingMs: item.res.pingMs,
                  eligibility: 'cf_blocked',
                  autoDisabled: false,
                  lastCheckedAt: new Date().toISOString(),
                  candidatesAvailable: Math.max(0, candidates.length - (i + batch.length)),
                  lastError: 'Tested nodes CF-blocked; hunting remaining candidates...',
                };
              } else if (
                item.res.eligibility === 'age_gated' &&
                lastAttemptDiag.eligibility === 'offline'
              ) {
                lastAttemptDiag = {
                  id: zoneId,
                  kind: 'zone',
                  zoneId,
                  zoneLabel: zoneDef.label,
                  proxyUrl: '',
                  protocol: item.cand.protocol,
                  transportLabel: item.cand.transportLabel,
                  countryCode: item.cand.countryCode,
                  sourceName: item.cand.sourceName,
                  pingMs: item.res.pingMs,
                  eligibility: 'age_gated',
                  autoDisabled: false,
                  lastCheckedAt: new Date().toISOString(),
                  candidatesAvailable: Math.max(0, candidates.length - (i + batch.length)),
                  lastError: 'Tested exit regions require Chaturbate age verification',
                };
              }
            }
          }
        } finally {
          await this.hunterEngine.setRoutes([]);
        }

        // Check whether any untested candidate remains in this feed/Psiphon snapshot
        const remainingFeed = rankVpnCandidatesForZone(
          pool,
          zoneId,
          new Set(this.quarantinedIds.keys()),
          excludeServerKeys
        );
        const remainingPsiphon = allPsiphonForSlot.filter(
          (cc) => !this.quarantinedIds.has(`psiphon_${zoneId}_${cc}`)
        );

        lastAttemptDiag.candidatesAvailable = remainingFeed.length;
        if (remainingFeed.length === 0 && remainingPsiphon.length === 0) {
          this.autoDisabledZones.set(zoneId, this.poolGeneration);
          lastAttemptDiag.autoDisabled = true;
          lastAttemptDiag.autoDisabledReason =
            'No untested VPN nodes remaining in current feed';
          if (lastAttemptDiag.eligibility === 'offline') {
            lastAttemptDiag.lastError =
              'No nodes available in feed; auto-paused until list updates';
          } else if (lastAttemptDiag.eligibility === 'cf_blocked') {
            lastAttemptDiag.lastError =
              'All feed nodes CF-blocked; auto-paused until list updates';
          }
        } else {
          this.autoDisabledZones.delete(zoneId);
          lastAttemptDiag.autoDisabled = false;
          if (lastAttemptDiag.eligibility === 'cf_blocked') {
            lastAttemptDiag.lastError = `CF Blocked (${remainingFeed.length} left) — continuing hunt`;
          }
        }

        this.zoneSlots.set(zoneId, lastAttemptDiag);
        this.emitStatus();
        return lastAttemptDiag;
      } finally {
        this.scanningCount = Math.max(0, this.scanningCount - 1);
        this.emitStatus();
      }
    };

    const promise = run().finally(() => {
      this.zoneHuntInFlight.delete(zoneId);
    });
    this.zoneHuntInFlight.set(zoneId, promise);
    return promise;
  }

  async refreshCustomSlot(customId: string): Promise<ProxyNodeDiagnostic | null> {
    const entry = this.settings.customProxies.find((c) => c.id === customId);
    if (!entry) return null;

    const slotState = this.customSlots.get(customId);
    const label = entry.label?.trim() || slotState?.zoneLabel || 'Custom Node';
    const isSingBoxOutbound = this.customOutbounds.has(customId);

    this.scanningCount += 1;
    this.customSlots.set(customId, {
      ...(slotState || {
        id: customId,
        kind: 'custom',
        zoneLabel: label,
        proxyUrl: entry.url,
        protocol: 'http',
      }),
      pingMs: slotState?.pingMs ?? null,
      eligibility: 'probing',
      lastError: undefined,
    });
    this.emitStatus();

    try {
      if (!entry.enabled) {
        const disabledDiag: ProxyNodeDiagnostic = {
          ...(slotState || {
            id: customId,
            kind: 'custom',
            zoneLabel: label,
            proxyUrl: entry.url,
            protocol: 'http',
          }),
          pingMs: null,
          eligibility: 'untested',
          lastCheckedAt: new Date().toISOString(),
          lastError: 'Disabled',
        };
        this.customSlots.set(customId, disabledDiag);
        return disabledDiag;
      }

      if (isSingBoxOutbound) {
        const okBin = await this.singBox.ensureInstalled();
        if (!okBin) {
          const errDiag: ProxyNodeDiagnostic = {
            ...(slotState!),
            pingMs: null,
            eligibility: 'offline',
            lastCheckedAt: new Date().toISOString(),
            lastError: this.singBox.getStatus().error || 'sing-box binary unavailable',
          };
          this.customSlots.set(customId, errDiag);
          return errDiag;
        }
        await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
      }

      const targetProxyUrl = this.customSlots.get(customId)?.proxyUrl || entry.url;
      const norm = normalizeProxyUrl(targetProxyUrl);
      if (!norm.ok) {
        const badDiag: ProxyNodeDiagnostic = {
          ...(this.customSlots.get(customId)!),
          pingMs: null,
          eligibility: 'offline',
          lastCheckedAt: new Date().toISOString(),
          lastError: norm.error,
        };
        this.customSlots.set(customId, badDiag);
        return badDiag;
      }

      const probe = await this.probeEndpoint(customId, norm.url);
      if (probe.eligibility === 'cb_verified') {
        await this.ensureSlotSession(customId, norm.url);
      }
      const nextDiag: ProxyNodeDiagnostic = {
        ...(this.customSlots.get(customId)!),
        pingMs: probe.pingMs,
        eligibility: probe.eligibility,
        lastCheckedAt: new Date().toISOString(),
        lastError: probe.error,
      };
      this.customSlots.set(customId, nextDiag);
      return nextDiag;
    } finally {
      this.scanningCount = Math.max(0, this.scanningCount - 1);
      this.emitStatus();
    }
  }

  /**
   * Batches Stage 1 Psiphon verification across all enabled zones in a single core spawn
   * so zones never kill each other's mid-handshake Psiphon tunnels.
   */
  private async batchVerifyPsiphonZones(skipZoneIds?: Set<ProxyZoneId>): Promise<void> {
    if (
      !this.settings.autoFreePoolEnabled ||
      this.settings.psiphonEnabled === false ||
      !this.singBox.getStatus().supportsPsiphon
    ) {
      return;
    }

    this.pruneExpiredQuarantines();
    const quarantinedSet = new Set(this.quarantinedIds.keys());
    const disabledZones = new Set(this.settings.disabledZones ?? []);

    const pending: Array<{
      zoneId: ProxyZoneId;
      zoneIdx: number;
      cc: string;
      pKey: string;
      outbound: Record<string, unknown>;
      probeTag: string;
      probePort: number;
      probeUrl: string;
      persistentPort: number;
      localZoneUrl: string;
    }> = [];

    const claimedCountriesByBase = new Map<string, Set<string>>();
    for (const z of PROXY_ZONES) {
      if (disabledZones.has(z.id) || this.autoDisabledZones.has(z.id) || skipZoneIds?.has(z.id)) {
        continue;
      }
      const curSlot = this.zoneSlots.get(z.id);
      if (curSlot?.eligibility === 'cb_verified' && this.zoneOutbounds.has(z.id)) {
        // Already holds a healthy CB-Verified proxy/VPN in hand — keep it locked without restarting
        continue;
      }
      const zoneIdx = ZONE_INDEX_MAP.get(z.id) ?? 0;
      const persistentPort = BASE_ZONE_PORT + zoneIdx;
      const localZoneUrl = `http://127.0.0.1:${persistentPort}`;
      const baseId = getBaseZoneId(z.id);
      let baseClaimed = claimedCountriesByBase.get(baseId);
      if (!baseClaimed) {
        const { excludeCountries } = this.getSiblingExclusionContext(z.id);
        baseClaimed = new Set(excludeCountries);
        claimedCountriesByBase.set(baseId, baseClaimed);
      }

      const list = getPsiphonRegionsForSlot(z.id, baseClaimed);
      const chosenCc = list.find((cc) => !quarantinedSet.has(`psiphon_${z.id}_${cc}`)) ?? '';
      if (!chosenCc) continue;
      baseClaimed.add(chosenCc.toUpperCase());

      const psiphonOut = buildPsiphonOutbound(
        chosenCc,
        this.hunterEngine.getPsiphonDataDir(`${z.id}_${chosenCc}`)
      );
      const probeTag = `probe_${zoneIdx}_psi_batch`;
      const probePort = BASE_PROBE_PORT + zoneIdx * 10 + 9;
      pending.push({
        zoneId: z.id,
        zoneIdx,
        cc: chosenCc,
        pKey: `psiphon_${z.id}_${chosenCc}`,
        outbound: psiphonOut,
        probeTag,
        probePort,
        probeUrl: `http://127.0.0.1:${probePort}`,
        persistentPort,
        localZoneUrl,
      });

      const prev = this.zoneSlots.get(z.id);
      if (prev) {
        this.zoneSlots.set(z.id, { ...prev, eligibility: 'probing', autoDisabled: false });
      }
    }

    if (pending.length === 0) return;
    this.scanningCount += 1;
    this.emitStatus();

    try {
      await this.hunterEngine.ensureInstalled(true);
      const probeRoutes: SingBoxRouteEntry[] = pending.map((item) => ({
        inboundTag: item.probeTag,
        listenPort: item.probePort,
        outbound: item.outbound,
      }));
      const ok = await this.hunterEngine.setRoutes(probeRoutes);
      if (!ok) return;

      await new Promise((r) => setTimeout(r, 1500));

      const results = await Promise.all(
        pending.map(async (item) => {
          const res = await this.probeEndpoint(
            `zone_${item.zoneId}_batch`,
            item.probeUrl,
            PROBE_TIMEOUT_MS,
            14_500
          );
          return { item, res };
        })
      );

      let anyWon = false;
      for (const { item, res } of results) {
        const zoneDef = getProxyZoneDefinition(item.zoneId);
        if (res.eligibility === 'cb_verified') {
          anyWon = true;
          this.zoneOutbounds.set(
            item.zoneId,
            buildPsiphonOutbound(
              item.cc,
              this.singBox.getPsiphonDataDir(`${item.zoneId}_${item.cc}`)
            )
          );
          this.autoDisabledZones.delete(item.zoneId);
          await this.ensureSlotSession(item.zoneId, item.localZoneUrl);
          this.zoneSlots.set(item.zoneId, {
            id: item.zoneId,
            kind: 'zone',
            zoneId: item.zoneId,
            zoneLabel: zoneDef.label,
            proxyUrl: item.localZoneUrl,
            protocol: 'psiphon',
            transportLabel: 'Psiphon · Built-In',
            countryCode: item.cc,
            sourceName: 'psiphon',
            pingMs: res.pingMs,
            eligibility: 'cb_verified',
            autoDisabled: false,
            autoDisabledReason: undefined,
            lastCheckedAt: new Date().toISOString(),
          });
        } else {
          this.quarantineKey(item.pKey);
        }
      }

      await this.hunterEngine.setRoutes([]);
      if (anyWon) {
        await this.singBox.setRoutes(this.collectPersistentSingBoxRoutes());
      }
      diagLog.info('proxy-module', 'Batched Psiphon zone verification complete', {
        results: results.map((r) => ({
          zone: r.item.zoneId,
          cc: r.item.cc,
          eligibility: r.res.eligibility,
          pingMs: r.res.pingMs,
          error: r.res.error,
        })),
      });
      this.emitStatus();
    } finally {
      this.scanningCount = Math.max(0, this.scanningCount - 1);
      this.emitStatus();
    }
  }

  /**
   * Silently health-pings already CB-Verified zones & custom routes over their existing
   * loopback/proxy ports without setting status to Probing or restarting HiddifyCore/sing-box.
   */
  private async pingVerifiedSlotsInPlace(rehuntBroken = true): Promise<void> {
    if (!this.settings.enabled) return;
    const disabledSet = new Set(this.settings.disabledZones);
    const verifiedZones = PROXY_ZONES.filter((z) => {
      if (disabledSet.has(z.id)) return false;
      const s = this.zoneSlots.get(z.id);
      return s?.eligibility === 'cb_verified' && Boolean(s.proxyUrl) && this.zoneOutbounds.has(z.id);
    });
    const verifiedCustoms = this.settings.customProxies.filter((c) => {
      if (!c.enabled) return false;
      const s = this.customSlots.get(c.id);
      return s?.eligibility === 'cb_verified' && Boolean(s.proxyUrl);
    });

    if (verifiedZones.length === 0 && verifiedCustoms.length === 0) return;

    const brokenZones: ProxyZoneId[] = [];
    await Promise.all([
      ...verifiedZones.map(async (z) => {
        const cur = this.zoneSlots.get(z.id);
        if (!cur?.proxyUrl) return;
        const timeout = cur.protocol === 'psiphon' ? 10_000 : PROBE_TIMEOUT_MS;
        const check = await this.probeEndpoint(`zone_${z.id}`, cur.proxyUrl, timeout);
        if (check.eligibility === 'cb_verified') {
          this.zoneSlots.set(z.id, {
            ...cur,
            pingMs: check.pingMs,
            eligibility: 'cb_verified',
            lastCheckedAt: new Date().toISOString(),
            lastError: undefined,
          });
        } else {
          this.zoneOutbounds.delete(z.id);
          this.zoneSlots.set(z.id, {
            ...cur,
            pingMs: check.pingMs,
            eligibility: check.eligibility,
            lastCheckedAt: new Date().toISOString(),
            lastError: check.error || 'Verified tunnel dropped during ping',
          });
          brokenZones.push(z.id);
        }
      }),
      ...verifiedCustoms.map(async (c) => {
        const cur = this.customSlots.get(c.id);
        if (!cur?.proxyUrl) return;
        const check = await this.probeEndpoint(c.id, cur.proxyUrl, PROBE_TIMEOUT_MS);
        this.customSlots.set(c.id, {
          ...cur,
          pingMs: check.pingMs,
          eligibility: check.eligibility,
          lastCheckedAt: new Date().toISOString(),
          lastError: check.error,
        });
      }),
    ]);

    this.emitStatus();
    if (rehuntBroken && brokenZones.length > 0) {
      for (const zId of brokenZones) {
        await this.refreshZoneSlot(zId, true);
      }
    }
  }

  async refreshAll(forceFetchPool = false): Promise<ProxyModuleStatusSnapshot> {
    if (this.refreshAllPromise && !forceFetchPool) {
      return this.refreshAllPromise;
    }
    this.refreshAllPromise = (async () => {
      const hasVpnCustom = this.customOutbounds.size > 0;
      if (this.settings.autoFreePoolEnabled || hasVpnCustom) {
        await this.singBox.ensureInstalled(this.settings.psiphonEnabled !== false);
        await this.hunterEngine.ensureInstalled(this.settings.psiphonEnabled !== false);
      }

      if (forceFetchPool) {
        this.autoDisabledZones.clear();
      }

      // First ping any already CB-Verified zones/customs in-place (zero disruption to working routes)
      await this.pingVerifiedSlotsInPlace(false);

      const needCustomScan = this.settings.customProxies.filter((c) => {
        if (!c.enabled) return false;
        const cur = this.customSlots.get(c.id);
        return !cur || cur.eligibility !== 'cb_verified';
      });

      const disabledSet = new Set(this.settings.disabledZones);
      const orderedZones = [
        ...PROXY_ZONES.filter((z) => z.slotNumber === 1),
        ...PROXY_ZONES.filter((z) => z.slotNumber === 2),
      ];
      const anyZoneNeedsHunt = orderedZones.some((z) => {
        if (disabledSet.has(z.id) || this.autoDisabledZones.has(z.id)) return false;
        const cur = this.zoneSlots.get(z.id);
        return !cur || cur.eligibility !== 'cb_verified' || !this.zoneOutbounds.has(z.id);
      });

      if (this.settings.autoFreePoolEnabled && (anyZoneNeedsHunt || forceFetchPool)) {
        await this.fetchCommunityVpnPool(forceFetchPool);
      }
      if (needCustomScan.length > 0) {
        await Promise.allSettled(needCustomScan.map((c) => this.refreshCustomSlot(c.id)));
      }

      if (anyZoneNeedsHunt) {
        // Stage 1: Batch-verify Psiphon on isolated hunterEngine for non-locked, non-paused slots
        await this.batchVerifyPsiphonZones();

        // Stage 2: Hunt remaining non-CB-Verified, non-auto-paused slots (Slot 1 across regions, then Slot 2)
        for (const z of orderedZones) {
          if (disabledSet.has(z.id) || this.autoDisabledZones.has(z.id)) continue;
          const current = this.zoneSlots.get(z.id);
          if (current?.eligibility === 'cb_verified' && this.zoneOutbounds.has(z.id)) {
            continue;
          }
          await this.refreshZoneSlot(z.id, false);
        }
      }
      return this.getStatusSnapshot();
    })().finally(() => {
      this.refreshAllPromise = null;
    });
    return this.refreshAllPromise;
  }

  private async refreshUnhealthyOrStaleSlots(): Promise<void> {
    await this.pingVerifiedSlotsInPlace(false);
    const disabled = new Set(this.settings.disabledZones ?? []);
    for (const c of this.settings.customProxies) {
      if (!c.enabled) continue;
      const cur = this.customSlots.get(c.id);
      if (!cur || cur.eligibility !== 'cb_verified') {
        await this.refreshCustomSlot(c.id);
      }
    }
    if (this.settings.autoFreePoolEnabled) {
      await this.fetchCommunityVpnPool(false);
    }
    for (const z of PROXY_ZONES) {
      if (disabled.has(z.id) || this.autoDisabledZones.has(z.id)) continue;
      const cur = this.zoneSlots.get(z.id);
      if (!cur || cur.eligibility !== 'cb_verified' || !this.zoneOutbounds.has(z.id)) {
        await this.refreshZoneSlot(z.id, false);
      }
    }
  }

  /**
   * Background hunter tick (runs safely on isolated hunterEngine without interrupting locked tunnels).
   * Keeps rotating through remaining CF-Blocked / untested candidates until CB-Verified is found
   * or candidates exhaust (auto-pausing the slot until a new feed snapshot arrives).
   */
  private async stepBackgroundHunter(): Promise<void> {
    if (
      !this.settings.enabled ||
      !this.settings.autoFreePoolEnabled ||
      this.refreshAllPromise ||
      this.zoneHuntInFlight.size > 0 ||
      this.scanningCount > 0
    ) {
      return;
    }

    // Refresh pool cache silently every POOL_CACHE_TTL_MS so exhausted zones re-awaken on new nodes
    await this.fetchCommunityVpnPool(false);

    const disabledSet = new Set(this.settings.disabledZones ?? []);
    const orderedZones = [
      ...PROXY_ZONES.filter((z) => z.slotNumber === 1),
      ...PROXY_ZONES.filter((z) => z.slotNumber === 2),
    ];

    let target: (typeof orderedZones)[number] | undefined;
    const len = orderedZones.length;
    for (let offset = 0; offset < len; offset += 1) {
      const idx = (this.bgHuntCursor + offset) % len;
      const z = orderedZones[idx];
      if (disabledSet.has(z.id) || this.autoDisabledZones.has(z.id)) continue;
      const cur = this.zoneSlots.get(z.id);
      if (!cur || cur.eligibility !== 'cb_verified' || !this.zoneOutbounds.has(z.id)) {
        target = z;
        this.bgHuntCursor = (idx + 1) % len;
        break;
      }
    }

    if (!target) return;
    await this.refreshZoneSlot(target.id, false);
  }

  hasVerifiedSlots(): boolean {
    for (const s of this.customSlots.values()) {
      if (s.eligibility === 'cb_verified' && s.proxyUrl) return true;
    }
    for (const s of this.zoneSlots.values()) {
      if (s.eligibility === 'cb_verified' && s.proxyUrl) return true;
    }
    return false;
  }

  /**
   * Fetches arbitrary HTTP/JSON text through the fastest CB-Verified VPN slot (used as Layer 2
   * Cloudflare 403 failsafe for Chaturbate live polls, CBExplorer, CBHours, Chaturfier, etc.).
   */
  async fetchViaVerifiedPool(
    url: string,
    headers: Record<string, string>,
    timeoutMs = 8_000
  ): Promise<{
    ok: boolean;
    status: number;
    text: string;
    cfChallenge: boolean;
    viaProxyId?: string;
  }> {
    if (!this.settings.enabled) {
      return { ok: false, status: 0, text: '', cfChallenge: false };
    }
    let host = url;
    try {
      host = new URL(url).host.toLowerCase();
    } catch {
      // ignore URL parse error
    }
    const now = Date.now();
    for (const [k, until] of this.hostProxyCfCooldowns.entries()) {
      if (now >= until) this.hostProxyCfCooldowns.delete(k);
    }

    const allDiagnostics = [
      ...Array.from(this.customSlots.values()),
      ...Array.from(this.zoneSlots.values()),
    ];
    const ranked = rankUnifiedPoolForFailover(allDiagnostics);
    for (const slot of ranked.slice(0, 4)) {
      const cdKey = `${host}:${slot.id}`;
      if ((this.hostProxyCfCooldowns.get(cdKey) ?? 0) > Date.now()) {
        continue;
      }
      const part = await this.ensureSlotSession(slot.id, slot.proxyUrl);
      if (!part) continue;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await part.fetcher(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        const text = await res.text();
        const cfChallenge = isCloudflareChallengeResponse(res.status, res.headers, text);
        if (cfChallenge || res.status === 403) {
          this.hostProxyCfCooldowns.set(cdKey, Date.now() + HOST_PROXY_CF_COOLDOWN_MS);
          continue;
        }
        return {
          ok: res.ok,
          status: res.status,
          text,
          cfChallenge: false,
          viaProxyId: slot.id,
        };
      } catch {
        // try next verified tunnel
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, status: 0, text: '', cfChallenge: true };
  }

  private async resolveDirectThroughFetcher(
    username: string,
    fetcher: RelayFetcher,
    timeoutMs = 8_000
  ): Promise<
    LiveStreamResolveResult & {
      geoBlocked?: boolean;
      cfBlocked?: boolean;
      ageGated?: boolean;
      roomSubject?: string;
      tags?: string[];
    }
  > {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const apiRes = await fetcher(
        `https://chaturbate.com/api/chatvideocontext/${encodeURIComponent(username)}/`,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            'User-Agent': CB_UA,
            Referer: `https://chaturbate.com/${encodeURIComponent(username)}/`,
            'X-Requested-With': 'XMLHttpRequest',
          },
          signal: controller.signal,
        }
      );

      let roomStatus: string | undefined;
      let numViewers: number | undefined;
      const apiBody = await apiRes.text();
      if (apiRes.status === 403 && /age-gate-required|age verification required/i.test(apiBody)) {
        return {
          ok: false,
          ageGated: true,
          error: 'Exit region requires Chaturbate age verification.',
        };
      }
      if (isCloudflareChallengeResponse(apiRes.status, apiRes.headers, apiBody)) {
        return { ok: false, cfBlocked: true, error: 'Cloudflare challenge on tunnel' };
      }

      if (apiRes.ok) {
        try {
          const ctx = JSON.parse(apiBody) as {
            hls_source?: string;
            room_status?: string;
            num_viewers?: number;
          };
          roomStatus =
            typeof ctx.room_status === 'string' ? ctx.room_status.toLowerCase() : undefined;
          numViewers = typeof ctx.num_viewers === 'number' ? ctx.num_viewers : undefined;
          const hlsUrl =
            typeof ctx.hls_source === 'string' && /^https?:\/\//i.test(ctx.hls_source)
              ? ctx.hls_source
              : '';
          if (hlsUrl) {
            return { ok: true, hlsUrl, roomStatus, numViewers };
          }
          if (roomStatus && ['offline', 'private', 'away'].includes(roomStatus)) {
            return {
              ok: false,
              roomStatus,
              numViewers,
              error: `Room is ${roomStatus}.`,
            };
          }
        } catch {
          // fall through to embed check
        }
      }

      const embedRes = await fetcher(
        `https://chaturbate.com/embed/${encodeURIComponent(username)}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black`,
        {
          method: 'GET',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'User-Agent': CB_UA,
            Referer: 'https://chaturbate.com/',
          },
          signal: controller.signal,
        }
      );
      const html = await embedRes.text();
      if (isCloudflareChallengeResponse(embedRes.status, embedRes.headers, html)) {
        return { ok: false, cfBlocked: true, error: 'Cloudflare challenge on embed' };
      }
      if (detectGeoBlockSignal(embedRes.status || apiRes.status, roomStatus, html)) {
        return {
          ok: false,
          roomStatus: roomStatus || 'geoblocked',
          geoBlocked: true,
          error: 'Geo-blocked in this region.',
        };
      }
      const match = html.match(/window\.initialRoomDossier\s*=\s*"((?:\\.|[^"\\])*)"/);
      if (match?.[1]) {
        const rawJsonStr = JSON.parse(`"${match[1]}"`) as string;
        const dossier = JSON.parse(rawJsonStr) as {
          hls_source?: string;
          room_status?: string;
          num_viewers?: number;
          num_users?: number;
          room_title?: string;
          tags?: string[];
        };
        const dStatus =
          typeof dossier.room_status === 'string'
            ? dossier.room_status.toLowerCase()
            : roomStatus;
        const dViewers =
          typeof dossier.num_viewers === 'number'
            ? dossier.num_viewers
            : typeof dossier.num_users === 'number'
              ? dossier.num_users
              : numViewers;
        const hlsUrl =
          typeof dossier.hls_source === 'string' && /^https?:\/\//i.test(dossier.hls_source)
            ? dossier.hls_source
            : '';
        if (hlsUrl || (dStatus && ['public', 'private', 'away'].includes(dStatus))) {
          return {
            ok: Boolean(hlsUrl),
            hlsUrl,
            roomStatus: dStatus,
            numViewers: dViewers,
            roomSubject: typeof dossier.room_title === 'string' ? dossier.room_title : '',
            tags: Array.isArray(dossier.tags) ? dossier.tags : [],
          };
        }
      }
      return {
        ok: false,
        roomStatus,
        numViewers,
        error: `HTTP ${embedRes.status || apiRes.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'VPN tunnel fetch error.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Checks live online status via verified proxy pool strictly for opted-in (`geoProxyFallback`)
   * models that returned empty/geo-blocked from the direct live feed & embed checks.
   */
  async checkLiveStatusesForOptedInModels(
    rawUsernames: string[],
    options?: { includeAllOnCfFailsafe?: boolean }
  ): Promise<Record<string, LiveRoomInfo>> {
    const results: Record<string, LiveRoomInfo> = {};
    const includeAll = Boolean(options?.includeAllOnCfFailsafe);
    if (
      !this.settings.enabled ||
      (!includeAll && this.optedInModels.size === 0) ||
      !Array.isArray(rawUsernames)
    ) {
      return results;
    }

    const targets = rawUsernames
      .map((u) => String(u || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, ''))
      .filter((u) => {
        if (!u) return false;
        const opt = this.optedInModels.get(u);
        if (!opt?.geoProxyFallback && !includeAll) return false;
        const cooldownUntil = this.modelOfflineCooldowns.get(u) ?? 0;
        return Date.now() >= cooldownUntil;
      });

    if (targets.length === 0) return results;

    const allDiagnostics = [
      ...Array.from(this.customSlots.values()),
      ...Array.from(this.zoneSlots.values()),
    ];
    const hasVerified = rankUnifiedPoolForFailover(allDiagnostics).length > 0;
    if (!hasVerified) return results;

    // Prioritize opted-in models before general CF-failsafe batch (cap general failsafe per tick)
    const prioritizedTargets = [
      ...targets.filter((u) => this.optedInModels.get(u)?.geoProxyFallback),
      ...targets.filter((u) => !this.optedInModels.get(u)?.geoProxyFallback).slice(0, 30),
    ];

    const checkOneViaProxy = async (clean: string) => {
      const opt = this.optedInModels.get(clean);
      const stickyId = opt?.preferredProxyRegion || opt?.lastWorkingProxyRegion;
      const ranked = rankUnifiedPoolForFailover(allDiagnostics, stickyId);
      let sawOffline = false;

      for (const node of ranked.slice(0, 3)) {
        const part = await this.ensureSlotSession(node.id, node.proxyUrl);
        if (!part) continue;

        const res = await this.resolveDirectThroughFetcher(clean, part.fetcher, 7_000);
        const st = (res.roomStatus || '').toLowerCase();
        const isLiveOnline =
          (res.ok && Boolean(res.hlsUrl)) ||
          st === 'public' ||
          st === 'private' ||
          st === 'away';

        if (isLiveOnline) {
          this.modelOfflineCooldowns.delete(clean);
          if (opt && opt.lastWorkingProxyRegion !== node.id) {
            opt.lastWorkingProxyRegion = node.id;
            this.onModelRouteLearned?.(clean, node.id);
          }
          results[clean] = {
            username: clean,
            currentShow: st || 'public',
            numUsers: typeof res.numViewers === 'number' ? res.numViewers : 0,
            roomSubject: res.roomSubject || '',
            tags: Array.isArray(res.tags) ? res.tags : [],
            isHd: false,
            imageUrl: `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(clean)}.jpg`,
            iframeEmbed: '',
            lastCheckedAt: new Date().toISOString(),
          };
          return;
        }
        if (st === 'offline') {
          sawOffline = true;
          break;
        }
      }

      if (sawOffline) {
        this.modelOfflineCooldowns.set(clean, Date.now() + OFFLINE_MODEL_COOLDOWN_MS);
      }
    };

    const concurrency = 3;
    for (let i = 0; i < prioritizedTargets.length; i += concurrency) {
      await Promise.all(
        prioritizedTargets.slice(i, i + concurrency).map((u) => checkOneViaProxy(u))
      );
    }
    return results;
  }

  /**
   * Resolves stream via natural direct route first; only cascades across CB-Verified unified
   * pool (sing-box zone VPNs + custom VPN/proxy entries sorted closest/fastest first) when
   * the model is opted-in and direct fails.
   */
  async resolveStreamWithFallback(
    rawUsername: string,
    directResolver: (username: string) => Promise<LiveStreamResolveResult>,
    options?: {
      attachPlaybackRelay?: boolean;
      forceProxyId?: string;
      excludeProxyIds?: string[];
    }
  ): Promise<LiveStreamResolveResult> {
    const clean = String(rawUsername || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    if (!clean) return { ok: false, error: 'Invalid username.' };

    const excludeSet = new Set(
      (options?.excludeProxyIds ?? []).map((x) => x.trim()).filter(Boolean)
    );
    const forceProxyId = options?.forceProxyId?.trim() || undefined;
    const optIn = this.optedInModels.get(clean);

    // If user explicitly asked to switch to a specific proxy route or skip failed proxies, go straight to proxy cascade
    const bypassDirect =
      Boolean(forceProxyId || excludeSet.size > 0) &&
      this.settings.enabled &&
      Boolean(optIn?.geoProxyFallback);

    const directRes = bypassDirect
      ? ({ ok: false, error: 'Switched to manual proxy route.' } as LiveStreamResolveResult)
      : await directResolver(clean);
    if (directRes.ok && directRes.hlsUrl) {
      this.modelOfflineCooldowns.delete(clean);
      return directRes;
    }

    const directCfChallenge = Boolean(directRes.cfChallenge);
    if (!this.settings.enabled || (!optIn?.geoProxyFallback && !directCfChallenge)) {
      return directRes;
    }

    if (!bypassDirect && !directCfChallenge) {
      const cooldownUntil = this.modelOfflineCooldowns.get(clean) ?? 0;
      if (Date.now() < cooldownUntil) {
        return directRes;
      }
    }

    if (
      directRes.roomStatus &&
      ['private', 'away'].includes(directRes.roomStatus.toLowerCase())
    ) {
      return directRes;
    }

    const allDiagnostics = [
      ...Array.from(this.customSlots.values()),
      ...Array.from(this.zoneSlots.values()),
    ];
    const stickyId = forceProxyId || optIn?.preferredProxyRegion || optIn?.lastWorkingProxyRegion;
    let ranked = rankUnifiedPoolForFailover(allDiagnostics, stickyId, excludeSet);

    if (ranked.length === 0 && excludeSet.size > 0) {
      // Allow retrying previously excluded routes if all others are gone
      ranked = rankUnifiedPoolForFailover(allDiagnostics, stickyId);
    }

    if (ranked.length === 0) {
      await this.refreshAll(false);
      ranked = rankUnifiedPoolForFailover(
        [...Array.from(this.customSlots.values()), ...Array.from(this.zoneSlots.values())],
        stickyId,
        excludeSet
      );
    }

    if (ranked.length === 0) {
      return {
        ...directRes,
        error: directRes.error || 'No Cloudflare-clean CB-Verified VPN node currently available.',
      };
    }

    let sawOfflineEverywhere = directRes.roomStatus === 'offline';

    for (const node of ranked.slice(0, 5)) {
      const part = await this.ensureSlotSession(node.id, node.proxyUrl);
      if (!part) continue;

      const res = await this.resolveDirectThroughFetcher(clean, part.fetcher, 8_000);
      if (res.ok && res.hlsUrl) {
        this.modelOfflineCooldowns.delete(clean);
        const isOptedInGeoModel = Boolean(optIn?.geoProxyFallback);
        const routeTag =
          node.kind === 'custom'
            ? `${node.zoneLabel}${node.pingMs ? ` · ${node.pingMs}ms` : ''}`
            : `${node.zoneId}${node.countryCode ? ` (${node.countryCode})` : ''}${
                node.pingMs ? ` · ${node.pingMs}ms` : ''
              }`;

        if (optIn && optIn.lastWorkingProxyRegion !== node.id) {
          optIn.lastWorkingProxyRegion = node.id;
          this.onModelRouteLearned?.(clean, node.id);
        }

        // Only attach proxy video relay & metadata for models explicitly opted into geo-proxy fallback.
        // Non-geo models rescued purely from a direct CF 403 metadata check omit proxyId/proxyIsFreePool
        // so both Live Playback and Auto-DVR stream directly at full 1080p/source ISP speed without caps or proxy pills!
        let proxyRelayUrl: string | undefined;
        if (options?.attachPlaybackRelay && isOptedInGeoModel) {
          const relayHandle = await liveHlsRelay.registerStream([res.hlsUrl], {
            fetcher: part.fetcher,
            idleEvictMs: 90_000,
          });
          proxyRelayUrl = relayHandle.mapUrl(res.hlsUrl, true);
        }

        diagLog.info('proxy-module', 'Resolved stream via VPN tunnel', {
          username: clean,
          proxyId: node.id,
          route: isOptedInGeoModel ? routeTag : `cf-metadata-only (${routeTag})`,
          protocol: node.protocol,
          relayedVideo: Boolean(proxyRelayUrl),
        });

        return {
          ok: true,
          hlsUrl: res.hlsUrl,
          proxyRelayUrl,
          proxyRouteLabel: isOptedInGeoModel ? routeTag : undefined,
          proxyId: isOptedInGeoModel ? node.id : undefined,
          proxyIsFreePool: isOptedInGeoModel ? node.kind === 'zone' : false,
          roomStatus: res.roomStatus,
          numViewers: res.numViewers,
        };
      }

      if (res.cfBlocked || res.ageGated || (!res.roomStatus && !res.geoBlocked)) {
        sawOfflineEverywhere = false;
        if (node.kind === 'zone' && node.zoneId) {
          void this.refreshZoneSlot(node.zoneId, true);
        } else if (node.kind === 'custom') {
          void this.refreshCustomSlot(node.id);
        }
      } else if (res.roomStatus === 'offline') {
        sawOfflineEverywhere = true;
      } else if (res.geoBlocked) {
        sawOfflineEverywhere = false;
      }
    }

    if (sawOfflineEverywhere) {
      this.modelOfflineCooldowns.set(clean, Date.now() + OFFLINE_MODEL_COOLDOWN_MS);
    }

    return directRes;
  }
}
