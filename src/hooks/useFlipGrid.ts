import { useLayoutEffect, useRef } from 'react';

function isMotionDisabled(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  if (document.documentElement.dataset.gpuDegraded === 'true') return true;
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true;
  }
  return false;
}

/**
 * Applies smooth GPU-composited FLIP position transitions to children marked with
 * `data-flip-id="..."` whenever `orderSignature` changes, safely cancelling any
 * in-flight transitions on rapid sort/filter changes.
 */
export function useFlipGrid<T extends HTMLElement = HTMLDivElement>(
  orderSignature: string,
  durationMs = 320
) {
  const containerRef = useRef<T | null>(null);
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const prevSignatureRef = useRef<string>(orderSignature);
  const activeCleanupsRef = useRef<Array<() => void>>([]);

  useLayoutEffect(() => {
    // Immediately reset any prior in-flight FLIP transforms before measuring final layout positions
    if (activeCleanupsRef.current.length > 0) {
      activeCleanupsRef.current.forEach((fn) => fn());
      activeCleanupsRef.current = [];
    }

    const container = containerRef.current;
    if (!container) return;

    const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-flip-id]'));
    for (const el of nodes) {
      if (el.style.transform || el.style.transition) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.willChange = '';
      }
    }

    const nextRects = new Map<string, DOMRect>();
    for (const el of nodes) {
      const id = el.dataset.flipId;
      if (id) nextRects.set(id, el.getBoundingClientRect());
    }

    const sigChanged = prevSignatureRef.current !== orderSignature;
    const prevRects = prevRectsRef.current;
    prevRectsRef.current = nextRects;
    prevSignatureRef.current = orderSignature;

    if (!sigChanged || prevRects.size === 0 || isMotionDisabled()) {
      return;
    }

    const maxHeight = typeof window !== 'undefined' ? window.innerHeight * 1.6 : 1600;
    const moved: Array<{ el: HTMLElement; dx: number; dy: number }> = [];

    for (const el of nodes) {
      const id = el.dataset.flipId;
      if (!id) continue;
      const oldRect = prevRects.get(id);
      const newRect = nextRects.get(id);
      if (!oldRect || !newRect) continue;

      const dx = oldRect.left - newRect.left;
      const dy = oldRect.top - newRect.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
      if (Math.abs(dy) > maxHeight) continue;

      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      moved.push({ el, dx, dy });
    }

    if (moved.length === 0) return;

    // Force layout flush so inverted start positions apply before enabling transition
    void container.offsetHeight;

    let cancelled = false;
    const cleanups: Array<() => void> = [];
    const raf = window.requestAnimationFrame(() => {
      if (cancelled) return;
      for (const { el } of moved) {
        el.style.willChange = 'transform';
        el.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = 'translate3d(0, 0, 0)';
        const done = () => {
          el.style.transition = '';
          el.style.transform = '';
          el.style.willChange = '';
          el.removeEventListener('transitionend', done);
        };
        el.addEventListener('transitionend', done, { once: true });
        const fallback = window.setTimeout(done, durationMs + 60);
        cleanups.push(() => {
          window.clearTimeout(fallback);
          done();
        });
      }
      activeCleanupsRef.current = cleanups;
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf);
      cleanups.forEach((fn) => fn());
      activeCleanupsRef.current = [];
    };
  }, [orderSignature, durationMs]);

  return containerRef;
}
