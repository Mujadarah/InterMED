# InterMED Unified Development Backlog

This document is the unified cross-department backlog for `Mujadarah/InterMED`, coordinating active work across all 12 InterMED Stitch Loop departments.

## Relationship to Existing Plans

- [plan/CODEX_BUILD_PLAN.md](../plan/CODEX_BUILD_PLAN.md) remains the **authoritative** specification for sequential milestone ordering, release interpretation, and milestone acceptance gates.
- [docs/DECISIONS.md](DECISIONS.md) and [docs/decisions/](decisions/) record approved constraints and pending owner decisions that bound backlog execution.
- [AGENTS.md](../AGENTS.md) defines operational rules, quality gates, and the 12-department single-owner coordination protocol.

### Current Milestone Baseline (`main` as of 2026-12-12)

- **Merged on `main` (development/synthetic scope unless explicitly noted):** M1–M9 (including M9 interaction logic 3.0.0 & 4.0.0 in PRs #41–#42), M11a/b calculator engine & owner clinical review round 3 for CKD-EPI 2021 / Cockcroft–Gault (PR #40), M12 diagnostics & privacy, M12 performance budgets (PR #49), M12 automated accessibility/responsive audit (PR #48), M12 security response headers as code (PR #51), M12 supply-chain/sanitization/secret guards (PR #52), and Mediately (Romania) product analysis (PR #46).
- **Open feature/evidence PRs:** PR #43 (Draft — M10 synthetic interaction checker UI), PR #53 (M12 Function authz denial matrix & rate-limit evidence), PR #54 (Surgery/ICU calculator candidates primary-source assessment).
- **Open dependency PRs:** Multiple Dependabot PRs targeting GitHub Actions and npm/yarn dependencies (see `DEP-01`).
- **Clinical release status:** **Not validated for clinical use.** Real-source rights (ANMDMR, interaction provider), EU MDR conformity route, physical-device matrix, and live production capacity remain open release gates.

## Manual Synchronization Protocol

Synchronization between `docs/BACKLOG.md`, `docs/DECISIONS.md`, GitHub Issues/PRs, and Stitch workspace tasks is **manual and PR-driven**. There is **no** automatic sync or native cross-loop enforcement.

- Before starting work, inspect open GitHub Issues/PRs, active branches, this file, and [docs/DECISIONS.md](DECISIONS.md).
- Each item has **one** Responsible Implementation Owner department. Other departments contribute via review or cross-department issue reporting.
- Update item status and PR/issue links via PR when starting, blocking, or completing work.

---

## 1. Repository Governance & Open PR Workstreams

### GOV-01: Repository Governance Triad (`AGENTS.md`, `docs/BACKLOG.md`, `docs/DECISIONS.md`)

- **Task ID / Title:** `GOV-01` — Establish `AGENTS.md`, `docs/BACKLOG.md`, and `docs/DECISIONS.md` for 12-department coordination
- **Originating Department:** InterMED Product Factory
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** Medium — codifies clinical safety guardrails, human-in-the-loop approval gates, and synthetic data isolation across all autonomous loops
- **Priority & Value:** P0 / High — eliminates cross-department conflicts and establishes shared operational ground truth
- **Dependencies & Affected Components:** `AGENTS.md`, `docs/BACKLOG.md`, `docs/DECISIONS.md`; cross-references `plan/CODEX_BUILD_PLAN.md`, `plan/CLINICAL_SAFETY.md`, `docs/DEVELOPMENT.md`, `docs/decisions/0001`–`0005`
- **Acceptance Criteria:** All 12 departments mapped; single-owner and manual sync protocols documented without claiming automatic enforcement; existing authoritative docs preserved and cross-referenced; verified local CI commands accurate
- **Validation / Testing Requirements:** Prettier formatting check, link verification, `tests/repository-path-hygiene.test.ts`, `tests/secret-hygiene.test.ts`
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, InterMED — Security & Privacy, Strengthen CI/CD Best Practices
- **Implementation / Approval Status:** In Progress — PR open for product owner review (do not auto-merge)

### PR-43: M10 Multi-Drug Interaction Checker UI (Synthetic; Draft)

- **Task ID / Title:** `PR-43` — M10 multi-drug interaction checker UI (synthetic-only, pending clinical acceptance)
- **Originating Department:** InterMED Product Factory
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** High — clinician-facing interaction evaluation UI; must enforce neutral coverage/conflict notices, source identity (`sourceId`), exact `logicVersion`, and no "safe" verdict
- **Priority & Value:** P0 / High — completes core medication/interaction UI on synthetic data prior to clinical provider selection
- **Dependencies & Affected Components:** Open Draft PR #43 (`claude/m10-checker-wip`); PR #42 (`M9: interaction logic 4.0.0`) is now merged on `main`, so PR #43 must rebase/adopt `withinSourceInconsistencies`; affects `apps/web`, `packages/domain`, `scripts/check-boundaries.mjs`, `scripts/scan-dist-secrets.mjs`; blocked on `DEC-012`
- **Acceptance Criteria:** Adopts `withinSourceInconsistencies` from M9 4.0.0; preserves synthetic-only isolation and clinical-preview banners; passes owner review of presentation; separate licensed dataset/rights gate remains enforced before clinical use
- **Validation / Testing Requirements:** Full `npm run check` (unit, AST boundaries, dist secret scan, Playwright E2E/offline deep link)
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, InterMED — UX & Accessibility, InterMED — Security & Privacy
- **Implementation / Approval Status:** Open Draft PR #43 — **Blocked / Pending Owner Decision (`DEC-012`)**; do not merge unfinished clinical logic

### PR-53: M12 Function Authorization Denial Matrix, Permission Assertions & Rate-Limit Evidence

- **Task ID / Title:** `PR-53` — M12 Function authorization denial matrix, permission assertions, and rate-limit evidence
- **Originating Department:** InterMED — Security & Privacy
- **Responsible Implementation Owner:** InterMED — Security & Privacy
- **Clinical Relevance & Risk:** Low (direct) / High (integrity) — protects dataset ingestion/publication pipeline from unauthorized execution or tampering
- **Priority & Value:** P1 / High — closes M12 Function authorization and permission-denial evidence gates
- **Dependencies & Affected Components:** Open PR #53 (`claude/m12-function-authz`); `docs/evidence/m12-function-authz-2026-10-20/README.md`, `tests/importer/handler-denials.test.ts`, `tests/appwrite-config-permissions.test.ts`; per-function platform rate limit tracked in `DEC-014`
- **Acceptance Criteria:** All 17 refusal/recovery paths mapped and tested; anonymous/`users` write/execute denials asserted; rate-limit decision recorded as owner decision pending without altering live Appwrite settings
- **Validation / Testing Requirements:** Full `npm run check` on CI (Ubuntu & Windows)
- **Required Review Departments:** Harden Application Security, Strengthen CI/CD Best Practices
- **Implementation / Approval Status:** Open PR #53 — Ready for owner review (tests & evidence only; per-function rate limit pending `DEC-014`)

### PR-54: Surgery/ICU Calculator Candidates — Primary-Source Assessment

- **Task ID / Title:** `PR-54` — Research assessment of 15 surgery/ICU calculator candidates (owner to choose)
- **Originating Department:** InterMED — Clinical Accuracy & Safety
- **Responsible Implementation Owner:** InterMED — Clinical Accuracy & Safety
- **Clinical Relevance & Risk:** High — primary-source clinical evidence, rights status, subjectivity, and MDR qualification notes for candidate scores (ranked proposal: RCRI, GCS, Glasgow–Blatchford, AIR/Alvarado, qSOFA)
- **Priority & Value:** P1 / High — informs next M11 calculator expansion from Mediately analysis recommendation 3
- **Dependencies & Affected Components:** Open PR #54 (`claude/calc-candidates`); `docs/research/CALCULATOR_CANDIDATES_SURGERY_ICU_2026-10.md`; cross-references `docs/CALCULATOR_SOURCE_ASSESSMENT.md`; linked to `DEC-013`
- **Acceptance Criteria:** Address non-blocking factual corrections identified in PR review (Wells PE / NICE NG158 alignment with `CALCULATOR_SOURCE_ASSESSMENT.md`, and explicit CURB-65 urea 7 mmol/L ≈ 19.6 mg/dL BUN conversion rather than "ten-fold"); research-only, no code or unapproved formula activation
- **Validation / Testing Requirements:** Documentation consistency, primary-source citation/conversion verification, Prettier & path hygiene checks
- **Required Review Departments:** InterMED Product Factory, Achieve Competitor Parity
- **Implementation / Approval Status:** Open PR #54 — **Pending factual review fixes & Owner Decision (`DEC-013`)**

### DEP-01: Open Dependabot PRs & Pinned Toolchain Hygiene

- **Task ID / Title:** `DEP-01` — Triage and reconcile open Dependabot PRs (GitHub Actions and npm/yarn)
- **Originating Department:** InterMED — Security & Privacy
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Low — build/tooling/dependency maintenance; must preserve reproducible builds and accessible lint peer compatibility
- **Priority & Value:** P2 / Medium — keeps dependencies current and free of known vulnerabilities without breaking pinned toolchains
- **Dependencies & Affected Components:** Open Dependabot branches (`actions/checkout`, `actions/setup-node`, `actions/dependency-review-action`, `vite`, `zod`, `react-router`, `eslint`, `@eslint/js`, `@types/node`, `undici`, `cross-spawn`, grouped minor/patch); note `docs/DEVELOPMENT.md` peer constraints (ESLint 9.39.5 required by `eslint-plugin-jsx-a11y`, TypeScript 5.9.3 for `typescript-eslint`)
- **Acceptance Criteria:** Security/patch updates merged with full green CI; incompatible major bumps (e.g., ESLint 10, React Router 8, `@types/node` 26) explicitly deferred or upgraded with full peer/test verification
- **Validation / Testing Requirements:** Full `npm run check` + `dependency-review` CI job
- **Required Review Departments:** InterMED — Security & Privacy, Improve Code Health
- **Implementation / Approval Status:** Backlog — Open Dependabot PRs pending triage

---

## 2. Clinical & Product Parity Gaps

### PAR-01: Dataset Download & Recovery Flow (User-Facing)

- **Task ID / Title:** `PAR-01` — User-facing dataset download, update progress, and recovery flow
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** High — clinicians must be able to download, verify, and recover offline reference datasets without losing prior usable data
- **Priority & Value:** P1 / High — bridges `@intermed/local-store` pipeline to clinician-usable offline operation once a licensed dataset source is approved
- **Dependencies & Affected Components:** `apps/web/src/Bootstrap.tsx`, `apps/web/src/presentation/`, `packages/local-store`, `packages/data-access`; respects `docs/PRIVACY.md` and `DEC-003` (remains synthetic/mock-gated until licensed dataset rights are approved)
- **Acceptance Criteria:** Explicit download/check/retry/rollback UI states; failed downloads preserve active generation; honest offline/storage-restricted messaging; synthetic data remains clearly badged
- **Validation / Testing Requirements:** Unit tests with `fake-indexeddb`, Playwright offline/failure/recovery specs, `npm run check`
- **Required Review Departments:** InterMED — Performance & Offline Reliability, InterMED — UX & Accessibility, InterMED — Security & Privacy
- **Implementation / Approval Status:** Backlog — Proposed (real-dataset activation gated on `DEC-003`)

### PAR-02: Romanian Localization & Diacritics Support

- **Task ID / Title:** `PAR-02` — Romanian UI localization, diacritics normalization, and clinical terminology review
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED — UX & Accessibility
- **Clinical Relevance & Risk:** High — Romanian clinical labels, safety banners, and disclaimer wording must preserve exact clinical/legal meaning without machine-translation drift
- **Priority & Value:** P1 / High — primary target audience is Romanian clinicians
- **Dependencies & Affected Components:** `apps/web/src/presentation/`, `packages/domain` (diacritics/cedilla normalization), `docs/research/MEDIATELY_ANALYSIS_2026-10.md`
- **Acceptance Criteria:** Consistent Romanian UI copy with proper `ă, â, î, ș, ț` diacritics; diacritic-insensitive search preserved; all clinical/safety notices clinically reviewed before release
- **Validation / Testing Requirements:** Unit tests for Romanian diacritics/legacy cedilla handling, Playwright viewport/text-wrap checks, clinical copy review
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, Maintain Product Excellence
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-03: Resolve Contradictory Clinical Review Labels on Renal Calculators

- **Task ID / Title:** `PAR-03` — Reconcile contradictory clinical review status labels on CKD-EPI 2021 and Cockcroft–Gault calculators
- **Originating Department:** InterMED — Clinical Accuracy & Safety
- **Responsible Implementation Owner:** InterMED — Clinical Accuracy & Safety
- **Clinical Relevance & Risk:** High — displaying conflicting "unreviewed" vs. "clinically reviewed" labels undermines clinician trust and violates provenance clarity
- **Priority & Value:** P0 / High — quick, high-impact clinical accuracy fix following PR #40 owner sign-off round 3
- **Dependencies & Affected Components:** `packages/domain/src/calculators/`, `apps/web/src/presentation/` (calculator UI), PR #40 (`855050c`)
- **Acceptance Criteria:** Single consistent review-status presentation matching the owner's recorded sign-off in `FormulaReviewStatus`; unreviewed formulas remain unambiguously marked unreviewed; non-clinical development disclaimer remains intact where required
- **Validation / Testing Requirements:** Vitest domain & UI component assertions verifying exact review metadata rendering; `npm run check`
- **Required Review Departments:** InterMED Product Factory, InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Ready for implementation (owner sign-off required before merge)

### PAR-04: Comma-Decimal Numeric Inputs on Calculators

- **Task ID / Title:** `PAR-04` — Support Romanian/European comma-decimal (`1,5`) numeric input on clinical calculators
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED — UX & Accessibility
- **Clinical Relevance & Risk:** High — misparsing a comma-decimal (e.g., `1,2` creatinine as `12` or silently dropping digits) is a patient-safety hazard; parsing must be strict and unambiguous
- **Priority & Value:** P1 / High — essential for Romanian iPhone/iPad Safari and desktop clinicians
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (calculator form inputs), `packages/domain/src/calculators/` (if shared strict parser helper is needed)
- **Acceptance Criteria:** Unambiguous decimal comma and decimal point accepted (`inputMode="decimal"`); ambiguous strings (e.g., mixed `,` and `.` or thousands separators) explicitly rejected with accessible validation error; zero silent truncation or coercion
- **Validation / Testing Requirements:** Unit tests covering valid/invalid/ambiguous comma/dot/whitespace inputs; Playwright WebKit mobile keyboard/input tests
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, Ensure Web Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-05: CIM Code Search

- **Task ID / Title:** `PAR-05` — Support searching Romanian medications by CIM (ANMDMR) product code
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** Medium — improves exact product disambiguation in Romanian clinical workflows without altering clinical facts
- **Priority & Value:** P2 / Medium — parity with Romanian medication workflows (`docs/research/MEDIATELY_ANALYSIS_2026-10.md`)
- **Dependencies & Affected Components:** `packages/domain`, `packages/local-store`, `apps/web/src/application/medication-search.ts`, `apps/web/src/presentation/MedicationSearchPage.tsx`
- **Acceptance Criteria:** Exact and prefix CIM code matches rank deterministically alongside commercial name, DCI, ATC, and manufacturer; synthetic fixtures cover CIM search; search p95 stays within ADR 0005 budget (≤ 50 ms)
- **Validation / Testing Requirements:** Vitest search ranking and performance budget tests, Playwright search spec
- **Required Review Departments:** InterMED — Performance & Offline Reliability, InterMED — Clinical Accuracy & Safety
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-06: ATC Classification Browse & Links

- **Task ID / Title:** `PAR-06` — Enable browsing and cross-linking medications by ATC code
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** Medium — must preserve WHO ATC classification caveats (ATC is a classification, not a unique active-ingredient key; see `docs/INTERACTION_SOURCE_ASSESSMENT.md`)
- **Priority & Value:** P2 / Medium — speeds up therapeutic-class lookup offline
- **Dependencies & Affected Components:** `apps/web/src/presentation/MedicationDetailPage.tsx`, `apps/web/src/presentation/MedicationSearchPage.tsx`, `packages/local-store`
- **Acceptance Criteria:** Clicking an ATC code on a detail page filters/navigates to matching local products offline; clear indication when ATC data is missing; respects precache/performance budgets
- **Validation / Testing Requirements:** Vitest & Playwright offline navigation and keyboard accessibility tests
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-07: Calculator Formula Display & Print Support

- **Task ID / Title:** `PAR-07` — Display transparent mathematical equations and print-friendly output for calculators
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** Maintain Product Excellence
- **Clinical Relevance & Risk:** Medium — printed/displayed formulas must match the exact pinned `FormulaDefinition` version, units, limitations, and primary reference with zero drift
- **Priority & Value:** P2 / Medium — increases clinician trust and bedside verifiability
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (calculator page & print CSS), `packages/domain/src/calculators/`
- **Acceptance Criteria:** Formula equation, pinned version, primary reference, units, and population limitations visible on screen and preserved in `@media print`; no patient-identifying fields added
- **Validation / Testing Requirements:** Component unit tests verifying formula/version/limitation visibility; print stylesheet snapshot/layout check
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, Ensure Web Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-08: Favorites Import Recovery

- **Task ID / Title:** `PAR-08` — Local favorites import and recovery workflow (complementing existing export)
- **Originating Department:** Achieve Competitor Parity
- **Responsible Implementation Owner:** InterMED Product Factory
- **Clinical Relevance & Risk:** Low — local clinician preferences only; must never silently remap removed/renamed drugs or import untrusted payloads without strict validation
- **Priority & Value:** P2 / Medium — protects clinician bookmarks across device/browser storage eviction without requiring cloud accounts
- **Dependencies & Affected Components:** `packages/local-store/src/preferences.ts`, `apps/web/src/application/preferences.ts`, `apps/web/src/presentation/`, `docs/PRIVACY.md`
- **Acceptance Criteria:** Strict Zod validation of imported JSON; bounded size/entry limits; merge/conflict handling preserves existing favorites and tombstones; never writes sensitive content to logs
- **Validation / Testing Requirements:** Vitest positive/malformed/oversized import tests, Playwright offline round-trip export→clear→import test
- **Required Review Departments:** InterMED — Security & Privacy, InterMED — Performance & Offline Reliability
- **Implementation / Approval Status:** Backlog — Proposed

### PAR-09: Unified Home Search Entry Point

- **Task ID / Title:** `PAR-09` — Provide immediate unified search entry on the home view
- **Originating Department:** Maintain Product Excellence
- **Responsible Implementation Owner:** Maintain Product Excellence
- **Clinical Relevance & Risk:** Low — navigation/discovery UX improvement; must preserve clear development/non-clinical status banners
- **Priority & Value:** P1 / High — reduces taps to first clinical lookup on mobile and desktop
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (home/overview and search routes), `tests/browser/` (first-load budget in ADR 0005)
- **Acceptance Criteria:** Clinician can initiate medication/calculator discovery directly from `/` without extra navigation hops; first-load byte/time budgets (`ADR 0005`) and mobile fold ergonomics preserved
- **Validation / Testing Requirements:** Playwright Chromium/WebKit desktop & mobile specs, keyboard focus and first-load performance budget test
- **Required Review Departments:** InterMED — UX & Accessibility, InterMED — Performance & Offline Reliability
- **Implementation / Approval Status:** Backlog — Proposed

---

## 3. UX & Accessibility (WCAG 2.2 AA)

### A11Y-01: Confirmation Modal Focus Trap & Focus Rings

- **Task ID / Title:** `A11Y-01` — Enforce keyboard focus trap, Escape dismissal, focus restoration, and visible focus rings on confirmation modals
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** Low — prevents accidental destructive actions (e.g., clearing local data) and satisfies WCAG 2.2 AA (2.1.1, 2.4.3, 2.4.7, 2.4.11)
- **Priority & Value:** P1 / High — core keyboard and screen-reader usability barrier
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (modal/dialog components and CSS)
- **Acceptance Criteria:** Focus moves into modal on open, cycles strictly inside modal via Tab/Shift+Tab, closes on Escape, restores focus to trigger on close, and maintains ≥ 3:1 focus ring contrast
- **Validation / Testing Requirements:** Testing Library keyboard interaction tests + Playwright Chromium/WebKit focus-trap and contrast verification
- **Required Review Departments:** InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### A11Y-02: Unique Descriptive Route Page Titles

- **Task ID / Title:** `A11Y-02` — Set unique, descriptive `document.title` values on every route
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** Low — WCAG 2.2 AA (2.4.2 Page Titled) for screen-reader orientation across routes
- **Priority & Value:** P1 / Medium — low-effort, high-compliance improvement
- **Dependencies & Affected Components:** `apps/web/src/presentation/App.tsx` and route components (`/`, `/search`, `/medication/:id`, `/calculators`, `/status`, future `/interactions`)
- **Acceptance Criteria:** Every route sets a unique, descriptive `document.title` following a consistent `<Page> — InterMED` pattern without leaking sensitive search queries
- **Validation / Testing Requirements:** Vitest route-title tests + Playwright navigation title assertions
- **Required Review Departments:** InterMED — UX & Accessibility, InterMED — Security & Privacy
- **Implementation / Approval Status:** Backlog — Proposed

### A11Y-03: Remove Prohibited `aria-label` on Diagnostics `<pre>`

- **Task ID / Title:** `A11Y-03` — Fix prohibited `aria-label` on non-landmark `<pre>` element in diagnostics view
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** Low — WCAG 2.2 / ARIA 1.2 conformance (ARIA in HTML prohibits naming generic `<pre>` without an appropriate role)
- **Priority & Value:** P1 / Medium — removes axe/ARIA conformance violation on `/status`
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (diagnostics section on `/status`)
- **Acceptance Criteria:** Diagnostics output uses valid accessible semantics (e.g., `role="region"` with `aria-labelledby` pointing to visible heading, or semantic wrapper) with zero ARIA-in-HTML violations
- **Validation / Testing Requirements:** Vitest/Testing Library accessibility query test + Playwright axe/a11y check
- **Required Review Departments:** InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### A11Y-04: Search Result Semantic Structure

- **Task ID / Title:** `A11Y-04` — Improve semantic list/heading/landmark structure of medication search results
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** Medium — clear programmatic distinction of product name, active ingredient (DCI), strength, dosage form, and status reduces candidate-selection errors for assistive-technology users
- **Priority & Value:** P1 / High — directly supports safe medication disambiguation
- **Dependencies & Affected Components:** `apps/web/src/presentation/MedicationSearchPage.tsx`
- **Acceptance Criteria:** Results exposed as proper semantic list items with clear heading/definition hierarchy and accessible result counts; preserves existing keyboard navigation
- **Validation / Testing Requirements:** Testing Library role/name queries + Playwright accessibility tree checks
- **Required Review Departments:** InterMED — UX & Accessibility, InterMED — Clinical Accuracy & Safety
- **Implementation / Approval Status:** Backlog — Proposed

### A11Y-05: Persistent Status Live Regions

- **Task ID / Title:** `A11Y-05` — Ensure ARIA live regions remain mounted persistently before status updates occur
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** Medium — conditionally mounting `aria-live` containers causes VoiceOver/NVDA/Narrator to miss offline, update-failure, and copy-confirmation announcements
- **Priority & Value:** P1 / High — reliable screen-reader feedback for offline/update/error states
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (shell status, dataset status, diagnostics copy, search status)
- **Acceptance Criteria:** Live region containers mount on initial render and update text content without unmounting; polite vs. assertive politeness levels used appropriately
- **Validation / Testing Requirements:** Unit tests asserting persistent live-region DOM node across state transitions; Playwright assertions
- **Required Review Departments:** InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### A11Y-06: Calculator Error `aria-invalid` & Nested Live Regions

- **Task ID / Title:** `A11Y-06` — Wire `aria-invalid` / `aria-describedby` on calculator inputs and eliminate nested live regions
- **Originating Department:** Ensure Web Accessibility
- **Responsible Implementation Owner:** Ensure Web Accessibility
- **Clinical Relevance & Risk:** High — screen-reader users must immediately know which clinical calculator input failed validation or triggered a population-limit guard without garbled nested announcements
- **Priority & Value:** P1 / High — prevents input errors on renal/BMI/BSA calculators
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (calculator form and result panels)
- **Acceptance Criteria:** Invalid inputs set `aria-invalid="true"` and link to field error messages via `aria-describedby`; no `aria-live` region is nested inside another `aria-live` or `role="alert"` region
- **Validation / Testing Requirements:** Vitest Testing Library assertions for `aria-invalid`, `aria-describedby`, and DOM live-region ancestry; Playwright a11y checks
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety, InterMED — UX & Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### UX-01: Mobile Above-the-Fold Layout & Dense Search Cards

- **Task ID / Title:** `UX-01` — Optimize mobile above-the-fold layout and compact search result cards for phone viewports
- **Originating Department:** Maintain Product Excellence
- **Responsible Implementation Owner:** InterMED — UX & Accessibility
- **Clinical Relevance & Risk:** Medium — must preserve visible strength, dosage form, DCI, and non-clinical/status notices while improving scanability on iPhone viewports
- **Priority & Value:** P2 / High — directly improves bedside usability on iPhone Safari PWA
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (layout/CSS, `MedicationSearchPage.tsx`)
- **Acceptance Criteria:** Search input and initial results visible above the fold on 390×844 viewport; touch targets ≥ 44×44 px; zero horizontal overflow; safe-area insets preserved
- **Validation / Testing Requirements:** Playwright WebKit phone/tablet viewport checks and screenshot review
- **Required Review Departments:** Maintain Product Excellence, Ensure Web Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

### UX-02: Destructive Action Button Styling

- **Task ID / Title:** `UX-02` — Visually distinguish destructive actions (e.g., Clear local data / Reset) from primary/neutral actions
- **Originating Department:** Maintain Product Excellence
- **Responsible Implementation Owner:** InterMED — UX & Accessibility
- **Clinical Relevance & Risk:** Low — prevents accidental wiping of local favorites or cached offline datasets
- **Priority & Value:** P2 / Medium — clear visual hierarchy and WCAG contrast compliance
- **Dependencies & Affected Components:** `apps/web/src/presentation/` (settings/status/favorites controls and CSS)
- **Acceptance Criteria:** Destructive buttons use distinct semantic styling meeting ≥ 4.5:1 text contrast and ≥ 3:1 non-text/focus contrast, paired with explicit confirmation dialogs (`A11Y-01`)
- **Validation / Testing Requirements:** Visual/Playwright verification and contrast check
- **Required Review Departments:** Maintain Product Excellence, Ensure Web Accessibility
- **Implementation / Approval Status:** Backlog — Proposed

---

## 4. Security & Privacy Hardening

### SEC-01: Bound Recursion Depth in Snapshot Parser (`packages/importer`)

- **Task ID / Title:** `SEC-01` — Prevent unbounded recursion / stack-overflow DoS in `packages/importer` snapshot parser
- **Originating Department:** Harden Application Security
- **Responsible Implementation Owner:** Harden Application Security
- **Clinical Relevance & Risk:** Low (direct) / High (availability & integrity) — deeply nested malformed snapshots could crash the importer Function instead of failing closed into quarantine
- **Priority & Value:** P1 / High — concrete parser hardening before any real-source ingestion
- **Dependencies & Affected Components:** `packages/importer/src/` (snapshot parser / JSON/object traversal helpers), `tests/importer/`
- **Acceptance Criteria:** Explicit maximum nesting depth enforced (or iterative traversal used); over-depth snapshots fail closed with a structured quarantine/rejection error and zero unhandled `RangeError`
- **Validation / Testing Requirements:** Regression test with deeply nested synthetic payload asserting structured rejection; full `npm run check`
- **Required Review Departments:** InterMED — Security & Privacy
- **Implementation / Approval Status:** Backlog — Proposed

### SEC-02: Fix Base64 Secret Scanner Regex Missing Slashes

- **Task ID / Title:** `SEC-02` — Include `/` in Base64 character class in secret scanner regex (`tests/support/secret-scan.ts`)
- **Originating Department:** Harden Application Security
- **Responsible Implementation Owner:** Harden Application Security
- **Clinical Relevance & Risk:** Low (direct) / High (security) — standard Base64 secrets containing `/` could evade dist/config secret scanning
- **Priority & Value:** P1 / High — closes a concrete blind spot in `npm run scan:dist` and secret hygiene tests
- **Dependencies & Affected Components:** `tests/support/secret-scan.ts`, `tests/scan-dist-secrets.test.ts`, `tests/appwrite-config-secrets.test.ts`, `scripts/scan-dist-secrets.mjs`
- **Acceptance Criteria:** Base64 detector pattern covers standard (`+`, `/`) and URL-safe (`-`, `_`) Base64 characters without introducing false positives on existing repo/dist files; matched values are never printed
- **Validation / Testing Requirements:** Negative & positive fixture tests including synthetic slash-bearing Base64 token shapes; `npm run test` and `npm run scan:dist`
- **Required Review Departments:** InterMED — Security & Privacy
- **Implementation / Approval Status:** Backlog — Proposed

### SEC-03: Dependency Hygiene & Audit Governance

- **Task ID / Title:** `SEC-03` — Establish documented triage SLA and automated check policy for `npm audit` and Dependabot alerts
- **Originating Department:** InterMED — Security & Privacy
- **Responsible Implementation Owner:** InterMED — Security & Privacy
- **Clinical Relevance & Risk:** Low — supply-chain defense-in-depth for browser PWA and Node importer Function
- **Priority & Value:** P2 / Medium — operationalizes PR #52's audit gates and coordinates with `DEP-01`
- **Dependencies & Affected Components:** `.github/dependabot.yml`, `.github/workflows/web-checks.yml`, `docs/DEVELOPMENT.md`, `SECURITY.md`
- **Acceptance Criteria:** Clear severity-based triage policy (critical/high/moderate/low), lockfile integrity verification, and documented handling of upstream peer-range blockers (e.g., ESLint 9 / `jsx-a11y`)
- **Validation / Testing Requirements:** `npm audit --audit-level=low`, `dependency-review` workflow verification
- **Required Review Departments:** Strengthen CI/CD Best Practices, Harden Application Security
- **Implementation / Approval Status:** Backlog — Proposed

---

## 5. CI/CD Best Practices & Code Health

### CI-01: Local Pre-Commit Hooks

- **Task ID / Title:** `CI-01` — Add opt-in or reproducible local pre-commit quality hooks (formatting, lint, secret/path hygiene)
- **Originating Department:** Strengthen CI/CD Best Practices
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Low — catches formatting, lint, and secret-hygiene mistakes before push
- **Priority & Value:** P2 / Medium — reduces CI round-trips without adding heavy runtime dependencies
- **Dependencies & Affected Components:** `package.json`, `docs/DEVELOPMENT.md`, `.gitignore` (must keep `npm ci --no-fund` fast and reproducible across Windows/Linux)
- **Acceptance Criteria:** Fast local pre-commit check for Prettier, ESLint, and secret/path hygiene; does not break `npm ci` in CI or offline environments; documented in `docs/DEVELOPMENT.md`
- **Validation / Testing Requirements:** Verified on Linux and Windows; `npm run check` passes cleanly
- **Required Review Departments:** InterMED — Security & Privacy, Improve Code Health
- **Implementation / Approval Status:** Backlog — Proposed

### CI-02: Playwright Browser Caching & Failure Trace Upload

- **Task ID / Title:** `CI-02` — Cache Playwright browser binaries in CI and upload traces/reports on failure
- **Originating Department:** Strengthen CI/CD Best Practices
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Low — improves CI speed and debuggability of flaky/failing browser tests (no patient data in synthetic test traces)
- **Priority & Value:** P1 / High — cuts CI duration well below the 25-minute timeout (PR #50) and aids WebKit debugging
- **Dependencies & Affected Components:** `.github/workflows/web-checks.yml`, `playwright.config.ts`
- **Acceptance Criteria:** Playwright browser cache keyed on lockfile/Playwright version; `playwright-report/` and failure traces uploaded only on failure with short retention and pinned action SHAs
- **Validation / Testing Requirements:** Verified on both `ubuntu-24.04` and `windows-2025` CI runners
- **Required Review Departments:** InterMED — Performance & Offline Reliability, InterMED — Security & Privacy
- **Implementation / Approval Status:** Backlog — Proposed

### CI-03: Split Monolithic Verify Job & Add Concurrency Cancellation

- **Task ID / Title:** `CI-03` — Split monolithic `verify` CI job into parallel jobs and cancel superseded PR runs
- **Originating Department:** Strengthen CI/CD Best Practices
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Low — faster feedback without weakening any required quality gate
- **Priority & Value:** P1 / High — parallelizes fast static checks (format/lint/typecheck/boundaries) from unit and Playwright browser suites; prevents wasted runner minutes on rapid pushes
- **Dependencies & Affected Components:** `.github/workflows/web-checks.yml` (coordinate with branch protection required check names before renaming `verify`)
- **Acceptance Criteria:** Top-level `concurrency` group cancels superseded PR runs (never cancelling `main` pushes); fast gates fail early; all existing quality checks preserved with identical strictness
- **Validation / Testing Requirements:** Full CI green on Ubuntu and Windows; branch protection check compatibility verified with owner
- **Required Review Departments:** InterMED — Security & Privacy, InterMED Product Factory
- **Implementation / Approval Status:** Backlog — Proposed

### CI-04: Appwrite Bootstrap Script Integrity Hashes

- **Task ID / Title:** `CI-04` — Verify integrity hashes for Appwrite bootstrap / artifact build inputs and outputs
- **Originating Department:** Strengthen CI/CD Best Practices
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Low (direct) / High (supply-chain integrity) — prevents silent drift or tampering in Function build/bootstrap artifacts
- **Priority & Value:** P2 / Medium — strengthens reproducibility of `scripts/build-importer-function.mjs` and Appwrite tooling
- **Dependencies & Affected Components:** `scripts/build-importer-function.mjs`, `infra/appwrite/`, `docs/APPWRITE_RUNBOOK.md`
- **Acceptance Criteria:** Deterministic SHA-256 verification recorded and enforced for generated Function artifacts / bootstrap inputs; zero live Appwrite changes
- **Validation / Testing Requirements:** Vitest importer artifact tests + `npm run check`
- **Required Review Departments:** InterMED — Security & Privacy, Harden Application Security
- **Implementation / Approval Status:** Backlog — Proposed

### CI-05: Release Automation & Build Provenance

- **Task ID / Title:** `CI-05` — Add tag/dispatch-gated release automation with SBOM / SLSA build provenance attestations
- **Originating Department:** Strengthen CI/CD Best Practices
- **Responsible Implementation Owner:** Strengthen CI/CD Best Practices
- **Clinical Relevance & Risk:** Medium — traceable release provenance supports future EU MDR technical documentation (Annex II/III) and incident rollback
- **Priority & Value:** P2 / Medium — prepares auditable release artifacts without authorizing automatic clinical deployments
- **Dependencies & Affected Components:** `.github/workflows/`, `docs/APPWRITE_RUNBOOK.md`, `docs/decisions/0002-environment-strategy.md` (must remain `workflow_dispatch`-only or explicitly owner-gated, never auto-deploying production)
- **Acceptance Criteria:** Generates verifiable build provenance attestation and artifact checksums; strictly manual/owner-triggered; least-privilege permissions and pinned action SHAs
- **Validation / Testing Requirements:** Dry-run workflow validation and provenance verification
- **Required Review Departments:** InterMED — Security & Privacy, InterMED — Clinical Accuracy & Safety
- **Implementation / Approval Status:** Backlog — Proposed

### CH-01: Deduplicate Shared Domain, Data-Access, and Importer Helpers

- **Task ID / Title:** `CH-01` — Deduplicate catalogue record counts, object type guards, calculator unit conversions, Appwrite row mapping, and legacy M3 `datasetVersionId` fallback
- **Originating Department:** Improve Code Health
- **Responsible Implementation Owner:** Improve Code Health
- **Clinical Relevance & Risk:** Medium — centralizing calculator unit-conversion helpers and dataset-version mapping reduces divergence bugs; must preserve exact clinical arithmetic (`1e-12` tolerance) and M3 fallback semantics
- **Priority & Value:** P2 / Medium — reduces maintenance surface and copy-paste drift across packages
- **Dependencies & Affected Components:** `packages/domain`, `packages/data-access`, `packages/importer`, `packages/local-store` (must strictly preserve inward package boundaries in `packages/README.md`)
- **Acceptance Criteria:** Duplicated helpers consolidated inside appropriate layer boundaries without adding cross-package coupling; zero behavior regressions in domain, calculator, importer, or Appwrite reader tests
- **Validation / Testing Requirements:** Full `npm run check` including `npm run check:boundaries` and `npm run test`
- **Required Review Departments:** InterMED — Clinical Accuracy & Safety (for calculator conversion helpers), InterMED Product Factory
- **Implementation / Approval Status:** Backlog — Proposed

### CH-02: Remove Dead Exports and Unused Stubs

- **Task ID / Title:** `CH-02` — Audit and remove unused exports, dead code, and obsolete development stubs
- **Originating Department:** Improve Code Health
- **Responsible Implementation Owner:** Improve Code Health
- **Clinical Relevance & Risk:** Low — must **not** remove intentional extension-point contracts documented in `packages/README.md` or fixtures needed by PR #43 / PR #53
- **Priority & Value:** P3 / Medium — keeps public package surfaces minimal and reduces bundle/maintenance noise
- **Dependencies & Affected Components:** `apps/web/src/`, `packages/*`; pre-flight check against open PRs #43 and #53 required before removing any exported symbol
- **Acceptance Criteria:** Confirmed dead exports/stubs removed; all documented public contracts and test fixtures preserved; precache and gzip bundle budgets unchanged or improved
- **Validation / Testing Requirements:** Full `npm run check`
- **Required Review Departments:** InterMED Product Factory, InterMED — Performance & Offline Reliability
- **Implementation / Approval Status:** Backlog — Proposed

### CH-03: Migrate Deprecated Vite & ESLint Configurations

- **Task ID / Title:** `CH-03` — Migrate deprecated Vite and ESLint configuration APIs to current supported patterns
- **Originating Department:** Improve Code Health
- **Responsible Implementation Owner:** Improve Code Health
- **Clinical Relevance & Risk:** Low — build/lint tooling modernization; must not weaken any `jsx-a11y`, React hooks, or TypeScript strictness rule
- **Priority & Value:** P3 / Medium — eases future Vite/ESLint upgrades (coordinated with `DEP-01` and `docs/DEVELOPMENT.md` peer notes)
- **Dependencies & Affected Components:** `eslint.config.mjs`, `apps/web/vite.config.ts`, `vitest.config.ts`, `docs/DEVELOPMENT.md`
- **Acceptance Criteria:** Zero deprecation warnings during `npm run lint` and `npm run build`; all existing lint/a11y rules preserved with `--max-warnings 0`; browser and unit tests pass unchanged
- **Validation / Testing Requirements:** Full `npm run check`
- **Required Review Departments:** Strengthen CI/CD Best Practices, Ensure Web Accessibility
- **Implementation / Approval Status:** Backlog — Proposed
