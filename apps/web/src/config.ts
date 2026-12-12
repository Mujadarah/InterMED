import { z } from 'zod';

/**
 * Public, nonsecret identifiers of the published-dataset reader. They locate
 * public resources only: no key, token or credential may ever appear here.
 */
export interface PublishedDatasetConfig {
  readonly endpoint: string;
  readonly projectId: string;
  readonly publishedBucketId: string;
}

export type ReleaseProfile = 'reference' | 'clinical-preview';

export interface AppConfig {
  readonly mode: 'mock';
  readonly releaseProfile: ReleaseProfile;
  readonly publishedDatasets?: PublishedDatasetConfig;
}

const invalidConfigurationMessage =
  'Invalid public configuration. Use VITE_RUNTIME_MODE=mock and VITE_RELEASE_PROFILE=reference|clinical-preview with optional public reader identifiers.';

/** Credential shapes that must never ship in a frontend build. */
const credentialShapes: readonly RegExp[] = [
  /standard_[A-Za-z0-9._-]{8,}/,
  /\b[a-fA-F0-9]{32,}\b/,
  /(?<![A-Za-z0-9+/=])[A-Za-z0-9+/]{56,}={0,2}(?![A-Za-z0-9+/=])/,
];

/**
 * Whether a public value has the shape of credential material. Every frontend
 * variable is public, so key-shaped values are refused instead of shipped.
 */
export function looksLikeCredential(value: string): boolean {
  return credentialShapes.some((shape) => shape.test(value));
}

/** Appwrite resource identifiers are short public slugs. */
const resourceIdentifier = z
  .string()
  .min(1)
  .max(36)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);

/** Public API base URL: https only, without embedded credentials or queries. */
const apiEndpoint = z
  .string()
  .min(1)
  .max(200)
  .regex(/^https:\/\/[^/\s@?#]+\/[^?\s#]*$/);

const publicEnvironment = z.strictObject({
  VITE_RUNTIME_MODE: z.literal('mock').default('mock'),
  VITE_RELEASE_PROFILE: z
    .enum(['reference', 'clinical-preview'])
    .default('reference'),
  VITE_PUBLISHED_DATASETS_ENDPOINT: apiEndpoint.optional(),
  VITE_APPWRITE_PROJECT_ID: resourceIdentifier.optional(),
  VITE_APPWRITE_PUBLISHED_BUCKET_ID: resourceIdentifier.optional(),
});

/**
 * Parse VITE_ environment values, defaulting an omitted runtime mode to mock
 * and an omitted release profile to reference (fail-closed public release).
 * Ignore non-VITE_ keys and reject unknown public keys, unsupported modes or
 * release profiles, credential-shaped values and partial reader identifiers.
 * @throws {Error} When public configuration is invalid, without exposing values.
 */
export function parseConfig(env: Record<string, unknown>): AppConfig {
  const values = Object.fromEntries(
    Object.entries(env).filter(([key]) => key.startsWith('VITE_')),
  );
  if (
    Object.values(values).some(
      (value) => typeof value === 'string' && looksLikeCredential(value),
    )
  )
    throw new Error(invalidConfigurationMessage);
  const result = publicEnvironment.safeParse(values);
  if (!result.success) throw new Error(invalidConfigurationMessage);
  const {
    VITE_PUBLISHED_DATASETS_ENDPOINT: endpoint,
    VITE_APPWRITE_PROJECT_ID: projectId,
    VITE_APPWRITE_PUBLISHED_BUCKET_ID: publishedBucketId,
    VITE_RUNTIME_MODE: mode,
    VITE_RELEASE_PROFILE: releaseProfile,
  } = result.data;
  const identifiers = [endpoint, projectId, publishedBucketId];
  const configured = identifiers.filter((value) => value !== undefined).length;
  if (configured !== 0 && configured !== identifiers.length)
    throw new Error(invalidConfigurationMessage);
  if (!endpoint || !projectId || !publishedBucketId)
    return { mode, releaseProfile };
  return {
    mode,
    releaseProfile,
    publishedDatasets: { endpoint, projectId, publishedBucketId },
  };
}

/**
 * Resolve the compile-time release profile from the Vite build mode and
 * public VITE_ environment. Explicit profile modes (`reference` and
 * `clinical-preview`) must not conflict with `VITE_RELEASE_PROFILE`; omitted
 * profiles always default to `reference` so unconfigured builds fail closed.
 * @throws {Error} When mode and VITE_RELEASE_PROFILE disagree or config is invalid.
 */
export function resolveReleaseProfile(
  mode: string,
  env: Record<string, unknown>,
): ReleaseProfile {
  const explicitModeProfile: ReleaseProfile | null =
    mode === 'reference' || mode === 'clinical-preview' ? mode : null;
  const rawEnvProfile = env['VITE_RELEASE_PROFILE'];
  const config = parseConfig(env);
  if (
    explicitModeProfile !== null &&
    rawEnvProfile !== undefined &&
    rawEnvProfile !== explicitModeProfile
  ) {
    throw new Error(
      `Conflicting release profile: Vite mode "${explicitModeProfile}" cannot be combined with VITE_RELEASE_PROFILE="${String(rawEnvProfile)}".`,
    );
  }
  return explicitModeProfile ?? config.releaseProfile;
}
