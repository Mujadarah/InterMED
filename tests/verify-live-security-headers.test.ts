import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  buildSecurityHeaders,
  buildSwSecurityHeaders,
  metaContentSecurityPolicy,
} from '../apps/web/security-headers';
import {
  normalizeOrigin,
  verifyOriginHeaders,
} from '../scripts/verify-live-security-headers.mjs';

async function startFixtureServer(options: {
  includeHeaders: boolean;
  includeReferrerMeta?: boolean;
  exposeSourceMap?: boolean;
}) {
  const includeReferrerMeta = options.includeReferrerMeta ?? true;
  const encodedCsp = metaContentSecurityPolicy.replaceAll("'", '&#39;');
  const referrerTag = includeReferrerMeta
    ? '<meta name="referrer" content="no-referrer" />'
    : '';
  const html = [
    '<!doctype html><html lang="en"><head>',
    '<meta http-equiv="Content-Security-Policy" content="',
    encodedCsp,
    '" />',
    referrerTag,
    '<script type="module" src="/assets/index-fixture.js"></script>',
    '</head><body><h1>A foundation for InterMED</h1></body></html>',
  ].join('');
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (options.includeHeaders) {
      const headers =
        path === '/sw.js' ? buildSwSecurityHeaders() : buildSecurityHeaders();
      for (const [name, value] of Object.entries(headers))
        response.setHeader(name, value);
    }
    if (path === '/' || path === '/status') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(html);
      return;
    }
    if (path === '/manifest.webmanifest') {
      response.setHeader('Content-Type', 'application/manifest+json');
      response.end(JSON.stringify({ name: 'InterMED' }));
      return;
    }
    if (path === '/sw.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end('/* fixture sw */');
      return;
    }
    if (path === '/assets/index-fixture.js.map' && options.exposeSourceMap) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ version: 3, mappings: 'AAAA' }));
      return;
    }
    response.writeHead(404);
    response.end('Not found');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture server address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

describe('verify-live-security-headers', () => {
  it('requires https origins by default and permits loopback http only when opted in', () => {
    expect(normalizeOrigin('https://intermed-web.pages.dev/status')).toBe(
      'https://intermed-web.pages.dev',
    );
    expect(() => normalizeOrigin('http://127.0.0.1:4173')).toThrow(
      'requires an https:// origin',
    );
    expect(
      normalizeOrigin('http://127.0.0.1:4173/status', {
        allowHttpLocalhost: true,
      }),
    ).toBe('http://127.0.0.1:4173');
    expect(() =>
      normalizeOrigin('http://example.invalid', { allowHttpLocalhost: true }),
    ).toThrow('requires an https:// origin');
  });

  it('passes when all four routes, meta tags, and source-map absence match policy', async () => {
    const server = await startFixtureServer({ includeHeaders: true });
    try {
      const report = await verifyOriginHeaders(server.url, {
        allowHttpLocalhost: true,
      });
      expect(report.ok, report.failures.join('\n')).toBe(true);
      expect(report.routes).toHaveLength(4);
      expect(report.sourceMaps).toEqual([
        { path: '/assets/index-fixture.js.map', status: 404, exposed: false },
      ]);
    } finally {
      await server.close();
    }
  });

  it('reports missing security headers, missing meta referrer, and exposed source maps', async () => {
    const server = await startFixtureServer({
      includeHeaders: false,
      includeReferrerMeta: false,
      exposeSourceMap: true,
    });
    try {
      const report = await verifyOriginHeaders(server.url, {
        allowHttpLocalhost: true,
      });
      expect(report.ok).toBe(false);
      expect(
        report.failures.some((line) =>
          line.includes('Strict-Transport-Security'),
        ),
      ).toBe(true);
      expect(
        report.failures.some((line) => line.includes('X-Frame-Options')),
      ).toBe(true);
      expect(
        report.failures.some((line) => line.includes('name="referrer"')),
      ).toBe(true);
      expect(report.failures.some((line) => line.includes('source map'))).toBe(
        true,
      );
    } finally {
      await server.close();
    }
  });
});
