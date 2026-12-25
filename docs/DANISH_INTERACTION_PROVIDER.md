# Danish interaction-provider candidate: synthetic adapter and local preflight boundaries

Assessment updated: **2026-12-25**. Decision state: **proposed; rights-pending; clinical-review-pending**. The Danish Medicines Agency professional Interaktionsdatabasen is a candidate for assessment only. It is **not selected, approved, licensed, clinically validated or activated** for InterMED.

## Public evidence checked

Public documentation and copyright checks support further private technical assessment. They do **not** close publication, translation or clinical-use rights.

| Evidence                                                                                                                                                                              | Observed fact                                                                                                                                                                                                                                                                                                          | Limit                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Danish drug interaction databases](https://laegemiddelstyrelsen.dk/en/sideeffects/danish-drug-interaction-databases/)                                                                | The current page says system suppliers can download professional and consumer XML files (65 MB); medicines are organized under active substances; the database is updated regularly. It links 2015 V2/V3 XML/XSD examples and warns that the XML structure may change, with changes to be published on the site.       | The visible V3P examples/specification are dated 2015. The page does not prove that the 2015 appendix-7 schema is still the complete current production contract. The linked V3P “example” XML header reports `text/xml`, 67,351,436 bytes, so it was treated as production-sized data and not fetched in the prior public-only assessment. |
| [Description for systems suppliers, April 2015 (PDF)](https://laegemiddelstyrelsen.dk/en/sideeffects/danish-drug-interaction-databases/~/media/871794143FC94367BC2AEC2893E58B1E.ashx) | 37-page Danish specification. SHA-256 of retrieved copy: `aab6a6b5af80dafd2714497863ea6fbb76de1a299b9faedffe4ff8f60bdfc4d9`. Appendix 7 describes `UDTRAEK` with `NIVEAU2ER`, `STOFFER`, `STOFGRUPPER`, `STOFGRUPPERINGER`, `INTERAKTIONER`, `INTERAKTION_STOFGRUPPER`, `NIVEAU3ER`, references and vocabulary tables. | April 2015 document; current applicability is unverified. It does not supply InterMED’s required record lifecycle semantics.                                                                                                                                                                                                                |
| Public V3P XSD linked from the current page                                                                                                                                           | 19,827 bytes. SHA-256: `ea111778db35005c6a28e101cffb5836570b66636f06d9d25112ed9bb56d88a6`. It requires `UDTRAEK` attributes `navn` and `version`; relevant `NIVEAU3` fields include documentation, clinical-significance and recommendation codes, text, recommendation text, `ID_Stof1` and `ID_Stof2`.               | The file/link names are dated 2015. It is a schema reference, not evidence of rights, coverage or current compatibility. The private aggregate assessment below found one exact root-attribute discrepancy.                                                                                                                                 |
| Release Note 2.7 PDF                                                                                                                                                                  | SHA-256: `acd86f5bdc14cea1676431a4d1fad1511431952f83cb1151d75cbe4ff8a89121`. Dated 11-05-2015 and primarily describes web-service changes.                                                                                                                                                                             | It does not close current XML-schema or offline redistribution questions.                                                                                                                                                                                                                                                                   |
| [Official methodology help](https://www.interaktionsdatabasen.dk/ShowHelp.aspx?Show=1)                                                                                                | The methodology distinguishes a specifically described preparation/combination from possibly relevant interactions elsewhere in the substance groups. It says a missing description means the agency does not know of studies/case reports, or current knowledge may not support conclusions.                          | Absence is not an evaluated negative and must never be presented as safety. Class/group information must not be converted into an exact pair evaluation.                                                                                                                                                                                    |
| [Copyright and logo](https://laegemiddelstyrelsen.dk/en/about/copyright-and-logo/)                                                                                                    | The page permits use and quotation of website/publication content with explicit Danish Medicines Agency attribution; images/illustrations also require prior permission, and logo use is restricted. Together with the software-supplier page, this supports private local technical assessment of the XML export.     | This does not clearly grant Romanian translation, derived databases, public/commercial use, offline redistribution, reproduction of abstracts/source text, or rights in upstream/third-party material. The integration invitation is encouraging but is not a complete licence analysis.                                                    |

## Maintainer-supplied private aggregate assessment

The maintainer privately retrieved a professional V3 export through the documented public web service on **2026-12-25** and removed the raw export after local aggregate inspection. **No raw file, real row, source identifier, abstract, clinical text, credential or patient data is committed here.** The following aggregate observations are assessment evidence, not clinical validation:

- Source timestamp: `2026-12-25 05:31:48`; timezone unspecified.
- Retrieved payload: `93,808,488` bytes, SHA-256 `c6f12b892e48331f8f5a3bf709b0b84ccd937619df3e0dda273a416c6172a0f7`.
- Advertised metadata length: `93,808,508` bytes. The observed difference is exactly 20 bytes and remains unexplained; no cause is assumed.
- Root: `UDTRAEK`, `version="V3"`, `iIncludeBorgerFelter="False"` (professional context).
- A DTD/entity-rejecting Expat parse counted `1,034,578` elements and `165` unique paths.
- The published V3P XSD `ea111778db35005c6a28e101cffb5836570b66636f06d9d25112ed9bb56d88a6` rejected exactly one undeclared root attribute, `iIncludeBorgerFelter`. Removing that attribute only in memory made validation pass. This does **not** make the old schema exact, and real input must not be silently modified.
- Unique identities/counts: `1,645` substance IDs; `3,395` interaction IDs; `3,395` level-2 IDs; `7,625` level-3 IDs; `7,521` unique unordered substance pairs.
- Duplicate unordered substance-pair analysis: `104` duplicate groups, each with two rows; all had different level-2 parents; `56` had reversed source orientation; `39` differed in the documentation/significance/recommendation tuple; `25` differed in recommendation code; `99` differed in text. These may represent distinct context/evidence. They are unresolved pending clinical context, never silently selected or treated as inconsistency/safety evidence.
- In the inspected level-3 rows there were no missing/unknown substance IDs and no missing/unknown level-2/interaction parent IDs.
- Vocabulary resolution: all 4 documentation codes, 6 clinical-significance codes and 7 recommendation codes resolved against their dictionaries.
- References: `14,107` reference records; `11,589` had nonempty abstracts. Real abstracts are excluded from this repository and assessment record.
- `2,683` rows lacked recommendation text.
- No explicit row lifecycle/status field was observed, and directionality cannot be inferred from source order.

## Implemented synthetic adapter boundary

`packages/importer/src/pidb-synthetic-adapter.ts` implements a bounded, offline, zero-dependency parser/adapter foundation in the importer package. It is separate from the iOS UI/application, performs no network, file or external entity I/O, and adds no dependency.

The adapter is deliberately **not** a production PIDB XML importer. It accepts only a labeled synthetic contract:

- root `UDTRAEK` with `navn="INTERMED-SYNTHETIC-PIDB"`;
- contract `version="synthetic-pidb-v3p-reference-fixture-v1"`;
- required fixture-only content-version and UTC validity attributes;
- fixture-only `INTERMED_SYNTHETIC_RECORD_STATUS` because the reviewed schema evidence does not establish the lifecycle status required by InterMED’s domain contract;
- plain-text leaves in the implemented subset; mixed markup, namespaces, DTDs, custom entities and processing instructions beyond the initial XML declaration are rejected or fail closed;
- default bounds of 64 KiB, 4,000 elements and depth 32 for these tiny fixtures.

The fixture/tests use invented ingredient IDs, fake interaction IDs, fake versions and fake nonclinical text. No real drug pair, abstract, URL, production mapping, credential or patient data is included.

## Implemented local-only production-shaped preflight utility

`scripts/pidb-v3-preflight.ts` is a separate local development/validation utility. It is **not** a live interaction provider, application importer, production adapter, validation certification or packaged artifact. It exists so a rights-authorized assessor can inspect an explicitly supplied local XML file before any future approved design.

```text
node scripts/pidb-v3-preflight.ts /absolute/local.xml [--expected-bytes N] [--expected-sha256 HEX]
```

The utility:

- requires an explicit absolute local regular file and performs no network, dependency installation, Appwrite, iOS or package-publication work;
- lexically rejects UNC, device-namespace and network-style input paths before `lstat`/open; mapped drives and operating-system network mounts are not guaranteed detectable from path syntax, so the operator must still verify that the explicit file is local;
- streams the file instead of loading it as a DOM/tree, with default bounds of 128 MiB, 2,000,000 elements, depth 64 and 1 MiB per captured field;
- rejects DTDs, entity declarations, external entities/I/O, non-initial processing instructions, malformed XML, unsupported versions and consumer-context files;
- recognizes only the documented professional root shape: `UDTRAEK`, exact `version="V3"`, nonempty `navn`, exact `iIncludeBorgerFelter="False"`;
- requires matching quote delimiters in the XML declaration and permits only XML whitespace (space, tab, CR or LF) outside the root element;
- supports the observed UTF-8/default and ISO-8859-1 declaration forms used for technical assessment;
- optionally enforces exact byte count and SHA-256 supplied by the operator;
- reports only aggregate structural counts, input hash/bytes/encoding/root metadata, validation issues, identity/join/vocabulary/collision counts and limitations;
- reports blank or absent tracked identities, unexpected direct row shapes in analyzed sections, and nested markup in scalar identity/code leaves as aggregate integrity issues; affected scalar values are treated as missing, while documented mixed/CDATA prose fields remain accepted;
- preserves row order internally only for aggregate collision diagnostics and never emits row content, source identities, abstracts, file path, individual pair keys or medical advice;
- keeps every duplicate unordered pair group conceptually unresolved pending clinical context; it does not discard either row or select a winner;
- compares duplicate-pair text as a collision-safe two-value tuple of XML-decoded `Tekst` and `Rekommandationstekst` after Unicode whitespace trimming at value boundaries; interior whitespace and line endings remain significant, and neither values nor per-record hashes are emitted;
- distinguishes missing recommendation text, unavailable lifecycle semantics, unsupported version/context and legacy-XSD root-attribute mismatch.

The root-attribute issue is reported because the published 2015 XSD rejects `iIncludeBorgerFelter`; the utility does **not** normalize or silently modify input and does not claim that the 2015 XSD is current or exact. Tests use small production-shaped fictional XML plus malformed, oversized, duplicate, dangling-reference, unknown-vocabulary-code and consumer-context negative controls. Fixtures are invented and contain no real interaction content.

## Preserved semantics and intentional exclusions

- Exact substance-pair rows are unordered for evaluation. `ID_Stof1`/`ID_Stof2` XML order is preserved only as audit order; no clinical directionality is inferred because the available documentation does not establish that meaning here.
- Canonical ingredient identity comes only from the explicit, versioned one-to-one test crosswalk. Duplicate source IDs, multiple canonical targets, unknown ingredients, ambiguous mappings and conflicting exact-pair rows fail closed or remain unresolved; no brand, name, class or salt inference is made.
- Class/group rows remain `classEffects`. They can make coverage `class-effect-only-not-exact-evaluation`, but never become an exact evaluated pair.
- Neither the synthetic adapter nor the preflight utility emits `covered-no-record` from absence. An absent exact row is `no-exact-source-record-absence-is-not-evaluation`. Available evidence does not establish a machine-readable explicit evaluated-no-interaction state.
- Source terminology/text is copied only from synthetic fixture fields into the corresponding domain fields. There is no severity normalization, missing-field invention, clinical summarization or translation.
- Unknown documentation, significance, recommendation or lifecycle codes stay unknown. Missing lifecycle/status or provenance makes the row unresolved rather than implicitly current.
- Provider capabilities disclose no formulation/route/context evaluation. Unsupported requested context remains `unsupported-context`.
- The provider descriptor carries the existing rights gate. Unapproved, revoked, expired, stale or otherwise non-permitted states are unavailable. Synthetic permission records in tests are not rights evidence.

## What this does not change

No normal app launch, Release/Beta gate, existing synthetic interaction preview, catalogue path, Appwrite configuration, signing, networking, dependency, CI or clinical behavior changes. The iOS app does not parse this XML and no production-sized XML is parsed on device. There is no live fetching, source promotion or importer publication path. The existing synthetic adapter remains unchanged in behavior.

## Required evidence before any real-source implementation or clinical use

1. Written rights/licence evidence covering retrieval, server storage, transformation, display, derived databases/crosswalks, Romanian translation, redistribution, offline caching, commercial/non-commercial scope, attribution, upstream/third-party content, expiry, termination, deletion/recall and continuity of already distributed copies.
2. Current authoritative schema/version evidence and a change-management contract. The private aggregate evidence is encouraging but does not resolve the exact root-attribute discrepancy in the 2015 XSD or prove a supported current contract.
3. Documented semantics for record lifecycle, withdrawal/supersession/update history, directionality, exact-pair versus class expansion, explicit evaluated-negative states, unknown coverage, formulation/route/context and combinations/salts.
4. Clinical interpretation of duplicate unordered-pair groups and missing recommendation text by an accountable clinical reviewer; no automatic winner or inconsistency/safety conclusion is acceptable.
5. A clinically reviewed, versioned Romanian ingredient crosswalk with measured coverage and explicit unknown/ambiguous states.
6. Rights-cleared clinically reviewed validation fixtures, including exact studied pairs, class-only information, missing records, conflicts, stale/withdrawn/superseded rows and negative controls.
7. Clinical owner review of source vocabulary mapping, evidence display, update cadence, stale-data behavior, outage/revocation handling and Romanian presentation.
8. Regulatory/intended-use review before any public clinical interaction release.

Until those gates close, this work proves only the synthetic adapter contract and a local structural preflight utility. It is not evidence of clinical validity, real provider coverage, schema compatibility or permission to publish Danish data.
