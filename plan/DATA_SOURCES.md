# InterMED data-source registry

## Rights are a publication gate

First-party software is Apache-2.0; clinical source data are not automatically covered. A public website, downloadable spreadsheet or official regulatory document is not proof of permission to reproduce, normalize, cache or redistribute it. No Mediately database copying/scraping is permitted.

For each source, document authority, jurisdiction, exact URL/document, upstream identifiers/version/date, retrieval/import date, expected update cadence, import method, attribution, rights evidence and review owner/date. Record separately permission to retrieve, conduct local research, store locally or on a server, transform, translate, display excerpts, redistribute derived datasets, cache offline, distribute PDF/document bodies and use commercially. Unresolved permissions block the affected import/publication; synthetic fixtures may proceed.

## Initial registry (checked 2026-10-01)

| Source | Role/authority | Rights and allowed use | Cadence / method / provenance |
| --- | --- | --- | --- |
| [ANMDMR Nomenclator](https://nomenclator.anm.ro/medicamente) | Canonical initial Romanian regulator catalogue and regulatory links | Public consultation/download exists; redistribution, derivative database and offline rights **unresolved**. The page includes a rights-reserved notice; obtain documented permission/legal assessment before ingestion/publication | Page showed update 30.09.2026; no guaranteed update SLA. Evaluate official Excel export and permitted document/detail endpoints; retain source version/date, raw identifiers, retrieval and checksum |
| ANMDMR-linked RCP/SmPC and prospect/PIL | Official product-specific regulatory references | Linking and any extraction/cache/body distribution require separate rights assessment; do not bundle all PDFs by default | Preserve exact source URL, document type/language/date/version where supplied and last checked |
| [WHO Collaborating Centre ATC/DDD](https://atcddd.fhi.no/atc_ddd_index/) | Classification reference | Assess current terms before importing classifications/DDD content; presence of ATC in the regulator export does not license another database | Preserve source/year/version and code system; check official release policy during selection |
| Interaction provider, not selected | Structured ingredient-level interaction knowledge | Clinical quality, references, coverage and all online/offline/commercial/redistribution rights unresolved; no live licensed dataset required for contributor tests | Assess freshness/versioning, response contract, provenance and updates before selection; use synthetic provider until approved |
| [Danish Medicines Agency professional Interaktionsdatabasen](https://laegemiddelstyrelsen.dk/en/sideeffects/danish-drug-interaction-databases/) | Candidate structured ingredient-level interaction source, **proposed only** | Rights-pending and clinical-review-pending. Public software-supplier and copyright wording supports private local technical assessment with attribution, but offline redistribution, derived databases/crosswalks, Romanian translation, commercial/public use, upstream abstracts/text and expiry/termination rights remain unresolved; see [assessment](../docs/DANISH_INTERACTION_PROVIDER.md) | Professional XML is publicly described as a large active-substance dataset. A maintainer-private production-shaped export was inspected only as aggregate structure; no real content is committed. Current schema authority, exact XSD applicability, lifecycle semantics, update/revocation handling, duplicate-pair interpretation and validation fixtures must be verified before any real import |
| [DrugBank documentation](https://docs.drugbank.com/v1) | Candidate to assess, not a selected supplier | Documentation access does not grant data/API/offline rights. No coverage or severity assumptions | Obtain applicable product/license details; do not hard-code vendor IDs into domain logic |
| Calculator references, per formula | Published validated formula/score sources | Select permitted original references individually; formula/content reuse and intended-use review required | Formula ID/version, population/units, reviewer/date and boundary fixtures |
| Future guidelines/terminologies | Evidence packages; ICD/LOINC/UCUM/SNOMED CT where appropriate | Check each jurisdiction/license/redistribution right; no wholesale copyrighted guideline copying | Organization/version/publication date, section/link, evidence certainty as supplied, last review |

The upstream date is evidence of that page snapshot, not an InterMED dataset release or an assertion that a scheduled importer exists.

## Current scope and candidates for rights review

The private ANMDMR exception covers only the specifically authorized identity generation, account, purpose and validity period. Broader Nomenclator reuse and RCP/prospect reuse remain unresolved. A link or a technical extraction test cannot extend that scope.

### Direct regulatory-document links

A product-specific RCP/SmPC or prospect/PIL open action requires two independent gates: the existing valid, authorized catalogue generation and link-specific documented approval inside that approved data. The approval evidence must identify the exact CIM and complete packaging authorization identifier, original commercial name/strength/form/route, document type, language, version, official URL, product scope, approval reference/scope and validity, verification time and freshness expiry. The app does not infer URLs, use prefix authorization matches, substitute salts/strengths/forms/packs, follow redirects itself, or perform background document fetching.

A generic register or search destination is never an exact product document. Direct-document evidence is limited to conservative, explicitly reviewed official document routes: ANMDMR RCP/PIL PDF paths for the matching document type and EMA product-information PDF paths only with exact multi-product subdocument evidence. Userinfo, query/fragment components, percent-encoding, backslashes, dot normalization, mixed-case hosts, non-HTTPS destinations and generic register paths are unsafe. One official RCP/PIL URL may cover multiple pack authorizations only when inclusion of each exact CIM/full authorization is separately evidenced; sharing a URL is not by itself ambiguity, but inclusion must not be inferred from a common prefix. A combined multi-strength/multi-form product-information family is not an exact RCP or PIL unless the approved evidence explicitly verifies the exact presentation and subdocument scope. Public permission or encouragement to make neutral hyperlinks is not permission to copy, cache, extract or redistribute document bodies. Real links remain disabled until the exact hyperlink rights/scope evidence is reviewed and approved.

Potential no-fee inputs for later assessment include attributed, EMA-managed public SMS substance identities ([EMA legal notice](https://www.ema.europa.eu/en/about-us/about-website/legal-notice)) and Spanish agency CIMA open data ([AEMPS open data](https://sede.aemps.gob.es/datos-abiertos/)). Verify field ownership, applicable terms and attribution for each operation. Product documents and third-party contributions need separate rights review. This assessment grants no permission, legal assurance or clinical approval.

## Source decision record

Every approved source needs:

- Rights evidence URL or written permission/contract reference, scope, expiry/restrictions and attribution requirements.
- Clinical quality and coverage assessment; unresolved fields/ingredients and excluded populations/interaction types.
- Import schema, change detection, source outage behavior, expected refresh/review cadence and removal policy.
- Reviewer/approval state: proposed, rights-pending, clinical-review-pending, approved for specified use, suspended or retired.
- Clear limits: online display may be permitted while offline redistribution is not.

Stop publication on expired permission, unresolved license, unexplained source change, failed validation or missing clinical review. Revoking a source requires a documented handling plan for published bundles/local copies; software rollback cannot erase copies already distributed.

## Contributor datasets

Use original synthetic records and licensed/open fixtures with recorded rights. Never commit real patient records, proprietary provider responses or copied regulatory documents without permission. Mock “known pair” tests are contract fixtures, not a clinical interaction database.

## Source versus clinical truth

Authoritative catalogue status does not imply marketed stock availability, completeness of clinical fields or a licensed interaction database. A missing field remains unavailable. Preserve original source terminology; transformations must be documented and clinically reviewed. AI cannot fill gaps with invented official content.
