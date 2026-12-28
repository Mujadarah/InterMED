import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  buildEvidenceRegistry,
  lookupPair,
  renderCandidateReviewExport,
} from './rcp-evidence-core.ts';
import type {
  RcpEvidenceDocument,
  RcpEvidenceInput,
} from './rcp-evidence-model.ts';
import { hashText } from './rcp-evidence-shared.ts';
import { fictionalInput, observations } from './rcp-review-fixture.ts';

export function changes(
  before: RcpEvidenceDocument,
  after: RcpEvidenceDocument,
) {
  const reasons: string[] = [];
  if (before.documentVersionOrDate !== after.documentVersionOrDate)
    reasons.push('version');
  if (before.sha256 !== after.sha256) reasons.push('hash');
  if (
    !isDeepStrictEqual(before.product, after.product) ||
    !isDeepStrictEqual(
      before.sourceProductIngredientKeys,
      after.sourceProductIngredientKeys,
    )
  )
    reasons.push('mapping');
  if (!isDeepStrictEqual(before.targetSpan, after.targetSpan))
    reasons.push('span');
  if (before.crosswalkVersion !== after.crosswalkVersion)
    reasons.push('crosswalk');
  if (
    before.officialUrl !== after.officialUrl ||
    before.regulator !== after.regulator ||
    before.documentType !== after.documentType ||
    before.language !== after.language ||
    before.sectionSha256 !== after.sectionSha256 ||
    !isDeepStrictEqual(before.sectionLocator, after.sectionLocator)
  )
    reasons.push('scope');
  if (!reasons.length && before.reviewIdentity !== after.reviewIdentity)
    reasons.push('scope');
  return reasons;
}

// Only constructed from the compiled-in fictional pages. Never ingest a registry or export.
export function reviewBatch(input: RcpEvidenceInput) {
  if (
    input.gates.rights.privateLocalAssessment !== 'approved' ||
    !input.crosswalk.version.trim() ||
    input.documents.some(
      (d) =>
        d.pages.length !== 1 ||
        d.sha256 !== hashText(d.pages[0]?.text ?? '') ||
        !d.officialUrl.startsWith('https://example.invalid/'),
    )
  )
    throw Error('Private review unavailable');
  const registry = buildEvidenceRegistry(input);
  const { documents, candidates, exclusions } = registry;
  const sources = new Map(documents.map((d) => [d.documentId, d]));
  if (
    !sources.size ||
    sources.size !== documents.length ||
    documents.some(
      (d) =>
        d.provenanceStatus !== 'valid' ||
        d.targetSpan.status !== 'exact' ||
        d.sectionStatus !== 'extracted' ||
        d.product.mappingStatus !== 'exact' ||
        !d.sectionSha256,
    )
  )
    throw Error('Incomplete evidence');
  // Reuse the canonical private export, dropping only the observation clock.
  const batchId = hashText(
    renderCandidateReviewExport({
      ...registry,
      documents: documents.map((document) => ({
        ...document,
        retrievalTime: '',
      })),
    }),
  );
  const cards = [...candidates, ...exclusions].map((row) => {
    const source = sources.get(row.documentId);
    if (
      !source ||
      source.reviewIdentity !== row.documentReviewIdentity ||
      row.crosswalkVersion !== registry.crosswalk.version
    )
      throw Error('Unbound row');
    const candidate = 'candidateId' in row;
    const key = {
      rowId: candidate ? row.candidateId : row.exclusionId,
      documentReviewIdentity: row.documentReviewIdentity,
      crosswalkVersion: row.crosswalkVersion,
    };
    const pair =
      candidate &&
      row.pairKey &&
      row.sourceProductIngredientKey &&
      row.interactingIngredientKey
        ? lookupPair(
            registry,
            row.sourceProductIngredientKey,
            row.interactingIngredientKey,
          )
        : null;
    return {
      kind: candidate ? 'candidate' : 'exclusion',
      key,
      token: hashText(JSON.stringify({ batchId, key })),
      assessment: candidate ? row.status : row.reason,
      role: row.roleAssessment.role,
      identityReviewRequired: candidate ? row.identityReviewRequired : true,
      direction: candidate ? row.directionality : null,
      pairStatus: pair?.status ?? null,
      otherSources:
        pair?.rows
          .filter((other) => other.candidateId !== key.rowId)
          .map((other) => ({
            documentId: other.documentId,
            candidateId: other.candidateId,
            status: other.status,
          })) ?? [],
      source,
      evidence: row,
    };
  });
  if (new Set(cards.map((card) => card.key.rowId)).size !== cards.length)
    throw Error('Duplicate row');
  return {
    batchId,
    gates: registry.gates,
    activation: registry.activation,
    cards,
  };
}

const note = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\p{Cc}]+$/u);
const decision = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/u),
  outcome: z.enum(['faithful', 'reject', 'hold']),
  reviewer: note,
  reason: note,
});
const event = z.strictObject({
  observation: z.enum(observations),
  batchId: z.string(),
  at: z.iso.datetime(),
  decision: decision
    .extend({
      documentId: z.string(),
      key: z.strictObject({
        rowId: z.string(),
        documentReviewIdentity: z.string(),
        crosswalkVersion: z.string(),
      }),
    })
    .nullable(),
});
type ReviewEvent = z.infer<typeof event>;

function batchFor(observation: (typeof observations)[number]) {
  return reviewBatch(fictionalInput(observation));
}

export function reviewSession() {
  let observation: (typeof observations)[number] = 'original';
  let batch = batchFor(observation);
  const history: ReviewEvent[] = [];
  const reviewedSources = new Map<string, RcpEvidenceDocument>();
  const superseded = new Map<string, string[]>();
  function record(at: string, request: unknown) {
    const input = decision.nullable().parse(request);
    if (!input) {
      const next = observations[observations.indexOf(observation) + 1];
      if (!next) throw Error('No further fixture');
      const replacement = batchFor(next);
      for (const previous of batch.cards) {
        const current = replacement.cards.find(
          (card) => card.source.documentId === previous.source.documentId,
        );
        if (
          !replacement.cards.some((card) =>
            isDeepStrictEqual(card.key, previous.key),
          )
        ) {
          const reasons = current
            ? changes(previous.source, current.source)
            : [];
          superseded.set(
            previous.key.rowId,
            reasons.length ? reasons : ['scope'],
          );
        }
      }
      batch = replacement;
      observation = next;
    }
    const card = batch.cards.find((card) => card.token === input?.token);
    if (
      input &&
      (!card ||
        history.some((item) => isDeepStrictEqual(item.decision?.key, card.key)))
    )
      throw Error('Stale or already decided');
    const entry = event.parse({
      observation,
      batchId: batch.batchId,
      at,
      decision: input
        ? { ...input, documentId: card?.source.documentId, key: card?.key }
        : null,
    });
    if (card) reviewedSources.set(card.key.rowId, card.source);
    history.push(entry);
    return entry;
  }
  function replay(raw: string) {
    const entry = event.parse(JSON.parse(raw));
    const d = entry.decision;
    const expected = record(
      entry.at,
      d && {
        token: d.token,
        outcome: d.outcome,
        reviewer: d.reviewer,
        reason: d.reason,
      },
    );
    if (JSON.stringify(expected) + '\n' !== raw)
      throw Error('Invalid audit record');
  }
  function queue() {
    return {
      notice:
        'Fictional extraction fidelity only. No clinical approval. Missing evidence never establishes safety.',
      observation,
      ...batch,
      cards: batch.cards.map((card) => {
        const prior = history.find((item) =>
          isDeepStrictEqual(item.decision?.key, card.key),
        );
        const replaced = history.flatMap(({ decision: d }) =>
          d &&
          superseded.has(d.key.rowId) &&
          d.documentId === card.source.documentId
            ? [{ previousKey: d.key, reasons: superseded.get(d.key.rowId) }]
            : [],
        );
        return {
          review:
            prior?.decision?.outcome ??
            (replaced.length ? 're-review' : 'pending'),
          replaced,
          ...card,
        };
      }),
      history: history.map((item) => ({
        ...item,
        reviewedSource: item.decision
          ? reviewedSources.get(item.decision.key.rowId)
          : null,
        supersededByChange: item.decision
          ? (superseded.get(item.decision.key.rowId) ?? null)
          : null,
      })),
    };
  }
  return { queue, replay, record };
}
