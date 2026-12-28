import type { FieldState } from './field';
import type {
  ActiveIngredientId,
  AtcCodeId,
  DataSourceId,
  DatasetVersionId,
  DosageFormId,
  ManufacturerId,
  MarketingAuthorizationHolderId,
  MedicationIngredientId,
  MedicationProductId,
  RegulatoryDocumentId,
} from './ids';
import type { UnitField } from './quantity';

export const PRODUCT_STATUSES = ['active', 'removed', 'unresolved'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const MAPPING_STATUSES = ['confirmed', 'unresolved'] as const;
export type MappingStatus = (typeof MAPPING_STATUSES)[number];

export const MAPPING_REVIEW_STATUSES = [
  'unreviewed',
  'reviewed',
  'rejected',
] as const;
export type MappingReviewStatus = (typeof MAPPING_REVIEW_STATUSES)[number];

export const REGULATORY_DOCUMENT_TYPES = [
  'RCP',
  'SmPC',
  'PIL',
  'other',
] as const;
export type RegulatoryDocumentType = (typeof REGULATORY_DOCUMENT_TYPES)[number];

/** Whether evidence points at one exact document or only a non-exact destination. */
export const REGULATORY_DOCUMENT_TARGET_KINDS = [
  'direct-document',
  'register-search',
  'other-destination',
] as const;
export type RegulatoryDocumentTargetKind =
  (typeof REGULATORY_DOCUMENT_TARGET_KINDS)[number];

/** Exact product scope explicitly evidenced for a regulatory document reference. */
export const REGULATORY_DOCUMENT_PRODUCT_SCOPES = [
  'single-product',
  'explicit-shared-authorizations',
  'explicit-multi-product-subdocument',
] as const;
export type RegulatoryDocumentProductScope =
  (typeof REGULATORY_DOCUMENT_PRODUCT_SCOPES)[number];

/** Link-opening approval scope. It must correspond to the evidenced product scope. */
export const REGULATORY_DOCUMENT_LINK_APPROVAL_SCOPES = [
  'exact-product-direct-link',
  'explicit-shared-authorization-direct-link',
  'explicit-multi-product-subdocument-direct-link',
] as const;
export type RegulatoryDocumentLinkApprovalScope =
  (typeof REGULATORY_DOCUMENT_LINK_APPROVAL_SCOPES)[number];

/**
 * Explicit, reviewable evidence that one official URL is the document for an
 * exact product authorization. Presence alone does not permit opening it; the
 * versioned resolver must also validate identity, document version, scope,
 * approval, freshness, and the URL. The full authorization identifier is
 * verbatim and never a prefix.
 */
export interface RegulatoryDocumentDirectLink {
  readonly matcherVersion: string;
  readonly targetKind: RegulatoryDocumentTargetKind;
  readonly productScope: RegulatoryDocumentProductScope;
  readonly documentType: FieldState<string>;
  readonly language: FieldState<string>;
  readonly documentVersion: FieldState<string>;
  readonly url: FieldState<string>;
  readonly documentId: FieldState<string>;
  readonly documentSourceId: FieldState<string>;
  readonly documentSourceRecordKey: FieldState<string>;
  readonly documentSourceVersion: FieldState<string>;
  /** Exact section/presentation evidence inside an explicitly multi-product document; missing otherwise. */
  readonly subdocumentReference: FieldState<string>;
  readonly cim: FieldState<string>;
  readonly authorizationNumber: FieldState<string>;
  readonly commercialName: FieldState<string>;
  readonly strength: FieldState<string>;
  readonly dosageForm: FieldState<string>;
  readonly route: FieldState<string>;
  readonly approvalReference: FieldState<string>;
  readonly approvalScope: FieldState<string>;
  readonly approvedAt: FieldState<string>;
  readonly approvalExpiresAt: FieldState<string>;
  readonly verifiedAt: FieldState<string>;
  readonly freshnessExpiresAt: FieldState<string>;
}

export const CACHE_RIGHTS_STATUSES = [
  'not-assessed',
  'prohibited',
  'permitted',
] as const;
export type CacheRightsStatus = (typeof CACHE_RIGHTS_STATUSES)[number];

export const DATASET_STATUSES = [
  'staging',
  'validated',
  'published',
  'rejected',
  'withdrawn',
] as const;
export type DatasetStatus = (typeof DATASET_STATUSES)[number];

export const RIGHTS_STATUSES = [
  'unresolved',
  'granted',
  'denied',
  'expired',
] as const;
export type RightsStatus = (typeof RIGHTS_STATUSES)[number];

/** Uses named in DATA_SOURCES.md. automated-test is only for synthetic fixtures. */
export const SOURCE_USES = [
  'retrieval',
  'server-storage',
  'transformation',
  'display',
  'redistribution',
  'offline-cache',
  'commercial-use',
  'automated-test',
] as const;
export type SourceUse = (typeof SOURCE_USES)[number];

export interface MedicationProduct {
  readonly id: MedicationProductId;
  readonly sourceId: DataSourceId;
  readonly sourceProductId: string;
  readonly cim: FieldState<string>;
  readonly commercialName: string;
  readonly originalDciText: FieldState<string>;
  readonly strengthText: FieldState<string>;
  readonly dosageFormId: FieldState<DosageFormId>;
  readonly route: FieldState<string>;
  readonly atcCodeIds: readonly AtcCodeId[];
  readonly manufacturerIds: readonly ManufacturerId[];
  readonly marketingAuthorizationHolderId: FieldState<MarketingAuthorizationHolderId>;
  readonly authorizationNumber: FieldState<string>;
  readonly authorizationDate: FieldState<string>;
  readonly authorizationStatus: FieldState<string>;
  readonly presentationOrPackDescription: FieldState<string>;
  readonly regulatoryDocumentIds: readonly RegulatoryDocumentId[];
  readonly sourceVersion: string;
  readonly datasetVersionId: DatasetVersionId;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly status: ProductStatus;
}

export interface ExternalIngredientMapping {
  readonly sourceId: DataSourceId;
  readonly sourceIngredientId: string;
  readonly mappingVersion: string;
  readonly reviewStatus: MappingReviewStatus;
}

export interface ActiveIngredient {
  readonly id: ActiveIngredientId;
  readonly preferredName: string;
  readonly originalNames: readonly string[];
  readonly dci: FieldState<string>;
  readonly saltOrForm: FieldState<string>;
  readonly synonyms: readonly string[];
  readonly externalMappings: readonly ExternalIngredientMapping[];
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  readonly datasetVersionId: DatasetVersionId;
  /** Stable-id input. Not a display name. Absent from DATA_MODEL's field list. */
  readonly sourceRecordKey: string;
}

export interface MedicationIngredient {
  readonly id: MedicationIngredientId;
  readonly productId: MedicationProductId;
  readonly ingredientId: FieldState<ActiveIngredientId>;
  readonly sourceIngredientText: string;
  readonly strengthValue: FieldState<string>;
  readonly strengthValueNormalized: FieldState<string>;
  readonly strengthUnit: UnitField;
  readonly denominatorValue: FieldState<string>;
  readonly denominatorValueNormalized: FieldState<string>;
  readonly denominatorUnit: UnitField;
  readonly strengthOriginalText: FieldState<string>;
  readonly mappingStatus: MappingStatus;
  readonly mappingVersion: string;
  readonly sourceId: DataSourceId;
  readonly datasetVersionId: DatasetVersionId;
  /** Stable-id input for the join. DATA_MODEL has no source join key. */
  readonly sourceRecordKey: string;
}

export interface ATCCode {
  readonly id: AtcCodeId;
  readonly code: string;
  /** Only illustrative codes are representable until a rights-approved import. */
  readonly codeSystem: 'synthetic-illustrative';
  readonly illustrative: true;
  readonly displayName: FieldState<string>;
  readonly classificationVersion: FieldState<string>;
  readonly sourceId: DataSourceId;
  readonly datasetVersionId: DatasetVersionId;
  readonly sourceRecordKey: string;
}

export interface DosageForm {
  readonly id: DosageFormId;
  readonly displayName: string;
  readonly originalSourceText: string;
  readonly externalCode: FieldState<string>;
  readonly sourceId: DataSourceId;
  readonly datasetVersionId: DatasetVersionId;
  readonly sourceRecordKey: string;
}

export interface Manufacturer {
  readonly id: ManufacturerId;
  readonly name: string;
  readonly country: FieldState<string>;
  readonly sourceId: DataSourceId;
  readonly sourceEntityId: FieldState<string>;
  readonly datasetVersionId: DatasetVersionId;
  readonly sourceRecordKey: string;
}

export interface MarketingAuthorizationHolder {
  readonly id: MarketingAuthorizationHolderId;
  readonly name: string;
  readonly country: FieldState<string>;
  readonly sourceId: DataSourceId;
  readonly sourceEntityId: FieldState<string>;
  readonly datasetVersionId: DatasetVersionId;
  readonly sourceRecordKey: string;
}

export interface RegulatoryDocument {
  readonly id: RegulatoryDocumentId;
  readonly productId: MedicationProductId;
  readonly type: RegulatoryDocumentType;
  readonly title: FieldState<string>;
  readonly url: string;
  readonly language: FieldState<string>;
  readonly documentVersion: FieldState<string>;
  readonly publishedAt: FieldState<string>;
  readonly retrievedAt: FieldState<string>;
  readonly lastCheckedAt: string;
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  readonly datasetVersionId: DatasetVersionId;
  readonly cachedContentReference: FieldState<string>;
  readonly cacheRightsStatus: CacheRightsStatus;
  readonly checksum: FieldState<string>;
  readonly sourceRecordKey: string;
  /** Optional additive exact-link evidence. Legacy records may omit this key entirely. */
  readonly directLink?: RegulatoryDocumentDirectLink;
}

export interface DataSource {
  readonly id: DataSourceId;
  /** Stable-id input under the intermed namespace. Distinct from the canonical id. */
  readonly sourceKey: string;
  readonly name: string;
  readonly authority: string;
  readonly jurisdiction: FieldState<string>;
  readonly url: string;
  readonly licenseOrPermissionReference: FieldState<string>;
  readonly rightsStatus: RightsStatus;
  readonly allowedUses: readonly SourceUse[];
  readonly prohibitedUses: readonly SourceUse[];
  readonly permissionExpiresAt: FieldState<string>;
  readonly attributionRequirements: FieldState<string>;
  readonly expectedUpdateCadence: FieldState<string>;
  readonly importMethod: string;
  readonly coverageDescription: string;
  readonly reviewOwner: string;
  readonly reviewedAt: string;
}

export interface DatasetRecordCounts {
  readonly dataSources: number;
  readonly datasetVersions: number;
  readonly products: number;
  readonly activeIngredients: number;
  readonly medicationIngredients: number;
  readonly atcCodes: number;
  readonly dosageForms: number;
  readonly manufacturers: number;
  readonly marketingAuthorizationHolders: number;
  readonly regulatoryDocuments: number;
}

export interface DatasetVersion {
  readonly id: DatasetVersionId;
  readonly dataset: string;
  readonly sourceIds: readonly DataSourceId[];
  readonly upstreamVersion: FieldState<string>;
  readonly version: string;
  readonly publishedAt: FieldState<string>;
  readonly upstreamPublishedAt: FieldState<string>;
  readonly importedAt: string;
  readonly checksum: string;
  readonly schemaVersion: string;
  readonly minimumClientVersion: string;
  readonly recordCounts: DatasetRecordCounts;
  readonly coverage: string;
  readonly rightsApprovalReference: string;
  readonly clinicalReviewReference: string;
  readonly previousVersionId: FieldState<DatasetVersionId>;
  readonly status: DatasetStatus;
}
