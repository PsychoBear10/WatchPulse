import {
  AppSettings,
  InboxConfig,
  ModelRecord,
  ModelStrikeEntry,
  PendingTierReview,
  PendingTierReviewKind,
  ReviewVerdictAction,
  StrikeSource,
  TierDefinition,
} from '../types/models';

export const STRIKE_THRESHOLD = 3;
export const MIN_STRIKE_THRESHOLD = 1;
export const MAX_STRIKE_THRESHOLD = 10;
export const MAX_STRIKE_HISTORY = 120;

export interface TierStrikeThresholds {
  promoThreshold: number;
  demoThreshold: number;
}

export const POSITIVE_STRIKE_PRESETS = [
  'Great Show',
  'High Energy',
  'Reliable Schedule',
  'Audio/Cam Quality',
  'Above-Tier Vibe',
  'Filthy / Uninhibited',
  'Real Explicit Public',
  'Fast Goal / Toy Play',
  'Marathon / Multiple Rounds',
  'Replay / Clip Gold',
  'Killer Angles / Close-Ups',
  'Elite Tease & Dirty Talk',
  'Actually Engaged',
] as const;

export const NEGATIVE_STRIKE_PRESETS = [
  'Low Effort / Boring',
  'Mostly Private / Away',
  'Audio/Cam Issues',
  'Erratic / No-Show',
  'Not My Vibe',
  'Tip-Bait / Blueballing',
  'Clothed / All Talk',
  'Shameless Tip Begging',
  'Fake / Robotic Act',
  'Ticket / Pvt Grinder',
  'Doomscrolling / Zoned Out',
  'Bad Angles / Terrible Cam',
  'Lag / Pixelated Stream',
  'Zero Replay Value',
  'Quick Hit & Ghost',
] as const;

export const DEFAULT_STRIKE_PRESETS = {
  positive: [...POSITIVE_STRIKE_PRESETS],
  negative: [...NEGATIVE_STRIKE_PRESETS],
};

export function sanitizeStrikePresetList(
  rawList: unknown,
  fallback: readonly string[]
): string[] {
  if (!Array.isArray(rawList)) return [...fallback];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}

export function sanitizeStrikeThresholdValue(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.min(
    MAX_STRIKE_THRESHOLD,
    Math.max(MIN_STRIKE_THRESHOLD, Math.round(raw))
  );
}

export function resolveTierStrikeThresholds(
  tierId: string,
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig>,
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): TierStrikeThresholds {
  const globalPromo =
    sanitizeStrikeThresholdValue(settings?.defaultPromoThreshold) ?? STRIKE_THRESHOLD;
  const globalDemo =
    sanitizeStrikeThresholdValue(settings?.defaultDemoThreshold) ?? STRIKE_THRESHOLD;
  if (tierId === 'inbox') {
    return {
      promoThreshold:
        sanitizeStrikeThresholdValue(inboxConfig?.strikePromoThreshold) ?? globalPromo,
      demoThreshold: globalDemo,
    };
  }
  const tier = tiers.find((t) => t.id === tierId);
  return {
    promoThreshold:
      sanitizeStrikeThresholdValue(tier?.strikePromoThreshold) ?? globalPromo,
    demoThreshold:
      sanitizeStrikeThresholdValue(tier?.strikeDemoThreshold) ?? globalDemo,
  };
}

export function isTopPlaylistTier(
  tierId: string,
  tiers: TierDefinition[]
): boolean {
  if (!tierId || tierId === 'inbox' || tiers.length === 0) return false;
  const sorted = [...tiers].sort((a, b) => a.order - b.order);
  return sorted[0]?.id === tierId;
}

export function clampStrikeScore(
  score: unknown,
  thresholdsOrMax: number | TierStrikeThresholds = STRIKE_THRESHOLD,
  positiveUncapped = false
): number {
  if (typeof score !== 'number' || !Number.isFinite(score)) return 0;
  const maxPos = positiveUncapped
    ? 9999
    : typeof thresholdsOrMax === 'number'
      ? Math.max(1, Math.round(thresholdsOrMax))
      : thresholdsOrMax.promoThreshold;
  const maxNeg =
    typeof thresholdsOrMax === 'number'
      ? Math.max(1, Math.round(thresholdsOrMax))
      : thresholdsOrMax.demoThreshold;
  return Math.max(-maxNeg, Math.min(maxPos, Math.round(score)));
}

export interface TierTargetInfo {
  id: string;
  name: string;
  color: string;
}

/**
 * Resolves the next adjacent tier up (promotion) or down (demotion) strictly from
 * the user's dynamic sorted `tiers` order (`tier.order`), never hardcoded tier names.
 * Demoting from the lowest custom tier targets `inbox` (Unsorted).
 */
export function getAdjacentTierTarget(
  currentTierId: string,
  kind: PendingTierReviewKind,
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig>
): TierTargetInfo | null {
  const sorted = [...tiers].sort((a, b) => a.order - b.order);
  const inboxLabel = inboxConfig?.name || 'Unsorted';
  const inboxColor = inboxConfig?.color || '#64748b';

  if (kind === 'promotion') {
    if (sorted.length === 0) return null;
    if (currentTierId === 'inbox') {
      const lowest = sorted[sorted.length - 1];
      return { id: lowest.id, name: lowest.name, color: lowest.color };
    }
    const idx = sorted.findIndex((t) => t.id === currentTierId);
    if (idx === -1) {
      const lowest = sorted[sorted.length - 1];
      return { id: lowest.id, name: lowest.name, color: lowest.color };
    }
    if (idx === 0) {
      // Already in the user's highest playlist tier
      return null;
    }
    const above = sorted[idx - 1];
    return { id: above.id, name: above.name, color: above.color };
  }

  // Demotion
  if (currentTierId === 'inbox') {
    return null;
  }
  const idx = sorted.findIndex((t) => t.id === currentTierId);
  if (idx === -1) {
    return { id: 'inbox', name: inboxLabel, color: inboxColor };
  }
  if (idx < sorted.length - 1) {
    const below = sorted[idx + 1];
    return { id: below.id, name: below.name, color: below.color };
  }
  // Lowest custom tier demotes to Unsorted (inbox), never auto-trashed
  return { id: 'inbox', name: inboxLabel, color: inboxColor };
}

export function computePendingReviewForScore(
  tierId: string,
  score: number,
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig> & { name?: string },
  existingReview?: PendingTierReview,
  nowIso = new Date().toISOString(),
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): PendingTierReview | undefined {
  const thresholds = resolveTierStrikeThresholds(tierId, tiers, inboxConfig, settings);
  const topPlaylist = isTopPlaylistTier(tierId, tiers);
  const clamped = clampStrikeScore(score, thresholds, topPlaylist);
  if (clamped >= thresholds.promoThreshold && !topPlaylist) {
    const target = getAdjacentTierTarget(tierId, 'promotion', tiers, inboxConfig);
    if (!target) return undefined;
    if (
      existingReview &&
      existingReview.kind === 'promotion' &&
      existingReview.fromTierId === tierId &&
      existingReview.suggestedTierId === target.id
    ) {
      return existingReview;
    }
    return {
      kind: 'promotion',
      triggeredAt: nowIso,
      fromTierId: tierId,
      suggestedTierId: target.id,
      strikeScoreAtTrigger: clamped,
    };
  }
  if (clamped <= -thresholds.demoThreshold) {
    const target = getAdjacentTierTarget(tierId, 'demotion', tiers, inboxConfig);
    if (!target) return undefined;
    if (
      existingReview &&
      existingReview.kind === 'demotion' &&
      existingReview.fromTierId === tierId &&
      existingReview.suggestedTierId === target.id
    ) {
      return existingReview;
    }
    return {
      kind: 'demotion',
      triggeredAt: nowIso,
      fromTierId: tierId,
      suggestedTierId: target.id,
      strikeScoreAtTrigger: clamped,
    };
  }
  return undefined;
}

function makeStrikeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `stk_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `stk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Applies a +1 or -1 strike with opposite-strike cancellation (-3 .. +3).
 * Flags Promotion/Demotion Review at +/-3 without automatically changing tierId.
 */
export function applyModelStrike(
  model: ModelRecord,
  params: {
    delta: 1 | -1;
    reason?: string;
    note?: string;
    source?: StrikeSource;
    nowIso?: string;
  },
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig> & { name?: string },
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): ModelRecord {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const thresholds = resolveTierStrikeThresholds(model.tierId, tiers, inboxConfig, settings);
  const topPlaylist = isTopPlaylistTier(model.tierId, tiers);
  const prevScore = clampStrikeScore(model.strikeScore ?? 0, thresholds, topPlaylist);
  const nextScore = clampStrikeScore(prevScore + params.delta, thresholds, topPlaylist);
  const cleanReason =
    params.reason?.trim() ||
    (params.delta > 0 ? 'Positive Strike' : 'Negative Strike');
  const cleanNote = params.note?.trim() || undefined;

  const entry: ModelStrikeEntry = {
    id: makeStrikeId(),
    kind: params.delta > 0 ? 'positive' : 'negative',
    delta: params.delta,
    reason: cleanReason.slice(0, 120),
    ...(cleanNote ? { note: cleanNote.slice(0, 280) } : {}),
    source: params.source ?? 'casefile',
    createdAt: nowIso,
    tierIdSnapshot: model.tierId,
    resultingScore: nextScore,
  };

  const nextHistory = [...(model.strikeHistory ?? []), entry].slice(-MAX_STRIKE_HISTORY);
  const nextPendingReview = computePendingReviewForScore(
    model.tierId,
    nextScore,
    tiers,
    inboxConfig,
    model.pendingTierReview,
    nowIso,
    settings
  );

  return {
    ...model,
    strikeScore: nextScore,
    strikeHistory: nextHistory,
    pendingTierReview: nextPendingReview,
    updatedAt: nowIso,
  };
}

/**
 * Removes an accidental strike entry from Case File history and replays active net
 * strikes since the latest verdict decision.
 */
export function removeModelStrikeEntry(
  model: ModelRecord,
  entryId: string,
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig> & { name?: string },
  nowIso = new Date().toISOString(),
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): ModelRecord {
  const history = [...(model.strikeHistory ?? [])];
  const idx = history.findIndex((e) => e.id === entryId);
  if (idx === -1 || history[idx].verdictAction) return model;

  history.splice(idx, 1);

  let lastVerdictIdx = -1;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].verdictAction) {
      lastVerdictIdx = i;
      break;
    }
  }

  const thresholds = resolveTierStrikeThresholds(model.tierId, tiers, inboxConfig, settings);
  const topPlaylist = isTopPlaylistTier(model.tierId, tiers);
  let runningScore =
    lastVerdictIdx >= 0
      ? clampStrikeScore(history[lastVerdictIdx].resultingScore ?? 0, thresholds, topPlaylist)
      : 0;

  for (let i = lastVerdictIdx + 1; i < history.length; i += 1) {
    runningScore = clampStrikeScore(runningScore + history[i].delta, thresholds, topPlaylist);
    history[i] = { ...history[i], resultingScore: runningScore };
  }

  const nextReview = computePendingReviewForScore(
    model.tierId,
    runningScore,
    tiers,
    inboxConfig,
    model.pendingTierReview,
    nowIso,
    settings
  );

  return {
    ...model,
    strikeScore: runningScore,
    strikeHistory: history,
    pendingTierReview: nextReview,
    updatedAt: nowIso,
  };
}

/**
 * Finalizes an intermediate human review decision after reaching +/-3 strikes.
 */
export function resolveModelTierReview(
  model: ModelRecord,
  verdict: {
    action: ReviewVerdictAction;
    targetTierId?: string;
    note?: string;
    nowIso?: string;
  },
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig> & { name?: string },
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): ModelRecord {
  const nowIso = verdict.nowIso ?? new Date().toISOString();
  const validTierIds = new Set<string>(['inbox', ...tiers.map((t) => t.id)]);
  const safeCurrentTierId = validTierIds.has(model.tierId) ? model.tierId : 'inbox';
  const pickValidTier = (...candidates: Array<string | undefined>): string => {
    for (const cand of candidates) {
      if (cand && validTierIds.has(cand)) return cand;
    }
    return safeCurrentTierId;
  };

  const thresholds = resolveTierStrikeThresholds(safeCurrentTierId, tiers, inboxConfig, settings);
  const curTier = tiers.find((t) => t.id === safeCurrentTierId);
  const fromTierName = curTier?.name || inboxConfig?.name || 'Unsorted';

  const getTierLabel = (tid: string) => {
    if (tid === 'inbox') return inboxConfig?.name || 'Unsorted';
    return tiers.find((t) => t.id === tid)?.name || 'Unknown Playlist';
  };

  let nextTierId = safeCurrentTierId;
  let nextScore = 0;
  let summary = '';
  let kind: PendingTierReviewKind =
    model.pendingTierReview?.kind ??
    ((model.strikeScore ?? 0) >= 0 ? 'promotion' : 'demotion');

  if (verdict.action === 'approve') {
    const fallbackTarget = getAdjacentTierTarget(safeCurrentTierId, kind, tiers, inboxConfig);
    nextTierId = pickValidTier(
      verdict.targetTierId,
      model.pendingTierReview?.suggestedTierId,
      fallbackTarget?.id
    );
    nextScore = 0;
    const destName = getTierLabel(nextTierId);
    summary = `${kind === 'promotion' ? 'Promoted' : 'Demoted'}: ${fromTierName} -> ${destName}`;
  } else if (verdict.action === 'custom_tier') {
    nextTierId = pickValidTier(verdict.targetTierId);
    nextScore = 0;
    summary = `Moved (${fromTierName} -> ${getTierLabel(nextTierId)})`;
  } else if (verdict.action === 'retain_probation') {
    nextScore =
      kind === 'promotion'
        ? Math.max(0, thresholds.promoThreshold - 1)
        : -Math.max(0, thresholds.demoThreshold - 1);
    summary = `Retained in ${fromTierName} (Probation ${nextScore > 0 ? `+${nextScore}` : nextScore})`;
  } else {
    nextScore = 0;
    summary = `Retained in ${fromTierName} (Strikes Reset)`;
  }

  const cleanNote = verdict.note?.trim() || undefined;
  const verdictEntry: ModelStrikeEntry = {
    id: makeStrikeId(),
    kind: kind === 'promotion' ? 'positive' : 'negative',
    delta: kind === 'promotion' ? 1 : -1,
    reason: summary,
    ...(cleanNote ? { note: cleanNote.slice(0, 280) } : {}),
    source: 'casefile',
    createdAt: nowIso,
    tierIdSnapshot: nextTierId,
    verdictAction: verdict.action,
    verdictSummary: summary,
    resultingScore: nextScore,
  };

  return {
    ...model,
    tierId: nextTierId,
    ...(nextTierId !== 'inbox'
      ? {
          autoDemotedFromTierId: undefined,
          autoDemotedFromTierName: undefined,
          autoDemotedAt: undefined,
        }
      : {}),
    strikeScore: nextScore,
    strikeHistory: [...(model.strikeHistory ?? []), verdictEntry].slice(-MAX_STRIKE_HISTORY),
    pendingTierReview: undefined,
    lastReviewedAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Re-clamps active model strike scores and refreshes pending review flags
 * when per-playlist thresholds or tier ordering change in Settings.
 */
export function rebalanceModelsForStrikeThresholds(
  models: ModelRecord[],
  tiers: TierDefinition[],
  inboxConfig?: Partial<InboxConfig> & { name?: string },
  settings?: Partial<Pick<AppSettings, 'defaultPromoThreshold' | 'defaultDemoThreshold'>>
): ModelRecord[] {
  const nowIso = new Date().toISOString();
  return models.map((m) => {
    const thresholds = resolveTierStrikeThresholds(m.tierId, tiers, inboxConfig, settings);
    const topPlaylist = isTopPlaylistTier(m.tierId, tiers);
    const prevScore = m.strikeScore ?? 0;
    const clampedScore = clampStrikeScore(prevScore, thresholds, topPlaylist);
    const nextPending = computePendingReviewForScore(
      m.tierId,
      clampedScore,
      tiers,
      inboxConfig,
      m.pendingTierReview,
      nowIso,
      settings
    );
    const samePending =
      nextPending?.kind === m.pendingTierReview?.kind &&
      nextPending?.suggestedTierId === m.pendingTierReview?.suggestedTierId &&
      nextPending?.fromTierId === m.pendingTierReview?.fromTierId;
    if (clampedScore === prevScore && samePending) return m;
    return {
      ...m,
      strikeScore: clampedScore,
      pendingTierReview: nextPending,
    };
  });
}

/** Returns only active (unresolved) strike entries since the most recent verdict. */
export function getActiveStrikeEntries(model: ModelRecord): ModelStrikeEntry[] {
  const history = model.strikeHistory ?? [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    if (history[i].verdictAction) {
      return history.slice(i + 1);
    }
  }
  return history;
}
