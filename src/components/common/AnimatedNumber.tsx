import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  durationMs?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

/**
 * Smoothly tweens numeric readouts between updates using ease-out cubic interpolation.
 */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  decimals = 0,
  durationMs = 260,
  prefix = '',
  suffix = '',
  className,
}) => {
  const safeValue = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeValue);
  const currentRef = useRef<number>(safeValue);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      currentRef.current = safeValue;
      setDisplayValue(safeValue);
      return;
    }

    const from = currentRef.current;
    if (Math.abs(safeValue - from) < 0.0001) {
      setDisplayValue(safeValue);
      return;
    }

    const reduced =
      typeof document !== 'undefined' &&
      (document.documentElement.dataset.gpuDegraded === 'true' ||
        (typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches));

    if (reduced || durationMs <= 0) {
      currentRef.current = safeValue;
      setDisplayValue(safeValue);
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (safeValue - from) * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = safeValue;
        setDisplayValue(safeValue);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeValue, durationMs]);

  const formatted =
    decimals > 0
      ? displayValue.toFixed(decimals)
      : Math.round(displayValue).toLocaleString();

  return (
    <span className={className}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
};
