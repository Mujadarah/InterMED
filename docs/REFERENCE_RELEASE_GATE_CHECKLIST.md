# InterMED Reference Release — Pre-Deployment Release-Gate Checklist

This checklist governs **every** public deployment of the InterMED **`reference`** build profile (`npm run build` / `npm run build:reference`).

**Non-waivable rule:** No public deployment of the `reference` build is permitted until **every** required gate below is marked **PASS** with dated evidence for the exact release commit, shell version, and dataset version. Labels such as "MVP", "beta", "preliminary", "information only", or non-commercial/open-source status do **not** waive any gate. See [REGULATORY_ASSESSMENT_MDR.md](REGULATORY_ASSESSMENT_MDR.md), [REFERENCE_INTENDED_PURPOSE_AND_BOUNDARIES.md](REFERENCE_INTENDED_PURPOSE_AND_BOUNDARIES.md), and [CLINICAL_SAFETY.md](../plan/CLINICAL_SAFETY.md).

---

## Gate 1 — Regulatory consultant written sign-off (EU MDR / IVDR)

- [ ] A qualified EU medical-device regulatory consultant has reviewed [REFERENCE_INTENDED_PURPOSE_AND_BOUNDARIES.md](REFERENCE_INTENDED_PURPOSE_AND_BOUNDARIES.md) for the exact release version.
- [ ] Written confirmation is recorded that the `reference` build stays outside **Regulation (EU) 2017/745 (MDR)** and **Regulation (EU) 2017/746 (IVDR)** scope under **MDCG 2019-11 Rev.1** Figure 1 and Section 7.
- [ ] Written confirmation covers:
  - [ ] Intended-purpose wording across the UI, `index.html`, `manifest.webmanifest`, `README.md`, and public release notes.
  - [ ] Confirmation that medication search, detail display, favorites, and source-document links perform simple library retrieval only (no treatment ranking, contraindication interpretation, or patient-specific warning prioritization).
  - [ ] Confirmation that compile-time exclusion of `clinical-preview` (`CalculatorsPage`, `packages/domain/src/calculators`, `packages/domain/src/interactions`) establishes a valid Section 7 module boundary.
- [ ] Any consultant conditions or scope limits are recorded verbatim and verified against this release commit.

## Gate 2 — Data-source rights and licensing clearance

- [ ] Every medication catalogue source and regulatory document (e.g., ANMDMR, RCP/SmPC/PIL) shipped or linked in this dataset version has documented redistribution, offline-caching, and attribution clearance per [DATA_SOURCES.md](../plan/DATA_SOURCES.md).
- [ ] No proprietary or unpermitted third-party database content (including Mediately) is included.
- [ ] Source provenance, publication date, import timestamp, and checksum metadata are intact and visible in the `reference` UI.
- [ ] Any source withdrawal or correction procedure is documented and tested for the target dataset version.

## Gate 3 — Per-version project owner approval

Per [CLINICAL_SAFETY.md](../plan/CLINICAL_SAFETY.md#clinical-content-governance), approval does **not** carry over from a previous version. Every new application version and every new dataset version requires explicit re-approval:

- [ ] The project owner (clinical reviewer) has explicitly approved this exact **application commit SHA and shell version** for public `reference` release.
- [ ] The project owner has explicitly approved this exact **dataset version ID and checksum** (or confirmed that the release ships without a bundled real dataset).
- [ ] Any material change to search matching, detail presentation, copy, or source-document linking since the last approved version has been reviewed and re-approved.

## Gate 4 — Automated build, boundary, copy, and security verification

All automated checks must pass on the exact release commit:

- [ ] `npm run check:boundaries` passes (zero calculator or interaction imports in any public `reference` module; `packages/domain` remains dependency-free and DOM-free).
- [ ] `npm run build:reference` succeeds cleanly in `reference` mode and keeps the PWA precache count at `<= 16` assets.
- [ ] `npm run verify:reference-bundle` passes on `apps/web/dist` (verifying zero `/calculators` routes, zero `CalculatorsPage` chunks, zero calculator formulas, zero interaction-evaluation code, and zero diagnostic/therapeutic/clinical decision-support claims).
- [ ] `npm run scan:dist` passes on `apps/web/dist` (zero credential-shaped strings).
- [ ] `npm run check` (format, lint, typecheck, unit/component tests, boundary checks, audit, build, bundle verification, secret scan, and browser tests) passes on CI with zero warnings.

## Gate 5 — Hosting isolation, security headers, and device verification

- [ ] The public production host deploys **only** the `reference` build (`apps/web/dist`); `clinical-preview` (`dist-clinical-preview`) is strictly isolated on a separate internal development host (if hosted at all) and never exposed on the public origin.
- [ ] Production HTTPS response headers (`Content-Security-Policy` including `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`) are verified on the target host.
- [ ] Manual device verification (offline launch, reload, deep links, accessibility, and safe-area layout) is recorded per [DEVELOPMENT.md](DEVELOPMENT.md#manual-device-and-hosted-origin-acceptance).

---

## Release sign-off record

Complete one record per released version and archive it with the release tag:

```text
Release version / tag:
Git commit (full SHA):
Public shell revision meta (intermed-shell-revision):
Service worker shell version (20-char identity):
Dataset version ID and SHA-256 checksum (or "none"):

Gate 1 — Regulatory consultant sign-off:
  Consultant name / organization:
  Written opinion reference & date:
  Result (PASS / BLOCKED):

Gate 2 — Data-source rights clearance:
  Cleared sources & licence/rights references:
  Verified by & date:
  Result (PASS / BLOCKED):

Gate 3 — Per-version project owner approval:
  Owner name:
  Approval date & reference:
  Result (PASS / BLOCKED):

Gate 4 — Automated checks (CI run URL & commit SHA):
  check:boundaries / build:reference / verify:reference-bundle / scan:dist / check:
  Precache asset count (must be <= 16):
  Result (PASS / BLOCKED):

Gate 5 — Hosting & device verification:
  Public origin URL (reference profile only):
  Verified by & date:
  Result (PASS / BLOCKED):
```
