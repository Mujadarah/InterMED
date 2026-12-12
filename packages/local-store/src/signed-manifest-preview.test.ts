import { expect, it } from 'vitest';
import { buildSyntheticCatalogueBundle } from './synthetic-bundle';
import {
  previewManifestBytes,
  verifyPreviewManifest,
} from './signed-manifest-preview';

async function fixture() {
  const subtle = globalThis.crypto.subtle;
  const keys = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  const { manifest } = await buildSyntheticCatalogueBundle({
    label: 'fictional-signature-test',
  });
  const sequence = 2;
  const keyId = 'fictional-test-key';
  const signature = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      keys.privateKey,
      previewManifestBytes(manifest, sequence, keyId),
    ),
  );
  return {
    input: { manifest, sequence, keyId, signature },
    trustedKeys: new Map([[keyId, keys.publicKey]]),
    subtle,
  };
}

it('verifies a fictional signed manifest independent of record-count property order', async () => {
  const { input, trustedKeys, subtle } = await fixture();
  const reversed = Object.fromEntries(
    Object.entries(input.manifest.recordCounts).reverse(),
  );
  await expect(
    verifyPreviewManifest(
      { ...input, manifest: { ...input.manifest, recordCounts: reversed } },
      trustedKeys,
      1,
      subtle,
    ),
  ).resolves.toBe('verified');
});

it('rejects unknown signers and changes to a signed publication field', async () => {
  const { input, trustedKeys, subtle } = await fixture();
  await expect(
    verifyPreviewManifest(input, new Map(), 0, subtle),
  ).resolves.toBe('unknown-key');
  await expect(
    verifyPreviewManifest(
      {
        ...input,
        manifest: { ...input.manifest, coverage: 'Different coverage' },
      },
      trustedKeys,
      0,
      subtle,
    ),
  ).resolves.toBe('invalid-signature');
});

it('does not accept an equal or older sequence, or an invalid checkpoint', async () => {
  const { input, trustedKeys, subtle } = await fixture();
  for (const checkpoint of [2, 3]) {
    await expect(
      verifyPreviewManifest(input, trustedKeys, checkpoint, subtle),
    ).resolves.toBe('sequence-not-newer');
  }
  await expect(
    verifyPreviewManifest(input, trustedKeys, -1, subtle),
  ).resolves.toBe('invalid-sequence');
});

it('includes the release sequence in the bytes protected by the signature', async () => {
  const { input } = await fixture();
  expect(
    previewManifestBytes(input.manifest, input.sequence + 1, input.keyId),
  ).not.toEqual(
    previewManifestBytes(input.manifest, input.sequence, input.keyId),
  );
});
