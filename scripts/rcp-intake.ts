import { effectiveIdentityStatus } from './rcp-evidence-registry.ts';
import type { RcpEvidenceRegistry } from './rcp-evidence-model.ts';
import {
  canonicalJson,
  compareText,
  hashText,
  RCP_SECTION_45_EMA_QRD_TERM_ID,
  type CanonicalValue,
} from './rcp-evidence-shared.ts';

function known(value: string | null) {
  return typeof value === 'string' && value.trim() ? value : null;
}

// Do not carry credentials, query parameters or fragments into the ledger.
function sourceUrl(value: string) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return /^https?:\/\//u.test(value) &&
    !url.username &&
    !url.password &&
    !/[?#]/u.test(value)
    ? value
    : null;
}

function validPages(start: number | null, end: number | null) {
  return (
    start !== null &&
    end !== null &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start > 0 &&
    start <= end
  );
}

function nextAction(
  blockers: string[],
  candidates: number,
  exclusions: number,
) {
  if (blockers.includes('mapping')) return 'resolve-exact-identity';
  if (blockers.length) return 'review-source';
  if (candidates) return 'review-candidates';
  return exclusions ? 'review-exclusions' : 'no-matched-crosswalk-term';
}

// Private operator projection only. The registry keeps extraction evidence and gates.
export function intakeLedger(registry: RcpEvidenceRegistry) {
  const crosswalkSha256 = hashText(
    canonicalJson(registry.crosswalk as unknown as CanonicalValue),
  );
  const rows = registry.documents.map((d) => {
    const { product: p, targetSpan: span, sectionLocator: section } = d;
    const matches = (r: {
      documentId: string;
      documentReviewIdentity: string;
    }) =>
      r.documentId === d.documentId &&
      r.documentReviewIdentity === d.reviewIdentity;
    const candidates = registry.candidates.filter(matches);
    const exclusions = registry.exclusions.filter(matches);
    // Indistinguishable attempts share one evidence join key. Never double-count.
    const duplicate =
      registry.documents.filter(
        (other) => other.reviewIdentity === d.reviewIdentity,
      ).length > 1;
    const exact = p.mappingStatus === 'exact';
    const url = sourceUrl(d.officialUrl);
    const sourceSha256 = /^[a-f0-9]{64}$/u.test(d.sha256) ? d.sha256 : null;
    const blockers: string[] = [];
    if (!exact || !known(p.cim) || !known(p.authorizationNumber))
      blockers.push('mapping');
    if (d.provenanceStatus !== 'valid' || !url || !sourceSha256 || duplicate)
      blockers.push('provenance');
    if (span.status !== 'exact' || !validPages(span.startPage, span.endPage))
      blockers.push('target-span');
    if (
      d.sectionStatus !== 'extracted' ||
      !validPages(section.startPage, section.endPage) ||
      !d.sectionSha256 ||
      !/^[a-f0-9]{64}$/u.test(d.sectionSha256) ||
      (section.startPage ?? 0) < (span.startPage ?? 0) ||
      (section.endPage ?? 0) > (span.endPage ?? 0)
    )
      blockers.push('section');
    if (
      !known(d.crosswalkVersion) ||
      d.crosswalkVersion !== registry.crosswalk.version ||
      // A single source key can itself represent a combination.
      d.sourceProductIngredientKeys.length !== 1 ||
      d.sourceProductIngredientKeys.some(
        (key) =>
          !registry.crosswalk.entries.some(
            (entry) =>
              entry.key === key &&
              entry.kind !== 'combination' &&
              effectiveIdentityStatus(entry) === 'exact-authority',
          ),
      ) ||
      candidates.some((c) => c.identityReviewRequired)
    )
      blockers.push('crosswalk');
    const located =
      exact &&
      !blockers.includes('mapping') &&
      !blockers.includes('provenance') &&
      !blockers.includes('target-span') &&
      !blockers.includes('section');
    const sectionSha256 = located ? d.sectionSha256 : null;
    const term = (candidates[0] ?? exclusions[0])?.locator.sectionTerm;
    return {
      identity: hashText(
        canonicalJson({
          reviewIdentity: d.reviewIdentity,
          crosswalkSha256,
          sectionSha256,
        }),
      ),
      documentId: known(d.documentId),
      reviewIdentity: d.reviewIdentity,
      officialUrl: url,
      documentVersionOrDate: known(d.documentVersionOrDate),
      sourceSha256,
      mappingStatus: p.mappingStatus,
      cim: exact ? known(p.cim) : null,
      authorizationNumber: exact ? known(p.authorizationNumber) : null,
      strength: exact ? known(p.strength) : null,
      dosageForm: exact ? known(p.dosageForm) : null,
      route: exact ? known(p.route) : null,
      targetSpanStatus: span.status,
      sectionStatus: d.sectionStatus,
      sectionStart: located ? section.startPage : null,
      sectionEnd: located ? section.endPage : null,
      sectionSha256,
      termId:
        located &&
        term?.system === 'EMA-QRD' &&
        term.termId === RCP_SECTION_45_EMA_QRD_TERM_ID
          ? term.termId
          : null,
      crosswalkVersion: known(d.crosswalkVersion),
      crosswalkSha256,
      candidateCount: duplicate ? null : candidates.length,
      exclusionCount: duplicate ? null : exclusions.length,
      blockers,
      action: nextAction(blockers, candidates.length, exclusions.length),
    };
  });
  rows.sort(
    (a, b) =>
      compareText(a.documentId ?? '', b.documentId ?? '') ||
      compareText(a.identity, b.identity),
  );
  return { interpretation: 'no-record-is-not-evidence-of-absence', rows };
}
