# InterMED Governance & Architecture Decision Log

This document is the living index and decision log for architectural, clinical governance, and product decisions in `Mujadarah/InterMED`.

## Relationship to Detailed Technical ADRs

- Detailed technical Architecture Decision Records in [docs/decisions/](decisions/) (`0001`–`0005` and future `NNNN-*.md` files) remain **authoritative** for their detailed technical context, measurements, and verification logs.
- This file consolidates both high-level governance/product decisions and concise summaries of technical ADRs so all 12 autonomous Stitch Loop departments can check approved constraints and pending owner decisions in one place during pre-flight.

## Manual Synchronization Protocol

Synchronization between `docs/DECISIONS.md`, `docs/decisions/NNNN-*.md`, `docs/BACKLOG.md`, GitHub Issues/PRs, and Stitch workspace tasks is **manual and PR-driven**. There is **no** automatic synchronization or native cross-loop enforcement.

- **Status values:**
  - `Approved` — Explicitly approved by the product owner (via merged PR, milestone acceptance record, or documented owner decision).
  - `Proposed` — Drafted in an open PR or governance proposal; not yet binding until approved and merged by the product owner.
  - `Pending Owner Decision` — Requires an explicit product owner choice before downstream implementation or clinical activation may proceed.
- **Updating decisions:** Never silently overwrite a decision's history. Append dated entries to `Decision History` when a decision moves from `Pending Owner Decision` or `Proposed` to `Approved` (or is superseded).

---

## Approved Architectural, Clinical & Product Decisions

### DEC-001: Offline-First PWA Architecture (Native iOS/iPadOS Cancelled)

- **ID:** `DEC-001`
- **Title:** Canonical offline-first React + TypeScript + Vite PWA; native iOS/iPadOS development cancelled
- **Status:** `Approved`
- **Date:** 2026-10-06
- **Rationale:** Delivering InterMED as an installable Progressive Web App with Dexie/IndexedDB and a build-generated native Service Worker enables cross-platform clinician access (iPhone/iPad Safari, Android, Windows, macOS, Linux) without native app-store lock-in or dual codebases.
- **Consequences:**
  - All client work targets `apps/web` (React 19, TypeScript, Vite, Dexie).
  - Native iOS/iPadOS SDKs and build pipelines must never be reintroduced.
  - Domain logic (`@intermed/domain`) remains strictly dependency-free and DOM-free (`packages/README.md`).
  - Failed Service Worker or dataset updates must preserve the prior usable shell/generation.
- **Decision History:**
  - `2026-10-06`: Established in [plan/ARCHITECTURE.md](../plan/ARCHITECTURE.md), [plan/CODEX_BUILD_PLAN.md](../plan/CODEX_BUILD_PLAN.md), and Milestone 2 development acceptance ([docs/MILESTONE_2_EVIDENCE.md](MILESTONE_2_EVIDENCE.md)).

### DEC-002: Zero User Accounts & Local-Only Preferences in Medication MVP

- **ID:** `DEC-002`
- **Title:** No user accounts, no mandatory identity, and zero patient-data collection in Medication MVP
- **Status:** `Approved`
- **Date:** 2026-10-06
- **Rationale:** Clinicians must be able to look up reference medications and keep local favorites/recent searches offline without creating accounts, transmitting search queries, or triggering patient-data compliance scope prematurely.
- **Consequences:**
  - Reading public reference datasets requires no Appwrite Auth session or anonymous login.
  - Favorites, recent searches, and tombstones stay strictly local in browser IndexedDB (`intermed-local`; see [docs/PRIVACY.md](PRIVACY.md)).
  - Zero telemetry, analytics, or query logging to console/servers.
  - Future accounts, cloud sync, or patient longitudinal data require separate privacy, security, encryption, and regulatory approval.
- **Decision History:**
  - `2026-10-06`: Established in [plan/REQUIREMENTS.md](../plan/REQUIREMENTS.md), [SECURITY.md](../SECURITY.md), and [docs/PRIVACY.md](PRIVACY.md).

### DEC-003: Synthetic Data Isolation Until Licensed Clinical Sources Are Approved

- **ID:** `DEC-003`
- **Title:** Strictly isolate synthetic development fixtures; no real clinical datasets without rights & review approval
- **Status:** `Approved`
- **Date:** 2026-10-07
- **Rationale:** Public availability of regulatory data (e.g., ANMDMR Nomenclator, EMA SmPCs) or free end-user checkers does not grant offline redistribution rights, and copying proprietary databases (such as Mediately) is strictly prohibited.
- **Consequences:**
  - Development proceeds using clearly fictional synthetic fixtures marked `not-approved` / `not-reviewed`.
  - Synthetic fixtures must remain excluded from production exports and visually badged as non-clinical development data.
  - Real ANMDMR ingestion/publication and real interaction-provider feeds remain blocked until written rights/license evidence and clinical review approvals are recorded.
- **Decision History:**
  - `2026-10-07`: Codified for M4/M5 in [ADR 0003](decisions/0003-synthetic-importer-boundaries.md), [plan/CLINICAL_SAFETY.md](../plan/CLINICAL_SAFETY.md), and [docs/INTERACTION_SOURCE_ASSESSMENT.md](INTERACTION_SOURCE_ASSESSMENT.md).

### DEC-004: Human-in-the-Loop Clinical Approval & Regulatory Gate

- **ID:** `DEC-004`
- **Title:** Mandatory human product owner approval before merging/activating clinical logic; no LLM clinical authority
- **Status:** `Approved`
- **Date:** 2026-10-12
- **Rationale:** Clinical formulas, interaction logic, severity mappings, and intended-use claims carry patient-safety and EU MDR/IVDR regulatory impact ([docs/REGULATORY_ASSESSMENT_MDR.md](REGULATORY_ASSESSMENT_MDR.md)). Non-commercial/open-source status does not exempt clinical decision-support software from MDR.
- **Consequences:**
  - Agents never auto-merge PRs and never activate unreviewed clinical logic.
  - LLMs cannot invent doses, interactions, contraindications, or citations.
  - Absence of an interaction record is never presented as "safe".
  - Every clinical release requires explicit product owner sign-off, named clinical reviewer metadata, rights records, and regulatory qualification review.
- **Decision History:**
  - `2026-10-06`: Non-negotiable rules set in [plan/CLINICAL_SAFETY.md](../plan/CLINICAL_SAFETY.md) and [plan/CODEX_BUILD_PLAN.md](../plan/CODEX_BUILD_PLAN.md).
  - `2026-10-12`: Preliminary EU MDR/IVDR assessment recorded in [docs/REGULATORY_ASSESSMENT_MDR.md](REGULATORY_ASSESSMENT_MDR.md).

### DEC-007: Appwrite Infrastructure, TablesDB & Environment Isolation Strategy

- **ID:** `DEC-007`
- **Title:** Appwrite TablesDB (`intermed-datasets`) and isolated per-environment projects (`intermed-dev` provisioned; production deferred)
- **Status:** `Approved` (configuration-as-code; `intermed-dev` provisioned; production deferred)
- **Date:** 2026-10-07
- **Rationale:** Isolating development and production into separate Frankfurt/EU Appwrite projects prevents development credentials or synthetic datasets from affecting production, while TablesDB provides queryable versioned publication rows.
- **Consequences:**
  - Authoritative details live in [ADR 0001](decisions/0001-appwrite-database-product.md) and [ADR 0002](decisions/0002-environment-strategy.md).
  - The GitHub Student Pack plan caps the organization at **2 projects** (both currently used by the M2 shell site and `intermed-dev`). Creating `intermed-prod` requires a separate capacity/billing decision (`DEC-014`).
  - No GitHub Actions auto-deploy workflow is authorized; live Appwrite actions require explicit owner approval.
- **Decision History:**
  - `2026-10-06`: Accepted as configuration-as-code in [ADR 0001](decisions/0001-appwrite-database-product.md) and [ADR 0002](decisions/0002-environment-strategy.md).
  - `2026-10-07`: `intermed-dev` provisioned in Frankfurt; production deferred.

### DEC-008: Synthetic-Only Importer Boundaries & Immutable Publication Control

- **ID:** `DEC-008`
- **Title:** Dependency-light port-injected importer core with create-only immutable SHA-256 publication
- **Status:** `Approved` (boundaries; live deployment and source rights pending)
- **Date:** 2026-10-08
- **Rationale:** Keeping `@intermed/importer` pure and port-injected ensures deterministic candidate identity, fail-closed quarantine of malformed/partial snapshots, and safe retry semantics without altering domain contracts.
- **Consequences:**
  - Authoritative details live in [ADR 0003](decisions/0003-synthetic-importer-boundaries.md).
  - Canonical `DatasetVersionId` stays verbatim in sealed bytes/manifests; physical Appwrite row IDs remain separate.
  - `import-anmdmr` Function remains owner-only (`execute: []`).
- **Decision History:**
  - `2026-10-07`: Boundaries accepted and verified offline in [ADR 0003](decisions/0003-synthetic-importer-boundaries.md).
  - `2026-10-08`: Canonical identity architecture correction recorded in [ADR 0003](decisions/0003-synthetic-importer-boundaries.md).

### DEC-009: Public-Shell Precache & Measured Performance Budgets

- **ID:** `DEC-009`
- **Title:** 24-asset / 2 MiB uncompressed precache cap plus measured gzip, search p95, and first-load budgets
- **Status:** `Approved` (local implementation)
- **Date:** 2026-10-20
- **Rationale:** Hard finite caps prevent silent PWA bundle bloat and slow offline startup while allowing lazy route chunks (Calculators, M10 checker) without coupling routes.
- **Consequences:**
  - Authoritative details live in [ADR 0004](decisions/0004-precache-asset-budget.md) and [ADR 0005](decisions/0005-performance-budgets.md).
  - Precache cap: 24 assets / 2,097,152 bytes uncompressed.
  - Per-asset gzip caps (~15% headroom over baseline), 50 ms cached-search p95 (25,000 synthetic products in `fake-indexeddb`), and Chromium cold first-load limits (1,500,000 bytes / 10,000 ms).
  - Raising any budget requires a new recorded baseline and decision update.
- **Decision History:**
  - `2026-10-14`: Precache asset cap raised from 16 to 24 in [ADR 0004](decisions/0004-precache-asset-budget.md).
  - `2026-10-20`: Gzip, search, and first-load budgets accepted in [ADR 0005](decisions/0005-performance-budgets.md) (PR #49).

### DEC-010: M9 Interaction Logic 4.0.0 — Source Identity & Separate Coverage Discrepancy

- **ID:** `DEC-010`
- **Title:** Group interaction sources by `sourceId` (not provider identity) and separate coverage discrepancies from evidence conflicts
- **Status:** `Approved`
- **Date:** 2026-10-20
- **Rationale:** Multiple providers/versions delivering the same underlying clinical source must not be counted as independent corroborating sources, and a source lacking coverage for a pair is not an evidence conflict with a source that reports an interaction.
- **Consequences:**
  - Coverage discrepancies are reported separately (`coverageDiscrepancy`) from severity/evidence disagreements (`evidenceConflict`).
  - Within-source inconsistencies (`withinSourceInconsistencies`) are surfaced explicitly.
  - Downstream UI (including PR #43) must display both neutral notices directly from the domain assessment without recomputing them in presentation code.
- **Decision History:**
  - `2026-10-20`: M9 interaction logic 3.0.0 merged in PR #41 (`4a687a2`); M9 interaction logic 4.0.0 (scenario 5 owner-approved) merged in PR #42 (`add0fba`).

### DEC-011: M11 Renal Calculators (CKD-EPI 2021 & Cockcroft–Gault) Clinical Review Sign-Off

- **ID:** `DEC-011`
- **Title:** Owner clinical review sign-off round 3 for CKD-EPI 2021 and Cockcroft–Gault formulas
- **Status:** `Approved`
- **Date:** 2026-10-20
- **Rationale:** Completes named clinician review for the initial renal estimation formulas in the versioned calculator engine based on [docs/CALCULATOR_SOURCE_ASSESSMENT.md](CALCULATOR_SOURCE_ASSESSMENT.md).
- **Consequences:**
  - CKD-EPI 2021 (race-free creatinine) and Cockcroft–Gault CrCl carry clinically reviewed status in the domain registry.
  - UI presentation must reflect this status consistently without contradictory labels (tracked in `PAR-03`).
  - Does **not** waive EU MDR/IVDR regulatory qualification before public clinical release.
- **Decision History:**
  - `2026-10-12`: Primary-source assessment recorded in [docs/CALCULATOR_SOURCE_ASSESSMENT.md](CALCULATOR_SOURCE_ASSESSMENT.md).
  - `2026-10-20`: Owner sign-off round 3 merged in PR #40 (`855050c`).

---

## Proposed Governance Decisions (This PR)

### DEC-005: Single-Owner Task Governance & 12-Department Coordination Model

- **ID:** `DEC-005`
- **Title:** Adopt single-primary-owner task assignment across all 12 InterMED Stitch Loop departments
- **Status:** `Proposed`
- **Date:** 2026-12-12
- **Rationale:** Running 12 specialized autonomous development departments against one repository risks conflicting edits, duplicate PRs, and eroded clinical safety gates unless every task has one accountable implementation owner and a mandatory pre-flight check.
- **Consequences:**
  - Each backlog item in [docs/BACKLOG.md](BACKLOG.md) names exactly one Responsible Implementation Owner department.
  - Cross-department discoveries are reported rather than edited opportunistically across scopes.
  - Product owner decisions always supersede automated recommendations.
- **Decision History:**
  - `2026-12-12`: Proposed in `AGENTS.md`, `docs/BACKLOG.md`, and `docs/DECISIONS.md` (`GOV-01`), awaiting product owner review and merge.

### DEC-006: Manual, PR-Driven Synchronization Protocol

- **ID:** `DEC-006`
- **Title:** Use an explicit manual, PR-driven synchronization protocol between repo governance docs, GitHub, and Stitch
- **Status:** `Proposed`
- **Date:** 2026-12-12
- **Rationale:** No automated sync bridge or native cross-loop enforcement exists between Stitch workspace tasks and GitHub repository Markdown files. Documenting an honest manual workflow prevents false assumptions of automatic state propagation.
- **Consequences:**
  - Contributors and agents update `docs/BACKLOG.md` and `docs/DECISIONS.md` via PRs when starting, blocking, deciding, or completing work.
  - Pre-flight checks must always inspect live GitHub Issues/PRs and remote branches in addition to Markdown files.
- **Decision History:**
  - `2026-12-12`: Proposed in `AGENTS.md`, `docs/BACKLOG.md`, and `docs/DECISIONS.md` (`GOV-01`), awaiting product owner review and merge.

---

## Pending Owner Decisions

### DEC-012: M10 Multi-Drug Interaction Checker UI Acceptance & Interaction Provider Selection

- **ID:** `DEC-012`
- **Title:** Clinical acceptance of M10 interaction checker UI (PR #43) and selection of a licensed clinical interaction provider
- **Status:** `Pending Owner Decision`
- **Date:** 2026-10-20
- **Rationale:** PR #43 implements the synthetic-only M10 interaction checker UI and remains a Draft per owner instruction not to merge unfinished clinical logic. Separately, [docs/INTERACTION_SOURCE_ASSESSMENT.md](INTERACTION_SOURCE_ASSESSMENT.md) found no candidate yet established as both clinically sufficient for Romania and licensed for public offline device redistribution (recommended evaluation order: DDInter 2.0, Stockley's, DrugBank Clinical).
- **Consequences:**
  - PR #43 stays in Draft until it adopts M9 4.0.0 (`withinSourceInconsistencies`) and passes owner presentation review.
  - Even if PR #43 is eventually merged as a synthetic preview, real clinical interaction checking remains blocked until a provider is selected, licensed for offline distribution, and clinically validated.
- **Decision History:**
  - `2026-10-12`: Provider assessment recorded in [docs/INTERACTION_SOURCE_ASSESSMENT.md](INTERACTION_SOURCE_ASSESSMENT.md) (no provider approved).
  - `2026-10-20`: Draft PR #43 opened; PR #42 merged on `main`; owner acceptance of PR #43 and provider selection remain pending.

### DEC-013: Surgery/ICU Calculator Candidate Selection (PR #54)

- **ID:** `DEC-013`
- **Title:** Select which (if any) surgery/ICU calculator candidates to advance to clinical review and implementation
- **Status:** `Pending Owner Decision`
- **Date:** 2026-10-20
- **Rationale:** PR #54 (`docs/research/CALCULATOR_CANDIDATES_SURGERY_ICU_2026-10.md`) assesses 15 surgery/ICU candidates and ranks a top-5 proposal (RCRI, GCS, Glasgow–Blatchford, AIR/Alvarado, qSOFA) while deferring Caprini, NEWS2, SOFA, APACHE II, ASA-PS, and Padua. No candidate is approved for implementation yet.
- **Consequences:**
  - No code or formula registration for surgery/ICU calculators may start until the product owner selects candidates, confirms rights records, names a clinical reviewer, and approves test fixtures.
  - Two non-blocking factual corrections noted on PR #54 (Wells PE / NICE NG158 alignment and CURB-65 urea/BUN unit conversion) should be resolved before merge.
- **Decision History:**
  - `2026-10-20`: Research-only PR #54 opened; owner selection pending.

### DEC-014: Per-Function Appwrite Platform Rate Limit & Production Project Capacity

- **ID:** `DEC-014`
- **Title:** Decide per-function Appwrite platform rate limits (PR #53) and production project capacity/billing (ADR 0002)
- **Status:** `Pending Owner Decision`
- **Date:** 2026-10-20
- **Rationale:** PR #53 documents existing behavioral bounds on `import-anmdmr` (owner-only execute, idempotent intents, publication lease, timeout, 2 KiB envelope cap) and records whether to add an explicit Appwrite platform rate limit as pending owner decision. Separately, [ADR 0002](decisions/0002-environment-strategy.md) records that the Student Pack 2-project limit is full, blocking `intermed-prod` creation until a capacity/billing choice is made.
- **Consequences:**
  - No live Appwrite settings, rate-limit configs, or paid capacity upgrades are applied by agents.
  - Production deployment and live M5/M12 operational drills remain gated on explicit owner authorization.
- **Decision History:**
  - `2026-10-07`: Student Pack 2-project limit recorded in [ADR 0002](decisions/0002-environment-strategy.md).
  - `2026-10-20`: Per-function rate limit recorded as owner decision pending in PR #53.
