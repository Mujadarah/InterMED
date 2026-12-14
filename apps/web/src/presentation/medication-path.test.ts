import { deriveStableId } from '@intermed/domain';
import { expect, it } from 'vitest';
import { medicationIdFromPathSegment, medicationPath } from './medication-path';

it('round trips the canonical ID, including Unicode and URL delimiters', () => {
  const product = deriveStableId(
    'MedicationProduct',
    'anm.românia',
    'CIM/?#%🙂',
  );
  if (!product.ok) throw new Error('test ID is invalid');
  const path = medicationPath(product.id);
  expect(path).toMatch(/^\/medication\/v1-[A-Za-z0-9_-]+$/);
  expect(medicationIdFromPathSegment(path.slice('/medication/'.length))).toBe(
    product.id,
  );
  expect(medicationIdFromPathSegment(product.id)).toBe(product.id);
});

it.each(['v1-', 'v1-++', 'v1-Zm9v', 'v1-_w'])(
  'rejects invalid URL tokens (%s)',
  (value) => {
    expect(medicationIdFromPathSegment(value)).toBe('');
  },
);
