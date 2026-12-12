import { useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_PREFIX = 'watchpulse_ui_state_v1:';

export function readPersistedViewState<T>(
  key: string,
  fallback: T,
  validate?: (raw: unknown) => raw is T
): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return fallback;
    }
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (validate) {
      return validate(parsed) ? parsed : fallback;
    }
    if (typeof parsed === typeof fallback && parsed !== null) {
      return parsed as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function writePersistedViewState<T>(key: string, value: T): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // ignore quota or privacy storage failures
  }
}

/**
 * Drop-in replacement for React.useState that persists UI filters, sorts,
 * and collapsible panels across tab switches and app reloads.
 */
export function usePersistedState<T>(
  key: string,
  fallback: T,
  validate?: (raw: unknown) => raw is T
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() =>
    readPersistedViewState<T>(key, fallback, validate)
  );

  useEffect(() => {
    writePersistedViewState(key, value);
  }, [key, value]);

  const setPersisted = useCallback<React.Dispatch<React.SetStateAction<T>>>((next) => {
    setValue((prev) =>
      typeof next === 'function' ? (next as (p: T) => T)(prev) : next
    );
  }, []);

  return [value, setPersisted];
}

/**
 * Incrementally expands rendered card count as the user scrolls past a bottom
 * IntersectionObserver sentinel (with automatic reset when filter/sort key changes).
 */
export function useChunkedRenderLimit(
  totalCount: number,
  initialLimit = 36,
  step = 24,
  resetKey?: string
): {
  limit: number;
  hasMore: boolean;
  sentinelRef: React.RefObject<HTMLDivElement>;
  showAll: () => void;
} {
  const [limit, setLimit] = useState<number>(() => Math.max(initialLimit, step));
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLimit(initialLimit);
  }, [initialLimit, resetKey]);

  const hasMore = limit < totalCount;

  useEffect(() => {
    if (!hasMore) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((prev) => Math.min(totalCount, prev + step));
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, step, totalCount]);

  const showAll = useCallback(() => {
    setLimit(totalCount);
  }, [totalCount]);

  return {
    limit: Math.min(limit, totalCount),
    hasMore,
    sentinelRef,
    showAll,
  };
}

