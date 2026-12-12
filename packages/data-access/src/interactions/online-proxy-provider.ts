import type {
  ActiveIngredient,
  ActiveIngredientId,
  CanonicalIngredientPair,
  DataSourceId,
  DrugInteraction,
  DrugInteractionProvider,
  InteractionEvidence,
  ProviderCapabilities,
  ProviderDescriptor,
  ProviderPairCoverage,
  ProviderRequest,
  ProviderResult,
  ProviderRightsStatus,
} from '@intermed/domain';
import { z } from 'zod';
import type { ReviewedIngredientCrosswalk } from './offline-snapshot-provider';

export interface ProxyFetchOptions {
  readonly method: 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly cache?: 'no-store';
}

export interface ProxyFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type ProxyFetchLike = (
  url: string,
  options: ProxyFetchOptions,
) => Promise<ProxyFetchResponse>;

export interface OnlineProxyProviderOptions {
  readonly providerId: string;
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  /** HTTPS URL of InterMED's server-side proxy. Never carries vendor secrets. */
  readonly proxyEndpoint: string;
  readonly rightsStatus: ProviderRightsStatus;
  readonly permissionExpiresAt?: string | null;
  readonly capabilities?: ProviderCapabilities;
  readonly ingredients?: readonly ActiveIngredient[];
  readonly crosswalk?: readonly ReviewedIngredientCrosswalk[];
  readonly fetchLike: ProxyFetchLike;
  readonly now?: () => string;
}

const proxyPairCoverageSchema = z.object({
  pair: z.tuple([z.string().min(1), z.string().min(1)]),
  status: z.enum([
    'reported',
    'covered-no-record',
    'not-covered',
    'unsupported-context',
  ]),
  retrievedAt: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  stale: z.boolean().optional(),
});

const proxyResponseSchema = z.object({
  providerId: z.string().min(1),
  sourceId: z.string().min(1),
  sourceVersion: z.string().min(1),
  status: z.enum(['available', 'unavailable']),
  pairCoverage: z.array(proxyPairCoverageSchema),
  records: z.array(z.record(z.string(), z.unknown())),
  evidence: z.array(z.record(z.string(), z.unknown())),
  retrievedAt: z.string().min(1),
  reason: z.string().min(1).optional(),
});

function isHttpsEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

function isExpired(
  permissionExpiresAt: string | null | undefined,
  nowIso: string,
): boolean {
  if (!permissionExpiresAt) return false;
  const expiresMs = Date.parse(permissionExpiresAt);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(expiresMs) || Number.isNaN(nowMs)) return true;
  return expiresMs <= nowMs;
}

function buildCrosswalkMap(
  sourceId: DataSourceId,
  ingredients: readonly ActiveIngredient[] | undefined,
  explicitCrosswalk: readonly ReviewedIngredientCrosswalk[] | undefined,
): Map<ActiveIngredientId, string> {
  const mapped = new Map<ActiveIngredientId, string>();
  if (explicitCrosswalk) {
    for (const entry of explicitCrosswalk) {
      if (
        entry.reviewStatus === 'reviewed' &&
        entry.providerIngredientId.trim()
      ) {
        mapped.set(entry.ingredientId, entry.providerIngredientId.trim());
      }
    }
  }
  if (ingredients) {
    for (const ingredient of ingredients) {
      for (const mapping of ingredient.externalMappings) {
        if (
          mapping.sourceId === sourceId &&
          mapping.reviewStatus === 'reviewed' &&
          mapping.sourceIngredientId.trim()
        ) {
          mapped.set(ingredient.id, mapping.sourceIngredientId.trim());
          break;
        }
      }
    }
  }
  return mapped;
}

/**
 * Create an `online-only` `DrugInteractionProvider` backed by a server-side
 * HTTPS proxy. Keeps all vendor API credentials on the server, never caches
 * responses for offline reuse (`cache: 'no-store'`), fails closed when offline
 * or when proxy responses are malformed, and enforces clinician-reviewed
 * ingredient crosswalks.
 */
export function createOnlineProxyInteractionProvider(
  options: OnlineProxyProviderOptions,
): DrugInteractionProvider {
  if (!isHttpsEndpoint(options.proxyEndpoint)) {
    throw new Error(
      'Online interaction proxy endpoint must be an HTTPS URL without embedded credentials.',
    );
  }
  const now = options.now ?? (() => new Date().toISOString());
  const crosswalk = buildCrosswalkMap(
    options.sourceId,
    options.ingredients,
    options.crosswalk,
  );

  const effectiveRightsStatus = (): ProviderRightsStatus => {
    if (options.rightsStatus !== 'permitted') return options.rightsStatus;
    if (isExpired(options.permissionExpiresAt, now())) return 'not-permitted';
    return 'permitted';
  };

  const describe = (): ProviderDescriptor => ({
    providerId: options.providerId,
    sourceId: options.sourceId,
    sourceVersion: options.sourceVersion,
    availability: 'online-only',
    capabilities: options.capabilities ?? { evaluableContextLimitations: [] },
    rightsStatus: effectiveRightsStatus(),
  });

  const unavailableResult = (
    pairs: readonly CanonicalIngredientPair[],
    reason: string,
  ): ProviderResult => ({
    providerId: options.providerId,
    sourceId: options.sourceId,
    sourceVersion: options.sourceVersion,
    status: 'unavailable',
    pairCoverage: pairs.map((pair) => ({
      pair,
      status: 'not-covered',
      reason,
    })),
    records: [],
    evidence: [],
    retrievedAt: now(),
    reason,
  });

  return {
    describe,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      if (effectiveRightsStatus() !== 'permitted') {
        return unavailableResult(request.pairs, 'rights-not-permitted');
      }
      if (!request.online) {
        return unavailableResult(request.pairs, 'online-required');
      }

      const mappedPairs: CanonicalIngredientPair[] = [];
      const unmappedCoverage: ProviderPairCoverage[] = [];
      const providerIngredientByCanonical: Record<string, string> = {};

      for (const pair of request.pairs) {
        const [a, b] = pair;
        const mappedA = crosswalk.get(a);
        const mappedB = crosswalk.get(b);
        if (!mappedA || !mappedB) {
          unmappedCoverage.push({
            pair,
            status: 'not-covered',
            retrievedAt: now(),
            reason: 'unmapped-ingredient',
          });
        } else {
          mappedPairs.push(pair);
          providerIngredientByCanonical[a] = mappedA;
          providerIngredientByCanonical[b] = mappedB;
        }
      }

      if (mappedPairs.length === 0) {
        return {
          providerId: options.providerId,
          sourceId: options.sourceId,
          sourceVersion: options.sourceVersion,
          status: 'available',
          pairCoverage: unmappedCoverage,
          records: [],
          evidence: [],
          retrievedAt: now(),
        };
      }

      let response: ProxyFetchResponse;
      try {
        response = await options.fetchLike(options.proxyEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          },
          cache: 'no-store',
          body: JSON.stringify({
            datasetVersionId: request.datasetVersionId,
            pairs: mappedPairs,
            providerIngredientMap: providerIngredientByCanonical,
            context: request.context,
          }),
        });
      } catch {
        return unavailableResult(request.pairs, 'proxy-transport-error');
      }

      if (!response.ok) {
        return unavailableResult(
          request.pairs,
          response.status >= 400 && response.status < 500
            ? 'proxy-denied'
            : 'proxy-transport-error',
        );
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch {
        return unavailableResult(request.pairs, 'invalid-proxy-response');
      }

      const parsed = proxyResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        return unavailableResult(request.pairs, 'invalid-proxy-response');
      }

      const proxyCoverage: ProviderPairCoverage[] =
        parsed.data.pairCoverage.map((entry) => ({
          pair: entry.pair as unknown as CanonicalIngredientPair,
          status: entry.status,
          ...(entry.retrievedAt !== undefined
            ? { retrievedAt: entry.retrievedAt }
            : {}),
          ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
          ...(entry.stale !== undefined ? { stale: entry.stale } : {}),
        }));

      return {
        providerId: parsed.data.providerId,
        sourceId: parsed.data.sourceId as DataSourceId,
        sourceVersion: parsed.data.sourceVersion,
        status: parsed.data.status,
        pairCoverage: [...proxyCoverage, ...unmappedCoverage],
        records: parsed.data.records as unknown as readonly DrugInteraction[],
        evidence: parsed.data
          .evidence as unknown as readonly InteractionEvidence[],
        retrievedAt: parsed.data.retrievedAt,
        ...(parsed.data.reason !== undefined
          ? { reason: parsed.data.reason }
          : {}),
      };
    },
  };
}
