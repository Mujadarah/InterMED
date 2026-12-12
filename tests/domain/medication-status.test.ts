import { describe, expect, it } from 'vitest';
import {
  classifyMedicationAvailability,
  isInactiveAuthorizationStatus,
  MEDICATION_STATUS_RULES_VERSION,
  MISSING,
  presentField,
  unknownField,
} from '@intermed/domain';
import { product as makeProduct } from './builders';

describe('medication availability classifier', () => {
  it('classifies active products with missing, unknown, blank, or active authorization status as active', () => {
    for (const authorizationStatus of [
      MISSING,
      unknownField('source-marked-unknown'),
      presentField('   '),
      presentField('Authorized'),
      presentField('Autorizat'),
      presentField('synthetic status text'),
    ]) {
      const result = classifyMedicationAvailability(
        makeProduct('SP-ACTIVE', 'Fictivol', {
          status: 'active',
          authorizationStatus,
        }),
      );
      expect(result.status).toBe('active');
      expect(result.isActive).toBe(true);
      expect(result.hasInactiveAuthorization).toBe(false);
      expect(result.rulesVersion).toBe(MEDICATION_STATUS_RULES_VERSION);
    }
  });

  it('classifies withdrawn, suspended, revoked, cancelled, and Romanian inactive authorization terms as withdrawn-or-suspended while preserving verbatim text', () => {
    const samples = [
      'Withdrawn by marketing authorization holder',
      'SUSPENDED',
      'Authorization revoked',
      'Cancelled',
      'Expired',
      'Retrasă din circulație',
      'Retras din piață',
      'Suspendată temporar',
      'Autorizație anulată',
      'Expirată',
      'Încetată',
    ];

    for (const raw of samples) {
      const result = classifyMedicationAvailability(
        makeProduct('SP-INACTIVE', 'Fictivol', {
          status: 'active',
          authorizationStatus: presentField(raw),
        }),
      );
      expect(result.status).toBe('withdrawn-or-suspended');
      expect(result.isActive).toBe(false);
      expect(result.hasInactiveAuthorization).toBe(true);
      expect(result.authorizationStatusText).toBe(raw);
      expect(isInactiveAuthorizationStatus(presentField(raw))).toBe(true);
    }
  });

  it('prioritizes removed and unresolved catalogue statuses while retaining verbatim authorization status metadata', () => {
    const removed = classifyMedicationAvailability(
      makeProduct('SP-REMOVED', 'Fictivol', {
        status: 'removed',
        authorizationStatus: presentField('Withdrawn'),
      }),
    );
    expect(removed).toMatchObject({
      status: 'removed',
      isActive: false,
      productStatus: 'removed',
      authorizationStatusText: 'Withdrawn',
      hasInactiveAuthorization: true,
    });

    const unresolved = classifyMedicationAvailability(
      makeProduct('SP-UNRESOLVED', 'Fictivol', {
        status: 'unresolved',
        authorizationStatus: MISSING,
      }),
    );
    expect(unresolved).toMatchObject({
      status: 'unresolved',
      isActive: false,
      productStatus: 'unresolved',
      authorizationStatusText: null,
      hasInactiveAuthorization: false,
    });
  });
});
