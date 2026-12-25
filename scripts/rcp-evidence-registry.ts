import {
  MAX_EXCERPT_CHARACTERS,
  RCP_SECTION_45_EMA_QRD_TERM_ID,
  SECTION_45,
  canonicalJson,
  collapseWhitespace,
  compareText,
  foldRomanian,
  hashText,
  isWordCharacter,
} from './rcp-evidence-shared.ts';
import {
  selectSmpcTargetSpan,
  type SmpcTargetSpanResult,
} from './rcp-evidence-target.ts';
import type {
  RcpCrosswalkEntry,
  RcpEvidenceCandidate,
  RcpEvidenceClaimStatus,
  RcpEvidenceDirectionality,
  RcpEvidenceDocument,
  RcpEvidenceDocumentInput,
  RcpEvidenceInput,
  RcpEvidenceLocator,
  RcpEvidenceRegistry,
  RcpPdfPageText,
  RcpSectionExtraction,
  RcpSectionExtractionExtracted,
  RcpSectionLine,
  RcpSectionReference,
} from './rcp-evidence-model.ts';

export function compareCandidates(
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

function findSectionStartIndexes(folded: string): readonly number[] {
  const indexes: number[] = [];
  let searchIndex = 0;
  while (searchIndex < folded.length) {
    const direct = folded.indexOf('4.5', searchIndex);
    if (direct === -1) break;
    const following = folded.slice(direct, direct + 180);
    const lineStart = folded.lastIndexOf('\n', direct - 1) + 1;
    const startsLine = folded.slice(lineStart, direct).trim().length === 0;
    if (startsLine && /^4\.5\s+interac/u.test(following)) indexes.push(direct);
    searchIndex = direct + 3;
  }
  return indexes;
}

interface SectionStart {
  readonly pageNumber: number;
  readonly index: number;
}

function findSectionStarts(
  orderedPages: readonly RcpPdfPageText[],
): readonly SectionStart[] {
  const starts: SectionStart[] = [];
  for (const page of orderedPages) {
    const folded = foldRomanian(page.text);
    for (const index of findSectionStartIndexes(folded)) {
      starts.push({ pageNumber: page.pageNumber, index });
    }
  }
  return starts;
}

function findSectionEnd(
  orderedPages: readonly RcpPdfPageText[],
  startPage: number,
  startIndex: number,
): { readonly pageNumber: number; readonly index: number } | null {
  for (const page of orderedPages) {
    if (page.pageNumber < startPage) continue;
    const folded = foldRomanian(page.text);
    const searchFrom = page.pageNumber === startPage ? startIndex + 3 : 0;
    const endMatch = /^\s*4\.6\s+/mu.exec(folded.slice(searchFrom));
    if (endMatch) {
      return {
        pageNumber: page.pageNumber,
        index: searchFrom + endMatch.index,
      };
    }
  }
  return null;
}

function appendSectionLine(
  lines: RcpSectionLine[],
  state: { combined: string; blankPending: boolean },
  trimmed: string,
  pageNumber: number,
): void {
  lines.push({
    text: trimmed,
    pageNumber,
    blankBefore: state.blankPending,
  });
  state.combined += `${trimmed}\n`;
  state.blankPending = false;
}

function collectSectionLines(
  orderedPages: readonly RcpPdfPageText[],
  startPage: number,
  startIndex: number,
  endPage: number,
  endIndex: number,
): { readonly lines: readonly RcpSectionLine[]; readonly combined: string } {
  const lines: RcpSectionLine[] = [];
  const state = { combined: '', blankPending: true };
  for (const page of orderedPages) {
    if (page.pageNumber < startPage || page.pageNumber > endPage) continue;
    let text = page.text;
    if (page.pageNumber === startPage && page.pageNumber === endPage) {
      text = text.slice(startIndex, endIndex);
    } else if (page.pageNumber === startPage) text = text.slice(startIndex);
    else if (page.pageNumber === endPage) text = text.slice(0, endIndex);
    for (const rawLine of text.split(/\r?\n/u)) {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        state.blankPending = true;
        continue;
      }
      if (isPageNumberLine(trimmed)) continue;
      const folded = foldRomanian(trimmed);
      if (
        folded.startsWith('4.5') &&
        folded.includes('interac') &&
        page.pageNumber === startPage
      ) {
        state.blankPending = true;
        continue;
      }
      appendSectionLine(lines, state, trimmed, page.pageNumber);
    }
  }
  return { lines, combined: state.combined };
}

export function extractSection45(
  pages: readonly RcpPdfPageText[],
): RcpSectionExtraction {
  if (pages.length === 0) {
    return { status: 'unreadable-section', detail: 'no-pages' };
  }
  const orderedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const starts = findSectionStarts(orderedPages);
  if (starts.length === 0) {
    return {
      status: 'missing-section',
      detail: 'section-4.5-heading-not-found',
    };
  }
  if (starts.length > 1) {
    return {
      status: 'ambiguous-section',
      detail: `section-4.5-heading-count:${starts.length}`,
    };
  }
  const start = starts[0];
  if (!start) {
    return {
      status: 'unreadable-section',
      detail: 'section-4.5-start-indexing-error',
    };
  }
  const end = findSectionEnd(orderedPages, start.pageNumber, start.index);
  if (!end) {
    return {
      status: 'unterminated-section',
      detail: 'section-4.6-heading-not-found',
    };
  }
  const { lines, combined } = collectSectionLines(
    orderedPages,
    start.pageNumber,
    start.index,
    end.pageNumber,
    end.index,
  );
  const sectionText = collapseWhitespace(combined);
  if (sectionText.length === 0) {
    return { status: 'empty-section', detail: 'section-4.5-has-no-text' };
  }
  return {
    status: 'extracted',
    text: sectionText,
    startPage: start.pageNumber,
    endPage: end.pageNumber,
    references: extractReferences(
      sectionText,
      start.pageNumber,
      end.pageNumber,
    ),
    lines,
  };
}

interface EvidenceBlock {
  readonly text: string;
  readonly startPage: number;
  readonly endPage: number;
  readonly blockIndex: number;
  readonly lineCount: number;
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
      lineCount: current.length,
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
  return /[.!?;](?:["”’')\]]*)$/u.test(value.trim());
}

function isLikelyHeading(block: EvidenceBlock): boolean {
  const text = block.text.trim();
  if (block.lineCount !== 1) return false;
  if (text.length > 140) return false;
  if (hasSentenceEnding(text)) return false;
  return true;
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
          matches.push({
            entry,
            alias,
            start: index,
            end: index + foldedAlias.length,
            exactMention: text.slice(index, index + foldedAlias.length),
            source,
          });
        }
        searchIndex = index + 1;
      }
    }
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
  const prefix = 'efectul ';
  const marker = ' asupra ';
  if (!folded.startsWith(prefix)) return 'unresolved';
  const remainder = folded.slice(prefix.length);
  const markerIndex = remainder.indexOf(marker);
  if (markerIndex <= 0) return 'unresolved';
  const subject = remainder.slice(0, markerIndex).trim();
  const object = remainder.slice(markerIndex + marker.length).trim();
  if (subject.length === 0 || object.length === 0) return 'unresolved';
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
  for (const issue of document.documentReferenceIssues ?? []) {
    if (nonempty(issue)) issues.push(`document-reference-${issue}`);
    else issues.push('document-reference');
  }
  if (document.pages.length === 0) issues.push('document-pages');
  return issues;
}

function buildReviewIdentity(
  document: RcpEvidenceDocumentInput,
  targetSpan: SmpcTargetSpanResult,
  crosswalkVersion: string,
): string {
  return hashText(
    canonicalJson({
      crosswalkVersion,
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
      targetSpan: {
        status: targetSpan.status,
        startPage: targetSpan.startPage,
        endPage: targetSpan.endPage,
        matchedLabelSha256:
          targetSpan.matchedLabel === null
            ? null
            : hashText(targetSpan.matchedLabel),
        candidateCount: targetSpan.candidateCount,
      },
    }),
  );
}

export function pairKeyFor(a: string, b: string): string {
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

function pagesWithinSpan(
  pages: readonly RcpPdfPageText[],
  startPage: number,
  endPage: number,
): readonly RcpPdfPageText[] {
  return pages.filter(
    (page) => page.pageNumber >= startPage && page.pageNumber <= endPage,
  );
}

interface EvidenceDocumentAnalysis {
  readonly documentInput: RcpEvidenceDocumentInput;
  readonly document: RcpEvidenceDocument;
  readonly extraction: RcpSectionExtraction;
  readonly provenanceIssues: readonly string[];
  readonly targetSpan: SmpcTargetSpanResult;
  readonly reviewIdentity: string;
}

function analyzeEvidenceDocument(
  documentInput: RcpEvidenceDocumentInput,
  crosswalkVersion: string,
): EvidenceDocumentAnalysis {
  const provenanceIssues = validateDocumentProvenance(documentInput);
  const targetSpan = selectSmpcTargetSpan(
    documentInput.pages,
    documentInput.product,
  );
  const reviewIdentity = buildReviewIdentity(
    documentInput,
    targetSpan,
    crosswalkVersion,
  );
  const scopedPages =
    targetSpan.status === 'exact' &&
    targetSpan.startPage !== null &&
    targetSpan.endPage !== null
      ? pagesWithinSpan(
          documentInput.pages,
          targetSpan.startPage,
          targetSpan.endPage,
        )
      : [];
  const extraction =
    targetSpan.status === 'exact'
      ? extractSection45(scopedPages)
      : {
          status: 'target-unresolved' as const,
          detail: `target-span-${targetSpan.status}`,
        };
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
    crosswalkVersion,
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
    targetSpan,
    reviewIdentity,
  };
  return {
    documentInput,
    document,
    extraction,
    provenanceIssues,
    targetSpan,
    reviewIdentity,
  };
}

interface CandidateExtractionContext {
  readonly entries: readonly RcpCrosswalkEntry[];
  readonly entryByKey: ReadonlyMap<string, RcpCrosswalkEntry>;
  readonly documentInput: RcpEvidenceDocumentInput;
  readonly extraction: RcpSectionExtractionExtracted;
  readonly reviewIdentity: string;
  readonly crosswalkVersion: string;
  readonly productAliases: readonly string[];
}

function matchesByIngredientKey(
  heading: EvidenceBlock | null,
  block: EvidenceBlock,
  context: CandidateExtractionContext,
): ReadonlyMap<string, TermMatch> {
  const headingMatches =
    heading === null
      ? []
      : suppressOverlappingAliases(
          findAliasMatches(heading.text, context.entries, 'heading'),
        );
  const bodyMatches = suppressOverlappingAliases(
    findAliasMatches(block.text, context.entries, 'body'),
  );
  const byKey = new Map<string, TermMatch>();
  for (const match of [...headingMatches, ...bodyMatches]) {
    if (
      context.documentInput.sourceProductIngredientKeys.includes(
        match.entry.key,
      )
    )
      continue;
    const existing = byKey.get(match.entry.key);
    if (
      !existing ||
      (existing.source === 'heading' && match.source === 'body')
    ) {
      byKey.set(match.entry.key, match);
    }
  }
  return byKey;
}

function buildCandidateForMatch(
  match: TermMatch,
  combinedText: string,
  directionality: RcpEvidenceDirectionality,
  baseStatus: RcpEvidenceClaimStatus,
  locator: RcpEvidenceLocator,
  context: CandidateExtractionContext,
): RcpEvidenceCandidate {
  const singleSourceIngredient =
    context.documentInput.sourceProductIngredientKeys.length === 1
      ? (context.documentInput.sourceProductIngredientKeys[0] ?? null)
      : null;
  const sourceEntry =
    singleSourceIngredient === null
      ? undefined
      : context.entryByKey.get(singleSourceIngredient);
  const sourceCrosswalkStatus = sourceEntry?.identityStatus ?? null;
  const canPair =
    singleSourceIngredient !== null &&
    sourceEntry !== undefined &&
    sourceEntry.identityStatus !== 'unsupported' &&
    sourceEntry.kind !== 'unresolved' &&
    match.entry.identityStatus !== 'unsupported' &&
    match.entry.kind !== 'unresolved';
  const status: RcpEvidenceClaimStatus =
    sourceEntry?.identityStatus === 'exact-authority' &&
    match.entry.identityStatus === 'exact-authority'
      ? baseStatus
      : 'unresolved';
  const candidateId = `rcp-candidate-${hashText(
    canonicalJson({
      reviewIdentity: context.reviewIdentity,
      locator: {
        startPage: locator.startPage,
        endPage: locator.endPage,
        subsectionIndex: locator.subsectionIndex,
        paragraphIndex: locator.paragraphIndex,
      },
      interactingKey: match.entry.key,
      exactMention: match.exactMention,
      directionality,
      status,
    }),
  ).slice(0, 32)}`;
  return {
    candidateId,
    documentId: context.documentInput.documentId,
    documentReviewIdentity: context.reviewIdentity,
    crosswalkVersion: context.crosswalkVersion,
    pairKey:
      canPair && singleSourceIngredient !== null
        ? pairKeyFor(singleSourceIngredient, match.entry.key)
        : null,
    sourceProductIngredientKey: singleSourceIngredient,
    interactingIngredientKey: match.entry.key,
    sourceCrosswalkStatus,
    crosswalkStatus: match.entry.identityStatus,
    identityReviewRequired:
      sourceCrosswalkStatus !== 'exact-authority' ||
      match.entry.identityStatus !== 'exact-authority',
    directionality,
    status,
    locator,
    interactingTerm: {
      exactMention: match.exactMention,
      normalizedMention: foldRomanian(collapseWhitespace(match.exactMention)),
      label: match.entry.label,
      kind: match.entry.kind,
      authoritySystem: match.entry.authoritySystem,
      authorityIdentifier: match.entry.authorityIdentifier,
    },
    qualifiersPreservedAs: 'exact-source-block',
    exactExcerpt: combinedText.slice(0, MAX_EXCERPT_CHARACTERS),
    exactExcerptTruncated: combinedText.length > MAX_EXCERPT_CHARACTERS,
    draftSynthesis: buildDraftSynthesis(
      directionality,
      status,
      match.exactMention,
      locator,
    ),
    references: context.extraction.references,
    clinicalUseApproved: false,
    automaticallySelected: false,
  };
}

function candidatesForBodyBlock(
  heading: EvidenceBlock | null,
  block: EvidenceBlock,
  paragraphIndex: number,
  context: CandidateExtractionContext,
): readonly RcpEvidenceCandidate[] {
  const byKey = matchesByIngredientKey(heading, block, context);
  if (byKey.size === 0) return [];
  const contextText = heading === null ? '' : heading.text;
  const combinedText =
    contextText.length === 0 ? block.text : `${contextText}\n${block.text}`;
  const directionality = classifyDirectionality(
    combinedText,
    context.productAliases,
  );
  const baseStatus = classifyEvidenceStatus(combinedText);
  const startPage = Math.min(
    block.startPage,
    heading?.startPage ?? block.startPage,
  );
  const endPage = Math.max(block.endPage, heading?.endPage ?? block.endPage);
  const locatorBase: RcpEvidenceLocator = {
    section: SECTION_45,
    sectionTerm: {
      system: 'EMA-QRD' as const,
      termId: RCP_SECTION_45_EMA_QRD_TERM_ID,
    },
    startPage,
    endPage,
    subsectionIndex: heading?.blockIndex ?? block.blockIndex,
    paragraphIndex,
  };
  return [...byKey.values()]
    .sort((a, b) => compareText(a.entry.key, b.entry.key))
    .map((match) =>
      buildCandidateForMatch(
        match,
        combinedText,
        directionality,
        baseStatus,
        locatorBase,
        context,
      ),
    );
}

function extractSectionCandidates(
  context: CandidateExtractionContext,
): readonly RcpEvidenceCandidate[] {
  const candidates: RcpEvidenceCandidate[] = [];
  const blocks = splitBlocks(context.extraction.lines);
  let heading: EvidenceBlock | null = null;
  let paragraphIndex = 0;
  for (const block of blocks) {
    if (isLikelyHeading(block)) {
      heading = block;
      continue;
    }
    paragraphIndex += 1;
    candidates.push(
      ...candidatesForBodyBlock(heading, block, paragraphIndex, context),
    );
  }
  return candidates;
}

function shouldExtractCandidates(analysis: EvidenceDocumentAnalysis): boolean {
  return (
    analysis.provenanceIssues.length === 0 &&
    analysis.extraction.status === 'extracted' &&
    analysis.targetSpan.status === 'exact' &&
    analysis.documentInput.product.mappingStatus === 'exact'
  );
}

export function buildEvidenceRegistry(
  input: RcpEvidenceInput,
): RcpEvidenceRegistry {
  const entries = input.crosswalk.entries;
  const entryByKey = new Map(entries.map((entry) => [entry.key, entry]));
  const documents: RcpEvidenceDocument[] = [];
  const candidates: RcpEvidenceCandidate[] = [];

  for (const documentInput of input.documents) {
    const analysis = analyzeEvidenceDocument(
      documentInput,
      input.crosswalk.version,
    );
    documents.push(analysis.document);
    if (
      !shouldExtractCandidates(analysis) ||
      analysis.extraction.status !== 'extracted'
    )
      continue;
    const sourceEntries = documentInput.sourceProductIngredientKeys
      .map((key) => entryByKey.get(key))
      .filter((entry): entry is RcpCrosswalkEntry => entry !== undefined);
    candidates.push(
      ...extractSectionCandidates({
        entries,
        entryByKey,
        documentInput,
        extraction: analysis.extraction,
        reviewIdentity: analysis.reviewIdentity,
        crosswalkVersion: input.crosswalk.version,
        productAliases: sourceEntries.flatMap((entry) => [
          entry.label,
          ...entry.aliases,
        ]),
      }),
    );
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
