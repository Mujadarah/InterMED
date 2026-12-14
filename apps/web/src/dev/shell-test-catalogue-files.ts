import {
  buildSyntheticCatalogueBundle,
  SYNTHETIC_DATASET,
  type SyntheticBundle,
} from '@intermed/local-store';

/** Generation label embedded in the server-prepared fictional catalogue. */
export const SHELL_TEST_CATALOGUE_LABEL = 'shell-test-v1';

/** Same-origin URL prefix where the server-prepared JSON files are served. */
export const SHELL_TEST_CATALOGUE_PREFIX = '/shell-test-catalogue';

export interface ServerPreparedCatalogueFiles {
  readonly bundle: SyntheticBundle;
  readonly manifestJson: string;
  readonly descriptorJson: string;
  readonly bundleJson: string;
}

/**
 * Prepare the clearly fictional JSON catalogue payload (manifest, same-origin
 * descriptor, and sealed bundle text) using the existing synthetic builder.
 */
export async function prepareShellTestCatalogueFiles(
  label: string = SHELL_TEST_CATALOGUE_LABEL,
): Promise<ServerPreparedCatalogueFiles> {
  const bundle = await buildSyntheticCatalogueBundle({
    label,
    dataset: SYNTHETIC_DATASET,
  });
  const descriptor = {
    ...bundle.descriptor,
    url: `${SHELL_TEST_CATALOGUE_PREFIX}/bundle.json`,
  };
  return {
    bundle,
    manifestJson: JSON.stringify(bundle.manifest, null, 2),
    descriptorJson: JSON.stringify(descriptor, null, 2),
    bundleJson: bundle.text,
  };
}
