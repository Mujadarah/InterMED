import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { metaContentSecurityPolicy } from './security-headers.ts';
import { resolveReleaseProfile, type ReleaseProfile } from './src/config.ts';
import { securityHeadersBuild } from './pwa/security-headers-build.ts';
import { shellBuild } from './pwa/shell-build.ts';

const webRoot = fileURLToPath(new URL('.', import.meta.url));
const shellCsp = metaContentSecurityPolicy;

const forbiddenReferenceModulePatterns: readonly RegExp[] = [
  /CalculatorsPage(?:\.[cm]?[jt]sx?)?$/,
  /diagnostic-formulas(?:\.[cm]?[jt]s)?$/,
  /\/presentation\/DiagnosticsSection(?:\.[cm]?[jt]sx?)?$/,
  /\/presentation\/App(?:\.[cm]?[jt]sx?)?$/,
  /\/src\/Bootstrap(?:\.[cm]?[jt]sx?)?$/,
  /\/src\/profiles\/clinical-preview\//,
];

const forbiddenReferenceChunkModulePatterns: readonly RegExp[] = [
  ...forbiddenReferenceModulePatterns,
  /packages\/domain\/src\/calculators\//,
  /packages\/domain\/src\/interactions(?:\/|\.[cm]?[jt]s$)/,
];

function productionShellCsp(): Plugin {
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
 * Compile-time release profile enforcement.
 *
 * `reference` builds mount the calculator-free reference entry, rewrite HTML
 * metadata to library-retrieval wording, and fail the build if any clinical-
 * preview module, calculator formula, or interaction module enters the bundle.
 */
export function releaseProfilePlugin(releaseProfile: ReleaseProfile): Plugin {
  return {
    name: 'intermed-release-profile',
    enforce: 'pre',
    config() {
      return {
        define: {
          'import.meta.env.VITE_RELEASE_PROFILE':
            JSON.stringify(releaseProfile),
        },
      };
    },
    resolveId(source) {
      if (releaseProfile !== 'reference') return null;
      const normalized = source.replaceAll('\\', '/');
      if (
        forbiddenReferenceModulePatterns.some((pattern) =>
          pattern.test(normalized),
        )
      ) {
        throw new Error(
          `Reference build cannot import clinical-preview module: ${source}`,
        );
      }
      return null;
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (releaseProfile !== 'reference') return html;
        return html
          .replace(
            '<meta name="apple-mobile-web-app-title" content="InterMED Dev" />',
            '<meta name="apple-mobile-web-app-title" content="InterMED Ref" />',
          )
          .replace(
            'content="InterMED development shell. Not for clinical use."',
            'content="InterMED offline Romanian medication reference library. Not a medical device."',
          )
          .replace(
            '<title>InterMED · Development</title>',
            '<title>InterMED · Medication Reference</title>',
          );
      },
    },
    generateBundle(_options, bundle) {
      if (releaseProfile !== 'reference') return;
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const moduleId of Object.keys(output.modules)) {
          const normalized = moduleId.replaceAll('\\', '/');
          if (
            forbiddenReferenceChunkModulePatterns.some((pattern) =>
              pattern.test(normalized),
            )
          ) {
            throw new Error(
              `Reference build emitted forbidden clinical module "${normalized}" in chunk "${output.fileName}".`,
            );
          }
        }
        if (output.code.includes('/calculators')) {
          throw new Error(
            `Reference build emitted forbidden "/calculators" route reference in chunk "${output.fileName}".`,
          );
        }
      }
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
  const releaseProfile = resolveReleaseProfile(
    mode,
    loadEnv(mode, process.cwd(), 'VITE_'),
  );
  const entryModule = resolve(
    webRoot,
    releaseProfile === 'reference'
      ? 'src/profiles/reference/entry.tsx'
      : 'src/profiles/clinical-preview/entry.tsx',
  );
  return {
    resolve: {
      alias: {
        '#intermed-release-entry': entryModule,
      },
    },
    plugins: [
      react(),
      releaseProfilePlugin(releaseProfile),
      shellBuild(releaseProfile),
      securityHeadersBuild(),
      productionShellCsp(),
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
