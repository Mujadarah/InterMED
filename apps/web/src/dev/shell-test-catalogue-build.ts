import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Plugin } from 'vite';
import {
  resolveAppwriteCatalogueConfig,
  SHELL_TEST_API_ENDPOINT,
  type AppwriteCatalogueSourceConfig,
  type AppwriteCatalogueSourceOverrides,
} from '../infrastructure/appwrite-catalogue-config.ts';
import type { AppwriteContractState } from './shell-test-catalogue-files.ts';

/** Explicit Shell-Test-style Vite build mode for the Appwrite adapter acceptance build. */
export const SHELL_TEST_CATALOGUE_MODE = 'shell-test-catalogue';
export const SHELL_TEST_ANMDMR_MODE = 'shell-test-anmdmr';

interface FixtureModule {
  prepareAppwriteCatalogueVersion: () => Promise<unknown>;
  buildAppwriteContractState: (
    versions: readonly unknown[],
    config: AppwriteCatalogueSourceConfig,
  ) => AppwriteContractState;
  dispatchAppwriteContractRequest: (
    request: {
      method: string;
      pathname: string;
      searchParams: URLSearchParams;
      headers: Readonly<Record<string, string | string[] | undefined>>;
    },
    state: AppwriteContractState,
  ) => { status: number; contentType: string; body: string } | null;
}

/**
 * Extract optional public Appwrite IDs from build environment variables.
 * Never reads or forwards API keys; all values are validated by
 * `resolveAppwriteCatalogueConfig`.
 */
export function readShellTestAppwriteOverrides(
  environment: NodeJS.ProcessEnv = process.env,
): AppwriteCatalogueSourceOverrides {
  const overrides: {
    endpoint?: string;
    projectId?: string;
    databaseId?: string;
    versionsTableId?: string;
    bundlesTableId?: string;
    bundleBucketId?: string;
  } = {};
  if (environment['INTERMED_SHELL_TEST_ENDPOINT']) {
    overrides.endpoint = environment['INTERMED_SHELL_TEST_ENDPOINT'];
  }
  if (environment['INTERMED_SHELL_TEST_PROJECT_ID']) {
    overrides.projectId = environment['INTERMED_SHELL_TEST_PROJECT_ID'];
  }
  if (environment['INTERMED_SHELL_TEST_DATABASE_ID']) {
    overrides.databaseId = environment['INTERMED_SHELL_TEST_DATABASE_ID'];
  }
  if (environment['INTERMED_SHELL_TEST_VERSIONS_TABLE_ID']) {
    overrides.versionsTableId =
      environment['INTERMED_SHELL_TEST_VERSIONS_TABLE_ID'];
  }
  if (environment['INTERMED_SHELL_TEST_BUNDLES_TABLE_ID']) {
    overrides.bundlesTableId =
      environment['INTERMED_SHELL_TEST_BUNDLES_TABLE_ID'];
  }
  if (environment['INTERMED_SHELL_TEST_BUCKET_ID']) {
    overrides.bundleBucketId = environment['INTERMED_SHELL_TEST_BUCKET_ID'];
  }
  return overrides;
}

async function loadFixtureStateViaVite(
  root: string,
  config: AppwriteCatalogueSourceConfig,
): Promise<{
  readonly state: AppwriteContractState;
  readonly dispatch: FixtureModule['dispatchAppwriteContractRequest'];
}> {
  const loaderServer = await createServer({
    configFile: false,
    root,
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
    logLevel: 'silent',
  });
  try {
    const mod = (await loaderServer.ssrLoadModule(
      '/src/dev/shell-test-catalogue-files.ts',
    )) as FixtureModule;
    const v1 = await mod.prepareAppwriteCatalogueVersion();
    return {
      state: mod.buildAppwriteContractState([v1], config),
      dispatch: mod.dispatchAppwriteContractRequest,
    };
  } finally {
    await loaderServer.close();
  }
}

function attachAppwriteFixtureMiddleware(
  getFixture: () => Promise<{
    readonly state: AppwriteContractState;
    readonly dispatch: FixtureModule['dispatchAppwriteContractRequest'];
  }>,
  endpointPrefix: string,
) {
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ) => {
    const parsedUrl = new URL(request.url ?? '/', 'http://localhost');
    if (!parsedUrl.pathname.startsWith(`${endpointPrefix}/`)) {
      next();
      return;
    }
    const { state, dispatch } = await getFixture();
    const matched = dispatch(
      {
        method: request.method ?? 'GET',
        pathname: parsedUrl.pathname,
        searchParams: parsedUrl.searchParams,
        headers: request.headers,
      },
      state,
    );
    if (!matched) {
      next();
      return;
    }
    response.statusCode = matched.status;
    response.setHeader('Content-Type', matched.contentType);
    response.setHeader('Cache-Control', 'no-store');
    response.end(matched.body);
  };
}

/**
 * Vite plugin that injects validated public Appwrite fixture IDs and serves
 * the HTTP Appwrite-contract fixture ONLY when building or serving in the
 * explicit `shell-test-catalogue` mode. Completely inert in every other mode.
 */
export function shellTestCataloguePlugin(
  mode: string,
  environment: NodeJS.ProcessEnv = process.env,
): Plugin {
  const enabled = mode === SHELL_TEST_CATALOGUE_MODE;
  const hosted = mode === SHELL_TEST_ANMDMR_MODE;
  const overrides =
    enabled || hosted ? readShellTestAppwriteOverrides(environment) : undefined;
  if (hosted && Object.keys(overrides ?? {}).length !== 6) {
    throw new Error(
      'Shell Test ANMDMR requires all six public Appwrite settings',
    );
  }
  if (!hosted && overrides?.endpoint === SHELL_TEST_API_ENDPOINT)
    throw new Error(
      'Regional Appwrite is permitted only in the hosted ANMDMR build',
    );
  const resolvedConfig = overrides
    ? resolveAppwriteCatalogueConfig(undefined, overrides)
    : null;
  let rootDirectory = '';
  let outputDirectory = '';
  let cachedFixture: Promise<{
    readonly state: AppwriteContractState;
    readonly dispatch: FixtureModule['dispatchAppwriteContractRequest'];
  }> | null = null;
  const getFixture = () =>
    (cachedFixture ??= loadFixtureStateViaVite(rootDirectory, resolvedConfig!));

  return {
    name: 'intermed-shell-test-catalogue',
    config() {
      if (!resolvedConfig) return undefined;
      return {
        define: {
          __INTERMED_SHELL_TEST_APPWRITE__: JSON.stringify(resolvedConfig),
        },
      };
    },
    configResolved(config) {
      if (!enabled) return;
      rootDirectory = config.root;
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      if (
        !enabled ||
        !resolvedConfig ||
        !resolvedConfig.endpoint.startsWith('/')
      )
        return;
      server.middlewares.use(
        attachAppwriteFixtureMiddleware(async () => {
          const mod = (await server.ssrLoadModule(
            '/src/dev/shell-test-catalogue-files.ts',
          )) as FixtureModule;
          const v1 = await mod.prepareAppwriteCatalogueVersion();
          return {
            state: mod.buildAppwriteContractState([v1], resolvedConfig),
            dispatch: mod.dispatchAppwriteContractRequest,
          };
        }, resolvedConfig.endpoint),
      );
    },
    configurePreviewServer(server) {
      if (
        !enabled ||
        !resolvedConfig ||
        !resolvedConfig.endpoint.startsWith('/')
      )
        return;
      server.middlewares.use(
        attachAppwriteFixtureMiddleware(getFixture, resolvedConfig.endpoint),
      );
    },
    async writeBundle() {
      if (!enabled || !resolvedConfig) return;
      const { state } = await getFixture();
      const targetDir = resolve(outputDirectory, 'shell-test-catalogue');
      await mkdir(targetDir, { recursive: true });
      await writeFile(
        resolve(targetDir, 'appwrite-fixture.json'),
        JSON.stringify(state, null, 2),
      );
    },
  };
}
