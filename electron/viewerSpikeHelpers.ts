import { VaultMarker, VaultMarkerKind, ViewerTimelinePoint } from './types';

export interface SpikeTrackerState {
  openingViewers: number;
  lastBaselineViewers: number;
  lastAnyRiseAtSec: number;
  lastTierCooldowns: {
    surge: number;
    breakout: number;
    viral: number;
    drop: number;
  };
  peakMarkerId: string | null;
}

export const SPIKE_COLOR_BY_KIND: Record<
  'viewer_spike' | 'spike_surge' | 'spike_breakout' | 'spike_viral' | 'spike_peak' | 'spike_drop',
  string
> = {
  spike_surge: '#22D3EE',
  spike_breakout: '#FBBF24',
  spike_viral: '#F97316',
  spike_peak: '#10B981',
  spike_drop: '#818CF8',
  viewer_spike: '#FBBF24',
};

export function createInitialSpikeTracker(initialViewers = 0): SpikeTrackerState {
  const safeViewers = Math.max(0, Math.round(initialViewers || 0));
  return {
    openingViewers: safeViewers,
    lastBaselineViewers: safeViewers,
    lastAnyRiseAtSec: -999,
    lastTierCooldowns: {
      surge: -999,
      breakout: -999,
      viral: -999,
      drop: -999,
    },
    peakMarkerId: null,
  };
}

function compactTimelinePreservingShape(timeline: ViewerTimelinePoint[]): void {
  if (timeline.length <= 720) return;
  const lastIdx = timeline.length - 1;
  const thinned: ViewerTimelinePoint[] = [];
  for (let i = 0; i < timeline.length; i += 1) {
    if (i === 0 || i === lastIdx || i % 2 === 0) {
      thinned.push(timeline[i]);
    }
  }
  timeline.splice(0, timeline.length, ...thinned);
}

/**
 * Evaluates eased multi-tier viewer spike bookmarks + Fast Dropoff + Session Peak,
 * updating timeline (uniform shape preservation) and tracker state in place.
 */
export function evaluateViewerSpikeSample(params: {
  state: SpikeTrackerState;
  markers: VaultMarker[];
  timeline: ViewerTimelinePoint[];
  offsetSec: number;
  viewers: number;
  previousPeak: number;
  createdAtIso?: string;
}): { nextPeak: number; emitted: VaultMarker[] } {
  const {
    state,
    markers,
    timeline,
    offsetSec,
    previousPeak,
    createdAtIso = new Date().toISOString(),
  } = params;
  const viewers = Math.max(0, Math.round(params.viewers || 0));
  const emitted: VaultMarker[] = [];

  timeline.push({ offsetSec, viewers });
  compactTimelinePreservingShape(timeline);

  if (state.openingViewers === 0 && viewers > 0) {
    state.openingViewers = viewers;
  }

  // Rolling 2-minute floor ensures gradual climbs aren't washed out by the EMA alone
  const twoMinCutoff = Math.max(0, offsetSec - 120);
  let rollingMin2Min = viewers;
  let rollingMax2Min = viewers;
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const pt = timeline[i];
    if (pt.offsetSec < twoMinCutoff) break;
    if (pt.viewers > 0 && pt.viewers < rollingMin2Min) rollingMin2Min = pt.viewers;
    if (pt.viewers > rollingMax2Min) rollingMax2Min = pt.viewers;
  }

  const emaBase = state.lastBaselineViewers > 0 ? state.lastBaselineViewers : viewers;
  const riseBase =
    emaBase > 0 && rollingMin2Min > 0 ? Math.min(emaBase, rollingMin2Min) : Math.max(emaBase, rollingMin2Min);

  if (riseBase > 0) {
    const delta = viewers - riseBase;
    const pct = Math.round((delta / Math.max(1, riseBase)) * 100);
    const opening = state.openingViewers > 0 ? state.openingViewers : riseBase;

    let chosenKind: VaultMarkerKind | null = null;
    let chosenLabel = '';

    // 1. Mega Viral Spike (highest severity — overrides lower rise cooldowns)
    if (
      ((viewers >= riseBase * 1.65 && delta >= 120) ||
        (opening > 0 && viewers >= opening * 2.0 && delta >= 100)) &&
      offsetSec - state.lastTierCooldowns.viral >= 120
    ) {
      chosenKind = 'spike_viral';
      chosenLabel = `Mega Viral (+${pct}% · ${viewers.toLocaleString()})`;
      state.lastTierCooldowns.viral = offsetSec;
      state.lastAnyRiseAtSec = offsetSec;
    } else if (
      ((viewers >= riseBase * 1.35 && delta >= 45) || delta >= 250) &&
      offsetSec - state.lastTierCooldowns.breakout >= 90 &&
      offsetSec - state.lastAnyRiseAtSec >= 45
    ) {
      // 2. Breakout Spike
      chosenKind = 'spike_breakout';
      chosenLabel = `Breakout Spike (+${pct}% · ${viewers.toLocaleString()})`;
      state.lastTierCooldowns.breakout = offsetSec;
      state.lastAnyRiseAtSec = offsetSec;
    } else if (
      viewers >= riseBase * 1.18 &&
      delta >= 15 &&
      offsetSec - state.lastTierCooldowns.surge >= 60 &&
      offsetSec - state.lastAnyRiseAtSec >= 45
    ) {
      // 3. Eased Surge Spike (catches smaller rooms & early climbs)
      chosenKind = 'spike_surge';
      chosenLabel = `Viewer Surge (+${pct}% · ${viewers.toLocaleString()})`;
      state.lastTierCooldowns.surge = offsetSec;
      state.lastAnyRiseAtSec = offsetSec;
    }

    if (chosenKind) {
      const mk: VaultMarker = {
        id: `spk_${chosenKind.replace('spike_', '')}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        offsetSec,
        label: chosenLabel,
        description: `+${delta.toLocaleString()} viewers from ${riseBase.toLocaleString()} baseline`,
        kind: chosenKind,
        viewers,
        spikeDelta: delta,
        spikePct: pct,
        createdAt: createdAtIso,
      };
      markers.push(mk);
      emitted.push(mk);
    }
  }

  // 4. Fast Dropoff (standard included spike bookmark — signals show completion / sudden exodus)
  const dropDelta = rollingMax2Min - viewers;
  if (
    rollingMax2Min >= 60 &&
    viewers <= rollingMax2Min * 0.65 &&
    dropDelta >= 80 &&
    offsetSec - state.lastTierCooldowns.drop >= 120
  ) {
    const dropPct = Math.round((dropDelta / Math.max(1, rollingMax2Min)) * 100);
    state.lastTierCooldowns.drop = offsetSec;
    const dropMarker: VaultMarker = {
      id: `spk_drop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      offsetSec,
      label: `Fast Dropoff (-${dropPct}% · ${viewers.toLocaleString()})`,
      description: `-${dropDelta.toLocaleString()} viewers from ${rollingMax2Min.toLocaleString()} recent peak`,
      kind: 'spike_drop',
      viewers,
      spikeDelta: -dropDelta,
      spikePct: -dropPct,
      createdAt: createdAtIso,
    };
    markers.push(dropMarker);
    emitted.push(dropMarker);
  }

  // 5. Session Peak Mark (tracks & updates single Emerald peak bookmark once room climbs meaningfully)
  const nextPeak = Math.max(previousPeak, viewers);
  const openingRef = state.openingViewers > 0 ? state.openingViewers : riseBase;
  const peakThreshold = Math.max(openingRef + 40, Math.round(openingRef * 1.2));
  if (viewers > previousPeak && offsetSec >= 15 && viewers >= peakThreshold) {
    const existingPeakIdx = state.peakMarkerId
      ? markers.findIndex((m) => m.id === state.peakMarkerId)
      : -1;
    const peakMarker: VaultMarker = {
      id: state.peakMarkerId || `spk_peak_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      offsetSec,
      label: `Session Peak (${viewers.toLocaleString()})`,
      description:
        openingRef > 0
          ? `Highest live viewership recorded (+${(viewers - openingRef).toLocaleString()} over stream start)`
          : 'Highest live viewership recorded in this session',
      kind: 'spike_peak',
      viewers,
      spikeDelta: openingRef > 0 ? viewers - openingRef : undefined,
      createdAt: createdAtIso,
    };
    if (existingPeakIdx >= 0) {
      markers[existingPeakIdx] = peakMarker;
    } else {
      state.peakMarkerId = peakMarker.id;
      markers.push(peakMarker);
      emitted.push(peakMarker);
    }
  }

  state.lastBaselineViewers =
    state.lastBaselineViewers === 0
      ? viewers
      : Math.round(state.lastBaselineViewers * 0.7 + viewers * 0.3);

  return { nextPeak, emitted };
}
