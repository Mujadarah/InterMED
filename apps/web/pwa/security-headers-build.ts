import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import {
  buildSecurityHeadersManifest,
  renderHeadersFile,
} from '../security-headers.ts';

/**
 * Emit security-header files outside the public shell's precache list.
 * Cloudflare Pages serves existing assets before its default SPA fallback.
 */
export function securityHeadersBuild(connectOrigin?: string): Plugin {
  let outputDirectory = '';
  return {
    name: 'intermed-security-headers',
    apply: 'build',
    configResolved(config) {
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    async writeBundle() {
      await writeFile(
        resolve(outputDirectory, '_headers'),
        renderHeadersFile(connectOrigin),
      );
      await writeFile(
        resolve(outputDirectory, 'security-headers.json'),
        `${JSON.stringify(buildSecurityHeadersManifest(connectOrigin), null, 2)}\n`,
      );
    },
  };
}
