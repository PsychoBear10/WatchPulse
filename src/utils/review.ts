import { ModelRecord, TierDefinition } from '../types/models';

export const DEFAULT_REVIEW_SPREAD_DAYS = 7;

export type OfflineBadgeType = 'pink' | 'red' | null;

export interface ReviewStatus {
  daysSinceReview: number;
  cadenceDays: number;
  effectiveCadenceDays: number;
  spreadOffsetDays: number;
  isDueForReview: boolean;
  daysSinceSeenLive: number | null;
  daysOffline: number | null;
  isStaleOffline: boolean;
  isOffline2w: boolean;
  isOffline1mo: boolean;
  offlineBadge: OfflineBadgeType;
  offlineBadgeLabel: string | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function getDaysSince(isoTimestamp: string | undefined, nowMs = Date.now()): number | null {
  if (!isoTimestamp) return null;
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.floor((nowMs - parsed) / MS_PER_DAY));
}

export function formatRelativeAge(isoTimestamp: string | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return 'Never';
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return 'Unknown';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
}

/**
 * Formats an ISO timestamp as `Added on DD/MM/YYYY (<elapsed> ago)` using local
 * calendar days so the date and relative age (`today`, `Xd ago`, `Xw Yd ago`) match.
 */
export function formatAddedOnLabel(isoTimestamp: string | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return 'Added date unknown';
  const parsed = Date.parse(isoTimestamp);
  if (!Number.isFinite(parsed)) return 'Added date unknown';

  const added = new Date(parsed);
  const now = new Date(nowMs);
  const dd = String(added.getDate()).padStart(2, '0');
  const mm = String(added.getMonth() + 1).padStart(2, '0');
  const yyyy = added.getFullYear();

  const addedDayUtc = Date.UTC(added.getFullYear(), added.getMonth(), added.getDate());
  const nowDayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.max(0, Math.round((nowDayUtc - addedDayUtc) / MS_PER_DAY));

  let elapsed: string;
  if (diffDays === 0) {
    elapsed = 'today';
  } else if (diffDays < 7) {
    elapsed = `${diffDays}d ago`;
  } else {
    const weeks = Math.floor(diffDays / 7);
    const remDays = diffDays % 7;
    elapsed = remDays === 0 ? `${weeks}w ago` : `${weeks}w ${remDays}d ago`;
  }

  return `Added on ${dd}/${mm}/${yyyy} (${elapsed})`;
}

/**
 * Computes a deterministic pseudo-random day offset (0 to spreadDays - 1)
 * for an isolated model based on its ID and review anchor timestamp.
 * Guarantees zero flickering between renders and reboots.
 */
export function getModelReviewOffsetDays(
  modelId: string,
  anchorIso: string | undefined,
  spreadDays = DEFAULT_REVIEW_SPREAD_DAYS
): number {
  if (spreadDays <= 1) return 0;
  const seed = `${modelId}_${anchorIso || 'epoch'}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h % spreadDays);
}

/**
 * Assigns perfectly balanced stratified daily offsets (0 to spreadDays - 1)
 * across all models in each tier/playlist. For example, 42 models in a playlist
 * over a 7-day spread will result in exactly 6 models becoming due each day
 * once the base cadence arrives, randomly shuffled.
 */
export function computeStratifiedReviewOffsets(
  models: ModelRecord[],
  spreadDays = DEFAULT_REVIEW_SPREAD_DAYS,
  tiers: TierDefinition[] = []
): Map<string, number> {
  const tierSpreadById = new Map<string, number>();
  for (const t of tiers) {
    if (t.reviewSpreadDays !== undefined) {
      tierSpreadById.set(t.id, t.reviewSpreadDays);
    }
  }

  const offsets = new Map<string, number>();
  if (models.length === 0) {
    return offsets;
  }

  const byTier = new Map<string, ModelRecord[]>();
  for (const m of models) {
    if (m.tierId === 'inbox') {
      offsets.set(m.id, 0);
      continue;
    }
    const list = byTier.get(m.tierId) ?? [];
    list.push(m);
    byTier.set(m.tierId, list);
  }

  for (const [tierId, tierModels] of byTier) {
    const tierSpread = tierSpreadById.get(tierId) ?? spreadDays;
    if (tierSpread <= 1) {
      for (const m of tierModels) offsets.set(m.id, 0);
      continue;
    }

    // Deterministically shuffle using hash of modelId + anchor
    const sorted = [...tierModels].sort((a, b) => {
      const anchorA = a.lastReviewedAt || a.updatedAt || a.createdAt;
      const anchorB = b.lastReviewedAt || b.updatedAt || b.createdAt;
      const hA = getModelReviewOffsetDays(a.id, anchorA, 1000003);
      const hB = getModelReviewOffsetDays(b.id, anchorB, 1000003);
      return hA - hB || a.id.localeCompare(b.id);
    });

    sorted.forEach((model, idx) => {
      offsets.set(model.id, idx % tierSpread);
    });
  }

  return offsets;
}

export function getModelReviewStatus(
  model: ModelRecord,
  tier: TierDefinition | undefined,
  defaultReviewCadenceDays: number,
  staleOfflineDays: number,
  nowMs = Date.now(),
  reviewSpreadDays = DEFAULT_REVIEW_SPREAD_DAYS,
  customOffsetDays?: number,
  isLive = false
): ReviewStatus {
  // Inbox items don't trigger periodic re-sort warnings (they're already awaiting initial sort)
  const cadenceDays =
    model.tierId === 'inbox'
      ? 0
      : tier?.reviewCadenceDays !== undefined
        ? tier.reviewCadenceDays
        : defaultReviewCadenceDays;

  const spreadDays =
    tier?.reviewSpreadDays !== undefined
      ? tier.reviewSpreadDays
      : reviewSpreadDays;

  const anchor = model.lastReviewedAt || model.updatedAt || model.createdAt;
  const daysSinceReview = getDaysSince(anchor, nowMs) ?? 0;

  const offsetDays =
    cadenceDays > 0 && spreadDays > 1
      ? customOffsetDays !== undefined
        ? customOffsetDays
        : getModelReviewOffsetDays(model.id, anchor, spreadDays)
      : 0;

  const effectiveCadenceDays = cadenceDays > 0 ? cadenceDays + offsetDays : 0;
  const isDueForReview = cadenceDays > 0 && daysSinceReview >= effectiveCadenceDays;

  const daysSinceSeenLive = getDaysSince(model.lastSeenLiveAt, nowMs);
  const offlineAnchor = model.lastSeenLiveAt || model.createdAt;
  const daysOffline = getDaysSince(offlineAnchor, nowMs);

  const monthThreshold = staleOfflineDays > 0 ? staleOfflineDays : 30;
  const twoWeeksThreshold = 14;

  let offlineBadge: OfflineBadgeType = null;
  let offlineBadgeLabel: string | null = null;
  let isOffline2w = false;
  let isOffline1mo = false;
  let isStaleOffline = false;

  // When model comes online again, remove that badge completely!
  if (!isLive && daysOffline !== null) {
    if (daysOffline >= monthThreshold) {
      offlineBadge = 'red';
      offlineBadgeLabel = 'Offline 1mo+';
      isOffline1mo = true;
      isOffline2w = true;
      isStaleOffline = true;
    } else if (daysOffline >= twoWeeksThreshold) {
      offlineBadge = 'pink';
      offlineBadgeLabel = 'Offline 2w+';
      isOffline2w = true;
      isOffline1mo = false;
      isStaleOffline = false;
    }
  }

  return {
    daysSinceReview,
    cadenceDays,
    effectiveCadenceDays,
    spreadOffsetDays: offsetDays,
    isDueForReview,
    daysSinceSeenLive,
    daysOffline,
    isStaleOffline,
    isOffline2w,
    isOffline1mo,
    offlineBadge,
    offlineBadgeLabel,
  };
}

export function createModelReviewStatusHelper(
  models: ModelRecord[],
  tiers: TierDefinition[],
  defaultReviewCadenceDays: number,
  staleOfflineDays: number,
  nowMs = Date.now(),
  reviewSpreadDays = DEFAULT_REVIEW_SPREAD_DAYS,
  liveRoomsByUsername?: Record<string, unknown> | Set<string>
) {
  const tierById = new Map<string, TierDefinition>();
  for (const t of tiers) tierById.set(t.id, t);
  const stratifiedOffsets = computeStratifiedReviewOffsets(models, reviewSpreadDays, tiers);

  return {
    getStatus: (model: ModelRecord, isLiveOverride?: boolean): ReviewStatus => {
      const tier = tierById.get(model.tierId);
      const customOffset = stratifiedOffsets.get(model.id);
      let isLive = false;
      if (isLiveOverride !== undefined) {
        isLive = isLiveOverride;
      } else if (liveRoomsByUsername) {
        const key = model.username.toLowerCase();
        isLive =
          liveRoomsByUsername instanceof Set
            ? liveRoomsByUsername.has(key)
            : Boolean(liveRoomsByUsername[key]);
      }
      return getModelReviewStatus(
        model,
        tier,
        defaultReviewCadenceDays,
        staleOfflineDays,
        nowMs,
        reviewSpreadDays,
        customOffset,
        isLive
      );
    },
    stratifiedOffsets,
  };
}

export interface StaleOfflineDemotionResult {
  models: ModelRecord[];
  demotedCount: number;
  demotedUsernames: string[];
}

/**
 * Automatically moves models to the unsorted list (inbox) if they have been offline
 * for more than 1 month (or the configured staleOfflineDays threshold).
 * If a model is currently live, she will not be demoted.
 */
export function autoDemoteStaleOfflineModels(
  models: ModelRecord[],
  staleDays = 30,
  nowMs = Date.now(),
  liveRooms?: Record<string, unknown> | Set<string>,
  tiers?: TierDefinition[]
): StaleOfflineDemotionResult {
  if (typeof staleDays === 'number' && Number.isFinite(staleDays) && staleDays <= 0) {
    return {
      models,
      demotedCount: 0,
      demotedUsernames: [],
    };
  }
  const thresholdDays = Math.max(1, staleDays || 30);
  const demotedUsernames: string[] = [];
  const nowIso = new Date(nowMs).toISOString();

  let hasChanges = false;
  const affectedTiers = new Set<string>();
  const nextModels = models.map((m) => {
    // If already in unsorted/inbox, nothing to do
    if (m.tierId === 'inbox') return m;

    // If currently online/live, do not demote
    let isLive = false;
    if (liveRooms) {
      const key = m.username.toLowerCase();
      isLive =
        liveRooms instanceof Set
          ? liveRooms.has(key)
          : Boolean(liveRooms[key]);
    }
    if (isLive) return m;

    const offlineAnchor = m.lastSeenLiveAt || m.createdAt;
    const daysOffline = getDaysSince(offlineAnchor, nowMs);

    if (daysOffline !== null && daysOffline >= thresholdDays) {
      hasChanges = true;
      affectedTiers.add(m.tierId);
      demotedUsernames.push(m.username);
      const originTier = tiers?.find((t) => t.id === m.tierId);
      return {
        ...m,
        tierId: 'inbox',
        autoDemotedFromTierId: m.tierId,
        ...(originTier?.name ? { autoDemotedFromTierName: originTier.name } : {}),
        autoDemotedAt: nowIso,
        updatedAt: nowIso,
      };
    }
    return m;
  });

  if (hasChanges && affectedTiers.size > 0) {
    for (const tid of affectedTiers) {
      let seq = 0;
      for (let i = 0; i < nextModels.length; i += 1) {
        if (nextModels[i].tierId === tid) {
          nextModels[i] = { ...nextModels[i], order: seq };
          seq += 1;
        }
      }
    }
  }

  return {
    models: hasChanges ? nextModels : models,
    demotedCount: demotedUsernames.length,
    demotedUsernames,
  };
}
