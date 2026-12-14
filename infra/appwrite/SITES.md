# Appwrite Sites settings (documented, not applied)

These are the intended Sites settings for the InterMED web PWA. They are
recorded as code in the `sites` entries of
[`appwrite.config.development.json`](appwrite.config.development.json) and
[`appwrite.config.production.json`](appwrite.config.production.json) and as the
table below. **No site is created, updated or deployed by this milestone.**

The existing Milestone 2 static test site (project `6ac4b25b0012379cf3d0`, site
`6ac4b3550003a26eea02`, origin `intermed-shell-test.appwrite.network`) hosts the
development shell and is **not touched**: the placeholder site IDs
`intermed-web-dev` / `intermed-web-prod` cannot address it, and the offline tests
assert that no live identifier appears in the configuration.

## GitHub and build settings

| Setting                | Intended value                                                                      | Notes                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| GitHub repository      | `Mujadarah/InterMED`                                                                | The repository already used by CI; connection requires a GitHub App authorization                          |
| Production branch      | `main`                                                                              | Production-branch commits deploy and activate; other branches build previews only                          |
| Root directory         | `../..` (repository root relative to `infra/appwrite`)                              | Matches CLI 28.1.0 `ResolveResourcePath("sites", path)` in both development and production configs         |
| Install command        | `node infra/appwrite/pinned-toolchain.mjs install`                                  | Lockfile-verified bootstrap of pinned Node `24.21.0` / npm `11.19.0`, then `npm ci --no-fund` at repo root |
| Build command          | `node infra/appwrite/pinned-toolchain.mjs build`                                    | Runs `npm run build --workspace @intermed/web` with the pinned toolchain                                   |
| Output directory       | `./apps/web/dist`                                                                   | Vite output for `apps/web` from the repository root                                                        |
| SPA deep-link fallback | `index.html` (`fallbackFile`)                                                       | Serves app HTML for `/status` and other deep links; matches the existing site                              |
| Adapter / rendering    | `static`                                                                            | Static SPA/PWA hosting; no server rendering                                                                |
| Framework              | `other`                                                                             | Same as the existing site's framework setting                                                              |
| Build runtime          | `node-22`                                                                           | Pinned build container identifier                                                                          |
| Build triggers         | branch filter `main`; path filter `apps/web/**`, `packages/**`, `infra/appwrite/**` | Avoids rebuilding for documentation-only commits                                                           |
| Environment variables  | none                                                                                | Frontend build variables are public-only and currently unset                                               |

**Monorepo note.** npm workspaces install from the repository root, which holds
the single root `package-lock.json`. Both the development and production site
configs use `node infra/appwrite/pinned-toolchain.mjs install` and
`node infra/appwrite/pinned-toolchain.mjs build` (and identical archive `ignore`
exclusions), and both `import-anmdmr` function entries use locked
`npm ci --ignore-scripts`: the launcher uses the host Node only to bootstrap
`npm@11.19.0` (and `node-win-x64@24.21.0` on Windows x64) at an isolated
temporary prefix outside the archive via lockfile-verified
`npm ci --prefix <prefix> --ignore-scripts --no-fund --no-audit` with `cwd` set
to the temporary prefix. Committed platform lockfiles under
`infra/appwrite/toolchain-lock/` (`linux-x64/` and `win32-x64/`) declare every
bootstrap package under `dependencies` with `sha512-` integrity hashes, and the
launcher validates those hashes and exact engine versions before copying the
lockfiles into the prefix and running `npm ci`. Because the container bootstrap
passes `--no-audit`, repository CI and `npm run check:fast` run
`npm run audit:lockfiles` to dynamically discover every committed
`package-lock.json` (including `infra/appwrite/functions/import-anmdmr` and
`infra/appwrite/toolchain-lock/*`), verify
`.github/dependabot.yml` coverage, and audit each lockfile. Automated Vitest
parity gates (`tests/lockfile-audit.test.ts`,
`tests/appwrite-pinned-toolchain.test.ts`,
`tests/appwrite-config-permissions.test.ts`, and
`tests/appwrite-sites-install.test.ts`) enforce exact runtime pin equality
across `.node-version`, root `package.json`, `pinned-toolchain.mjs`, and
platform lockfiles, as well as structural parity between
`appwrite.config.development.json` and `appwrite.config.production.json`
outside the explicit environment allowlist (`projectId`, site `$id`, and site
`name`). Running `npm ci` with `cwd` at
the temporary prefix avoids root `.npmrc` (`engine-strict=true`) on the
`node-22` container, while the workspace install still runs from the repository
root and enforces root `.npmrc`. On Linux x64 it also downloads the official
Node `24.21.0` musl gzip artifact from
`https://nodejs.org/dist/v24.21.0/node-v24.21.0-linux-x64-musl.tar.gz`, verifies
SHA-256
`3d63405f c65a0d2d 2976c1f0 bc2fd27b b0bd0721 2469e705 aac3f03a e5ab4c9c`
(remove spaces before comparing), validates archive paths, and only then
extracts it with the host's `tar`. The launcher then verifies both versions and
invokes the absolute extracted Node executable with the absolute `npm-cli.js`,
prepending the prefix's `.bin` wrapper directory and the pinned Node binary
directory to `PATH` for npm/Vite child processes. Linux arm64 is refused
because no exact official musl artifact is published; unsupported
platform/architecture combinations fail explicitly. The official musl build
remains experimental and requires an authorized cloud compatibility retry
before any production use. `APPWRITE_HOST_NPM`, `APPWRITE_PINNED_NODE`, and
`APPWRITE_PINNED_NPM_CLI` are absolute-path test and operator injection points;
no credentials are written by the launcher.

## Consistency with the existing site

The existing test site was deployed manually from a packaged `apps/web/dist`
with framework `Other`, empty install/build commands, output directory `./` and
fallback `index.html`. The settings above reproduce that served behavior
(static output plus `index.html` fallback) while adding the reviewed
Git-connected build path, which is the intended flow
([deploy from Git](https://appwrite.io/docs/products/sites/deploy-from-git),
[rendering](https://appwrite.io/docs/products/sites/rendering)).

## Deployment boundaries

- Production deployment happens only from reviewed `main` revisions; preview
  deployments stay synthetic/nonclinical and carry no production write access.
- Response-header policy (`Strict-Transport-Security`, CSP header with
  `frame-ancestors 'none'`, `X-Frame-Options: DENY`, CSP plus
  `Cache-Control: no-cache` for `/sw.js`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy`, `X-Content-Type-Options: nosniff`,
  `Cross-Origin-Opener-Policy: same-origin`) is **not** expressible in Appwrite
  Sites static configuration.
- **Chosen production static host (Milestone 12 gate):** **Cloudflare Pages**
  (zero-cost tier, no Web Analytics, tracking scripts, or runtime cookies) is
  selected for serving the compiled static bundle from `apps/web/dist`
  (`wrangler.toml`: `pages_build_output_dir = "apps/web/dist"`). Appwrite
  backend databases, storage buckets, and functions in
  `infra/appwrite/appwrite.config.production.json` remain unchanged — only
  static frontend hosting moves off Appwrite Sites.
  - At build time, `apps/web/pwa/security-headers-build.ts` emits
    `dist/_headers` and `dist/security-headers.json` outside the precache list.
    Cloudflare Pages applies `dist/_headers` and uses its native SPA fallback
    for unmatched paths. The build leaves existing files unchanged and does
    not emit a catch-all proxy or root `404.html`.
  - `apps/web/index.html` also carries `<meta name="referrer" content="no-referrer" />`
    as a document-level fallback alongside the production meta CSP derived from
    `cspDirectives`.
  - See [M12 security-headers evidence](../../docs/evidence/m12-security-headers-2026-10-20/README.md)
    and [Milestone 2 evidence](../../docs/MILESTONE_2_EVIDENCE.md).
  - The production meta CSP stays unchanged; a future reader against a
    cross-origin API must **not** add Appwrite origins to `connect-src` until a
    separate security review approves them — recorded in
    [Milestone 3 evidence](../../docs/MILESTONE_3_EVIDENCE.md#open-risks-and-gaps).
- Deep links, manifest scope, service-worker scope, TLS, response headers,
  framing refusal, cache headers, and source-map absence must be verified on
  every authorized deployment using `curl -sI` on `/`, `/status`,
  `/manifest.webmanifest`, and `/sw.js`, plus
  `npm run verify:headers -- https://<deployed-origin>`
  ([runbook](../../docs/APPWRITE_RUNBOOK.md)).
