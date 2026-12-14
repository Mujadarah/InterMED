# ANMDMR offline catalogue: staging and Shell Test

This path is disabled by default. It does not configure a deployed schedule,
publish public records, or make changes to Development. All CI data is fictional.
The [source decision record](../plan/DATA_SOURCES.md) is the source of truth
for rights. Neither an accessible URL nor an approved software PR is a grant.

## Private scheduled refresh

Build on a trusted host with the project's pinned Node/npm and locked dependencies:

```sh
npm ci
node scripts/build-anmdmr-refresh.mjs
node dist/anmdmr-refresh/run-anmdmr-refresh.js
```

The last command reports `blocked: disabled` without doing I/O unless
`INTERMED_ANMDMR_REFRESH_ENABLED=true`. Before enabling, prepare a service-owned
0700 staging directory and 0600 JSON file outside the repository and public
document root. The JSON file contains `{ "permission": ..., "workbookSha256": ... }`,
where `permission` is a trusted `SourcePermissionRecord` for the reviewed source
version. Record the grant and expiry as canonical UTC timestamps with milliseconds.
Configure their absolute paths as `INTERMED_ANMDMR_PRIVATE_STAGE_DIR` and
`INTERMED_ANMDMR_APPROVAL_FILE`. Environment alone is not permission.

Once authorized, run the command from a private scheduled job (for example
daily at 04:15 Europe/Bucharest). Do not use a public GitHub Actions artifact or
cache for source data. The runner fetches only the official Excel URL with a
bounded body and timeout. It skips work for an already-staged digest, rejects
a different workbook rather than reusing the old version's approval, and stages
before any consideration of publication. A changed workbook needs a new review,
source version label and digest. Do not retry repeatedly against an unchanged,
unapproved workbook. Keep staged records private, with retention and deletion
defined in the decision record. Logs contain only outcome codes, hashes and counts.

## Review and release

Conflicting CIM groups are excluded, never resolved by choosing one row. The
private stage includes exclusion counts. `publishReviewedAnmdmrCatalogue`
requires a separate trusted approval of the staged-file SHA-256, raw workbook
SHA-256, permission scope and expiry, attribution, clinical review and expected
baseline. Missing offline-cache or redistribution rights block release. A
partial workbook and a large removal each require explicit separate approval.
A reviewed partial release remains marked incomplete. The release includes only
medication identity fields (CIM, trade name, reported DCI, strength, form), not
ATC classifications, linked ingredient assertions, or PDF content. The existing
publication engine writes the immutable bundle and descriptor before advancing
the manifest, under its publication lease. This entry point needs Shell Test
publication ports; the deployed, synthetic-only Development function is not
that adapter. Never bypass it by directly replacing public files or rows.

## Shell Test verification

Build `npm --workspace @intermed/web run build:shell-test-anmdmr` with all six
public `INTERMED_SHELL_TEST_*` settings defined: endpoint, project ID, database
ID, versions table ID, bundles table ID and bucket ID. The endpoint must be a
same-origin path, not an external hostname. This is a fixture-free artifact;
the trusted host must route only the required catalogue read paths to the
isolated Shell Test project. Keep the existing CSP's `connect-src 'self'`; never
put an Appwrite write key or authenticated proxy in the browser. Confirm the
routing and read-only access against the intended Shell Test host before
turning on source publication. No such hosted routing or grant is deployed here.

Browser CI uses the exact build mode against a fictional same-origin contract.
For live acceptance, open the deployed Shell Test build on an iPhone while
online, wait for the catalogue and its download date, enable airplane mode,
close/reopen, then find a known medication and open its details. After going
online again, simulate an unavailable update and ensure the old catalogue and
download date still work. Do not consider browser CI a physical-device test.
