import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Globe,
  Link2,
  Plus,
  Radar,
  RefreshCw,
  ShieldAlert,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { DEFAULT_PROXY_MODULE_SETTINGS, desktopBridge } from '../../services/bridge';
import {
  CustomProxyEntry,
  DvrQualityCap,
  ProxyBaseZoneId,
  ProxyEligibilityStatus,
  ProxyModuleSettings,
  ProxyModuleStatusSnapshot,
  ProxyZoneId,
  SingBoxEngineState,
} from '../../types/models';

const PROXY_BASE_ZONE_GROUPS: Array<{
  baseId: ProxyBaseZoneId;
  title: string;
  slotIds: [ProxyZoneId, ProxyZoneId];
}> = [
  { baseId: 'AS-IN', title: 'Asia — Indian Subcontinent', slotIds: ['AS-IN-1', 'AS-IN-2'] },
  { baseId: 'AS-SEA', title: 'Asia — Southeast Asia', slotIds: ['AS-SEA-1', 'AS-SEA-2'] },
  { baseId: 'AS-ME', title: 'Asia — Middle East', slotIds: ['AS-ME-1', 'AS-ME-2'] },
  { baseId: 'AS-CA', title: 'Asia — Central Asia', slotIds: ['AS-CA-1', 'AS-CA-2'] },
  { baseId: 'EU', title: 'Europe', slotIds: ['EU-1', 'EU-2'] },
  { baseId: 'NA', title: 'North America', slotIds: ['NA-1', 'NA-2'] },
  { baseId: 'SA', title: 'South America', slotIds: ['SA-1', 'SA-2'] },
  { baseId: 'EA/O', title: 'East Asia & Oceania', slotIds: ['EA/O-1', 'EA/O-2'] },
];

interface ProxyModuleTabProps {
  open: boolean;
  proxyModule?: ProxyModuleSettings;
  onUpdateProxyModule: (next: ProxyModuleSettings) => void;
}

function renderEligibilityBadge(elig: ProxyEligibilityStatus, autoDisabled?: boolean) {
  if (autoDisabled && elig !== 'cb_verified' && elig !== 'probing') {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-500/15 text-slate-300 border border-slate-400/35"
        title="All currently listed nodes in feed exhausted or blocked; auto-paused until list updates"
      >
        <WifiOff className="w-3 h-3" />
        Auto-Paused
      </span>
    );
  }
  switch (elig) {
    case 'cb_verified':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
          <CheckCircle2 className="w-3 h-3" />
          CB Verified
        </span>
      );
    case 'cf_blocked':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-400/40">
          <ShieldAlert className="w-3 h-3" />
          CF Blocked
        </span>
      );
    case 'age_gated':
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-orange-500/15 text-orange-200 border border-orange-400/40"
          title="Chaturbate requires age verification from exit countries in this region"
        >
          <ShieldAlert className="w-3 h-3" />
          Age-Gated
        </span>
      );
    case 'probing':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/45 animate-pulse">
          <RefreshCw className="w-3 h-3 animate-spin" />
          Probing
        </span>
      );
    case 'offline':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/15 text-rose-200 border border-rose-400/40">
          <WifiOff className="w-3 h-3" />
          No Node
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/5 text-slate-400 border border-white/10">
          Untested
        </span>
      );
  }
}

function renderEngineBadge(
  state?: SingBoxEngineState,
  version?: string,
  supportsPsiphon?: boolean
) {
  switch (state) {
    case 'running':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          {supportsPsiphon ? 'Hiddify/Psiphon' : 'sing-box'} {version ? `v${version}` : ''} · Active
        </span>
      );
    case 'ready':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-cyan-500/15 text-cyan-200 border border-cyan-400/40">
          <CheckCircle2 className="w-3 h-3" />
          {supportsPsiphon ? 'Hiddify/Psiphon' : 'sing-box'} {version ? `v${version}` : ''} · Ready
        </span>
      );
    case 'downloading':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/45 animate-pulse">
          <Download className="w-3 h-3" />
          Installing VPN + Psiphon core...
        </span>
      );
    case 'error':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-rose-500/15 text-rose-200 border border-rose-400/40">
          Engine Error
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-500/15 text-amber-200 border border-amber-400/40">
          Auto-installs on verify
        </span>
      );
  }
}

function renderPingPill(pingMs: number | null, elig: ProxyEligibilityStatus) {
  if (elig === 'probing') {
    return (
      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-white/5 text-slate-400 border border-white/10">
        ...
      </span>
    );
  }
  if (pingMs === null || !Number.isFinite(pingMs)) {
    return (
      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-black/35 text-slate-500 border border-white/10">
        -- ms
      </span>
    );
  }
  const colorCls =
    pingMs < 180
      ? 'bg-emerald-950/80 text-emerald-300 border-emerald-400/40'
      : pingMs < 450
        ? 'bg-amber-950/80 text-amber-300 border-amber-400/40'
        : 'bg-rose-950/80 text-rose-300 border-rose-400/40';
  return (
    <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border ${colorCls}`}>
      {pingMs} ms
    </span>
  );
}

export const ProxyModuleTab: React.FC<ProxyModuleTabProps> = ({
  open,
  proxyModule,
  onUpdateProxyModule,
}) => {
  const cfg = proxyModule ?? DEFAULT_PROXY_MODULE_SETTINGS;
  const [snapshot, setSnapshot] = useState<ProxyModuleStatusSnapshot | null>(null);
  const [customUrlDraft, setCustomUrlDraft] = useState('');
  const [customLabelDraft, setCustomLabelDraft] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);
  const [subUrlDraft, setSubUrlDraft] = useState('');
  const [busySlotIds, setBusySlotIds] = useState<Record<string, boolean>>({});
  const [installingEngine, setInstallingEngine] = useState(false);
  const [detectingLocal, setDetectingLocal] = useState(false);
  const [localDetectedNotice, setLocalDetectedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    desktopBridge.setProxyMonitorActive(open);
    if (open) {
      void desktopBridge.getProxyStatus().then((snap) => {
        if (snap) setSnapshot(snap);
      });
    }
    return () => {
      desktopBridge.setProxyMonitorActive(false);
    };
  }, [open]);

  useEffect(() => {
    if (!desktopBridge.isElectron()) return;
    return desktopBridge.onProxyStatusChanged((snap) => {
      setSnapshot(snap);
    });
  }, []);

  const patchCfg = (patch: Partial<ProxyModuleSettings>) => {
    onUpdateProxyModule({ ...cfg, ...patch });
  };

  const disabledSet = new Set(cfg.disabledZones ?? []);

  const handleToggleZone = (zoneId: ProxyZoneId) => {
    const next = new Set(disabledSet);
    if (next.has(zoneId)) next.delete(zoneId);
    else next.add(zoneId);
    patchCfg({ disabledZones: Array.from(next) });
  };

  const handleRefreshZone = async (zoneId: ProxyZoneId) => {
    setBusySlotIds((prev) => ({ ...prev, [zoneId]: true }));
    try {
      await desktopBridge.refreshProxyZone(zoneId, true);
    } finally {
      setBusySlotIds((prev) => ({ ...prev, [zoneId]: false }));
    }
  };

  const handleRefreshCustom = async (customId: string) => {
    setBusySlotIds((prev) => ({ ...prev, [customId]: true }));
    try {
      await desktopBridge.refreshProxyCustom(customId);
    } finally {
      setBusySlotIds((prev) => ({ ...prev, [customId]: false }));
    }
  };

  const handleInstallEngine = async () => {
    setInstallingEngine(true);
    try {
      const snap = await desktopBridge.installSingBoxEngine();
      if (snap) setSnapshot(snap);
    } finally {
      setInstallingEngine(false);
    }
  };

  const handlePickBinary = async () => {
    const res = await desktopBridge.pickSingBoxBinary();
    if (!res.canceled && res.filePath) {
      patchCfg({ singBoxPath: res.filePath });
    }
  };

  const handleDetectLocalPorts = async () => {
    setDetectingLocal(true);
    setLocalDetectedNotice(null);
    try {
      const hits = await desktopBridge.detectLocalVpnPorts();
      if (hits.length === 0) {
        setLocalDetectedNotice(
          'No active local VPN ports found on 1080, 10808, 10809, 2080, 7890, 9050, or 40000.'
        );
        return;
      }
      const existingUrls = new Set(cfg.customProxies.map((c) => c.url.toLowerCase()));
      const additions: CustomProxyEntry[] = [];
      for (const h of hits) {
        if (existingUrls.has(h.url.toLowerCase())) continue;
        additions.push({
          id: `cpx_${Date.now()}_${h.port}`,
          url: h.url,
          label: h.hint,
          enabled: true,
        });
      }
      if (additions.length > 0) {
        patchCfg({ customProxies: [...cfg.customProxies, ...additions] });
        setLocalDetectedNotice(`Added ${additions.length} active local VPN port(s).`);
      } else {
        setLocalDetectedNotice(`Found ${hits.length} local VPN port(s) already in your pool.`);
      }
    } finally {
      setDetectingLocal(false);
    }
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = customUrlDraft.trim();
    if (!raw) {
      setCustomError(
        'Enter a VPN link (vless://, trojan://, ss://, vmess://, hy2://), proxy (socks5://host:port), or WireGuard .conf.'
      );
      return;
    }

    const isWireGuard = /\[Interface\]/i.test(raw) && /\[Peer\]/i.test(raw);
    const isVpnUri = /^(?:vless|trojan|ss|vmess|hy2|hysteria2):\/\//i.test(raw);

    let normalized = raw;
    if (!isWireGuard && !isVpnUri) {
      normalized = /^[a-z0-9]+:\/\//i.test(raw) ? raw : `http://${raw}`;
      let parsed: URL;
      try {
        parsed = new URL(normalized);
      } catch {
        setCustomError('Invalid proxy or VPN URI format.');
        return;
      }
      const proto = parsed.protocol.replace(/:$/, '').toLowerCase();
      if (!['http', 'https', 'socks4', 'socks5'].includes(proto) || !parsed.hostname || !parsed.port) {
        setCustomError('Provide http, https, socks4, socks5, or a valid VPN URI / WireGuard .conf.');
        return;
      }
    }

    setCustomError(null);
    const nextEntry: CustomProxyEntry = {
      id: `cpx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      url: normalized,
      label:
        customLabelDraft.trim() ||
        (isWireGuard ? 'WireGuard VPN' : isVpnUri ? raw.split('#')[1] || 'Custom VPN Node' : raw),
      enabled: true,
    };
    patchCfg({ customProxies: [...cfg.customProxies, nextEntry] });
    setCustomUrlDraft('');
    setCustomLabelDraft('');
  };

  const handleAddSubscription = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = subUrlDraft.trim();
    if (!/^https?:\/\//i.test(clean)) return;
    const prev = cfg.customSubscriptions ?? [];
    if (!prev.includes(clean)) {
      patchCfg({ customSubscriptions: [...prev, clean] });
    }
    setSubUrlDraft('');
  };

  const verifiedZoneCount =
    snapshot?.zoneSlots.filter((z) => z.eligibility === 'cb_verified').length ?? 0;
  const verifiedCustomCount =
    snapshot?.customSlots.filter((c) => c.eligibility === 'cb_verified').length ?? 0;

  return (
    <div key="settings-proxy-module" className="space-y-4 animate-panel-enter">
      {/* Master Proxy Module + sing-box Engine Card */}
      <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-orange-200 flex items-center gap-2">
              <Globe className="w-4 h-4 text-orange-400" />
              <span>Proxy Module — sing-box Open-Source VPN Engine</span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-1 max-w-2xl leading-relaxed">
              Uses zero-admin userspace <span className="text-slate-200 font-semibold">SagerNet sing-box</span> tunnels
              (VLESS / Trojan / Shadowsocks / VMess / Hysteria2 / WireGuard) to bypass Cloudflare &amp; geo-blocks
              strictly on opted-in models across Stage, Wall, PiP, Snapshots &amp; Auto-DVR.
            </p>
          </div>

          <button
            type="button"
            disabled={snapshot?.scanning}
            onClick={() => void desktopBridge.refreshProxyPool(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-orange-500/20 hover:bg-orange-500/30 text-orange-200 border border-orange-400/45 disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${snapshot?.scanning ? 'animate-spin' : ''}`} />
            <span>{snapshot?.scanning ? 'Hunting & Verifying...' : 'Re-Ping & Verify All'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <label className="flex items-center justify-between gap-2 min-w-0 p-2.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-slate-200 cursor-pointer">
            <span className="truncate">Enable Proxy Module</span>
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => patchCfg({ enabled: e.target.checked })}
              className="rounded border-white/20 bg-black/40 accent-orange-500 shrink-0"
            />
          </label>

          <label
            title="Use built-in open-source Psiphon tunnels (per-model isolated, ~2 Mbps free speed, best at 480p)"
            className="flex items-center justify-between gap-2 min-w-0 p-2.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-slate-200 cursor-pointer"
          >
            <span className="truncate">Built-In Psiphon Tunnels</span>
            <input
              type="checkbox"
              checked={cfg.psiphonEnabled !== false}
              onChange={(e) => patchCfg({ psiphonEnabled: e.target.checked })}
              className="rounded border-white/20 bg-black/40 accent-orange-500 shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-2 min-w-0 p-2.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs text-slate-200 cursor-pointer">
            <span className="truncate">Auto Community VPN Pool</span>
            <input
              type="checkbox"
              checked={cfg.autoFreePoolEnabled}
              onChange={(e) => patchCfg({ autoFreePoolEnabled: e.target.checked })}
              className="rounded border-white/20 bg-black/40 accent-orange-500 shrink-0"
            />
          </label>

          <div className="flex items-center justify-between gap-2 min-w-0 p-2.5 rounded-xl bg-white/[0.03] border border-white/10">
            <span className="text-xs text-slate-200 whitespace-nowrap shrink-0">Free-Node Cap</span>
            <select
              value={cfg.freeProxyQualityCap}
              onChange={(e) =>
                patchCfg({ freeProxyQualityCap: e.target.value as DvrQualityCap })
              }
              className="studio-input !w-auto min-w-0 max-w-full text-xs !py-1 shrink"
            >
              <option value="480p">480p (Recommended)</option>
              <option value="720p">720p</option>
              <option value="1080p">1080p</option>
              <option value="source">Global / Source</option>
            </select>
          </div>
        </div>

        {/* Hiddify / sing-box + Psiphon Binary Engine Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-black/35 border border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <Cpu className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
            <span className="text-slate-300 font-medium">VPN Core:</span>
            {renderEngineBadge(
              snapshot?.engineState,
              snapshot?.engineVersion,
              snapshot?.supportsPsiphon
            )}
            {snapshot?.engineError && (
              <span className="text-rose-300 text-[10px] font-mono truncate max-w-xs">
                {snapshot.engineError}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={installingEngine || snapshot?.engineState === 'downloading'}
              onClick={() => void handleInstallEngine()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 disabled:opacity-45"
            >
              <Download className="w-3 h-3" />
              <span>
                {snapshot?.enginePath ? 'Verify Core' : installingEngine ? 'Installing...' : 'Install Core'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void handlePickBinary()}
              title={cfg.singBoxPath || snapshot?.enginePath || 'Choose custom sing-box.exe path'}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10"
            >
              <FolderOpen className="w-3 h-3 text-amber-300" />
              <span>Browse</span>
            </button>
            {cfg.singBoxPath && (
              <button
                type="button"
                onClick={() => patchCfg({ singBoxPath: undefined })}
                className="px-2 py-1 rounded-lg text-[10px] text-rose-300 hover:bg-rose-500/15"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 pt-1 border-t border-white/[0.06]">
          <span className="flex items-center gap-1.5">
            <Activity className="w-3 h-3 text-emerald-400" />
            Ready: {verifiedZoneCount}/16 Slot VPNs · {verifiedCustomCount}/{cfg.customProxies.length} Custom CB-Verified
            {typeof snapshot?.vpnNodesAvailable === 'number' && snapshot.vpnNodesAvailable > 0
              ? ` (${snapshot.vpnNodesAvailable} VPN nodes indexed)`
              : ''}
          </span>
          <span>
            {snapshot?.lastPoolFetchAt
              ? `Synced: ${new Date(snapshot.lastPoolFetchAt).toLocaleTimeString()}`
              : 'Feeds: 81+ Open-Source CDN Repos + Built-In Psiphon'}
          </span>
        </div>
      </div>

      {/* 8 Geographic Regions × 2 Paired Slots (16-Slot Global VPN Auto-Arsenal) */}
      <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            16-Slot Global VPN Auto-Arsenal (8 Regions × 2 Independent Tunnels)
          </h4>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Each regional box holds two independent tunnels (1 &amp; 2) on isolated exit nodes. Active CB-Verified tunnels lock without disruption while background hunting rotates empty or CF-blocked slots.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {PROXY_BASE_ZONE_GROUPS.map((group) => {
            const pairSlots = group.slotIds.map((slotId, idx) => {
              const found = snapshot?.zoneSlots.find((s) => s.zoneId === slotId || s.id === slotId);
              return (
                found ?? {
                  id: slotId,
                  kind: 'zone' as const,
                  zoneId: slotId,
                  zoneLabel: `${group.title} (${idx + 1})`,
                  proxyUrl: '',
                  protocol: 'vless' as const,
                  pingMs: null,
                  eligibility: 'untested' as const,
                }
              );
            });
            const verifiedInGroup = pairSlots.filter((s) => s.eligibility === 'cb_verified').length;
            const anyAutoPaused = pairSlots.some((s) => Boolean(s.autoDisabled));

            return (
              <div
                key={group.baseId}
                className={`p-3 rounded-xl border transition-colors space-y-2 ${
                  verifiedInGroup === 2
                    ? 'bg-emerald-950/15 border-emerald-500/30'
                    : verifiedInGroup === 1
                      ? 'bg-emerald-950/10 border-emerald-500/20'
                      : 'bg-white/[0.03] border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/[0.06]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-orange-950/80 text-orange-200 border border-orange-400/45 text-[10px] font-mono font-bold shrink-0">
                      {group.baseId}
                    </span>
                    <span className="text-xs font-semibold text-white truncate">
                      {group.title}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {anyAutoPaused && verifiedInGroup === 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-slate-500/15 text-slate-300 border border-slate-400/30">
                        Paused Until Feed Update
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                        verifiedInGroup > 0
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                          : 'bg-white/5 text-slate-400 border-white/10'
                      }`}
                    >
                      {verifiedInGroup}/2 Verified
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {pairSlots.map((slot, slotIdx) => {
                    const zId = slot.zoneId!;
                    const isDisabled = disabledSet.has(zId);
                    const busy = Boolean(busySlotIds[zId]) || slot.eligibility === 'probing';
                    return (
                      <div
                        key={zId}
                        className={`p-2 rounded-lg border transition-colors space-y-1.5 ${
                          isDisabled
                            ? 'bg-black/25 border-white/5 opacity-55'
                            : slot.eligibility === 'cb_verified'
                              ? 'bg-emerald-950/20 border-emerald-500/25'
                              : slot.autoDisabled
                                ? 'bg-black/25 border-white/5 opacity-75'
                                : 'bg-black/20 border-white/[0.07]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex items-start gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 border border-white/15 text-[10px] font-mono font-semibold shrink-0">
                              ({slotIdx + 1})
                            </span>
                            <div className="min-w-0 text-[10px] font-mono text-slate-300 truncate pt-0.5">
                              {slot.proxyUrl
                                ? `${slot.countryCode ? `[${slot.countryCode}] ` : ''}${
                                    slot.transportLabel || slot.protocol.toUpperCase()
                                  }${slot.sourceName ? ` · ${slot.sourceName}` : ''}`
                                : slot.lastError || 'Awaiting sing-box probe...'}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {renderPingPill(slot.pingMs, slot.eligibility)}
                            {renderEligibilityBadge(slot.eligibility, slot.autoDisabled)}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={!isDisabled}
                              onChange={() => handleToggleZone(zId)}
                              className="rounded border-white/20 bg-black/40 accent-orange-500"
                            />
                            <span>Slot Active</span>
                            {typeof slot.candidatesAvailable === 'number' && (
                              <span className="text-slate-500 font-mono">
                                ({slot.candidatesAvailable} in feed)
                              </span>
                            )}
                          </label>

                          <div className="flex items-center gap-2">
                            {slot.lastCheckedAt && (
                              <span className="font-mono text-slate-500">
                                {new Date(slot.lastCheckedAt).toLocaleTimeString()}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={busy || isDisabled}
                              onClick={() => void handleRefreshZone(zId)}
                              title={
                                slot.autoDisabled
                                  ? `Force re-scan ${slot.zoneLabel}`
                                  : `Find another Cloudflare-clean VPN tunnel in ${slot.zoneLabel}`
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 hover:bg-orange-500/20 border border-white/10 hover:border-orange-400/40 text-slate-200 disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${busy ? 'animate-spin text-orange-300' : ''}`}
                              />
                              <span>Find Another</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Custom VPNs / Proxies / Local Ports + Subscriptions */}
      <div className="p-4 rounded-xl bg-black/30 border border-white/[0.08] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Custom VPNs, WireGuard, Local VPN Apps &amp; Proxies
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Paste <span className="font-mono text-slate-300">vless://</span>,{' '}
              <span className="font-mono text-slate-300">trojan://</span>,{' '}
              <span className="font-mono text-slate-300">ss://</span>, WireGuard{' '}
              <span className="font-mono text-slate-300">.conf</span>, or local/remote{' '}
              <span className="font-mono text-slate-300">socks5://</span>. Ranked in the unified lowest-ping pool.
            </p>
          </div>
          <button
            type="button"
            disabled={detectingLocal}
            onClick={() => void handleDetectLocalPorts()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200"
          >
            <Radar className={`w-3.5 h-3.5 text-cyan-300 ${detectingLocal ? 'animate-spin' : ''}`} />
            <span>Detect Local VPN Apps</span>
          </button>
        </div>

        {localDetectedNotice && (
          <div className="text-[11px] text-cyan-200 bg-cyan-950/35 border border-cyan-500/30 rounded-lg px-2.5 py-1.5">
            {localDetectedNotice}
          </div>
        )}

        <form onSubmit={handleAddCustom} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={customLabelDraft}
            onChange={(e) => setCustomLabelDraft(e.target.value)}
            placeholder="Label (e.g. NL Reality / Psiphon)"
            className="studio-input text-xs sm:w-44"
          />
          <textarea
            rows={1}
            value={customUrlDraft}
            onChange={(e) => {
              setCustomUrlDraft(e.target.value);
              if (customError) setCustomError(null);
            }}
            placeholder="vless://... | trojan://... | socks5://127.0.0.1:1080 | paste WireGuard .conf"
            className="studio-input text-xs font-mono flex-1 min-w-[220px] resize-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Node</span>
          </button>
        </form>
        {customError && <p className="text-[11px] text-rose-300">{customError}</p>}

        {cfg.customProxies.length === 0 ? (
          <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5 text-[11px] text-slate-500">
            No custom nodes added yet.
          </div>
        ) : (
          <div className="space-y-2">
            {cfg.customProxies.map((entry) => {
              const diag = snapshot?.customSlots.find((s) => s.id === entry.id);
              const elig = diag?.eligibility ?? 'untested';
              const busy = Boolean(busySlotIds[entry.id]) || elig === 'probing';
              return (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white/[0.03] border border-white/10"
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={entry.enabled}
                      onChange={(e) =>
                        patchCfg({
                          customProxies: cfg.customProxies.map((c) =>
                            c.id === entry.id ? { ...c, enabled: e.target.checked } : c
                          ),
                        })
                      }
                      className="rounded border-white/20 bg-black/40 accent-orange-500"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                        <span className="truncate">{entry.label || 'Custom Node'}</span>
                        {diag?.transportLabel && (
                          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-mono text-slate-300">
                            {diag.transportLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 truncate max-w-md">
                        {diag?.proxyUrl || entry.url.slice(0, 72)}
                        {diag?.lastError ? ` · ${diag.lastError}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {renderPingPill(diag?.pingMs ?? null, elig)}
                    {renderEligibilityBadge(elig)}
                    <button
                      type="button"
                      disabled={busy || !entry.enabled}
                      onClick={() => void handleRefreshCustom(entry.id)}
                      title="Re-ping & verify Chaturbate eligibility for this custom node"
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-orange-500/20 border border-white/10 text-slate-200 disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin text-orange-300' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        patchCfg({
                          customProxies: cfg.customProxies.filter((c) => c.id !== entry.id),
                        })
                      }
                      title="Remove custom node"
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Optional Extra Subscription URLs */}
        <div className="pt-2 border-t border-white/[0.06] space-y-2">
          <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>Additional Community Subscription URLs (Optional)</span>
          </div>
          <form onSubmit={handleAddSubscription} className="flex items-center gap-2">
            <input
              type="url"
              value={subUrlDraft}
              onChange={(e) => setSubUrlDraft(e.target.value)}
              placeholder="https://... (raw sing-box JSON or Base64 V2Ray subscription)"
              className="studio-input text-xs font-mono flex-1"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200"
            >
              Add Feed
            </button>
          </form>
          {(cfg.customSubscriptions ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {(cfg.customSubscriptions ?? []).map((u) => (
                <span
                  key={u}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-white/5 border border-white/10 text-[10px] font-mono text-slate-300 max-w-full"
                >
                  <span className="truncate max-w-xs">{u}</span>
                  <button
                    type="button"
                    onClick={() =>
                      patchCfg({
                        customSubscriptions: (cfg.customSubscriptions ?? []).filter((x) => x !== u),
                      })
                    }
                    className="text-rose-300 hover:text-rose-200"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
