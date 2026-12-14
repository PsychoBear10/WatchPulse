export function isCbexplorerHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === 'cbexplorer.com' || host.endsWith('.cbexplorer.com');
  } catch {
    return false;
  }
}

export function buildCleanChromiumUserAgent(chromeVersion?: string): string {
  const ver = (chromeVersion || '').trim() || '132.0.6834.210';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`;
}

export function isCloudflareChallengeResponse(
  status: number,
  headers: { get?: (name: string) => string | null } | Record<string, string | undefined>,
  bodySnippet = ''
): boolean {
  if (status !== 403 && status !== 503) return false;
  let cfMitigated = '';
  if (headers && typeof (headers as { get?: unknown }).get === 'function') {
    cfMitigated = ((headers as { get: (n: string) => string | null }).get('cf-mitigated') || '').toLowerCase();
  } else if (headers && typeof headers === 'object') {
    const rec = headers as Record<string, string | undefined>;
    cfMitigated = (rec['cf-mitigated'] || rec['CF-Mitigated'] || '').toLowerCase();
  }
  if (cfMitigated.includes('challenge')) {
    return true;
  }
  const snippetLower = bodySnippet.toLowerCase();
  return (
    snippetLower.includes('<title>just a moment') ||
    snippetLower.includes('_cf_chl_opt') ||
    snippetLower.includes('cf-browser-verification')
  );
}

export function shouldHaltBatchOnCbexplorerError(
  status: number,
  cfChallenge?: boolean
): boolean {
  return Boolean(cfChallenge) || status === 403 || status === 429;
}
