import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Award,
  Check,
  History,
  Minus,
  Plus,
  RotateCcw,
  Scale,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ModelRecord } from '../../types/models';
import { formatRelativeAge } from '../../utils/review';
import {
  NEGATIVE_STRIKE_PRESETS,
  POSITIVE_STRIKE_PRESETS,
  clampStrikeScore,
  getActiveStrikeEntries,
  getAdjacentTierTarget,
  isTopPlaylistTier,
  resolveTierStrikeThresholds,
} from '../../utils/strikes';

interface TierReviewVerdictPanelProps {
  model: ModelRecord;
  compact?: boolean;
  showHistoryInCompact?: boolean;
  onVerdictComplete?: () => void;
}

export const TierReviewVerdictPanel: React.FC<TierReviewVerdictPanelProps> = ({
  model,
  compact = false,
  showHistoryInCompact = false,
  onVerdictComplete,
}) => {
  const {
    data,
    recordModelStrike,
    removeModelStrike,
    resolveTierReview,
  } = useAppStore();

  const [pendingKindDraft, setPendingKindDraft] = useState<'positive' | 'negative'>('positive');
  const [reasonDraft, setReasonDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [verdictNote, setVerdictNote] = useState('');
  const [customTierId, setCustomTierId] = useState<string>('inbox');
  const [showFullHistory, setShowFullHistory] = useState(false);

  const curatedPositivePresets = useMemo(
    () =>
      data.settings.strikePresets?.positive ?? [...POSITIVE_STRIKE_PRESETS],
    [data.settings.strikePresets?.positive]
  );
  const curatedNegativePresets = useMemo(
    () =>
      data.settings.strikePresets?.negative ?? [...NEGATIVE_STRIKE_PRESETS],
    [data.settings.strikePresets?.negative]
  );

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  const curTier = sortedTiers.find((t) => t.id === model.tierId);
  const currentTierName = curTier?.name || data.inbox.name;
  const currentTierColor = curTier?.color || data.inbox.color;

  const thresholds = useMemo(
    () =>
      resolveTierStrikeThresholds(
        model.tierId,
        data.tiers,
        data.inbox,
        data.settings
      ),
    [data.inbox, data.settings, data.tiers, model.tierId]
  );
  const { promoThreshold, demoThreshold } = thresholds;
  const topPlaylist = useMemo(
    () => isTopPlaylistTier(model.tierId, data.tiers),
    [data.tiers, model.tierId]
  );
  const netScore = clampStrikeScore(model.strikeScore ?? 0, thresholds, topPlaylist);
  const activeEntries = useMemo(() => getActiveStrikeEntries(model), [model]);
  const allHistory = useMemo(
    () => [...(model.strikeHistory ?? [])].reverse(),
    [model.strikeHistory]
  );

  const promoTarget = useMemo(
    () => getAdjacentTierTarget(model.tierId, 'promotion', data.tiers, data.inbox),
    [data.inbox, data.tiers, model.tierId]
  );
  const demoTarget = useMemo(
    () => getAdjacentTierTarget(model.tierId, 'demotion', data.tiers, data.inbox),
    [data.inbox, data.tiers, model.tierId]
  );

  const pendingKind =
    model.pendingTierReview?.kind ??
    (netScore >= promoThreshold && promoTarget
      ? 'promotion'
      : netScore <= -demoThreshold && demoTarget
        ? 'demotion'
        : null);

  const suggestedTarget =
    pendingKind === 'promotion'
      ? promoTarget
      : pendingKind === 'demotion'
        ? demoTarget
        : null;

  const isPeakTopTier = topPlaylist && netScore >= promoThreshold;

  const handleLogStrike = (delta: 1 | -1, presetReason?: string) => {
    const pickedReason =
      presetReason ||
      (reasonDraft.trim() && pendingKindDraft === (delta > 0 ? 'positive' : 'negative')
        ? reasonDraft.trim()
        : delta > 0
          ? 'Positive Strike'
          : 'Negative Strike');
    recordModelStrike(model.id, {
      delta,
      reason: pickedReason,
      note: noteDraft.trim() || undefined,
      source: compact ? 'triage' : 'casefile',
    });
    setReasonDraft('');
    setNoteDraft('');
  };

  const handleVerdict = (
    action: 'approve' | 'custom_tier' | 'retain_reset' | 'retain_probation',
    targetId?: string
  ) => {
    resolveTierReview(model.id, {
      action,
      targetTierId: targetId,
      note: verdictNote.trim() || undefined,
    });
    setVerdictNote('');
    onVerdictComplete?.();
  };

  return (
    <div
      className={`rounded-xl border border-white/10 bg-black/25 ${
        compact ? 'px-3 py-2 space-y-2' : 'p-4 space-y-3.5'
      }`}
    >
      {/* Header + Net Meter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Scale className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
          <span className="text-xs font-semibold text-white whitespace-nowrap">
            Standing &amp; Strikes
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border shrink-0 ${
              netScore >= promoThreshold
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                : netScore <= -demoThreshold
                  ? 'bg-rose-500/20 text-rose-200 border-rose-400/50'
                  : netScore > 0
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                    : netScore < 0
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      : 'bg-white/5 text-slate-300 border-white/15'
            }`}
          >
            {netScore > 0 ? `+${netScore}` : netScore} /{' '}
            {topPlaylist
              ? `+∞ · −${demoThreshold}`
              : promoThreshold === demoThreshold
                ? `±${promoThreshold}`
                : `+${promoThreshold} · −${demoThreshold}`}
          </span>
          {isPeakTopTier && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/40">
              <Award className="w-3 h-3" />
              Top Standout
            </span>
          )}
        </div>

        {/* Visual Dynamic Strike Balance Bar */}
        <div
          key={`meter-${model.id}-${netScore}`}
          className="flex items-center gap-1 flex-wrap"
          title={
            topPlaylist
              ? `Opposite strikes cancel toward 0 (Demote at −${demoThreshold} · Positives uncapped on top playlist)`
              : `Opposite strikes cancel out toward 0 (Demote at −${demoThreshold} · Promote at +${promoThreshold})`
          }
        >
          {Array.from({ length: demoThreshold }, (_, idx) => -(demoThreshold - idx)).map((slot) => (
            <span
              key={`neg_${slot}`}
              className={`h-2.5 rounded-sm border transition-all duration-200 ${
                demoThreshold + promoThreshold > 8 ? 'w-3' : 'w-4'
              } ${
                netScore <= slot
                  ? 'animate-strike-pop bg-rose-500 border-rose-300 shadow-[0_0_8px_rgba(244,63,94,0.45)]'
                  : 'bg-white/[0.04] border-white/10'
              }`}
            />
          ))}
          <span className="w-0.5 h-3.5 bg-white/25 mx-0.5 rounded" />
          {Array.from({ length: promoThreshold }, (_, idx) => idx + 1).map((slot) => (
            <span
              key={`pos_${slot}`}
              className={`h-2.5 rounded-sm border transition-all duration-200 ${
                demoThreshold + promoThreshold > 8 ? 'w-3' : 'w-4'
              } ${
                netScore >= slot
                  ? 'animate-strike-pop bg-emerald-500 border-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.45)]'
                  : 'bg-white/[0.04] border-white/10'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Intermediate Human Review Verdict Banner */}
      {pendingKind && suggestedTarget && (
        <div
          className={`p-3 rounded-xl border space-y-2.5 ${
            pendingKind === 'promotion'
              ? 'bg-emerald-500/12 border-emerald-400/45'
              : 'bg-rose-500/12 border-rose-400/45'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                {pendingKind === 'promotion' ? (
                  <ArrowUp className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <ArrowDown className="w-3.5 h-3.5 text-rose-300" />
                )}
                <span>
                  {pendingKind === 'promotion'
                    ? `Up for Promotion Review (+${promoThreshold} Strikes)`
                    : `Up for Demotion Review (−${demoThreshold} Strikes)`}
                </span>
              </div>
              <div className="text-[11px] text-slate-300 flex items-center gap-1.5 flex-wrap">
                <span>Suggested move:</span>
                <span
                  className="px-1.5 py-0.5 rounded font-semibold"
                  style={{
                    backgroundColor: `${currentTierColor}25`,
                    color: currentTierColor,
                  }}
                >
                  {currentTierName}
                </span>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <span
                  className="px-1.5 py-0.5 rounded font-semibold"
                  style={{
                    backgroundColor: `${suggestedTarget.color}25`,
                    color: suggestedTarget.color,
                  }}
                >
                  {suggestedTarget.name}
                </span>
              </div>
            </div>
          </div>

          {activeEntries.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {activeEntries.slice(-5).map((e) => (
                <span
                  key={e.id}
                  title={e.note || formatRelativeAge(e.createdAt)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] border ${
                    e.delta > 0
                      ? 'bg-emerald-950/60 text-emerald-200 border-emerald-400/35'
                      : 'bg-rose-950/60 text-rose-200 border-rose-400/35'
                  }`}
                >
                  <span className="font-mono font-bold">{e.delta > 0 ? '+1' : '-1'}</span>
                  <span>{e.reason}</span>
                </span>
              ))}
            </div>
          )}

          <input
            type="text"
            value={verdictNote}
            onChange={(e) => setVerdictNote(e.target.value)}
            placeholder="Optional review verdict note..."
            className="studio-input text-xs py-1.5 bg-black/40"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleVerdict('approve', suggestedTarget.id)}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-all active:scale-95 ${
                pendingKind === 'promotion'
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {pendingKind === 'promotion'
                  ? `Promote to ${suggestedTarget.name}`
                  : `Move to ${suggestedTarget.name}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleVerdict('retain_reset')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-slate-200 border border-white/15"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Keep &amp; Reset (0)</span>
            </button>

            <button
              type="button"
              onClick={() => handleVerdict('retain_probation')}
              title={`Keep in ${currentTierName} at ${
                pendingKind === 'promotion'
                  ? `+${Math.max(0, promoThreshold - 1)}`
                  : `−${Math.max(0, demoThreshold - 1)}`
              } so 1 more strike re-triggers review`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/35"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>
                Probation (
                {pendingKind === 'promotion'
                  ? `+${Math.max(0, promoThreshold - 1)}`
                  : `−${Math.max(0, demoThreshold - 1)}`}
                )
              </span>
            </button>

            {!compact && (
              <div className="flex items-center gap-1 ml-auto">
                <select
                  value={customTierId}
                  onChange={(e) => setCustomTierId(e.target.value)}
                  aria-label="Custom target playlist"
                  className="studio-input !w-auto text-[11px] py-1 px-2"
                >
                  {sortedTiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  <option value="inbox">{data.inbox.name}</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleVerdict('custom_tier', customTierId)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 border border-indigo-400/40"
                >
                  Move Here
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick Strike Logging Controls (shown in Case File, optional compact buttons) */}
      {!compact && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg p-0.5 bg-white/[0.04] border border-white/10 text-[11px]">
              <button
                type="button"
                onClick={() => setPendingKindDraft('positive')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  pendingKindDraft === 'positive'
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                + Positive Preset
              </button>
              <button
                type="button"
                onClick={() => setPendingKindDraft('negative')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                  pendingKindDraft === 'negative'
                    ? 'bg-rose-500/25 text-rose-200'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                − Strike Preset
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleLogStrike(1)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-200 border border-emerald-500/40"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+1 Strike</span>
            </button>

            <button
              type="button"
              onClick={() => handleLogStrike(-1)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-rose-600/25 hover:bg-rose-600/40 text-rose-200 border border-rose-500/40"
            >
              <Minus className="w-3.5 h-3.5" />
              <span>−1 Strike</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(pendingKindDraft === 'positive'
              ? curatedPositivePresets
              : curatedNegativePresets
            ).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() =>
                  handleLogStrike(pendingKindDraft === 'positive' ? 1 : -1, preset)
                }
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors ${
                  pendingKindDraft === 'positive'
                    ? 'bg-emerald-500/10 hover:bg-emerald-500/25 text-emerald-200 border-emerald-500/25'
                    : 'bg-rose-500/10 hover:bg-rose-500/25 text-rose-200 border-rose-500/25'
                }`}
              >
                {pendingKindDraft === 'positive' ? '+ ' : '− '}
                {preset}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              placeholder="Custom strike reason (optional)..."
              className="studio-input text-xs py-1.5"
            />
            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="Session note (optional)..."
              className="studio-input text-xs py-1.5"
            />
          </div>
        </div>
      )}

      {/* Strike & Verdict History Ledger */}
      {(!compact || showHistoryInCompact) && allHistory.length > 0 && (
        <div className="pt-2 border-t border-white/[0.07] space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 font-medium">
              <History className="w-3 h-3" />
              Strike Reasons &amp; Ledger ({allHistory.length})
            </span>
            {allHistory.length > 4 && (
              <button
                type="button"
                onClick={() => setShowFullHistory((v) => !v)}
                className="text-indigo-300 hover:text-indigo-200 text-[10px]"
              >
                {showFullHistory ? 'Show recent' : `Show all (${allHistory.length})`}
              </button>
            )}
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
            {(showFullHistory ? allHistory : allHistory.slice(0, 4)).map((entry) => (
              <div
                key={entry.id}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                  entry.verdictAction
                    ? 'bg-indigo-500/10 border-indigo-400/30 text-indigo-100'
                    : entry.delta > 0
                      ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-100'
                      : 'bg-rose-500/10 border-rose-500/20 text-rose-100'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono font-bold text-[10px]">
                      {entry.verdictAction
                        ? 'VERDICT'
                        : entry.delta > 0
                          ? '+1'
                          : '-1'}
                    </span>
                    <span className="font-medium truncate">{entry.reason}</span>
                    <span className="text-[10px] text-slate-400">
                      · {formatRelativeAge(entry.createdAt)} · {entry.source}
                    </span>
                  </div>
                  {entry.note && (
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                      {entry.note}
                    </div>
                  )}
                </div>
                {!compact && !entry.verdictAction && (
                  <button
                    type="button"
                    onClick={() => removeModelStrike(model.id, entry.id)}
                    title="Undo / Remove strike"
                    className="p-1 rounded text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!compact && model.pendingTierReview && !suggestedTarget && (
        <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>No adjacent playlist target available for this review state.</span>
        </div>
      )}
    </div>
  );
};
