import {
  canonicalPair,
  type ActiveIngredientId,
  type CanonicalIngredientPair,
  type DrugInteraction,
  type EvaluatedPairCoverage,
  type InteractionDisagreement,
  type InteractionEvidence,
  type MedicationProduct,
} from '@intermed/domain';
import {
  checkerSource,
  type checkInteractions,
} from '../application/interaction-checker';

export type InteractionResultData = Awaited<
  ReturnType<typeof checkInteractions>
>;

export type InteractionCardState =
  | 'reported'
  | 'no-interaction-found'
  | 'not-assessed'
  | 'sources-disagree'
  | 'single-source-inconsistency';

export interface CitationView {
  readonly id: string;
  readonly title?: string;
  readonly organization?: string;
  readonly publicationDate?: string;
  readonly urlOrDoi?: string;
  readonly evidenceLevel?: string;
  readonly sourceVersion: string;
  readonly reviewStatus: string;
}

export interface InteractionRecordView {
  readonly id: string;
  readonly severity?: string;
  readonly clinicalEffect?: string;
  readonly mechanism?: string;
  readonly evidenceQuality?: string;
  readonly sourceId: DrugInteraction['sourceId'];
  readonly sourceVersion: string;
  readonly citations: readonly CitationView[];
}

export interface DisagreementView {
  readonly isMultiSource: boolean;
  readonly terms: readonly {
    readonly sourceId: string;
    readonly sourceVersion: string;
    readonly severity: string;
  }[];
}

export interface InteractionPairCardModel {
  readonly pairKey: string;
  readonly pairLabel: string;
  readonly routeLabel?: string;
  readonly state: InteractionCardState;
  readonly stateLabel: string;
  readonly records: readonly InteractionRecordView[];
  readonly disagreement?: DisagreementView;
  readonly hasDetails: boolean;
}

const STATE_LABELS: Readonly<Record<InteractionCardState, string>> = {
  reported: 'Interaction reported',
  'no-interaction-found': 'No interaction found in checked sources',
  'not-assessed': 'Not assessed',
  'sources-disagree': 'Sources disagree',
  'single-source-inconsistency': 'Single-source inconsistency',
};

function trimmed(value: string | undefined): string | undefined {
  const next = value?.trim();
  return next ? next : undefined;
}

function pairId(pair: CanonicalIngredientPair): string {
  return pair.join('|');
}

function isEvaluatedNoInteraction(
  entry: EvaluatedPairCoverage,
  evaluationStatus: InteractionResultData['evaluation']['status'],
): boolean {
  return (
    evaluationStatus !== 'unavailable' &&
    entry.status === 'covered-no-record' &&
    !entry.stale &&
    entry.sourceId === checkerSource.sourceId &&
    entry.sourceVersion === checkerSource.sourceVersion &&
    entry.providerId === checkerSource.providerId
  );
}

function isMultiSourceDisagreement(
  disagreement: InteractionDisagreement,
): boolean {
  const distinctSources = new Set(
    disagreement.severityTerms.map((term) => term.sourceId),
  );
  if (distinctSources.size < 2) return false;
  for (let i = 0; i < disagreement.severityTerms.length; i += 1) {
    const left = disagreement.severityTerms[i];
    if (!left) continue;
    for (let j = i + 1; j < disagreement.severityTerms.length; j += 1) {
      const right = disagreement.severityTerms[j];
      if (!right) continue;
      if (left.sourceId !== right.sourceId && left.severity !== right.severity)
        return true;
    }
  }
  return false;
}

function routesByIngredient(
  data: InteractionResultData,
): Map<ActiveIngredientId, readonly string[]> {
  const productById = new Map<string, MedicationProduct>(
    data.products.map((product) => [product.id, product]),
  );
  const collected = new Map<ActiveIngredientId, Set<string>>();
  for (const mapping of data.evaluation.selectedProductToIngredientMappings) {
    const product = productById.get(mapping.productId);
    if (!product || product.route.status !== 'present') continue;
    const route = trimmed(product.route.value);
    if (!route) continue;
    for (const ingredientId of mapping.ingredientIds) {
      let set = collected.get(ingredientId);
      if (!set) {
        set = new Set<string>();
        collected.set(ingredientId, set);
      }
      set.add(route);
    }
  }
  return new Map(
    [...collected.entries()].map(([id, routes]) => [id, [...routes]]),
  );
}

function formatPairRoute(
  pair: CanonicalIngredientPair,
  names: readonly [string, string],
  routeMap: ReadonlyMap<ActiveIngredientId, readonly string[]>,
): string | undefined {
  const routesA = routeMap.get(pair[0]) ?? [];
  const routesB = routeMap.get(pair[1]) ?? [];
  if (!routesA.length && !routesB.length) return undefined;
  if (
    routesA.length === 1 &&
    routesB.length === 1 &&
    routesA[0] === routesB[0]
  ) {
    return routesA[0];
  }
  const parts: string[] = [];
  if (routesA.length) parts.push(`${names[0]}: ${routesA.join(', ')}`);
  if (routesB.length) parts.push(`${names[1]}: ${routesB.join(', ')}`);
  return parts.join('; ');
}

function toCitationView(item: InteractionEvidence): CitationView {
  const title = trimmed(item.title);
  const organization = trimmed(item.organization);
  const publicationDate = trimmed(item.publicationDate);
  const urlOrDoi = trimmed(item.urlOrDoi);
  const evidenceLevel = trimmed(item.evidenceLevel);
  return {
    id: item.id,
    ...(title ? { title } : {}),
    ...(organization ? { organization } : {}),
    ...(publicationDate ? { publicationDate } : {}),
    ...(urlOrDoi ? { urlOrDoi } : {}),
    ...(evidenceLevel ? { evidenceLevel } : {}),
    sourceVersion: item.sourceVersion,
    reviewStatus: item.reviewStatus,
  };
}

function toRecordView(
  record: DrugInteraction,
  evidenceById: ReadonlyMap<string, InteractionEvidence>,
  evidenceByInteraction: ReadonlyMap<string, readonly InteractionEvidence[]>,
): InteractionRecordView {
  const linked = new Map<string, InteractionEvidence>();
  for (const id of record.evidenceIds) {
    const item = evidenceById.get(id);
    if (item) linked.set(item.id, item);
  }
  for (const item of evidenceByInteraction.get(record.id) ?? []) {
    linked.set(item.id, item);
  }
  const citations = [...linked.values()].map(toCitationView);
  const qualityValues = [
    trimmed(record.evidenceLevel),
    ...citations.map((citation) => citation.evidenceLevel),
  ].filter((value): value is string => Boolean(value));
  const evidenceQuality = qualityValues.length
    ? [...new Set(qualityValues)].join('; ')
    : undefined;
  const severity = trimmed(record.severity);
  const clinicalEffect = trimmed(record.clinicalEffect);
  const mechanism = trimmed(record.mechanism);
  return {
    id: record.id,
    ...(severity ? { severity } : {}),
    ...(clinicalEffect ? { clinicalEffect } : {}),
    ...(mechanism ? { mechanism } : {}),
    ...(evidenceQuality ? { evidenceQuality } : {}),
    sourceId: record.sourceId,
    sourceVersion: record.sourceVersion,
    citations,
  };
}

export function recordHasDetails(record: InteractionRecordView): boolean {
  return Boolean(
    record.evidenceQuality ||
    record.mechanism ||
    record.clinicalEffect ||
    record.citations.length > 0,
  );
}

function classifyPairState(
  coverage: EvaluatedPairCoverage | undefined,
  records: readonly InteractionRecordView[],
  disagreement: DisagreementView | undefined,
  evaluationStatus: InteractionResultData['evaluation']['status'],
): InteractionCardState {
  if (disagreement) {
    return disagreement.isMultiSource
      ? 'sources-disagree'
      : 'single-source-inconsistency';
  }
  if (records.length > 0) return 'reported';
  if (coverage && isEvaluatedNoInteraction(coverage, evaluationStatus)) {
    return 'no-interaction-found';
  }
  return 'not-assessed';
}

export function buildInteractionPairCards(
  data: InteractionResultData,
): readonly InteractionPairCardModel[] {
  const { evaluation, ingredients } = data;
  const resolveName = (id: ActiveIngredientId): string =>
    trimmed(ingredients.get(id)?.preferredName) ?? 'Unresolved ingredient';

  const evidenceById = new Map(
    evaluation.evidence.map((item) => [item.id, item]),
  );
  const evidenceByInteraction = new Map<string, InteractionEvidence[]>();
  for (const item of evaluation.evidence) {
    const list = evidenceByInteraction.get(item.interactionId) ?? [];
    list.push(item);
    evidenceByInteraction.set(item.interactionId, list);
  }

  const recordsByPair = new Map<string, InteractionRecordView[]>();
  const extraPairs = new Map<string, CanonicalIngredientPair>();
  for (const record of evaluation.interactions) {
    const pair = canonicalPair(record.ingredientAId, record.ingredientBId);
    const key = pairId(pair);
    const list = recordsByPair.get(key) ?? [];
    list.push(toRecordView(record, evidenceById, evidenceByInteraction));
    recordsByPair.set(key, list);
    extraPairs.set(key, pair);
  }

  const disagreementByPair = new Map<string, DisagreementView>();
  for (const item of evaluation.disagreements ?? []) {
    const pair = canonicalPair(item.pair[0], item.pair[1]);
    const key = pairId(pair);
    disagreementByPair.set(key, {
      isMultiSource: isMultiSourceDisagreement(item),
      terms: item.severityTerms.map((term) => ({
        sourceId: term.sourceId,
        sourceVersion: term.sourceVersion,
        severity: term.severity,
      })),
    });
    extraPairs.set(key, pair);
  }

  const routeMap = routesByIngredient(data);
  const coverageByPair = new Map<string, EvaluatedPairCoverage>();
  const orderedPairs: CanonicalIngredientPair[] = [];
  for (const entry of evaluation.evaluatedPairCoverage) {
    const pair = canonicalPair(entry.pair[0], entry.pair[1]);
    const key = pairId(pair);
    if (!coverageByPair.has(key)) {
      coverageByPair.set(key, entry);
      orderedPairs.push(pair);
    }
  }
  for (const [key, pair] of extraPairs) {
    if (!coverageByPair.has(key)) orderedPairs.push(pair);
  }

  return orderedPairs.map((pair) => {
    const key = pairId(pair);
    const names: readonly [string, string] = [
      resolveName(pair[0]),
      resolveName(pair[1]),
    ];
    const records = recordsByPair.get(key) ?? [];
    const disagreement = disagreementByPair.get(key);
    const state = classifyPairState(
      coverageByPair.get(key),
      records,
      disagreement,
      evaluation.status,
    );
    const routeLabel = formatPairRoute(pair, names, routeMap);
    return {
      pairKey: key,
      pairLabel: `${names[0]} + ${names[1]}`,
      ...(routeLabel ? { routeLabel } : {}),
      state,
      stateLabel: STATE_LABELS[state],
      records,
      ...(disagreement ? { disagreement } : {}),
      hasDetails: records.some(recordHasDetails),
    };
  });
}
