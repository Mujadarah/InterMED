import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyReferenceBundle } from '../scripts/verify-reference-bundle.mjs';

const temporaryDirectories: string[] = [];

async function fakeDistDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'intermed-ref-bundle-'));
  temporaryDirectories.push(directory);
  return directory;
}

async function writeMinimalCleanBundle(directory: string, assetCount = 15) {
  await writeFile(
    join(directory, 'index.html'),
    '<!doctype html><title>InterMED · Medication Reference</title>',
  );
  await writeFile(
    join(directory, 'manifest.webmanifest'),
    JSON.stringify({ name: 'InterMED Medication Reference' }),
  );
  const assets = Array.from({ length: assetCount }, (_, index) => ({
    url: `/assets/a${index}.js`,
    hash: '0'.repeat(64),
    type: 'javascript',
  }));
  await writeFile(
    join(directory, 'sw.js'),
    `'use strict';\nconst SHELL = ${JSON.stringify({ version: '1'.repeat(20), assets })};\nconst shellRoute = path => path === '/';\n`,
  );
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('verify-reference-bundle', () => {
  it('passes a clean reference bundle within the 16-asset precache budget', async () => {
    const dir = await fakeDistDirectory();
    await writeMinimalCleanBundle(dir, 15);
    const result = await verifyReferenceBundle(dir);
    expect(result.violations).toEqual([]);
    expect(result.precacheAssetCount).toBe(15);
  });

  it('rejects a bundle containing /calculators or calculator/interaction symbols', async () => {
    const dir = await fakeDistDirectory();
    await writeMinimalCleanBundle(dir);
    await writeFile(
      join(dir, 'app.js'),
      'const route = "/calculators"; const fn = evaluateInteractions;',
    );
    const result = await verifyReferenceBundle(dir);
    expect(result.violations.join('\n')).toContain('/calculators route');
    expect(result.violations.join('\n')).toContain(
      'evaluateInteractions symbol',
    );
  });

  it('rejects clinical decision-support claims in emitted bundle copy', async () => {
    const dir = await fakeDistDirectory();
    await writeMinimalCleanBundle(dir);
    await writeFile(
      join(dir, 'app.js'),
      'const copy = "Provides clinical decision support for dosing";',
    );
    const result = await verifyReferenceBundle(dir);
    expect(result.violations.join('\n')).toContain(
      'clinical decision support claim',
    );
  });

  it('rejects precache asset counts exceeding the 16-asset budget', async () => {
    const dir = await fakeDistDirectory();
    await writeMinimalCleanBundle(dir, 17);
    const result = await verifyReferenceBundle(dir);
    expect(result.violations.join('\n')).toContain(
      'precache asset count 17 exceeds budget of 16',
    );
  });
});
