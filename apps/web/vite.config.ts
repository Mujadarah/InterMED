import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { catalogueMetaCsp } from './security-headers.ts';
import { parseConfig } from './src/config.ts';
import { securityHeadersBuild } from './pwa/security-headers-build.ts';
import { shellBuild } from './pwa/shell-build.ts';
import {
  SHELL_TEST_API_ENDPOINT,
  SHELL_TEST_API_ORIGIN,
} from './src/infrastructure/appwrite-catalogue-config.ts';
import {
  SHELL_TEST_ANMDMR_MODE,
  shellTestCataloguePlugin,
} from './src/dev/shell-test-catalogue-build.ts';

// A reference build must exclude even lazy chunks and side-effect imports.
function referenceBoundary(): Plugin {
  const empty = '\0reference-only';
  return {
    name: 'intermed-reference-boundary',
    enforce: 'pre',
    resolveId(source) {
      if (
        source === './DiagnosticsSection' ||
        source === './presentation/calculator.css'
      )
        return empty;
      return null;
    },
    load(id) {
      return id === empty
        ? 'export const DiagnosticsSection = () => null;'
        : null;
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          if (
            /\/(calculators|interactions|CalculatorsPage|InteractionsPage|diagnostic-formulas|interaction-checker|synthetic-interaction-provider)(?:[./]|$)/i.test(
              id.replaceAll('\\', '/'),
            )
          ) {
            this.error('Clinical module in reference build: ' + id);
          }
        }
      }
    },
  };
}

function productionShellCsp(connectOrigin?: string): Plugin {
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
            content: catalogueMetaCsp(connectOrigin),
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
  parseConfig(loadEnv(mode, process.cwd(), 'VITE_'));
  const connectOrigin =
    mode === SHELL_TEST_ANMDMR_MODE &&
    process.env['INTERMED_SHELL_TEST_ENDPOINT'] === SHELL_TEST_API_ENDPOINT
      ? SHELL_TEST_API_ORIGIN
      : undefined;
  return {
    define: {
      __INTERMED_ATLAS__: JSON.stringify(
        mode === 'shell-test-anmdmr' &&
          process.env['INTERMED_SHELL_TEST_ATLAS'] === '1',
      ),
    },
    plugins: [
      react(),
      shellBuild(mode),
      mode === 'reference' && referenceBoundary(),
      securityHeadersBuild(connectOrigin),
      productionShellCsp(connectOrigin),
      localStoreHarnessPlugin(mode),
      shellTestCataloguePlugin(mode),
    ],
    build: {
      rolldownOptions: {
        ...(mode === 'reference'
          ? {
              treeshake: {
                moduleSideEffects: (id: string) =>
                  !id.replaceAll('\\', '/').includes('/packages/domain/src/'),
              },
            }
          : {}),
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
