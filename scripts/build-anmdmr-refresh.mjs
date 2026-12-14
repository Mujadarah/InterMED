import { build } from 'vite';

await build({
  configFile: false,
  ssr: { noExternal: ['@intermed/domain'] },
  build: {
    ssr: 'scripts/run-anmdmr-refresh.ts',
    outDir: 'dist/anmdmr-refresh',
    emptyOutDir: true,
  },
});
