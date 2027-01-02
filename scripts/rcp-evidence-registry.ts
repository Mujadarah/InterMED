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
  RcpEvidenceExclusion,
  RcpEvidenceExclusionReason,
  RcpEvidenceInput,
  RcpEvidenceLocator,
  RcpEvidenceMentionOccurrence,
  RcpEvidenceRoleAssessment,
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

function exactCaseFold(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

const STRUCTURAL_IDENTITY_METHODS = new Set([
  'authority-exact-preferred-name',
  'authority-exact-public-alias',
  'official-bilingual-parallel-text',
  'official-product-composition',
]);

function exactAuthorityEvidenceComplete(entry: RcpCrosswalkEntry): boolean {
  if (
    entry.identityStatus !== 'exact-authority' ||
    entry.authoritySystem === null ||
    entry.authorityIdentifier === null
  ) {
    return false;
  }
  const evidence = entry.identityEvidence;
  if (!evidence || evidence.length === 0) return false;
  const declaredTerms = new Set(
    [entry.label, ...entry.aliases]
      .map((term) => exactCaseFold(collapseWhitespace(term)))
      .filter((term) => term.length > 0),
  );
  const provenAliases = new Set<string>();
  for (const item of evidence) {
    if (
      !STRUCTURAL_IDENTITY_METHODS.has(item.method) ||
      item.reviewStatus !== 'candidate-corroborated' ||
      item.evidenceVersion.trim().length === 0 ||
      item.authoritySystem !== entry.authoritySystem ||
      item.authorityIdentifier !== entry.authorityIdentifier ||
      item.sources.length === 0 ||
      item.sources.some(
        (source) =>
          !source.url.startsWith('https://') ||
          !/^[0-9a-f]{64}$/u.test(source.sha256),
      )
    ) {
      return false;
    }
    const alias = exactCaseFold(collapseWhitespace(item.alias));
    if (alias.length === 0 || !declaredTerms.has(alias)) return false;
    provenAliases.add(alias);
  }
  for (const term of declaredTerms) {
    if (!provenAliases.has(term)) return false;
  }
  return true;
}

export function effectiveIdentityStatus(
  entry: RcpCrosswalkEntry,
): RcpCrosswalkEntry['identityStatus'] {
  if (
    entry.identityStatus === 'exact-authority' &&
    !exactAuthorityEvidenceComplete(entry)
  ) {
    return 'candidate-unverified';
  }
  return entry.identityStatus;
}

function findAliasMatches(
  text: string,
  entries: readonly RcpCrosswalkEntry[],
  source: 'heading' | 'body',
): readonly TermMatch[] {
  const searchableText = exactCaseFold(text);
  const matches: TermMatch[] = [];
  for (const entry of entries) {
    const aliases = [...new Set([entry.label, ...entry.aliases])]
      .filter((alias) => alias.trim().length > 0)
      .sort((a, b) => b.length - a.length || compareText(a, b));
    for (const alias of aliases) {
      const exactAlias = exactCaseFold(collapseWhitespace(alias));
      if (exactAlias.length === 0) continue;
      let searchIndex = 0;
      while (searchIndex <= searchableText.length - exactAlias.length) {
        const index = searchableText.indexOf(exactAlias, searchIndex);
        if (index === -1) break;
        const before = searchableText[index - 1];
        const after = searchableText[index + exactAlias.length];
        if (!isWordCharacter(before) && !isWordCharacter(after)) {
          matches.push({
            entry,
            alias,
            start: index,
            end: index + exactAlias.length,
            exactMention: text.slice(index, index + exactAlias.length),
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
    /nu (?:a fost observata|au fost observate|s-au observat|exista|au existat)(?: nicio)? interact[^.]{0,120}(?:relevant|semnificativ)/u.test(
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
    /determinand/u.test(folded) ||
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

interface DoseSeriesSpan {
  readonly open: number;
  readonly close: number;
}

function containsAsciiDigit(value: string): boolean {
  for (const char of value) {
    if (char >= '0' && char <= '9') return true;
  }
  return false;
}

function containsDoseUnit(value: string): boolean {
  return (
    value.includes('mg') || value.includes('microgram') || value.includes('µg')
  );
}

function doseSeriesSpans(foldedText: string): readonly DoseSeriesSpan[] {
  const spans: DoseSeriesSpan[] = [];
  let open = -1;
  for (let index = 0; index < foldedText.length; index += 1) {
    const char = foldedText[index];
    if (char === '(') {
      open = index;
      continue;
    }
    if (char !== ')' || open === -1) continue;
    const close = index;
    const inner = foldedText.slice(open + 1, close);
    if (
      close - open <= 120 &&
      inner.includes('/') &&
      containsAsciiDigit(inner) &&
      containsDoseUnit(inner)
    ) {
      spans.push({ open, close });
    }
    open = -1;
  }
  return spans;
}

function lastExactIndexOfAny(
  value: string,
  terms: readonly string[],
): { readonly index: number; readonly term: string } | null {
  let best: { readonly index: number; readonly term: string } | null = null;
  for (const term of terms) {
    let searchIndex = 0;
    while (searchIndex <= value.length - term.length) {
      const index = value.indexOf(term, searchIndex);
      if (index === -1) break;
      const before = value[index - 1];
      const after = value[index + term.length];
      if (
        !isWordCharacter(before) &&
        !isWordCharacter(after) &&
        (best === null || index > best.index)
      ) {
        best = { index, term };
      }
      searchIndex = index + 1;
    }
  }
  return best;
}

function containsSentenceTerminator(value: string): boolean {
  for (const char of value) {
    if (char === '.' || char === '!' || char === '?') return true;
  }
  return false;
}

function containsRegimenListBoundary(value: string): boolean {
  for (const char of value) {
    if (char === ',' || char === ';' || char === ':' || char === '\n') {
      return true;
    }
  }
  return false;
}

function isWhitespaceChar(char: string | undefined): boolean {
  return char !== undefined && char.trim().length === 0;
}

function skipWhitespace(value: string, start: number): number {
  let index = start;
  while (index < value.length && isWhitespaceChar(value[index])) index += 1;
  return index;
}

function regimenListStart(
  prefix: string,
  keyword: { readonly index: number; readonly term: string },
): number {
  let index = skipWhitespace(prefix, keyword.index + keyword.term.length);
  for (const connector of ['de', 'cu']) {
    if (
      prefix.startsWith(connector, index) &&
      isWhitespaceChar(prefix[index + connector.length])
    ) {
      index = skipWhitespace(prefix, index + connector.length);
      break;
    }
  }
  return index;
}

function isBackgroundRegimenMention(
  blockText: string,
  match: TermMatch,
): boolean {
  const folded = foldRomanian(blockText);
  for (const span of doseSeriesSpans(folded)) {
    if (match.end > span.open) continue;
    const searchStart = Math.max(0, span.open - 180);
    const prefix = folded.slice(searchStart, span.open);
    const keyword = lastExactIndexOfAny(prefix, [
      'tratament concomitent',
      'combinatiei',
      'combinatia',
      'combinatie',
      'regimului',
      'regimul',
      'regim',
    ]);
    if (keyword === null) continue;
    const listStart = searchStart + regimenListStart(prefix, keyword);
    if (listStart >= span.open) continue;
    const listText = folded.slice(listStart, span.open);
    if (!listText.includes('/')) continue;
    if (
      containsSentenceTerminator(listText) ||
      containsRegimenListBoundary(listText)
    ) {
      continue;
    }
    if (match.start >= listStart && match.end <= span.open) {
      const beforeMatch = folded.slice(listStart, match.start);
      const slashOffset = beforeMatch.lastIndexOf('/');
      const componentStart =
        slashOffset === -1 ? listStart : listStart + slashOffset + 1;
      const beforeComponent = folded.slice(componentStart, match.start);
      if (beforeComponent.trim().length !== 0) continue;
      const nextSlash = folded.indexOf('/', match.end);
      const componentEnd =
        nextSlash !== -1 && nextSlash < span.open ? nextSlash : span.open;
      const afterComponent = folded.slice(match.end, componentEnd);
      if (afterComponent.trim().length !== 0) continue;
      return true;
    }
  }
  return false;
}

function isSentenceBoundary(char: string | undefined): boolean {
  return char === '.' || char === '!' || char === '?' || char === '\n';
}

function sentenceAroundMatch(blockText: string, match: TermMatch): string {
  let start = 0;
  for (let index = match.start - 1; index >= 0; index -= 1) {
    if (isSentenceBoundary(blockText[index])) {
      start = index + 1;
      break;
    }
  }
  let end = blockText.length;
  for (let index = match.end; index < blockText.length; index += 1) {
    if (isSentenceBoundary(blockText[index])) {
      end = index + 1;
      break;
    }
  }
  return blockText.slice(start, end);
}

function hasExactToken(text: string, token: string): boolean {
  let searchIndex = 0;
  while (searchIndex <= text.length - token.length) {
    const index = text.indexOf(token, searchIndex);
    if (index === -1) return false;
    const before = text[index - 1];
    const after = text[index + token.length];
    if (!isWordCharacter(before) && !isWordCharacter(after)) return true;
    searchIndex = index + 1;
  }
  return false;
}

const DIRECT_INTERACTION_MARKERS = [
  'interact',
  'administrarea',
  'asocierea',
  'in combinatie',
  'efectul ',
  'inhib',
  'induct',
  'studii',
  'monitoriz',
  'metabolism',
  'clearance',
  'expuner',
  'concentratii plasmatice',
  'posibil sa fie necesar',
] as const;

function hasDirectInteractionSignal(
  blockText: string,
  match: TermMatch,
): boolean {
  const folded = foldRomanian(sentenceAroundMatch(blockText, match));
  return (
    DIRECT_INTERACTION_MARKERS.some((marker) => folded.includes(marker)) ||
    hasExactToken(folded, 'asc')
  );
}

function assessMentionRole(
  block: EvidenceBlock,
  match: TermMatch,
): RcpEvidenceRoleAssessment {
  if (match.source === 'heading') {
    return {
      role: 'direct-counterpart-candidate',
      reasons: ['counterpart-named-in-subsection-heading'],
    };
  }
  if (isBackgroundRegimenMention(block.text, match)) {
    return {
      role: 'background-regimen-component',
      reasons: ['mention-inside-dose-qualified-combination-regimen'],
    };
  }
  const startsDirectSubsection =
    match.start <= 24 &&
    block.text.slice(match.end, match.end + 8).includes(':');
  if (startsDirectSubsection || hasDirectInteractionSignal(block.text, match)) {
    return {
      role: 'direct-counterpart-candidate',
      reasons: [
        startsDirectSubsection
          ? 'counterpart-introduces-interaction-evidence'
          : 'interaction-context-near-exact-mention',
      ],
    };
  }
  return {
    role: 'uncertain-review-required',
    reasons: ['no-conservative-counterpart-role-marker'],
  };
}

function uniqueSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compareText);
}

const COMPARISON_INTRODUCERS = [
  'in comparatie cu',
  'comparatie cu',
  'comparativ cu',
] as const;

function exactPhraseIndexes(value: string, phrase: string): readonly number[] {
  const indexes: number[] = [];
  let searchIndex = 0;
  while (searchIndex <= value.length - phrase.length) {
    const index = value.indexOf(phrase, searchIndex);
    if (index === -1) break;
    const before = value[index - 1];
    const after = value[index + phrase.length];
    if (!isWordCharacter(before) && !isWordCharacter(after)) {
      indexes.push(index);
    }
    searchIndex = index + 1;
  }
  return indexes;
}

interface ComparisonIntroducer {
  readonly index: number;
  readonly end: number;
}

function comparisonIntroducers(
  folded: string,
): readonly ComparisonIntroducer[] {
  const introducers: ComparisonIntroducer[] = [];
  for (const phrase of COMPARISON_INTRODUCERS) {
    for (const index of exactPhraseIndexes(folded, phrase)) {
      if (
        introducers.some(
          (existing) => index >= existing.index && index < existing.end,
        )
      ) {
        continue;
      }
      introducers.push({ index, end: index + phrase.length });
    }
  }
  return introducers.sort((a, b) => a.index - b.index);
}

const HEALTHY_POPULATION_TERMS = [
  'subiecti sanatosi',
  'voluntari sanatosi',
  'participanti sanatosi',
] as const;

function hasHealthyPopulation(folded: string): boolean {
  return HEALTHY_POPULATION_TERMS.some((term) => folded.includes(term));
}

function comparisonObjectSegment(folded: string, start: number): string {
  let end = folded.length;
  for (let index = start; index < folded.length; index += 1) {
    const char = folded[index];
    if (
      char === ',' ||
      char === ';' ||
      char === '.' ||
      char === '!' ||
      char === '?' ||
      char === '\n'
    ) {
      end = index;
      break;
    }
  }
  return folded.slice(start, end);
}

function hasNegatedComparisonContext(
  folded: string,
  introducerIndex: number,
): boolean {
  const context = folded.slice(
    Math.max(0, introducerIndex - 30),
    Math.min(folded.length, introducerIndex + 30),
  );
  return [
    'fara comparatie',
    'fara o comparatie',
    'fara nicio comparatie',
    'fara vreo comparatie',
    'non-compar',
  ].some((term) => context.includes(term));
}

function hasHistoricalComparatorValues(segment: string): boolean {
  return ['istoric', 'istorica', 'istorice'].some((term) =>
    hasExactToken(segment, term),
  );
}

function hasHistoricalHealthyComparator(folded: string): boolean {
  for (const introducer of comparisonIntroducers(folded)) {
    if (hasNegatedComparisonContext(folded, introducer.index)) continue;
    const objectStart = skipWhitespace(folded, introducer.end);
    const segment = comparisonObjectSegment(folded, objectStart);
    if (segment.includes('contemporan') || segment.includes('non-compar')) {
      continue;
    }
    if (
      hasHistoricalComparatorValues(segment) &&
      HEALTHY_POPULATION_TERMS.some((term) => segment.includes(term))
    ) {
      return true;
    }
  }
  return false;
}

function hasNegatedClinicalSignificance(folded: string): boolean {
  let searchIndex = 0;
  while (searchIndex < folded.length) {
    const index = folded.indexOf('semnificativ', searchIndex);
    if (index === -1) return false;
    const before = folded.slice(Math.max(0, index - 120), index);
    if (before.includes('nu ')) return true;
    searchIndex = index + 'semnificativ'.length;
  }
  return false;
}

function includesAny(value: string, terms: readonly string[]): boolean {
  return terms.some((term) => value.includes(term));
}

function classifyEvidenceQualifiers(
  text: string,
  entry: RcpCrosswalkEntry,
  status: RcpEvidenceClaimStatus,
  matchedTermCount: number,
): readonly string[] {
  const folded = foldRomanian(collapseWhitespace(text));
  const tags: string[] = [];
  const combinationRegimen =
    includesAny(folded, ['combina', 'regim']) &&
    doseSeriesSpans(folded).length > 0;
  if (combinationRegimen) {
    tags.push('combination-regimen-evidence');
    tags.push('non-isolated-source-attribution');
  }
  if (includesAny(folded, ['doza unica', 'doze unice', 'dozei unice']))
    tags.push('single-dose');
  if (hasExactToken(folded, 'hiv')) tags.push('hiv-population');
  if (hasHealthyPopulation(folded)) tags.push('healthy-population-scope');
  if (hasHistoricalHealthyComparator(folded))
    tags.push('historical-healthy-comparator');
  if (folded.includes('in vitro')) tags.push('in-vitro-evidence');
  if (includesAny(folded, ['monitoriz', 'supraveghere']))
    tags.push('monitoring-required');
  const hasPharmacokineticParameter =
    hasExactToken(folded, 'clearance') ||
    hasExactToken(folded, 'cmax') ||
    hasExactToken(folded, 'tmax') ||
    hasExactToken(folded, 'asc') ||
    folded.includes('expuner');
  const hasDirectionalChange = includesAny(folded, [
    'a crescut',
    'crester',
    'a scazut',
    'scader',
    'redus',
    'intarziat',
    'modific',
  ]);
  if (hasPharmacokineticParameter && hasDirectionalChange) {
    tags.push('directional-pharmacokinetic-effects-described');
  } else if (hasPharmacokineticParameter) {
    tags.push('pharmacokinetic-parameters-described');
  }
  if (includesAny(folded, ['posibil', 'teoretic']))
    tags.push('theoretical-or-potential');
  if (hasNegatedClinicalSignificance(folded))
    tags.push('not-clinically-significant-in-source-scope');
  if (includesAny(folded, ['adulti', 'populatia adulta']))
    tags.push('adult-population-scope');
  if (entry.kind === 'class') tags.push('class-level-no-member-inference');
  if (entry.kind === 'nonmedicinal-context') tags.push('nonmedication-context');
  if (status === 'no-studies') tags.push('not-studied');
  if (status === 'scoped-negative') {
    tags.push('scoped-negative-evidence-not-universal-pair-safety');
    if (matchedTermCount > 1 || hasExactToken(folded, 'intre')) {
      tags.push('multi-substance-negative-evidence-not-pair-safety');
    }
  }
  return uniqueSorted(tags);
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

function compareMatches(a: TermMatch, b: TermMatch): number {
  const sourceOrder = (source: TermMatch['source']) =>
    source === 'heading' ? 0 : 1;
  return (
    sourceOrder(a.source) - sourceOrder(b.source) ||
    a.start - b.start ||
    a.end - b.end ||
    compareText(a.entry.key, b.entry.key) ||
    compareText(a.exactMention, b.exactMention)
  );
}

function dedupeIdenticalMatches(
  matches: readonly TermMatch[],
): readonly TermMatch[] {
  const seen = new Set<string>();
  const result: TermMatch[] = [];
  for (const match of matches) {
    const identity = [
      match.entry.key,
      match.source,
      String(match.start),
      String(match.end),
      match.exactMention,
    ].join('\u0000');
    if (seen.has(identity)) continue;
    seen.add(identity);
    result.push(match);
  }
  return result;
}

function matchesForBodyBlock(
  heading: EvidenceBlock | null,
  block: EvidenceBlock,
  context: CandidateExtractionContext,
): readonly TermMatch[] {
  const headingMatches =
    heading === null
      ? []
      : suppressOverlappingAliases(
          findAliasMatches(heading.text, context.entries, 'heading'),
        );
  const bodyMatches = suppressOverlappingAliases(
    findAliasMatches(block.text, context.entries, 'body'),
  );
  return [
    ...dedupeIdenticalMatches(
      [...headingMatches, ...bodyMatches].filter(
        (match) =>
          !context.documentInput.sourceProductIngredientKeys.includes(
            match.entry.key,
          ),
      ),
    ),
  ].sort(compareMatches);
}

function occurrenceFor(match: TermMatch): RcpEvidenceMentionOccurrence {
  return {
    source: match.source,
    characterStart: match.start,
    characterEnd: match.end,
  };
}

interface AssessedMention {
  readonly match: TermMatch;
  readonly occurrence: RcpEvidenceMentionOccurrence;
  readonly roleAssessment: RcpEvidenceRoleAssessment;
}

function interactingTermFor(match: TermMatch) {
  return {
    exactMention: match.exactMention,
    normalizedMention: exactCaseFold(collapseWhitespace(match.exactMention)),
    label: match.entry.label,
    kind: match.entry.kind,
    authoritySystem: match.entry.authoritySystem,
    authorityIdentifier: match.entry.authorityIdentifier,
  };
}

function buildCandidateForMatch(
  match: TermMatch,
  combinedText: string,
  directionality: RcpEvidenceDirectionality,
  baseStatus: RcpEvidenceClaimStatus,
  locator: RcpEvidenceLocator,
  context: CandidateExtractionContext,
  roleAssessment: RcpEvidenceRoleAssessment,
  evidenceQualifiers: readonly string[],
  directOccurrences: readonly RcpEvidenceMentionOccurrence[],
): RcpEvidenceCandidate {
  const singleSourceIngredient =
    context.documentInput.sourceProductIngredientKeys.length === 1
      ? (context.documentInput.sourceProductIngredientKeys[0] ?? null)
      : null;
  const sourceEntry =
    singleSourceIngredient === null
      ? undefined
      : context.entryByKey.get(singleSourceIngredient);
  const sourceCrosswalkStatus = sourceEntry
    ? effectiveIdentityStatus(sourceEntry)
    : null;
  const targetCrosswalkStatus = effectiveIdentityStatus(match.entry);
  // An exact combination identity does not establish ingredient attribution.
  const combinationSource = sourceEntry?.kind === 'combination';
  const canPair =
    !combinationSource &&
    singleSourceIngredient !== null &&
    sourceEntry !== undefined &&
    sourceCrosswalkStatus !== 'unsupported' &&
    sourceEntry.kind !== 'unresolved' &&
    targetCrosswalkStatus !== 'unsupported' &&
    match.entry.kind !== 'unresolved';
  const status: RcpEvidenceClaimStatus =
    !combinationSource &&
    sourceCrosswalkStatus === 'exact-authority' &&
    targetCrosswalkStatus === 'exact-authority'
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
      occurrenceSource: match.source,
      occurrenceStart: match.start,
      occurrenceEnd: match.end,
      directOccurrenceKeys: directOccurrences.map(
        (occurrence) =>
          `${occurrence.source}:${occurrence.characterStart}:${occurrence.characterEnd}`,
      ),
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
    crosswalkStatus: targetCrosswalkStatus,
    identityReviewRequired:
      sourceCrosswalkStatus !== 'exact-authority' ||
      targetCrosswalkStatus !== 'exact-authority',
    roleAssessment,
    evidenceQualifiers,
    directionality,
    status,
    locator,
    occurrence: occurrenceFor(match),
    directOccurrences,
    interactingTerm: interactingTermFor(match),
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

function exclusionReasonFor(
  roleAssessment: RcpEvidenceRoleAssessment,
): RcpEvidenceExclusionReason {
  return roleAssessment.role === 'background-regimen-component'
    ? 'background-regimen-component-not-counterpart'
    : 'role-uncertain-review-required';
}

function buildExclusionForMatch(
  match: TermMatch,
  combinedText: string,
  locator: RcpEvidenceLocator,
  context: CandidateExtractionContext,
  roleAssessment: RcpEvidenceRoleAssessment,
  evidenceQualifiers: readonly string[],
): RcpEvidenceExclusion {
  const reason = exclusionReasonFor(roleAssessment);
  const exclusionId = `rcp-exclusion-${hashText(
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
      occurrenceSource: match.source,
      occurrenceStart: match.start,
      occurrenceEnd: match.end,
      reason,
    }),
  ).slice(0, 32)}`;
  return {
    exclusionId,
    documentId: context.documentInput.documentId,
    documentReviewIdentity: context.reviewIdentity,
    crosswalkVersion: context.crosswalkVersion,
    interactingIngredientKey: match.entry.key,
    reason,
    roleAssessment,
    evidenceQualifiers,
    locator,
    occurrence: occurrenceFor(match),
    interactingTerm: interactingTermFor(match),
    qualifiersPreservedAs: 'exact-source-block',
    exactExcerpt: combinedText.slice(0, MAX_EXCERPT_CHARACTERS),
    exactExcerptTruncated: combinedText.length > MAX_EXCERPT_CHARACTERS,
    references: context.extraction.references,
    clinicalUseApproved: false,
    automaticallySelected: false,
  };
}

interface BodyBlockExtraction {
  readonly candidates: readonly RcpEvidenceCandidate[];
  readonly exclusions: readonly RcpEvidenceExclusion[];
}

function candidatesForBodyBlock(
  heading: EvidenceBlock | null,
  block: EvidenceBlock,
  paragraphIndex: number,
  context: CandidateExtractionContext,
): BodyBlockExtraction {
  const matches = matchesForBodyBlock(heading, block, context);
  if (matches.length === 0) return { candidates: [], exclusions: [] };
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
  const candidates: RcpEvidenceCandidate[] = [];
  const exclusions: RcpEvidenceExclusion[] = [];
  const byKey = new Map<string, AssessedMention[]>();
  for (const match of matches) {
    const roleBlock =
      match.source === 'heading' && heading !== null ? heading : block;
    const assessed: AssessedMention = {
      match,
      occurrence: occurrenceFor(match),
      roleAssessment: assessMentionRole(roleBlock, match),
    };
    const group = byKey.get(match.entry.key) ?? [];
    group.push(assessed);
    byKey.set(match.entry.key, group);
  }
  const groups = [...byKey.values()].sort((a, b) => {
    const first = a[0];
    const second = b[0];
    if (!first || !second) return 0;
    return compareText(first.match.entry.key, second.match.entry.key);
  });
  for (const group of groups) {
    const first = group[0];
    if (!first) continue;
    const evidenceQualifiers = classifyEvidenceQualifiers(
      combinedText,
      first.match.entry,
      baseStatus,
      byKey.size,
    );
    const direct = group.filter(
      (item) => item.roleAssessment.role === 'direct-counterpart-candidate',
    );
    const excluded = group.filter(
      (item) => item.roleAssessment.role !== 'direct-counterpart-candidate',
    );
    const representative = direct[0];
    if (representative) {
      candidates.push(
        buildCandidateForMatch(
          representative.match,
          combinedText,
          directionality,
          baseStatus,
          locatorBase,
          context,
          representative.roleAssessment,
          evidenceQualifiers,
          direct.map((item) => item.occurrence),
        ),
      );
    }
    for (const item of excluded) {
      exclusions.push(
        buildExclusionForMatch(
          item.match,
          combinedText,
          locatorBase,
          context,
          item.roleAssessment,
          evidenceQualifiers,
        ),
      );
    }
  }
  return { candidates, exclusions };
}

interface SectionExtractionResult {
  readonly candidates: readonly RcpEvidenceCandidate[];
  readonly exclusions: readonly RcpEvidenceExclusion[];
}

function extractSectionCandidates(
  context: CandidateExtractionContext,
): SectionExtractionResult {
  const candidates: RcpEvidenceCandidate[] = [];
  const exclusions: RcpEvidenceExclusion[] = [];
  const blocks = splitBlocks(context.extraction.lines);
  let heading: EvidenceBlock | null = null;
  let paragraphIndex = 0;
  for (const block of blocks) {
    if (isLikelyHeading(block)) {
      heading = block;
      continue;
    }
    paragraphIndex += 1;
    const result = candidatesForBodyBlock(
      heading,
      block,
      paragraphIndex,
      context,
    );
    candidates.push(...result.candidates);
    exclusions.push(...result.exclusions);
  }
  return { candidates, exclusions };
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
  const exclusions: RcpEvidenceExclusion[] = [];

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
    const extracted = extractSectionCandidates({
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
    });
    candidates.push(...extracted.candidates);
    exclusions.push(...extracted.exclusions);
  }

  documents.sort(
    (a, b) =>
      compareText(a.documentId, b.documentId) ||
      compareText(a.reviewIdentity, b.reviewIdentity),
  );
  candidates.sort(compareCandidates);
  exclusions.sort((a, b) => compareText(a.exclusionId, b.exclusionId));
  return {
    registryVersion: 'rcp-evidence-review-v1',
    crosswalk: input.crosswalk,
    gates: input.gates,
    documents,
    candidates,
    exclusions,
    activation: {
      status: 'blocked',
      reasons: activationReasons(input, documents),
    },
  };
}
