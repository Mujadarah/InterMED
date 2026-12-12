# AGENTS.md — InterMED Repository Operations & Governance

This file provides shared operational instructions for autonomous coding agents and human contributors working on `Mujadarah/InterMED`. It coordinates work across all 12 InterMED Stitch Loop departments while preserving existing repository specifications as the authoritative sources of truth.

## 1. Authoritative Document Hierarchy

Do **not** overwrite or create competing sources of truth. When documents appear to conflict, stop and report the discrepancy to the product owner rather than guessing.

| Domain                                  | Authoritative Document(s)                                                                                                                                                                                                            | Role                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Product scope & requirements            | [plan/REQUIREMENTS.md](plan/REQUIREMENTS.md), [plan/PRODUCT_SPEC.md](plan/PRODUCT_SPEC.md)                                                                                                                                           | Controlling product scope and functional/non-functional requirements         |
| Clinical safety & AI rules              | [plan/CLINICAL_SAFETY.md](plan/CLINICAL_SAFETY.md)                                                                                                                                                                                   | **Non-negotiable** clinical safety, provenance, and AI guardrails            |
| System architecture & boundaries        | [plan/ARCHITECTURE.md](plan/ARCHITECTURE.md), [packages/README.md](packages/README.md)                                                                                                                                               | Package layering, dependency direction, and offline-first boundaries         |
| Sequential build plan & milestone gates | [plan/CODEX_BUILD_PLAN.md](plan/CODEX_BUILD_PLAN.md)                                                                                                                                                                                 | Milestone ordering, release interpretation, and acceptance criteria          |
| Clinical & regulatory assessments       | [docs/CALCULATOR_SOURCE_ASSESSMENT.md](docs/CALCULATOR_SOURCE_ASSESSMENT.md), [docs/INTERACTION_SOURCE_ASSESSMENT.md](docs/INTERACTION_SOURCE_ASSESSMENT.md), [docs/REGULATORY_ASSESSMENT_MDR.md](docs/REGULATORY_ASSESSMENT_MDR.md) | Primary-source research, rights status, and EU MDR/IVDR preliminary analysis |
| Local development & CI verification     | [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), [.github/workflows/web-checks.yml](.github/workflows/web-checks.yml), [package.json](package.json)                                                                                       | Exact toolchains, local checks, and CI gates                                 |
| Privacy & security policies             | [docs/PRIVACY.md](docs/PRIVACY.md), [SECURITY.md](SECURITY.md), [CONTRIBUTING.md](CONTRIBUTING.md)                                                                                                                                   | Local storage disclosures, vulnerability reporting, and contribution rules   |
| Technical ADRs (detailed)               | [docs/decisions/](docs/decisions/) (`0001`–`0005`)                                                                                                                                                                                   | Detailed technical Architecture Decision Records                             |
| Governance decision index               | [docs/DECISIONS.md](docs/DECISIONS.md)                                                                                                                                                                                               | Living log of architectural, clinical governance, and product decisions      |
| Cross-department backlog                | [docs/BACKLOG.md](docs/BACKLOG.md)                                                                                                                                                                                                   | Unified active task roadmap, ownership, and approval status                  |

## 2. Verified Local CI & Verification Commands

All commands and runtime requirements are governed by [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), [package.json](package.json), and [.github/workflows/web-checks.yml](.github/workflows/web-checks.yml).

### Pinned Runtimes

- **Primary runtime:** Node `24.21.0` with bundled npm `11.19.0` (pinned via `.node-version`, `.nvmrc`, `package.json#engines`, and `package.json#packageManager`).
- **Secondary runtime (required for compiled-artifact tests):** An independent official Node `22.23.2` executable pointed to by `INTERMED_NODE22_RUNTIME` (used by `tests/importer/handler-artifact-flow.test.ts`, which intentionally fails rather than skipping when unset).

### Quality Gate Commands

Run from the repository root:

```sh
# 1. Reproducible dependency install (single root package-lock.json)
npm ci --no-fund

# 2. Playwright browsers (when not already cached)
npx playwright install --with-deps chromium webkit

# 3. Full quality gate suite (runs all gates below in order)
npm run check
```

Individual gates invoked by `npm run check`:

| Command                       | Purpose                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `npm run format:check`        | Prettier check across supported source and contributor docs (`npm run format` to fix)                      |
| `npm run lint`                | ESLint with React hooks/refresh and `jsx-a11y`; `--max-warnings 0`                                         |
| `npm run typecheck`           | Strict TypeScript checks across root, `packages/domain` (DOM-free), and `packages/importer`                |
| `npm run test`                | Vitest unit/component suites, path/secret hygiene, Appwrite permission tests, and compiled-artifact tests  |
| `npm run check:boundaries`    | AST boundary enforcement (`scripts/check-boundaries.mjs`)                                                  |
| `npm audit --audit-level=low` | Dependency vulnerability gate (CI also runs `npm audit --audit-level=high` and `dependency-review-action`) |
| `npm run build`               | Production Vite build to `apps/web/dist`                                                                   |
| `npm run scan:dist`           | Post-build credential scan of `apps/web/dist` (`scripts/scan-dist-secrets.mjs`)                            |
| `npm run test:browser`        | Playwright Chromium desktop and WebKit phone/tablet E2E, offline/SW, and accessibility suites              |

Additional rules:

- **Never** weaken, skip, or disable existing lint rules, AST boundary checks, secret scans, or tests to make a PR pass.
- **Test-first for behavior changes:** Add and run a failing test before implementing behavior changes, then record passing results honestly.
- **No fabricated verification claims:** Never claim a build, CI check, device test, or clinical validation passed without actual recorded evidence. If local runtime constraints prevent a specific check, state the exact gap in the PR description.

## 3. Architectural Constraints

- **Monorepo layout (single root `package-lock.json`):**
  - `apps/web` — Responsive React 19 + TypeScript + Vite PWA shell, presentation, application services, browser adapters, and build-only native Service Worker generator (`apps/web/pwa`).
  - `packages/domain` — Dependency-free, DOM-free medication catalogue, interaction evaluation logic, and versioned calculator engine.
  - `packages/data-access` — Zod-validated synthetic sources and vendor-neutral Appwrite published-dataset reader (injected transport only).
  - `packages/local-store` — IndexedDB/Dexie repositories, atomic generation staging/activation, rollback, and local preferences. Constructed **only** in `apps/web/src/Bootstrap.tsx` and the test-only harness (`apps/web/src/dev/**`).
  - `packages/importer` — Dependency-light, port-injected synthetic importer core (`stage`/`publish`).
  - `infra/appwrite` — Appwrite configuration as code (`appwrite.config.development.json` and `appwrite.config.production.json`) and the `import-anmdmr` Function adapter.
- **Strict inward dependencies:** `@intermed/domain` imports **nothing** (no React, no DOM, no Dexie, no Zod, no Appwrite SDK). Outward or private cross-workspace imports fail `npm run check:boundaries`.
- **Offline-first PWA architecture:**
  - Native iOS/iPadOS development is **cancelled**; iPhone/iPad support is strictly through Safari/PWA. Do not introduce native SDKs or native build pipelines.
  - Public shell precaching is bounded by [ADR 0004](docs/decisions/0004-precache-asset-budget.md) (24 assets / 2 MiB uncompressed) and [ADR 0005](docs/decisions/0005-performance-budgets.md) (per-asset gzip, search p95, first-load budgets).
  - Failed dataset or Service Worker updates must **never** erase or corrupt the active usable generation or local preferences.
- **Infrastructure & cost guardrails:**
  - **No paid services, live Appwrite provisioning/deployment, or production capacity changes** without explicit product owner approval (see [ADR 0002](docs/decisions/0002-environment-strategy.md); Student Pack is capped at 2 projects).
  - **No patient-data collection, user accounts, or cloud sync** in the Medication MVP without separate privacy, security, and regulatory approval.

## 4. Clinical Safety & Governance Rules

[plan/CLINICAL_SAFETY.md](plan/CLINICAL_SAFETY.md) is mandatory and non-negotiable:

1. **Authoritative, versioned, legally permitted sources only:** Clinical content (medications, interactions, formulas, thresholds, dosing references) must come from verified, legally permitted primary sources (e.g., ANMDMR, EMA, official SmPC/RCP, peer-reviewed clinical guidelines). Public web availability is **not** redistribution permission. **Never copy or scrape Mediately content.**
2. **Never fabricate medical data:** Never invent medication doses, interactions, contraindications, unit conversions, thresholds, or citations. An LLM is **never** a primary clinical authority.
3. **Preserve explicit uncertainty and missing-data notices:**
   - Absence of an interaction record is **never** proof of safety ("No interaction record identified within Source X's evaluated coverage. Absence of a record does not mean the combination is safe.").
   - Preserve source terminology, source identity (`sourceId`), provenance, versions, and separate notices for evidence conflicts vs. coverage discrepancies.
   - Never silently clamp out-of-range calculator inputs, silently switch formula versions, or silently normalize missing inputs to zero/normal.
4. **Synthetic data isolation:** Until real-source rights and clinical review approvals are recorded, development uses strictly fictional synthetic fixtures marked `not-approved` / `not-reviewed`. Synthetic fixtures must never leak into production exports or masquerade as validated clinical data.
5. **No unapproved clinical logic activation:** Do not wire unreviewed clinical datasets, interaction providers, or calculator formulas into production clinical flows.
6. **Regulatory awareness:** Non-commercial/open-source status does **not** exempt clinical decision-support functions from EU MDR (Regulation (EU) 2017/745) or IVDR. Consult [docs/REGULATORY_ASSESSMENT_MDR.md](docs/REGULATORY_ASSESSMENT_MDR.md) when touching intended-use wording or clinical features.
7. **Human product owner approval gate:** Product owner approval is **required** before merging or activating any clinical logic, clinical copy, formula, or dataset-rights change. **Agents never auto-merge PRs.**

## 5. Security, Privacy & Offline-First Safeguards

- **GDPR & zero patient-data tracking:** Medication MVP collects zero patient identifiers and requires no user account or anonymous Auth session. Never log medication search queries, clinical inputs, or user identifiers to console, analytics, telemetry, or remote servers.
- **Secret hygiene:**
  - Never commit API keys, tokens, credentials, or `.env` files. All `VITE_*` variables are public browser configuration.
  - Every tracked file is scanned by `tests/secret-hygiene.test.ts`; production bundles are scanned by `npm run scan:dist`.
- **Path & encoding hygiene:**
  - Tracked text files must be UTF-8 without BOM with LF line endings and free of local machine/user paths (`tests/repository-path-hygiene.test.ts`).
- **Supply-chain & CI security:**
  - Lockfile-only installs (`npm ci --no-fund`), pinned GitHub Action commit SHAs, `persist-credentials: false`, read-only `GITHUB_TOKEN`, and `npm audit` / `dependency-review-action` gates.
  - Report security vulnerabilities privately via [SECURITY.md](SECURITY.md).

## 6. Cross-Department Coordination (12 Stitch Loop Departments)

All autonomous and human workstreams map to one of the 12 InterMED Stitch Loop departments:

| #   | Department                                       | Primary Remit                                                                                                         |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 1   | **InterMED Product Factory**                     | Product strategy, roadmap execution, core feature delivery, and cross-milestone integration                           |
| 2   | **InterMED — Clinical Accuracy & Safety**        | Clinical validation, primary-source evidence traceability, interaction/calculator accuracy, and safety guardrails     |
| 3   | **InterMED — Security & Privacy**                | Cybersecurity architecture, GDPR/privacy-by-design, Appwrite least-privilege permissions, and supply-chain governance |
| 4   | **InterMED — Performance & Offline Reliability** | Latency budgets, bundle/precache sizing, IndexedDB/Dexie reliability, and Service Worker offline lifecycle            |
| 5   | **InterMED — UX & Accessibility**                | Clinical workflow UX, design system consistency, WCAG 2.2 AA compliance, and Romanian diacritics/localization UX      |
| 6   | **Harden Application Security**                  | Codebase vulnerability remediation, parser/input hardening, secret-scanner coverage, and security headers             |
| 7   | **Optimize System Performance**                  | Hot-path, local-search query, rendering, and payload bottleneck profiling and optimization                            |
| 8   | **Ensure Web Accessibility**                     | Automated and manual WCAG 2.2 AA auditing, focus management, ARIA semantics, and screen-reader fixes                  |
| 9   | **Achieve Competitor Parity**                    | Clinical workflow gap benchmarking against comparators (e.g., Mediately, MDCalc) without copying proprietary content  |
| 10  | **Maintain Product Excellence**                  | UX polish, focused utility, simple design, and crafted execution across clinician journeys                            |
| 11  | **Improve Code Health**                          | Deduplication, dead code/export removal, deprecated API/config migration, and maintainability cleanup                 |
| 12  | **Strengthen CI/CD Best Practices**              | CI pipeline speed, pre-commit hooks, Playwright/build caching, artifact diagnostics, and release provenance           |

## 7. Coordination Protocol

1. **Single Primary Owner per Task:** Every task in [docs/BACKLOG.md](docs/BACKLOG.md) has exactly **one** Responsible Implementation Owner department. Other departments may be listed as Originating Department or Required Review Departments, but must not open competing implementation PRs for the same task.
2. **Mandatory Pre-Flight Check:** Before creating a branch or editing code, every agent/contributor MUST check:
   - Open GitHub Issues and Open Pull Requests (including drafts and Dependabot PRs);
   - Active remote branches (`git branch -r`);
   - [docs/BACKLOG.md](docs/BACKLOG.md) (to avoid duplicate or conflicting work);
   - [docs/DECISIONS.md](docs/DECISIONS.md) and [docs/decisions/](docs/decisions/) (to respect approved constraints and pending owner decisions).
3. **Isolated Branches & Focused PRs:** Use one isolated topic branch per scoped task. Complete [.github/pull_request_template.md](.github/pull_request_template.md) accurately. Keep PRs small and reviewable.
4. **Cross-Department Findings:** If work in one department uncovers an issue owned by another department (e.g., a security bug or clinical wording contradiction discovered during a UX fix), **report it** in the PR description / GitHub issue / [docs/BACKLOG.md](docs/BACKLOG.md) rather than making uncoordinated, conflicting edits outside your task scope.
5. **Product Owner Precedence:** The product owner's approved decisions always take precedence over automated proposals. Pending owner decisions must never be treated as approved.

## 8. Manual Synchronization Protocol

Synchronization between [docs/BACKLOG.md](docs/BACKLOG.md), [docs/DECISIONS.md](docs/DECISIONS.md), GitHub Issues/PRs, and Stitch workspace tasks is **strictly manual and PR-driven**.

> **Important:** There is **no** automatic synchronization and **no** native cross-loop enforcement between Stitch loops and GitHub repository files. Coordination relies on contributor discipline and PR review.

### How to Keep State Synchronized

- **Starting a task:** Verify pre-flight state (Section 7.2). When opening a PR that implements or advances a backlog item, update the item's `Implementation / Approval Status` and PR link in [docs/BACKLOG.md](docs/BACKLOG.md) within the same PR (or a dedicated governance follow-up PR if minimizing merge conflicts).
- **Recording a decision:** When a PR introduces a proposed architectural/governance decision or records an owner's approval, add or update the entry in [docs/DECISIONS.md](docs/DECISIONS.md) (and add a numbered ADR in `docs/decisions/NNNN-*.md` for major technical architecture changes).
- **Discovering new work:** Add new findings to [docs/BACKLOG.md](docs/BACKLOG.md) with all required structured fields (including a single primary owner) via PR, or open a GitHub issue referencing the relevant department.
- **After merge:** The contributor or next pre-flight check reconciles merged PRs and closed issues back into [docs/BACKLOG.md](docs/BACKLOG.md) and [docs/DECISIONS.md](docs/DECISIONS.md).
