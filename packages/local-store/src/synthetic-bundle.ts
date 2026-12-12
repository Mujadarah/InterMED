import {
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
  MISSING,
  canonicalManifestPayload,
  deriveStableId,
  presentField,
  sealCatalogue,
  serializeCatalogue,
  type ActiveIngredient,
  type ATCCode,
  type CanonicalManifestPayloadInput,
  type DataSource,
  type DatasetRecordCounts,
  type DatasetVersion,
  type DatasetVersionId,
  type DosageForm,
  type EntityKind,
  type IdByKind,
  type Manufacturer,
  type MarketingAuthorizationHolder,
  type MedicationCatalogueSnapshot,
  type MedicationIngredient,
  type MedicationProductId,
  type MedicationProduct,
  type PublishedBundleDescriptor,
  type PublishedDatasetManifest,
  type RegulatoryDocument,
} from '@intermed/domain';
import { encodeBase64Url, type TrustedPublisherKeys } from './signature';
import { sha256TransportChecksum } from './validate';

/**
 * Synthetic bundle builder for the local dataset store.
 *
 * Everything it produces is fictional development data ("Fictivol",
 * "Placebex", "Synthetica", "Placebo Holding") carrying no clinical fact. It
 * is test/development tooling: the browser test harness uses it to stage
 * generations without any network access, and the Vitest suites use it for
 * every update scenario.
 *
 * Product ids derive from the stable source record key and therefore survive
 * generation changes; display names carry the generation label so tests can
 * tell two generations apart and observe renames.
 */

/** Stable data-source key of the synthetic fixture material. */
export const SYNTHETIC_SOURCE_KEY = 'source.synthetic';

/** Namespace used when deriving the synthetic DataSource id. */
const SYNTHETIC_SOURCE_NAMESPACE = 'intermed';

/** Dataset key used by synthetic bundles. */
export const SYNTHETIC_DATASET = 'synthetic-medication-catalogue';

/** Explicit UTC instant format required by domain integrity checks. */
const INSTANT = '2026-01-01T00:00:00Z';

/** Deterministic synthetic test signing key id (never used in production). */
export const SYNTHETIC_SIGNING_KEY_ID = 'synthetic-test-ed25519-k1';

const SYNTHETIC_ED25519_PUBLIC_KEY = new Uint8Array([
  81, 86, 73, 3, 201, 122, 146, 33, 199, 183, 42, 104, 186, 117, 169, 140, 86,
  64, 148, 10, 130, 115, 157, 222, 43, 79, 68, 163, 146, 23, 114, 160,
]);

const SYNTHETIC_ED25519_PRIVATE_PKCS8 = new Uint8Array([
  48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, 54, 184, 230, 20,
  250, 197, 33, 208, 221, 206, 147, 187, 169, 97, 204, 193, 156, 41, 87, 29,
  190, 254, 229, 106, 214, 110, 229, 9, 204, 169, 66, 131,
]);

/** Pinned trusted publisher keys for synthetic tests and the dev harness only. */
export const SYNTHETIC_TRUSTED_PUBLISHER_KEYS: TrustedPublisherKeys =
  Object.freeze({
    [SYNTHETIC_SIGNING_KEY_ID]: SYNTHETIC_ED25519_PUBLIC_KEY,
  });

let syntheticSequenceCounter = 0;

/**
 * Sign a canonical manifest payload with the deterministic synthetic Ed25519
 * test key (or a supplied PKCS#8 Ed25519 private key) using Web Crypto.
 */
export async function signSyntheticManifest(
  payload: CanonicalManifestPayloadInput,
  privateKeyPkcs8: Uint8Array = SYNTHETIC_ED25519_PRIVATE_PKCS8,
): Promise<string> {
  const keyCopy = new Uint8Array(new ArrayBuffer(privateKeyPkcs8.length));
  keyCopy.set(privateKeyPkcs8);
  const privateKey = await globalThis.crypto.subtle.importKey(
    'pkcs8',
    keyCopy,
    { name: 'Ed25519' },
    false,
    ['sign'],
  );
  const encoded = new TextEncoder().encode(canonicalManifestPayload(payload));
  const dataCopy = new Uint8Array(new ArrayBuffer(encoded.length));
  dataCopy.set(encoded);
  const signatureBytes = await globalThis.crypto.subtle.sign(
    { name: 'Ed25519' },
    privateKey,
    dataCopy,
  );
  return `ed25519:${encodeBase64Url(new Uint8Array(signatureBytes))}`;
}

const EMPTY_COUNTS: DatasetRecordCounts = {
  dataSources: 0,
  datasetVersions: 0,
  products: 0,
  activeIngredients: 0,
  medicationIngredients: 0,
  atcCodes: 0,
  dosageForms: 0,
  manufacturers: 0,
  marketingAuthorizationHolders: 0,
  regulatoryDocuments: 0,
};

export interface SyntheticIngredientSpec {
  readonly key: string;
  readonly name: string;
}

export interface SyntheticProductSpec {
  /** Stable source record key. The derived product id never changes. */
  readonly key: string;
  /** Base commercial name; the generation label is appended. */
  readonly name: string;
  /** Ingredient keys linked to this product. Defaults to one ingredient. */
  readonly ingredientKeys?: readonly string[];
  /** Optional synthetic CIM code. Defaults to missing. */
  readonly cim?: string;
}

export interface SyntheticBundleOptions {
  /** Generation label. It distinguishes generations, never identity. */
  readonly label: string;
  readonly dataset?: string;
  readonly products?: readonly SyntheticProductSpec[];
  readonly ingredients?: readonly SyntheticIngredientSpec[];
  /** Explicit monotonic sequence number. Defaults to an auto-incrementing counter. */
  readonly sequence?: number;
  /** Explicit publication timestamp. Defaults to `INSTANT`. */
  readonly publishedAt?: string | null;
  /** Explicit signing key id. Defaults to `SYNTHETIC_SIGNING_KEY_ID`. */
  readonly signingKeyId?: string;
  /** Explicit Ed25519 PKCS#8 private key bytes for signing test scenarios. */
  readonly privateKeyPkcs8?: Uint8Array;
}

export interface SyntheticBundle {
  readonly manifest: PublishedDatasetManifest;
  readonly descriptor: PublishedBundleDescriptor;
  readonly text: string;
  readonly dataset: string;
  /** Generation id, equal to the published dataset version id. */
  readonly generationId: DatasetVersionId;
  /** Product source record key to stable product id. */
  readonly productIds: Readonly<Record<string, MedicationProductId>>;
}

/** Two fictional products: one single-ingredient, one three-ingredient. */
export const SYNTHETIC_DEFAULT_PRODUCTS: readonly SyntheticProductSpec[] = [
  {
    key: 'SP-FICTIVOL',
    name: 'Fictivol',
    ingredientKeys: ['AI-FICTIVOLINUM'],
    cim: 'FICT-CIM-0001',
  },
  {
    key: 'SP-PLACEBEX',
    name: 'Placebex',
    ingredientKeys: ['AI-PLACEBEXIUM', 'AI-SYNTHETINUM', 'AI-FICTOVOL'],
  },
];

/** Fictional ingredients for the default products. */
export const SYNTHETIC_DEFAULT_INGREDIENTS: readonly SyntheticIngredientSpec[] =
  [
    { key: 'AI-FICTIVOLINUM', name: 'Fictivolinum' },
    { key: 'AI-PLACEBEXIUM', name: 'Placebexium' },
    { key: 'AI-SYNTHETINUM', name: 'Synthetinum' },
    { key: 'AI-FICTOVOL', name: 'Fictovolol' },
  ];

function mustId<K extends EntityKind>(
  kind: K,
  sourceId: string,
  sourceRecordKey: string,
): IdByKind[K] {
  const result = deriveStableId(kind, sourceId, sourceRecordKey);
  if (!result.ok) throw new Error(`Synthetic ${kind} id was rejected`);
  return result.id;
}

/** UTF-8 byte length of a bundle text, as reported by a publisher's byteSize. */
export function bundleByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Build one sealed, serialized synthetic catalogue bundle and its manifest.
 * The bundle passes domain deserialization, referential integrity and the
 * update pipeline's checksum, identity and count checks. Asynchronous because
 * the manifest and descriptor checksums are the SHA-256 transport digest of
 * the bundle bytes (Web Crypto); the internal FNV catalogue checksum stays
 * sealed inside `datasetVersions[0].checksum`.
 */
export async function buildSyntheticCatalogueBundle(
  options: SyntheticBundleOptions,
): Promise<SyntheticBundle> {
  const dataset = options.dataset ?? SYNTHETIC_DATASET;
  const { label } = options;
  const products = options.products ?? SYNTHETIC_DEFAULT_PRODUCTS;
  const ingredients = options.ingredients ?? SYNTHETIC_DEFAULT_INGREDIENTS;
  const sourceId = mustId(
    'DataSource',
    SYNTHETIC_SOURCE_NAMESPACE,
    SYNTHETIC_SOURCE_KEY,
  );
  const datasetVersionId = mustId(
    'DatasetVersion',
    SYNTHETIC_SOURCE_KEY,
    `synthetic-${label}`,
  );

  const dataSource: DataSource = {
    id: sourceId,
    sourceKey: SYNTHETIC_SOURCE_KEY,
    name: 'Synthetic development catalogue',
    authority: 'Fictional Test Authority',
    jurisdiction: presentField('fictional'),
    url: 'https://example.invalid/intermed/synthetic-medication-catalogue',
    licenseOrPermissionReference: presentField('synthetic-no-rights-granted'),
    rightsStatus: 'unresolved',
    allowedUses: ['automated-test'],
    prohibitedUses: [
      'retrieval',
      'server-storage',
      'transformation',
      'display',
      'redistribution',
      'offline-cache',
      'commercial-use',
    ],
    permissionExpiresAt: MISSING,
    attributionRequirements: presentField(
      'Synthetic development data. Not for clinical use.',
    ),
    expectedUpdateCadence: MISSING,
    importMethod: 'synthetic-inline',
    coverageDescription:
      'Fictional products for automated tests. Not for clinical use.',
    reviewOwner: 'none',
    reviewedAt: INSTANT,
  };

  const datasetVersion: DatasetVersion = {
    id: datasetVersionId,
    dataset,
    sourceIds: [sourceId],
    upstreamVersion: MISSING,
    version: `synthetic-${label}`,
    publishedAt: presentField(INSTANT),
    upstreamPublishedAt: MISSING,
    importedAt: INSTANT,
    checksum: '',
    schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
    minimumClientVersion: '0.0.0',
    recordCounts: EMPTY_COUNTS,
    coverage: 'Synthetic development fixture. Not for clinical use.',
    rightsApprovalReference: 'not-approved',
    clinicalReviewReference: 'not-reviewed',
    previousVersionId: MISSING,
    status: 'published',
  };

  const dosageForm: DosageForm = {
    id: mustId('DosageForm', SYNTHETIC_SOURCE_KEY, 'DF-TABLET'),
    displayName: `fictional tablet ${label}`,
    originalSourceText: `fictional tablet ${label}`,
    externalCode: MISSING,
    sourceId: dataSource.id,
    datasetVersionId: datasetVersion.id,
    sourceRecordKey: 'DF-TABLET',
  };

  const manufacturer: Manufacturer = {
    id: mustId('Manufacturer', SYNTHETIC_SOURCE_KEY, 'MF-SYNTHETICA'),
    name: 'Synthetica Laboratories',
    country: MISSING,
    sourceId: dataSource.id,
    sourceEntityId: MISSING,
    datasetVersionId: datasetVersion.id,
    sourceRecordKey: 'MF-SYNTHETICA',
  };

  const holder: MarketingAuthorizationHolder = {
    id: mustId(
      'MarketingAuthorizationHolder',
      SYNTHETIC_SOURCE_KEY,
      'MAH-PLACEBO',
    ),
    name: 'Placebo Holding',
    country: MISSING,
    sourceId: dataSource.id,
    sourceEntityId: MISSING,
    datasetVersionId: datasetVersion.id,
    sourceRecordKey: 'MAH-PLACEBO',
  };

  const ingredientRows: ActiveIngredient[] = ingredients.map((spec) => ({
    id: mustId('ActiveIngredient', SYNTHETIC_SOURCE_KEY, spec.key),
    preferredName: `${spec.name} ${label}`,
    originalNames: [`${spec.name} ${label}`],
    dci: presentField(`${spec.name} ${label}`),
    saltOrForm: MISSING,
    synonyms: [],
    externalMappings: [
      {
        sourceId: dataSource.id,
        sourceIngredientId: `MAP-${spec.key}`,
        mappingVersion: 'synthetic-1',
        reviewStatus: 'unreviewed',
      },
    ],
    sourceId: dataSource.id,
    sourceVersion: 'synthetic-1',
    datasetVersionId: datasetVersion.id,
    sourceRecordKey: spec.key,
  }));
  const ingredientByKey = new Map(
    ingredientRows.map((row) => [row.sourceRecordKey, row]),
  );

  const productRows: MedicationProduct[] = [];
  const joinRows: MedicationIngredient[] = [];
  const atcRows: ATCCode[] = [];
  const documentRows: RegulatoryDocument[] = [];
  const productIds: Record<string, MedicationProductId> = {};

  for (const spec of products) {
    const productId = mustId(
      'MedicationProduct',
      SYNTHETIC_SOURCE_KEY,
      spec.key,
    );
    productIds[spec.key] = productId;
    const atcId = mustId('AtcCode', SYNTHETIC_SOURCE_KEY, `ATC-${spec.key}`);
    const documentId = mustId(
      'RegulatoryDocument',
      SYNTHETIC_SOURCE_KEY,
      `RD-${spec.key}`,
    );
    atcRows.push({
      id: atcId,
      code: `SYN-${spec.key}`,
      codeSystem: 'synthetic-illustrative',
      illustrative: true,
      displayName: presentField(`Synthetic illustrative class ${label}`),
      classificationVersion: MISSING,
      sourceId: dataSource.id,
      datasetVersionId: datasetVersion.id,
      sourceRecordKey: `ATC-${spec.key}`,
    });
    documentRows.push({
      id: documentId,
      productId,
      type: 'other',
      title: presentField(`Fictional ${spec.name} note`),
      url: 'https://example.invalid/intermed/synthetic-document',
      language: presentField('ro'),
      documentVersion: MISSING,
      publishedAt: MISSING,
      retrievedAt: MISSING,
      lastCheckedAt: INSTANT,
      sourceId: dataSource.id,
      sourceVersion: 'synthetic-1',
      datasetVersionId: datasetVersion.id,
      cachedContentReference: MISSING,
      cacheRightsStatus: 'not-assessed',
      checksum: MISSING,
      sourceRecordKey: `RD-${spec.key}`,
    });
    productRows.push({
      id: productId,
      sourceId: dataSource.id,
      sourceProductId: spec.key,
      cim: spec.cim !== undefined ? presentField(spec.cim) : MISSING,
      commercialName: `${spec.name} ${label}`,
      originalDciText: MISSING,
      strengthText: presentField('500 mg'),
      dosageFormId: presentField(dosageForm.id),
      route: presentField('oral-fictional'),
      atcCodeIds: [atcId],
      manufacturerIds: [manufacturer.id],
      marketingAuthorizationHolderId: presentField(holder.id),
      authorizationNumber: presentField(`AUTH-SYN-${spec.key}`),
      authorizationDate: MISSING,
      authorizationStatus: MISSING,
      presentationOrPackDescription: MISSING,
      regulatoryDocumentIds: [documentId],
      sourceVersion: 'synthetic-1',
      datasetVersionId: datasetVersion.id,
      firstSeenAt: INSTANT,
      lastSeenAt: INSTANT,
      status: 'active',
    });
    const ingredientKeys = spec.ingredientKeys ?? [];
    for (const ingredientKey of ingredientKeys) {
      const ingredient = ingredientByKey.get(ingredientKey);
      if (!ingredient)
        throw new Error(`Synthetic ingredient ${ingredientKey} is not defined`);
      joinRows.push({
        id: mustId(
          'MedicationIngredient',
          SYNTHETIC_SOURCE_KEY,
          `${spec.key}+${ingredientKey}`,
        ),
        productId,
        ingredientId: presentField(ingredient.id),
        sourceIngredientText: ingredient.preferredName,
        strengthValue: presentField('500'),
        strengthValueNormalized: presentField('500'),
        strengthUnit: { status: 'present', sourceText: 'mg' },
        denominatorValue: MISSING,
        denominatorValueNormalized: MISSING,
        denominatorUnit: MISSING,
        strengthOriginalText: presentField('500 mg'),
        mappingStatus: 'confirmed',
        mappingVersion: 'synthetic-1',
        sourceId: dataSource.id,
        datasetVersionId: datasetVersion.id,
        sourceRecordKey: `${spec.key}+${ingredientKey}`,
      });
    }
  }

  const snapshot: MedicationCatalogueSnapshot = {
    dataSources: [dataSource],
    datasetVersions: [datasetVersion],
    products: productRows,
    activeIngredients: ingredientRows,
    medicationIngredients: joinRows,
    atcCodes: atcRows,
    dosageForms: [dosageForm],
    manufacturers: [manufacturer],
    marketingAuthorizationHolders: [holder],
    regulatoryDocuments: documentRows,
  };
  const sealed = sealCatalogue(snapshot);
  const text = serializeCatalogue(sealed);
  const version = sealed.datasetVersions[0];
  if (!version) throw new Error('Synthetic bundle has no dataset version');
  const sequence = options.sequence ?? (syntheticSequenceCounter += 1);
  const publishedAt =
    options.publishedAt !== undefined ? options.publishedAt : INSTANT;
  const signingKeyId = options.signingKeyId ?? SYNTHETIC_SIGNING_KEY_ID;
  const checksum = await sha256TransportChecksum(
    new TextEncoder().encode(text),
  );
  const recordCounts = Object.fromEntries(Object.entries(version.recordCounts));
  const unsignedManifest = {
    dataset,
    datasetVersionId: version.id,
    version: version.version,
    sourceIds: version.sourceIds,
    upstreamVersion: `SYNTHETIC-UPSTREAM-${label.toUpperCase()}`,
    upstreamPublishedAt: null,
    publishedAt,
    importedAt: version.importedAt,
    checksum,
    schemaVersion: version.schemaVersion,
    minimumClientVersion: version.minimumClientVersion,
    recordCounts,
    coverage: version.coverage,
    rightsApprovalReference: version.rightsApprovalReference,
    clinicalReviewReference: version.clinicalReviewReference,
    previousVersionId: null,
    sequence,
    signingKeyId,
  };
  const signature = await signSyntheticManifest(
    unsignedManifest,
    options.privateKeyPkcs8,
  );
  const manifest: PublishedDatasetManifest = {
    ...unsignedManifest,
    signature,
  };
  const descriptor: PublishedBundleDescriptor = {
    id: `synthetic-bundle-${label}`,
    datasetVersionId: version.id,
    fileName: `synthetic-bundle-${label}.json`,
    contentType: 'application/json',
    byteSize: bundleByteLength(text),
    checksum: manifest.checksum,
    url: `https://fixtures.invalid/synthetic-bundle-${label}.json`,
  };
  return {
    manifest,
    descriptor,
    text,
    dataset,
    generationId: version.id,
    productIds,
  };
}
