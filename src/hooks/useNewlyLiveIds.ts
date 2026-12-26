import { useEffect, useRef, useState } from 'react';
import { LiveRoomInfo, ModelRecord } from '../types/models';

/**
 * Returns a Set of model IDs that transitioned from offline -> live during the current session,
 * holding each ID for ~1 second so UI cards can flash a subtle live halo ring.
 */
export function useNewlyLiveIds(
  models: ModelRecord[],
  liveRoomsByUsername: Record<string, LiveRoomInfo>
): Set<string> {
  const [haloIds, setHaloIds] = useState<Set<string>>(() => new Set());
  const prevLiveRef = useRef<Set<string> | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const currentLive = new Set<string>();
    const newlyEntered: string[] = [];

    for (const m of models) {
      const u = m.username.toLowerCase();
      if (liveRoomsByUsername[u]) {
        currentLive.add(m.id);
        if (prevLiveRef.current && !prevLiveRef.current.has(m.id)) {
          newlyEntered.push(m.id);
        }
      }
    }

    prevLiveRef.current = currentLive;

    if (newlyEntered.length > 0) {
      setHaloIds((prev) => {
        const next = new Set(prev);
        for (const id of newlyEntered) next.add(id);
        return next;
      });
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setHaloIds((prev) => {
          if (prev.size === 0) return prev;
          const next = new Set(prev);
          for (const id of newlyEntered) next.delete(id);
          return next;
        });
      }, 1000);
    }
  }, [models, liveRoomsByUsername]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return haloIds;
}
