#!/usr/bin/env node
/**
 * Post-build verification of the public non-device `reference` bundle.
 *
 * Verifies that the built output directory (default: `apps/web/dist`):
 * 1. Exists and contains `index.html`, `sw.js`, and `manifest.webmanifest`.
 * 2. Contains zero `/calculators` routes, `CalculatorsPage` chunks,
 *    calculator formulas, or interaction-evaluation code.
 * 3. Contains zero diagnostic, therapeutic, or clinical decision-support claims.
 * 4. Keeps the PWA precache asset list within the 16-asset budget.
 *
 * Usage: `node scripts/verify-reference-bundle.mjs [directory]`
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const maxReferencePrecacheAssets = 16;

const forbiddenFilenames = [/CalculatorsPage/i];

const forbiddenCodeAndRoutePatterns = [
  { label: '/calculators route', pattern: /\/calculators\b/ },
  { label: 'CalculatorsPage symbol', pattern: /\bCalculatorsPage\b/ },
  { label: 'BMI formula id', pattern: /\bBMI_FORMULA\b/ },
  { label: 'Mosteller BSA formula id', pattern: /\bMOSTELLER_BSA_FORMULA\b/ },
  {
    label: 'CKD-EPI formula id',
    pattern: /\bCKD_EPI_2021_CREATININE_FORMULA\b/,
  },
  {
    label: 'Cockcroft-Gault formula id',
    pattern: /\bCOCKCROFT_GAULT_FORMULA\b/,
  },
  { label: 'FormulaRegistry symbol', pattern: /\bFormulaRegistry\b/ },
  { label: 'calculateFormula symbol', pattern: /\bcalculateFormula\b/ },
  { label: 'evaluateInteractions symbol', pattern: /\bevaluateInteractions\b/ },
  {
    label: 'assessInteractionPair symbol',
    pattern: /\bassessInteractionPair\b/,
  },
  { label: 'mergeProviderResults symbol', pattern: /\bmergeProviderResults\b/ },
  { label: 'bsa-mosteller formula id', pattern: /bsa-mosteller/ },
  { label: 'egfr-ckd-epi-2021-cr formula id', pattern: /egfr-ckd-epi-2021-cr/ },
  { label: 'crcl-cockcroft-gault formula id', pattern: /crcl-cockcroft-gault/ },
];

const forbiddenCopyPatterns = [
  {
    label: 'clinical decision support claim',
    pattern: /clinical decision[\s-]support/i,
  },
  { label: 'clinical guidance claim', pattern: /clinical guidance/i },
  {
    label: 'diagnostic recommendation claim',
    pattern: /diagnostic recommendation/i,
  },
  {
    label: 'therapeutic recommendation claim',
    pattern: /therapeutic recommendation/i,
  },
  { label: 'dose recommendation claim', pattern: /dose recommendation/i },
  {
    label: 'Open development calculators link',
    pattern: /Open development calculators/i,
  },
];

async function listFiles(directory) {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

export async function verifyReferenceBundle(directory) {
  const violations = [];
  let isDirectory = false;
  try {
    isDirectory = (await stat(directory)).isDirectory();
  } catch {
    isDirectory = false;
  }
  if (!isDirectory) {
    return {
      count: 0,
      precacheAssetCount: null,
      violations: [`missing build output directory: ${directory}`],
    };
  }

  const files = await listFiles(directory);
  const relativePaths = new Set(
    files.map((file) => relative(directory, file).replaceAll('\\', '/')),
  );

  for (const required of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (!relativePaths.has(required)) {
      violations.push(`missing required reference shell file: ${required}`);
    }
  }

  let precacheAssetCount = null;
  for (const file of files) {
    const rel = relative(directory, file).replaceAll('\\', '/');
    if (forbiddenFilenames.some((pattern) => pattern.test(rel))) {
      violations.push(`${rel}: forbidden clinical chunk filename`);
    }
    if (!/\.(?:html|js|css|json|webmanifest|txt)$/i.test(rel)) continue;
    const content = await readFile(file, 'utf8');
    for (const { label, pattern } of forbiddenCodeAndRoutePatterns) {
      if (pattern.test(content)) {
        violations.push(`${rel}: contains forbidden ${label}`);
      }
    }
    for (const { label, pattern } of forbiddenCopyPatterns) {
      if (pattern.test(content)) {
        violations.push(`${rel}: contains forbidden copy (${label})`);
      }
    }
    if (rel === 'sw.js') {
      const shellMatch = content.match(/const SHELL = (\{[\s\S]*?\});/);
      if (!shellMatch?.[1]) {
        violations.push('sw.js: unable to parse SHELL precache manifest');
      } else {
        const parsed = JSON.parse(shellMatch[1]);
        precacheAssetCount = Array.isArray(parsed.assets)
          ? parsed.assets.length
          : null;
        if (
          precacheAssetCount === null ||
          precacheAssetCount > maxReferencePrecacheAssets
        ) {
          violations.push(
            `sw.js: precache asset count ${String(precacheAssetCount)} exceeds budget of ${maxReferencePrecacheAssets}`,
          );
        }
      }
    }
  }

  return { count: files.length, precacheAssetCount, violations };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const target = resolve(
    process.argv[2] ?? join(repositoryRoot, 'apps/web/dist'),
  );
  const result = await verifyReferenceBundle(target);
  if (result.violations.length > 0) {
    console.error(
      `verify-reference-bundle: ${result.violations.length} violation(s) in ${target}:`,
    );
    for (const violation of result.violations) {
      console.error(`  ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `verify-reference-bundle: ${result.count} file(s) verified in ${target} (${result.precacheAssetCount}/${maxReferencePrecacheAssets} precached assets; zero calculators, interactions, or clinical decision-support claims).`,
  );
}
