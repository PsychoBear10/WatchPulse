import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { OriginRect, computeModalOriginDelta } from '../../utils/viewTransition';

const openModalStack: string[] = [];

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  heightClass?: string;
  disableEscapeClose?: boolean;
  originRect?: OriginRect | null;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-3xl',
  heightClass = 'max-h-[88vh]',
  disableEscapeClose = false,
  originRect,
  children,
  footer,
}) => {
  const modalId = useId();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [shouldRender, setShouldRender] = useState(open);
  const [isClosing, setIsClosing] = useState(false);

  const originDelta = useMemo(
    () => (shouldRender ? computeModalOriginDelta(originRect) : null),
    [originRect, shouldRender]
  );
  const hasOriginMorph = Boolean(originDelta);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      setIsClosing(false);
      return;
    }
    if (!shouldRender) return;
    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setIsClosing(false);
      setShouldRender(false);
    }, hasOriginMorph ? 320 : 280);
    return () => window.clearTimeout(timer);
  }, [hasOriginMorph, open, shouldRender]);

  useEffect(() => {
    if (!open || isClosing) return;
    openModalStack.push(modalId);
    const prevActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
      dialogRef.current.focus({ preventScroll: true });
    }
    return () => {
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) openModalStack.splice(idx, 1);
      if (prevActive && document.body.contains(prevActive)) {
        prevActive.focus({ preventScroll: true });
      }
    };
  }, [isClosing, modalId, open]);

  useEffect(() => {
    if (!open || isClosing || disableEscapeClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openModalStack[openModalStack.length - 1] !== modalId) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [disableEscapeClose, isClosing, modalId, open]);

  if (!shouldRender) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto py-4 sm:py-6 bg-black/65 backdrop-blur-md ${
        isClosing
          ? 'animate-modal-backdrop-out pointer-events-none'
          : 'animate-modal-backdrop-in'
      }`}
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (!isClosing && backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={
          originDelta
            ? ({
                '--modal-origin-dx': `${originDelta.dx}px`,
                '--modal-origin-dy': `${originDelta.dy}px`,
                contain: 'layout style',
              } as React.CSSProperties)
            : ({ contain: 'layout style' } as React.CSSProperties)
        }
        className={`w-full ${maxWidthClass} ${heightClass} flex flex-col liquid-glass-card rounded-2xl shadow-elevation overflow-hidden relative my-auto focus:outline-none ${
          hasOriginMorph
            ? isClosing
              ? 'animate-modal-morph-out'
              : 'animate-modal-morph-in'
            : isClosing
              ? 'animate-modal-panel-out'
              : 'animate-modal-panel-in'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Specular Ambient Header Glow (Luminous Cyan & Royal Azure Glow) */}
        <div className="absolute top-0 inset-x-[16.666%] h-32 bg-gradient-to-b from-cyan-400/28 via-blue-500/18 to-transparent blur-xl pointer-events-none rounded-t-2xl z-0" />

        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-white/[0.08] liquid-glass-header relative z-10 shrink-0">
          <div>
            <h2 id={titleId} className="text-base font-semibold text-white">{title}</h2>
            {subtitle && (
              <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Close (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 custom-scrollbar relative z-10">{children}</div>

        {footer && (
          <div className="px-6 py-3.5 border-t border-white/[0.08] liquid-glass-header flex items-center justify-end gap-2.5 relative z-10 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
