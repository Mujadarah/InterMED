import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer, type Plugin } from 'vite';
import type { ServerPreparedCatalogueFiles } from './shell-test-catalogue-files.ts';

/** Explicit Shell-Test-style Vite build mode for the same-origin JSON catalogue spike. */
export const SHELL_TEST_CATALOGUE_MODE = 'shell-test-catalogue';

/** Same-origin URL prefix where the server-prepared JSON files are served. */
const SHELL_TEST_CATALOGUE_PREFIX = '/shell-test-catalogue';

async function loadCatalogueFilesViaVite(
  root: string,
): Promise<ServerPreparedCatalogueFiles> {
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
    )) as {
      prepareShellTestCatalogueFiles: () => Promise<ServerPreparedCatalogueFiles>;
    };
    return await mod.prepareShellTestCatalogueFiles();
  } finally {
    await loaderServer.close();
  }
}

function attachCatalogueMiddleware(
  getFiles: () => Promise<ServerPreparedCatalogueFiles>,
) {
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    next: () => void,
  ) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (
      request.method !== 'GET' ||
      (pathname !== `${SHELL_TEST_CATALOGUE_PREFIX}/manifest.json` &&
        pathname !== `${SHELL_TEST_CATALOGUE_PREFIX}/descriptor.json` &&
        pathname !== `${SHELL_TEST_CATALOGUE_PREFIX}/bundle.json`)
    ) {
      next();
      return;
    }
    const files = await getFiles();
    const body = pathname.endsWith('/manifest.json')
      ? files.manifestJson
      : pathname.endsWith('/descriptor.json')
        ? files.descriptorJson
        : files.bundleJson;
    response.statusCode = 200;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(body);
  };
}

/**
 * Vite plugin that emits and serves the server-prepared fictional JSON
 * catalogue ONLY when building or serving in the explicit
 * `shell-test-catalogue` mode. Completely inert in every other mode.
 */
export function shellTestCataloguePlugin(mode: string): Plugin {
  const enabled = mode === SHELL_TEST_CATALOGUE_MODE;
  let rootDirectory = '';
  let outputDirectory = '';
  let cachedFiles: Promise<ServerPreparedCatalogueFiles> | null = null;
  const getFiles = () =>
    (cachedFiles ??= loadCatalogueFilesViaVite(rootDirectory));

  return {
    name: 'intermed-shell-test-catalogue',
    configResolved(config) {
      if (!enabled) return;
      rootDirectory = config.root;
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(
        attachCatalogueMiddleware(async () => {
          const mod = (await server.ssrLoadModule(
            '/src/dev/shell-test-catalogue-files.ts',
          )) as {
            prepareShellTestCatalogueFiles: () => Promise<ServerPreparedCatalogueFiles>;
          };
          return mod.prepareShellTestCatalogueFiles();
        }),
      );
    },
    configurePreviewServer(server) {
      if (!enabled) return;
      server.middlewares.use(attachCatalogueMiddleware(getFiles));
    },
    async writeBundle() {
      if (!enabled) return;
      const files = await getFiles();
      const targetDir = resolve(outputDirectory, 'shell-test-catalogue');
      await mkdir(targetDir, { recursive: true });
      await Promise.all([
        writeFile(resolve(targetDir, 'manifest.json'), files.manifestJson),
        writeFile(resolve(targetDir, 'descriptor.json'), files.descriptorJson),
        writeFile(resolve(targetDir, 'bundle.json'), files.bundleJson),
      ]);
    },
  };
}
