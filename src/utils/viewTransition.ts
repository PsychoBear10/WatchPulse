import { flushSync } from 'react-dom';
import { ActiveView } from '../types/models';

export const VIEW_TRANSITION_ORDER: Record<ActiveView, number> = {
  home: 0,
  live: 1,
  sorter: 2,
  kanban: 3,
  grid: 4,
  vault: 5,
};

export interface OriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ThemeRevealOrigin {
  x: number;
  y: number;
}

export function getElementCenterOrigin(el?: HTMLElement | null): ThemeRevealOrigin | undefined {
  if (!el || typeof el.getBoundingClientRect !== 'function') return undefined;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
  };
}

/**
 * Noticeable expanding radial circle reveal (~720ms) emanating outward from the clicked
 * theme toggle button (falling back cleanly to the TopNav toggle anchor or viewport center).
 */
export function runThemeCircularReveal(
  applyThemeFn: () => void,
  origin?: ThemeRevealOrigin
): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    applyThemeFn();
    return false;
  }

  if (!supportsSmoothViewTransitions()) {
    applyThemeFn();
    return false;
  }

  const fallbackEl = document.querySelector<HTMLElement>('[data-theme-toggle-anchor="true"]');
  const fallbackPoint = getElementCenterOrigin(fallbackEl);
  const cx = Math.round(
    origin?.x ?? fallbackPoint?.x ?? window.innerWidth / 2
  );
  const cy = Math.round(
    origin?.y ?? fallbackPoint?.y ?? window.innerHeight / 2
  );
  const endRadius = Math.ceil(
    Math.hypot(
      Math.max(cx, window.innerWidth - cx),
      Math.max(cy, window.innerHeight - cy)
    )
  );

  const root = document.documentElement;
  root.removeAttribute('data-theme-switching');
  root.setAttribute('data-theme-reveal', 'true');

  try {
    const startVt = (
      document as Document & {
        startViewTransition: (cb: () => void) => {
          ready?: Promise<void>;
          finished?: Promise<void>;
        };
      }
    ).startViewTransition.bind(document);

    const vt = startVt(() => {
      flushSync(applyThemeFn);
    });

    const playCircleClip = () => {
      try {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${cx}px ${cy}px)`,
              `circle(${endRadius}px at ${cx}px ${cy}px)`,
            ],
          },
          {
            duration: 720,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'forwards',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      } catch {
        // Ignore unsupported pseudoElement animation in older engines
      }
    };

    if (vt?.ready) {
      void vt.ready.then(playCircleClip).catch(() => {});
    } else {
      playCircleClip();
    }

    if (vt?.finished) {
      void vt.finished.finally(() => {
        root.removeAttribute('data-theme-reveal');
      });
    } else {
      window.setTimeout(() => {
        root.removeAttribute('data-theme-reveal');
      }, 780);
    }
    return true;
  } catch {
    root.removeAttribute('data-theme-reveal');
    applyThemeFn();
    return false;
  }
}

export function getTransitionDirection(
  fromOrder: number,
  toOrder: number
): 'forward' | 'backward' | 'fade' {
  if (toOrder > fromOrder) return 'forward';
  if (toOrder < fromOrder) return 'backward';
  return 'fade';
}

export function supportsSmoothViewTransitions(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  if (document.documentElement.hasAttribute('data-gpu-degraded')) {
    return false;
  }
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return false;
  }
  return typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === 'function';
}

export function runViewTransition(
  updateFn: () => void,
  options?: {
    direction?: 'forward' | 'backward' | 'fade';
    scope?: 'main' | 'sub';
  }
): void {
  const direction = options?.direction ?? 'fade';
  const scope = options?.scope ?? 'main';

  if (!supportsSmoothViewTransitions()) {
    updateFn();
    return;
  }

  const root = document.documentElement;
  root.setAttribute('data-nav-dir', direction);
  root.setAttribute('data-vt-scope', scope);

  try {
    const startVt = (
      document as Document & {
        startViewTransition: (cb: () => void) => { finished?: Promise<void> };
      }
    ).startViewTransition.bind(document);

    const vt = startVt(() => {
      flushSync(updateFn);
    });

    if (vt?.finished) {
      void vt.finished.finally(() => {
        if (root.getAttribute('data-vt-scope') === scope) {
          root.removeAttribute('data-vt-scope');
        }
      });
    } else {
      window.setTimeout(() => {
        if (root.getAttribute('data-vt-scope') === scope) {
          root.removeAttribute('data-vt-scope');
        }
      }, 420);
    }
  } catch {
    root.removeAttribute('data-vt-scope');
    updateFn();
  }
}

export function computeModalOriginDelta(
  originRect?: OriginRect | null
): { dx: number; dy: number } | null {
  if (!originRect || typeof window === 'undefined') return null;
  const cx = originRect.left + originRect.width / 2;
  const cy = originRect.top + originRect.height / 2;
  return {
    dx: Math.round(cx - window.innerWidth / 2),
    dy: Math.round(cy - window.innerHeight / 2),
  };
}
