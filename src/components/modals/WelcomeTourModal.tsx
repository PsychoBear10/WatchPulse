import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  Sparkles,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ActiveView } from '../../types/models';
import { writePersistedViewState } from '../../utils/viewState';
import { SettingsTab } from './SettingsModal';

interface WelcomeTourModalProps {
  open: boolean;
  activeView: ActiveView;
  isImportModalOpen?: boolean;
  onNavigateView: (view: ActiveView) => void;
  onOpenImport: () => void;
  onOpenSettingsTab: (tab: SettingsTab) => void;
  onCloseSettings: () => void;
  onComplete: () => void;
}

interface TourStepConfig {
  id: string;
  targetSelector: string | null;
  requiredView?: ActiveView;
  requiresSettingsTab?: SettingsTab;
  title: string;
  badge: string;
  description: string;
  actionHint: string;
  advanceOnTargetClick?: boolean;
  showDynamicPlaylists?: boolean;
}

const TOUR_STEPS: TourStepConfig[] = [
  {
    id: 'welcome',
    targetSelector: null,
    requiredView: 'home',
    badge: 'Guided Tour · Step 1 of 7',
    title: 'Welcome to WatchPulse',
    description:
      'Let’s walk through the live workspace together. We’ll highlight real buttons as we go — you can click them directly or use Next to step ahead at your own pace.',
    actionHint: 'Click Start Tour below, or Skip Tour if you already know your way around.',
  },
  {
    id: 'add-models',
    targetSelector: '[data-tour="home-add-model"]',
    requiredView: 'home',
    badge: 'Step 2 of 7 · Add Models',
    title: 'Click "+ Add" to Import Models',
    description:
      'Paste one or more Chaturbate usernames, profile URLs, or a CSV list. WatchPulse automatically creates Case Files, pulls avatars, and begins tracking live activity and room #tags.',
    actionHint: 'Click the highlighted + Add button to try importing now, or click Next.',
    advanceOnTargetClick: true,
  },
  {
    id: 'playlists-and-tags',
    targetSelector: '[data-tour="home-tier-filter"]',
    requiredView: 'home',
    badge: 'Step 3 of 7 · Playlists & #Tags',
    title: 'Filter by Your Playlists & Live #Tags',
    description:
      'Organize tracked models across your custom playlists and filter any view using either the Tier dropdown or the searchable #Tag picker right beside it.',
    actionHint: 'Try opening All Tiers or #Tags right here, then click Next.',
    showDynamicPlaylists: true,
  },
  {
    id: 'live-sidebar',
    targetSelector: '[data-tour="live-sidebar-panel"]',
    requiredView: 'live',
    badge: 'Step 4 of 7 · Live Monitor Rail',
    title: 'Live Monitor Command Sidebar',
    description:
      'Switch between Live and All models at the top, search by name or #tags, filter with DVR or playlist pills, and hover any row to Pin to Watch Wall, pop out Audio PiP, or open her Case File.',
    actionHint: 'Try searching or picking a #tag in this left panel, then click Next.',
  },
  {
    id: 'live-layouts',
    targetSelector: '[data-tour="live-layout-tabs"]',
    requiredView: 'live',
    badge: 'Step 5 of 7 · Grid, Wall & Stage',
    title: 'Switch Live Views Anytime',
    description:
      'Browse thumbnails in Grid, watch multiple streams at once in Wall, or focus on one room with full audio in Stage. Click Schedule next to it to inspect weekly peak hours.',
    actionHint: 'Click any highlighted layout tab to test it, or click Next.',
  },
  {
    id: 'dvr-setup',
    targetSelector: '[data-tour="settings-autodvr-box"]',
    requiredView: 'live',
    requiresSettingsTab: 'live',
    badge: 'Step 6 of 7 · Start DVR & Recording',
    title: 'Enable Auto-DVR & Choose Your Vault',
    description:
      'Turn on Background Auto-DVR here, choose your Vault destination folder, and set a quality cap (480p / 720p / 1080p / Source). You can also trigger manual recording from the Record dot on any live Grid tile.',
    actionHint: 'Review your Auto-DVR & Vault settings inside the highlighted panel, then click Next.',
  },
  {
    id: 'triage-vault',
    targetSelector: '[data-tour="topnav-nav-bar"]',
    requiredView: 'sorter',
    badge: 'Step 7 of 7 · Triage, Case Files & Vault',
    title: 'Review in Triage & Watch in Vault',
    description:
      'Use Triage to step through your Review Queue, inspect 4-source analytics & Performance Strikes in Case Files, and play recorded MP4s, viewer-spike chapters, and clips in Vault.',
    actionHint: 'You can replay this tour anytime in Settings → General. Click Finish Tour!',
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const WelcomeTourModal: React.FC<WelcomeTourModalProps> = ({
  open,
  activeView,
  isImportModalOpen = false,
  onNavigateView,
  onOpenImport,
  onOpenSettingsTab,
  onCloseSettings,
  onComplete,
}) => {
  const { data } = useAppStore();
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  // Reset to step 0 when opened
  useEffect(() => {
    if (open) {
      setStepIdx(0);
    }
  }, [open]);

  const step = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0];

  const handleFinish = useCallback(() => {
    onCloseSettingsRef.current();
    onComplete();
  }, [onComplete]);

  const onNavigateViewRef = useRef(onNavigateView);
  const onOpenSettingsTabRef = useRef(onOpenSettingsTab);
  const onCloseSettingsRef = useRef(onCloseSettings);
  onNavigateViewRef.current = onNavigateView;
  onOpenSettingsTabRef.current = onOpenSettingsTab;
  onCloseSettingsRef.current = onCloseSettings;

  // Ensure the UI navigates to the view / settings tab / sidebar needed for the current step
  useEffect(() => {
    if (!open || isImportModalOpen) return;

    if (step.id === 'live-sidebar') {
      writePersistedViewState('live.railOpen', true);
      window.dispatchEvent(new CustomEvent('watchpulse:tour-open-live-sidebar'));
    }

    if (step.requiredView && activeView !== step.requiredView) {
      onNavigateViewRef.current(step.requiredView);
    }

    if (step.requiresSettingsTab) {
      onOpenSettingsTabRef.current(step.requiresSettingsTab);
    } else {
      onCloseSettingsRef.current();
    }
  }, [
    activeView,
    isImportModalOpen,
    open,
    step.id,
    step.requiredView,
    step.requiresSettingsTab,
  ]);

  // Measure target element rect cleanly on mount, resize, scroll, and transition settle
  useLayoutEffect(() => {
    if (!open || isImportModalOpen) {
      setTargetRect(null);
      return;
    }

    if (!step.targetSelector) {
      setTargetRect(null);
      return;
    }

    let rafId = 0;
    let resizeObserver: ResizeObserver | null = null;
    let trackedEl: Element | null = null;

    const measure = () => {
      const el = step.targetSelector
        ? document.querySelector(step.targetSelector)
        : null;
      if (!el) {
        setTargetRect(null);
        return;
      }

      if (el !== trackedEl) {
        resizeObserver?.disconnect();
        trackedEl = el;
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => measure());
          resizeObserver.observe(el);
        }
      }

      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) {
        setTargetRect(null);
        return;
      }
      const pad = 6;
      setTargetRect({
        top: Math.max(4, r.top - pad),
        left: Math.max(4, r.left - pad),
        width: Math.min(window.innerWidth - 8, r.width + pad * 2),
        height: Math.min(window.innerHeight - 8, r.height + pad * 2),
      });
    };

    measure();
    // Re-measure after modal/view/sidebar slide transitions settle
    const t1 = window.setTimeout(measure, 60);
    const t2 = window.setTimeout(measure, 220);
    const t3 = window.setTimeout(measure, 430);

    const onViewportChange = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(measure);
    };

    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
      resizeObserver?.disconnect();
    };
  }, [isImportModalOpen, open, step.id, step.targetSelector, activeView]);

  // Auto-advance when user directly clicks highlighted interactive button
  useEffect(() => {
    if (!open || isImportModalOpen || !step.advanceOnTargetClick || !step.targetSelector) {
      return;
    }

    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target || !step.targetSelector) return;
      if (target.closest(step.targetSelector)) {
        window.setTimeout(() => {
          setStepIdx((prev) => Math.min(TOUR_STEPS.length - 1, prev + 1));
        }, 120);
      }
    };

    document.addEventListener('click', onDocClick, true);
    return () => document.removeEventListener('click', onDocClick, true);
  }, [isImportModalOpen, open, step.advanceOnTargetClick, step.id, step.targetSelector]);

  if (!open) return null;

  // Pause overlay unobtrusively when user opens ImportModal mid-tour so they can finish importing freely
  if (isImportModalOpen) {
    return (
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[90] px-4 py-2.5 rounded-2xl bg-[var(--bg-surface)] border border-indigo-400/50 shadow-2xl flex items-center gap-3 animate-fade-in">
        <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
        <span className="text-xs font-medium text-[var(--text-primary)]">
          Finish adding your models, or continue the tour.
        </span>
        <button
          type="button"
          onClick={handleFinish}
          className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--input-bg)] border border-[var(--glass-border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Skip Tour
        </button>
      </div>
    );
  }

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const cardWidth = Math.min(390, vw - 24);
  const cardHeightEstimate = step.showDynamicPlaylists ? 330 : 250;

  let cardStyle: React.CSSProperties;
  if (!targetRect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: `${Math.min(460, vw - 24)}px`,
    };
  } else {
    const spaceBelow = vh - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;
    const spaceRight = vw - (targetRect.left + targetRect.width);

    let top = targetRect.top + targetRect.height + 14;
    let left = Math.max(12, Math.min(targetRect.left, vw - cardWidth - 12));

    if (spaceBelow >= cardHeightEstimate + 16) {
      top = targetRect.top + targetRect.height + 14;
    } else if (spaceAbove >= cardHeightEstimate + 16) {
      top = Math.max(12, targetRect.top - cardHeightEstimate - 14);
    } else if (spaceRight >= cardWidth + 24) {
      left = targetRect.left + targetRect.width + 16;
      top = Math.max(12, Math.min(targetRect.top, vh - cardHeightEstimate - 12));
    } else {
      top = Math.max(12, Math.min(vh - cardHeightEstimate - 16, targetRect.top + 24));
      left = Math.max(12, Math.min(vw - cardWidth - 16, targetRect.left - cardWidth - 16));
      if (left < 12) left = Math.max(12, (vw - cardWidth) / 2);
    }

    cardStyle = {
      top: `${Math.round(top)}px`,
      left: `${Math.round(left)}px`,
      width: `${cardWidth}px`,
    };
  }

  const isFirst = stepIdx === 0;
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[80] pointer-events-none">
      {/* 4-Panel Spotlight Cutout Scrim — lets real clicks pass straight through the open target box */}
      {targetRect ? (
        <>
          <div
            className="fixed inset-x-0 top-0 bg-black/60 backdrop-blur-[1.5px] pointer-events-auto transition-[height] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ height: `${targetRect.top}px` }}
          />
          <div
            className="fixed inset-x-0 bottom-0 bg-black/60 backdrop-blur-[1.5px] pointer-events-auto transition-[top] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ top: `${targetRect.top + targetRect.height}px` }}
          />
          <div
            className="fixed left-0 bg-black/60 backdrop-blur-[1.5px] pointer-events-auto transition-[top,height,width] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              top: `${targetRect.top}px`,
              height: `${targetRect.height}px`,
              width: `${targetRect.left}px`,
            }}
          />
          <div
            className="fixed right-0 bg-black/60 backdrop-blur-[1.5px] pointer-events-auto transition-[top,height,left] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              top: `${targetRect.top}px`,
              height: `${targetRect.height}px`,
              left: `${targetRect.left + targetRect.width}px`,
            }}
          />
          {/* Animated Focus Ring around the Active UI Element */}
          <div
            className="fixed rounded-2xl border-2 border-indigo-400 shadow-[0_0_0_3px_rgba(99,102,241,0.35),0_0_24px_rgba(99,102,241,0.5)] pointer-events-none transition-[top,left,width,height] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] animate-pulse"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm pointer-events-auto" />
      )}

      {/* Floating Driver Card */}
      <div
        role="dialog"
        aria-modal="false"
        aria-label={step.title}
        style={cardStyle}
        className="fixed pointer-events-auto rounded-2xl bg-[var(--bg-surface)] border border-indigo-400/45 shadow-[0_24px_60px_rgba(0,0,0,0.65)] p-4 space-y-3 transition-[top,left] duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-indigo-300">
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>{step.badge}</span>
            </div>
            <h3 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
              {step.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={handleFinish}
            title="Close tour"
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-indigo-500/15 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {step.description}
        </p>

        {/* Dynamic Playlist Preview (never hardcoded names) */}
        {step.showDynamicPlaylists && (
          <div className="p-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--glass-border)] space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Your Active Playlists
            </div>
            <div className="flex flex-wrap gap-1.5">
              {sortedTiers.slice(0, 6).map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--glass-card-bg)] border border-[var(--glass-border)] text-[var(--text-primary)]"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: t.color }}
                  />
                  <span>{t.name}</span>
                </span>
              ))}
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--glass-card-bg)] border border-[var(--glass-border)] text-[var(--text-muted)]">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: data.inbox.color }}
                />
                <span>{data.inbox.name}</span>
              </span>
            </div>
          </div>
        )}

        <div className="px-2.5 py-2 rounded-xl bg-indigo-500/12 border border-indigo-400/25 text-[11px] text-indigo-200 leading-snug">
          {step.actionHint}
        </div>

        {step.id === 'add-models' && (
          <button
            type="button"
            onClick={() => {
              onOpenImport();
            }}
            className="w-full py-1.5 rounded-xl text-xs font-semibold bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 transition-colors"
          >
            Open Add Models Dialog
          </button>
        )}

        {/* Footer Controls */}
        <div className="pt-1 flex items-center justify-between gap-2 border-t border-[var(--glass-border)]">
          <button
            type="button"
            onClick={handleFinish}
            className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-indigo-500/10 transition-colors"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-1">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Jump to ${s.title}`}
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIdx
                    ? 'w-4 bg-indigo-400'
                    : idx < stepIdx
                      ? 'w-1.5 bg-emerald-400/80'
                      : 'w-1.5 bg-slate-500/40'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-[var(--input-bg)] border border-[var(--glass-border)] text-[var(--text-primary)] hover:border-indigo-400/45"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            {!isLast ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm"
              >
                <span>{isFirst ? 'Start Tour' : 'Next'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Finish Tour</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
