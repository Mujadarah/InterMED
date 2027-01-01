# Romanian RCP interaction evidence pilot

This document describes the local-only, operator-triggered Romanian regulatory
evidence review pilot. It does not approve clinical use, redistribution,
translation, commercial use, deployment, or provider activation.

## Scope and hard gates

The pilot ingests a small number of current official Romanian product
information documents into a versioned evidence registry and produces a
private, deterministic human-review export. It is not a licensed interaction
feed, not an AI-generated clinical knowledge base, and not a live interaction
provider.

Every generated row remains a review candidate. The registry has no activation
or clinical-selection API. Rows are never selected automatically, and no record
means neither safety nor absence of an interaction. Clinical use requires the
exact reviewed document version plus documented source rights and Denis's
clinical sign-off. Private local assessment, redistribution, translation,
commercial use, third-party content rights, product-authorization mapping, and
clinical review are enforced as separate fail-closed activation gates.

The existing gated live provider, native app behavior, Appwrite runtime,
release pipeline, permissions, signing, and production clinical behavior are
unchanged.

## Private fictional review exercise for Denis

Use the [repository toolchain](DEVELOPMENT.md) on macOS or Linux. This exercise
rebuilds the existing registry and hashes its canonical review export using
only four bundled fictional documents. It accepts no PDFs, manifests, previous
exports or network sources. Do not enter real names, patient data or source
text. Use a private, local, unsynced folder outside the checkout. Windows
remains unsupported.

From the repository root, start an empty session and open `queue.json` in a
private local editor. Keep the same shell and folder for subsequent commands.

```sh
umask 077
work=$(mktemp -d "$HOME/rcp-review.XXXXXXXX")
work=$(cd "$work" && pwd -P)
node scripts/rcp-review.ts show "$work"
```

1. Find `fictional-a` in `cards`. Check the exact product, CIM, full APP
   (`authorizationNumber`), strength, form, route, version, hash and target span
   in `source`. Compare the §4.5 locator and occurrence with `evidence.exactExcerpt`.
   Inspect qualifiers, direction and role reasons. A draft synthesis cannot
   replace the source. Hold if the excerpt or identity is insufficient.
2. Follow `otherSources` to the separate scoped negative for `fictional-b`.
   Review the uncertain exclusion (`fictional-c`) and the unverified ingredient
   (`fictional-d`) independently. No pair or missing row establishes safety.
3. Copy the chosen card's `token` into one JSON object on standard input.
   The token binds the frozen batch, original candidate or exclusion ID,
   document review identity and crosswalk version. Use a fictional reviewer
   and a specific reason. The command records UTC time.

```sh
node scripts/rcp-review.ts decide "$work" <<'JSON'
{"token":"PASTE_ONE_TOKEN_HERE","outcome":"hold","reviewer":"Reviewer A","reason":"Verify the scope of the fictional claim"}
JSON
```

Reload the file. `faithful` records extraction fidelity only, `reject` a
mismatch and `hold` unresolved questions. All are final for that row in this
exercise. None changes product mapping, role, source rights, clinical approval,
selection or activation. There is no bulk operation.

Run each step separately and reload after each one.

```sh
node scripts/rcp-review.ts advance "$work"  # retrieval clock only
node scripts/rcp-review.ts advance "$work"  # new version and hash for fictional-a
```

The first step preserves decisions and tokens. The second invalidates old
batch tokens. A reviewed A returns for re-review with change reasons and the
old key under `replaced`. Review links are document-level and never infer
equivalent mentions. Unchanged rows retain their outcomes. Inspect `history`
for prior sources and decisions. There is no rollback command.

The owner-only directory (0700) contains a disposable view and numbered,
exclusive-create event files (0600). `show` reconstructs the view and checks
event digests, sequence and exact bindings. After an interrupted write verify
history before retrying. If a lock remains, first confirm no reviewer process
is running. Preserve a damaged folder and start a fresh fictional session.
Never edit events. This local exercise trusts the operator and system clock.
It cannot authenticate reviewers or detect a directory owner rewriting or
removing history. Keep files and excerpts out of Git, logs and CI artifacts.

## Official public source endpoints

The bounded pilot uses only these public official source families:

- ANMDMR nomenclator index: <https://nomenclator.anm.ro/medicamente>
- ANMDMR workbook: <https://nomenclator.anm.ro/files/nomenclator.xlsx>
- EMA download-format page: <https://www.ema.europa.eu/en/about-us/about-website/download-website-data-json-data-format>
- EMA EPAR documents JSON: <https://www.ema.europa.eu/en/documents/report/documents-output-epar_documents_json-report_en.json>
- EMA SPOR SMS public CSV export: <https://spor.ema.europa.eu/web-ui-data-backend/download/csv>
- EMA SMS external-user guidance: <https://www.ema.europa.eu/en/documents/other/sms-guidance-external-users_en.pdf#page=14>
- Official Romanian product-information PDFs linked from those indexes.

Section 4.5 is identified by EMA QRD term `200000029809`. References to
sections 4.2, 4.3, 4.4, and 5.2 are preserved only as source references; they
are not treated as verified interaction claims.

Spain CIMA/AEMPS remains only a possible supplementary evidence source. It is
never authority for a Romanian product and was not needed for the bounded pilot.
Mediately, DrugBank, DDInter, the old French thesaurus, the Danish export, the
pilot ePI API, paywalls, credentials, and agency outreach are outside scope.

## Local operation

Run only from an explicit operator action, with both paths outside the
repository:

```sh
node scripts/rcp-evidence-pilot.ts \
  --manifest /absolute/private/pilot-manifest.json \
  --workdir /absolute/private/pilot-output
```

The CLI intentionally refuses output whose physical path is inside the
repository, including symlinked paths. It also refuses symlinked output targets,
requires private output directories (mode `0700`), and creates output files with
mode `0600` before writing. Because Node's Windows `chmod` emulation does not
establish equivalent ACL privacy, the real-input private pilot fails closed on
Windows before manifest, source, or private-output I/O; run it on macOS or
Linux. Cross-platform lexical path validation and symlink regression coverage
remain platform-independent. It bounds the pilot to at most four documents and
eight remote resources, sequential requests with a configurable delay, a
30-second per-request timeout, a 40 MiB resource limit, and the official
ANMDMR/EMA host allowlist. Credentialed URLs are rejected. Redirects are not
followed implicitly: every redirect destination is validated against the same
host/protocol policy before any redirected request is made, redirect count is
bounded, and HTTPS-to-HTTP redirect downgrades are rejected before the insecure
request. Plain HTTP is accepted only for a legacy official ANMDMR document
URL with an independently trusted expected SHA-256; use the HTTPS form whenever
available. This is not a bulk scraper.

Most remote resources remain limited to 40 MiB. The current EMA SMS CSV has a
separate explicit 64 MiB cap because the authoritative export is larger than a
product-information PDF; exceeding that cap, omitting its exact expected
SHA-256, or using a host outside the explicit ANMDMR/EMA/SPOR allowlist fails
closed. No generic bulk download or unbounded mirroring mode exists.

The manifest is private operator input. It names the crosswalk version, gate
state, exact public source URLs, expected hashes when stable, product lookup
method, and the small set of source-product ingredient keys. The manifest and
outputs must not be committed.

PDF text extraction uses `scripts/rcp-pdf-text.py`, a bounded operator-only
helper around the pre-existing local `pypdf` installation. No package was added
to the repository or release closure. If `pypdf` is unavailable, extraction
fails closed. The helper accepts at most 400 pages, 200,000 characters per
page, and 5,000,000 total characters, rejects encrypted PDFs, verifies that its
output directory is private instead of weakening or broadening permissions, and
creates page JSON privately inside the private workdir with mode `0600` from
creation.

Outputs inside the private workdir are:

- `candidate-review-export.json`: private human-review rows and explicit
  role-based exclusions with exact source excerpts, precise locators, direction
  labels, evidence qualifiers, deterministic draft review wording, provenance,
  and gate state. This file contains real source text and must never be
  committed, attached publicly, logged, or copied into CI/release artifacts.
- `intake-ledger.json` lists each attempted registry document, including
  blocked mappings and zero candidates. Use the blockers and next action for
  private source follow-up only. A zero count says nothing about interaction
  safety. Null means unknown, including counts for duplicate review identities
  that cannot be attributed separately. The identity binds the registry review
  identity, section digest and SHA-256 of the canonical crosswalk. Only recorded
  QRD term IDs are shown. The row identity binds the reported section digest
  (null if its location is unverified). Combination source products remain
  blocked for pairing, even when no candidates are found. Keep this file
  private and outside the review queue.
- `aggregate-summary.json`: aggregate counts, public URLs, hashes, gate state,
  and limitations only.
- `source-cache/` and `extracted-pages/`: private local source and extraction
  cache.

Use a fresh private workdir per run. The pilot checks all three result paths
before source downloads or extraction and again before replacing any result;
an input manifest cannot be a result target. It stages the files privately
and renames the summary last. A target already invalid at the initial check
leaves prior results and cache contents untouched. The three renames are
separate. A crash or I/O failure can leave a mixture of old and new files,
including a previous summary, or temporary files. Discard results from failed
runs and require successful CLI completion before using the set.

The CLI prints only the aggregate summary. It does not print row text, source
excerpts, abstracts, credentials, or clinical findings.

## Identity, mapping, and invalidation semantics

### Versioned ingredient identity evidence

An `exact-authority` crosswalk claim is not self-proving. Every declared label
or alias that can participate in matching must be independently linked to
explicit `identityEvidence` in the same versioned crosswalk. Evidence records
state the exact alias, evidence version, authority system and identifier,
candidate-corroboration state, method, and one or more HTTPS source references
with SHA-256 and optional retrieval time/locator. Supported methods are exact
authority preferred names, exact authority public aliases, official bilingual
parallel text, and official product-composition evidence. Missing, malformed,
unreviewed, conflicting, ambiguous, or incomplete evidence fails closed in the
CLI. Direct registry use also degrades an incompletely proven exact claim to
candidate-unverified rather than silently trusting it.

Term matching is exact Unicode case-insensitive whole-token matching. It does
not strip Romanian diacritics, stem grammatical forms, infer class membership,
split combinations, infer salts, use ATC/strength similarity, or silently
replace a missing term. Declaring an inflected or accented form therefore
requires its own explicit evidence. Keeping a salt-form identifier in
`relatedAuthorityIdentities` is provenance only: it must remain distinct from
the active-moiety authority identifier and never becomes a substitute match.

When EMA SMS is the authority, the pilot requires the pinned official SMS CSV
reference and validates only aggregate identity facts in memory: the authority
identifier must exist as a current valid human-use SMS substance with the SVG
flag set; exact preferred-name evidence must match that substance's preferred
name; exact public-alias evidence must match one of its exact exported names
and must not resolve to multiple valid human SMS identities. Bilingual or
product-composition evidence validates the authority identity and provenance
shape but is not treated as proof of an SMS alias. No SMS row text is emitted.
Candidate-corroborated evidence remains a review input, not clinical approval,
permission to redistribute, or permission to translate.

### Product, document, and section mapping

ANMDMR exact mapping is established only when one workbook row and one official
index row agree on the exact CIM and packaging authorization identifier, the
compared product fields agree, and the official RCP link matches the document
URL. A commercial-name lookup can never establish exact authorization by name:
zero rows are missing, multiple rows are ambiguous, and even one row remains
unresolved unless independently substantiated.

For each EMA document, the EPAR JSON must exactly match the declared product-information
document identifier, EMA product number, and Romanian translation URL. Missing
or failed validation invalidates document provenance and prevents candidates.
That validates the official document reference; it does not by itself establish
a Romanian CIM or packaging authorization.

Official EMA product-information PDFs can contain several SmPC subdocuments for
strengths/forms plus packaging/labelling text that repeats similar headings.
The pipeline must first select one unambiguous target SmPC span. It recognizes
a SmPC start only from the exact section-1 heading, immediately following
product label, and nearby section-2 composition structure; packaging sections
are boundaries, not SmPC starts. The target label must uniquely match the
declared commercial name plus every substantiated strength, pharmaceutical
form, route, and authorization identifier as complete structured values using
conservative normalization. Strength comparison preserves decimal
comma/decimal-point equivalence and concentration denominators rather than
matching fragments; dosage forms are compared as complete canonical forms, the
brand must match its complete boundary rather than a prefix, and an
authorization identifier substantiated by mapping must be demonstrable with an
explicit authorization context and full alphanumeric boundary inside the
bounded target span. Unknown or unsupported form
identity, missing target structure, incomplete SmPC starts (including starts
whose label or composition structure crosses a page), duplicate matching
labels, multiple SmPC starts on one page, inverted boundaries, cross-page
ambiguity, content before a multi-SmPC target heading on its start page, or a
missing terminal packaging boundary for the last multi-SmPC target fail closed.
No first-match, neighbor-section substitution, or guessed range is used.

Section 4.5 extraction runs only inside the selected target span. Genuine
multiple 4.5 headings inside that span produce an explicit ambiguous-section
state. Target-attributed candidates are generated only when the target span,
document provenance, and exact product/authorization mapping are all
demonstrated. Missing, ambiguous, unresolved, or mismatched product mapping
therefore suppresses target-attributed evidence even when a PDF span is
structurally readable.

Every document has a review identity derived from regulator, document type,
language, URL, document version/date, source hash, product mapping identity,
strength/form/route state, source-product ingredient keys, crosswalk scope, and
the selected target-span status/pages/label hash. Changing the source version,
crosswalk version, target span, or product scope changes that identity, so a
prior review cannot be treated as current. Retrieval time, source hash,
crosswalk version, section 4.5, and page/subsection/paragraph locators are part
of the private provenance.

## Candidate and retrieval semantics

The extractor preserves source-labelled directionality only when the source
structure states it deterministically, such as an explicit "effect of X on Y"
subsection. Otherwise direction is unresolved; ordering is never used to infer
direction. Co-administration or mutual context is labelled separately when the
source does so.

Pair keys are unordered and exist only for deterministic retrieval during
review. Reversing the lookup returns the same rows without reversing their
source-labelled direction. Independent source rows are never merged. Positive
and negative/no-study claims for the same pair produce a conflicting pair
status while preserving each source row. Missing coverage, missing or
unreadable sections, no-studies, adult-only scope, scoped negative statements,
conflicts, and unresolved rows remain distinct. A scoped negative is limited to
its stated source scope and is never generalized to safety.

A single source key whose crosswalk kind is `combination` leaves ingredient
attribution unresolved even when its identity evidence is exact. The candidate
retains its source identity, direction and excerpt. It has no pair key or
pair-based review links. The identity review flag continues to describe only
identity evidence. A whole combination mentioned as the counterpart remains
subject to the usual complete-term rules.

Combination, salt, class, and nonmedicinal-context phrases are matched only as
explicit complete crosswalk terms. They are not silently split into components,
and class membership is never inferred. Unsupported identities do not
participate in pair retrieval. Both the source-product ingredient and the
interacting ingredient are checked after evidence validation before a pair or
exact-claim state can be represented; if either side is not exact, the row
remains review-only/unresolved.

A matched term is not automatically a counterpart. Every exact occurrence is
role-assessed before ingredient grouping. Truly identical duplicate matches
(same ingredient, heading/body source, character span, and exact mention) are
deduplicated; distinct uncertain or background occurrences remain separate
exclusions with distinct provenance and identifiers. Repeated direct mentions
inside the same source block are consolidated into one source-row candidate
because they are not independent source rows, but the candidate preserves the
representative occurrence plus every direct occurrence position. Candidate and
exclusion occurrence positions state whether the match was in the subsection
heading or body and the character offsets within that text.

A subsection-heading mention or interaction context in the same sentence can
remain a direct counterpart candidate. A mention is a background regimen
component only when the mention itself is a complete component inside the
bounded slash-separated ingredient list after an explicitly recognized complete
combination/regimen phrase (including the supported Romanian inflected forms
with optional `de`/`cu` connector) and immediately before that list's dose
series; nearby combination wording, a nearby slash, partial keyword stems, or
the direct counterpart's own dose are not sufficient. Such a mention is emitted
only as an explicit exclusion with provenance, not as a candidate; this prevents a
background regimen component from becoming an actionable pair. A mention
without either marker is also excluded as uncertain and review-required. These
exclusions keep the document review identity, crosswalk version, exact excerpt,
locator, term identity, occurrence position, role reason, and non-activation
flags so the omission is auditable rather than silent.

Evidence qualifiers are metadata, not clinical conclusions. They preserve
combination-regimen/non-isolated attribution, single-dose, population,
historical-comparator, in-vitro, pharmacokinetic, monitoring,
nonmedication-context, class-level/no-member-inference, no-study, theoretical,
and scoped-negative constraints where deterministic language supports them.
`healthy-population-scope` is a population qualifier independent of comparison
type. `historical-healthy-comparator` requires an explicit comparison
introducer whose bounded comparator object itself links historical values to
healthy subjects before the clause boundary; merely nearby or merely same-sentence
historical and healthy wording is insufficient. Healthy participants alone,
historical data alone, unrelated placebo/patient comparator objects, and
contemporaneous or non-comparative controls do not receive that comparator
qualifier. Multi-substance or combination-regimen negative evidence is never
generalized to universal pair safety, and a nonmedicinal context never becomes
a medicinal ingredient.

The draft synthesis is deterministic review wording derived only from the
extracted source block and its locator. It is not model memory and is not a
clinical claim.

## Bounded real-input pilot result

The corrected local pilot was executed through `scripts/rcp-evidence-pilot.ts`
against three bounded official Romanian product-information PDFs on
2026-12-25. The final validation run retrieved seven remote resources
sequentially in approximately 29 seconds. The seventh resource was the pinned
official EMA SMS CSV export used only for aggregate exact-identity validation.
No raw label prose or generated real row is reproduced here.

Aggregate results:

| Measure                                                       | Count |
| ------------------------------------------------------------- | ----: |
| Documents processed                                           |     3 |
| Documents with exact target SmPC span selected                |     3 |
| Documents with section 4.5 extracted inside the selected span |     3 |
| Exact ANMDMR product/authorization mappings                   |     1 |
| Ambiguous product/authorization mappings                      |     1 |
| Unresolved product/authorization mappings                     |     1 |
| Invalid-provenance documents                                  |     0 |
| Candidate review rows                                         |     9 |
| Explicit role-exclusion review records                        |     1 |
| Unique unordered review pair keys                             |     9 |
| Conflicting pair keys                                         |     0 |
| Rows with exact-authority ingredient/context identity         |     8 |
| Rows with candidate-unverified ingredient identity            |     1 |
| Rows with reported-interaction-candidate deterministic status |     6 |
| Rows with scoped-negative deterministic status                |     2 |
| Rows with unresolved deterministic status                     |     1 |
| Rows with unresolved directionality                           |     9 |
| Background-regimen exclusions                                 |     1 |

The nine candidate rows came only from the single exact ANMDMR mapping. The
ambiguous EMA/ANMDMR case and the unresolved multi-SmPC case produced zero
target-attributed rows even though their target spans were structurally exact.
Eight candidates had exact identity/context evidence, including a nonmedicinal
context; one class row remained candidate-unverified with no member inference.
One mention inside a dose-qualified background combination regimen was not
emitted as a candidate: it was preserved as an explicit
`background-regimen-component-not-counterpart` exclusion with provenance. These
counts are extraction metadata, not clinical findings, and the eight exact
identities are not eight clinically approved interactions.

EMA SMS validation was aggregate-only: 227,073 CSV rows were read, 73,388
unique authority identifiers were observed, nine exact-authority crosswalk
entries were validated, ten identity-evidence links were validated, and one
related salt-form identity was validated. No SMS row, abstract, raw clinical
record, or content-bearing export was written to the repository.

Observed public source/version/hash evidence:

| Resource                                                                                                                                         | Version/date evidence                          | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------ |
| ANMDMR workbook                                                                                                                                  | workbook copy retrieved during pilot           | `2cfdd0fee742b08aa742e0aba0ae7c5fa4d1ee2916d051319b17b33984b6804f` |
| ANMDMR first index page                                                                                                                          | dynamic HTML copy retrieved during pilot       | `aa939909a725d949c9b698946936fe84a51a9ad5bc6b94560147bb4bffa51e71` |
| EMA EPAR documents JSON                                                                                                                          | index timestamp `2026-12-25T17:51:11Z`         | `3769e711974298d8b079e2db2fc8636685e75199a27820b1d9cd516e5cb8ef09` |
| EMA SMS CSV                                                                                                                                      | CSV retrieval timestamp `2026-12-25T18:13:20Z` | `a44aa559bdc61f8720af02213e942baf78690c554009a644277ada14b4e79c64` |
| [ANMDMR RCP sample PDF](https://www.anm.ro/_/_RCP/RCP_15483_31.05.24.pdf)                                                                        | document date `31.05.24`                       | `143df9c4df4ba6183047eeb92eebbc1e31a98d18bd9b569714d6c22fe8cecf34` |
| [EMA Romanian product-information sample PDF](https://www.ema.europa.eu/ro/documents/product-information/mvasi-epar-product-information_ro.pdf)  | EMA JSON update time `2026-10-08T12:03:00Z`    | `b11e3ffeae89d862627457b97978698a1f019bc24fda8a4ce37c7725481885d2` |
| [EMA Romanian multi-SmPC structural example](https://www.ema.europa.eu/ro/documents/product-information/xarelto-epar-product-information_ro.pdf) | EMA JSON update time `2026-09-22T13:29:00Z`    | `d8bd40e6d322d24b2460a99e93bd418794359a23a184467558a3fcf6923c5fdf` |

Structural target-span validation on the real multi-SmPC example, using only
page/status aggregates and no label text:

| Target identity state                           | SmPC starts detected | Selected SmPC pages | Section 4.5 pages | Result                                                   |
| ----------------------------------------------- | -------------------: | ------------------- | ----------------- | -------------------------------------------------------- |
| Film-coated tablet target used in the pilot     |                    6 | 2-31                | 8-10              | exact span; product mapping unresolved, zero rows        |
| Granules-for-oral-suspension neighboring target |                    6 | 154-181             | 161-163           | exact independent neighbor span in structural validation |

The packaging/labelling boundary beginning after page 182 was excluded. The
first target was never substituted for the second. The corresponding ANMDMR
row's public RCP link was a generic register page rather than this exact EMA
PDF, so no CIM-to-document authorization mapping was claimed or inferred.

The exact ANMDMR case had one exact workbook match and one exact index match
(`1/1`) with agreeing compared fields and RCP link. The other EMA/ANMDMR case
had two same-name workbook rows (`match-count:2`) and one exact EMA document
reference match (`match-count:1`), so CIM/authorization remained ambiguous and
no row was selected. This was a real ambiguity caused by packaging/authorization
rows, not a synthetic defect.

The ANMDMR index page and EPAR JSON are dynamic resources; their bytes can
change between bounded runs without changing the pinned sample PDF or SMS CSV
hashes. A private manifest must be refreshed deliberately and reviewed rather
than silently accepting a changed official index.

## Limitations and unresolved gates

- Ingredient identity evidence is limited to explicitly declared exact terms in
  the private versioned crosswalk. The SMS CSV validation proves only the
  aggregate current-valid-human identifier and exact exported-name facts needed
  by that crosswalk. It does not validate the textual content of linked bilingual
  evidence PDFs, infer grammatical variants, validate class membership, approve
  clinical use, or settle translation/redistribution rights. Identity evidence
  references are review attestations with URLs and hashes; independent audit and
  clinical signoff remain separate.
- ANMDMR pages contain copyright/all-rights-reserved wording. Denis approved
  only the bounded private local technical assessment. Redistribution,
  translation, derived database publication, commercial use, and any upstream
  third-party content rights remain unresolved.
- The ANMDMR HTML index contains dynamic tokens, so whole-page HTML hashes are
  not stable reproducibility identifiers. Stable evidence comes from exact row
  agreement plus the workbook/document hashes and URLs.
- PDF extraction depends on the operator's pre-existing `pypdf`; it is not a
  repository/runtime dependency and the pilot fails closed without it.
- PDF text extraction is layout-sensitive. Exact page/section/subsection
  locators are preserved, but table semantics and visual emphasis are not
  reconstructed. Target-span recognition is deliberately conservative and
  currently supports only explicitly mapped pharmaceutical-form abbreviations;
  unrecognized forms, cross-page starts, duplicate labels, or ambiguous
  structure fail closed rather than guessing.
- Coverage is limited to explicit crosswalk terms in the bounded pilot. Terms
  outside that crosswalk are not inferred, and missing rows are not evidence of
  absence.
- Real candidate rows and source excerpts remain private. CI and release
  artifacts must contain only fictional regression fixtures and aggregate
  evidence.
