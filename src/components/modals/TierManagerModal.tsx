import React from 'react';
import { ModalShell } from '../common/ModalShell';
import { TierPlaylistManagerPanel } from '../common/TierPlaylistManagerPanel';

interface TierManagerModalProps {
  open: boolean;
  onClose: () => void;
}

export const TierManagerModal: React.FC<TierManagerModalProps> = ({
  open,
  onClose,
}) => {
  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Playlists & Tier Manager"
      subtitle="Create, rename, recolor, reorder, and configure Auto-DVR or review cadence for your playlists / tiers and default Inbox state."
      maxWidthClass="max-w-4xl"
      heightClass="h-[84vh] min-h-[580px] max-h-[820px]"
      footer={
        <div className="flex items-center justify-end w-full">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
          >
            Done
          </button>
        </div>
      }
    >
      <TierPlaylistManagerPanel active={open} />
    </ModalShell>
  );
};
