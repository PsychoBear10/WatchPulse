import { ModelUrls, UrlTemplates } from '../types/models';

const FALLBACK_TEMPLATES: UrlTemplates = {
  cbhours: 'https://www.cbhours.com/user/{username}.html',
  cbexplorer: 'https://cbexplorer.com/{username}',
  archivebate: 'https://archivebate.com/profile/{username}',
  livePreview:
    'https://chaturbate.com/embed/{username}/?embed_video_only=1&disable_sound=1&hide_logo=1&bgcolor=black',
};

const ROUTE_PREFIX_SEGMENTS = new Set([
  'user',
  'users',
  'profile',
  'profiles',
  'model',
  'models',
  'u',
  'p',
  'b',
  'room',
  'rooms',
  'cam',
  'cams',
  'broadcaster',
  'broadcasters',
  'performer',
  'performers',
  'embed',
  'fullvideo',
  'lists',
  'in',
]);

const DOMAIN_LIKE_REGEX =
  /^(?:(?:https?:\/\/|\/\/)(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#:]|$)|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/)/i;

function safeDecodeComponent(seg: string): string {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

/**
 * Extracts `src` if the user pasted an HTML `<iframe src="..."></iframe>` embed snippet.
 */
export function extractIframeSrc(rawInput: string): string {
  const trimmed = String(rawInput || '').trim();
  if (!/<iframe\b/i.test(trimmed)) return trimmed;
  const match =
    trimmed.match(/\bsrc\s*=\s*["']([^"']+)["']/i) ||
    trimmed.match(/\bsrc\s*=\s*([^\s>]+)/i);
  return match && match[1] ? match[1].trim() : trimmed;
}

/**
 * Recognizes mega.nz / mega.co.nz share & embed URLs (including legacy `#!ID!KEY` fragments)
 * and normalizes them into `https://mega.nz/embed/<ID>#<KEY>`, preserving decryption keys intact.
 */
export function normalizeMegaEmbedUrl(rawInput: string): string | null {
  const extracted = extractIframeSrc(rawInput);
  if (!extracted) return null;
  let candidate = extracted.trim();
  if (/^\/\//.test(candidate)) {
    candidate = `https:${candidate}`;
  } else if (/^(?:www\.)?mega\.(?:nz|co\.nz)\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'mega.nz' && !host.endsWith('.mega.nz') && host !== 'mega.co.nz' && !host.endsWith('.mega.co.nz')) {
      return null;
    }

    const hash = parsed.hash || '';
    // Legacy format: https://mega.nz/#!<ID>!<KEY>
    if (hash.startsWith('#!')) {
      const legacyParts = hash.slice(2).split('!');
      if (legacyParts[0]) {
        const id = legacyParts[0].trim();
        const key = legacyParts[1] ? `#${legacyParts[1].trim()}` : '';
        return `https://mega.nz/embed/${id}${key}`;
      }
    }

    // Modern format: /file/<ID>#<KEY> or /embed/<ID>#<KEY> (or /file/<ID>/<KEY>)
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length >= 2) {
      const kind = segments[0].toLowerCase();
      const id = segments[1].trim();
      if ((kind === 'file' || kind === 'embed') && id) {
        const cleanHash = hash || (segments[2] ? `#${segments[2].trim()}` : '');
        return `https://mega.nz/embed/${id}${cleanHash}`;
      }
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

export function isMegaVodUrl(rawInput: string): boolean {
  return normalizeMegaEmbedUrl(rawInput) !== null;
}

export function isLikelyUrl(input: string): boolean {
  const extracted = extractIframeSrc(input);
  const trimmed = extracted.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (normalizeMegaEmbedUrl(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const p = new URL(trimmed);
      return p.protocol === 'http:' || p.protocol === 'https:';
    } catch {
      return false;
    }
  }
  return DOMAIN_LIKE_REGEX.test(trimmed);
}

export function normalizeExternalUrl(input: string): string {
  const mega = normalizeMegaEmbedUrl(input);
  if (mega) return mega;
  const trimmed = extractIframeSrc(input).trim();
  if (!trimmed || /\s/.test(trimmed)) return '';
  if (/^(?:javascript|vbscript|data|file):/i.test(trimmed)) return '';
  const candidate = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^\/\//.test(trimmed)
      ? `https:${trimmed}`
      : DOMAIN_LIKE_REGEX.test(trimmed)
        ? `https://${trimmed}`
        : '';
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Strips surrounding Windows Explorer "Copy as path" quotes and normalizes file:/// URIs.
 */
export function cleanExternalVodInput(rawInput: string): string {
  let trimmed = String(rawInput || '').trim();
  if (/<iframe\b/i.test(trimmed)) {
    trimmed = extractIframeSrc(trimmed);
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  const mega = normalizeMegaEmbedUrl(trimmed);
  if (mega) return mega;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      let fsPath = decodeURIComponent(parsed.pathname);
      const isWinDrive = /^\/[a-zA-Z]:/.test(fsPath);
      if (isWinDrive) {
        fsPath = fsPath.slice(1);
      }
      const isUnc = Boolean(parsed.host && parsed.host.toLowerCase() !== 'localhost');
      if (isUnc) {
        fsPath = `\\\\${parsed.host}${fsPath}`;
      }
      return isWinDrive || isUnc ? fsPath.replace(/\//g, '\\') : fsPath;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function isLocalVodPath(rawInput: string): boolean {
  const cleaned = cleanExternalVodInput(rawInput);
  if (!cleaned) return false;
  if (/^https?:\/\//i.test(cleaned)) return false;
  return /^(?:[a-zA-Z]:[\\/]|\\\\|\/(?!\/))/.test(cleaned);
}

/**
 * Extracts and normalizes a clean model username from URLs, platform paths, @handles, or raw strings.
 */
export function sanitizeUsername(rawInput: string): string {
  let value = rawInput.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!value) return '';

  // Remove leading @ handle prefix if present
  value = value.replace(/^@+/, '').trim();

  // If it looks like a URL or domain/path, extract the username segment from URL path.
  // Require an explicit protocol (https?:// or //) or forward slash (/) to treat input as a domain URL.
  const hasExplicitProtocolOrSlash =
    /^https?:\/\//i.test(value) || /^\/\//.test(value) || value.includes('/');

  if (isLikelyUrl(value) && hasExplicitProtocolOrSlash) {
    const normalizedUrl = normalizeExternalUrl(value);
    try {
      const parsed = new URL(normalizedUrl);
      const queryRoom =
        parsed.searchParams.get('room') ||
        parsed.searchParams.get('b') ||
        parsed.searchParams.get('u') ||
        parsed.searchParams.get('user') ||
        parsed.searchParams.get('model');
      const segments = parsed.pathname
        .split('/')
        .map((seg) => safeDecodeComponent(seg).trim())
        .filter(Boolean);

      if (
        segments.length === 1 &&
        ROUTE_PREFIX_SEGMENTS.has(segments[0].toLowerCase())
      ) {
        value = queryRoom ? queryRoom.trim() : '';
      } else if (segments.length > 0) {
        let index = 0;
        while (
          index < segments.length &&
          ROUTE_PREFIX_SEGMENTS.has(segments[index].toLowerCase())
        ) {
          index += 1;
        }
        value =
          index < segments.length
            ? segments[index]
            : queryRoom
              ? queryRoom.trim()
              : '';
      } else {
        value = queryRoom ? queryRoom.trim() : '';
      }
    } catch {
      // Fallback regex extraction if URL constructor rejects malformed strings
      value = value
        .replace(/^(?:https?:\/\/|\/\/)?[^/]+/i, '')
        .replace(/[?#].*$/, '');
    }
  } else if (value.includes('/')) {
    // Handle relative path fragments like "/user/seduza_hyun/" or "profile/seduza_hyun"
    const segments = value
      .replace(/[?#].*$/, '')
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    let index = 0;
    while (
      index < segments.length - 1 &&
      ROUTE_PREFIX_SEGMENTS.has(segments[index].toLowerCase())
    ) {
      index += 1;
    }
    value = segments[index] ?? '';
  }

  // Strip query strings, hash fragments, trailing extensions (.html, .htm, .php), and stray slashes
  value = value
    .replace(/[?#].*$/, '')
    .replace(/\.(html?|php|aspx?)$/i, '')
    .replace(/^[@/\\]+|[/\\]+$/g, '')
    .trim();

  // Replace internal whitespace with underscores and keep valid slug characters.
  // Preserve leading/trailing underscores and hyphens (e.g. "_bamby_baby_").
  value = value
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .replace(/^\.+|\.+$/g, '')
    .toLowerCase();

  return value;
}

function isValidHttpUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function applyUsernameTemplate(template: string, encodedUsername: string): string {
  if (template.includes('{username}')) {
    return template.replace(/\{username\}/g, encodedUsername);
  }
  return `${template.replace(/\/+$/, '')}/${encodedUsername}`;
}

/**
 * Generates the canonical profile URL on Chaturbate for a given model handle.
 */
export function buildOriginalProfileUrl(username: string): string {
  const clean = sanitizeUsername(username) || username.trim().toLowerCase();
  if (!clean) return '';
  return `https://chaturbate.com/${encodeURIComponent(clean)}/`;
}

/**
 * Dynamically builds enriched tracker, watchlist, and archive URLs for a model username.
 */
export function buildModelUrls(
  username: string,
  templates?: Partial<UrlTemplates>
): ModelUrls {
  const clean = sanitizeUsername(username) || username.trim().toLowerCase();
  const encoded = encodeURIComponent(clean);

  const resolveSafe = (candidate: string | undefined, fallback: string) => {
    const raw = applyUsernameTemplate(candidate?.trim() || fallback, encoded);
    return isValidHttpUrl(raw) ? raw : applyUsernameTemplate(fallback, encoded);
  };

  return {
    cbhours: resolveSafe(templates?.cbhours, FALLBACK_TEMPLATES.cbhours),
    cbexplorer: resolveSafe(templates?.cbexplorer, FALLBACK_TEMPLATES.cbexplorer),
    archivebate: resolveSafe(templates?.archivebate, FALLBACK_TEMPLATES.archivebate),
  };
}

export function buildLivePreviewUrl(
  username: string,
  template?: string,
  videoOnly = true,
  muted = true
): string {
  const clean = sanitizeUsername(username) || username.trim().toLowerCase();
  const encoded = encodeURIComponent(clean);
  const candidate = applyUsernameTemplate(
    template?.trim() || FALLBACK_TEMPLATES.livePreview,
    encoded
  );
  const resolved = isValidHttpUrl(candidate)
    ? candidate
    : applyUsernameTemplate(FALLBACK_TEMPLATES.livePreview, encoded);

  try {
    const parsed = new URL(resolved);
    const host = parsed.hostname.toLowerCase();
    const isChaturbateEmbed =
      (host === 'chaturbate.com' || host.endsWith('.chaturbate.com')) &&
      parsed.pathname.toLowerCase().startsWith('/embed/');
    if (isChaturbateEmbed) {
      if (videoOnly) {
        parsed.searchParams.set('embed_video_only', '1');
        parsed.searchParams.set('hide_logo', '1');
      } else {
        parsed.searchParams.delete('embed_video_only');
      }
      if (muted) {
        parsed.searchParams.set('disable_sound', '1');
      } else {
        parsed.searchParams.delete('disable_sound');
      }
      return parsed.toString();
    }
  } catch {
    // keep raw URL when non-standard template is provided
  }

  return resolved;
}
