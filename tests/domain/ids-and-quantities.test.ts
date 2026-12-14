import { expect, it } from 'vitest';
import {
  assessUnit,
  deriveStableId,
  normalizeDecimalToken,
  parseStableId,
} from '@intermed/domain';
import {
  MAX_SOURCE_ID_LENGTH,
  MAX_SOURCE_RECORD_KEY_LENGTH,
} from '../../packages/domain/src/ids';

it('derives the same canonical product id for the same source key', () => {
  const first = deriveStableId(
    'MedicationProduct',
    'source.synthetic',
    'SP-FICT-1',
  );
  const second = deriveStableId(
    'MedicationProduct',
    'source.synthetic',
    'SP-FICT-1',
  );
  expect(first).toEqual({ ok: true, id: second.ok ? second.id : '' });
  expect(first.ok && second.ok && first.id === second.id).toBe(true);
});

it('does not collapse distinct source keys that share a commercial name', () => {
  const low = deriveStableId(
    'MedicationProduct',
    'source.synthetic',
    'SP-SYN-10',
  );
  const high = deriveStableId(
    'MedicationProduct',
    'source.synthetic',
    'SP-SYN-20',
  );
  expect(low.ok).toBe(true);
  expect(high.ok).toBe(true);
  if (!low.ok || !high.ok) return;
  expect(low.id).not.toBe(high.id);
  expect(String(low.id)).not.toContain('Synthetica');
  expect(String(high.id)).not.toContain('Synthetica');
});

it('keeps product and ingredient ids distinct for one source key', () => {
  const product = deriveStableId(
    'MedicationProduct',
    'source.synthetic',
    'ROW-1',
  );
  const ingredient = deriveStableId(
    'ActiveIngredient',
    'source.synthetic',
    'ROW-1',
  );
  expect(
    product.ok && ingredient.ok && String(product.id) !== String(ingredient.id),
  ).toBe(true);
});

it('rejects a blank source key instead of inventing an id', () => {
  expect(
    deriveStableId('MedicationProduct', 'source.synthetic', '   '),
  ).toEqual({
    ok: false,
    issues: [{ code: 'empty-source-key', field: 'sourceRecordKey' }],
  });
});

it('round-trips a derived id back to its source key', () => {
  const derived = deriveStableId('DosageForm', 'source.synthetic', 'FORM-TAB');
  expect(derived.ok).toBe(true);
  if (!derived.ok) return;
  expect(parseStableId('DosageForm', derived.id)).toEqual({
    ok: true,
    id: derived.id,
    sourceId: 'source.synthetic',
    sourceRecordKey: 'FORM-TAB',
  });
});

it('enforces length limits on sourceId and sourceRecordKey', () => {
  expect(MAX_SOURCE_ID_LENGTH).toBe(64);
  expect(MAX_SOURCE_RECORD_KEY_LENGTH).toBe(128);

  const exactSource = 's'.repeat(MAX_SOURCE_ID_LENGTH);
  const exactKey = 'K'.repeat(MAX_SOURCE_RECORD_KEY_LENGTH);
  const okDerived = deriveStableId('MedicationProduct', exactSource, exactKey);
  expect(okDerived.ok).toBe(true);
  if (okDerived.ok) {
    expect(parseStableId('MedicationProduct', okDerived.id)).toEqual({
      ok: true,
      id: okDerived.id,
      sourceId: exactSource,
      sourceRecordKey: exactKey,
    });
  }

  const tooLongSource = 's'.repeat(MAX_SOURCE_ID_LENGTH + 1);
  const tooLongKey = 'K'.repeat(MAX_SOURCE_RECORD_KEY_LENGTH + 1);
  expect(deriveStableId('MedicationProduct', tooLongSource, 'SP-1')).toEqual({
    ok: false,
    issues: [{ code: 'key-too-long', field: 'sourceId' }],
  });
  expect(
    deriveStableId('MedicationProduct', 'source.synthetic', tooLongKey),
  ).toEqual({
    ok: false,
    issues: [{ code: 'key-too-long', field: 'sourceRecordKey' }],
  });
  expect(
    parseStableId(
      'MedicationProduct',
      `mp\u001f${tooLongSource}\u001f${tooLongKey}`,
    ),
  ).toEqual({
    ok: false,
    issues: [
      { code: 'key-too-long', field: 'sourceId' },
      { code: 'key-too-long', field: 'sourceRecordKey' },
    ],
  });
});

it('rejects internal whitespace, free text, bidi overrides, and Unicode control or format characters', () => {
  expect(
    deriveStableId(
      'MedicationProduct',
      'source.synthetic',
      'SP FICTIVOL free text',
    ),
  ).toEqual({
    ok: false,
    issues: [{ code: 'invalid-key-character', field: 'sourceRecordKey' }],
  });
  expect(
    parseStableId(
      'MedicationProduct',
      'mp\u001fsource synthetic\u001fSP-FICTIVOL',
    ),
  ).toEqual({
    ok: false,
    issues: [{ code: 'invalid-key-character', field: 'sourceId' }],
  });

  for (const ch of ['\u202e', '\u2066', '\u200b', '\u0085', '\u0000']) {
    expect(
      deriveStableId('MedicationProduct', 'source.synthetic', `SP-${ch}1`),
    ).toEqual({
      ok: false,
      issues: [{ code: 'control-character-in-key', field: 'sourceRecordKey' }],
    });
    expect(
      parseStableId(
        'MedicationProduct',
        `mp\u001fsource.synthetic\u001fSP-${ch}1`,
      ),
    ).toEqual({
      ok: false,
      issues: [{ code: 'control-character-in-key', field: 'sourceRecordKey' }],
    });
  }
});

it('accepts valid composite synthetic keys, gen-<sha256> keys, and Romanian NFC keys', () => {
  const cases = [
    ['MedicationIngredient', 'source.synthetic', 'SP-PLACEBEX+AI-PLACEBEXIUM'],
    ['DatasetVersion', 'ro.anm.fictiv', `gen-${'a'.repeat(64)}`],
    ['MedicationProduct', 'ro.anm.fictiv', 'produs-șțăâî-01:2026/01_v1'],
  ] as const;

  for (const [kind, sourceId, sourceRecordKey] of cases) {
    const derived = deriveStableId(kind, sourceId, sourceRecordKey);
    expect(derived.ok).toBe(true);
    if (!derived.ok) continue;
    expect(parseStableId(kind, derived.id)).toEqual({
      ok: true,
      id: derived.id,
      sourceId,
      sourceRecordKey,
    });
  }
});

it('keeps a decimal comma verbatim and normalizes only an unambiguous token', () => {
  expect(normalizeDecimalToken('0,5')).toEqual({
    status: 'present',
    value: '0.5',
  });
  expect(normalizeDecimalToken('1.50')).toEqual({
    status: 'present',
    value: '1.50',
  });
});

it('does not choose a value for an ambiguous thousands-or-decimal token', () => {
  expect(normalizeDecimalToken('1.000')).toEqual({
    status: 'unknown',
    reason: 'ambiguous-decimal',
  });
  expect(normalizeDecimalToken('1,000')).toEqual({
    status: 'unknown',
    reason: 'ambiguous-decimal',
  });
});

it('preserves an unrecognized unit token and does not convert it', () => {
  expect(assessUnit({ status: 'present', value: 'xyz-not-a-unit' })).toEqual({
    status: 'invalid',
    sourceText: 'xyz-not-a-unit',
    reason: 'not-a-unit-token',
  });
  expect(assessUnit({ status: 'present', value: 'mg' })).toEqual({
    status: 'present',
    sourceText: 'mg',
  });
  expect(assessUnit({ status: 'present', value: 'µg' })).toEqual({
    status: 'present',
    sourceText: 'µg',
  });
  expect(assessUnit({ status: 'missing' })).toEqual({ status: 'missing' });
});
