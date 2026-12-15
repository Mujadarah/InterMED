# InterMED contributor and agent guide

Read [plan/README.md](plan/README.md), [CONTRIBUTING.md](CONTRIBUTING.md), [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md), and [docs/PRIVACY.md](docs/PRIVACY.md) for controlling product scope, architecture boundaries, clinical safety, and full setup details. This file summarizes local CI parity and browser CI triage without duplicating those documents.

## Local CI parity

CI runs in [.github/workflows/web-checks.yml](.github/workflows/web-checks.yml) on `ubuntu-24.04` and `windows-2025` for `pull_request`, `main`, and scheduled audits, and in [.github/workflows/release-artifacts.yml](.github/workflows/release-artifacts.yml) on `ubuntu-24.04` for `v*` tag pushes and manual release dispatches (`build-and-package` runs `npm run check:fast` and `npm run package:release` with automated staged `import-anmdmr` credential scanning, while `browser-tests` runs `npm run test:browser` on Ubuntu before `attest-and-publish`).

### Required runtimes

- **Primary runtime (first on `PATH`)**: Node `24.21.0` with bundled npm `11.19.0` (pinned in `.node-version`, `.nvmrc`, and `package.json`).
- **Secondary Node 22 runtime (required for `npm run test` / `npm run check:fast` / `npm run check`)**: export an independent official Node `22.23.2` executable via `INTERMED_NODE22_RUNTIME`.
  - Point to the actual binary (`<node22-install>\node.exe` on Windows or `<node22-install>/bin/node` on POSIX), not a directory or shim.
  - `tests/importer/handler-artifact-flow.test.ts` fails immediately rather than skipping when `INTERMED_NODE22_RUNTIME` is unset or not runnable.
  - See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#secondary-node-22-runtime-for-the-compiled-artifact-test) for exact shell commands.

### Command-to-CI mapping

| Local command                                                                                                                                                        | CI job (`web-checks.yml` / `release-artifacts.yml`)                  | Notes                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `npm ci --no-fund`                                                                                                                                                   | `Fast checks`, `Browser tests`, `build-and-package`, `browser-tests` | Lockfile-only install; do not create unmonitored nested lockfiles                                                           |
| `npm run audit:lockfiles -- --audit-level=high`                                                                                                                      | `Fast checks`                                                        | Discovers all committed `package-lock.json` files, checks `.github/dependabot.yml`, audits                                  |
| `npm run audit:lockfiles -- --audit-level=low`                                                                                                                       | `Fast checks` (`check:fast`), `Scheduled`, `build-and-package`       | Audits root, importer, and `infra/appwrite/toolchain-lock/*` lockfiles at `--audit-level=low`                               |
| `npx vitest run tests/lockfile-audit.test.ts tests/appwrite-pinned-toolchain.test.ts tests/appwrite-config-permissions.test.ts tests/appwrite-sites-install.test.ts` | `Fast checks` (`test`), `build-and-package` (`test`)                 | Offline Dependabot coverage, runtime pin parity, and dev-to-prod Appwrite config parity                                     |
| `npm run check:fast`                                                                                                                                                 | `Fast checks`, `build-and-package`                                   | Requires `INTERMED_NODE22_RUNTIME`; runs format, lint, tsc, tests, boundaries, low-level lockfile audit, build, `scan:dist` |
| `npm run build && npm run test:browser`                                                                                                                              | `Browser tests`, `release-artifacts.yml` `browser-tests` (Ubuntu)    | Requires `npx playwright install --with-deps chromium webkit` once                                                          |
| `npm run package:release`                                                                                                                                            | `release-artifacts.yml` `build-and-package`                          | Scans staged `import-anmdmr` for credential shapes before archiving deterministic `.tar.gz` bundles and `SHA256SUMS.txt`    |
| `npm run check`                                                                                                                                                      | `Fast checks` + `Browser tests`                                      | Full local gate before opening or updating a PR                                                                             |
| `npm run hooks:pre-commit` (or `npm run hooks:install`)                                                                                                              | Local pre-commit guardrail                                           | Checks staged files without needing Node 22 or Playwright                                                                   |

Keep `npm run format:check`, `npm run lint` (`--max-warnings 0`), `npm run typecheck`, `npm run test`, `npm run check:boundaries`, `npm run scan:dist`, and `npm run test:browser` green without weakening rules, timeouts, retries, or assertions.

## Browser CI triage

`Browser tests` runs `playwright.config.ts` with 3 projects (`chromium-desktop`, `webkit-phone`, `webkit-tablet`), `workers: 3`, `retries: 0`, and two Vite `webServer` entries (`127.0.0.1:5174` dev and `127.0.0.1:4173` preview). Keep distinct failure modes separate when triaging:

- **Windows post-test cancellation at the 25-minute job limit** (when `Browser tests (windows-2025)` reaches the 25m0s timeout in `Run browser tests`, whereas healthy Windows runs finish in ~3.5–5.5m):
  - Inspect the `Diagnose Windows browser cancellation` step in the cancelled job log (runs only when `cancelled() && runner.os == 'Windows'`). It lists surviving `node`, `esbuild`, `chrome`, `chromium`, `webkit`, `playwright`, `cmd`, and `pwsh` processes plus any listeners on ports `4173` and `5174`.
  - To inspect normal `webServer` startup and teardown locally, run `DEBUG=pw:webserver npx playwright test tests/browser/shell.spec.ts --project=chromium-desktop` and confirm nothing remains listening on `127.0.0.1:4173` or `127.0.0.1:5174` after exit.
  - Note: `Upload Playwright failure traces` runs on `failure()`, not `cancelled()`.
- **Per-test browser timeouts (for example, Ubuntu WebKit per-test timeouts)**:
  - These fail fast during test execution (not at the 25-minute job limit) and upload the `playwright-traces-<os>` artifact from `test-results/`. Inspect the failing spec and uploaded Playwright trace rather than grouping it with Windows shutdown cancellations.
