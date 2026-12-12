import { expect, it } from 'vitest';
import {
  evaluateSourcePermission,
  type SourcePermissionRecord,
} from '../../packages/domain/src/source-permission';

const now = '2026-10-10T12:00:00.000Z';
const request = {
  sourceKey: 'fictional-source',
  sourceVersion: 'fictional-v1',
  use: 'offline-cache',
} as const;

const record: SourcePermissionRecord = {
  sourceKey: 'fictional-source',
  sourceVersion: 'fictional-v1',
  state: 'approved',
  rightsStatus: 'granted',
  grantedAt: '2026-10-01T00:00:00.000Z',
  expiresAt: '2026-11-01T00:00:00.000Z',
  allowedUses: ['display', 'offline-cache'],
  prohibitedUses: [],
  rightsReference: 'FICTIONAL-RIGHTS',
  clinicalReviewReference: 'FICTIONAL-REVIEW',
};

it('only permits the exact reviewed source version and an explicitly allowed use', () => {
  expect(evaluateSourcePermission(record, request, now)).toBe('permitted');
  expect(
    evaluateSourcePermission(
      record,
      { ...request, use: 'redistribution' },
      now,
    ),
  ).toBe('use-not-approved');
  expect(
    evaluateSourcePermission(
      record,
      { ...request, sourceVersion: 'fictional-v2' },
      now,
    ),
  ).toBe('source-mismatch');
});

it('denies pending and revoked decisions and missing evidence', () => {
  expect(evaluateSourcePermission(null, request, now)).toBe('not-approved');
  expect(
    evaluateSourcePermission({ ...record, state: 'revoked' }, request, now),
  ).toBe('not-approved');
  expect(
    evaluateSourcePermission(
      { ...record, rightsStatus: 'unresolved' },
      request,
      now,
    ),
  ).toBe('not-approved');
  expect(
    evaluateSourcePermission(
      { ...record, clinicalReviewReference: ' ' },
      request,
      now,
    ),
  ).toBe('missing-evidence');
});

it('denies prohibited use even if it is also on the allow list', () => {
  expect(
    evaluateSourcePermission(
      { ...record, prohibitedUses: ['offline-cache'] },
      request,
      now,
    ),
  ).toBe('use-not-approved');
});

it('fails closed at expiry, before permission starts, and on invalid timestamps', () => {
  expect(evaluateSourcePermission(record, request, record.expiresAt)).toBe(
    'outside-validity',
  );
  expect(
    evaluateSourcePermission(record, request, '2026-09-30T00:00:00.000Z'),
  ).toBe('outside-validity');
  expect(
    evaluateSourcePermission(
      { ...record, expiresAt: '2026-11-31T00:00:00.000Z' },
      request,
      now,
    ),
  ).toBe('invalid-validity');
  expect(evaluateSourcePermission(record, request, 'not-a-date')).toBe(
    'invalid-validity',
  );
});

it.each([
  { state: 'pending' },
  { rightsStatus: 'denied' },
  { rightsStatus: 'expired' },
] as const)('rejects explicit non-approved decision state %j', (override) => {
  expect(
    evaluateSourcePermission({ ...record, ...override }, request, now),
  ).toBe('not-approved');
});
