import { describe, expect, it } from 'vitest';
import viteConfig, {
  localStoreHarnessPlugin,
  releaseProfilePlugin,
} from '../apps/web/vite.config';

describe('release profile Vite plugin', () => {
  it('rewrites index.html metadata to library-retrieval wording for reference builds', () => {
    const plugin = releaseProfilePlugin('reference');
    const transform = plugin.transformIndexHtml;
    if (!transform || typeof transform !== 'object') {
      throw new Error('Expected an index HTML transform plugin');
    }
    const html = transform.handler.call(
      {} as ThisParameterType<typeof transform.handler>,
      '<title>InterMED · Development</title><meta name="description" content="InterMED development shell. Not for clinical use." /><meta name="apple-mobile-web-app-title" content="InterMED Dev" />',
      {} as Parameters<typeof transform.handler>[1],
    );
    expect(html).toContain('<title>InterMED · Medication Reference</title>');
    expect(html).toContain('InterMED offline Romanian medication reference');
    expect(html).not.toContain('InterMED · Development');
  });

  it('rejects clinical-preview module resolution during a reference build', () => {
    const plugin = releaseProfilePlugin('reference');
    const resolveId = plugin.resolveId;
    if (typeof resolveId !== 'function') {
      throw new Error('Expected a resolveId hook');
    }
    const extraOptions = {
      attributes: {},
      isEntry: false,
    } as Parameters<typeof resolveId>[2];
    expect(() =>
      resolveId.call(
        {} as ThisParameterType<typeof resolveId>,
        './CalculatorsPage',
        undefined,
        extraOptions,
      ),
    ).toThrow(/Reference build cannot import clinical-preview module/);
    expect(() =>
      resolveId.call(
        {} as ThisParameterType<typeof resolveId>,
        '../application/diagnostic-formulas',
        undefined,
        extraOptions,
      ),
    ).toThrow(/Reference build cannot import clinical-preview module/);
  });

  it('rejects emitted reference chunks containing calculator or interaction domain modules', () => {
    const plugin = releaseProfilePlugin('reference');
    const generateBundle = plugin.generateBundle;
    if (typeof generateBundle !== 'function') {
      throw new Error('Expected a generateBundle hook');
    }
    expect(() =>
      generateBundle.call(
        {} as ThisParameterType<typeof generateBundle>,
        {} as Parameters<typeof generateBundle>[0],
        {
          'assets/index.js': {
            type: 'chunk',
            fileName: 'assets/index.js',
            code: 'export const x = 1;',
            modules: {
              '/repo/packages/domain/src/calculators/bmi-bsa.ts': {},
            },
          },
        } as unknown as Parameters<typeof generateBundle>[1],
        false,
      ),
    ).toThrow(/Reference build emitted forbidden clinical module/);
    expect(() =>
      generateBundle.call(
        {} as ThisParameterType<typeof generateBundle>,
        {} as Parameters<typeof generateBundle>[0],
        {
          'assets/index.js': {
            type: 'chunk',
            fileName: 'assets/index.js',
            code: 'const route = "/calculators";',
            modules: {},
          },
        } as unknown as Parameters<typeof generateBundle>[1],
        false,
      ),
    ).toThrow(/forbidden "\/calculators" route/);
  });
});

describe('local-store harness Vite plugin', () => {
  it('does not include the harness in a production build even when the flag is inherited', () => {
    const plugin = localStoreHarnessPlugin('production', {
      INTERMED_LOCAL_STORE_HARNESS: '1',
    });
    const transform = plugin.transformIndexHtml;

    if (!transform || typeof transform !== 'object') {
      throw new Error('Expected an index HTML transform plugin');
    }

    expect(
      transform.handler.call(
        {} as ThisParameterType<typeof transform.handler>,
        '<html></html>',
        {} as Parameters<typeof transform.handler>[1],
      ),
    ).toEqual([]);
  });

  it('includes the harness only for the explicit harness mode', () => {
    const plugin = localStoreHarnessPlugin('harness', {
      INTERMED_LOCAL_STORE_HARNESS: '1',
    });
    const transform = plugin.transformIndexHtml;

    if (!transform || typeof transform !== 'object') {
      throw new Error('Expected an index HTML transform plugin');
    }

    expect(
      transform.handler.call(
        {} as ThisParameterType<typeof transform.handler>,
        '<html></html>',
        {} as Parameters<typeof transform.handler>[1],
      ),
    ).toEqual([
      {
        tag: 'script',
        attrs: {
          type: 'module',
          src: '/src/dev/local-store-harness.ts',
        },
        injectTo: 'head-prepend',
      },
    ]);
  });
});

describe('web Vite build vendor code splitting', () => {
  it('configures Rolldown codeSplitting.groups without deprecated rollupOptions', () => {
    const config = viteConfig({ command: 'build', mode: 'production' });

    expect(config.build?.rollupOptions).toBeUndefined();

    const output = config.build?.rolldownOptions?.output;
    if (!output || Array.isArray(output)) {
      throw new Error('Expected a single Rolldown output configuration object');
    }

    const codeSplitting = output.codeSplitting;
    if (!codeSplitting || typeof codeSplitting !== 'object') {
      throw new Error('Expected Rolldown codeSplitting configuration object');
    }

    const groups = codeSplitting.groups;
    if (!groups) {
      throw new Error('Expected Rolldown codeSplitting.groups to be defined');
    }

    expect(groups.map((group) => group.name)).toEqual([
      'framework-vendor',
      'dexie-vendor',
      'zod-vendor',
    ]);

    const byName = new Map(
      groups.map((group) => {
        if (typeof group.name !== 'string' || !(group.test instanceof RegExp)) {
          throw new Error(
            'Expected each vendor group to define a string name and RegExp test',
          );
        }
        return [group.name, group.test] as const;
      }),
    );

    const frameworkTest = byName.get('framework-vendor')!;
    const dexieTest = byName.get('dexie-vendor')!;
    const zodTest = byName.get('zod-vendor')!;

    for (const sample of [
      '/repo/node_modules/react/index.js',
      '/repo/node_modules/react-dom/client.js',
      '/repo/node_modules/scheduler/index.js',
      '/repo/node_modules/react-router/dist/index.mjs',
      'C:\\repo\\node_modules\\react\\index.js',
      'C:\\repo\\node_modules\\react-router\\dist\\index.mjs',
    ]) {
      expect(frameworkTest.test(sample)).toBe(true);
      expect(dexieTest.test(sample)).toBe(false);
      expect(zodTest.test(sample)).toBe(false);
    }

    for (const sample of [
      '/repo/node_modules/dexie/dist/dexie.mjs',
      'C:\\repo\\node_modules\\dexie\\dist\\dexie.mjs',
    ]) {
      expect(dexieTest.test(sample)).toBe(true);
      expect(frameworkTest.test(sample)).toBe(false);
      expect(zodTest.test(sample)).toBe(false);
    }

    for (const sample of [
      '/repo/node_modules/zod/lib/index.mjs',
      'C:\\repo\\node_modules\\zod\\lib\\index.mjs',
    ]) {
      expect(zodTest.test(sample)).toBe(true);
      expect(frameworkTest.test(sample)).toBe(false);
      expect(dexieTest.test(sample)).toBe(false);
    }

    expect(frameworkTest.test('/repo/apps/web/src/App.tsx')).toBe(false);
    expect(dexieTest.test('/repo/apps/web/src/App.tsx')).toBe(false);
    expect(zodTest.test('/repo/apps/web/src/App.tsx')).toBe(false);
  });
});
