import type {
  RcpCrosswalkEntry,
  RcpEvidenceInput,
  RcpEvidenceDocumentInput,
} from './rcp-evidence-model.ts';
import { hashText } from './rcp-evidence-shared.ts';

function ingredient(name: string): RcpCrosswalkEntry {
  const label = 'fictional ' + name;
  const authority = {
    authoritySystem: 'fictional-authority',
    authorityIdentifier: 'FICT-' + name,
  };
  return {
    key: 'ingredient:' + name,
    label,
    aliases: [label],
    kind: 'single-ingredient',
    identityStatus:
      name === 'gamma' ? 'candidate-unverified' : 'exact-authority',
    ...authority,
    identityEvidence:
      name === 'gamma'
        ? []
        : [
            {
              ...authority,
              alias: label,
              method: 'authority-exact-public-alias',
              evidenceVersion: 'fictional-v1',
              reviewStatus: 'candidate-corroborated',
              sources: [
                {
                  url: 'https://example.invalid/fictional-table',
                  sha256: hashText(label),
                  locator: name,
                },
              ],
            },
          ],
  };
}

export const observations = ['original', 'refreshed', 'revised'] as const;

export function fictionalInput(
  observation: (typeof observations)[number],
): RcpEvidenceInput {
  const revised = observation === 'revised';
  function document(id: string, body: string): RcpEvidenceDocumentInput {
    const changed = revised && id === 'a';
    const text = `1. DENUMIREA COMERCIALĂ A MEDICAMENTULUI
FICT PRODUCT ORAL 1 mg comprimate filmate
2. COMPOZIŢIA CALITATIVĂ ŞI CANTITATIVĂ
Autorizaţie fictivă FICT-APP-A/01
4.5 Interacţiuni cu alte medicamente şi alte forme de interacţiune

${body}

4.6 Fertilitatea, sarcina și alăptarea
${changed ? 'Revizie fictivă' : ''}`;
    return {
      documentId: 'fictional-' + id,
      regulator: 'ANMDMR',
      jurisdiction: 'RO',
      documentType: 'RCP',
      language: 'ro',
      officialUrl: 'https://example.invalid/' + id + '.pdf',
      retrievalTime:
        observation === 'original'
          ? '2026-01-01T00:00:00.000Z'
          : '2026-02-01T00:00:00.000Z',
      documentVersionOrDate: changed ? 'fictional-v2' : 'fictional-v1',
      sha256: hashText(text),
      product: {
        commercialName: 'FICT PRODUCT ORAL 1 mg',
        mappingStatus: 'exact',
        cim: 'FICT-CIM-A',
        authorizationNumber: 'FICT-APP-A/01',
        strength: '1mg',
        dosageForm: 'COMPR. FILM.',
        route: 'ORAL',
        mappingEvidenceRefs: ['fictional-row-a'],
      },
      sourceProductIngredientKeys: ['ingredient:alpha'],
      pages: [{ pageNumber: 1, text }],
    };
  }
  return {
    gates: {
      rights: {
        privateLocalAssessment: 'approved',
        redistribution: 'unresolved',
        translation: 'unresolved',
        commercialUse: 'unresolved',
        thirdPartyContent: 'unresolved',
      },
      clinicalReview: { status: 'not-reviewed' },
    },
    crosswalk: {
      version: 'fictional-crosswalk-v1',
      entries: ['alpha', 'beta', 'gamma'].map(ingredient),
    },
    documents: [
      document(
        'a',
        'Administrarea concomitentă a determinat modificarea expunerii la fictional beta.',
      ),
      document(
        'b',
        'Nu s-au observat interacţiuni relevante clinic cu fictional beta în studiul fictiv descris.',
      ),
      document(
        'c',
        'Fictional beta este enumerat într-o listă auxiliară fără relație farmacologică.',
      ),
      document(
        'd',
        'Administrarea concomitentă a determinat modificarea expunerii la fictional gamma.',
      ),
    ],
  };
}
