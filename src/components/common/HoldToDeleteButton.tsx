import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';

export const DEFAULT_HOLD_DELETE_MS = 5000;

let hasAlertedFailedDeleteAttempt = false;

export function resetHoldToDeleteHintForTest(): void {
  hasAlertedFailedDeleteAttempt = false;
}

export interface HoldToDeleteButtonProps {
  onConfirmDelete: () => void;
  label?: string;
  holdDurationMs?: number;
  iconSizeClass?: string;
  className?: string;
  title?: string;
  compact?: boolean;
  disabled?: boolean;
}

/**
 * Requires holding primary Mouse Left-Click for 5000ms while a blood-red liquid
 * fills from left to right; releasing early or using keyboard/right-click alerts on
 * the first failed attempt and drains the liquid without deleting.
 */
export const HoldToDeleteButton: React.FC<HoldToDeleteButtonProps> = ({
  onConfirmDelete,
  label,
  holdDurationMs = DEFAULT_HOLD_DELETE_MS,
  iconSizeClass = 'w-3.5 h-3.5',
  className = '',
  title,
  compact = false,
  disabled = false,
}) => {
  const { notify } = useAppStore();
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);

  const rafRef = useRef<number | null>(null);
  const startMsRef = useRef<number>(0);
  const holdingRef = useRef(false);
  const completedRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);

  const stopAnimation = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopAnimation();
    };
  }, []);

  const triggerFirstFailedNotice = () => {
    if (!hasAlertedFailedDeleteAttempt) {
      hasAlertedFailedDeleteAttempt = true;
      notify(
        'If you are sure you want to delete this model, left-click and hold the Delete button for 5 seconds until it fills completely.',
        'warning'
      );
    }
  };

  const cancelHold = (notifyIfEarly: boolean, currentTarget?: HTMLElement | null) => {
    if (!holdingRef.current) return;
    holdingRef.current = false;
    setHolding(false);
    stopAnimation();
    if (
      currentTarget &&
      pointerIdRef.current !== null &&
      currentTarget.hasPointerCapture?.(pointerIdRef.current)
    ) {
      try {
        currentTarget.releasePointerCapture(pointerIdRef.current);
      } catch {
        // ignore release error
      }
    }
    pointerIdRef.current = null;
    if (!completedRef.current) {
      setProgress(0);
      if (notifyIfEarly) {
        triggerFirstFailedNotice();
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (disabled) return;
    // Strictly mouse left-click (or primary touch/pen); reject right/middle click
    if (e.pointerType === 'mouse' && e.button !== 0) {
      triggerFirstFailedNotice();
      return;
    }
    if (e.button !== 0 && e.pointerType !== 'touch') {
      triggerFirstFailedNotice();
      return;
    }

    stopAnimation();
    completedRef.current = false;
    holdingRef.current = true;
    pointerIdRef.current = e.pointerId;
    startMsRef.current = performance.now();
    setHolding(true);
    setProgress(0.01);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture fallback
    }

    const tick = (now: number) => {
      if (!holdingRef.current) return;
      const elapsed = Math.max(0, now - startMsRef.current);
      const ratio = Math.min(1, elapsed / Math.max(500, holdDurationMs));
      setProgress(ratio);

      if (ratio >= 1) {
        completedRef.current = true;
        holdingRef.current = false;
        stopAnimation();
        setHolding(false);
        setProgress(0);
        onConfirmDelete();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    cancelHold(!completedRef.current, e.currentTarget);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!holdingRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (
      e.clientX < rect.left - 8 ||
      e.clientX > rect.right + 8 ||
      e.clientY < rect.top - 8 ||
      e.clientY > rect.bottom + 8
    ) {
      cancelHold(true, e.currentTarget);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    cancelHold(false, e.currentTarget);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    // Disallow keyboard-triggered delete hold per user request
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      triggerFirstFailedNotice();
    }
  };

  const remainingSec = Math.max(1, Math.ceil(((1 - progress) * holdDurationMs) / 1000));
  const fillPct = `${Math.min(100, Math.max(0, progress * 100)).toFixed(2)}%`;

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={() => cancelHold(false)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={handleKeyDown}
      title={
        title ||
        `Left-click and hold for ${Math.round(holdDurationMs / 1000)}s to delete directly`
      }
      aria-label={label ? `${label} (left-click and hold 5 seconds)` : 'Left-click and hold 5 seconds to delete'}
      className={`relative overflow-visible select-none touch-none ${className}`}
    >
      {/* Clipped Blood-Red Liquid Fill Container */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      >
        <span
          style={{ width: fillPct }}
          className={`wp-blood-liquid-fill absolute inset-y-0 left-0 ${
            holding ? '' : 'transition-[width] duration-300 ease-out'
          }`}
        >
          {holding && progress > 0.01 && progress < 0.995 && (
            <span className="wp-blood-liquid-wave absolute -right-1.5 -top-1 -bottom-1 w-3 rounded-full" />
          )}
        </span>
      </span>

      {/* Compact Float Countdown Pill for Icon-Only Delete Buttons */}
      {compact && holding && (
        <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 z-30 px-1.5 py-0.5 rounded bg-red-950/95 border border-red-400/55 text-[10px] font-mono font-bold text-red-100 whitespace-nowrap shadow-lg">
          {remainingSec}s…
        </span>
      )}

      {/* Foreground Content */}
      <span
        className={`relative z-10 inline-flex items-center gap-1.5 transition-colors ${
          holding && progress > 0.28 ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]' : ''
        }`}
      >
        <Trash2 className={iconSizeClass} />
        {label && (
          <span>
            {holding ? `Hold ${remainingSec}s…` : label}
          </span>
        )}
      </span>
    </button>
  );
};
