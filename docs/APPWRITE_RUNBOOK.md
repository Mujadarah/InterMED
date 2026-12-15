# Appwrite operations runbook

## Execution status (dated)

### Historical baseline — through 2026-10-06

Milestone 3 produced configuration-as-code and offline tests only. Through that
date no `appwrite login`, `appwrite init`, `appwrite pull`, `appwrite push`,
`appwrite deploy` or Appwrite API call was made by the milestone work, no
credential was stored in the repository, and the Milestone 2 shell project was
untouched. Treat older “everything NOT YET EXECUTED” wording as that baseline.

### Executed subset — 2026-10-07 (development only)

Owner personally approved development project creation and ran interactive CLI
login. Lead used `npx --yes appwrite-cli@28.1.0` (not the unsigned global
13.3.2). Evidence:
[`docs/evidence/milestone-3-live-2026-10-07/`](evidence/milestone-3-live-2026-10-07/README.md).

| Action                                                                                      | Result                                                                                                   | Status                                          |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Owner `login` + lead whoami / endpoint confirmation                                         | Console endpoint seen; **no secrets recorded here**                                                      | EXECUTED                                        |
| `organization create-project … --project-id intermed-dev --region fra --json`               | exit 0; active project; `$createdAt` `2026-10-07T08:35:00.440+00:00`                                     | EXECUTED                                        |
| Plan read                                                                                   | GitHub Student Pack `auto-1`; projects limit 2 (shell + `intermed-dev`); price 0                         | EXECUTED                                        |
| `storage list-buckets --config-file infra/appwrite/appwrite.config.development.json --json` | exit 0; total 0                                                                                          | EXECUTED                                        |
| `functions list-runtimes` (same config)                                                     | exit 0; node-22 and node-24 **supported**                                                                | EXECUTED                                        |
| Read-only shell site metadata + public HTTP/Playwright probes                               | See live evidence pack `site-probes/`                                                                    | EXECUTED                                        |
| `push` / `pull` buckets, tables, functions                                                  | Development evidence in `buckets/`, `tables/`, and `function-checks/`                                    | EXECUTED                                        |
| Synthetic publication / real adapter metadata read                                          | Ten fictional synthetic/guard objects; final post-cleanup adapter read passed                            | **PASS (bounded)**                              |
| Unauthenticated writes / non-empty CRUD matrix                                              | Initial matrix failed/inconclusive; corrected probes passed 39/39; exact seven approved deletes exited 0 | **PASS (corrected, bounded); CLEANUP EXECUTED** |
| Bounded anonymous empty-resource GET matrix                                                 | Public resources 200 empty; private resources 401; evidence `scanner-review/`                            | **PASS (bounded)**                              |
| Admin stub execution + unauthenticated execution denial                                     | 501 deliberate stub; unauthenticated POST 401; evidence `function-checks/`                               | PASS (bounded)                                  |
| Production project / billing / paid capacity                                                | —                                                                                                        | **NOT DONE**                                    |
| Shell project `6ac4b25b0012379cf3d0` / site `6ac4b3550003a26eea02` changes                  | Owner forbids changes; read-only checks only                                                             | UNCHANGED                                       |

Remaining sections below keep exact future commands. Blocks that have **not**
run stay marked pending. Do not rewrite untested steps as verified.

Commands follow the current CLI documentation
([installation](https://appwrite.io/docs/tooling/command-line/installation),
[tables](https://appwrite.io/docs/tooling/command-line/tables),
[buckets](https://appwrite.io/docs/tooling/command-line/buckets),
[functions](https://appwrite.io/docs/tooling/command-line/functions),
[sites](https://appwrite.io/docs/tooling/command-line/sites)). Flag names must be
confirmed with `appwrite <command> --help` at execution time and the exact
invocation recorded in the evidence log. Prefer
`npx --yes appwrite-cli@28.1.0` (or a later pinned exact version) over an
unsigned older global install.

## 1. Preconditions

- Written maintainer approval naming: environment (development/production),
  scope (which sections below), and the release approver.
- Pinned Node `24.21.0` for repository work; Appwrite CLI **28.1.0 or later**
  (needed for `--config-file`).
- The reviewed commit of `infra/appwrite/` that will be applied.
- An Appwrite account in the organization that owns the Frankfurt region
  projects, and a named incident owner.
- Capacity awareness: org is on **GitHub Student Pack** with **two** project
  slots already used (shell + `intermed-dev`). Creating production requires a
  separate capacity decision — **no** paid/billing change without explicit
  owner approval.

> **Partial — local toolchain check still required at each execution**

```powershell
node --version   # v24.21.0
npm --version    # 11.19.0
npx --yes appwrite-cli@28.1.0 -v   # record the exact version used
```

## 2. Credentials

- The CLI authenticates with interactive `login` (owner) or with a project API
  key passed on the command line from an environment variable whose value lives
  only in the shell/CI secret store. Never write a key into a file, a commit, a
  command block or a log. **Do not paste session tokens, API keys, or whoami
  secret material into evidence.**
- Server keys are created with least-privilege scopes and a documented rotation
  date. Functions receive theirs at execution time; the repository holds no
  variable for it (`vars` is empty in the configuration and enforced by tests).
- Treat `apps/web/.env.*` values as public even if private-looking; the startup
  validation rejects credential-shaped values.
- Never pass global `--show-secrets`. Prefer `pull function --no-code` and never
  `--with-variables` for routine drift checks.

> **Login EXECUTED by owner on 2026-10-07; subsequent sessions still require owner credentials — do not record them**

```powershell
npx --yes appwrite-cli@28.1.0 client --endpoint https://fra.cloud.appwrite.io/v1
npx --yes appwrite-cli@28.1.0 login
npx --yes appwrite-cli@28.1.0 client --debug   # confirm endpoint and project; prints no key
```

## 3. Provision the environment projects

Create one project per environment in **Frankfurt** (see
[decision 0002](decisions/0002-environment-strategy.md)). Development project
**`intermed-dev` already exists** (created 2026-10-07). Production
`intermed-prod` is **deferred** until capacity is decided. Do **not** run
`appwrite init project` against the committed files: it rewrites the config.
Never touch the existing Milestone 2 test project `6ac4b25b0012379cf3d0` or site
`6ac4b3550003a26eea02`. Do not use the shell project as a fallback development
backend.

> **Development create-project EXECUTED 2026-10-07. Production create PENDING capacity decision. Reads below remain useful for confirmation.**

```powershell
# Development (already created — confirm only):
npx --yes appwrite-cli@28.1.0 organization get-project --organization-id 6abdb0c92ffbb4c7fdf6 --project-id intermed-dev
npx --yes appwrite-cli@28.1.0 project get --project-id intermed-dev

# Production — NOT AUTHORIZED until capacity/billing decision:
# npx --yes appwrite-cli@28.1.0 organization create-project --organization-id 6abdb0c92ffbb4c7fdf6 --project-id intermed-prod --name "InterMED Production" --region fra --json
```

## 4. Apply the resource configuration

Order matters: buckets and tables before the function that addresses them. Run
the block for one environment only, and record the output. CLI 28.1.0 accepts
singular resource names; aliases `buckets` / `tables` / `functions` are valid.
`--config-file` is required (28.1.0+).

> **EXECUTED 2026-10-07 — development only; owner-approved**

```powershell
npx --yes appwrite-cli@28.1.0 push buckets --all --config-file infra/appwrite/appwrite.config.development.json --force
npx --yes appwrite-cli@28.1.0 push tables --all --config-file infra/appwrite/appwrite.config.development.json --force
npx --yes appwrite-cli@28.1.0 push functions --function-id import-anmdmr --force --config-file infra/appwrite/appwrite.config.development.json
```

The first bucket command without `--all` exited 1 because a non-interactive
terminal could not answer the resource-selection prompt; the corrected
`--all` command exited 0 and pushed all four buckets. Bucket and table pull
logs, plus the declared-definition comparison, are in the evidence pack.
Function pull used `--no-code`; variable listing used the default redacted
output and returned zero variables. These commands modified only
`intermed-dev`, never production or the shell project.

`appwrite push sites` is deliberately **excluded**: it would create a _new_ site
from the `sites` entry instead of configuring the existing shell host. Sites
settings are applied as described in
[infra/appwrite/SITES.md](../infra/appwrite/SITES.md). The existing shell site
remains prebuilt (empty install/build); the real monorepo Sites runner remains
an open verification item. Review drift before and after any change into a
**scratch** config file (do not overwrite reviewed files blindly):

> **EXECUTED 2026-10-07 — scratch readback only**

```powershell
npx --yes appwrite-cli@28.1.0 pull buckets --all --force --config-file <scratch-development.json>
npx --yes appwrite-cli@28.1.0 pull tables --all --force --config-file <scratch-development.json>
npx --yes appwrite-cli@28.1.0 pull functions --all --no-code --force --config-file <scratch-development.json>
# never --with-variables
git diff --no-index infra/appwrite/appwrite.config.development.json <scratch-development.json>
```

The scratch pull exited 0. All expected bucket fields and every declared table,
column, and index property compared with zero differences. The live snapshot is
retained under `function-checks/`; response metadata such as generated IDs and
status fields is not treated as declared configuration.

## 5. Effective-permission verification (live acceptance)

Run unauthenticated, with **no** API key and **no** session, against the
development project first. Expected results are part of the Milestone 3 live
acceptance record; anything else is a failure to investigate, not a warning.

The offline probe uses materially different valid row updates and `PUT` for
Storage file updates (`updateFile`). An unexpected `2xx` on any write or on a
private read aborts the matrix immediately and records the checks that were
not run. A private row `404` with `row_not_found` may be counted as a masked
refusal only when the caller supplies explicit owner-verified existence for
that exact table/row pair; `400` and unverified `404` responses remain
failures.

> **PASS — bounded development checks executed 2026-10-07**

```powershell
$api = 'https://fra.cloud.appwrite.io/v1'
$project = 'intermed-dev'

# Public manifest read: expect HTTP 200 and an empty rows list before publication.
curl.exe -s -D - "$api/tablesdb/intermed-datasets/tables/dataset-versions/rows?queries[0]={%22method%22:%22limit%22,%22values%22:[1]}" -H "X-Appwrite-Project: $project"

# Private import-run metadata: expect an authorization error, never rows.
curl.exe -s -D - "$api/tablesdb/intermed-datasets/tables/import-runs/rows?queries[0]={%22method%22:%22limit%22,%22values%22:[1]}" -H "X-Appwrite-Project: $project"

# Public write attempt: expect an authorization error.
curl.exe -s -D - -X POST "$api/tablesdb/intermed-datasets/tables/dataset-versions/rows" -H "X-Appwrite-Project: $project" -H "Content-Type: application/json" -d "{\"dataset\":\"synthetic-fixture-demo\"}"

# Private raw material: expect an authorization error for listing and download.
curl.exe -s -D - "$api/storage/buckets/raw-sources/files" -H "X-Appwrite-Project: $project"

# Admin importer execution: expect an authorization error.
curl.exe -s -D - -X POST "$api/functions/import-anmdmr/executions" -H "X-Appwrite-Project: $project" -H "Content-Type: application/json" -d "{}"
```

Record for each call: request, HTTP status, response body and the effective
permissions shown in the Console. Repeat against production only after the
development matrix passes. This is the live proof for R13, R14, R25 and R126.

The executed bounded GET matrix is in `scanner-review/`: public
`dataset-versions`, `dataset-bundles`, and `published-datasets` returned HTTP
200 with empty results; private `import-runs`, `raw-sources`, `quarantine`, and
`import-run-logs` returned HTTP 401. The initial 39-check guard/write matrix is
retained as failed/inconclusive: descriptor PATCH was an identical HTTP 200
no-op, storage updates used PATCH and returned 404, private guard GETs returned
`row_not_found`, and the helper continued after an unexpected 200.

The corrected matrix is recorded in
`publication-live/corrected-anonymous-probes.json` and its summary: **39/39
checks passed, with no abort**. The corrected run proves expected
unauthenticated denials where the response is available; the private
`import-runs` GET remains a masked 404 and is not reclassified as a strict
401/403 proof. The owner's first repeat was conditional, not an independent
matrix pass: it saw only an identical public descriptor 200 no-op, with no
private 2xx and no successful create/delete. All seven guard objects were
unchanged on parsed-field comparison, including permissions and timestamps.
This is completed bounded development evidence. Production, restore,
real-device, immutable-cache, and clinical validation remain out of scope or
future follow-ups.

### 5.1 Guard cleanup — executed with owner approval

After the corrected probes and evidence review, the owner gave **separate
approval** for the exact seven-object cleanup plan at
`publication-live/cleanup-plan.md` and `.json`. The seven exact commands
exited 0; the owner-side repeat exited 1 with only the CLI's requested-row/
file-not-found messages. Do not infer HTTP statuses or error types from those
messages. The published version, bundle, and file
`aba05ea1b8fc3e49f18d517b` remained untouched, as shown by the preserved
readbacks in `cleanup-live/`. The final saved-script real-adapter read passed:
the expected version appeared in both manifest and descriptor, no guard was
selected, and two REST requests were recorded. The inline multiline `npx eval`
attempt exited 0 without records due to Windows argument loss and is not proof.

## 6. Deploy the web shell

### 6.1 Production static PWA hosting (Cloudflare Pages — Milestone 12 header gate)

Because static Appwrite Sites cannot apply `dist/_headers` (see
[infra/appwrite/SITES.md](../infra/appwrite/SITES.md)), production static PWA
hosting moves to **Cloudflare Pages** (zero-cost tier; Web Analytics, third-party
scripts, and runtime cookies disabled). Appwrite backend databases, storage
buckets, and functions in `infra/appwrite/appwrite.config.production.json`
remain unchanged.

Build settings for the Git-connected Cloudflare Pages project (`wrangler.toml`):

- Repository: `Mujadarah/InterMED`, production branch `main`
- Build command: `npm ci --no-fund && npm run build` (pinned Node `24.21.0` /
  npm `11.19.0`)
- Build output directory: `apps/web/dist`
- Emitted host files (excluded from the service worker precache manifest):
  `dist/_headers` (`/*` full security header set; `/sw.js` adds
  `Cache-Control: no-cache`) and `dist/security-headers.json`.
- Use [Cloudflare Pages' native SPA fallback](https://developers.cloudflare.com/pages/configuration/serving-pages/#single-page-application-spa-rendering).
  Do not add a root `404.html` or catch-all proxy; existing static assets must
  be served unchanged.

> **NOT YET EXECUTED IN PRODUCTION — requires owner authorization and live Cloudflare Pages deployment**

Post-deploy live verification (run against the deployed HTTPS origin before
clinical sign-off):

```bash
ORIGIN="https://<deployed-origin>"
for path in / /status /manifest.webmanifest /sw.js; do
  echo "=== $path ==="
  curl -sI "$ORIGIN$path"
done
npm run verify:headers -- "$ORIGIN"
```

Confirm:

1. `/`, `/status`, `/manifest.webmanifest`, and `/sw.js` return HTTP 200 with
   every header from `buildSecurityHeaders()` (`Strict-Transport-Security`,
   `Content-Security-Policy` with `frame-ancestors 'none'`,
   `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
   `Permissions-Policy`, `X-Content-Type-Options: nosniff`,
   `Cross-Origin-Opener-Policy: same-origin`), plus `Cache-Control: no-cache`
   on `/sw.js`.
2. `npm run verify:headers -- "$ORIGIN"` passes both header/meta/source-map
   checks and the Playwright Chromium `<iframe>` framing-refusal probe.
3. Offline restart checks confirm `/`, `/status`, and deep links load from the
   service worker with zero network access and intact local storage.

### 6.2 Historical Appwrite Sites development deployment

Historical intended flow: reviewed `main` revision → Appwrite Sites → HTTPS PWA, with the
settings in [infra/appwrite/SITES.md](../infra/appwrite/SITES.md) (root
`apps/web`, install/build/output, `index.html` SPA fallback). Build locally with
the pinned runtime before any manual upload, and never upload source, dependency
folders, environment files or credentials.

Read-only probes of the **existing** shell origin
`https://intermed-shell-test.appwrite.network` on 2026-10-07 (deep link, TLS,
manifest/SW scopes, observed cache headers) are recorded in
[`docs/evidence/milestone-3-live-2026-10-07/site-probes/`](evidence/milestone-3-live-2026-10-07/site-probes/).
Those probes are historical shell evidence and are not the development
deployment record or real-device acceptance.

> **Final approved development Sites retry succeeded 2026-10-07**

Deployment `6ac62b9286ef77aa3a78` is ready. The pinned bootstrap log records
successful install and build with Node `v24.21.0` / npm `11.19.0`, followed by
successful edge distribution to `6/6`. The deployment readback records the
reviewed install/build commands, output directory, static adapter and SPA
fallback. The export comparison reports a synthetic `enabled: null` difference
because the pull omits that field; direct GET verified `enabled: true`, so this
is not live drift. Full sanitized records are in
`evidence/milestone-3-live-2026-10-07/site-musl-live/`.

The official Node `24.21.0` Linux x64 musl archive and gzip checksum are
recorded in `site-retry/` and `site-musl-live/`. This deployment proves the requested development path only; production remains
untouched and its bootstrap integrity gates remain future production
follow-ups.
Before production, every bootstrap package must be pinned by integrity hash;
the Linux artifact is hash-verified, while npm and Windows bootstrap integrity
remain follow-up gates.

For a CI-packaged web bundle, complete the manual verification gate and web
extraction in [section 6.3](#63-release-artifact-verification-ci-packaged-bundles).
Use the verified `$WEB_DIST` as the `--code` path for an approved manual upload.

```powershell
# Local rebuild alternative:
npm ci --no-fund
npm run build
# Git-connected site: pushing to the production branch creates and activates the
# deployment. Manual upload alternative for the local build:
npx --yes appwrite-cli@28.1.0 sites create-deployment --site-id intermed-web-prod --code apps/web/dist
npx --yes appwrite-cli@28.1.0 sites get --site-id intermed-web-prod
```

Post-deploy checks passed in the bounded development scope: `/status` served
the Development status heading; `/sw.js` was active and controlling at root
scope; the manifest id/start/scope were `/`; TLS verification and HTTP 200
checks passed; and the deployed-bundle scan found no credential-shaped strings
in 11 actual deployed files. Observed asset headers are
`public, max-age=0, must-revalidate`, so immutable long-cache policy remains an
open risk. The earlier public-shell strict-scan failure is retained as
historical evidence; it is not conflated with the final clean deployed-bundle
scan.

### 6.3 Release artifact verification (CI-packaged bundles)

Before considering any manual deployment from
`.github/workflows/release-artifacts.yml` (web bundle
`intermed-web-<tag>.tar.gz` or importer bundle
`intermed-import-anmdmr-<tag>.tar.gz`), verify **source identity**, **CI test
evidence**, **checksums**, and **SLSA provenance**. Nothing in
`release-artifacts.yml` performs a live deployment.

#### Actions artifact vs. published GitHub Release

- **GitHub Actions artifact (`release-artifacts-<label>-<short-sha>-<run-id>-<run-attempt>`)**:
  Uploaded by `build-and-package` on **every** run (`v*` tag pushes and manual
  `workflow_dispatch` runs on any branch) with **14-day retention**. On a
  non-tag `workflow_dispatch` run, `<label>` is `<safe-ref>-<12-char-sha>` and
  no GitHub Release is created. Treat Actions artifacts as temporary CI outputs
  for inspection or dry runs, not as published releases.
- **Published GitHub Release (`refs/tags/v*` only)**: Created by the
  `attest-and-publish` job only when `github.event_name == 'push'` and
  `startsWith(github.ref, 'refs/tags/v')`, attaching
  `intermed-web-<tag>.tar.gz`, `intermed-import-anmdmr-<tag>.tar.gz`, and
  `SHA256SUMS.txt` via `gh release create --verify-tag`. Use a published
  `v*` GitHub Release (not an untagged Actions artifact) as the input to any
  approved manual deployment.

#### Automated vs. manual checks (and current workflow limits)

| Check / gate                                                              | Automated or manual    | Current behavior and limits                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pinned runtime (`Node 22.23.2` + `.node-version` `24.21.0` / `11.19.0`)   | **Automated**          | Enforced in `release-artifacts.yml` (`build-and-package` and `browser-tests`).                                                                                                                                                                                                                                             |
| Fast quality gates (`check:fast`: format, lint, tsc, tests, audit, build) | **Automated**          | `npm ci --no-fund` and `npm run check:fast` (including Node 22 compiled-artifact tests via `INTERMED_NODE22_RUNTIME`, `--audit-level=low` lockfile audits, web build, and `apps/web/dist` `scan:dist`) run in `build-and-package`.                                                                                         |
| Browser tests (`npm run test:browser` on `ubuntu-24.04`)                  | **Automated (Ubuntu)** | `browser-tests` runs `npm run build` and `npm run test:browser` (Chromium desktop + WebKit phone/tablet) on `ubuntu-24.04` before `attest-and-publish`. Windows browser checks (`windows-2025`) remain in `web-checks.yml`.                                                                                                |
| Deterministic `.tar.gz` packaging, importer secret scan, and `SHA256SUMS` | **Automated**          | `npm run package:release` scans staged `import-anmdmr` via `scanDirectory` (`scripts/scan-dist-secrets.mjs`, allowing npm `package-lock.json` SHA-512 integrity fields only) before archiving and fails closed on credential shapes; `sha256sum -c SHA256SUMS.txt` runs after packaging and again in `attest-and-publish`. |
| SLSA build provenance attestation                                         | **Automated**          | `actions/attest-build-provenance` attests both `.tar.gz` archives and `SHA256SUMS.txt` in `attest-and-publish` only after both `build-and-package` and `browser-tests` succeed.                                                                                                                                            |
| Cross-OS `Web checks` CI evidence (`web-checks.yml`) for exact commit SHA | **Manual**             | `release-artifacts.yml` runs `check:fast` and Ubuntu `browser-tests` on `v*` tags, but `web-checks.yml` (`ubuntu-24.04` + `windows-2025`) triggers on `pull_request`/`main` — confirm its `main` push run for the exact tag commit SHA.                                                                                    |
| Tag-to-SHA resolution and `main` ancestry check                           | **Manual**             | Maintainer resolves `<tag>` to its full commit SHA and confirms it is the intended reviewed commit on `main`.                                                                                                                                                                                                              |
| Local `SHA256SUMS.txt` and `gh attestation verify` check                  | **Manual**             | Maintainer verifies checksums and pins `gh attestation verify` to the signer workflow, tag ref, and commit SHA after download.                                                                                                                                                                                             |
| Node 22 smoke test, owner approval, and live post-deploy verification     | **Manual**             | Packaging, inline gates, and attestation do not grant deployment approval, do not deploy, and do not replace section 6.1 header checks or section 10.2–10.7 gates.                                                                                                                                                         |

Additional standing limits (do not assume guarantees not present):

- `attest-and-publish` currently declares `contents: write`, `id-token: write`,
  and `attestations: write` at job scope even on `workflow_dispatch` dry runs
  (only the `gh release create` step is conditioned on `v*` tag pushes).
- Although the publish step is named "Publish immutable GitHub Release for
  version tag", `--verify-tag` only checks that the remote tag exists; true
  release immutability depends on repository/GitHub Release protection settings,
  not the workflow file alone.

#### Manual verification procedure (read-only)

Use Bash with Git, authenticated GitHub CLI 2.68.0 or later, GNU
`sha256sum`, `mktemp`, and `tar`. GitHub CLI 2.68.0 introduced both
`--source-ref` and `--source-digest`. Use the repository-pinned Node runtime
for the importer credential scan. Start from a full checkout with `origin`
pointing to `Mujadarah/InterMED`. Save the verification block and the desired
extraction block below as one Bash script, then run it with `bash` from the
checkout. Any failed command stops the script.

```bash
set -euo pipefail

REPO="Mujadarah/InterMED"
REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"
SIGNER_WORKFLOW="$REPO/.github/workflows/release-artifacts.yml"
read -r -p "Published version tag: " TAG
if [[ ! "$TAG" =~ ^v[0-9A-Za-z._-]+$ ]]; then
  echo "Expected a version tag starting with v." >&2
  exit 1
fi
TAG_REF="refs/tags/$TAG"

# Resolve the tag (including annotated tags) and check it against fetched main.
git fetch --no-tags origin "refs/heads/main:refs/remotes/origin/main" "$TAG_REF:$TAG_REF"
COMMIT_SHA="$(git rev-parse --verify "${TAG_REF}^{commit}")"
if ! git merge-base --is-ancestor "$COMMIT_SHA" refs/remotes/origin/main; then
  echo "Could not confirm $COMMIT_SHA is on origin/main." >&2
  exit 1
fi
printf 'Tag %s resolves to %s on origin/main.\n' "$TAG" "$COMMIT_SHA"

PUBLISHED_TAG="$(gh release view "$TAG" --repo "$REPO" --json tagName,isDraft \
  --jq 'select(.isDraft == false) | .tagName')"
if [[ "$PUBLISHED_TAG" != "$TAG" ]]; then
  echo "No published release for $TAG." >&2
  exit 1
fi

# Require successful main-push Web checks and a successful release tag-push run.
WEB_RUN_ID="$(gh run list --repo "$REPO" --workflow web-checks.yml \
  --branch main --event push --status success --commit "$COMMIT_SHA" \
  --json databaseId --jq '.[0].databaseId // empty')"
RELEASE_RUN_ID="$(gh run list --repo "$REPO" --workflow release-artifacts.yml \
  --branch "$TAG" --event push --status success --commit "$COMMIT_SHA" \
  --json databaseId --jq '.[0].databaseId // empty')"
: "${WEB_RUN_ID:?No successful Web checks push run on main for the tag commit}"
: "${RELEASE_RUN_ID:?No successful Release artifacts push run for the tag commit}"

gh run view "$WEB_RUN_ID" --repo "$REPO"
gh run view "$RELEASE_RUN_ID" --repo "$REPO"
# Confirm Fast checks, Browser tests, and Verify succeeded for both Ubuntu
# and Windows, and confirm the tag resolves to the intended reviewed commit.
read -r -p "After confirming those checks, enter the reviewed commit SHA: " REVIEWED_SHA
if [[ "$REVIEWED_SHA" != "$COMMIT_SHA" ]]; then
  echo "Reviewed SHA does not match the tag commit." >&2
  exit 1
fi

# Only downloaded assets and their extracted contents go in scratch space.
ARTIFACT_DIR="$(mktemp -d /tmp/intermed-release.XXXXXXXX)"
WEB_ARCHIVE="intermed-web-$TAG.tar.gz"
IMPORTER_ARCHIVE="intermed-import-anmdmr-$TAG.tar.gz"
gh release download "$TAG" --repo "$REPO" --dir "$ARTIFACT_DIR" \
  --pattern "$WEB_ARCHIVE" --pattern "$IMPORTER_ARCHIVE" --pattern "SHA256SUMS.txt"

# Verify both archives against the checksum manifest.
(cd "$ARTIFACT_DIR" && sha256sum --check --strict SHA256SUMS.txt)

# Verify provenance for both archives and the checksum manifest.
for file in "$WEB_ARCHIVE" "$IMPORTER_ARCHIVE" "SHA256SUMS.txt"; do
  gh attestation verify "$ARTIFACT_DIR/$file" \
    --repo "$REPO" \
    --signer-workflow "$SIGNER_WORKFLOW" \
    --source-ref "$TAG_REF" \
    --source-digest "$COMMIT_SHA"
done
```

After all checks pass, extract the bundle you intend to use. For the web bundle:

```bash
WEB_DIST="$ARTIFACT_DIR/intermed-web-dist"
mkdir "$WEB_DIST"
tar -xzf "$ARTIFACT_DIR/$WEB_ARCHIVE" -C "$WEB_DIST"
printf 'Verified web bundle: %s\n' "$WEB_DIST"
```

For the importer, extract the archive (and optionally re-run the credential-shape
scan locally as defense-in-depth; `package:release` already scanned the staged
`import-anmdmr` bundle before archiving). Run the Node 22 smoke test before
requesting deployment approval.

```bash
IMPORTER_DIST="$ARTIFACT_DIR/intermed-importer-function"
mkdir "$IMPORTER_DIST"
tar -xzf "$ARTIFACT_DIR/$IMPORTER_ARCHIVE" -C "$IMPORTER_DIST"
node "$REPO_ROOT/scripts/scan-dist-secrets.mjs" "$IMPORTER_DIST"
printf 'Verified importer bundle: %s\n' "$IMPORTER_DIST"
```

## 7. Rollback

### 7.1 Shell rollback

> **NOT YET EXECUTED — requires maintainer approval**

```powershell
npx --yes appwrite-cli@28.1.0 sites list-deployments --site-id intermed-web-prod
npx --yes appwrite-cli@28.1.0 sites update-site-deployment --site-id intermed-web-prod --deployment-id <RETAINED_HEALTHY_DEPLOYMENT_ID>
```

Retain at least the previous healthy deployment; never activate a knowingly
corrupted artifact. Verify the rolled-back shell identity on `/status` and
re-run the offline launch check.

### 7.2 Function rollback

> **NOT YET EXECUTED — requires maintainer approval**

```powershell
npx --yes appwrite-cli@28.1.0 functions list-deployments --function-id import-anmdmr
npx --yes appwrite-cli@28.1.0 functions update-function-deployment --function-id import-anmdmr --deployment-id <RETAINED_DEPLOYMENT_ID>
```

### 7.3 Dataset publication rollback

Published generations are immutable. To withdraw a bad generation: mark its
`dataset-versions` row `withdrawn`, remove its bundle file from
`published-datasets`, and re-point the publication to the `previousVersionId`
generation. Copies already downloaded by clients cannot be recalled.

> **NOT YET EXECUTED — requires maintainer approval**

```powershell
npx --yes appwrite-cli@28.1.0 tablesdb update-row --database-id intermed-datasets --table-id dataset-versions --row-id <BAD_VERSION_ID> --data '{"status":"withdrawn"}'
npx --yes appwrite-cli@28.1.0 storage delete-file --bucket-id published-datasets --file-id <BAD_FILE_ID>
npx --yes appwrite-cli@28.1.0 tablesdb get-row --database-id intermed-datasets --table-id dataset-versions --row-id <PREVIOUS_VERSION_ID>
```

Then re-run the unauthenticated manifest read and confirm it serves the previous
generation, and record the withdrawal with its reason and approver.

## 8. Restore drill, retention and operations (open before production)

| Item                  | Requirement                                                                                         | Status                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Backup/restore drill  | Export the database and a bucket, restore into a scratch project, verify checksums and counts (R15) | Not scheduled — needs approval                         |
| Retention             | Raw snapshots and quarantine: agreed retention; run logs: bounded size and rotation                 | Not assigned                                           |
| Source failure alerts | Alert on failed/empty/suspicious imports and rights expiry                                          | Not assigned                                           |
| Release approver      | Named approver for publication and deployment                                                       | Not assigned                                           |
| Cost monitoring       | Quota/cost thresholds for both projects                                                             | Student Pack slots full; production capacity undecided |
| Incident owner        | Named owner and contact for rollback/incidents                                                      | Not assigned                                           |
| Rate limits           | Per-function limits for any future public function (R125)                                           | Not applicable until a public function exists          |
| Key rotation          | Rotate on staff change/exposure; audit key list quarterly                                           | Not scheduled                                          |

## 9. Secrets incident response (summary)

Rotate the exposed key in the Console, delete the old key, review usage logs for
the exposure window, check the repository history and build output with the
secret scan (`npx vitest run tests/appwrite-config-secrets.test.ts`), and record
the incident with dates, scope and approver. Software rollback cannot erase
copies already distributed. Never commit recovered key material into evidence
logs.

## 10. Milestone 5 synthetic importer — concrete future owner-approved procedure

> **NOTHING IN THIS SECTION HAS BEEN EXECUTED.** Every step needs its own
> written owner approval, and each approval is recorded separately. The live
> `import-anmdmr` Function is still the deliberate 501 stub; no M5 live check,
> staging, execution, deployment, publication, cleanup, or **schema migration**
> has been authorized or run. **M5 acceptance is not claimed**: the handler
> repair is verified offline at `01f7a4556e17608edb0865bacb3d421d23550847`
> (root immutable full: 634 tests / 38 files / 135 browser, exit 0, Node
> `v24.21.0` / npm `11.19.0` and official Node `v22.23.2`, including the real
> compiled Node 22 stage → publish → retry path and the real public-reader
> canonical round trip), and the final combined root run at `4cbc9ed` with M6
> main merged also passed (734 / 46 / 150, exit 0); the **final independent
> whole-patch static review at `4cbc9ed` is ACCEPTED at 0 reproducible blockers**
> (bounded `git log` / `git diff` / patch analysis) while **CI/PR are pending** —
> and that accepted review was **superseded by two root-confirmed findings**
> (**F1** stale-baseline resume bypass, **F11** asymmetric stored-manifest
> `recordCounts`) plus the **F9** stale comment — all three **now repaired and
> root-verified at `9a40644`** (root full **744 / 47 / 150, exit 0**) with the
> **focused repair review ACCEPTED for the repair scope only**; **CI/PR are
> still pending**, so nothing here is ready, and section 10.0.1 records the
> **F2** lock recovery prerequisite. The optional nullable-512 unique index and
> 512 widenings, plus the canonical `datasetVersionId` data-access mapping,
> stay **PR-flagged** and need **separate owner approval** for any live
> migration.
> The superseded `0c16177` root failure (5 of 598) and the `0266d8` RED run
> (whose middle "canonical must equal the physical `$id`" assertion is an
> invalid root assumption) are preserved as history. The owner-approved M6
> coordination issue **is posted**: <https://github.com/Mujadarah/InterMED/issues/12>;
> its two gaps (the FNV-only versus public SHA-256 hard reject and the
> `invalid-unit` / `ambiguous-decimal` note handling) are **not fixed here**, and
> root's portable repro rerun is RED 3/3 as expected with the temporary test
> removed. Commands
> below are exact Appwrite CLI **28.1.0**
> invocations (verified with `--help` and the public CLI docs on 2026-10-07) and
> match the handler schema actually implemented in the handler worktree; confirm
> each flag with `npx --yes appwrite-cli@28.1.0 <command> --help` at execution
> time and record the exact invocation. All examples use fictional synthetic
> material only, contain **no key values**, and are not executable evidence.

**Credential rules (owner terminal only).** The owner authenticates with the
interactive `login` command in their own terminal. A key never appears in a
command line argument, a log, a file, or this runbook; `--show-secrets` is never
used; `appwrite client --key …` (non-interactive key mode) is deliberately **not**
used here. The Function's `INTERMED_SERVER_KEY` is an I/O credential the owner
provisions through the Console function-variables screen in their own
authenticated session (never via a CLI `--value` flag). Public `execute: []`
stays unchanged.

### Storage-schema prerequisite (development verified 2026-10-09)

> **PREREQUISITE BEFORE 10.3 (deploy) AND BEFORE ANY NEW PUBLICATION.**
> **The separately approved schema migration is executed and verified in
> `intermed-dev` against `d770ced`.** See the
> [dated migration report](LIVE_SCHEMA_MIGRATION_2026-10-09.md) and its command
> records. Historical "nothing executed" statements in section 10 remain
> applicable to deployment, imports and publication. Production was not touched.

The migration applied, in `intermed-dev` only, under its own written owner
approval, separate from 10.1–10.8:

- `dataset-versions.datasetVersionId` — **optional** string column, max **512**,
  with the **nullable** unique index `datasetVersionId_unique` on
  `datasetVersionId`.
- `dataset-bundles.datasetVersionId` — capacity extended to **512**, and
  `dataset-versions.previousVersionId` — capacity extended to **512**, so
  canonical `dv U+001Fsource U+001Fgenkey` ids fit.
- Physical row `$id` values are **unchanged** (safe, `≤ 36`,
  `/^[A-Za-z0-9._-]{1,36}$/`); no existing row, bucket, permission, or manifest
  field is rewritten.

Ordering and safety rules:

1. Show the targeted plan, then capture the complete live table/column/index
   definitions and row counts into scratch evidence before changes. Compare
   against the reviewed development config; stop on unrelated drift. Use the
   targeted commands below rather than a broad `push tables --all`. Stop on an
   in-place resize rejection; never drop/recreate a populated column or
   backfill existing rows without separate approval.
2. Verify read-only afterwards: the new column and index exist, existing rows
   read back with `datasetVersionId: null`, and the public list envelope is
   unchanged. Legacy M3 published rows without the canonical attribute stay a
   **bounded legacy fallback** — the reader uses `$id` only when the attribute
   is missing or `null` and **rejects** a present-but-malformed value.
3. **No deploy (10.3) and no publication (10.6) may run before this migration
   is applied and verified**, because a new publication persists the canonical
   `datasetVersionId` on its descriptor and manifest rows.
4. Rollback is metadata-only and needs its own approval: the canonical column
   is additive, and no published object is created or deleted by the migration.

CLI `28.1.0` requires `--xdefault` for REST `update-varchar-column`, but represents
that argument as a string. The initial invocation without it failed locally
before any API call. To preserve the existing **null** defaults, the executed
resize procedure used the same authenticated CLI's GraphQL service with an
explicit GraphQL `null`. Both resizes returned `status: available`; neither
column nor the existing bundle index was dropped/recreated.

```powershell
$config = 'infra/appwrite/appwrite.config.development.json'
$previous = 'mutation { tablesDBUpdateVarcharColumn(databaseId: "intermed-datasets", tableId: "dataset-versions", key: "previousVersionId", required: false, default: null, size: 512) { key size required default status } }'
$bundle = 'mutation { tablesDBUpdateVarcharColumn(databaseId: "intermed-datasets", tableId: "dataset-bundles", key: "datasetVersionId", required: true, default: null, size: 512) { key size required default status } }'
# Windows npx.cmd requires escaping embedded quotes in the native argument.
$previousArgument = $previous.Replace('"', '\"')
$bundleArgument = $bundle.Replace('"', '\"')
npx.cmd --yes appwrite-cli@28.1.0 graphql query --query $previousArgument --config-file $config --raw
npx.cmd --yes appwrite-cli@28.1.0 graphql query --query $bundleArgument --config-file $config --raw
npx.cmd --yes appwrite-cli@28.1.0 tablesdb create-varchar-column --database-id intermed-datasets --table-id dataset-versions --key datasetVersionId --size 512 --required=false --array=false --encrypt=false --config-file $config --raw
# Poll get-column until available before creating the index.
npx.cmd --yes appwrite-cli@28.1.0 tablesdb create-index --database-id intermed-datasets --table-id dataset-versions --key datasetVersionId_unique --type unique --columns datasetVersionId --config-file $config --raw
# Poll get-index until available, then perform complete readback/comparison.
```

Inspect both the CLI exit code **and** GraphQL `errors`: a GraphQL validation
failure can return CLI exit 0. Never pass the literal string `"null"` or an empty
string as a substitute for a null default. Do not rerun the additive commands
when the column/index already exists; read current state and skip satisfied
operations. These are the dated executed commands, not blanket future approval.

Post-migration verification compares every declared table, column and index
property, counts, full index lengths and availability; server-generated
metadata and unspecified defaults are excluded. All declared types, sizes,
required/array flags, enum elements, index columns/orders, permissions and row
security matched. Both public rows retained their IDs, data, permissions and
timestamps; the new manifest field remained null, and the reader fallback
passed. No backfill was performed.

The bounded anonymous rerun returned 27 strict passes and six
`404 row_not_found` results for updates/deletes against fresh nonexistent row
IDs. Those six remain inconclusive authorization checks, not passes or masked
refusals. No existing row was addressed by a write/delete request, no unexpected
write succeeded, and no disposable guard was provisioned. The historical
nonempty 39-check matrix was not repeated. Function execution denial returned
401 and the live `execute: []` and deployment ID remained unchanged. Deployment,
live import and production creation each require separate approval.

### 10.0 Verified handler contract (source of truth for the steps below)

Documented from the handler source at `0c16177`; the repaired head is
`01f7a4556e17608edb0865bacb3d421d23550847` (offline-verified, root full exit 0) — **re-read the source at `01f7a45` before executing**, and confirm any
bound it changed. In particular the `01f7a45` API report states that
`isVersionId` accepts canonical ids up to **512** characters including `U+001F`
and rejects control codes `< 0x20` and `0x7F`, which widens the `≤ 256`
`candidateVersionId` bound recorded below from `0c16177`:

- Trusted runtime context (read from environment only, no header fallback):
  `APPWRITE_ENDPOINT` must be `https://fra.cloud.appwrite.io/v1`,
  `APPWRITE_FUNCTION_PROJECT_ID` must be `intermed-dev`,
  `APPWRITE_FUNCTION_ID` must be `import-anmdmr`. `INTERMED_SERVER_KEY` must
  exist. `INTERMED_SYNTHETIC_PUBLISH_ENABLED` must be exactly `true` or any
  `op-publish-…` reference fails `publication-disabled`.
- Request envelope: `POST` with body exactly `{"operationId":"<reference>"}`
  (≤ 2048 bytes). Reference pattern `^op-(stage|publish)-[a-z0-9][a-z0-9-]{0,43}$`;
  the `op-stage-`/`op-publish-` prefix binds the operation kind.
- Authority document: one owner-created private JSON file in the
  `import-run-logs` bucket, file name exactly
  `op-intent-v1.<operationId>.json`, file id `oid1<32 hex>` where the hex is the
  first 32 characters of
  `sha256("intermed-op-intent-file/v1|<operationId>")`. Any other name is
  rejected.
- Stage intent (`"purpose": "intermed-synthetic-stage/v1"`), exact keys:
  `purpose`, `operationId` (`op-stage-…`), `issuedAt` (UTC instant
  `YYYY-MM-DDTHH:MM:SS[.mmm]Z`), `dataset` (≤ 100), `syntheticOnly: true`,
  `rawSnapshotFileId` (≤ 36, `[a-zA-Z0-9][a-zA-Z0-9.\-_]*`), `rawSnapshotSha256`
  (64 lowercase hex), `config`.
- Publish intent (`"purpose": "intermed-synthetic-publish/v1"`), exact keys:
  `purpose`, `operationId` (`op-publish-…`), `stageOperationId` (`op-stage-…`),
  `issuedAt`, `dataset`, `version` (≤ 100), `candidateVersionId` (≤ 256),
  `candidateSha256`, `rawSnapshotSha256` (both 64 lowercase hex),
  `baselineVersionId` + `baselineFingerprint` (both `null` for a first
  generation, otherwise `sha256:<64 hex>`), `approvedBy` (≤ 200),
  `approvalReference` (≤ 500), `approvedAt` (UTC instant — this value pins the
  publication time so retries present the identical publication),
  `operationalApproval: true`, `largeRemovalApproval` (boolean), `config`.
- `config` (exact 11 keys): `sourceKey` (≤ 100), `sourceVersion` (≤ 200),
  `schemaVersion` (≤ 50), `importerVersion` (≤ 50), `parserVersion` (≤ 50),
  `parserEncoding` (`utf-8`/`utf8`/`windows-1250`), `syntheticAllowlist`
  (1–20 keys, includes `sourceKey`), `largeRemovalCount` (integer 1–1000000),
  `largeRemovalPercent` (0–100), `maxRawBytes` (integer 1–5242880), `maxRows`
  (integer 1–1000000).
- Handler-written evidence (never owner-written): `candidate-v1.<cnd1…>.json`,
  `stage-review-v1.<rev1…>.json`, `quarantine-v1.<reason>.raw`, and the
  `import-runs` run row.
- Responses carry constant codes only: `staged`, `quarantined`, `published`,
  `already-published` (200); `envelope-invalid` (400); `method-not-allowed`
  (405); `runtime-credential-missing` (401); `runtime-context-rejected`,
  `publication-disabled`, `operation-rejected` (403); `operation-unknown`
  (404); `publication-busy`, `publication-collision`, `stale-baseline` (409);
  `backend-error`, `operation-failed` (500). Bodies add only 12-hex derived
  refs (`operationRef`, `runRef`, `datasetVersionRef`) and a bounded summary.

### 10.0.1 Publication-lock owner recovery (F2) — prerequisite, NOT EXECUTED

The persistent `lock` row in the `import-runs` table is **deliberate
fail-closed behavior**: the publisher never steals a lock, so if an instance
dies between acquire and release every later publish returns `publication-busy`
(409) until the owner removes that one row. **Never use TTL-based lock
stealing, and never execute anything from this subsection from this document —
nothing here has been executed.** Each step below needs its own written owner
approval, recorded separately:

1. **Prevent new executions** and **prove that no running or paused old
   publisher can resume**, before anything is inspected or changed.
2. **Inspect, owner-only and read-only,** the exact lock record at
   `intermed-dev` / `intermed-datasets` / `import-runs` / `lock`.
3. **Separately approve deletion of only that lock row** — no other row, no
   publication or run data.
4. **Verify the lock row is absent**, then permit **one** already-approved
   retry and verify its outcome before any further execution.

Any CLI flag used later can have its syntax checked offline with
`npx --yes appwrite-cli@28.1.0 <command> --help`; no command in this
subsection is an executable instruction here.

### 10.1 Preconditions (no cloud change)

Written owner approval naming environment (`intermed-dev` only), scope, the
reviewed commit, and the approver. Then, in the owner's own terminal:

```powershell
npx --yes appwrite-cli@28.1.0 -v
npx --yes appwrite-cli@28.1.0 client --endpoint https://fra.cloud.appwrite.io/v1
npx --yes appwrite-cli@28.1.0 login
npx --yes appwrite-cli@28.1.0 whoami
```

`login` is interactive and stores a session; no key is placed on any command
line. Never run `appwrite init project` against the committed configuration.

### 10.2 Obtain a verified artifact outside the tracked tree (CI release bundle or local build)

Preferred path: complete the full release verification gate, importer
extraction, and credential-shape scan in
[section 6.3](#63-release-artifact-verification-ci-packaged-bundles). Use the
verified `$IMPORTER_DIST` as the importer artifact directory.

Local fallback: with the pinned Node, from the reviewed commit; the builder writes
into the system temp directory by default, so the artifact stays **outside** the
tracked tree (entry `src/main.js`, matching `entrypoint: "src/main.js"` in the
configuration as code):

```powershell
node scripts/build-importer-function.mjs
# prints: Artifact built successfully: <temp>/intermed-importer-function-XXXXXX
```

Smoke-test that artifact on Node 22 before any deployment step and record the
result. Do not copy the artifact into the repository.

### 10.3 Approval 1 — deploy the reviewed Function to `intermed-dev` only

Run these from the artifact's parent directory (`--code` must be inside the
current directory) so the package is the fresh temp artifact, never repository
source. Explicit function id, explicit development config.

The install command is `npm ci --ignore-scripts`: lockfile integrity pins the
dependency tree, but a fresh Appwrite host starts with **no npm cache** (for
example no `zod`), so `--offline` would fail with `ENOTCACHED`. **Network
dependency retrieval is therefore required** for this deployment install, and
the **offline smoke tests seed the cache explicitly** as a separate local step —
an offline smoke result is not a deployment result. Nothing in this subsection
has been executed: **no deployment and no schema approval or execution is
claimed here**, and each live change keeps its own owner approval (10.3 is
Approval 1).

```powershell
cd <temp>
npx --yes appwrite-cli@28.1.0 functions create-deployment --function-id import-anmdmr --code <temp>/intermed-importer-function-XXXXXX --entrypoint src/main.js --commands "npm ci --ignore-scripts" --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 functions get-deployment --function-id import-anmdmr --deployment-id <DEPLOYMENT_ID> --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 functions update-function-deployment --function-id import-anmdmr --deployment-id <DEPLOYMENT_ID> --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 functions get --function-id import-anmdmr --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
```

Then, in the Console (owner session), create the function variables
`INTERMED_SERVER_KEY` (secret value entered only in the Console) and leave
`INTERMED_SYNTHETIC_PUBLISH_ENABLED` unset until publication approval. Confirm
`execute` is still `[]`. Deployment is not staging and not publication.

### 10.4 Approval 2 — private synthetic raw snapshot and stage intent

Use only fictional synthetic fixture material (for example `Synthetica`,
`Fictivol`, `Placebex`) in a placeholder-format snapshot. Hash and upload the
raw bytes to the private `raw-sources` bucket (bucket `$permissions: []`,
`fileSecurity: false`):

```powershell
node -e "const f=require('node:fs'),c=require('node:crypto');console.log(c.createHash('sha256').update(f.readFileSync(process.argv[1])).digest('hex'))" <temp>/synthetic-snapshot.json
npx --yes appwrite-cli@28.1.0 storage create-file --bucket-id raw-sources --file-id synth-raw-2026-10-07-a --file <temp>/synthetic-snapshot.json --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
```

Derive the reserved intent file id and write the stage intent JSON locally
(exact schema in 10.0; fictional values only), then upload it to the private
`import-run-logs` bucket under its reserved name:

```powershell
node -e "const c=require('node:crypto');const op='op-stage-synth-2026-10-07-a';console.log('oid1'+c.createHash('sha256').update('intermed-op-intent-file/v1|'+op).digest('hex').slice(0,32))"
npx --yes appwrite-cli@28.1.0 storage create-file --bucket-id import-run-logs --file-id <OID1_RESULT> --file <temp>/op-intent-v1.op-stage-synth-2026-10-07-a.json --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
```

Execute the staged operation (body is exactly the one reference):

```powershell
npx --yes appwrite-cli@28.1.0 functions create-execution --function-id import-anmdmr --body "{\"operationId\":\"op-stage-synth-2026-10-07-a\"}" --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 functions get-execution --function-id import-anmdmr --execution-id <EXECUTION_ID> --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
```

Expected: `staged` or `quarantined` with bounded summary only. A quarantined
run is recorded privately and never proceeds to publication.

### 10.5 Human diff review (read-only, mandatory before any publication)

Download the handler-written candidate and stage review and inspect the diff,
counts, provenance, encodings, and checksums. Record the human decision with
actor, reference, and timestamp — the publish intent must copy these exactly.

```powershell
npx --yes appwrite-cli@28.1.0 storage list-files --bucket-id import-run-logs --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 storage get-file-download --bucket-id import-run-logs --file-id <CANDIDATE_FILE_ID> --destination <temp>/candidate.json --config-file <repo>/infra/appwrite/appwrite.config.development.json
npx --yes appwrite-cli@28.1.0 storage get-file-download --bucket-id import-run-logs --file-id <REVIEW_FILE_ID> --destination <temp>/stage-review.json --config-file <repo>/infra/appwrite/appwrite.config.development.json
```

### 10.6 Approval 3 — one bounded publication (separate approval only)

Only after an approved diff review: turn on the publish flag in the Console
function variables (`INTERMED_SYNTHETIC_PUBLISH_ENABLED` exactly `true`), write
the publish intent (exact schema in 10.0; `approvedAt` pins the publication
time; `candidateVersionId`, `candidateSha256`, `stageOperationId`, and the
baseline binding copy the reviewed values), then upload it under its reserved
name. The intent file id is derived from the `operationId`, so the publish
intent gets **its own id** (`<PUBLISH_OID1_RESULT>` below), **distinct from the
stage intent's `<OID1_RESULT>`** in 10.4 — never reuse the stage file id — and
execute:

```powershell
node -e "const c=require('node:crypto');const op='op-publish-synth-2026-10-07-a';console.log('oid1'+c.createHash('sha256').update('intermed-op-intent-file/v1|'+op).digest('hex').slice(0,32))"
npx --yes appwrite-cli@28.1.0 storage create-file --bucket-id import-run-logs --file-id <PUBLISH_OID1_RESULT> --file <temp>/op-intent-v1.op-publish-synth-2026-10-07-a.json --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 functions create-execution --function-id import-anmdmr --body "{\"operationId\":\"op-publish-synth-2026-10-07-a\"}" --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
```

Expected: `published` or `already-published` (an identical retry), or a
fail-closed `operation-rejected` / `publication-collision` / `stale-baseline` /
`publication-busy`. The handler writes immutable bundle first, descriptor
second, manifest last, and never updates or deletes a prior generation. Turn
the publish flag back off afterwards. **No publication is authorized now.**

### 10.7 Approval 4 — read-only post-verification

Read-only checks only (no update, no delete):

```powershell
npx --yes appwrite-cli@28.1.0 tablesdb get-row --database-id intermed-datasets --table-id dataset-versions --row-id <GENERATION_ROW_ID> --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 tablesdb get-row --database-id intermed-datasets --table-id dataset-bundles --row-id <BUNDLE_ROW_ID> --config-file <repo>/infra/appwrite/appwrite.config.development.json --json
npx --yes appwrite-cli@28.1.0 storage get-file-view --bucket-id published-datasets --file-id <BUNDLE_FILE_ID> --destination <temp>/published-bundle.json --config-file <repo>/infra/appwrite/appwrite.config.development.json
```

Compare bytes, sizes, `sha256:<64 hex>` checksums, counts, and provenance with
the reviewed candidate and with the anonymous public read (section 5). Rollback
(7.3) is the only withdrawal path and is separately approved.

### 10.8 Standing limits

No key values or environment examples are stored anywhere; no production
project, billing change, Shell Test change, CSP change, or client grant is part
of Milestone 5. Source rights remain `not-approved` and clinical references
`not-reviewed`: synthetic staging never implies publication rights. The exact
step order above may change with the final handler report; re-read the handler
schema (10.0) before any execution.
