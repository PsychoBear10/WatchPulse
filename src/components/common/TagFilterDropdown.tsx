import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Hash, Search, X } from 'lucide-react';
import { TagCountItem } from '../../utils/tagSearch';

interface TagFilterDropdownProps {
  value: string;
  onChange: (nextTag: string) => void;
  tagStats: TagCountItem[];
  align?: 'left' | 'right';
  compact?: boolean;
  className?: string;
  dataTour?: string;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
}

export const TagFilterDropdown: React.FC<TagFilterDropdownProps> = ({
  value,
  onChange,
  tagStats,
  align = 'left',
  compact = false,
  className = '',
  dataTour,
}) => {
  const [open, setOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [menuCoords, setMenuCoords] = useState<MenuCoords | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuWidth = Math.min(256, Math.max(220, rect.width), vw - 16);
    const estimatedHeight = 296;

    let left = align === 'right' ? rect.right - menuWidth : rect.left;
    left = Math.max(8, Math.min(left, vw - menuWidth - 8));

    const spaceBelow = vh - rect.bottom - 8;
    const openAbove = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openAbove
      ? Math.max(8, rect.top - Math.min(estimatedHeight, rect.top - 8) - 6)
      : Math.min(vh - 80, rect.bottom + 6);

    setMenuCoords({
      top: Math.round(top),
      left: Math.round(left),
      width: Math.round(menuWidth),
    });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuCoords(null);
      return;
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      setFilterText('');
      return;
    }
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 15);

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const onViewportChange = () => updatePosition();

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [open, updatePosition]);

  const normalizedFilter = filterText.trim().replace(/^#+/, '').toLowerCase();

  const filteredStats = useMemo(() => {
    if (!normalizedFilter) return tagStats;
    return tagStats.filter((item) => item.tag.toLowerCase().includes(normalizedFilter));
  }, [normalizedFilter, tagStats]);

  const isFiltered = value !== 'all' && value.trim().length > 0;

  const menuNode =
    open && menuCoords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              top: `${menuCoords.top}px`,
              left: `${menuCoords.left}px`,
              width: `${menuCoords.width}px`,
              zIndex: 9999,
            }}
            className="rounded-xl border border-[var(--glass-border)] bg-[var(--bg-surface)] shadow-[0_18px_48px_rgba(0,0,0,0.55)] overflow-hidden animate-popover-unfurl-left"
          >
            {/* Inside Popover Search */}
            <div className="p-2 border-b border-[var(--glass-border)]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Find #tag..."
                  className="studio-input text-xs !pl-8 !pr-7 !py-1.5 w-full"
                />
                {filterText && (
                  <button
                    type="button"
                    onClick={() => setFilterText('')}
                    aria-label="Clear tag search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Options List */}
            <div className="max-h-60 overflow-y-auto p-1 space-y-0.5">
              <button
                type="button"
                onClick={() => {
                  onChange('all');
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors ${
                  !isFiltered
                    ? 'bg-indigo-600 text-white font-semibold'
                    : 'text-[var(--text-primary)] hover:bg-indigo-500/15'
                }`}
              >
                <span>All Tags</span>
                {!isFiltered && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>

              {filteredStats.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-[var(--text-muted)]">
                  No matching tags found.
                </div>
              ) : (
                filteredStats.map((item) => {
                  const selected = value.toLowerCase() === item.tag.toLowerCase();
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => {
                        onChange(item.tag);
                        setOpen(false);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors ${
                        selected
                          ? 'bg-indigo-600 text-white font-semibold'
                          : 'text-[var(--text-primary)] hover:bg-indigo-500/15'
                      }`}
                    >
                      <span className="truncate font-medium">#{item.tag}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.liveCount > 0 && item.manualCount === 0 && (
                          <span
                            className={`text-[9px] px-1 py-0.2 rounded font-medium ${
                              selected
                                ? 'bg-white/20 text-white'
                                : 'bg-cyan-500/15 text-cyan-300'
                            }`}
                          >
                            Live
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono ${
                            selected ? 'text-white/90' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {item.totalCount}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={rootRef} className={`relative ${className}`} data-tour={dataTour}>
      <div className="flex items-center">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          title={isFiltered ? `Filtering by #${value}` : 'Filter models by tag'}
          className={`inline-flex items-center justify-between gap-1.5 w-full min-w-0 rounded-xl border transition-colors text-xs ${
            compact ? 'px-2 py-1' : 'px-2.5 py-1.5'
          } ${
            isFiltered
              ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-100 font-semibold'
              : 'bg-[var(--input-bg)] border-[var(--input-border)] text-[var(--text-primary)] hover:border-indigo-400/50'
          }`}
        >
          <span className="inline-flex items-center gap-1 min-w-0 truncate">
            <Hash className="w-3 h-3 shrink-0 opacity-75" />
            <span className="truncate">{isFiltered ? value : 'All Tags'}</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 shrink-0 opacity-75 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>

        {isFiltered && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange('all');
            }}
            title="Clear tag filter"
            className="ml-1 p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/[0.08] border border-transparent hover:border-[var(--glass-border)] shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>

      {menuNode}
    </div>
  );
};
