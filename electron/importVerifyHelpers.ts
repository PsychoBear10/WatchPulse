export type ImportVerifyStatus =
  | 'verified_live'
  | 'verified_offline'
  | 'not_found'
  | 'unverified';

export interface ImportVerificationResult {
  username: string;
  status: ImportVerifyStatus;
  roomStatus?: string;
  numViewers?: number;
  error?: string;
}

export function normalizeVerifyUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]/g, '');
}

/**
 * Classifies a Chaturbate `/api/chatvideocontext/<username>/` response into
 * verified_live, verified_offline, not_found, or unverified (rate-limited/blocked/transient).
 */
export function classifyChaturbateVerifyResponse(
  rawUsername: string,
  httpStatus: number,
  jsonBody?: unknown
): ImportVerificationResult {
  const username = normalizeVerifyUsername(rawUsername);
  if (!username) {
    return {
      username: '',
      status: 'not_found',
      error: 'Invalid username.',
    };
  }

  if (httpStatus === 404 || httpStatus === 410) {
    return {
      username,
      status: 'not_found',
      error: `Model not found on Chaturbate (HTTP ${httpStatus}).`,
    };
  }

  if (httpStatus >= 200 && httpStatus < 300 && jsonBody && typeof jsonBody === 'object') {
    const obj = jsonBody as {
      detail?: unknown;
      hls_source?: unknown;
      room_status?: unknown;
      num_viewers?: unknown;
      broadcaster_username?: unknown;
    };

    if (
      typeof obj.detail === 'string' &&
      /not\s+found|does\s+not\s+exist|deleted|banned/i.test(obj.detail)
    ) {
      return {
        username,
        status: 'not_found',
        error: obj.detail,
      };
    }

    const roomStatus =
      typeof obj.room_status === 'string' ? obj.room_status.trim().toLowerCase() : '';
    const hasHls = typeof obj.hls_source === 'string' && obj.hls_source.trim().length > 0;
    const numViewers =
      typeof obj.num_viewers === 'number' && Number.isFinite(obj.num_viewers)
        ? obj.num_viewers
        : undefined;

    if (hasHls || roomStatus === 'public') {
      return {
        username,
        status: 'verified_live',
        roomStatus: roomStatus || 'public',
        numViewers,
      };
    }

    if (roomStatus || typeof obj.broadcaster_username === 'string') {
      return {
        username,
        status: 'verified_offline',
        roomStatus: roomStatus || 'offline',
        numViewers,
      };
    }
  }

  return {
    username,
    status: 'unverified',
    error: httpStatus > 0 ? `Verification unavailable (HTTP ${httpStatus}).` : 'Network unreachable.',
  };
}
