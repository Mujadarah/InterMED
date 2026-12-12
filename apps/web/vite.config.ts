import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import {
  buildMetaContentSecurityPolicy,
  type SecurityHeadersOptions,
} from './security-headers.ts';
import { parseConfig, type AppConfig } from './src/config.ts';
import { securityHeadersBuild } from './pwa/security-headers-build.ts';
import { shellBuild } from './pwa/shell-build.ts';

const webPackage = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { readonly version?: string };

export const clientReleaseVersion: string =
  typeof webPackage.version === 'string' && webPackage.version.length > 0
    ? webPackage.version
    : '0.0.0';

/**
 * Return the validated HTTPS origin to add to CSP `connect-src` for published
 * builds, or `undefined` in mock mode so `connect-src` stays `'self'`.
 */
export function publishedConnectOrigin(config: AppConfig): string | undefined {
  return config.mode === 'published'
    ? new URL(config.publishedDatasets.endpoint).origin
    : undefined;
}

export function productionShellCsp(options?: SecurityHeadersOptions): Plugin {
  const shellCsp = buildMetaContentSecurityPolicy(options);
  return {
    name: 'intermed-production-shell-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'pre',
      handler: () => [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: shellCsp,
          },
          injectTo: 'head-prepend',
        },
      ],
    },
  };
}

/**
 * Test-only local-store harness entry.
 *
 * The harness script is added to the HTML only in the explicit `harness` mode
 * with `INTERMED_LOCAL_STORE_HARNESS=1`. The mode guard prevents an inherited
 * environment variable from changing a production build.
 */
export function localStoreHarnessPlugin(
  mode: string,
  environment: NodeJS.ProcessEnv = process.env,
): Plugin {
  const enabled =
    mode === 'harness' && environment['INTERMED_LOCAL_STORE_HARNESS'] === '1';
  return {
    name: 'intermed-local-store-harness',
    enforce: 'pre',
    transformIndexHtml: {
      order: 'pre',
      handler: () =>
        enabled
          ? [
              {
                tag: 'script',
                attrs: {
                  type: 'module',
                  src: '/src/dev/local-store-harness.ts',
                },
                injectTo: 'head-prepend',
              },
            ]
          : [],
    },
  };
}

export default defineConfig(({ mode }) => {
  const config = parseConfig(loadEnv(mode, process.cwd(), 'VITE_'));
  const connectOrigin = publishedConnectOrigin(config);
  const securityOptions = connectOrigin ? { connectOrigin } : undefined;
  return {
    define: {
      'import.meta.env.INTERMED_CLIENT_VERSION':
        JSON.stringify(clientReleaseVersion),
    },
    plugins: [
      react(),
      shellBuild(),
      securityHeadersBuild(securityOptions),
      productionShellCsp(securityOptions),
      localStoreHarnessPlugin(mode),
    ],
    build: {
      rolldownOptions: {
        output: {
          // Separate the large, stable vendors so every emitted chunk stays
          // below the 500 kB advisory. Route pages are already their own
          // dynamic chunks; the shell entry keeps only what it needs to paint.
          codeSplitting: {
            groups: [
              {
                name: 'framework-vendor',
                test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/,
              },
              {
                name: 'dexie-vendor',
                test: /node_modules[\\/]dexie[\\/]/,
              },
              {
                name: 'zod-vendor',
                test: /node_modules[\\/]zod[\\/]/,
              },
            ],
          },
        },
      },
    },
  };
});
