import React, { useEffect, useState } from 'react';
import { VaultRecordingItem, VaultSnapshotItem } from '../../types/models';

export interface VaultScrubEntry {
  storyboardUrl?: string;
  snapshotUrls: string[];
}

/**
 * Builds a lowercase-username lookup mapping each model to her newest
 * storyboard strip URL and chronological snapshot URLs for hover scrubbing.
 */
export function buildVaultScrubByUserMap(
  recordings: VaultRecordingItem[],
  snapshots: VaultSnapshotItem[]
): Map<string, VaultScrubEntry> {
  const out = new Map<string, VaultScrubEntry>();
  const snapsByUser = new Map<string, VaultSnapshotItem[]>();
  for (const s of snapshots) {
    const k = s.username.toLowerCase();
    const list = snapsByUser.get(k) || [];
    list.push(s);
    snapsByUser.set(k, list);
  }
  for (const [k, list] of snapsByUser.entries()) {
    const urls = [...list]
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
      .map((s) => s.mediaUrl)
      .filter(Boolean);
    if (urls.length > 0) {
      out.set(k, { snapshotUrls: urls });
    }
  }
  const recsSorted = [...recordings].sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)
  );
  for (const r of recsSorted) {
    if (!r.storyboardUrl) continue;
    const k = r.username.toLowerCase();
    const existing = out.get(k) || { snapshotUrls: [] };
    if (!existing.storyboardUrl) {
      existing.storyboardUrl = r.storyboardUrl;
      out.set(k, existing);
    }
  }
  return out;
}

const stripTileCountCache = new Map<string, number>();

/**
 * Probes once (with module-level caching) how many 16:9 tiles a storyboard image
 * contains horizontally (e.g., 6, 12, or 20 tiles). Returns 0 for single frames.
 */
export function useStoryboardStripProbe(storyboardUrl?: string): number {
  const [tileCount, setTileCount] = useState<number>(() =>
    storyboardUrl ? stripTileCountCache.get(storyboardUrl) ?? 0 : 0
  );

  useEffect(() => {
    if (!storyboardUrl) {
      setTileCount(0);
      return;
    }
    const cached = stripTileCountCache.get(storyboardUrl);
    if (cached !== undefined) {
      setTileCount(cached);
      return;
    }
    let cancelled = false;
    const probeImg = new Image();
    probeImg.onload = () => {
      if (cancelled || probeImg.naturalHeight <= 0) return;
      const ratio = probeImg.naturalWidth / probeImg.naturalHeight;
      const detectedCols = ratio >= 4.5 ? Math.max(4, Math.round(ratio / (16 / 9))) : 0;
      stripTileCountCache.set(storyboardUrl, detectedCols);
      setTileCount(detectedCols);
    };
    probeImg.onerror = () => {
      if (!cancelled) {
        stripTileCountCache.set(storyboardUrl, 0);
        setTileCount(0);
      }
    };
    probeImg.src = storyboardUrl;
    return () => {
      cancelled = true;
      probeImg.onload = null;
      probeImg.onerror = null;
    };
  }, [storyboardUrl]);

  return tileCount;
}

interface StoryboardHoverOverlayProps {
  storyboardUrl?: string;
  snapshotUrls?: string[];
  hoverRatio: number | null;
  label?: string;
}

/**
 * Renders scrubbed preview frames over a 16:9 media container while hovering,
 * automatically supporting 6-, 12-, and 20-tile storyboard strips or falling back
 * to sampled Vault snapshots when multiple snapshots exist.
 */
export const StoryboardHoverOverlay: React.FC<StoryboardHoverOverlayProps> = ({
  storyboardUrl,
  snapshotUrls = [],
  hoverRatio,
  label,
}) => {
  const tileCount = useStoryboardStripProbe(storyboardUrl);
  const sampledSnapshots = snapshotUrls.length > 1 ? snapshotUrls.slice(0, 8) : [];
  const hasScrubSource =
    (Boolean(storyboardUrl) && tileCount >= 2) || sampledSnapshots.length > 1;

  if (hoverRatio === null || !hasScrubSource) return null;

  const pct = Math.round(hoverRatio * 100);

  if (storyboardUrl && tileCount >= 2) {
    const frameIdx = Math.min(tileCount - 1, Math.floor(hoverRatio * tileCount));
    const bgPosX = `${(frameIdx / (tileCount - 1)) * 100}%`;
    return (
      <>
        <div
          className="animate-fade-in absolute inset-0 bg-no-repeat bg-black pointer-events-none transition-[background-position] duration-75"
          style={{
            backgroundImage: `url("${storyboardUrl}")`,
            backgroundSize: `${tileCount * 100}% 100%`,
            backgroundPosition: `${bgPosX} center`,
          }}
        />
        <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/65 pointer-events-none">
          <div
            className="h-full bg-indigo-400 transition-[width] duration-75 ease-out"
            style={{ width: `${pct}%` }}
          />
          <span
            aria-hidden="true"
            style={{ left: `${pct}%` }}
            className="absolute bottom-0 -translate-x-1/2 w-0.5 h-3 bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)] transition-[left] duration-75 ease-out rounded-full"
          />
        </div>
        {label && (
          <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono text-indigo-200 border border-indigo-400/35 pointer-events-none">
            {label}
          </div>
        )}
      </>
    );
  }

  const snapIdx = Math.min(
    sampledSnapshots.length - 1,
    Math.floor(hoverRatio * sampledSnapshots.length)
  );
  const activeSnap = sampledSnapshots[snapIdx];
  return (
    <>
      <img
        src={activeSnap}
        alt="Vault frame preview"
        className="animate-fade-in absolute inset-0 w-full h-full object-cover bg-black pointer-events-none"
      />
      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/65 pointer-events-none">
        <div
          className="h-full bg-emerald-400 transition-[width] duration-75 ease-out"
          style={{ width: `${pct}%` }}
        />
        <span
          aria-hidden="true"
          style={{ left: `${pct}%` }}
          className="absolute bottom-0 -translate-x-1/2 w-0.5 h-3 bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)] transition-[left] duration-75 ease-out rounded-full"
        />
      </div>
      <div className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono text-emerald-200 border border-emerald-400/35 pointer-events-none">
        {label || `Snap ${snapIdx + 1}/${sampledSnapshots.length}`}
      </div>
    </>
  );
};
