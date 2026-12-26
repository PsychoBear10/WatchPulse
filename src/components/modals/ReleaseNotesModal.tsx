import React from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { GitHubUpdateCheckResult } from '../../types/models';
import { ModalShell } from '../common/ModalShell';

interface ReleaseNotesModalProps {
  open: boolean;
  onClose: () => void;
  updateInfo: GitHubUpdateCheckResult | null;
  currentVersion: string;
  isCheckingUpdates: boolean;
  onCheckAgain: () => void;
}

export const ReleaseNotesModal: React.FC<ReleaseNotesModalProps> = ({
  open,
  onClose,
  updateInfo,
  currentVersion,
  isCheckingUpdates,
  onCheckAgain,
}) => {
  const installed = currentVersion || updateInfo?.currentVersion || '4.1.3';
  const latest = updateInfo?.latestVersion || installed;
  const hasUpdate = Boolean(updateInfo?.hasUpdate);
  const releaseUrl =
    updateInfo?.releaseUrl || 'https://github.com/PsychoBear10/WatchPulse/releases';

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={
        hasUpdate
          ? `WatchPulse v${latest} Update Available`
          : `WatchPulse Releases (v${installed})`
      }
      subtitle={
        updateInfo?.publishedAt
          ? `Published ${new Date(updateInfo.publishedAt).toLocaleDateString()} · PsychoBear10/WatchPulse`
          : 'GitHub Release Viewer · PsychoBear10/WatchPulse'
      }
      maxWidthClass="max-w-2xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isCheckingUpdates}
              onClick={onCheckAgain}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-emerald-300 ${isCheckingUpdates ? 'animate-spin' : ''}`}
              />
              {isCheckingUpdates ? 'Checking...' : 'Check Again'}
            </button>
            <button
              type="button"
              onClick={() => void desktopBridge.openExternal(releaseUrl)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200"
            >
              <ExternalLink className="w-3.5 h-3.5 text-indigo-300" />
              Open GitHub Releases
            </button>
          </div>

          <div className="flex items-center gap-2">
            {hasUpdate && (
              <button
                type="button"
                onClick={() =>
                  void desktopBridge.openExternal(updateInfo?.downloadUrl || releaseUrl)
                }
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/25"
              >
                <Download className="w-3.5 h-3.5" />
                Download v{latest}{' '}
                {updateInfo?.buildType === 'portable' ? 'Portable' : 'Installer'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-slate-200"
            >
              Close
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 rounded-xl bg-black/30 border border-white/10">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Installed Version
            </div>
            <div className="text-sm font-mono font-semibold text-white mt-0.5">
              v{installed}
            </div>
          </div>
          <div
            className={`p-3 rounded-xl border ${
              hasUpdate
                ? 'bg-emerald-500/10 border-emerald-400/35'
                : 'bg-black/30 border-white/10'
            }`}
          >
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Latest GitHub Release
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span
                className={`text-sm font-mono font-semibold ${
                  hasUpdate ? 'text-emerald-300' : 'text-slate-200'
                }`}
              >
                v{latest}
              </span>
              {!hasUpdate && !updateInfo?.error && (
                <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  Up to date
                </span>
              )}
            </div>
          </div>
        </div>

        {updateInfo?.error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
            Update check error: {updateInfo.error}
          </div>
        )}

        <div className="p-4 rounded-xl bg-black/35 border border-white/10 space-y-2.5 max-h-80 overflow-y-auto">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400 shrink-0" />
            <h4 className="text-xs font-semibold text-white">
              {updateInfo?.releaseTitle || `WatchPulse v${latest}`}
            </h4>
          </div>
          {updateInfo?.releaseNotes ? (
            <div className="text-xs text-slate-300 whitespace-pre-wrap leading-relaxed font-sans">
              {updateInfo.releaseNotes}
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              No detailed changelog markdown was published on GitHub for this release tag. Use Open GitHub Releases below to inspect assets and commits.
            </p>
          )}
        </div>
      </div>
    </ModalShell>
  );
};
