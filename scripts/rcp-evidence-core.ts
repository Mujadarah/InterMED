import { createHash } from 'node:crypto';

export type RcpEvidenceDirectionality =
  | 'interacting-affects-source-product'
  | 'source-product-affects-interacting'
  | 'co-administration-or-mutual'
  | 'unresolved';

export type RcpEvidenceClaimStatus =
  | 'reported-interaction-candidate'
  | 'no-studies'
  | 'adult-only-scope'
  | 'scoped-negative'
  | 'conflicting'
  | 'unresolved';

export type RcpCrosswalkIdentityStatus =
  'exact-authority' | 'candidate-unverified' | 'unsupported';

export type RcpProductMappingStatus =
  'exact' | 'ambiguous' | 'missing' | 'unresolved';

export type RcpSectionStatus =
  | 'extracted'
  | 'missing-section'
  | 'empty-section'
  | 'unterminated-section'
  | 'unreadable-section';

export interface RcpPdfPageText {
  readonly pageNumber: number;
  readonly text: string;
}

export interface RcpSectionReference {
  readonly section: '4.2' | '4.3' | '4.4' | '5.2';
  readonly pageStart: number;
  readonly pageEnd: number;
}

export interface RcpSectionExtractionExtracted {
  readonly status: 'extracted';
  readonly text: string;
  readonly startPage: number;
  readonly endPage: number;
  readonly references: readonly RcpSectionReference[];
  readonly lines: readonly RcpSectionLine[];
}

export interface RcpSectionExtractionFailed {
  readonly status: Exclude<RcpSectionStatus, 'extracted'>;
  readonly detail: string;
}

export type RcpSectionExtraction =
  RcpSectionExtractionExtracted | RcpSectionExtractionFailed;

export interface RcpSectionLine {
  readonly text: string;
  readonly pageNumber: number;
  readonly blankBefore: boolean;
}

export interface RcpCrosswalkEntry {
  readonly key: string;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly identityStatus: RcpCrosswalkIdentityStatus;
  readonly authoritySystem: string | null;
  readonly authorityIdentifier: string | null;
  readonly kind:
    | 'single-ingredient'
    | 'combination'
    | 'salt'
    | 'class'
    | 'nonmedicinal-context'
    | 'unresolved';
}

export interface RcpEvidenceCrosswalk {
  readonly version: string;
  readonly entries: readonly RcpCrosswalkEntry[];
}

export type RcpGateValue = 'approved' | 'unresolved' | 'rejected';

export interface RcpEvidenceGates {
  readonly rights: {
    readonly privateLocalAssessment: RcpGateValue;
    readonly redistribution: RcpGateValue;
    readonly translation: RcpGateValue;
    readonly commercialUse: RcpGateValue;
    readonly thirdPartyContent: RcpGateValue;
  };
  readonly clinicalReview: {
    readonly status:
      'not-reviewed' | 'in-review' | 'approved-signoff' | 'rejected';
  };
}

export interface RcpEvidenceProduct {
  readonly commercialName: string;
  readonly mappingStatus: RcpProductMappingStatus;
  readonly cim: string | null;
  readonly authorizationNumber: string | null;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly route: string | null;
  readonly mappingEvidenceRefs: readonly string[];
}

export interface RcpEvidenceDocumentInput {
  readonly documentId: string;
  readonly regulator: 'ANMDMR' | 'EMA';
  readonly jurisdiction: 'RO';
  readonly documentType: 'RCP' | 'EMA-SmPC';
  readonly language: 'ro';
  readonly officialUrl: string;
  readonly retrievalTime: string;
  readonly documentVersionOrDate: string;
  readonly sha256: string;
  readonly product: RcpEvidenceProduct;
  readonly sourceProductIngredientKeys: readonly string[];
  readonly pages: readonly RcpPdfPageText[];
}

export interface RcpEvidenceInput {
  readonly crosswalk: RcpEvidenceCrosswalk;
  readonly gates: RcpEvidenceGates;
  readonly documents: readonly RcpEvidenceDocumentInput[];
}

export interface RcpEvidenceDocument {
  readonly documentId: string;
  readonly regulator: 'ANMDMR' | 'EMA';
  readonly jurisdiction: 'RO';
  readonly documentType: 'RCP' | 'EMA-SmPC';
  readonly language: 'ro';
  readonly officialUrl: string;
  readonly retrievalTime: string;
  readonly documentVersionOrDate: string;
  readonly sha256: string;
  readonly product: RcpEvidenceProduct;
  readonly sourceProductIngredientKeys: readonly string[];
  readonly crosswalkVersion: string;
  readonly provenanceStatus: 'valid' | 'invalid';
  readonly provenanceIssues: readonly string[];
  readonly sectionStatus: RcpSectionStatus;
  readonly sectionLocator: {
    readonly startPage: number | null;
    readonly endPage: number | null;
  };
  readonly sectionSha256: string | null;
  readonly reviewIdentity: string;
}

export interface RcpEvidenceLocator {
  readonly section: '4.5';
  readonly sectionTerm: {
    readonly system: 'EMA-QRD';
    readonly termId: '200000029809';
  };
  readonly startPage: number;
  readonly endPage: number;
  readonly subsectionIndex: number;
  readonly paragraphIndex: number;
}

export interface RcpEvidenceCandidate {
  readonly candidateId: string;
  readonly documentId: string;
  readonly documentReviewIdentity: string;
  readonly crosswalkVersion: string;
  readonly pairKey: string | null;
  readonly sourceProductIngredientKey: string | null;
  readonly interactingIngredientKey: string | null;
  readonly crosswalkStatus: RcpCrosswalkIdentityStatus;
  readonly identityReviewRequired: boolean;
  readonly directionality: RcpEvidenceDirectionality;
  readonly status: RcpEvidenceClaimStatus;
  readonly locator: RcpEvidenceLocator;
  readonly interactingTerm: {
    readonly exactMention: string;
    readonly normalizedMention: string;
    readonly label: string;
    readonly kind: RcpCrosswalkEntry['kind'];
    readonly authoritySystem: string | null;
    readonly authorityIdentifier: string | null;
  };
  readonly qualifiersPreservedAs: 'exact-source-block';
  readonly exactExcerpt: string;
  readonly exactExcerptTruncated: boolean;
  readonly draftSynthesis: string;
  readonly references: readonly RcpSectionReference[];
  readonly clinicalUseApproved: false;
  readonly automaticallySelected: false;
}

export interface RcpEvidenceRegistry {
  readonly registryVersion: 'rcp-evidence-review-v1';
  readonly crosswalk: RcpEvidenceCrosswalk;
  readonly gates: RcpEvidenceGates;
  readonly documents: readonly RcpEvidenceDocument[];
  readonly candidates: readonly RcpEvidenceCandidate[];
  readonly activation: {
    readonly status: 'blocked';
    readonly reasons: readonly string[];
  };
}

export type RcpPairLookupStatus =
  | 'no-candidate-record'
  | 'single-source-candidate'
  | 'multiple-independent-claims'
  | 'conflicting';

export interface RcpPairLookup {
  readonly pairKey: string;
  readonly status: RcpPairLookupStatus;
  readonly rows: readonly RcpEvidenceCandidate[];
  readonly interpretation: 'no-record-is-not-evidence-of-absence';
  readonly activationBlocked: true;
}

export const RCP_SECTION_45_EMA_QRD_TERM_ID = '200000029809';
const SECTION_45 = '4.5';
const MAX_EXCERPT_CHARACTERS = 4_000;

function foldRomanian(value: string): string {
  let output = '';
  for (const char of value.normalize('NFC').toLowerCase()) {
    output +=
      {
        ă: 'a',
        â: 'a',
        î: 'i',
        ș: 's',
        ş: 's',
        ț: 't',
        ţ: 't',
      }[char] ?? char;
  }
  return output;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function isWordCharacter(char: string | undefined): boolean {
  return char !== undefined && /^[\p{L}\p{N}]$/u.test(char);
}

function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

type CanonicalValue =
  | string
  | number
  | boolean
  | null
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

function canonicalize(value: CanonicalValue): CanonicalValue {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item as CanonicalValue));
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, CanonicalValue> = {};
    for (const key of Object.keys(value).sort()) {
      const nested = (value as Record<string, CanonicalValue>)[key];
      if (nested !== undefined) result[key] = canonicalize(nested);
    }
    return result;
  }
  return value;
}

export function canonicalJson(value: CanonicalValue): string {
  return JSON.stringify(canonicalize(value));
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCandidates(
  a: RcpEvidenceCandidate,
  b: RcpEvidenceCandidate,
): number {
  return compareText(a.candidateId, b.candidateId);
}

function extractReferences(
  text: string,
  startPage: number,
  endPage: number,
): readonly RcpSectionReference[] {
  const references: RcpSectionReference[] = [];
  const seen = new Set<string>();
  const triggerPattern = /pct\./giu;
  const targetPattern = /(4\.2|4\.3|4\.4|5\.2)(?![0-9])/gu;
  for (const trigger of text.matchAll(triggerPattern)) {
    const windowText = text.slice(
      trigger.index + trigger[0].length,
      trigger.index + trigger[0].length + 100,
    );
    for (const match of windowText.matchAll(targetPattern)) {
      const section = match[1] as RcpSectionReference['section'];
      if (seen.has(section)) continue;
      seen.add(section);
      references.push({ section, pageStart: startPage, pageEnd: endPage });
    }
  }
  return references;
}

function isPageNumberLine(value: string): boolean {
  return /^\d{1,4}$/u.test(value.trim());
}

function findSectionStartIndex(folded: string): number {
  const direct = folded.indexOf('4.5');
  if (direct === -1) return -1;
  const following = folded.slice(direct, direct + 180);
  if (!/^4\.5\s+interac/u.test(following)) return -1;
  return direct;
}

export function extractSection45(
  pages: readonly RcpPdfPageText[],
): RcpSectionExtraction {
  if (pages.length === 0) {
    return { status: 'unreadable-section', detail: 'no-pages' };
  }

  let startPage = -1;
  let startIndex = -1;
  let endPage = -1;
  let endIndex = -1;
  const orderedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);

  for (const page of orderedPages) {
    const folded = foldRomanian(page.text);
    const index = findSectionStartIndex(folded);
    if (index !== -1) {
      startPage = page.pageNumber;
      startIndex = index;
      break;
    }
  }
  if (startPage === -1) {
    return {
      status: 'missing-section',
      detail: 'section-4.5-heading-not-found',
    };
  }

  for (const page of orderedPages) {
    if (page.pageNumber < startPage) continue;
    const folded = foldRomanian(page.text);
    const searchFrom = page.pageNumber === startPage ? startIndex + 3 : 0;
    const remainder = folded.slice(searchFrom);
    const endMatch = /^\s*4\.6\s+/mu.exec(remainder);
    if (endMatch) {
      endPage = page.pageNumber;
      endIndex = searchFrom + endMatch.index;
      break;
    }
  }
  if (endPage === -1) {
    return {
      status: 'unterminated-section',
      detail: 'section-4.6-heading-not-found',
    };
  }

  const lines: RcpSectionLine[] = [];
  let combined = '';
  for (const page of orderedPages) {
    if (page.pageNumber < startPage || page.pageNumber > endPage) continue;
    let text = page.text;
    if (page.pageNumber === startPage && page.pageNumber === endPage) {
      text = text.slice(startIndex, endIndex);
    } else if (page.pageNumber === startPage) text = text.slice(startIndex);
    else if (page.pageNumber === endPage) text = text.slice(0, endIndex);
    const rawLines = text.split(/\r?\n/u);
    let blankPending = true;
    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        blankPending = true;
        continue;
      }
      if (isPageNumberLine(trimmed)) continue;
      const folded = foldRomanian(trimmed);
      if (
        folded.startsWith('4.5') &&
        folded.includes('interac') &&
        page.pageNumber === startPage
      ) {
        blankPending = true;
        continue;
      }
      lines.push({
        text: trimmed,
        pageNumber: page.pageNumber,
        blankBefore: blankPending,
      });
      combined += `${trimmed}\n`;
      blankPending = false;
    }
  }

  const sectionText = collapseWhitespace(combined);
  if (sectionText.length === 0) {
    return { status: 'empty-section', detail: 'section-4.5-has-no-text' };
  }
  return {
    status: 'extracted',
    text: sectionText,
    startPage,
    endPage,
    references: extractReferences(sectionText, startPage, endPage),
    lines,
  };
}

interface EvidenceBlock {
  readonly text: string;
  readonly startPage: number;
  readonly endPage: number;
  readonly blockIndex: number;
}

function splitBlocks(
  lines: readonly RcpSectionLine[],
): readonly EvidenceBlock[] {
  const blocks: EvidenceBlock[] = [];
  let current: RcpSectionLine[] = [];
  let blockIndex = 0;
  const flush = () => {
    if (current.length === 0) return;
    const first = current[0];
    const last = current[current.length - 1];
    if (!first || !last) return;
    blocks.push({
      text: collapseWhitespace(current.map((line) => line.text).join(' ')),
      startPage: first.pageNumber,
      endPage: last.pageNumber,
      blockIndex,
    });
    blockIndex += 1;
    current = [];
  };
  for (const line of lines) {
    if (line.blankBefore) flush();
    current.push(line);
  }
  flush();
  return blocks;
}

function hasSentenceEnding(value: string): boolean {
  return /[.!?](?:["”’')\]]*)$/u.test(value.trim());
}

function isLikelyHeading(block: EvidenceBlock): boolean {
  const text = block.text.trim();
  if (text.length > 260) return false;
  if (hasSentenceEnding(text)) return false;
  const folded = foldRomanian(text);
  if (
    folded.startsWith('efectul ') ||
    folded.startsWith('asocierea ') ||
    folded.startsWith('radioterapie') ||
    folded.startsWith('anticorpii ')
  )
    return true;
  return false;
}

interface TermMatch {
  readonly entry: RcpCrosswalkEntry;
  readonly alias: string;
  readonly start: number;
  readonly end: number;
  readonly exactMention: string;
  readonly source: 'heading' | 'body';
}

function findAliasMatches(
  text: string,
  entries: readonly RcpCrosswalkEntry[],
  source: 'heading' | 'body',
): readonly TermMatch[] {
  const foldedText = foldRomanian(text);
  const matches: TermMatch[] = [];
  for (const entry of entries) {
    const aliases = [...new Set([entry.label, ...entry.aliases])]
      .filter((alias) => alias.trim().length > 0)
      .sort((a, b) => b.length - a.length || compareText(a, b));
    let best: TermMatch | null = null;
    for (const alias of aliases) {
      const foldedAlias = foldRomanian(collapseWhitespace(alias));
      if (foldedAlias.length === 0) continue;
      let searchIndex = 0;
      while (searchIndex <= foldedText.length - foldedAlias.length) {
        const index = foldedText.indexOf(foldedAlias, searchIndex);
        if (index === -1) break;
        const before = foldedText[index - 1];
        const after = foldedText[index + foldedAlias.length];
        if (!isWordCharacter(before) && !isWordCharacter(after)) {
          const candidate: TermMatch = {
            entry,
            alias,
            start: index,
            end: index + foldedAlias.length,
            exactMention: text.slice(index, index + foldedAlias.length),
            source,
          };
          if (
            best === null ||
            candidate.alias.length > best.alias.length ||
            (candidate.alias.length === best.alias.length &&
              candidate.start < best.start)
          )
            best = candidate;
          break;
        }
        searchIndex = index + 1;
      }
    }
    if (best) matches.push(best);
  }
  return matches.sort(
    (a, b) =>
      a.start - b.start ||
      b.end - b.start - (a.end - a.start) ||
      compareText(a.entry.key, b.entry.key),
  );
}

function overlapping(a: TermMatch, b: TermMatch): boolean {
  return a.start < b.end && b.start < a.end;
}

function suppressOverlappingAliases(
  matches: readonly TermMatch[],
): readonly TermMatch[] {
  const ordered = [...matches].sort(
    (a, b) =>
      b.end - b.start - (a.end - a.start) ||
      a.start - b.start ||
      compareText(a.entry.key, b.entry.key),
  );
  const selected: TermMatch[] = [];
  for (const match of ordered) {
    if (!selected.some((existing) => overlapping(existing, match))) {
      selected.push(match);
    }
  }
  return selected.sort(
    (a, b) => a.start - b.start || compareText(a.entry.key, b.entry.key),
  );
}

function classifyDirectionText(
  text: string,
  productTerms: readonly string[],
): RcpEvidenceDirectionality {
  const folded = foldRomanian(collapseWhitespace(text));
  if (
    folded.startsWith('asocierea ') ||
    folded.startsWith('administrarea concomitenta')
  ) {
    return 'co-administration-or-mutual';
  }
  const effect = /^efectul\s+(.+?)\s+asupra\s+(.+)$/u.exec(folded);
  if (!effect) return 'unresolved';
  const subject = effect[1] ?? '';
  const object = effect[2] ?? '';
  const subjectIsProduct = productTerms.some(
    (alias) => alias.length > 0 && subject.includes(alias),
  );
  const objectIsProduct = productTerms.some(
    (alias) => alias.length > 0 && object.includes(alias),
  );
  if (objectIsProduct && !subjectIsProduct)
    return 'interacting-affects-source-product';
  if (subjectIsProduct && !objectIsProduct)
    return 'source-product-affects-interacting';
  return 'unresolved';
}

function classifyDirectionality(
  contextText: string,
  productAliases: readonly string[],
): RcpEvidenceDirectionality {
  const productTerms = productAliases.map((alias) =>
    foldRomanian(collapseWhitespace(alias)),
  );
  const firstLine = contextText.split('\n', 1)[0] ?? contextText;
  const fromHeading = classifyDirectionText(firstLine, productTerms);
  if (fromHeading !== 'unresolved') return fromHeading;
  return classifyDirectionText(contextText, productTerms);
}

function classifyEvidenceStatus(text: string): RcpEvidenceClaimStatus {
  const folded = foldRomanian(collapseWhitespace(text));
  if (
    /nu au fost efectuate studii de interact/u.test(folded) ||
    /nu a fost studiat/u.test(folded) ||
    /nu au fost studiate/u.test(folded)
  )
    return 'no-studies';
  if (
    /nu (?:a fost observata|s-au observat|exista|au existat)(?: nicio)? interact[^.]{0,120}relevant/u.test(
      folded,
    ) ||
    /nu exista interactiuni semnificative clinic/u.test(folded) ||
    /probabilitate[^.]{0,80}interact[^.]{0,80}este mica/u.test(folded)
  )
    return 'scoped-negative';
  if (/pacientii adulti|la adulti|populatia adulta/u.test(folded)) {
    return 'adult-only-scope';
  }
  if (
    /a determinat/u.test(folded) ||
    /a condus/u.test(folded) ||
    /poate fi necesar/u.test(folded) ||
    /trebuie monitorizat/u.test(folded) ||
    /interactiunea?[^.]{0,80}posibil/u.test(folded) ||
    /pot sa determine/u.test(folded) ||
    /poate determina/u.test(folded) ||
    /nu trebuie administrat/u.test(folded)
  )
    return 'reported-interaction-candidate';
  return 'unresolved';
}

function nonempty(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateDocumentProvenance(
  document: RcpEvidenceDocumentInput,
): readonly string[] {
  const issues: string[] = [];
  if (!nonempty(document.documentId)) issues.push('document-id');
  if (!nonempty(document.officialUrl)) issues.push('official-url');
  if (
    !nonempty(document.retrievalTime) ||
    Number.isNaN(Date.parse(document.retrievalTime))
  )
    issues.push('retrieval-time');
  if (!nonempty(document.documentVersionOrDate))
    issues.push('document-version-or-date');
  if (!/^[0-9a-f]{64}$/u.test(document.sha256)) issues.push('source-sha256');
  if (!nonempty(document.product.commercialName))
    issues.push('commercial-name');
  if (document.product.mappingStatus === 'exact') {
    if (
      !nonempty(document.product.cim) ||
      !nonempty(document.product.authorizationNumber)
    )
      issues.push('exact-product-authorization-identity');
  }
  if (document.product.mappingEvidenceRefs.length === 0)
    issues.push('mapping-evidence');
  if (document.sourceProductIngredientKeys.length === 0)
    issues.push('source-product-ingredients');
  if (document.pages.length === 0) issues.push('document-pages');
  return issues;
}

function buildReviewIdentity(document: RcpEvidenceDocumentInput): string {
  return hashText(
    canonicalJson({
      documentId: document.documentId,
      regulator: document.regulator,
      documentType: document.documentType,
      language: document.language,
      officialUrl: document.officialUrl,
      documentVersionOrDate: document.documentVersionOrDate,
      sha256: document.sha256,
      product: {
        mappingStatus: document.product.mappingStatus,
        cim: document.product.cim,
        authorizationNumber: document.product.authorizationNumber,
        commercialName: document.product.commercialName,
        strength: document.product.strength,
        dosageForm: document.product.dosageForm,
        route: document.product.route,
      },
      sourceProductIngredientKeys: [
        ...document.sourceProductIngredientKeys,
      ].sort(compareText),
    }),
  );
}

function pairKeyFor(a: string, b: string): string {
  return JSON.stringify([a, b].sort(compareText));
}

function buildDraftSynthesis(
  directionality: RcpEvidenceDirectionality,
  status: RcpEvidenceClaimStatus,
  mention: string,
  locator: RcpEvidenceLocator,
): string {
  return [
    `Candidat nevalidat clinic: secțiunea 4.5, paginile ${locator.startPage}-${locator.endPage}, menționează exact „${mention}”.`,
    `Statut deterministic de extragere: ${status}; direcție: ${directionality}.`,
    'Sinteza nu este o afirmație clinică; verificați textul sursă exact și proveniența înainte de revizuire.',
  ].join(' ');
}

function activationReasons(
  input: RcpEvidenceInput,
  documents: readonly RcpEvidenceDocument[],
): readonly string[] {
  const reasons = new Set<string>(['candidate-review-required']);
  const rights = input.gates.rights;
  if (rights.privateLocalAssessment !== 'approved')
    reasons.add('rights-private-local-assessment-unresolved');
  if (rights.redistribution !== 'approved')
    reasons.add('rights-redistribution-unresolved');
  if (rights.translation !== 'approved')
    reasons.add('rights-translation-unresolved');
  if (rights.commercialUse !== 'approved')
    reasons.add('rights-commercial-use-unresolved');
  if (rights.thirdPartyContent !== 'approved')
    reasons.add('rights-third-party-content-unresolved');
  if (input.gates.clinicalReview.status !== 'approved-signoff') {
    reasons.add(`clinical-review-${input.gates.clinicalReview.status}`);
  }
  if (documents.some((document) => document.provenanceStatus === 'invalid')) {
    reasons.add('missing-or-invalid-provenance');
  }
  if (
    documents.some(
      (document) =>
        document.product.mappingStatus === 'ambiguous' ||
        document.product.mappingStatus === 'missing' ||
        document.product.mappingStatus === 'unresolved',
    )
  )
    reasons.add('product-authorization-mapping-unresolved');
  return [...reasons].sort(compareText);
}

export function buildEvidenceRegistry(
  input: RcpEvidenceInput,
): RcpEvidenceRegistry {
  const entries = input.crosswalk.entries;
  const entryByKey = new Map(entries.map((entry) => [entry.key, entry]));
  const documents: RcpEvidenceDocument[] = [];
  const candidates: RcpEvidenceCandidate[] = [];

  for (const documentInput of input.documents) {
    const provenanceIssues = validateDocumentProvenance(documentInput);
    const reviewIdentity = buildReviewIdentity(documentInput);
    const extraction = extractSection45(documentInput.pages);
    const document: RcpEvidenceDocument = {
      documentId: documentInput.documentId,
      regulator: documentInput.regulator,
      jurisdiction: documentInput.jurisdiction,
      documentType: documentInput.documentType,
      language: documentInput.language,
      officialUrl: documentInput.officialUrl,
      retrievalTime: documentInput.retrievalTime,
      documentVersionOrDate: documentInput.documentVersionOrDate,
      sha256: documentInput.sha256,
      product: documentInput.product,
      sourceProductIngredientKeys: documentInput.sourceProductIngredientKeys,
      crosswalkVersion: input.crosswalk.version,
      provenanceStatus: provenanceIssues.length === 0 ? 'valid' : 'invalid',
      provenanceIssues,
      sectionStatus: extraction.status,
      sectionLocator: {
        startPage:
          extraction.status === 'extracted' ? extraction.startPage : null,
        endPage: extraction.status === 'extracted' ? extraction.endPage : null,
      },
      sectionSha256:
        extraction.status === 'extracted' ? hashText(extraction.text) : null,
      reviewIdentity,
    };
    documents.push(document);
    if (provenanceIssues.length > 0 || extraction.status !== 'extracted')
      continue;

    const sourceEntries = documentInput.sourceProductIngredientKeys
      .map((key) => entryByKey.get(key))
      .filter((entry): entry is RcpCrosswalkEntry => entry !== undefined);
    const productAliases = sourceEntries.flatMap((entry) => [
      entry.label,
      ...entry.aliases,
    ]);
    const blocks = splitBlocks(extraction.lines);
    let heading: EvidenceBlock | null = null;
    let paragraphIndex = 0;

    for (const block of blocks) {
      if (isLikelyHeading(block)) {
        heading = block;
        continue;
      }
      paragraphIndex += 1;
      const contextText = heading === null ? '' : heading.text;
      const combinedText =
        contextText.length === 0 ? block.text : `${contextText}\n${block.text}`;
      const headingMatches =
        heading === null
          ? []
          : findAliasMatches(heading.text, entries, 'heading');
      const bodyMatches = findAliasMatches(block.text, entries, 'body');
      const byKey = new Map<string, TermMatch>();
      for (const match of suppressOverlappingAliases([
        ...headingMatches,
        ...bodyMatches,
      ])) {
        if (documentInput.sourceProductIngredientKeys.includes(match.entry.key))
          continue;
        const existing = byKey.get(match.entry.key);
        if (
          !existing ||
          (existing.source === 'heading' && match.source === 'body')
        ) {
          byKey.set(match.entry.key, match);
        }
      }
      if (byKey.size === 0) continue;

      const directionality = classifyDirectionality(
        combinedText,
        productAliases,
      );
      const baseStatus = classifyEvidenceStatus(combinedText);
      const startPage = Math.min(
        block.startPage,
        heading?.startPage ?? block.startPage,
      );
      const endPage = Math.max(
        block.endPage,
        heading?.endPage ?? block.endPage,
      );
      const exactExcerpt = combinedText.slice(0, MAX_EXCERPT_CHARACTERS);

      for (const match of [...byKey.values()].sort((a, b) =>
        compareText(a.entry.key, b.entry.key),
      )) {
        const singleSourceIngredient =
          documentInput.sourceProductIngredientKeys.length === 1
            ? (documentInput.sourceProductIngredientKeys[0] ?? null)
            : null;
        const canPair =
          singleSourceIngredient !== null &&
          match.entry.identityStatus !== 'unsupported' &&
          match.entry.kind !== 'unresolved';
        const status: RcpEvidenceClaimStatus =
          match.entry.identityStatus === 'exact-authority'
            ? baseStatus
            : 'unresolved';
        const locator: RcpEvidenceLocator = {
          section: SECTION_45,
          sectionTerm: {
            system: 'EMA-QRD',
            termId: RCP_SECTION_45_EMA_QRD_TERM_ID,
          },
          startPage,
          endPage,
          subsectionIndex: heading?.blockIndex ?? block.blockIndex,
          paragraphIndex,
        };
        const candidateId = `rcp-candidate-${hashText(
          canonicalJson({
            reviewIdentity,
            locator: {
              startPage,
              endPage,
              subsectionIndex: locator.subsectionIndex,
              paragraphIndex,
            },
            interactingKey: match.entry.key,
            exactMention: match.exactMention,
            directionality,
            status,
          }),
        ).slice(0, 32)}`;
        candidates.push({
          candidateId,
          documentId: documentInput.documentId,
          documentReviewIdentity: reviewIdentity,
          crosswalkVersion: input.crosswalk.version,
          pairKey:
            canPair && singleSourceIngredient !== null
              ? pairKeyFor(singleSourceIngredient, match.entry.key)
              : null,
          sourceProductIngredientKey: singleSourceIngredient,
          interactingIngredientKey: match.entry.key,
          crosswalkStatus: match.entry.identityStatus,
          identityReviewRequired:
            match.entry.identityStatus !== 'exact-authority',
          directionality,
          status,
          locator,
          interactingTerm: {
            exactMention: match.exactMention,
            normalizedMention: foldRomanian(
              collapseWhitespace(match.exactMention),
            ),
            label: match.entry.label,
            kind: match.entry.kind,
            authoritySystem: match.entry.authoritySystem,
            authorityIdentifier: match.entry.authorityIdentifier,
          },
          qualifiersPreservedAs: 'exact-source-block',
          exactExcerpt,
          exactExcerptTruncated: combinedText.length > MAX_EXCERPT_CHARACTERS,
          draftSynthesis: buildDraftSynthesis(
            directionality,
            status,
            match.exactMention,
            locator,
          ),
          references: extraction.references,
          clinicalUseApproved: false,
          automaticallySelected: false,
        });
      }
    }
  }

  documents.sort(
    (a, b) =>
      compareText(a.documentId, b.documentId) ||
      compareText(a.reviewIdentity, b.reviewIdentity),
  );
  candidates.sort(compareCandidates);
  return {
    registryVersion: 'rcp-evidence-review-v1',
    crosswalk: input.crosswalk,
    gates: input.gates,
    documents,
    candidates,
    activation: {
      status: 'blocked',
      reasons: activationReasons(input, documents),
    },
  };
}

export function lookupPair(
  registry: RcpEvidenceRegistry,
  firstIngredientKey: string,
  secondIngredientKey: string,
): RcpPairLookup {
  const pairKey = pairKeyFor(firstIngredientKey, secondIngredientKey);
  const rows = registry.candidates
    .filter((candidate) => candidate.pairKey === pairKey)
    .sort(compareCandidates);
  const positive = rows.some(
    (row) => row.status === 'reported-interaction-candidate',
  );
  const negativeOrMissingStudy = rows.some(
    (row) => row.status === 'scoped-negative' || row.status === 'no-studies',
  );
  let status: RcpPairLookupStatus = 'no-candidate-record';
  if (rows.length === 1) status = 'single-source-candidate';
  else if (rows.length > 1 && positive && negativeOrMissingStudy)
    status = 'conflicting';
  else if (rows.length > 1) status = 'multiple-independent-claims';
  return {
    pairKey,
    status,
    rows,
    interpretation: 'no-record-is-not-evidence-of-absence',
    activationBlocked: true,
  };
}

export function validateReviewedVersion(
  registry: RcpEvidenceRegistry,
  documentId: string,
  reviewIdentity: string,
): boolean {
  return registry.documents.some(
    (document) =>
      document.documentId === documentId &&
      document.reviewIdentity === reviewIdentity,
  );
}

export function renderCandidateReviewExport(
  registry: RcpEvidenceRegistry,
): string {
  return `${canonicalJson({
    registryVersion: registry.registryVersion,
    crosswalk: registry.crosswalk,
    gates: registry.gates,
    activation: registry.activation,
    documents: registry.documents,
    candidates: registry.candidates,
    exportNotice:
      'PRIVATE local human-review export. Candidates are not selected, activated, clinically reviewed or approved.',
  } as unknown as CanonicalValue)}\n`;
}

export interface RcpRegistrySummary {
  readonly registryVersion: 'rcp-evidence-review-v1';
  readonly totals: {
    readonly documents: number;
    readonly candidates: number;
    readonly pairKeys: number;
    readonly conflictPairs: number;
    readonly invalidProvenanceDocuments: number;
  };
  readonly sectionStatusCounts: Readonly<Record<string, number>>;
  readonly claimStatusCounts: Readonly<Record<string, number>>;
  readonly directionalityCounts: Readonly<Record<string, number>>;
  readonly mappingStatusCounts: Readonly<Record<string, number>>;
  readonly crosswalkStatusCounts: Readonly<Record<string, number>>;
  readonly activation: RcpEvidenceRegistry['activation'];
  readonly limitations: readonly string[];
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function summarizeRegistry(
  registry: RcpEvidenceRegistry,
): RcpRegistrySummary {
  const sectionStatusCounts: Record<string, number> = {};
  const claimStatusCounts: Record<string, number> = {};
  const directionalityCounts: Record<string, number> = {};
  const mappingStatusCounts: Record<string, number> = {};
  const crosswalkStatusCounts: Record<string, number> = {};
  for (const document of registry.documents) {
    increment(sectionStatusCounts, document.sectionStatus);
    increment(mappingStatusCounts, document.product.mappingStatus);
  }
  for (const candidate of registry.candidates) {
    increment(claimStatusCounts, candidate.status);
    increment(directionalityCounts, candidate.directionality);
    increment(crosswalkStatusCounts, candidate.crosswalkStatus);
  }
  const pairKeys = new Set(
    registry.candidates
      .map((candidate) => candidate.pairKey)
      .filter((key): key is string => key !== null),
  );
  let conflictPairs = 0;
  for (const key of pairKeys) {
    const rows = registry.candidates.filter(
      (candidate) => candidate.pairKey === key,
    );
    const positive = rows.some(
      (row) => row.status === 'reported-interaction-candidate',
    );
    const negative = rows.some(
      (row) => row.status === 'scoped-negative' || row.status === 'no-studies',
    );
    if (positive && negative) conflictPairs += 1;
  }
  return {
    registryVersion: registry.registryVersion,
    totals: {
      documents: registry.documents.length,
      candidates: registry.candidates.length,
      pairKeys: pairKeys.size,
      conflictPairs,
      invalidProvenanceDocuments: registry.documents.filter(
        (document) => document.provenanceStatus === 'invalid',
      ).length,
    },
    sectionStatusCounts,
    claimStatusCounts,
    directionalityCounts,
    mappingStatusCounts,
    crosswalkStatusCounts,
    activation: registry.activation,
    limitations: [
      'candidate-review-only-not-clinically-validated',
      'no-record-is-not-evidence-of-absence',
      'coverage-limited-to-explicit-crosswalk-terms',
      'rights-and-clinical-review-gates-remain-separate',
    ],
  };
}
