import { canonicalJson } from './rcp-evidence-shared.ts';
import type { CanonicalValue } from './rcp-evidence-shared.ts';
export {
  canonicalJson,
  RCP_SECTION_45_EMA_QRD_TERM_ID,
} from './rcp-evidence-shared.ts';
export {
  buildEvidenceRegistry,
  extractSection45,
} from './rcp-evidence-registry.ts';
import { compareCandidates, pairKeyFor } from './rcp-evidence-registry.ts';

import type {
  RcpEvidenceRegistry,
  RcpPairLookup,
  RcpPairLookupStatus,
  RcpRegistrySummary,
} from './rcp-evidence-model.ts';
export type {
  RcpCrosswalkEntry,
  RcpCrosswalkIdentityStatus,
  RcpEvidenceCandidate,
  RcpEvidenceClaimStatus,
  RcpEvidenceCrosswalk,
  RcpEvidenceDirectionality,
  RcpEvidenceDocument,
  RcpEvidenceDocumentInput,
  RcpEvidenceExclusion,
  RcpEvidenceExclusionReason,
  RcpEvidenceGates,
  RcpEvidenceInput,
  RcpEvidenceLocator,
  RcpEvidenceMentionRole,
  RcpEvidenceRoleAssessment,
  RcpEvidenceProduct,
  RcpEvidenceRegistry,
  RcpGateValue,
  RcpPairLookup,
  RcpPairLookupStatus,
  RcpPdfPageText,
  RcpProductMappingStatus,
  RcpRegistrySummary,
  RcpSectionExtraction,
  RcpSectionExtractionExtracted,
  RcpSectionExtractionFailed,
  RcpSectionLine,
  RcpSectionReference,
  RcpSectionStatus,
} from './rcp-evidence-model.ts';

export function lookupPair(
  registry: RcpEvidenceRegistry,
  firstIngredientKey: string,
  secondIngredientKey: string,
): RcpPairLookup {
  const pairKey = pairKeyFor(firstIngredientKey, secondIngredientKey);
  const rows = registry.candidates
    .filter((candidate) => candidate.pairKey === pairKey)
    .sort(compareCandidates);
  const positive = rows.some(
    (row) => row.status === 'reported-interaction-candidate',
  );
  const negativeOrMissingStudy = rows.some(
    (row) => row.status === 'scoped-negative' || row.status === 'no-studies',
  );
  let status: RcpPairLookupStatus = 'no-candidate-record';
  if (rows.length === 1) status = 'single-source-candidate';
  else if (rows.length > 1 && positive && negativeOrMissingStudy)
    status = 'conflicting';
  else if (rows.length > 1) status = 'multiple-independent-claims';
  return {
    pairKey,
    status,
    rows,
    interpretation: 'no-record-is-not-evidence-of-absence',
    activationBlocked: true,
  };
}

export function validateReviewedVersion(
  registry: RcpEvidenceRegistry,
  documentId: string,
  reviewIdentity: string,
): boolean {
  return registry.documents.some(
    (document) =>
      document.documentId === documentId &&
      document.reviewIdentity === reviewIdentity,
  );
}

export function renderCandidateReviewExport(
  registry: RcpEvidenceRegistry,
): string {
  return `${canonicalJson({
    registryVersion: registry.registryVersion,
    crosswalk: registry.crosswalk,
    gates: registry.gates,
    activation: registry.activation,
    documents: registry.documents,
    candidates: registry.candidates,
    exclusions: registry.exclusions,
    exportNotice:
      'PRIVATE local human-review export. Candidates are not selected, activated, clinically reviewed or approved.',
  } as unknown as CanonicalValue)}\n`;
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function summarizeRegistry(
  registry: RcpEvidenceRegistry,
): RcpRegistrySummary {
  const sectionStatusCounts: Record<string, number> = {};
  const targetSpanStatusCounts: Record<string, number> = {};
  const claimStatusCounts: Record<string, number> = {};
  const directionalityCounts: Record<string, number> = {};
  const mappingStatusCounts: Record<string, number> = {};
  const crosswalkStatusCounts: Record<string, number> = {};
  const exclusionReasonCounts: Record<string, number> = {};
  for (const document of registry.documents) {
    increment(sectionStatusCounts, document.sectionStatus);
    increment(targetSpanStatusCounts, document.targetSpan.status);
    increment(mappingStatusCounts, document.product.mappingStatus);
  }
  for (const candidate of registry.candidates) {
    increment(claimStatusCounts, candidate.status);
    increment(directionalityCounts, candidate.directionality);
    increment(crosswalkStatusCounts, candidate.crosswalkStatus);
  }
  for (const exclusion of registry.exclusions) {
    increment(exclusionReasonCounts, exclusion.reason);
  }
  const pairKeys = new Set(
    registry.candidates
      .map((candidate) => candidate.pairKey)
      .filter((key): key is string => key !== null),
  );
  let conflictPairs = 0;
  for (const key of pairKeys) {
    const rows = registry.candidates.filter(
      (candidate) => candidate.pairKey === key,
    );
    const positive = rows.some(
      (row) => row.status === 'reported-interaction-candidate',
    );
    const negative = rows.some(
      (row) => row.status === 'scoped-negative' || row.status === 'no-studies',
    );
    if (positive && negative) conflictPairs += 1;
  }
  return {
    registryVersion: registry.registryVersion,
    totals: {
      documents: registry.documents.length,
      candidates: registry.candidates.length,
      exclusions: registry.exclusions.length,
      pairKeys: pairKeys.size,
      conflictPairs,
      invalidProvenanceDocuments: registry.documents.filter(
        (document) => document.provenanceStatus === 'invalid',
      ).length,
    },
    sectionStatusCounts,
    targetSpanStatusCounts,
    claimStatusCounts,
    directionalityCounts,
    mappingStatusCounts,
    crosswalkStatusCounts,
    exclusionReasonCounts,
    activation: registry.activation,
    limitations: [
      'candidate-review-only-not-clinically-validated',
      'no-record-is-not-evidence-of-absence',
      'coverage-limited-to-explicit-crosswalk-terms',
      'rights-and-clinical-review-gates-remain-separate',
    ],
  };
}
