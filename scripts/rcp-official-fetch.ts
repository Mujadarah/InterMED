import { failPilot } from './rcp-pilot-error.ts';

const FETCH_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const OFFICIAL_HOSTS: readonly string[] = [
  'nomenclator.anm.ro',
  'www.anm.ro',
  'www.ema.europa.eu',
  'spor.ema.europa.eu',
];

export function validateOfficialTransferUrl(
  rawUrl: string,
  expectedSha256?: string,
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    failPilot('invalid-source-url', 'Source URL is not parseable');
  }
  if (url.username || url.password) {
    failPilot('invalid-source-url', 'Credentialed source URLs are forbidden');
  }
  const host = url.hostname.toLowerCase();
  if (!OFFICIAL_HOSTS.includes(host)) {
    failPilot(
      'invalid-source-url',
      'Source host is outside the approved official pilot boundary',
    );
  }
  if (url.protocol === 'http:') {
    if (host !== 'www.anm.ro') {
      failPilot(
        'invalid-source-url',
        'Plain HTTP is only accepted for legacy official ANMDMR document links',
      );
    }
    if (expectedSha256 === undefined) {
      failPilot(
        'invalid-source-url',
        'Legacy plain HTTP requires an independently trusted SHA-256',
      );
    }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    failPilot(
      'invalid-source-url',
      'Only HTTP(S) official source URLs are accepted',
    );
  }
  return url;
}

function isRedirectStatus(status: number): boolean {
  return (
    status === 301 ||
    status === 302 ||
    status === 303 ||
    status === 307 ||
    status === 308
  );
}

export async function fetchWithValidatedRedirects(
  initialUrl: string,
  expectedSha256?: string,
): Promise<Response> {
  const validatedInitialUrl = validateOfficialTransferUrl(
    initialUrl,
    expectedSha256,
  );
  const initialHost = validatedInitialUrl.hostname.toLowerCase();
  // Keep network access inside this explicit allowlist branch as defense in depth.
  if (OFFICIAL_HOSTS.includes(initialHost)) {
    let currentUrl = validatedInitialUrl;
    for (let redirectCount = 0; ; redirectCount += 1) {
      const response = await fetch(currentUrl, {
        headers: {
          'user-agent':
            'InterMED local RCP evidence pilot/0.1 (bounded private technical assessment)',
          accept:
            'application/pdf,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/html,*/*;q=0.1',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }).catch(() =>
        failPilot('source-fetch-failed', 'Official source fetch failed'),
      );
      if (!isRedirectStatus(response.status)) return response;
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => undefined);
      if (!location) {
        failPilot(
          'invalid-source-url',
          'Redirect response is missing Location',
        );
      }
      if (redirectCount >= MAX_REDIRECTS) {
        failPilot(
          'invalid-source-url',
          'Official source redirect bound exceeded',
        );
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(location, currentUrl).toString();
      } catch {
        failPilot('invalid-source-url', 'Redirect Location is not parseable');
      }
      const validatedNextUrl = validateOfficialTransferUrl(
        nextUrl,
        expectedSha256,
      );
      if (
        currentUrl.protocol === 'https:' &&
        validatedNextUrl.protocol === 'http:'
      ) {
        failPilot(
          'invalid-source-url',
          'HTTPS-to-HTTP redirect downgrades are forbidden',
        );
      }
      if (!OFFICIAL_HOSTS.includes(validatedNextUrl.hostname.toLowerCase())) {
        failPilot(
          'invalid-source-url',
          'Redirect host is outside the approved official pilot boundary',
        );
      }
      currentUrl = validatedNextUrl;
    }
  }
  return failPilot(
    'invalid-source-url',
    'Source host is outside the approved official pilot boundary',
  );
}
