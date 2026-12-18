import { build } from 'vite';

await build({
  configFile: false,
  ssr: { noExternal: ['@intermed/domain'] },
  build: {
    ssr: 'scripts/publish-anmdmr-shell-test.ts',
    outDir: 'dist/anmdmr-shell-test-publication',
    emptyOutDir: true,
  },
});
