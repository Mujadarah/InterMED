import type { SmpcTargetSpanResult } from './rcp-evidence-target.ts';

export type RcpEvidenceDirectionality =
  | 'interacting-affects-source-product'
  | 'source-product-affects-interacting'
  | 'co-administration-or-mutual'
  | 'unresolved';

export type RcpEvidenceClaimStatus =
  | 'reported-interaction-candidate'
  | 'no-studies'
  | 'adult-only-scope'
  | 'scoped-negative'
  | 'conflicting'
  | 'unresolved';

export type RcpCrosswalkIdentityStatus =
  'exact-authority' | 'candidate-unverified' | 'unsupported';

export type RcpProductMappingStatus =
  'exact' | 'ambiguous' | 'missing' | 'unresolved';

export type RcpSectionStatus =
  | 'extracted'
  | 'missing-section'
  | 'empty-section'
  | 'unterminated-section'
  | 'unreadable-section'
  | 'ambiguous-section'
  | 'target-unresolved';

export interface RcpPdfPageText {
  readonly pageNumber: number;
  readonly text: string;
}

export interface RcpSectionReference {
  readonly section: '4.2' | '4.3' | '4.4' | '5.2';
  readonly pageStart: number;
  readonly pageEnd: number;
}

export interface RcpSectionExtractionExtracted {
  readonly status: 'extracted';
  readonly text: string;
  readonly startPage: number;
  readonly endPage: number;
  readonly references: readonly RcpSectionReference[];
  readonly lines: readonly RcpSectionLine[];
}

export interface RcpSectionExtractionFailed {
  readonly status: Exclude<RcpSectionStatus, 'extracted'>;
  readonly detail: string;
}

export type RcpSectionExtraction =
  RcpSectionExtractionExtracted | RcpSectionExtractionFailed;

export interface RcpSectionLine {
  readonly text: string;
  readonly pageNumber: number;
  readonly blankBefore: boolean;
}

export type RcpIdentityEvidenceMethod =
  | 'authority-exact-preferred-name'
  | 'authority-exact-public-alias'
  | 'official-bilingual-parallel-text'
  | 'official-product-composition';

export interface RcpIdentityEvidenceSource {
  readonly url: string;
  readonly sha256: string;
  readonly retrievalTime?: string;
  readonly locator?: string;
}

export interface RcpCrosswalkIdentityEvidence {
  readonly alias: string;
  readonly method: RcpIdentityEvidenceMethod;
  readonly evidenceVersion: string;
  readonly authoritySystem: string;
  readonly authorityIdentifier: string;
  readonly reviewStatus: 'candidate-corroborated';
  readonly sources: readonly RcpIdentityEvidenceSource[];
}

export interface RcpRelatedAuthorityIdentity {
  readonly role: 'salt-form';
  readonly authoritySystem: string;
  readonly authorityIdentifier: string;
}

export interface RcpCrosswalkEntry {
  readonly key: string;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly identityStatus: RcpCrosswalkIdentityStatus;
  readonly authoritySystem: string | null;
  readonly authorityIdentifier: string | null;
  readonly kind:
    | 'single-ingredient'
    | 'combination'
    | 'salt'
    | 'class'
    | 'nonmedicinal-context'
    | 'unresolved';
  readonly identityEvidence?: readonly RcpCrosswalkIdentityEvidence[];
  readonly relatedAuthorityIdentities?: readonly RcpRelatedAuthorityIdentity[];
}

export interface RcpEvidenceCrosswalk {
  readonly version: string;
  readonly entries: readonly RcpCrosswalkEntry[];
}

export type RcpGateValue = 'approved' | 'unresolved' | 'rejected';

export interface RcpEvidenceGates {
  readonly rights: {
    readonly privateLocalAssessment: RcpGateValue;
    readonly redistribution: RcpGateValue;
    readonly translation: RcpGateValue;
    readonly commercialUse: RcpGateValue;
    readonly thirdPartyContent: RcpGateValue;
  };
  readonly clinicalReview: {
    readonly status:
      'not-reviewed' | 'in-review' | 'approved-signoff' | 'rejected';
  };
}

export interface RcpEvidenceProduct {
  readonly commercialName: string;
  readonly mappingStatus: RcpProductMappingStatus;
  readonly cim: string | null;
  readonly authorizationNumber: string | null;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly route: string | null;
  readonly mappingEvidenceRefs: readonly string[];
}

export interface RcpEvidenceDocumentInput {
  readonly documentId: string;
  readonly regulator: 'ANMDMR' | 'EMA';
  readonly jurisdiction: 'RO';
  readonly documentType: 'RCP' | 'EMA-SmPC';
  readonly language: 'ro';
  readonly officialUrl: string;
  readonly retrievalTime: string;
  readonly documentVersionOrDate: string;
  readonly sha256: string;
  readonly product: RcpEvidenceProduct;
  readonly sourceProductIngredientKeys: readonly string[];
  readonly documentReferenceIssues?: readonly string[];
  readonly pages: readonly RcpPdfPageText[];
}

export interface RcpEvidenceInput {
  readonly crosswalk: RcpEvidenceCrosswalk;
  readonly gates: RcpEvidenceGates;
  readonly documents: readonly RcpEvidenceDocumentInput[];
}

export interface RcpEvidenceDocument {
  readonly documentId: string;
  readonly regulator: 'ANMDMR' | 'EMA';
  readonly jurisdiction: 'RO';
  readonly documentType: 'RCP' | 'EMA-SmPC';
  readonly language: 'ro';
  readonly officialUrl: string;
  readonly retrievalTime: string;
  readonly documentVersionOrDate: string;
  readonly sha256: string;
  readonly product: RcpEvidenceProduct;
  readonly sourceProductIngredientKeys: readonly string[];
  readonly crosswalkVersion: string;
  readonly provenanceStatus: 'valid' | 'invalid';
  readonly provenanceIssues: readonly string[];
  readonly sectionStatus: RcpSectionStatus;
  readonly sectionLocator: {
    readonly startPage: number | null;
    readonly endPage: number | null;
  };
  readonly sectionSha256: string | null;
  readonly targetSpan: SmpcTargetSpanResult;
  readonly reviewIdentity: string;
}

export interface RcpEvidenceLocator {
  readonly section: '4.5';
  readonly sectionTerm: {
    readonly system: 'EMA-QRD';
    readonly termId: '200000029809';
  };
  readonly startPage: number;
  readonly endPage: number;
  readonly subsectionIndex: number;
  readonly paragraphIndex: number;
}

export type RcpEvidenceMentionRole =
  | 'direct-counterpart-candidate'
  | 'background-regimen-component'
  | 'uncertain-review-required';

export interface RcpEvidenceRoleAssessment {
  readonly role: RcpEvidenceMentionRole;
  readonly reasons: readonly string[];
}

export interface RcpEvidenceInteractingTerm {
  readonly exactMention: string;
  readonly normalizedMention: string;
  readonly label: string;
  readonly kind: RcpCrosswalkEntry['kind'];
  readonly authoritySystem: string | null;
  readonly authorityIdentifier: string | null;
}

export interface RcpEvidenceMentionOccurrence {
  readonly source: 'heading' | 'body';
  readonly characterStart: number;
  readonly characterEnd: number;
}

export interface RcpEvidenceCandidate {
  readonly candidateId: string;
  readonly documentId: string;
  readonly documentReviewIdentity: string;
  readonly crosswalkVersion: string;
  readonly pairKey: string | null;
  readonly sourceProductIngredientKey: string | null;
  readonly interactingIngredientKey: string | null;
  readonly sourceCrosswalkStatus: RcpCrosswalkIdentityStatus | null;
  readonly crosswalkStatus: RcpCrosswalkIdentityStatus;
  readonly identityReviewRequired: boolean;
  readonly roleAssessment: RcpEvidenceRoleAssessment;
  readonly evidenceQualifiers: readonly string[];
  readonly directionality: RcpEvidenceDirectionality;
  readonly status: RcpEvidenceClaimStatus;
  readonly locator: RcpEvidenceLocator;
  readonly occurrence: RcpEvidenceMentionOccurrence;
  readonly directOccurrences: readonly RcpEvidenceMentionOccurrence[];
  readonly interactingTerm: RcpEvidenceInteractingTerm;
  readonly qualifiersPreservedAs: 'exact-source-block';
  readonly exactExcerpt: string;
  readonly exactExcerptTruncated: boolean;
  readonly draftSynthesis: string;
  readonly references: readonly RcpSectionReference[];
  readonly clinicalUseApproved: false;
  readonly automaticallySelected: false;
}

export type RcpEvidenceExclusionReason =
  | 'background-regimen-component-not-counterpart'
  | 'role-uncertain-review-required';

export interface RcpEvidenceExclusion {
  readonly exclusionId: string;
  readonly documentId: string;
  readonly documentReviewIdentity: string;
  readonly crosswalkVersion: string;
  readonly interactingIngredientKey: string;
  readonly reason: RcpEvidenceExclusionReason;
  readonly roleAssessment: RcpEvidenceRoleAssessment;
  readonly evidenceQualifiers: readonly string[];
  readonly locator: RcpEvidenceLocator;
  readonly occurrence: RcpEvidenceMentionOccurrence;
  readonly interactingTerm: RcpEvidenceInteractingTerm;
  readonly qualifiersPreservedAs: 'exact-source-block';
  readonly exactExcerpt: string;
  readonly exactExcerptTruncated: boolean;
  readonly references: readonly RcpSectionReference[];
  readonly clinicalUseApproved: false;
  readonly automaticallySelected: false;
}

export interface RcpEvidenceRegistry {
  readonly registryVersion: 'rcp-evidence-review-v1';
  readonly crosswalk: RcpEvidenceCrosswalk;
  readonly gates: RcpEvidenceGates;
  readonly documents: readonly RcpEvidenceDocument[];
  readonly candidates: readonly RcpEvidenceCandidate[];
  readonly exclusions: readonly RcpEvidenceExclusion[];
  readonly activation: {
    readonly status: 'blocked';
    readonly reasons: readonly string[];
  };
}

export type RcpPairLookupStatus =
  | 'no-candidate-record'
  | 'single-source-candidate'
  | 'multiple-independent-claims'
  | 'conflicting';

export interface RcpPairLookup {
  readonly pairKey: string;
  readonly status: RcpPairLookupStatus;
  readonly rows: readonly RcpEvidenceCandidate[];
  readonly interpretation: 'no-record-is-not-evidence-of-absence';
  readonly activationBlocked: true;
}

export interface RcpRegistrySummary {
  readonly registryVersion: 'rcp-evidence-review-v1';
  readonly totals: {
    readonly documents: number;
    readonly candidates: number;
    readonly exclusions: number;
    readonly pairKeys: number;
    readonly conflictPairs: number;
    readonly invalidProvenanceDocuments: number;
  };
  readonly sectionStatusCounts: Readonly<Record<string, number>>;
  readonly targetSpanStatusCounts: Readonly<Record<string, number>>;
  readonly claimStatusCounts: Readonly<Record<string, number>>;
  readonly directionalityCounts: Readonly<Record<string, number>>;
  readonly mappingStatusCounts: Readonly<Record<string, number>>;
  readonly crosswalkStatusCounts: Readonly<Record<string, number>>;
  readonly exclusionReasonCounts: Readonly<Record<string, number>>;
  readonly activation: RcpEvidenceRegistry['activation'];
  readonly limitations: readonly string[];
}
