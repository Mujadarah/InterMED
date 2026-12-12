#!/usr/bin/env node
/**
 * Live-origin security-header and framing-refusal verification for InterMED.
 *
 * Verifies a deployed HTTPS origin against the canonical policy in
 * `apps/web/security-headers.ts`:
 *   1. `/`, `/status`, `/manifest.webmanifest`, and `/sw.js` return HTTP 200
 *      and every header from `buildSecurityHeaders()`, plus
 *      `Cache-Control: no-cache` on `/sw.js`.
 *   2. `/` HTML carries `<meta name="referrer" content="no-referrer">` and
 *      the exact production meta CSP (`metaContentSecurityPolicy`).
 *   3. Referenced JS bundles do not expose `.map` source maps.
 *   4. A Playwright Chromium framing probe (adapted from
 *      `tests/browser/security-headers.spec.ts`) confirms the origin refuses
 *      rendering inside an external `<iframe>`.
 *
 * Usage:
 *   npm run verify:headers -- https://<deployed-origin>
 *   INTERMED_LIVE_ORIGIN=https://<deployed-origin> npm run verify:headers
 *
 * Flags:
 *   --headers-only   Skip the Playwright Chromium framing probe.
 *   --allow-http     Permit `http://127.0.0.1` or `http://localhost` for
 *                    local verification only.
 */
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildSecurityHeaders,
  buildSwSecurityHeaders,
  metaContentSecurityPolicy,
} from '../apps/web/security-headers.ts';

export const VERIFIED_ROUTES = [
  '/',
  '/status',
  '/manifest.webmanifest',
  '/sw.js',
];

function decodeHtmlAttr(value) {
  return value.replaceAll('&#39;', "'").replaceAll('&quot;', '"');
}

/**
 * Validate and normalize the target origin URL.
 * Rejects non-HTTPS origins unless `allowHttpLocalhost` is true and the host
 * is `127.0.0.1` or `localhost`.
 */
export function normalizeOrigin(
  rawOrigin,
  { allowHttpLocalhost = false } = {},
) {
  let parsed;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error(`Invalid origin URL: ${rawOrigin}`);
  }
  const isLocalhost =
    parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (parsed.protocol !== 'https:') {
    if (!(allowHttpLocalhost && parsed.protocol === 'http:' && isLocalhost)) {
      throw new Error(
        `Live verification requires an https:// origin (got ${parsed.protocol}//${parsed.host})`,
      );
    }
  }
  return parsed.origin;
}

/**
 * Verify HTTP headers, meta tags, and source-map absence against an origin.
 */
export async function verifyOriginHeaders(
  rawOrigin,
  { allowHttpLocalhost = false, fetchImpl = fetch } = {},
) {
  const origin = normalizeOrigin(rawOrigin, { allowHttpLocalhost });
  const failures = [];
  const routeResults = [];
  let rootHtml = '';

  for (const path of VERIFIED_ROUTES) {
    const url = `${origin}${path}`;
    const response = await fetchImpl(url, { redirect: 'manual' });
    const expected =
      path === '/sw.js' ? buildSwSecurityHeaders() : buildSecurityHeaders();
    const observed = {};
    const routeFailures = [];

    if (response.status !== 200) {
      routeFailures.push(`expected HTTP 200, got ${response.status}`);
    }

    for (const [name, expectedValue] of Object.entries(expected)) {
      const actualValue = response.headers.get(name);
      observed[name] = actualValue;
      if (actualValue !== expectedValue) {
        routeFailures.push(
          `${name}: expected "${expectedValue}", got ${actualValue === null ? 'missing' : `"${actualValue}"`}`,
        );
      }
    }

    if (path === '/') {
      rootHtml = await response.text();
    }

    routeResults.push({
      path,
      status: response.status,
      ok: routeFailures.length === 0,
      headers: observed,
      failures: routeFailures,
    });
    for (const message of routeFailures) failures.push(`${path}: ${message}`);
  }

  // Verify document-level meta referrer and meta CSP on `/`.
  const referrerMatch = rootHtml.match(
    /<meta[^>]*name=["']referrer["'][^>]*content=["']([^"']*)["'][^>]*>/i,
  );
  if (referrerMatch?.[1] !== 'no-referrer') {
    const observedReferrer = referrerMatch
      ? `"${referrerMatch[1]}"`
      : 'missing';
    failures.push(
      '/: expected <meta name="referrer" content="no-referrer">, got ' +
        observedReferrer,
    );
  }

  const cspMatch = rootHtml.match(
    /<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*content=["']([^"']*)["'][^>]*>/i,
  );
  const emittedCsp = cspMatch?.[1] ? decodeHtmlAttr(cspMatch[1]) : undefined;
  if (emittedCsp !== metaContentSecurityPolicy) {
    failures.push(
      `/: expected meta Content-Security-Policy to match canonical policy, got ${emittedCsp === undefined ? 'missing' : 'mismatch'}`,
    );
  }

  // Verify no source maps are served for referenced JS modules.
  const scriptSrcMatches = [
    ...rootHtml.matchAll(/<script[^>]*src=["'](\/assets\/[^"']+\.js)["']/gi),
  ];
  const checkedSourceMaps = [];
  for (const match of scriptSrcMatches) {
    const mapPath = `${match[1]}.map`;
    const mapResponse = await fetchImpl(`${origin}${mapPath}`, {
      redirect: 'manual',
    });
    const contentType = mapResponse.headers.get('content-type') ?? '';
    const body = await mapResponse.text();
    const looksLikeSourceMap =
      mapResponse.status === 200 &&
      (contentType.includes('application/json') || body.includes('"mappings"'));
    checkedSourceMaps.push({
      path: mapPath,
      status: mapResponse.status,
      exposed: looksLikeSourceMap,
    });
    if (looksLikeSourceMap) {
      failures.push(`${mapPath}: source map appears to be publicly served`);
    }
  }

  return {
    origin,
    ok: failures.length === 0,
    routes: routeResults,
    sourceMaps: checkedSourceMaps,
    failures,
  };
}

/**
 * Probe framing refusal in Playwright Chromium from a separate local parent
 * page with no CSP of its own, adapted from
 * `tests/browser/security-headers.spec.ts`.
 */
export async function verifyFramingRefusal(
  rawOrigin,
  { allowHttpLocalhost = false } = {},
) {
  const origin = normalizeOrigin(rawOrigin, { allowHttpLocalhost });
  const { chromium } = await import('@playwright/test');

  // Bare vessel page on a distinct loopback origin with no CSP of its own so
  // only the framed origin's `frame-ancestors` / `X-Frame-Options` decides.
  const vessel = createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Framing probe</title></head><body><h1>Framing probe</h1></body></html>',
    );
  });
  await new Promise((done) => vessel.listen(0, '127.0.0.1', done));
  const address = vessel.address();
  if (!address || typeof address === 'string') {
    vessel.close();
    throw new Error('Could not bind framing probe vessel server');
  }
  const vesselUrl = `http://127.0.0.1:${address.port}/`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(vesselUrl);

    const refusalConsole = page.waitForEvent('console', {
      predicate: (message) =>
        message.type() === 'error' &&
        /(?:frame-ancestors|x-frame-options)/i.test(message.text()),
      timeout: 15_000,
    });

    await page.setContent("<iframe width='800' height='600'></iframe>");
    await page.locator('iframe').evaluate((frame, url) => {
      frame.setAttribute('title', 'live framing probe');
      frame.setAttribute('src', url);
    }, `${origin}/`);

    let refusalMessage = '';
    try {
      const msg = await refusalConsole;
      refusalMessage = msg.text();
    } catch {
      return {
        origin,
        ok: false,
        refusalMessage: '',
        failure:
          'Timed out waiting for browser frame-ancestors / X-Frame-Options refusal console error',
      };
    }

    const headingCount = await page
      .frameLocator('iframe')
      .getByRole('heading', { name: 'A foundation for InterMED' })
      .count();

    if (headingCount !== 0) {
      return {
        origin,
        ok: false,
        refusalMessage,
        failure: 'Framed application rendered inside probing iframe',
      };
    }

    return {
      origin,
      ok: true,
      refusalMessage,
      failure: null,
    };
  } finally {
    await browser.close();
    vessel.closeAllConnections();
    await new Promise((done) => vessel.close(done));
  }
}

export async function verifyLiveSecurityHeaders(
  rawOrigin,
  { allowHttpLocalhost = false, headersOnly = false, fetchImpl = fetch } = {},
) {
  const headerReport = await verifyOriginHeaders(rawOrigin, {
    allowHttpLocalhost,
    fetchImpl,
  });
  const framingReport = headersOnly
    ? { skipped: true, ok: true, refusalMessage: '', failure: null }
    : await verifyFramingRefusal(rawOrigin, { allowHttpLocalhost });

  const failures = [...headerReport.failures];
  if (!framingReport.ok && framingReport.failure) {
    failures.push(`framing: ${framingReport.failure}`);
  }

  return {
    origin: headerReport.origin,
    ok: failures.length === 0,
    headers: headerReport,
    framing: framingReport,
    failures,
  };
}

function parseArgs(argv) {
  let origin = process.env['INTERMED_LIVE_ORIGIN'] ?? '';
  let headersOnly = false;
  let allowHttpLocalhost = false;
  for (const arg of argv) {
    if (arg === '--headers-only') headersOnly = true;
    else if (arg === '--allow-http') allowHttpLocalhost = true;
    else if (!arg.startsWith('-')) origin = arg;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return { origin, headersOnly, allowHttpLocalhost };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { origin, headersOnly, allowHttpLocalhost } = parseArgs(
      process.argv.slice(2),
    );
    if (!origin) {
      console.error(
        'Usage: node scripts/verify-live-security-headers.mjs <https://origin> [--headers-only]',
      );
      process.exit(1);
    }
    const report = await verifyLiveSecurityHeaders(origin, {
      allowHttpLocalhost,
      headersOnly,
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exit(1);
  } catch (error) {
    console.error(
      `verify-live-security-headers: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
