import Papa from 'papaparse';
import { ImportCandidate, ModelRecord } from '../types/models';
import { buildOriginalProfileUrl, isLikelyUrl, normalizeExternalUrl, sanitizeUsername } from './sanitizer';

export interface ImportParseResult {
  candidates: ImportCandidate[];
  warnings: string[];
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const EXACT_USERNAME_HEADERS = new Set([
  'username',
  'user',
  'handle',
  'account',
]);

const NAME_HEADERS = new Set([
  'modelname',
  'model',
  'username',
  'user',
  'handle',
  'name',
  'performer',
  'account',
]);

function stripCsvEscapePrefix(val: string): string {
  return /^'[=+\-@\t\r]/.test(val) ? val.slice(1) : val;
}

const LINK_HEADERS = new Set([
  'originallink',
  'originalurl',
  'link',
  'url',
  'profilelink',
  'profileurl',
  'source',
  'sourcelink',
]);

const TIER_HEADERS = new Set(['tier', 'tiername', 'priority', 'category', 'level']);
const NOTES_HEADERS = new Set(['notes', 'note', 'activitynotes', 'comments']);
const TAGS_HEADERS = new Set(['tags', 'tag', 'niches', 'labels']);
const THUMB_HEADERS = new Set(['thumbnail', 'image', 'avatar', 'thumb', 'imageurl']);
const CBEXP_HEADERS = new Set([
  'cbexploreradded',
  'cbexplorerwatchlist',
  'cbexplorer',
  'watchlisted',
]);

function parseBooleanCell(val: string | undefined): boolean {
  if (!val) return false;
  const norm = val.trim().toLowerCase();
  return norm === 'true' || norm === 'yes' || norm === '1' || norm === 'added' || norm === 'y';
}

function parseTagsCell(val: string | undefined): string[] {
  if (!val) return [];
  return val
    .split(/[;|,]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function parseImportInput(
  rawText: string,
  existingModels: ModelRecord[] = []
): ImportParseResult {
  const warnings: string[] = [];
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { candidates: [], warnings };
  }

  const existingByUsername = new Map<string, ModelRecord>();
  for (const m of existingModels) {
    existingByUsername.set(m.username.toLowerCase(), m);
  }

  const parsed = Papa.parse<string[]>(trimmed, {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', '\t', ';', '|'],
  });

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors.slice(0, 3)) {
      warnings.push(`Row ${(err.row ?? 0) + 1}: ${err.message}`);
    }
  }

  const rows = parsed.data
    .map((row) => row.map((cell) => (typeof cell === 'string' ? cell.trim() : '')))
    .filter((row) => row.some((cell) => cell.length > 0));

  if (rows.length === 0) {
    return { candidates: [], warnings };
  }

  // Detect if the first row is a header row (prefer explicit Username/Handle column over Model Name)
  const firstRowNormalized = rows[0].map(normalizeHeader);
  const exactUsernameIdx = firstRowNormalized.findIndex((h) => EXACT_USERNAME_HEADERS.has(h));
  const fallbackNameIdx = firstRowNormalized.findIndex((h) => NAME_HEADERS.has(h));
  const nameColIdx = exactUsernameIdx !== -1 ? exactUsernameIdx : fallbackNameIdx;
  const displayNameColIdx =
    fallbackNameIdx !== -1 && fallbackNameIdx !== nameColIdx ? fallbackNameIdx : -1;
  const linkColIdx = firstRowNormalized.findIndex((h) => LINK_HEADERS.has(h));
  const tierColIdx = firstRowNormalized.findIndex((h) => TIER_HEADERS.has(h));
  const notesColIdx = firstRowNormalized.findIndex((h) => NOTES_HEADERS.has(h));
  const tagsColIdx = firstRowNormalized.findIndex((h) => TAGS_HEADERS.has(h));
  const thumbColIdx = firstRowNormalized.findIndex((h) => THUMB_HEADERS.has(h));
  const cbexpColIdx = firstRowNormalized.findIndex((h) => CBEXP_HEADERS.has(h));

  const hasHeader =
    rows.length > 1 &&
    (nameColIdx !== -1 ||
      linkColIdx !== -1 ||
      tierColIdx !== -1 ||
      notesColIdx !== -1 ||
      tagsColIdx !== -1 ||
      thumbColIdx !== -1 ||
      cbexpColIdx !== -1);

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const seenInBatch = new Set<string>();
  const candidates: ImportCandidate[] = [];

  const pushCandidate = (
    rawNameInput: string,
    rawLinkInput: string,
    rowIndex: number,
    row: string[],
    explicitDisplayName?: string
  ) => {
    const rawName = stripCsvEscapePrefix(rawNameInput);
    const rawLink = stripCsvEscapePrefix(rawLinkInput);
    const rawOriginalCandidate =
      rawLink && isLikelyUrl(rawLink)
        ? normalizeExternalUrl(rawLink)
        : rawName && isLikelyUrl(rawName)
          ? normalizeExternalUrl(rawName)
          : '';

    const usernameFromLink = rawOriginalCandidate
      ? sanitizeUsername(rawOriginalCandidate)
      : rawLink
        ? sanitizeUsername(rawLink)
        : '';
    const usernameFromName = rawName ? sanitizeUsername(rawName) : '';
    const username = usernameFromLink || usernameFromName;

    if (!username) {
      warnings.push(
        `Skipped row ${rowIndex + (hasHeader ? 2 : 1)}: could not isolate username.`
      );
      return;
    }

    const originalLink = rawOriginalCandidate || buildOriginalProfileUrl(username);

    if (seenInBatch.has(username)) {
      warnings.push(`Skipped duplicate in import batch: "${username}"`);
      return;
    }
    seenInBatch.add(username);

    const cleanExplicitDisplay = explicitDisplayName
      ? stripCsvEscapePrefix(explicitDisplayName).trim()
      : '';
    const cleanDisplayName =
      cleanExplicitDisplay && cleanExplicitDisplay.toLowerCase() !== username
        ? cleanExplicitDisplay
        : rawName &&
            !isLikelyUrl(rawName) &&
            sanitizeUsername(rawName) !== rawName.trim()
          ? rawName.replace(/^@+/, '').trim()
          : '';

    const existing = existingByUsername.get(username);
    const rawThumb =
      hasHeader && thumbColIdx !== -1 ? stripCsvEscapePrefix(row[thumbColIdx] ?? '') : undefined;

    candidates.push({
      tempId: `imp_${rowIndex}_${username}`,
      rawInput: [rawName, rawLink].filter(Boolean).join(' | '),
      username,
      displayName: cleanDisplayName,
      originalLink,
      tierHint:
        hasHeader && tierColIdx !== -1 ? stripCsvEscapePrefix(row[tierColIdx] ?? '') : undefined,
      notes:
        hasHeader && notesColIdx !== -1 ? stripCsvEscapePrefix(row[notesColIdx] ?? '') : undefined,
      tags:
        hasHeader && tagsColIdx !== -1
          ? parseTagsCell(stripCsvEscapePrefix(row[tagsColIdx] ?? ''))
          : [],
      cbexplorerAdded:
        hasHeader && cbexpColIdx !== -1
          ? parseBooleanCell(row[cbexpColIdx])
          : false,
      thumbnail:
        rawThumb && (isLikelyUrl(rawThumb) || rawThumb.startsWith('local-media://'))
          ? rawThumb
          : undefined,
      isDuplicate: Boolean(existing),
      existingModelId: existing?.id,
    });
  };

  dataRows.forEach((row, index) => {
    if (hasHeader) {
      let rawName = nameColIdx !== -1 ? row[nameColIdx] ?? '' : '';
      const rawLink = linkColIdx !== -1 ? row[linkColIdx] ?? '' : '';
      const rawDisplay = displayNameColIdx !== -1 ? row[displayNameColIdx] ?? '' : undefined;
      if (!rawName && !rawLink) {
        rawName = row[0] ?? '';
      }
      pushCandidate(rawName, rawLink, index, row, rawDisplay);
      return;
    }

    if (row.length === 1) {
      const cell = row[0] ?? '';
      const tokens = cell.split(/\s+/).filter(Boolean);
      if (
        tokens.length >= 2 &&
        tokens.every((t) => t.startsWith('@') || isLikelyUrl(t))
      ) {
        for (const tok of tokens) {
          if (isLikelyUrl(tok)) {
            pushCandidate('', tok, index, [tok]);
          } else {
            pushCandidate(tok, '', index, [tok]);
          }
        }
        return;
      }
      if (isLikelyUrl(cell)) {
        pushCandidate('', cell, index, row);
      } else {
        pushCandidate(cell, '', index, row);
      }
      return;
    }

    const nonEmptyCells = row.filter((c) => c.length > 0);
    const urlCells = nonEmptyCells.filter((c) => isLikelyUrl(c));
    const nonUrlCells = nonEmptyCells.filter((c) => !isLikelyUrl(c));

    // Standard 2-column headerless CSV row: [displayNameOrHandle, url] for ONE model
    if (nonEmptyCells.length === 2 && urlCells.length === 1 && nonUrlCells.length === 1) {
      const candidateName = nonUrlCells[0];
      const candidateUrl = urlCells[0];
      const nameClean = sanitizeUsername(candidateName);
      const urlClean = sanitizeUsername(candidateUrl);
      if (/\s/.test(candidateName) || !nameClean || nameClean === urlClean) {
        pushCandidate(candidateName, candidateUrl, index, row);
        return;
      }
    }

    // Multiple handles and/or multiple URLs on the same row (e.g. username1, username2, url3)
    const allCellsCompactOrUrl =
      nonEmptyCells.length >= 2 &&
      nonEmptyCells.every((c) => isLikelyUrl(c) || !/\s/.test(c));

    if (allCellsCompactOrUrl) {
      for (const cell of nonEmptyCells) {
        if (isLikelyUrl(cell)) {
          pushCandidate('', cell, index, [cell]);
        } else {
          pushCandidate(cell, '', index, [cell]);
        }
      }
      return;
    }

    const urlCell = urlCells[0] ?? '';
    const nameCell = nonUrlCells[0] ?? '';
    if (urlCell) {
      pushCandidate(nameCell, urlCell, index, row);
    } else {
      pushCandidate(row[0] ?? '', row[1] && isLikelyUrl(row[1]) ? row[1] : '', index, row);
    }
  });

  return { candidates, warnings };
}
