import { readPersistedViewState, writePersistedViewState } from './viewState';

export interface GlobalRankSnapshotState {
  currentRanks: Record<string, number>;
  previousRanks: Record<string, number>;
  updatedAtMs: number;
}

export const GLOBAL_RANK_BASELINE_KEY = 'home.globalRankBaseline';
export const DEFAULT_RANK_ROTATE_MS = 6 * 60 * 60 * 1000;

/**
 * Reconciles current full-library rank positions against the persisted rolling baseline.
 * Rotates `previousRanks = currentRanks` once the snapshot is older than `rotateIntervalMs`
 * so climb/drop deltas reflect genuine session/day movement rather than single-poll jitter.
 */
export function reconcileGlobalRankBaseline(
  prevState: GlobalRankSnapshotState | null | undefined,
  currentRanks: Record<string, number>,
  nowMs = Date.now(),
  rotateIntervalMs = DEFAULT_RANK_ROTATE_MS
): { nextState: GlobalRankSnapshotState; deltasById: Map<string, number> } {
  const deltasById = new Map<string, number>();

  if (!prevState || !prevState.currentRanks || Object.keys(prevState.currentRanks).length === 0) {
    const fresh: GlobalRankSnapshotState = {
      currentRanks: { ...currentRanks },
      previousRanks: { ...currentRanks },
      updatedAtMs: nowMs,
    };
    return { nextState: fresh, deltasById };
  }

  const shouldRotate = nowMs - (prevState.updatedAtMs || 0) >= rotateIntervalMs;
  const previousRanks = shouldRotate
    ? { ...prevState.currentRanks }
    : { ...(prevState.previousRanks || prevState.currentRanks) };

  for (const [id, currRank] of Object.entries(currentRanks)) {
    const prevRank = previousRanks[id];
    if (typeof prevRank === 'number' && Number.isFinite(prevRank) && prevRank > 0) {
      // Positive delta = climbed ranks (e.g. #17 -> #14 => +3)
      // Negative delta = dropped ranks (e.g. #5 -> #7 => -2)
      const diff = prevRank - currRank;
      if (diff !== 0) {
        deltasById.set(id, diff);
      }
    }
  }

  const nextState: GlobalRankSnapshotState = {
    currentRanks: { ...currentRanks },
    previousRanks,
    updatedAtMs: shouldRotate ? nowMs : prevState.updatedAtMs || nowMs,
  };
  return { nextState, deltasById };
}

/**
 * Pure computation of global rank movement deltas against the persisted rolling baseline.
 * Call `persistGlobalRankBaselineState` inside a React `useEffect` so renders stay side-effect free.
 */
export function computeGlobalRankDeltasSnapshot(
  globalRankById: Map<string, { globalRank: number }>,
  nowMs = Date.now()
): { nextState: GlobalRankSnapshotState | null; deltasById: Map<string, number> } {
  if (globalRankById.size === 0) {
    return { nextState: null, deltasById: new Map() };
  }
  const currentRanks: Record<string, number> = {};
  for (const [id, meta] of globalRankById.entries()) {
    currentRanks[id] = meta.globalRank;
  }
  const stored = readPersistedViewState<GlobalRankSnapshotState | null>(
    GLOBAL_RANK_BASELINE_KEY,
    null
  );
  const { nextState, deltasById } = reconcileGlobalRankBaseline(stored, currentRanks, nowMs);
  return { nextState, deltasById };
}

export function persistGlobalRankBaselineState(
  state: GlobalRankSnapshotState | null
): void {
  if (!state || Object.keys(state.currentRanks).length === 0) return;
  writePersistedViewState(GLOBAL_RANK_BASELINE_KEY, state);
}

/**
 * Loads, updates, and persists global rank movement deltas in a single call.
 */
export function computeAndPersistGlobalRankDeltas(
  globalRankById: Map<string, { globalRank: number }>,
  nowMs = Date.now()
): Map<string, number> {
  const { nextState, deltasById } = computeGlobalRankDeltasSnapshot(globalRankById, nowMs);
  persistGlobalRankBaselineState(nextState);
  return deltasById;
}
