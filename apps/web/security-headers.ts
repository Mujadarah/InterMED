/**
 * Single source of truth for the InterMED response-header policy.
 *
 * The production meta CSP (injected by `vite.config.ts`) and the
 * header CSP (applied by any header-capable host/edge) are both derived
 * from {@link cspDirectives}, so the two can never drift. The header
 * policy adds only `frame-ancestors 'none'`, which a meta element cannot
 * carry, plus the non-CSP hardening headers below.
 *
 * No deployment or live host is configured here: this module only builds
 * the policy values. Host files (`dist/_headers`,
 * `dist/security-headers.json`) are emitted at build time by
 * `pwa/security-headers-build.ts`.
 */

/** CSP directives shared by the meta tag and the response header. */
export const cspDirectives: Record<string, string> = {
  'default-src': "'none'",
  'base-uri': "'none'",
  'object-src': "'none'",
  'frame-src': "'none'",
  'form-action': "'self'",
  'script-src': "'self'",
  'style-src': "'self'",
  'img-src': "'self'",
  'font-src': "'self'",
  'connect-src': "'self'",
  'manifest-src': "'self'",
  'worker-src': "'self'",
};

/** Directive order for serialization (insertion order of `cspDirectives`). */
const directiveOrder = Object.keys(cspDirectives);

function serializeDirectives(
  directives: Record<string, string>,
  extra?: ReadonlyArray<readonly [string, string]>,
): string {
  const entries = directiveOrder.map(
    (name) => `${name} ${directives[name]}` as string,
  );
  if (extra)
    for (const [name, value] of extra) entries.push(`${name} ${value}`);
  return entries.join('; ');
}

/** Add just the isolated regional API for the hosted Shell Test build. */
export function catalogueMetaCsp(connectOrigin?: string): string {
  return connectOrigin
    ? serializeDirectives({
        ...cspDirectives,
        'connect-src': "'self' " + connectOrigin,
      })
    : metaContentSecurityPolicy;
}

/** Value for the production `<meta http-equiv="Content-Security-Policy">`. */
export const metaContentSecurityPolicy: string =
  serializeDirectives(cspDirectives);

/**
 * Value for the `Content-Security-Policy` response header: the meta policy
 * plus `frame-ancestors 'none'` (a meta CSP cannot carry `frame-ancestors`).
 */
export const headerContentSecurityPolicy: string = serializeDirectives(
  cspDirectives,
  [['frame-ancestors', "'none'"]],
);

/** Permissions denied in the `Permissions-Policy` header. */
const deniedFeatures = [
  'camera',
  'microphone',
  'geolocation',
  'payment',
  'usb',
  'interest-cohort',
] as const;

export const permissionsPolicy: string = deniedFeatures
  .map((feature) => `${feature}=()`)
  .join(', ');

/**
 * Full response-header set applied to every route (`/*`).
 * `/sw.js` carries the same CSP plus `Cache-Control: no-cache`
 * (see {@link buildSwSecurityHeaders}).
 */
export function buildSecurityHeaders(
  connectOrigin?: string,
): Record<string, string> {
  return {
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'Content-Security-Policy': connectOrigin
      ? catalogueMetaCsp(connectOrigin) + "; frame-ancestors 'none'"
      : headerContentSecurityPolicy,
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': permissionsPolicy,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Opener-Policy': 'same-origin',
  };
}

/** Response headers for `/sw.js`: the shared set, with `Cache-Control` added. */
export function buildSwSecurityHeaders(
  connectOrigin?: string,
): Record<string, string> {
  return {
    ...buildSecurityHeaders(connectOrigin),
    'Cache-Control': 'no-cache',
  };
}

/**
 * Render `dist/_headers` in Netlify / Cloudflare Pages format.
 *
 * Matching rules are applied additively in order, so `/*` carries the shared
 * security headers and `/sw.js` emits only route-specific extra headers.
 */
export function renderHeadersFile(connectOrigin?: string): string {
  const shared = buildSecurityHeaders(connectOrigin);
  const sw = buildSwSecurityHeaders(connectOrigin);
  const sharedByLower = new Map(
    Object.entries(shared).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const swDelta: Record<string, string> = {};
  for (const [name, value] of Object.entries(sw)) {
    const existing = sharedByLower.get(name.toLowerCase());
    if (existing === undefined) {
      swDelta[name] = value;
    } else if (existing !== value) {
      throw new Error(
        `Header "${name}" on /sw.js differs from /*; Cloudflare Pages _headers rules are additive and require an explicit detach (! ${name}) to override.`,
      );
    }
  }
  const renderBlock = (
    path: string,
    headers: Record<string, string>,
  ): string => {
    const lines = Object.entries(headers).map(
      ([name, value]) => `  ${name}: ${value}`,
    );
    return `${path}\n${lines.join('\n')}\n`;
  };
  return renderBlock('/*', shared) + renderBlock('/sw.js', swDelta);
}

/** Neutral manifest any edge or reverse proxy can consume. */
export function buildSecurityHeadersManifest(connectOrigin?: string): {
  routes: Array<{ path: string; headers: Record<string, string> }>;
} {
  return {
    routes: [
      { path: '/*', headers: buildSecurityHeaders(connectOrigin) },
      { path: '/sw.js', headers: buildSwSecurityHeaders(connectOrigin) },
    ],
  };
}
