import { expect, it } from 'vitest';
import {
  canonicalJson,
  catalogueFingerprint,
  fingerprint,
  presentField,
  sealCatalogue,
  type MedicationCatalogueSnapshot,
} from '@intermed/domain';
import {
  document,
  emptyCatalogue,
  ingredient,
  join,
  product,
} from './builders';

/** Reference BigInt FNV-1a 64-bit implementation matching the original algorithm. */
function referenceBigIntFingerprint(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const char of text) {
    const point = char.codePointAt(0);
    if (point === undefined) continue;
    hash ^= BigInt(point);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function referenceOrderValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(referenceOrderValue);
  if (!isRecord(value)) return value;
  const ordered: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort())
    ordered[key] = referenceOrderValue(value[key]);
  return ordered;
}

function referenceCanonicalJson(value: unknown): string {
  return JSON.stringify(referenceOrderValue(value)) ?? 'null';
}

function referenceCatalogueFingerprint(
  snapshot: MedicationCatalogueSnapshot,
): string {
  const versions = Array.isArray(snapshot?.datasetVersions)
    ? snapshot.datasetVersions
    : [];
  const cleared = {
    ...snapshot,
    datasetVersions: versions.map((version) =>
      isRecord(version) ? { ...version, checksum: '' } : version,
    ),
  };
  return referenceBigIntFingerprint(referenceCanonicalJson(cleared));
}

it('matches the BigInt FNV-1a 64-bit reference across ASCII, Romanian diacritics, surrogate pairs and escapes', () => {
  const samples = [
    '',
    'a',
    'InterMED medication catalogue',
    'Mărinox Șintetica Țiplex Îmagivol Âmbra ĂÂÎȘȚ şţŞŢ',
    'Surrogate pairs: \u{1F48A} \u{1F9EC} \u{1D11E} \u{20000}',
    'Lone surrogates: \ud800 \udfff \ud800x',
    'Escapes: "quotes" \\backslash\\ \n\r\t\b\f \u0000\u001f',
    '{"a":1,"b":[true,false,null,"șțăâî\u{1F48A}"]}',
  ];

  for (const sample of samples) {
    const actual = fingerprint(sample);
    const expected = referenceBigIntFingerprint(sample);
    expect(actual).toMatch(/^[0-9a-f]{16}$/);
    expect(actual).toBe(expected);
  }
});

it('matches canonicalJson reference across nested objects, arrays, numbers, omitted values and strings', () => {
  const cases: unknown[] = [
    null,
    undefined,
    true,
    false,
    0,
    -0,
    42,
    -3.14159,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    '',
    'plain ascii',
    'Mărinox Șintetica Țiplex \u{1F48A}',
    'line1\n"quoted"\t\\slash\\\u0007\ud800',
    [1, undefined, null, 'two', { z: 1, a: undefined, m: [true, false] }],
    { nested: { 10: 'ten', 2: 'two', '02': 'not an array index', a: 0 } },
    {
      zeta: 'last',
      alpha: {
        d: [undefined, 0, -0, Number.NaN],
        b: 'Mărinox \u{1F48A}',
        a: 'first',
        omitted: undefined,
      },
      middle: 'mid',
    },
  ];

  for (const sample of cases) {
    expect(canonicalJson(sample)).toBe(referenceCanonicalJson(sample));
  }
});

it('produces bit-for-bit identical catalogueFingerprint digests to the BigInt reference', () => {
  const baseEmpty = sealCatalogue(emptyCatalogue());
  expect(catalogueFingerprint(baseEmpty)).toBe(
    referenceCatalogueFingerprint(baseEmpty),
  );

  const prodA = product('SP-RO-1', 'Mărinox "Forte" \u{1F48A}', {
    originalDciText: presentField('Șinteticum Țiplex \\ 500 mg\noral'),
  });
  const prodB = product('SP-RO-2', 'Îmagivol Âmbra ĂÂÎȘȚ');
  const ingA = ingredient('AI-RO-1', 'Șinteticum \u{1F9EC}', {
    synonyms: ['șint', 'țip', 'line\tbreak'],
  });
  const snapshot = sealCatalogue(
    emptyCatalogue({
      products: [prodA, prodB],
      activeIngredients: [ingA],
      medicationIngredients: [
        join('MI-RO-1', prodA.id, 'Șinteticum', {
          ingredientId: presentField(ingA.id),
          mappingStatus: 'confirmed',
        }),
      ],
      regulatoryDocuments: [document('RD-RO-1', prodA.id)],
    }),
  );

  const digest = catalogueFingerprint(snapshot);
  expect(digest).toMatch(/^[0-9a-f]{16}$/);
  expect(digest).toBe(referenceCatalogueFingerprint(snapshot));
  expect(snapshot.datasetVersions[0]?.checksum).toBe(digest);
});
