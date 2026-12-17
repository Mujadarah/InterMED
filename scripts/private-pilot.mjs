// Bundle this CLI with the repository's Rolldown. No downloads or publication.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  deriveStableId,
  MISSING,
  presentField as present,
  sealCatalogue,
  serializeCatalogue,
  MEDICATION_CATALOGUE_SCHEMA_VERSION,
} from '@intermed/domain';
import {
  checkBundle,
  checkManifest,
} from '../tests/importer/support/validate.ts';

if (process.env.CI) throw Error('Local generation only');
const rows = JSON.parse(readFileSync(0, 'utf8'));
const digest = (value) => createHash('sha256').update(value).digest('hex');
const instant = new Date().toISOString().slice(0, 19) + 'Z';
const version =
  instant.slice(0, 10) +
  '-' +
  digest(JSON.stringify(rows) + instant).slice(0, 12);
function id(kind, source, key) {
  const result = deriveStableId(kind, source, key);
  if (!result.ok) throw Error('Invalid source identity');
  return result.id;
}
const dataset = 'intermed-pilot';
const datasetVersionId = id('DatasetVersion', dataset, version);
const dataSources = [
  {
    sourceKey: 'anmdmr',
    name: 'ANMDMR human medicines',
    authority: 'ANMDMR',
    url: 'https://nomenclator.anm.ro/files/nomenclator.xlsx',
    attributionRequirements: MISSING,
  },
  {
    sourceKey: 'union-register',
    licenseOrPermissionReference: present(
      'https://creativecommons.org/licenses/by/4.0/',
    ),
    name: 'EU Union Register',
    authority: 'European Commission',
    url: 'https://ec.europa.eu/health/documents/community-register/ods/ods_products.json',
    attributionRequirements: present(
      '© European Union, ' +
        instant.slice(0, 4) +
        '. European Commission, Union Register of medicinal products. CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ — Selected and reformatted for private testing.',
    ),
  },
].map((source) => ({
  ...source,
  id: id('DataSource', 'intermed', source.sourceKey),
  jurisdiction: MISSING,
  licenseOrPermissionReference: source.licenseOrPermissionReference ?? MISSING,
  rightsStatus: 'unresolved',
  allowedUses: [],
  prohibitedUses: ['redistribution', 'server-storage', 'commercial-use'],
  permissionExpiresAt: MISSING,
  expectedUpdateCadence: MISSING,
  importMethod: 'private-file',
  coverageDescription: 'Selected human product identities only',
  reviewOwner: 'unassigned',
  reviewedAt: instant,
}));
const products = [],
  medicationIngredients = [],
  dosageForms = [];
const supplied = (value) =>
  typeof value === 'string' && !['', '-', '*'].includes(value.trim());
for (const [index, source] of dataSources.entries()) {
  const common = { sourceId: source.id, datasetVersionId };
  for (const [key, name, ingredient, form, strength] of rows[index]) {
    const stable = (kind) => id(kind, source.sourceKey, key);
    const productId = stable('MedicationProduct');
    if (supplied(form))
      dosageForms.push({
        ...common,
        id: stable('DosageForm'),
        sourceRecordKey: key,
        displayName: form,
        originalSourceText: form,
        externalCode: MISSING,
      });
    products.push({
      ...common,
      id: productId,
      sourceProductId: key,
      cim: index === 0 ? present(key) : MISSING,
      commercialName: name,
      originalDciText: index === 0 ? present(ingredient) : MISSING,
      strengthText: supplied(strength) ? present(strength) : MISSING,
      dosageFormId: supplied(form) ? present(stable('DosageForm')) : MISSING,
      route: MISSING,
      atcCodeIds: [],
      manufacturerIds: [],
      marketingAuthorizationHolderId: MISSING,
      authorizationNumber: index === 1 ? present(key) : MISSING,
      authorizationDate: MISSING,
      authorizationStatus: MISSING,
      presentationOrPackDescription: MISSING,
      regulatoryDocumentIds: [],
      sourceVersion: version,
      firstSeenAt: instant,
      lastSeenAt: instant,
      status: 'unresolved',
    });
    medicationIngredients.push({
      ...common,
      id: stable('MedicationIngredient'),
      sourceRecordKey: key,
      productId,
      ingredientId: MISSING,
      sourceIngredientText: ingredient,
      strengthValue: MISSING,
      strengthValueNormalized: MISSING,
      strengthUnit: MISSING,
      denominatorValue: MISSING,
      denominatorValueNormalized: MISSING,
      denominatorUnit: MISSING,
      strengthOriginalText: MISSING,
      mappingStatus: 'unresolved',
      mappingVersion: version,
    });
  }
}
const metadata = {
  dataset,
  version,
  sourceIds: dataSources.map((s) => s.id),
  importedAt: instant,
  schemaVersion: MEDICATION_CATALOGUE_SCHEMA_VERSION,
  minimumClientVersion: '0.0.0',
  coverage: 'Private identity sample only',
  rightsApprovalReference: 'not-approved',
  clinicalReviewReference: 'not-reviewed',
};
const snapshot = sealCatalogue({
  dataSources,
  products,
  medicationIngredients,
  dosageForms,
  activeIngredients: [],
  atcCodes: [],
  manufacturers: [],
  marketingAuthorizationHolders: [],
  regulatoryDocuments: [],
  datasetVersions: [
    {
      ...metadata,
      id: datasetVersionId,
      upstreamVersion: MISSING,
      upstreamPublishedAt: MISSING,
      publishedAt: MISSING,
      previousVersionId: MISSING,
      status: 'validated',
      checksum: '',
      recordCounts: {},
    },
  ],
});
const text = serializeCatalogue(snapshot);
const manifest = {
  ...metadata,
  datasetVersionId,
  checksum: 'sha256:' + digest(text),
  recordCounts: snapshot.datasetVersions[0].recordCounts,
  upstreamVersion: null,
  upstreamPublishedAt: null,
  publishedAt: null,
  previousVersionId: null,
};
const failure = checkManifest(manifest, dataset);
const checked = await checkBundle(manifest, text);
if (failure || !checked.ok) throw Error(failure || checked.reason);
writeFileSync(
  'pilot.json',
  JSON.stringify({ format: 'intermed-pilot-1', manifest, text }),
  { flag: 'wx', mode: 0o600 },
);
