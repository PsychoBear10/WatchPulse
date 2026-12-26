import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  Link2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { desktopBridge } from '../../services/bridge';
import { DuplicatePolicy, useAppStore } from '../../store/useAppStore';
import { ImportVerificationResult } from '../../types/models';
import { parseImportInput } from '../../utils/csvImporter';
import { extractCbexplorerListId } from '../../utils/liveFeed';
import { buildModelUrls, buildOriginalProfileUrl, isLikelyUrl, normalizeExternalUrl, sanitizeUsername } from '../../utils/sanitizer';
import { ModalShell } from '../common/ModalShell';
import { TagInput } from '../common/TagInput';
import { SlidingPillTrack } from '../common/SlidingPillTrack';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
}

export const ImportModal: React.FC<ImportModalProps> = ({ open, onClose }) => {
  const {
    data,
    allKnownTags,
    addModelsFromImport,
    addSingleModel,
    restoreFromTrash,
    notify,
  } = useAppStore();

  const [tab, setTab] = useState<'bulk' | 'single'>('bulk');
  const [rawText, setRawText] = useState('');
  const [cbexListUrl, setCbexListUrl] = useState('');
  const [fetchingCbexList, setFetchingCbexList] = useState(false);
  const [fetchedListInfo, setFetchedListInfo] = useState<{
    name: string;
    count: number;
  } | null>(null);
  const [targetTierId, setTargetTierId] = useState('inbox');
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicatePolicy>('skip');
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Two-step bulk verification state
  const [verifyingBulk, setVerifyingBulk] = useState(false);
  const [verifiedSignature, setVerifiedSignature] = useState<string | null>(null);
  const [verificationByUser, setVerificationByUser] = useState<
    Record<string, ImportVerificationResult>
  >({});
  const [rowSelectedByUser, setRowSelectedByUser] = useState<
    Record<string, boolean>
  >({});

  // Single-model form state
  const [singleInput, setSingleInput] = useState('');
  const [singleDisplayName, setSingleDisplayName] = useState('');
  const [singleOriginalLink, setSingleOriginalLink] = useState('');
  const [singleOriginalLinkTouched, setSingleOriginalLinkTouched] = useState(false);
  const [singleTierId, setSingleTierId] = useState('inbox');
  const [singleNotes, setSingleNotes] = useState('');
  const [singleTags, setSingleTags] = useState<string[]>([]);
  const [singleCbexplorer, setSingleCbexplorer] = useState(false);
  const [singleError, setSingleError] = useState('');
  const [trashedMatchId, setTrashedMatchId] = useState<string | null>(null);

  const handleSingleInputChange = (val: string) => {
    setSingleInput(val);
    if (!singleOriginalLinkTouched) {
      if (isLikelyUrl(val)) {
        setSingleOriginalLink(normalizeExternalUrl(val));
      } else {
        const clean = sanitizeUsername(val);
        setSingleOriginalLink(clean ? buildOriginalProfileUrl(clean) : '');
      }
    }
  };

  const handleSingleOriginalLinkChange = (val: string) => {
    setSingleOriginalLink(val);
    setSingleOriginalLinkTouched(true);
  };

  const sortedTiers = useMemo(
    () => [...data.tiers].sort((a, b) => a.order - b.order),
    [data.tiers]
  );

  // Reset tier selectors if a previously chosen tier is deleted while modal is mounted
  useEffect(() => {
    const valid = new Set(data.tiers.map((t) => t.id));
    if (targetTierId !== 'inbox' && !valid.has(targetTierId)) {
      setTargetTierId('inbox');
    }
    if (singleTierId !== 'inbox' && !valid.has(singleTierId)) {
      setSingleTierId('inbox');
    }
  }, [data.tiers, singleTierId, targetTierId]);

  const parsed = useMemo(
    () => parseImportInput(rawText, data.models),
    [data.models, rawText]
  );

  const trashedUsernameSet = useMemo(
    () => new Set((data.trashedModels ?? []).map((m) => m.username.toLowerCase())),
    [data.trashedModels]
  );
  const trashedMatchCount = parsed.candidates.filter(
    (c) => !c.isDuplicate && trashedUsernameSet.has(c.username.toLowerCase())
  ).length;
  const duplicateCount = parsed.candidates.filter((c) => c.isDuplicate).length;
  const freshCount = Math.max(
    0,
    parsed.candidates.length - duplicateCount - trashedMatchCount
  );

  const candidatesSignature = useMemo(
    () => parsed.candidates.map((c) => c.username.toLowerCase()).join('|'),
    [parsed.candidates]
  );

  const isVerifiedForInput =
    parsed.candidates.length > 0 && verifiedSignature === candidatesSignature;

  useEffect(() => {
    setVerifiedSignature(null);
    setVerificationByUser({});
    setRowSelectedByUser({});
  }, [candidatesSignature]);

  const notFoundUsernames = useMemo(() => {
    if (!isVerifiedForInput) return [] as string[];
    return parsed.candidates
      .filter(
        (c) => verificationByUser[c.username.toLowerCase()]?.status === 'not_found'
      )
      .map((c) => c.username);
  }, [isVerifiedForInput, parsed.candidates, verificationByUser]);

  const unverifiedUsernames = useMemo(() => {
    if (!isVerifiedForInput) return [] as string[];
    return parsed.candidates
      .filter(
        (c) => verificationByUser[c.username.toLowerCase()]?.status === 'unverified'
      )
      .map((c) => c.username);
  }, [isVerifiedForInput, parsed.candidates, verificationByUser]);

  const importableSelectedCandidates = useMemo(() => {
    return parsed.candidates.filter((c) => {
      const lower = c.username.toLowerCase();
      if (duplicatePolicy === 'skip' && (c.isDuplicate || trashedUsernameSet.has(lower))) {
        return false;
      }
      return rowSelectedByUser[lower] !== false;
    });
  }, [duplicatePolicy, parsed.candidates, rowSelectedByUser, trashedUsernameSet]);

  const singleSanitized = sanitizeUsername(singleInput);
  const singleUrls = singleSanitized
    ? buildModelUrls(singleSanitized, data.settings.urlTemplates)
    : null;

  const handleOpenCsv = async () => {
    const res = await desktopBridge.openCsvFile();
    if (!res.canceled && res.content !== undefined) {
      setRawText(res.content);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const clip = await desktopBridge.readClipboardText();
      if (clip) {
        setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${clip}` : clip));
      } else {
        notify('Clipboard is empty.', 'warning');
      }
    } catch {
      notify('Could not read clipboard automatically — paste with Ctrl+V.', 'warning');
    }
  };

  const handleFileDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawText(text);
    } catch {
      notify('Could not read the dropped file.', 'error');
    }
  };

  const handleFetchCbexplorerList = async (overrideUrl?: string) => {
    const candidateUrl = (overrideUrl ?? cbexListUrl).trim();
    const listId = extractCbexplorerListId(candidateUrl);
    if (!listId) {
      notify(
        'Paste a valid CBExplorer list URL like https://cbexplorer.com/lists/ArchiveBate-LWER9b1ayk6BGTpTLThpIA',
        'warning'
      );
      return;
    }
    setFetchingCbexList(true);
    try {
      const res = await desktopBridge.fetchLiveJson(
        `https://api.cbexplorer.com/lists/${encodeURIComponent(listId)}`
      );
      const payload = res.data as
        | { name?: string; performers?: unknown[] }
        | undefined;
      if (!res.ok || !payload || !Array.isArray(payload.performers)) {
        notify(
          res.error || 'Could not load performers from that CBExplorer list URL.',
          'warning'
        );
        return;
      }
      const performers = payload.performers
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
      if (performers.length === 0) {
        notify('That CBExplorer list has 0 models.', 'info');
        return;
      }
      const rows = [
        'Model Name,Original Link',
        ...performers.map((u) => `${u},https://chaturbate.com/${u}/`),
      ].join('\n');
      setRawText(rows);
      const listName = payload.name?.trim() || 'CBExplorer List';
      setFetchedListInfo({ name: listName, count: performers.length });
      const matchedTier = sortedTiers.find(
        (t) => t.name.trim().toLowerCase() === listName.toLowerCase()
      );
      if (matchedTier) {
        setTargetTierId(matchedTier.id);
      }
      notify(
        `Loaded ${performers.length} models from "${listName}". Review and click Import.`,
        'success'
      );
    } finally {
      setFetchingCbexList(false);
    }
  };

  const handleVerifyBulk = async () => {
    if (parsed.candidates.length === 0 || verifyingBulk) return;
    const targetUsernames = Array.from(
      new Set(
        parsed.candidates
          .filter((c) => {
            const lower = c.username.toLowerCase();
            if (duplicatePolicy === 'skip' && (c.isDuplicate || trashedUsernameSet.has(lower))) {
              return false;
            }
            return true;
          })
          .map((c) => c.username)
      )
    );

    if (targetUsernames.length === 0) {
      setVerifiedSignature(candidatesSignature);
      notify('All listed models already exist in your workspace.', 'info');
      return;
    }

    setVerifyingBulk(true);
    try {
      const results = await desktopBridge.verifyImportUsernames(targetUsernames);
      const nextVerifyMap: Record<string, ImportVerificationResult> = {};
      const nextSelectedMap: Record<string, boolean> = {};
      let foundCount = 0;
      let missingCount = 0;
      let unavailableCount = 0;

      for (const item of results) {
        const key = item.username.toLowerCase();
        nextVerifyMap[key] = item;
        if (item.status === 'not_found') {
          nextSelectedMap[key] = false;
          missingCount += 1;
        } else {
          nextSelectedMap[key] = true;
          if (item.status === 'unverified') unavailableCount += 1;
          else foundCount += 1;
        }
      }

      setVerificationByUser(nextVerifyMap);
      setRowSelectedByUser(nextSelectedMap);
      setVerifiedSignature(candidatesSignature);

      if (missingCount > 0) {
        notify(
          `Verified ${foundCount} model(s). ${missingCount} not found and unchecked for review.`,
          'warning'
        );
      } else if (unavailableCount > 0) {
        notify(
          `Verified ${foundCount} model(s); ${unavailableCount} could not be checked right now.`,
          'info'
        );
      } else {
        notify(
          `All ${foundCount} model(s) verified on Chaturbate. Click Confirm & Import to add.`,
          'success'
        );
      }
    } finally {
      setVerifyingBulk(false);
    }
  };

  const handleCommitBulk = () => {
    if (!isVerifiedForInput) {
      void handleVerifyBulk();
      return;
    }
    if (importableSelectedCandidates.length === 0) {
      notify('No models selected to import.', 'warning');
      return;
    }
    const res = addModelsFromImport(
      importableSelectedCandidates,
      targetTierId,
      duplicatePolicy
    );
    notify(
      `Imported ${res.added} new${res.updated ? `, updated ${res.updated}` : ''}${res.skipped ? `, skipped ${res.skipped}` : ''}.`,
      'success'
    );
    setRawText('');
    setCbexListUrl('');
    setFetchedListInfo(null);
    setVerifiedSignature(null);
    setVerificationByUser({});
    setRowSelectedByUser({});
    onClose();
  };

  const submitSingleModel = (keepOpen: boolean) => {
    setSingleError('');
    setTrashedMatchId(null);
    const cleanUser = sanitizeUsername(singleInput);
    const resolvedOriginalLink =
      singleOriginalLink.trim() ||
      (isLikelyUrl(singleInput.trim())
        ? normalizeExternalUrl(singleInput.trim())
        : buildOriginalProfileUrl(cleanUser));

    const result = addSingleModel({
      rawUsernameOrUrl: singleInput,
      displayName: singleDisplayName,
      originalLink: resolvedOriginalLink,
      tierId: singleTierId,
      notes: singleNotes,
      tags: singleTags,
      cbexplorerAdded: singleCbexplorer,
    });
    if (!result.ok) {
      setSingleError(result.error ?? 'Failed to add model.');
      if (result.trashedModelId) {
        setTrashedMatchId(result.trashedModelId);
      }
      return;
    }
    notify(`Added "${result.model?.username}" to workspace.`, 'success');
    setSingleInput('');
    setSingleDisplayName('');
    setSingleOriginalLink('');
    setSingleOriginalLinkTouched(false);
    setSingleNotes('');
    setSingleTags([]);
    setSingleCbexplorer(false);
    if (!keepOpen) {
      onClose();
    }
  };

  const handleCommitSingle = (e: React.FormEvent) => {
    e.preventDefault();
    submitSingleModel(false);
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Import & Enrich Models"
      subtitle="Ingest CSVs, paste URLs or username lists, sanitize handles with regex, and auto-build enrichment links."
      maxWidthClass="max-w-4xl"
      footer={
        tab === 'bulk' ? (
          <>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300"
            >
              Cancel
            </button>
            {isVerifiedForInput && (
              <button
                type="button"
                onClick={() => void handleVerifyBulk()}
                disabled={verifyingBulk || parsed.candidates.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 disabled:opacity-40 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${verifyingBulk ? 'animate-spin' : ''}`} />
                Re-Verify
              </button>
            )}
            <button
              type="button"
              onClick={handleCommitBulk}
              disabled={
                verifyingBulk ||
                parsed.candidates.length === 0 ||
                (isVerifiedForInput && importableSelectedCandidates.length === 0)
              }
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-40 transition-colors ${
                isVerifiedForInput
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-indigo-600 hover:bg-indigo-500'
              }`}
            >
              {verifyingBulk ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Verifying Models...
                </>
              ) : isVerifiedForInput ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Confirm &amp; Import {importableSelectedCandidates.length} Model(s)
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Verify {duplicatePolicy === 'skip' ? freshCount : parsed.candidates.length}{' '}
                  Model(s) Before Adding
                </>
              )}
            </button>
          </>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Tabs */}
        <SlidingPillTrack
          activeKey={tab}
          className="flex items-center gap-2 p-1 rounded-xl bg-black/40 border border-white/[0.08] w-fit"
          pillClassName="rounded-lg bg-indigo-500/25 border border-indigo-500/40 shadow-sm"
        >
          <button
            type="button"
            data-pill-active={tab === 'bulk' ? 'true' : undefined}
            onClick={() => setTab('bulk')}
            className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-transparent transition-colors ${
              tab === 'bulk'
                ? 'text-indigo-200'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Quick Multi-Add / CSV
          </button>
          <button
            type="button"
            data-pill-active={tab === 'single' ? 'true' : undefined}
            onClick={() => setTab('single')}
            className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-transparent transition-colors ${
              tab === 'single'
                ? 'text-indigo-200'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Single Model
          </button>
        </SlidingPillTrack>

        {tab === 'bulk' ? (
          <div className="space-y-4">
            {/* Import Direct from CBExplorer Watchlist URL */}
            <div className="p-3 rounded-xl bg-indigo-500/[0.07] border border-indigo-500/25 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-200">
                  <Link2 className="w-3.5 h-3.5 text-indigo-300" />
                  Pull directly from a CBExplorer Watchlist Link
                </span>
                {fetchedListInfo && (
                  <span className="text-[11px] font-medium text-emerald-300">
                    Loaded &ldquo;{fetchedListInfo.name}&rdquo; ({fetchedListInfo.count})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={cbexListUrl}
                  onChange={(e) => setCbexListUrl(e.target.value)}
                  placeholder="https://cbexplorer.com/lists/ArchiveBate-..."
                  className="studio-input text-xs font-mono flex-1"
                />
                <button
                  type="button"
                  onClick={() => void handleFetchCbexplorerList()}
                  disabled={fetchingCbexList || !cbexListUrl.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-45 shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${fetchingCbexList ? 'animate-spin' : ''}`}
                  />
                  {fetchingCbexList ? 'Loading...' : 'Load List'}
                </button>
              </div>
            </div>

            {/* Action Buttons + Drag-and-Drop Zone */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 border border-white/10"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                  Load CSV / TXT File...
                </button>
                <button
                  type="button"
                  onClick={handlePasteClipboard}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 border border-white/10"
                >
                  <ClipboardPaste className="w-3.5 h-3.5 text-indigo-300" />
                  Paste Clipboard
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRawText(
                      'seduza_hyun, @luna_vibe, https://www.cbhours.com/user/neon_kairo.html, aria_solstice'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-indigo-200 bg-white/[0.03] border border-white/[0.07]"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  Insert Sample List
                </button>
              </div>

              {rawText && (
                <button
                  type="button"
                  onClick={() => setRawText('')}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Clear Input
                </button>
              )}
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={handleFileDrop}
              className={`rounded-xl border transition-colors ${
                isDraggingFile
                  ? 'border-indigo-400 bg-indigo-500/10'
                  : 'border-white/10 bg-[#0B0D14]'
              }`}
            >
              <textarea
                rows={6}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData?.getData('text')?.trim() || '';
                  if (pasted && !pasted.includes('\n') && extractCbexplorerListId(pasted)) {
                    e.preventDefault();
                    setCbexListUrl(pasted);
                    void handleFetchCbexplorerList(pasted);
                  }
                }}
                placeholder={
                  'Paste comma-separated usernames, URLs, or drop a .csv/.txt file...\n\nQuick List Example:\nusername1, username2, username3, username4\n\nOr one per line / Profile URLs / Optional CSV:\nhttps://chaturbate.com/username1/\n@username2'
                }
                className="w-full bg-transparent px-3.5 py-3 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none resize-y"
              />
            </div>

            {/* Import Options */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-black/30 border border-white/[0.07]">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Default Tier for Imported Models
                </label>
                <select
                  value={targetTierId}
                  onChange={(e) => setTargetTierId(e.target.value)}
                  className="studio-input text-xs !px-2.5 !py-1.5 cursor-pointer"
                >
                  <option value="inbox">{data.inbox.name} (Default)</option>
                  {sortedTiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Duplicate Username Handling ({duplicateCount} detected)
                </label>
                <select
                  value={duplicatePolicy}
                  onChange={(e) =>
                    setDuplicatePolicy(e.target.value as DuplicatePolicy)
                  }
                  className="studio-input text-xs !px-2.5 !py-1.5 cursor-pointer"
                >
                  <option value="skip">Skip existing models</option>
                  <option value="update">Merge links, notes & tags into existing</option>
                </select>
              </div>
            </div>

            {/* Warnings */}
            {parsed.warnings.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Parser Notices
                </div>
                {parsed.warnings.slice(0, 4).map((w, idx) => (
                  <div key={idx} className="text-[11px] text-amber-200/80">
                    • {w}
                  </div>
                ))}
              </div>
            )}

            {/* Verification Result Notices (Not Found / Unverified) */}
            {isVerifiedForInput && notFoundUsernames.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-rose-100">
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      {notFoundUsernames.length} model(s) not found on Chaturbate (unchecked by default)
                    </span>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-rose-200/90 break-words">
                  Not found: {notFoundUsernames.map((u) => `@${u}`).join(', ')}
                </div>
              </div>
            )}

            {isVerifiedForInput && unverifiedUsernames.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                Could not reach verification API for {unverifiedUsernames.length} username(s) ({unverifiedUsernames.map((u) => `@${u}`).join(', ')}). Checkboxes remain editable below.
              </div>
            )}

            {/* Live Regex Sanitizer Preview Table */}
            {parsed.candidates.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    Sanitizer & URL Preview ({parsed.candidates.length} parsed ·{' '}
                    <span className="text-emerald-400">{freshCount} new</span>
                    {(duplicateCount + trashedMatchCount) > 0 && (
                      <>
                        {' '}
                        ·{' '}
                        <span className="text-amber-300">
                          {duplicateCount + trashedMatchCount} existing
                        </span>
                      </>
                    )}
                    )
                  </span>
                </div>

                <div className="max-h-56 overflow-auto rounded-xl border border-white/[0.08] bg-[#0B0D14]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#121622] border-b border-white/[0.08] text-[10px] uppercase text-slate-400">
                      <tr>
                        <th className="px-3 py-2 w-8">Include</th>
                        <th className="px-3 py-2">Sanitized Username</th>
                        <th className="px-3 py-2">Original Link</th>
                        <th className="px-3 py-2">Auto-Generated Links</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {parsed.candidates.map((cand) => {
                        const gen = buildModelUrls(
                          cand.username,
                          data.settings.urlTemplates
                        );
                        const lower = cand.username.toLowerCase();
                        const verifyRes = verificationByUser[lower];
                        const isBlockedBySkip =
                          duplicatePolicy === 'skip' &&
                          (cand.isDuplicate || trashedUsernameSet.has(lower));
                        const isChecked =
                          !isBlockedBySkip && rowSelectedByUser[lower] !== false;
                        return (
                          <tr key={cand.tempId} className="hover:bg-white/[0.02]">
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={isBlockedBySkip}
                                onChange={(e) =>
                                  setRowSelectedByUser((prev) => ({
                                    ...prev,
                                    [lower]: e.target.checked,
                                  }))
                                }
                                className="rounded border-white/20 bg-black/40 accent-indigo-500 disabled:opacity-40"
                              />
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-indigo-300">
                              {cand.username}
                              {cand.displayName && (
                                <div className="font-sans text-[10px] font-normal text-slate-400">
                                  {cand.displayName}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 text-[11px] text-slate-400 truncate max-w-[180px]">
                              {cand.originalLink || '—'}
                            </td>
                            <td className="px-3 py-2 text-[10px] font-mono text-slate-500 truncate max-w-[200px]">
                              {gen.cbhours}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {cand.isDuplicate ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  Exists
                                </span>
                              ) : trashedUsernameSet.has(lower) ? (
                                <span className="px-2 py-0.5 rounded-full text-[10px] bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                  In Bin
                                </span>
                              ) : verifyRes?.status === 'verified_live' ? (
                                <span
                                  key={`v-${lower}-live`}
                                  className="animate-badge-bump inline-block px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold"
                                >
                                  Verified · Live
                                </span>
                              ) : verifyRes?.status === 'verified_offline' ? (
                                <span
                                  key={`v-${lower}-off`}
                                  className="animate-badge-bump inline-block px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
                                >
                                  Verified · Offline
                                </span>
                              ) : verifyRes?.status === 'not_found' ? (
                                <span
                                  key={`v-${lower}-404`}
                                  title={verifyRes.error || 'Account not found on Chaturbate'}
                                  className="animate-badge-bump inline-block px-2 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-200 border border-rose-400/45 font-semibold"
                                >
                                  Not Found
                                </span>
                              ) : verifyRes?.status === 'unverified' ? (
                                <span
                                  key={`v-${lower}-unv`}
                                  title={verifyRes.error || 'Verification unavailable'}
                                  className="animate-badge-bump inline-block px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/30"
                                >
                                  Unverified
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-500/15 text-slate-300 border border-slate-500/30">
                                  Pending Verify
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleCommitSingle} className="space-y-4">
            {singleError && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200 flex flex-wrap items-center justify-between gap-2">
                <span>{singleError}</span>
                {trashedMatchId && (
                  <button
                    type="button"
                    onClick={() => {
                      restoreFromTrash([trashedMatchId]);
                      setSingleError('');
                      setTrashedMatchId(null);
                      setSingleInput('');
                      setSingleDisplayName('');
                      setSingleOriginalLink('');
                      setSingleOriginalLinkTouched(false);
                      setSingleNotes('');
                      setSingleTags([]);
                      setSingleCbexplorer(false);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 font-semibold"
                  >
                    Restore from Recycling Bin
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Username or Profile URL *
                </label>
                <input
                  type="text"
                  value={singleInput}
                  onChange={(e) => handleSingleInputChange(e.target.value)}
                  placeholder="seduza_hyun or https://chaturbate.com/seduza_hyun/"
                  className="studio-input text-xs"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Display Name (optional)
                </label>
                <input
                  type="text"
                  value={singleDisplayName}
                  onChange={(e) => setSingleDisplayName(e.target.value)}
                  placeholder="Friendly name"
                  className="studio-input text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Original Link (autofilled)
                </label>
                <input
                  type="text"
                  value={singleOriginalLink}
                  onChange={(e) => handleSingleOriginalLinkChange(e.target.value)}
                  placeholder={singleSanitized ? buildOriginalProfileUrl(singleSanitized) : "https://chaturbate.com/..."}
                  className="studio-input text-xs"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Initial Tier
                </label>
                <select
                  value={singleTierId}
                  onChange={(e) => setSingleTierId(e.target.value)}
                  className="studio-input text-xs cursor-pointer"
                >
                  <option value="inbox">{data.inbox.name}</option>
                  {sortedTiers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {singleUrls && (
              <div className="p-3 rounded-xl bg-black/35 border border-white/[0.07] space-y-1 text-[11px] font-mono text-slate-400">
                <div className="text-indigo-300 font-semibold">
                  Clean Username: {singleSanitized}
                </div>
                <div>Original Profile: {singleOriginalLink.trim() || buildOriginalProfileUrl(singleSanitized)}</div>
                <div>CBHours: {singleUrls.cbhours}</div>
                <div>CBExplorer: {singleUrls.cbexplorer}</div>
                <div>ArchiveBate: {singleUrls.archivebate}</div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Tags
              </label>
              <TagInput
                tags={singleTags}
                onChange={setSingleTags}
                suggestions={allKnownTags}
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-400 mb-1">
                Activity Notes
              </label>
              <textarea
                rows={3}
                value={singleNotes}
                onChange={(e) => setSingleNotes(e.target.value)}
                placeholder="Streaming hours, quality, notes..."
                className="studio-input text-xs"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={singleCbexplorer}
                onChange={(e) => setSingleCbexplorer(e.target.checked)}
                className="rounded border-white/20 bg-black/40 text-emerald-500"
              />
              Already added to CBExplorer Watchlist
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => submitSingleModel(true)}
                disabled={!singleSanitized}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-slate-100 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add &amp; Add Another
              </button>
              <button
                type="submit"
                disabled={!singleSanitized}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add &amp; Close
              </button>
            </div>
          </form>
        )}
      </div>
    </ModalShell>
  );
};
