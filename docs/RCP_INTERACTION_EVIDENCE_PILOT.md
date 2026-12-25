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

## Official public source endpoints

The bounded pilot uses only these public official source families:

- ANMDMR nomenclator index: <https://nomenclator.anm.ro/medicamente>
- ANMDMR workbook: <https://nomenclator.anm.ro/files/nomenclator.xlsx>
- EMA download-format page: <https://www.ema.europa.eu/en/about-us/about-website/download-website-data-json-data-format>
- EMA EPAR documents JSON: <https://www.ema.europa.eu/en/documents/report/documents-output-epar_documents_json-report_en.json>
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

The CLI intentionally refuses output inside the repository. It also bounds the
pilot to at most four documents and eight remote resources, sequential requests
with a configurable delay, a 30-second per-request timeout, a 40 MiB resource
limit, and the official ANMDMR/EMA host allowlist. Credentialed URLs are
rejected. This is not a bulk scraper.

The manifest is private operator input. It names the crosswalk version, gate
state, exact public source URLs, expected hashes when stable, product lookup
method, and the small set of source-product ingredient keys. The manifest and
outputs must not be committed.

PDF text extraction uses `scripts/rcp-pdf-text.py`, a bounded operator-only
helper around the pre-existing local `pypdf` installation. No package was added
to the repository or release closure. If `pypdf` is unavailable, extraction
fails closed. The helper accepts at most 300 pages, 200,000 characters per
page, and 5,000,000 total characters, rejects encrypted PDFs, and writes page
JSON only inside the private workdir.

Outputs inside the private workdir are:

- `candidate-review-export.json`: private human-review rows with exact source
  excerpts, precise locators, direction labels, qualifiers preserved as the
  exact source block, deterministic draft review wording, provenance, and gate
  state. This file contains real source text and must never be committed,
  attached publicly, logged, or copied into CI/release artifacts.
- `aggregate-summary.json`: aggregate counts, public URLs, hashes, gate state,
  and limitations only.
- `source-cache/` and `extracted-pages/`: private local source and extraction
  cache.

The CLI prints only the aggregate summary. It does not print row text, source
excerpts, abstracts, credentials, or clinical findings.

## Identity, mapping, and invalidation semantics

ANMDMR exact mapping is established only when one workbook row and one official
index row agree on the exact CIM and packaging authorization identifier, the
compared product fields agree, and the official RCP link matches the document
URL. A commercial-name lookup can never establish exact authorization by name:
zero rows are missing, multiple rows are ambiguous, and even one row remains
unresolved unless independently substantiated.

For the bounded EMA sample, the EPAR JSON must match the declared product-information
document identifier, EMA product number, and Romanian translation URL. That
validates the official document reference; it does not by itself establish a
Romanian CIM or packaging authorization.

Every document has a review identity derived from regulator, document type,
language, URL, document version/date, source hash, product mapping identity,
strength/form/route state, and source-product ingredient keys. Changing the
source hash or version changes that identity, so a prior review cannot be
treated as current. Retrieval time, source hash, crosswalk version, section 4.5,
and page/subsection/paragraph locators are part of the private provenance.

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

Combination, salt, class, and nonmedicinal-context phrases are matched only as
explicit complete crosswalk terms. They are not silently split into components.
Exact ingredient authority requires the crosswalk entry to be marked
`exact-authority`; candidate and unsupported identities remain review-only.
Unsupported identities do not participate in pair retrieval.

The draft synthesis is deterministic review wording derived only from the
extracted source block and its locator. It is not model memory and is not a
clinical claim.

## Bounded real-input pilot result

The local pilot was executed through `scripts/rcp-evidence-pilot.ts` against
two current official Romanian product-information PDFs on 2026-12-25. No raw
label prose or generated real row is reproduced here.

Aggregate results:

| Measure                                                                       | Count |
| ----------------------------------------------------------------------------- | ----: |
| Documents processed                                                           |     2 |
| Documents with section 4.5 extracted                                          |     2 |
| Exact ANMDMR product/authorization mappings                                   |     1 |
| Ambiguous product/authorization mappings                                      |     1 |
| Candidate review rows                                                         |    31 |
| Unique unordered review pair keys                                             |    26 |
| Conflicting pair keys                                                         |     0 |
| Rows with candidate-unverified ingredient identity                            |    31 |
| Rows with unresolved evidence status because exact ingredient proof is absent |    31 |

Directionality counts were 8 interacting-affects-source-product, 7
source-product-affects-interacting, 2 co-administration-or-mutual, and 14
unresolved. These counts are extraction metadata, not clinical findings.

Observed public source/version/hash evidence:

| Resource                                                                                                                                        | Version/date evidence                       | SHA-256                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------ |
| ANMDMR workbook                                                                                                                                 | workbook copy retrieved during pilot        | `2cfdd0fee742b08aa742e0aba0ae7c5fa4d1ee2916d051319b17b33984b6804f` |
| ANMDMR first index page                                                                                                                         | dynamic HTML copy retrieved during pilot    | `61ee07e68973d0687a2da50bc820802e478ec7e2a5f8b752b0b3deeed6a39137` |
| EMA EPAR documents JSON                                                                                                                         | index timestamp `2026-12-25T05:51:14Z`      | `e3a9545e748d29873954572b98309f2d73eaaf220403d9a9f00d84629c93e54b` |
| [ANMDMR RCP sample PDF](http://www.anm.ro/_/_RCP/RCP_15483_31.05.24.pdf)                                                                        | document date `31.05.24`                    | `143df9c4df4ba6183047eeb92eebbc1e31a98d18bd9b569714d6c22fe8cecf34` |
| [EMA Romanian product-information sample PDF](https://www.ema.europa.eu/ro/documents/product-information/mvasi-epar-product-information_ro.pdf) | EMA JSON update time `2026-10-08T12:03:00Z` | `b11e3ffeae89d862627457b97978698a1f019bc24fda8a4ce37c7725481885d2` |

The exact ANMDMR case had one exact workbook match and one exact index match
(`1/1`) with agreeing compared fields and RCP link. The EMA/ANMDMR case had two
same-name workbook rows (`match-count:2`) and one exact EMA document reference
match (`match-count:1`), so CIM/authorization remained ambiguous and no row was
selected. This was a real ambiguity caused by packaging/authorization rows, not
a synthetic defect.

## Limitations and unresolved gates

- Ingredient identity is unresolved. Anonymous reads of the SPOR SMS web API
  endpoints tested during assessment returned HTTP 401, and credentials are
  forbidden. No EMA SMS exact ingredient identifier was therefore claimed. All
  real pilot rows are `candidate-unverified` and `unresolved` pending a
  documented exact-ingredient crosswalk.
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
  reconstructed.
- Coverage is limited to explicit crosswalk terms in the bounded pilot. Terms
  outside that crosswalk are not inferred, and missing rows are not evidence of
  absence.
- Real candidate rows and source excerpts remain private. CI and release
  artifacts must contain only fictional regression fixtures and aggregate
  evidence.
