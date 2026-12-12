import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import type { ShellRelease } from './shell-build';
import { maxInstallConcurrency } from './shell-budget';
import { renderWorker } from './worker';

const origin = 'https://shell.example';
const prefix = 'intermed-public-shell-v1-';
const version = 'a'.repeat(20);
const priorVersion = 'b'.repeat(20);
const bodies = new Map([
  ['/index.html', '<html>synthetic shell</html>'],
  ['/assets/app-a.js', 'console.log("synthetic shell");'],
  ['/assets/app-a.css', 'body { color: black; }'],
]);
const release: ShellRelease = {
  version,
  assets: [...bodies].map(([url, body]) => ({
    url,
    hash: createHash('sha256').update(body).digest('hex'),
    type: url.endsWith('.html')
      ? 'text/html'
      : url.endsWith('.css')
        ? 'text/css'
        : 'javascript',
  })),
};

type WorkerRequest = Pick<Request, 'url' | 'method' | 'mode' | 'headers'>;
interface WorkerEvent {
  data?: { type: string };
  ports?: { postMessage: (value: unknown) => void }[];
  source?: { postMessage: (value: unknown) => void };
  request?: WorkerRequest;
  waitUntil: (promise: Promise<unknown>) => void;
  respondWith: (promise: Promise<Response>) => void;
}

/** Cache doubles clone bodies on both boundaries, like Cache Storage. */
function memoryCache() {
  const responses = new Map<string, Response>();
  return {
    responses,
    match: vi.fn(async (url: string) => responses.get(url)?.clone()),
    put: vi.fn(async (url: string, response: Response) => {
      responses.set(url, response.clone());
    }),
  };
}

/** Execute the emitted worker through its public events, using real response
 * bodies and SHA-256 with isolated in-memory storage and no network access. */
function worker(shell = release, assetBodies = bodies, mode = 'production') {
  const stores = new Map<string, ReturnType<typeof memoryCache>>();
  const caches = {
    has: vi.fn(async (name: string) => stores.has(name)),
    keys: vi.fn(async () => [...stores.keys()]),
    open: vi.fn(async (name: string) => {
      let cache = stores.get(name);
      if (!cache) {
        cache = memoryCache();
        stores.set(name, cache);
      }
      return cache;
    }),
    delete: vi.fn(async (name: string) => stores.delete(name)),
  };
  const fetch = vi.fn(async (request: WorkerRequest) => {
    const path = new URL(request.url).pathname;
    return new Response(assetBodies.get(path) ?? 'network response', {
      headers: {
        'content-type': path.endsWith('.html')
          ? 'text/html'
          : path.endsWith('.css')
            ? 'text/css'
            : 'text/javascript',
      },
    });
  });
  const client = { url: `${origin}/status`, postMessage: vi.fn() };
  const clients = {
    matchAll: vi.fn(async () => [client]),
    claim: vi.fn(async () => {}),
  };
  const self = {
    location: { origin },
    registration: { scope: `${origin}/`, active: null },
    clients,
    skipWaiting: vi.fn(async () => {}),
    addEventListener: (
      name: string,
      listener: (event: WorkerEvent) => void,
    ) => {
      listeners.set(name, listener);
    },
  };
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  // Browsers resolve relative Request URLs against the worker's origin.
  class OriginRequest extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(typeof input === 'string' ? new URL(input, origin) : input, init);
    }
  }
  runInNewContext(renderWorker(shell, mode), {
    self,
    caches,
    fetch,
    Request: OriginRequest,
    Response,
    Headers,
    URL,
    URLSearchParams,
    crypto: webcrypto,
    setTimeout,
    clearTimeout,
  });

  async function dispatch(name: string, input: Partial<WorkerEvent> = {}) {
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    const listener = listeners.get(name);
    if (!listener) throw new Error(`Missing worker listener: ${name}`);
    listener({
      ...input,
      waitUntil: (promise) => pending.push(promise),
      respondWith: (promise) => {
        response = promise;
      },
    });
    await Promise.all(pending);
    return response;
  }
  async function message(type: string) {
    const reply = vi.fn();
    await dispatch('message', {
      data: { type },
      ports: [{ postMessage: reply }],
      source: client,
    });
    return reply;
  }
  async function seed(shellVersion = version, order?: number) {
    const cache = await caches.open(prefix + shellVersion);
    for (const asset of shell.assets) {
      const headers = new Headers({
        'content-type':
          asset.type === 'javascript' ? 'text/javascript' : asset.type,
      });
      if (asset.url === '/index.html') {
        headers.set('X-Intermed-Shell-Version', shellVersion);
        headers.set('X-Intermed-Shell-Assets', JSON.stringify(shell.assets));
        if (order !== undefined)
          headers.set('X-Intermed-Activation-Order', String(order));
      }
      await cache.put(
        asset.url,
        new Response(assetBodies.get(asset.url), { headers }),
      );
    }
    return cache;
  }
  return { caches, stores, fetch, self, client, dispatch, message, seed };
}

function request(
  path: string,
  overrides: Partial<WorkerRequest> = {},
): WorkerRequest {
  return {
    url: new URL(path, origin).href,
    method: 'GET',
    mode: 'cors',
    headers: new Headers(),
    ...overrides,
  };
}

async function setIndexHeader(
  cache: ReturnType<typeof memoryCache>,
  name: string,
  value: string,
) {
  const index = await cache.match('/index.html');
  if (!index) throw new Error('Missing index fixture');
  const headers = new Headers(index.headers);
  headers.set(name, value);
  await cache.put('/index.html', new Response(await index.text(), { headers }));
}

it('installs only pinned public bytes with credential-free, uncached requests and no automatic activation', async () => {
  const env = worker();
  await env.dispatch('install');
  expect(env.fetch).toHaveBeenCalledTimes(release.assets.length);
  expect(
    env.fetch.mock.calls.map(([value]) => new URL(value.url).pathname),
  ).toEqual(release.assets.map(({ url }) => url));
  for (const [value] of env.fetch.mock.calls) {
    expect(value).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
  }
  const status = await env.message('SHELL_STATUS');
  expect(status).toHaveBeenCalledExactlyOnceWith({
    ready: true,
    storageAccessible: true,
    version,
    workerVersion: version,
    fallback: false,
  });
  expect(env.self.skipWaiting).not.toHaveBeenCalled();
  expect(env.self.clients.claim).not.toHaveBeenCalled();
});

it.each([
  [
    'corrupt bytes',
    () => new Response('corrupt', { headers: { 'content-type': 'text/html' } }),
  ],
  [
    'wrong MIME essence',
    () =>
      new Response(bodies.get('/index.html'), {
        headers: { 'content-type': 'text/htmljunk' },
      }),
  ],
  [
    'failed response',
    () =>
      new Response('unavailable', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      }),
  ],
  ['missing MIME', () => new Response(new Uint8Array([1]))],
  [
    'oversized body',
    () =>
      new Response('x'.repeat(2 * 1024 * 1024 + 1), {
        headers: { 'content-type': 'text/html' },
      }),
  ],
] as const)(
  'discards a failed candidate (%s) while preserving unrelated storage',
  async (_label, response) => {
    const env = worker();
    const unrelated = await env.caches.open('unrelated-cache');
    await unrelated.put('/canary', new Response('keep'));
    env.fetch.mockResolvedValueOnce(response());
    await expect(env.dispatch('install')).rejects.toThrow(
      'Unusable shell asset',
    );
    expect(env.stores.has(prefix + version)).toBe(false);
    expect(await (await unrelated.match('/canary'))?.text()).toBe('keep');
    expect(env.client.postMessage).toHaveBeenCalledWith({
      type: 'SHELL_UPDATE_FAILED',
    });
  },
);

it('deletes partial candidate writes when a later download fails', async () => {
  const env = worker();
  env.fetch
    .mockResolvedValueOnce(
      new Response(bodies.get('/index.html'), {
        headers: { 'content-type': 'text/html' },
      }),
    )
    .mockRejectedValueOnce(new Error('offline'));
  await expect(env.dispatch('install')).rejects.toThrow('offline');
  expect(env.stores.has(prefix + version)).toBe(false);
  expect(env.client.postMessage).toHaveBeenCalledWith({
    type: 'SHELL_UPDATE_FAILED',
  });
});

it('fetches shell assets concurrently up to maxInstallConcurrency while preserving fetch order', async () => {
  const assetBodies = new Map(bodies);
  const assets = [...release.assets];
  for (let i = assets.length; i < 16; i++) {
    const url = '/assets/pool-' + i + '.js';
    const body = '/* synthetic pool asset ' + i + ' */';
    assetBodies.set(url, body);
    assets.push({
      url,
      hash: createHash('sha256').update(body).digest('hex'),
      type: 'javascript',
    });
  }
  const env = worker({ version, assets }, assetBodies);
  let inFlight = 0;
  let maxConcurrent = 0;
  const deferred: { path: string; resolve: (response: Response) => void }[] =
    [];
  env.fetch.mockImplementation((input: WorkerRequest) => {
    const path = new URL(input.url).pathname;
    inFlight++;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    return new Promise<Response>((resolve) => {
      deferred.push({
        path,
        resolve: (response) => {
          inFlight--;
          resolve(response);
        },
      });
    });
  });

  const installPromise = env.dispatch('install');
  await vi.waitFor(() => {
    expect(deferred.length).toBeGreaterThanOrEqual(maxInstallConcurrency);
  });
  expect(inFlight).toBe(maxInstallConcurrency);

  let resolved = 0;
  while (resolved < assets.length) {
    await vi.waitFor(
      () => {
        expect(deferred.length).toBeGreaterThan(0);
      },
      { interval: 10 },
    );
    const wave = deferred.splice(0, deferred.length);
    for (const entry of wave) {
      resolved++;
      entry.resolve(
        new Response(assetBodies.get(entry.path), {
          headers: {
            'content-type': entry.path.endsWith('.html')
              ? 'text/html'
              : entry.path.endsWith('.css')
                ? 'text/css'
                : 'text/javascript',
          },
        }),
      );
    }
  }

  await installPromise;
  expect(maxConcurrent).toBeGreaterThan(1);
  expect(maxConcurrent).toBeLessThanOrEqual(maxInstallConcurrency);
  expect(maxConcurrent).toBe(maxInstallConcurrency);
  expect(
    env.fetch.mock.calls.map(([value]) => new URL(value.url).pathname),
  ).toEqual(assets.map(({ url }) => url));
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: true, version, fallback: false }),
  );
});

it('rolls back cleanly without late cache writes when a concurrent fetch fails mid-wave', async () => {
  const assetBodies = new Map(bodies);
  const assets = [...release.assets];
  for (let i = assets.length; i < 10; i++) {
    const url = '/assets/rollback-' + i + '.js';
    const body = '/* synthetic rollback asset ' + i + ' */';
    assetBodies.set(url, body);
    assets.push({
      url,
      hash: createHash('sha256').update(body).digest('hex'),
      type: 'javascript',
    });
  }
  const env = worker({ version, assets }, assetBodies);
  const deferred: {
    path: string;
    resolve: (response: Response) => void;
    reject: (reason: Error) => void;
  }[] = [];
  env.fetch.mockImplementation((input: WorkerRequest) => {
    const path = new URL(input.url).pathname;
    return new Promise<Response>((resolve, reject) => {
      deferred.push({ path, resolve, reject });
    });
  });

  const installPromise = env.dispatch('install');
  await vi.waitFor(() => {
    expect(deferred).toHaveLength(maxInstallConcurrency);
  });

  const candidateCache = env.stores.get(prefix + version);
  expect(candidateCache).toBeDefined();

  // Fail one in-flight fetch while sibling fetches are still pending.
  let settled = false;
  void installPromise.catch(() => {
    settled = true;
  });
  deferred[1]!.reject(new Error('mid-wave network drop'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(settled).toBe(false);
  expect(env.fetch).toHaveBeenCalledTimes(maxInstallConcurrency);

  // Settle all remaining sibling fetches with valid responses.
  for (const [index, entry] of deferred.entries()) {
    if (index === 1) continue;
    entry.resolve(
      new Response(assetBodies.get(entry.path), {
        headers: {
          'content-type': entry.path.endsWith('.html')
            ? 'text/html'
            : entry.path.endsWith('.css')
              ? 'text/css'
              : 'text/javascript',
        },
      }),
    );
  }

  await expect(installPromise).rejects.toThrow('mid-wave network drop');
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(env.fetch).toHaveBeenCalledTimes(maxInstallConcurrency);
  expect(candidateCache!.put).not.toHaveBeenCalled();
  expect(env.stores.has(prefix + version)).toBe(false);
  expect(env.client.postMessage).toHaveBeenCalledWith({
    type: 'SHELL_UPDATE_FAILED',
  });
});

it.each([
  'text/javascript',
  'application/javascript',
  'Text/JavaScript; charset=UTF-8',
])('accepts supported JavaScript MIME %s', async (mime) => {
  const env = worker();
  const cache = await env.seed();
  await cache.put(
    '/assets/app-a.js',
    new Response(bodies.get('/assets/app-a.js'), {
      headers: { 'content-type': mime },
    }),
  );
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: true }),
  );
});

it.each([
  ['invalid JSON', '{'],
  ['not an array', '{}'],
  ['empty asset list', '[]'],
  ['missing index', JSON.stringify(release.assets.slice(1))],
  ['duplicate asset', JSON.stringify([...release.assets, release.assets[0]])],
  [
    'nonpublic URL',
    JSON.stringify([
      ...release.assets,
      { url: '/api/private', hash: 'a'.repeat(64), type: 'javascript' },
    ]),
  ],
  [
    'invalid hash',
    JSON.stringify(
      release.assets.map((asset) => ({ ...asset, hash: 'invalid' })),
    ),
  ],
  [
    'incorrect type',
    JSON.stringify(
      release.assets.map((asset) => ({ ...asset, type: 'text/plain' })),
    ),
  ],
  ['null entry', JSON.stringify([...release.assets, null])],
])('rejects prior-shell metadata with %s', async (_label, metadata) => {
  const env = worker();
  const cache = await env.seed(priorVersion, 1);
  await setIndexHeader(cache, 'X-Intermed-Shell-Assets', metadata);
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({
      ready: false,
      storageAccessible: true,
      fallback: false,
    }),
  );
});

it('rejects modified current-release pins even when metadata and cached bytes agree', async () => {
  const env = worker();
  const cache = await env.seed();
  const changed = 'changed JavaScript';
  await cache.put(
    '/assets/app-a.js',
    new Response(changed, { headers: { 'content-type': 'text/javascript' } }),
  );
  await setIndexHeader(
    cache,
    'X-Intermed-Shell-Assets',
    JSON.stringify(
      release.assets.map((asset) =>
        asset.url.endsWith('.js')
          ? {
              ...asset,
              hash: createHash('sha256').update(changed).digest('hex'),
            }
          : asset,
      ),
    ),
  );
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: false }),
  );
});

it('rejects cache metadata naming a different version', async () => {
  const env = worker();
  const cache = await env.seed();
  await setIndexHeader(cache, 'X-Intermed-Shell-Version', priorVersion);
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: false }),
  );
});

it.each(['/index.html', '/assets/app-a.js', '/assets/app-a.css'])(
  'revalidates cached bytes for %s on every status request',
  async (path) => {
    const env = worker();
    const cache = await env.seed();
    expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
      expect.objectContaining({ ready: true }),
    );
    const response = await cache.match(path);
    await cache.put(
      path,
      new Response('corrupted after readiness', { headers: response!.headers }),
    );
    expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
      expect.objectContaining({ ready: false }),
    );
  },
);

it('selects the most recently activated prior release, ignoring insertion order and waiting candidates', async () => {
  const env = worker();
  await env.seed(priorVersion, 5);
  await env.seed('c'.repeat(20), 2);
  await env.seed('d'.repeat(20));
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({
      ready: true,
      version: priorVersion,
      workerVersion: version,
      fallback: true,
    }),
  );
});

it.each([undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
  'does not serve a prior release with invalid activation order %s',
  async (order) => {
    const env = worker();
    await env.seed(priorVersion, order);
    expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
      expect.objectContaining({ ready: false }),
    );
  },
);

it('prefers a usable current release over a later activation order in another cache', async () => {
  const env = worker();
  await env.seed();
  await env.seed(priorVersion, 99);
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: true, version, fallback: false }),
  );
});

it('distinguishes inaccessible storage from missing caches', async () => {
  const env = worker();
  env.caches.keys.mockRejectedValue(new Error('storage denied'));
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledExactlyOnceWith({
    ready: false,
    storageAccessible: false,
    version,
    workerVersion: version,
  });
});

it.each([
  request('/api/private'),
  request('/auth/session'),
  request('/patient/synthetic'),
  request('/assets/app-a.js.map'),
  request('/assets/nested/private.js'),
  request('https://external.example/assets/app-a.js'),
  request('/assets/app-a.js?query=value'),
  request('/search?x=1', { mode: 'navigate' }),
  request('/search?q=fictivol&x=1', { mode: 'navigate' }),
  request('/medication/synthetic-product?q=a&q=b', { mode: 'navigate' }),
  request('/assets/app-a.js?q=fictivol'),
  request('/assets/app-a.js', { method: 'POST' }),
  request('/assets/app-a.js', { method: 'HEAD' }),
  request('/assets/app-a.js', {
    headers: new Headers({ authorization: 'synthetic-test-value' }),
  }),
  request('/unknown', { mode: 'navigate' }),
  request('/unknown/', { mode: 'navigate' }),
  request('/status/extra/', { mode: 'navigate' }),
  request(`${origin}//`, { mode: 'navigate' }),
  request('/api/private/', { mode: 'navigate' }),
  request('/assets/app-a.js/'),
  request('/index.html/'),
  request('https://external.example/search/', { mode: 'navigate' }),
  request('/search/?x=1', { mode: 'navigate' }),
  request('/search/?q=fictivol&x=1', { mode: 'navigate' }),
  request('/search/?q=a&q=b', { mode: 'navigate' }),
  request('/status'),
  request('/status/'),
  request('/search/'),
])('does not intercept excluded request $method $url', async (input) => {
  const env = worker();
  expect(await env.dispatch('fetch', { request: input })).toBeUndefined();
  expect(env.caches.keys).not.toHaveBeenCalled();
  expect(env.fetch).not.toHaveBeenCalled();
});

it.each([
  '/',
  '/status',
  '/status/',
  '/status//',
  '/search',
  '/search/',
  '/favorites',
  '/favorites/',
  '/calculators',
  '/calculators/',
  '/medication/synthetic-product',
  '/medication/synthetic-product/',
  '/search?q=fictivol',
  '/search/?q=fictivol',
  '/status?q=',
  '/status/?q=',
  '/?q=',
  '/medication/synthetic-product?q=fictivol',
  '/medication/synthetic-product/?q=fictivol',
])('serves verified index HTML for offline navigation to %s', async (path) => {
  const env = worker();
  await env.seed();
  const response = await env.dispatch('fetch', {
    request: request(path, { mode: 'navigate' }),
  });
  expect(await response?.text()).toBe(bodies.get('/index.html'));
  expect(env.fetch).not.toHaveBeenCalled();
});

it.each([
  ['production', '/interactions/', false],
  ['reference', '/calculators/', false],
  ['reference', '/interactions/', false],
  ['reference', '/search/', true],
  ['clinical-preview', '/interactions/', true],
  ['clinical-preview', '/calculators/', true],
] as const)(
  'enforces mode %s navigation allowlist for trailing-slash route %s',
  async (mode, path, allowed) => {
    const env = worker(release, bodies, mode);
    await env.seed();
    const response = await env.dispatch('fetch', {
      request: request(path, { mode: 'navigate' }),
    });
    if (allowed) {
      expect(await response?.text()).toBe(bodies.get('/index.html'));
    } else {
      expect(response).toBeUndefined();
      expect(env.caches.keys).not.toHaveBeenCalled();
    }
    expect(env.fetch).not.toHaveBeenCalled();
  },
);

it('validates the requested static asset and index without reading unrelated cached bodies', async () => {
  const env = worker();
  const cache = await env.seed();
  cache.match.mockClear();
  const response = await env.dispatch('fetch', {
    request: request('/assets/app-a.js'),
  });
  expect(await response?.text()).toBe(bodies.get('/assets/app-a.js'));
  expect(cache.match.mock.calls).toEqual([
    ['/index.html'],
    ['/assets/app-a.js'],
  ]);
  expect(env.fetch).not.toHaveBeenCalled();
});

it.each(['corruption', 'missing asset', 'storage denial'])(
  'falls back to network without caching an unverified response after %s',
  async (failure) => {
    const env = worker();
    const cache = await env.seed();
    if (failure === 'corruption')
      await cache.put(
        '/assets/app-a.js',
        new Response('corrupt', {
          headers: { 'content-type': 'text/javascript' },
        }),
      );
    if (failure === 'missing asset') cache.responses.delete('/assets/app-a.js');
    if (failure === 'storage denial')
      env.caches.keys.mockRejectedValue(new Error('denied'));
    cache.put.mockClear();
    const input = request('/assets/app-a.js');
    const response = await env.dispatch('fetch', { request: input });
    expect(await response?.text()).toBe(bodies.get('/assets/app-a.js'));
    expect(env.fetch).toHaveBeenCalledExactlyOnceWith(input);
    expect(cache.put).not.toHaveBeenCalled();
  },
);

it('refuses activation with multiple in-scope windows', async () => {
  const env = worker();
  await env.seed();
  env.self.clients.matchAll.mockResolvedValue([
    env.client,
    { ...env.client, url: `${origin}/` },
  ]);
  await env.message('ACTIVATE_SHELL');
  expect(env.client.postMessage).toHaveBeenCalledWith({
    type: 'SHELL_ACTIVATION_BLOCKED',
  });
  expect(env.self.skipWaiting).not.toHaveBeenCalled();
});

it('activates only on request and excludes out-of-scope windows from the tab count', async () => {
  const env = worker();
  await env.seed();
  env.self.clients.matchAll.mockResolvedValue([
    env.client,
    { ...env.client, url: 'https://external.example/' },
  ]);
  await env.message('ACTIVATE_SHELL');
  expect(env.self.skipWaiting).toHaveBeenCalledOnce();
  expect(env.self.clients.matchAll).toHaveBeenCalledWith({
    type: 'window',
    includeUncontrolled: true,
  });
});

it.each(['missing bytes', 'storage denial'])(
  'reports failed activation after %s',
  async (failure) => {
    const env = worker();
    if (failure === 'storage denial')
      env.caches.has.mockRejectedValue(new Error('denied'));
    await env.message('ACTIVATE_SHELL');
    expect(env.client.postMessage).toHaveBeenCalledWith({
      type: 'SHELL_UPDATE_FAILED',
    });
    expect(env.self.skipWaiting).not.toHaveBeenCalled();
  },
);

it('native activation retains the designated prior shell and unrelated storage', async () => {
  const env = worker();
  const current = await env.seed();
  await env.seed(priorVersion, 3);
  await env.seed('c'.repeat(20), 2);
  await env.caches.open('unrelated-cache');
  await env.caches.open(`${prefix}not-a-release`);
  await setIndexHeader(current, 'X-Intermed-Prior-Shell', priorVersion);
  await env.dispatch('activate');
  expect([...env.stores.keys()]).toEqual([
    prefix + version,
    prefix + priorVersion,
    'unrelated-cache',
    `${prefix}not-a-release`,
  ]);
  expect(
    (await current.match('/index.html'))?.headers.get(
      'X-Intermed-Activation-Order',
    ),
  ).toBe('4');
  expect(env.self.clients.claim).toHaveBeenCalledOnce();
});

it('native activation after eviction preserves a usable prior release', async () => {
  const env = worker();
  await env.seed(priorVersion, 1);
  await env.dispatch('activate');
  expect(env.caches.delete).not.toHaveBeenCalled();
  expect(env.self.clients.claim).toHaveBeenCalledOnce();
  expect(env.client.postMessage).toHaveBeenCalledWith({
    type: 'SHELL_UPDATE_FAILED',
  });
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({
      ready: true,
      version: priorVersion,
      fallback: true,
    }),
  );
});

it('explicit repair preserves other candidate caches and acknowledges completion without activating', async () => {
  const env = worker();
  await env.seed(priorVersion, 1);
  await env.caches.open('unrelated-cache');
  await env.message('REPAIR_SHELL');
  expect(env.client.postMessage).toHaveBeenCalledWith({
    type: 'SHELL_REPAIRED',
  });
  expect(env.caches.delete).not.toHaveBeenCalled();
  expect(env.self.skipWaiting).not.toHaveBeenCalled();
  expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
    expect.objectContaining({ ready: true, version }),
  );
});

it('reports repair download failure without declaring success', async () => {
  const env = worker();
  env.fetch.mockRejectedValue(new Error('offline'));
  await env.message('REPAIR_SHELL');
  expect(env.client.postMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'SHELL_REPAIR_FAILED',
  });
});

// Unique URLs and valid pins ensure only the count distinguishes these fixtures.
it.each([
  [24, true],
  [25, false],
] as const)(
  'prior release with %i assets has readiness %s',
  async (count, ready) => {
    const assetBodies = new Map(bodies);
    const assets = [...release.assets];
    for (let i = assets.length; i < count; i++) {
      const url = '/assets/budget-' + i + '.js';
      const body = '/* synthetic budget asset ' + i + ' */';
      assetBodies.set(url, body);
      assets.push({
        url,
        hash: createHash('sha256').update(body).digest('hex'),
        type: 'javascript',
      });
    }
    const env = worker({ version, assets }, assetBodies);
    const cache = await env.seed(priorVersion, 1);
    expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
      expect.objectContaining({
        ready,
        storageAccessible: true,
        fallback: ready,
      }),
    );
    if (ready) {
      // The last asset must be verified too, even when the release is at the cap.
      const last = assets.at(-1)!;
      await cache.put(
        last.url,
        new Response('damaged', {
          headers: { 'content-type': 'text/javascript' },
        }),
      );
      expect(await env.message('SHELL_STATUS')).toHaveBeenCalledWith(
        expect.objectContaining({ ready: false, fallback: false }),
      );
    }
  },
);
