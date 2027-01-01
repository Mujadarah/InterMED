import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import {
  buildEvidenceRegistry,
  lookupPair,
  summarizeRegistry,
} from '../../scripts/rcp-evidence-core.ts';
import { fictionalInput } from '../../scripts/rcp-review-fixture.ts';
import {
  changes,
  reviewBatch,
  reviewSession,
} from '../../scripts/rcp-review-queue.ts';

const original = fictionalInput('original');
const batch = reviewBatch(original);
const first = batch.cards[0]!;
const request = {
  token: first.token,
  reviewer: 'Fictional R',
  reason: 'Check fictional scope',
  outcome: 'hold',
};
const at = '2026-03-01T00:00:00.000Z';

it('keeps exact stable source rows, uncertainties and exclusions without fusing conflict', () => {
  expect(
    reviewBatch({ ...original, documents: [...original.documents].reverse() }),
  ).toEqual(batch);
  expect(batch.cards.map((card) => card.key.rowId)).toEqual([
    'rcp-candidate-44e281cde67501924e906309625d69a3',
    'rcp-candidate-5b9410da384da4de9850568271a20f8f',
    'rcp-candidate-ede8c745177d2cdddbd78abfab03b764',
    'rcp-exclusion-9103731357be787e2f52d77cc3278dde',
  ]);
  expect(first).toMatchObject({
    pairStatus: 'conflicting',
    otherSources: [{ documentId: 'fictional-b', status: 'scoped-negative' }],
    source: {
      product: {
        cim: 'FICT-CIM-A',
        authorizationNumber: 'FICT-APP-A/01',
        strength: '1mg',
        dosageForm: 'COMPR. FILM.',
        route: 'ORAL',
      },
      targetSpan: { status: 'exact' },
    },
    evidence: {
      locator: { section: '4.5' },
      exactExcerpt: expect.stringContaining('fictional beta'),
    },
  });
  expect(batch.cards[1]).toMatchObject({
    identityReviewRequired: true,
    assessment: 'unresolved',
  });
  expect(batch.cards[2]?.otherSources[0]?.candidateId).toBe(first.key.rowId);
  expect(batch.cards[3]).toMatchObject({
    kind: 'exclusion',
    assessment: 'role-uncertain-review-required',
    direction: null,
    pairStatus: null,
  });
});

function withCombination(key: string) {
  return {
    ...original,
    crosswalk: {
      version: 'fictional-combination-v1',
      entries: original.crosswalk.entries.map((entry) =>
        entry.key === key ? { ...entry, kind: 'combination' as const } : entry,
      ),
    },
  };
}

const alpha = 'ingredient:alpha';
const beta = 'ingredient:beta';

it('retains exact combination source evidence without ingredient pair retrieval', () => {
  const input = withCombination(alpha);
  const registry = buildEvidenceRegistry(input);
  const baseline = buildEvidenceRegistry(original);
  expect(registry.crosswalk).toEqual(input.crosswalk);
  expect(registry.exclusions).toHaveLength(1);
  expect(registry.candidates).toHaveLength(3);
  for (const row of registry.candidates) {
    const prior = baseline.candidates.find(
      (c) => c.documentId === row.documentId,
    )!;
    expect(row).toMatchObject({
      sourceProductIngredientKey: alpha,
      sourceCrosswalkStatus: 'exact-authority',
      crosswalkStatus: prior.crosswalkStatus,
      identityReviewRequired: prior.identityReviewRequired,
      exactExcerpt: prior.exactExcerpt,
      locator: prior.locator,
      roleAssessment: prior.roleAssessment,
      evidenceQualifiers: prior.evidenceQualifiers,
      directionality: prior.directionality,
      pairKey: null,
      status: 'unresolved',
      clinicalUseApproved: false,
      automaticallySelected: false,
    });
  }
  for (const [a, b] of [
    [alpha, beta],
    [beta, alpha],
  ] as const) {
    expect(lookupPair(registry, a, b)).toMatchObject({
      status: 'no-candidate-record',
      rows: [],
      activationBlocked: true,
    });
  }
  expect(summarizeRegistry(registry).totals).toMatchObject({
    pairKeys: 0,
    conflictPairs: 0,
  });
});

it('does not link conflicting cards through a combination source', () => {
  const result = reviewBatch(withCombination(alpha));
  expect(result.activation.status).toBe('blocked');
  expect(result.cards).toHaveLength(4);
  for (const card of result.cards) {
    expect(card).toMatchObject({ pairStatus: null, otherSources: [] });
    if (card.kind === 'candidate') expect(card.assessment).toBe('unresolved');
  }
});

it('keeps a whole combination counterpart eligible with an exact single source', () => {
  const input = withCombination(beta);
  const pair = lookupPair(buildEvidenceRegistry(input), alpha, beta);
  expect(pair.status).toBe('conflicting');
  expect(pair.rows).toHaveLength(2);
  for (const row of pair.rows)
    expect(row).toMatchObject({
      sourceProductIngredientKey: alpha,
      interactingIngredientKey: beta,
      interactingTerm: { kind: 'combination', exactMention: 'fictional beta' },
      identityReviewRequired: false,
    });
  expect(
    reviewBatch(input).cards.filter(
      (card) => card.pairStatus === 'conflicting',
    ),
  ).toHaveLength(2);
});

it('blocks incomplete, ambiguous or mismatched provenance and missing private rights independently', () => {
  const d = original.documents[0]!;
  for (const docs of [
    [],
    [d, d],
    [{ ...d, sha256: 'b'.repeat(64) }],
    [{ ...d, officialUrl: '' }],
    [{ ...d, documentVersionOrDate: '' }],
    [{ ...d, retrievalTime: 'invalid' }],
    [{ ...d, product: { ...d.product, mappingStatus: 'ambiguous' as const } }],
    [{ ...d, product: { ...d.product, authorizationNumber: null } }],
  ]) {
    expect(() => reviewBatch({ ...original, documents: docs })).toThrow();
  }
  for (const privateLocalAssessment of ['rejected', 'unresolved'] as const) {
    expect(() =>
      reviewBatch({
        ...original,
        gates: {
          clinicalReview: { status: 'approved-signoff' },
          rights: { ...original.gates.rights, privateLocalAssessment },
        },
      }),
    ).toThrow();
  }
  expect(batch.gates.rights.redistribution).toBe('unresolved');
});

it('distinguishes scope, span, crosswalk and mapping changes from observation', () => {
  const d = first.source;
  expect(changes(d, { ...d, retrievalTime: at })).toEqual([]);
  expect(
    changes(d, {
      ...d,
      product: { ...d.product, route: null },
      targetSpan: { ...d.targetSpan, endPage: 2 },
      officialUrl: 'https://example.invalid/replacement',
      crosswalkVersion: 'v2',
    }),
  ).toEqual(['mapping', 'span', 'crosswalk', 'scope']);
  const updated = reviewBatch({
    ...original,
    crosswalk: { ...original.crosswalk, version: 'v2' },
  });
  expect(updated.cards[0]?.key.rowId).not.toBe(first.key.rowId);
});

it('requires a single exact extraction decision, validates replay and never promotes', () => {
  const session = reviewSession();
  for (const bad of [
    { reason: ' ' },
    { reviewer: '' },
    { outcome: 'approve' },
    { clinicalUseApproved: true },
    { token: first.key.rowId },
  ])
    expect(() => session.record(at, { ...request, ...bad })).toThrow();
  for (const card of batch.cards)
    session.record(at, { ...request, token: card.token, outcome: 'faithful' });
  const result = session.queue();
  expect(result.activation.status).toBe('blocked');
  expect(result.gates.clinicalReview.status).toBe('not-reviewed');
  expect(
    result.cards.every(
      (c) =>
        !c.evidence.clinicalUseApproved && !c.evidence.automaticallySelected,
    ),
  ).toBe(true);
  expect(result.notice).toContain('Missing evidence never establishes safety');
  const entry = reviewSession().record(at, request);
  const raw = JSON.stringify(entry) + '\n';
  for (const value of [
    first.key.documentReviewIdentity,
    first.key.rowId,
    first.key.crosswalkVersion,
    batch.batchId,
    at,
  ]) {
    expect(() => reviewSession().replay(raw.replace(value, 'wrong'))).toThrow();
  }
});

function directory() {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'fictional-review-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, command: string, input?: unknown) {
  const result = spawnSync(
    process.execPath,
    ['scripts/rcp-review.ts', command, dir],
    { input: JSON.stringify(input) ?? '', encoding: 'utf8' },
  );
  expect(result.stdout + result.stderr).not.toMatch(
    /fictional beta|Check fictional scope|FICT-CIM|Fictional R/u,
  );
  return result.status;
}

it.skipIf(process.platform === 'win32')(
  'round trips the private CLI through refresh and replacement without reusing stale decisions',
  () => {
    const dir = directory();
    const path = join(dir, 'queue.json');
    const read = () =>
      JSON.parse(readFileSync(path, 'utf8')) as ReturnType<
        ReturnType<typeof reviewSession>['queue']
      >;
    expect(cli(dir, 'show')).toBe(0);
    expect(read()).toEqual(reviewSession().queue());
    expect(cli(dir, 'decide', [request])).toBe(1);
    expect(cli(dir, 'decide', request)).toBe(0);
    const snapshot = readFileSync(path, 'utf8');
    expect(cli(dir, 'show')).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe(snapshot);
    expect(cli(dir, 'decide', request)).toBe(1);
    expect(cli(dir, 'decide', { ...request, outcome: 'reject' })).toBe(1);
    expect(cli(dir, 'advance')).toBe(0);
    expect(read().batchId).toBe(batch.batchId);
    expect(read().cards[0]?.review).toBe('hold');
    expect(cli(dir, 'advance')).toBe(0);
    const revised = read();
    expect(revised.history[0]).toMatchObject({
      decision: { ...request, key: first.key },
      supersededByChange: ['version', 'hash'],
      reviewedSource: first.source,
    });
    const replacement = revised.cards.find(
      (c) => c.source.documentId === 'fictional-a',
    )!;
    expect(replacement.review).toBe('re-review');
    expect(replacement.replaced[0]?.reasons).toEqual(['version', 'hash']);
    expect(cli(dir, 'decide', request)).toBe(1);
    expect(
      cli(dir, 'decide', {
        ...request,
        token: replacement.token,
        outcome: 'reject',
      }),
    ).toBe(0);
    expect(
      read().cards.find((c) => c.token === replacement.token)?.review,
    ).toBe('reject');
    expect(read().history).toHaveLength(4);
    expect(cli(dir, 'advance')).toBe(1);
    for (const file of readdirSync(dir))
      expect(statSync(join(dir, file)).mode & 0o777).toBe(0o600);
    const audit = join(dir, readdirSync(dir).sort()[0]!);
    writeFileSync(audit, readFileSync(audit, 'utf8').replace('hold', 'reject'));
    expect(cli(dir, 'show')).toBe(1);
  },
  20000,
);

it.skipIf(process.platform === 'win32')(
  'refuses unsafe directories, files and links before writing',
  () => {
    const dir = directory();
    const other = directory();
    chmodSync(dir, 0o755);
    expect(cli(dir, 'show')).toBe(1);
    chmodSync(dir, 0o700);
    const dest = join(dir, 'queue.json');
    const target = join(other, 'keep');
    writeFileSync(target, 'keep', { mode: 0o600 });
    symlinkSync(dir, join(other, 'alias'));
    expect(cli(join(other, 'alias'), 'show')).toBe(1);
    symlinkSync(target, dest);
    expect(cli(dir, 'show')).toBe(1);
    rmSync(dest);
    linkSync(target, dest);
    expect(cli(dir, 'show')).toBe(1);
    expect(readFileSync(target, 'utf8')).toBe('keep');
    rmSync(dest);
    writeFileSync(dest, '', { mode: 0o600 });
    chmodSync(dest, 0o644);
    expect(cli(dir, 'show')).toBe(1);
    expect(cli(process.cwd(), 'show')).toBe(1);
  },
  15000,
);

it.runIf(process.platform === 'win32')('refuses Windows file output', () => {
  const dir = directory();
  expect(cli(dir, 'show')).toBe(1);
  expect(readdirSync(dir)).toEqual([]);
});
