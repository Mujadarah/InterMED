export type SmpcTargetSpanStatus =
  | 'exact'
  | 'missing-target-label'
  | 'ambiguous-target-label'
  | 'missing-smpc-structure'
  | 'unsupported-product-identity'
  | 'structurally-unresolved';

export interface SmpcTargetProductIdentity {
  readonly commercialName: string;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly route: string | null;
  readonly authorizationNumber?: string | null;
}

export interface SmpcTargetSpanInputPage {
  readonly pageNumber: number;
  readonly text: string;
}

export interface SmpcTargetSpanResult {
  readonly status: SmpcTargetSpanStatus;
  readonly startPage: number | null;
  readonly endPage: number | null;
  readonly matchedLabel: string | null;
  readonly candidateCount: number;
  readonly issues: readonly string[];
}

interface MeaningfulLine {
  readonly pageNumber: number;
  readonly text: string;
}

interface SmpcCandidate {
  readonly startPage: number;
  readonly label: string | null;
  readonly complete: boolean;
}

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

function normalizeLabelText(value: string): string {
  return foldRomanian(value)
    .replace(/[\uE000\uE001]/gu, ' ')
    .replace(/(\d),(\d)/gu, '$1\uE000$2')
    .replace(/(\d)\.(\d)/gu, '$1\uE000$2')
    .replace(/(\d)(?=(?:mcg|mg|ml|ui|g)\b)/gu, '$1 ')
    .replace(/\//gu, '\uE001')
    .replace(/[^\p{L}\p{N}\uE000\uE001]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/\uE000/gu, '.')
    .replace(/\uE001/gu, '/')
    .replace(/\s*\/\s*/gu, '/')
    .replace(/\s+/gu, ' ');
}

function tokens(value: string): readonly string[] {
  const normalized = normalizeLabelText(value);
  return normalized.length === 0 ? [] : normalized.split(' ');
}

function containsSequence(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    let matches = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

function canonicalDosageForm(value: string): string | null {
  const normalized = normalizeLabelText(value);
  const forms = new Map<string, string>([
    ['compr film', 'comprimate filmate'],
    ['compr', 'comprimate'],
    ['conc pt sol perfuz', 'concentrat pentru solutie perfuzabila'],
    ['conc pt sol perf', 'concentrat pentru solutie perfuzabila'],
    [
      'concentrat pt solutie perfuzabila',
      'concentrat pentru solutie perfuzabila',
    ],
    ['granule pt susp orala', 'granule pentru suspensie orala'],
    ['gran pt susp orala', 'granule pentru suspensie orala'],
    ['susp orala', 'suspensie orala'],
    ['sol orala', 'solutie orala'],
  ]);
  return forms.get(normalized) ?? null;
}

function supportedDosageForms(): readonly string[] {
  return [
    'concentrat pentru solutie perfuzabila',
    'granule pentru suspensie orala',
    'comprimate filmate',
    'suspensie orala',
    'solutie orala',
    'comprimate',
  ];
}

function normalizedIdentifierText(value: string): string {
  return foldRomanian(value).trim().replace(/\s+/gu, ' ');
}

function nonempty(value: string | null): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function identityIssues(product: SmpcTargetProductIdentity): readonly string[] {
  const issues: string[] = [];
  if (!nonempty(product.commercialName)) issues.push('commercial-name');
  if (!nonempty(product.strength)) issues.push('strength');
  if (!nonempty(product.dosageForm)) issues.push('dosage-form');
  else if (canonicalDosageForm(product.dosageForm) === null)
    issues.push('dosage-form-unsupported');
  return issues;
}

function splitLabelForm(
  normalizedLabel: string,
): { readonly prefix: string; readonly form: string } | null {
  for (const form of supportedDosageForms()) {
    if (!normalizedLabel.endsWith(` ${form}`)) continue;
    return {
      prefix: normalizedLabel.slice(0, -form.length).trim(),
      form,
    };
  }
  return null;
}

function splitPrefixStrength(
  prefix: string,
  normalizedStrength: string,
): string | null {
  const suffix = ` ${normalizedStrength}`;
  if (!prefix.endsWith(suffix)) return null;
  return prefix.slice(0, -normalizedStrength.length).trim();
}

function commercialNameVariants(
  commercialName: string,
  normalizedStrength: string,
): readonly string[] {
  const full = normalizeLabelText(commercialName);
  const variants = [full];
  const suffix = ` ${normalizedStrength}`;
  if (full.endsWith(suffix)) {
    variants.push(full.slice(0, -normalizedStrength.length).trim());
  }
  return [...new Set(variants)];
}

function labelMatchesProduct(
  label: string,
  product: SmpcTargetProductIdentity,
): boolean {
  const normalizedLabel = normalizeLabelText(label);
  const labelForm = splitLabelForm(normalizedLabel);
  if (
    labelForm === null ||
    !nonempty(product.dosageForm) ||
    canonicalDosageForm(product.dosageForm) !== labelForm.form
  )
    return false;
  if (!nonempty(product.strength)) return false;
  const normalizedStrength = normalizeLabelText(product.strength);
  const labelName = splitPrefixStrength(labelForm.prefix, normalizedStrength);
  if (labelName === null || labelName.length === 0) return false;
  const acceptedNames = commercialNameVariants(
    product.commercialName,
    normalizedStrength,
  );
  if (!acceptedNames.includes(labelName)) return false;
  if (
    nonempty(product.route) &&
    !containsSequence(tokens(label), tokens(product.route))
  )
    return false;
  return true;
}

function meaningfulLines(
  pages: readonly SmpcTargetSpanInputPage[],
): readonly MeaningfulLine[] {
  const lines: MeaningfulLine[] = [];
  for (const page of [...pages].sort((a, b) => a.pageNumber - b.pageNumber)) {
    for (const rawLine of page.text.split(/\r?\n/u)) {
      const text = rawLine.trim();
      if (text.length === 0 || /^\d{1,4}$/u.test(text)) continue;
      lines.push({ pageNumber: page.pageNumber, text });
    }
  }
  return lines;
}

function isSmpcNameHeading(value: string): boolean {
  return (
    normalizeLabelText(value) === '1 denumirea comerciala a medicamentului'
  );
}

function isCompositionHeading(value: string): boolean {
  return normalizeLabelText(value).startsWith('2 compozitia calitativa');
}

function isPackagingBoundary(value: string): boolean {
  const normalized = normalizeLabelText(value);
  return (
    normalized === 'anexa iii' ||
    normalized.startsWith('anexa iii ') ||
    normalized === 'a etichetarea' ||
    normalized.startsWith('a etichetarea ') ||
    normalized === 'b prospectul' ||
    normalized.startsWith('b prospectul ') ||
    normalized === 'informatii care trebuie sa apara pe ambalajul secundar' ||
    normalized.startsWith('informatii care trebuie sa apara pe ambalajul ')
  );
}

function findSmpcCandidates(
  lines: readonly MeaningfulLine[],
): readonly SmpcCandidate[] {
  const candidates: SmpcCandidate[] = [];
  let inPackaging = false;
  for (const [index, line] of lines.entries()) {
    if (isPackagingBoundary(line.text)) inPackaging = true;
    if (!isSmpcNameHeading(line.text) || inPackaging) continue;
    const following: MeaningfulLine[] = [];
    for (const candidateLine of lines.slice(index + 1, index + 14)) {
      if (isPackagingBoundary(candidateLine.text)) break;
      if (isSmpcNameHeading(candidateLine.text)) break;
      following.push(candidateLine);
    }
    const labelLine = following[0];
    const compositionNearby = following
      .slice(1)
      .some((followingLine) => isCompositionHeading(followingLine.text));
    candidates.push({
      startPage: line.pageNumber,
      label: labelLine?.text ?? null,
      complete: labelLine !== undefined && compositionNearby,
    });
  }
  return candidates;
}

function unresolved(
  status: Exclude<SmpcTargetSpanStatus, 'exact'>,
  candidateCount: number,
  issues: readonly string[],
): SmpcTargetSpanResult {
  return {
    status,
    startPage: null,
    endPage: null,
    matchedLabel: null,
    candidateCount,
    issues,
  };
}

function targetStartPageIsCleanlyBounded(
  lines: readonly MeaningfulLine[],
  target: SmpcCandidate,
): boolean {
  const firstLine = lines.find((line) => line.pageNumber === target.startPage);
  return firstLine !== undefined && isSmpcNameHeading(firstLine.text);
}

function isIdentifierBoundaryCharacter(char: string): boolean {
  return (
    char.trim().length === 0 ||
    ' .,;:!?()[]{}<>/\\|+-_*"“”’\'`~=\t\r\n'.includes(char)
  );
}

function hasBoundedIdentifier(value: string, identifier: string): boolean {
  let searchIndex = 0;
  while (searchIndex <= value.length - identifier.length) {
    const index = value.indexOf(identifier, searchIndex);
    if (index === -1) return false;
    const before = value[index - 1];
    const after = value[index + identifier.length];
    const boundedBefore =
      before === undefined || isIdentifierBoundaryCharacter(before);
    const boundedAfter =
      after === undefined || isIdentifierBoundaryCharacter(after);
    if (boundedBefore && boundedAfter) return true;
    searchIndex = index + 1;
  }
  return false;
}

function authorizationDemonstratedInSpan(
  orderedPages: readonly SmpcTargetSpanInputPage[],
  product: SmpcTargetProductIdentity,
  startPage: number,
  endPage: number,
): boolean {
  if (!nonempty(product.authorizationNumber ?? null)) return true;
  const expectedAuthorization = normalizedIdentifierText(
    product.authorizationNumber ?? '',
  );
  if (expectedAuthorization.length === 0) return false;
  return orderedPages
    .filter(
      (page) => page.pageNumber >= startPage && page.pageNumber <= endPage,
    )
    .flatMap((page) => page.text.split(/\r?\n/u))
    .some((line) => {
      const foldedLine = foldRomanian(line);
      return (
        /(?:^|[^\p{L}\p{N}])autoriz/u.test(foldedLine) &&
        hasBoundedIdentifier(
          normalizedIdentifierText(line),
          expectedAuthorization,
        )
      );
    });
}

function boundedTargetEndPage(
  orderedPages: readonly SmpcTargetSpanInputPage[],
  candidates: readonly SmpcCandidate[],
  target: SmpcCandidate,
  lines: readonly MeaningfulLine[],
): { readonly endPage: number } | { readonly issue: string } {
  const nextCandidate = [...candidates]
    .sort((a, b) => a.startPage - b.startPage)
    .find((candidate) => candidate.startPage > target.startPage);
  const packagingBoundaryPage = lines.find(
    (line) =>
      line.pageNumber > target.startPage && isPackagingBoundary(line.text),
  )?.pageNumber;
  const lastPage = orderedPages[orderedPages.length - 1]?.pageNumber;
  if (lastPage === undefined) return { issue: 'no-pages' };
  let endPage = lastPage;
  if (nextCandidate) endPage = Math.min(endPage, nextCandidate.startPage - 1);
  if (packagingBoundaryPage !== undefined) {
    endPage = Math.min(endPage, packagingBoundaryPage - 1);
  } else if (!nextCandidate && candidates.length > 1) {
    return { issue: 'last-multi-smpc-target-has-no-packaging-boundary' };
  }
  if (endPage < target.startPage) {
    return { issue: 'target-span-boundary-inversion' };
  }
  return { endPage };
}

export function selectSmpcTargetSpan(
  pages: readonly SmpcTargetSpanInputPage[],
  product: SmpcTargetProductIdentity,
): SmpcTargetSpanResult {
  const supportIssues = identityIssues(product);
  const lines = meaningfulLines(pages);
  const candidates = findSmpcCandidates(lines);
  if (supportIssues.length > 0) {
    return unresolved(
      'unsupported-product-identity',
      candidates.length,
      supportIssues,
    );
  }
  if (candidates.length === 0) {
    return unresolved('missing-smpc-structure', 0, [
      'smpc-label-structure-not-found',
    ]);
  }
  if (candidates.some((candidate) => !candidate.complete)) {
    return unresolved('structurally-unresolved', candidates.length, [
      'incomplete-smpc-start-structure',
    ]);
  }
  const startPages = new Set(
    candidates.map((candidate) => candidate.startPage),
  );
  if (startPages.size !== candidates.length) {
    return unresolved('structurally-unresolved', candidates.length, [
      'multiple-smpc-labels-on-one-page',
    ]);
  }
  const matches = candidates.filter(
    (candidate) =>
      candidate.label !== null && labelMatchesProduct(candidate.label, product),
  );
  if (matches.length === 0) {
    return unresolved('missing-target-label', candidates.length, [
      'no-smpc-label-matches-substantiated-product-identity',
    ]);
  }
  if (matches.length > 1) {
    return unresolved('ambiguous-target-label', candidates.length, [
      'multiple-smpc-labels-match-substantiated-product-identity',
    ]);
  }
  const target = matches[0];
  if (!target || target.label === null) {
    return unresolved('structurally-unresolved', candidates.length, [
      'target-match-indexing-error',
    ]);
  }
  if (
    candidates.length > 1 &&
    !targetStartPageIsCleanlyBounded(lines, target)
  ) {
    return unresolved('structurally-unresolved', candidates.length, [
      'multi-smpc-start-page-is-not-cleanly-bounded',
    ]);
  }
  const orderedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const boundary = boundedTargetEndPage(
    orderedPages,
    candidates,
    target,
    lines,
  );
  if ('issue' in boundary) {
    return unresolved('structurally-unresolved', candidates.length, [
      boundary.issue,
    ]);
  }
  const endPage = boundary.endPage;
  if (
    !authorizationDemonstratedInSpan(
      orderedPages,
      product,
      target.startPage,
      endPage,
    )
  ) {
    return unresolved('structurally-unresolved', candidates.length, [
      'target-authorization-not-demonstrated-in-span',
    ]);
  }
  return {
    status: 'exact',
    startPage: target.startPage,
    endPage,
    matchedLabel: target.label,
    candidateCount: candidates.length,
    issues: [],
  };
}
