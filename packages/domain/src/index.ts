export type { FieldState, UnknownReason } from './field';
export {
  isPreservedSourceText,
  MISSING,
  presentField,
  UNKNOWN_REASONS,
  unknownField,
} from './field';
export type {
  ActiveIngredientId,
  AtcCodeId,
  DataSourceId,
  DatasetVersionId,
  DeriveIdResult,
  DosageFormId,
  EntityKind,
  IdByKind,
  IdIssue,
  ManufacturerId,
  MarketingAuthorizationHolderId,
  MedicationIngredientId,
  MedicationProductId,
  ParseIdResult,
  RegulatoryDocumentId,
} from './ids';
export { deriveStableId, parseStableId } from './ids';
export type { AssessedQuantity, UnitField } from './quantity';
export { assessQuantity, assessUnit, normalizeDecimalToken } from './quantity';

export type {
  ActiveIngredient,
  ATCCode,
  CacheRightsStatus,
  DatasetRecordCounts,
  DatasetStatus,
  DatasetVersion,
  DataSource,
  DosageForm,
  ExternalIngredientMapping,
  Manufacturer,
  MappingReviewStatus,
  MappingStatus,
  MarketingAuthorizationHolder,
  MedicationIngredient,
  MedicationProduct,
  ProductStatus,
  RegulatoryDocument,
  RegulatoryDocumentDirectLink,
  RegulatoryDocumentLinkApprovalScope,
  RegulatoryDocumentProductScope,
  RegulatoryDocumentTargetKind,
  RegulatoryDocumentType,
  RightsStatus,
  SourceUse,
} from './entities';
export {
  CACHE_RIGHTS_STATUSES,
  DATASET_STATUSES,
  MAPPING_REVIEW_STATUSES,
  MAPPING_STATUSES,
  PRODUCT_STATUSES,
  REGULATORY_DOCUMENT_LINK_APPROVAL_SCOPES,
  REGULATORY_DOCUMENT_PRODUCT_SCOPES,
  REGULATORY_DOCUMENT_TARGET_KINDS,
  REGULATORY_DOCUMENT_TYPES,
  RIGHTS_STATUSES,
  SOURCE_USES,
} from './entities';
export type {
  MedicationCatalogueSnapshot,
  MedicationCatalogueSource,
} from './catalogue';
export {
  INTERMED_ID_NAMESPACE,
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
} from './catalogue';
export type {
  CatalogueEntity,
  CatalogueIssue,
  CatalogueIssueCode,
} from './issues';
export type { CombinationExpansion, ExpandedComponent } from './expand';
export { expandProductIngredients } from './expand';
export {
  catalogueFingerprint,
  canonicalJson,
  fingerprint,
  sealCatalogue,
} from './checksum';
export { validateReferentialIntegrity } from './integrity';
export type { AmbiguousIdentity, AmbiguousIdentityReason } from './identity';
export { findAmbiguousIdentities, foldLegacyCedilla } from './identity';
export type {
  MedicationSearchIndexEntry,
  MedicationSearchRecord,
  MedicationSearchIndex,
  MedicationSearchMatch,
  MedicationSearchMatchRank,
  MedicationSearchPage,
  SlimMedicationSearchIndex,
  SlimMedicationSearchMatch,
  SlimMedicationSearchPage,
} from './medication-search';
export {
  createMedicationSearchIndex,
  createSlimMedicationSearchIndex,
  foldForMedicationSearch,
  MAX_MEDICATION_SEARCH_RESULTS,
  normalizeFoldedSearchTerm,
  normalizeMedicationSearchQuery,
  searchMedicationIndex,
  searchSlimMedicationIndex,
  toMedicationSearchIndexEntry,
} from './medication-search';
export type { MedicationDetailEntityKind } from './medication-detail';
export { MedicationDetailIntegrityError } from './medication-detail';
export type { DeserializeCatalogueResult } from './serialize';
export { deserializeCatalogue, serializeCatalogue } from './serialize';
export type {
  RegulatoryDocumentLinkCatalogue,
  RegulatoryDocumentLinkContext,
  RegulatoryDocumentLinkInput,
  RegulatoryDocumentLinkResolution,
  RegulatoryDocumentLinkUnavailableReason,
} from './regulatory-document-link';
export {
  createRegulatoryDocumentLinkContext,
  PRODUCT_DOCUMENT_LINK_RESOLVER_VERSION,
  resolveRegulatoryDocumentLink,
  resolveRegulatoryDocumentLinks,
} from './regulatory-document-link';
export type {
  CanonicalIngredientPair,
  DrugInteraction,
  DrugInteractionProvider,
  DuplicateExposure,
  EvaluatedPairCoverage,
  InteractionAbortSignal,
  InteractionContext,
  InteractionCoverageDiscrepancy,
  InteractionCoverageDiscrepancySource,
  InteractionDisagreement,
  InteractionDisagreementReason,
  InteractionDisagreementTerm,
  InteractionEvaluation,
  InteractionEvaluationOptions,
  InteractionEvaluationStatus,
  InteractionEvidence,
  InteractionIncompleteReason,
  InteractionProductIngredientMapping,
  InteractionSelection,
  InteractionSourceVersion,
  InteractionTimer,
  InteractionProviderDescriptor,
  InteractionWithinSourceInconsistency,
  InteractionWithinSourceInconsistencyEntry,
  InteractionWithinSourceInconsistencyReason,
  NormalizedSeverity,
  PairCoverageStatus,
  ProviderAvailability,
  ProviderCapabilities,
  ProviderDescriptor,
  ProviderPairCoverage,
  ProviderRequest,
  ProviderResult,
  ProviderRightsStatus,
  ProviderStatus,
  MergedProviderResults,
  SeverityMapping,
  TooManyPairsOutcome,
  UniquePairsComplete,
  UniquePairsOptions,
  UniquePairsResult,
  UnresolvedInteractionInput,
  UnresolvedInteractionInputReason,
} from './interactions';
export type {
  InactiveInteractionRecord,
  InactiveInteractionRecordReason,
  InteractionRecordStatus,
  InteractionRecordUpdateChange,
  InteractionRecordUpdateHistoryEntry,
  PairAssessment,
  PairAssessmentCoverageStatus,
  PairAssessmentEvidenceLevel,
  PairAssessmentInput,
  PairAssessmentProvenance,
  PairAssessmentSourcePosition,
  PairAssessmentSourcePositionEntry,
  PairAssessmentSourceSeverity,
  PairAssessmentWithinSourceInconsistency,
} from './interactions/types';
export {
  INTERACTION_ASSESSMENT_LOGIC_VERSION,
  assessInteractionPair,
} from './interactions/assessment';
export {
  canonicalPair,
  evaluateInteractions,
  mergeProviderResults,
  uniquePairs,
} from './interactions';

export {
  calculateFormula,
  parseCalculatorNumber,
  FORMULA_APPROVALS,
  hasFormulaApproval,
  getFormulaVersionId,
  FormulaRegistrationError,
  FormulaRegistry,
  BMI_FORMULA,
  CKD_EPI_2021_CREATININE_FORMULA,
  COCKCROFT_GAULT_FORMULA,
  MOSTELLER_BSA_FORMULA,
  pendingApprovals,
  STANDARD_UNIT_CONVERSIONS,
} from './calculators';
export type {
  CalculationInput,
  CategoryCalculationInput,
  QuantityCalculationInput,
  CalculationInputEcho,
  CalculationConfirmationRequiredResult,
  CalculationInvalidInputResult,
  CalculationOkResult,
  CalculationOutOfPopulationResult,
  CalculationRequest,
  CalculationResult,
  CalculationResultMetadata,
  CalculationUnitError,
  CalculationUnitErrorResult,
  CalculationUnavailableResult,
  FormulaCategoryOption,
  FormulaClassification,
  FormulaComponent,
  FormulaComponentVersions,
  FormulaDefinition,
  FormulaInputKind,
  FormulaMetadata,
  FormulaApprovalRecord,
  FormulaDeprecation,
  FormulaInputDefinition,
  FormulaOutputDefinition,
  FormulaOutputRounding,
  FormulaPopulationLimits,
  FormulaQuantityKind,
  FormulaReference,
  FormulaReviewStatus,
  FormulaSoftCheck,
  FormulaSoftCheckHit,
  FormulaRoundingMode,
  FormulaUnitConversions,
  FormulaVersionSummary,
  PendingFormulaApproval,
  InputValidationCode,
  InputValidationError,
  NumericParseOutcome,
  PopulationGuard,
  PopulationLimitHit,
  UnitConversionRecord,
  UnitConversionRule,
  UnitErrorCode,
} from './calculators';

export interface BootstrapInfo {
  readonly label: string;
  readonly referenceData: 'unavailable';
}

export interface BootstrapInfoProvider {
  getInfo(): BootstrapInfo;
}

export type {
  SourcePermissionDecision,
  SourcePermissionRecord,
  SourcePermissionRequest,
} from './source-permission';
export { evaluateSourcePermission } from './source-permission';
export type {
  PublishedBundleDescriptor,
  PublishedDatasetAbsent,
  PublishedDatasetAbsentReason,
  PublishedDatasetManifest,
  PublishedDatasetRead,
  PublishedDatasetReader,
  PublishedDatasetUnavailable,
  PublishedDatasetUnavailableReason,
} from './published-dataset';
export type {
  ClearLocalDataResult,
  DatasetGenerationRepository,
  DatasetStateSource,
  DatasetUpdateFailureReason,
  DatasetUpdatePipeline,
  DatasetUpdateState,
  FavoriteEntry,
  FavoriteStatus,
  GenerationReader,
  LocalCatalogueStore,
  LocalDatasetCandidate,
  LocalDatasetGeneration,
  LocalPreferencesStore,
  MedicationProductDetail,
  MedicationProductDetailIngredient,
  ProductTombstone,
  PublishedBundleLoader,
  PublishedBundleRead,
  RecentSearchEntry,
  RestoreFavoriteInput,
  RestoreFavoritesResult,
  RollbackResult,
} from './local-store';
