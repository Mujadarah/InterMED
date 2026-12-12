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

/**
 * Clinician-reviewed mapping from an InterMED canonical `ActiveIngredientId`
 * to a provider's native ingredient identifier.
 */
export interface ReviewedIngredientCrosswalk {
  readonly ingredientId: ActiveIngredientId;
  readonly providerIngredientId: string;
  readonly mappingVersion: string;
  readonly reviewStatus: 'reviewed';
}

/**
 * One rights-cleared, locally stored interaction snapshot for an
 * `offline-licensed` provider (e.g., clarified DDInter 2.0, Stockley's, or
 * DrugBank Clinical).
 */
export interface OfflineInteractionSnapshot {
  readonly providerId: string;
  readonly sourceId: DataSourceId;
  readonly sourceVersion: string;
  readonly rightsStatus: ProviderRightsStatus;
  readonly permissionExpiresAt?: string | null;
  readonly capabilities?: ProviderCapabilities;
  readonly retrievedAt: string;
  /** Provider ingredient identifiers covered by this snapshot. */
  readonly coveredProviderIngredientIds: readonly string[];
  /** Native interaction records keyed by canonical InterMED ingredient IDs. */
  readonly records: readonly DrugInteraction[];
  /** Supporting evidence entries referenced by `records[i].evidenceIds`. */
  readonly evidence: readonly InteractionEvidence[];
}

export interface OfflineSnapshotProviderOptions {
  readonly snapshot: OfflineInteractionSnapshot;
  /**
   * Catalogue ingredients or pre-extracted reviewed crosswalk entries used to
   * map InterMED canonical ingredients to the provider's native identifiers.
   * Only mappings with `reviewStatus === 'reviewed'` for `snapshot.sourceId`
   * are accepted.
   */
  readonly ingredients?: readonly ActiveIngredient[];
  readonly crosswalk?: readonly ReviewedIngredientCrosswalk[];
  readonly now?: () => string;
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

function canonicalPairKey(
  a: ActiveIngredientId,
  b: ActiveIngredientId,
): string {
  return a <= b ? `${a}\u001f${b}` : `${b}\u001f${a}`;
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
 * Create an `offline-licensed` `DrugInteractionProvider` backed by a local
 * interaction snapshot. Runs without network access, enforces rights & expiry,
 * requires clinician-reviewed ingredient crosswalks, and preserves native
 * severity, evidence, and explicit coverage limits.
 */
export function createOfflineSnapshotInteractionProvider(
  options: OfflineSnapshotProviderOptions,
): DrugInteractionProvider {
  const { snapshot } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const coveredSet = new Set(snapshot.coveredProviderIngredientIds);
  const crosswalk = buildCrosswalkMap(
    snapshot.sourceId,
    options.ingredients,
    options.crosswalk,
  );

  const effectiveRightsStatus = (): ProviderRightsStatus => {
    if (snapshot.rightsStatus !== 'permitted') return snapshot.rightsStatus;
    if (isExpired(snapshot.permissionExpiresAt, now())) return 'not-permitted';
    return 'permitted';
  };

  const describe = (): ProviderDescriptor => ({
    providerId: snapshot.providerId,
    sourceId: snapshot.sourceId,
    sourceVersion: snapshot.sourceVersion,
    availability: 'offline-licensed',
    capabilities: snapshot.capabilities ?? { evaluableContextLimitations: [] },
    rightsStatus: effectiveRightsStatus(),
  });

  return {
    describe,
    evaluate: async (request: ProviderRequest): Promise<ProviderResult> => {
      const currentRights = effectiveRightsStatus();
      if (currentRights !== 'permitted') {
        return {
          providerId: snapshot.providerId,
          sourceId: snapshot.sourceId,
          sourceVersion: snapshot.sourceVersion,
          status: 'unavailable',
          pairCoverage: request.pairs.map((pair) => ({
            pair,
            status: 'not-covered',
            reason: 'rights-not-permitted',
          })),
          records: [],
          evidence: [],
          retrievedAt: snapshot.retrievedAt,
          reason: 'rights-not-permitted',
        };
      }

      const recordsByPair = new Map<string, DrugInteraction[]>();
      for (const record of snapshot.records) {
        if (record.datasetVersionId !== request.datasetVersionId) continue;
        const key = canonicalPairKey(
          record.ingredientAId,
          record.ingredientBId,
        );
        const list = recordsByPair.get(key) ?? [];
        list.push(record);
        recordsByPair.set(key, list);
      }

      const pairCoverage: ProviderPairCoverage[] = [];
      const matchedRecords: DrugInteraction[] = [];
      const evidenceIds = new Set<string>();

      for (const pair of request.pairs) {
        const [a, b]: CanonicalIngredientPair = pair;
        const mappedA = crosswalk.get(a);
        const mappedB = crosswalk.get(b);
        if (!mappedA || !mappedB) {
          pairCoverage.push({
            pair,
            status: 'not-covered',
            retrievedAt: snapshot.retrievedAt,
            reason: 'unmapped-ingredient',
          });
          continue;
        }
        if (!coveredSet.has(mappedA) || !coveredSet.has(mappedB)) {
          pairCoverage.push({
            pair,
            status: 'not-covered',
            retrievedAt: snapshot.retrievedAt,
            reason: 'ingredient-not-covered-by-snapshot',
          });
          continue;
        }
        const pairRecords = recordsByPair.get(canonicalPairKey(a, b)) ?? [];
        if (pairRecords.length > 0) {
          pairCoverage.push({
            pair,
            status: 'reported',
            retrievedAt: snapshot.retrievedAt,
          });
          for (const rec of pairRecords) {
            matchedRecords.push(rec);
            for (const eid of rec.evidenceIds) evidenceIds.add(eid);
          }
        } else {
          pairCoverage.push({
            pair,
            status: 'covered-no-record',
            retrievedAt: snapshot.retrievedAt,
          });
        }
      }

      const matchedEvidence: InteractionEvidence[] = snapshot.evidence.filter(
        (item) => evidenceIds.has(item.id),
      );

      return {
        providerId: snapshot.providerId,
        sourceId: snapshot.sourceId,
        sourceVersion: snapshot.sourceVersion,
        status: 'available',
        pairCoverage,
        records: matchedRecords,
        evidence: matchedEvidence,
        retrievedAt: snapshot.retrievedAt,
      };
    },
  };
}
