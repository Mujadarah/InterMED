import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

// Real Vite builds A/B for updates, plus C for retention/consent regressions.
// Metadata differs by release; lifecycle tests use the emitted workers.
// A fourth build adds the test-only local-store harness; it is never shipped.
/** Build independent public A/B/C HTML, JavaScript and worker releases; fail setup on build errors. */
export default function buildPwaFixtures() {
  for (const revision of [
    'a',
    'b',
    'c',
    'harness',
    'catalogue-pilot',
    'clinical-preview',
    'dataset-preview',
    'shell-test-catalogue',
    'shell-test-anmdmr',
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        resolve('node_modules/vite/bin/vite.js'),
        'build',
        '--outDir',
        resolve(`artifacts/pwa-${revision}`),
        ...(revision === 'catalogue-pilot' ||
        revision === 'harness' ||
        revision === 'clinical-preview' ||
        revision === 'dataset-preview' ||
        revision === 'shell-test-catalogue' ||
        revision === 'shell-test-anmdmr'
          ? ['--mode', revision]
          : []),
      ],
      {
        cwd: resolve('apps/web'),
        env: {
          ...process.env,
          INTERMED_SHELL_REVISION: revision,
          ...(revision === 'shell-test-anmdmr'
            ? {
                INTERMED_SHELL_TEST_ENDPOINT: '/appwrite/v1',
                INTERMED_SHELL_TEST_PROJECT_ID: 'intermed-shell-test',
                INTERMED_SHELL_TEST_DATABASE_ID: 'intermed-datasets',
                INTERMED_SHELL_TEST_VERSIONS_TABLE_ID: 'dataset-versions',
                INTERMED_SHELL_TEST_BUNDLES_TABLE_ID: 'dataset-bundles',
                INTERMED_SHELL_TEST_BUCKET_ID: 'published-datasets',
              }
            : {}),
          ...(revision === 'harness'
            ? { INTERMED_LOCAL_STORE_HARNESS: '1' }
            : {}),
        },
        encoding: 'utf8',
      },
    );
    if (result.status !== 0)
      throw new Error(
        `Fixture build ${revision} failed: ${result.stdout}\n${result.stderr}`,
      );
  }
}
