import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';

interface PillBox {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius?: string;
}

interface SlidingPillTrackProps {
  /** Changes whenever the selected tab/option changes (or anything affecting pill size) */
  activeKey: string | number | boolean | null | undefined;
  children: React.ReactNode;
  as?: 'div' | 'nav';
  className?: string;
  pillClassName?: string;
  title?: string;
  dataTour?: string;
  role?: string;
  ariaLabel?: string;
}

/**
 * Wraps segmented pill controls and automatically glides a luminous indicator pill
 * behind whichever child button carries `data-pill-active="true"`.
 */
export const SlidingPillTrack: React.FC<SlidingPillTrackProps> = ({
  activeKey,
  children,
  as = 'div',
  className = '',
  pillClassName = 'bg-indigo-500/20 border border-indigo-400/45 shadow-[0_2px_12px_rgba(99,102,241,0.22)]',
  title,
  dataTour,
  role,
  ariaLabel,
}) => {
  const containerRef = useRef<HTMLElement | null>(null);
  const [box, setBox] = useState<PillBox | null>(null);
  const [animate, setAnimate] = useState(false);
  const hasMeasuredRef = useRef(false);
  const prevKeyRef = useRef(activeKey);

  const measureActive = useCallback((shouldAnimate: boolean) => {
    const container = containerRef.current;
    if (!container) return;

    const target = container.querySelector<HTMLElement>('[data-pill-active="true"]');
    if (!target || target.offsetWidth <= 0 || target.offsetHeight <= 0) {
      setBox(null);
      return;
    }

    const computedRadius =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(target).borderRadius
        : '';

    const next: PillBox = {
      left: Math.round(target.offsetLeft),
      top: Math.round(target.offsetTop),
      width: Math.round(target.offsetWidth),
      height: Math.round(target.offsetHeight),
      borderRadius: computedRadius || undefined,
    };

    if (hasMeasuredRef.current && shouldAnimate) {
      setAnimate(true);
    } else if (!hasMeasuredRef.current) {
      setAnimate(false);
    }
    hasMeasuredRef.current = true;

    setBox((prev) =>
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height &&
      prev.borderRadius === next.borderRadius
        ? prev
        : next
    );
  }, []);

  // Re-measure cleanly whenever activeKey changes (without tearing down observers)
  useLayoutEffect(() => {
    const keyChanged = prevKeyRef.current !== activeKey;
    prevKeyRef.current = activeKey;
    measureActive(keyChanged);
  }, [activeKey, measureActive]);

  // Attach single persistent ResizeObserver for container / font / badge changes
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureActive(false));
    ro.observe(container);
    return () => {
      ro.disconnect();
    };
  }, [measureActive]);

  const Component = as;

  return (
    <Component
      ref={(node) => {
        containerRef.current = node;
      }}
      title={title}
      role={role}
      aria-label={ariaLabel}
      data-tour={dataTour}
      className={`relative ${className}`}
    >
      {box && (
        <span
          aria-hidden="true"
          style={{
            width: `${box.width}px`,
            height: `${box.height}px`,
            transform: `translate3d(${box.left}px, ${box.top}px, 0)`,
            borderRadius: box.borderRadius,
          }}
          className={`wp-pill-glider pointer-events-none absolute left-0 top-0 z-0 ${
            animate
              ? 'transition-[transform,width,height,opacity,background-color,border-color] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'transition-none'
          } ${pillClassName}`}
        />
      )}
      {children}
    </Component>
  );
};
