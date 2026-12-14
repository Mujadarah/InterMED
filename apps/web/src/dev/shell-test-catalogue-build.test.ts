import { describe, expect, it } from 'vitest';
import {
  checkBundle,
  checkManifest,
  SYNTHETIC_DATASET,
} from '@intermed/local-store';
import {
  prepareShellTestCatalogueFiles,
  SHELL_TEST_CATALOGUE_LABEL,
  SHELL_TEST_CATALOGUE_PREFIX,
} from './shell-test-catalogue-files';

describe('prepareShellTestCatalogueFiles', () => {
  it('emits a valid, clearly fictional same-origin manifest, descriptor, and sealed bundle', async () => {
    const files = await prepareShellTestCatalogueFiles();
    const manifest = JSON.parse(files.manifestJson);
    const descriptor = JSON.parse(files.descriptorJson);

    expect(checkManifest(manifest, SYNTHETIC_DATASET)).toBeNull();
    expect(descriptor.datasetVersionId).toBe(manifest.datasetVersionId);
    expect(descriptor.url).toBe(`${SHELL_TEST_CATALOGUE_PREFIX}/bundle.json`);
    expect(descriptor.byteSize).toBe(
      new TextEncoder().encode(files.bundleJson).byteLength,
    );

    const validated = await checkBundle(manifest, files.bundleJson);
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.synthetic).toBe(true);
      expect(
        validated.snapshot.products.map((product) => product.commercialName),
      ).toEqual([
        `Fictivol ${SHELL_TEST_CATALOGUE_LABEL}`,
        `Placebex ${SHELL_TEST_CATALOGUE_LABEL}`,
      ]);
    }
  });
});
