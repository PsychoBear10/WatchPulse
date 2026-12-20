import { ModelRecord } from '../types/models';

export interface TagCountItem {
  tag: string;
  totalCount: number;
  manualCount: number;
  liveCount: number;
}

/**
 * Splits a search query by spaces or commas and strips leading `#` characters
 * so `#lovense`, `lovense`, or `asian #new` all search cleanly.
 */
export function normalizeTagSearchTokens(query: string): string[] {
  const raw = query.trim().toLowerCase();
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((part) => part.replace(/^#+/, '').trim())
    .filter(Boolean);
}

/**
 * Returns true if all normalized query tokens appear across the model's
 * username, displayName, notes, manual tags, auto-synced liveTags, or extra fields.
 */
export function matchesModelQuery(
  model: Pick<ModelRecord, 'username' | 'displayName' | 'notes' | 'tags' | 'liveTags'>,
  query: string,
  extraFields: Array<string | undefined | null> = []
): boolean {
  const tokens = normalizeTagSearchTokens(query);
  if (tokens.length === 0) return true;

  const haystack = [
    model.username,
    model.displayName,
    model.notes,
    ...(model.tags ?? []),
    ...(model.liveTags ?? []),
    ...extraFields.filter((f): f is string => typeof f === 'string' && f.length > 0),
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

/**
 * Checks whether a model carries a given tag in either manual `tags` or synced `liveTags`.
 */
export function modelHasTag(
  model: Pick<ModelRecord, 'tags' | 'liveTags'>,
  tag: string
): boolean {
  if (!tag || tag === 'all') return true;
  const target = tag.trim().replace(/^#+/, '').toLowerCase();
  if (!target) return true;
  return (
    (model.tags ?? []).some((t) => t.toLowerCase() === target) ||
    (model.liveTags ?? []).some((t) => t.toLowerCase() === target)
  );
}

/**
 * Aggregates unique tags across models (manual + live room `#tags`) with per-tag counts.
 */
export function collectTagCounts(
  models: ReadonlyArray<Pick<ModelRecord, 'tags' | 'liveTags'>>
): TagCountItem[] {
  const map = new Map<
    string,
    { displayTag: string; manualCount: number; liveCount: number; totalCount: number }
  >();

  for (const model of models) {
    const manualSet = new Set(
      (model.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)
    );
    const liveSet = new Set(
      (model.liveTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)
    );

    const seenInModel = new Set<string>([...manualSet, ...liveSet]);
    for (const key of seenInModel) {
      const existing = map.get(key) ?? {
        displayTag: key,
        manualCount: 0,
        liveCount: 0,
        totalCount: 0,
      };
      // Preserve original casing from manual tag first, then live tag
      const origManual = (model.tags ?? []).find((t) => t.trim().toLowerCase() === key);
      const origLive = (model.liveTags ?? []).find((t) => t.trim().toLowerCase() === key);
      if (origManual && existing.displayTag === key) {
        existing.displayTag = origManual.trim();
      } else if (origLive && existing.displayTag === key) {
        existing.displayTag = origLive.trim();
      }

      if (manualSet.has(key)) existing.manualCount += 1;
      if (liveSet.has(key)) existing.liveCount += 1;
      existing.totalCount += 1;
      map.set(key, existing);
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      tag: entry.displayTag,
      totalCount: entry.totalCount,
      manualCount: entry.manualCount,
      liveCount: entry.liveCount,
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
}
