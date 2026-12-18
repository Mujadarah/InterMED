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

To compare against an earlier private stage, add its exact digest as
`comparisonWorkbookSha256` in the operator JSON file. The result reports
added, changed, removed and unchanged identity counts, plus the source version
and conflict and invalid row totals. Import timestamps and version-only
changes do not count as identity changes. A previously staged digest is a
no-op only after its private stage and source version validate. A missing
or invalid comparison file fails closed. These counts compare accepted
identity records, so a newly quarantined CIM can appear as removed; they
are not approval for publication or a comparison against the live manifest.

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

## Native iOS verification

The checked-in build has no real-data grant. Verify the native reader with
synthetic fixtures and the approved publication contract first. A future
real-data build needs a separate, unexpired grant for the exact identity-only
generation and an approved Appwrite read path. Do not embed API keys in the app.
For the personal evaluation, grant read only to the fixed app account on the
selected bundle, descriptor and manifest; never grant anonymous or inherited
access. Verify that staged records remain private.

For objects served as `application/gzip`, the descriptor records compressed
size and SHA-256, while the manifest records the SHA-256 of the exact UTF-8
catalogue after decompression. The client bounds both sizes and verifies both
hashes before activating a catalogue.

With an explicitly permitted evaluation dataset, verify downloaded catalogue
version and date on a physical iPhone, switch on airplane mode, cold-reopen the
app, and open a known product. Exercise an interrupted or invalid update and
confirm the last valid generation remains usable within its grant. Follow the
[native test plan](../plan/NATIVE_IOS_TESTING.md). Simulator evidence does not
replace physical-device verification.

### Shell Test single-account operator publication

The real-data operator runner targets the existing FRA Shell Test project and fixed personal iOS account only.
It is not a Function deployment or a scheduler. Build and verify its disabled
default locally before considering a live run:

```sh
node scripts/build-anmdmr-shell-test-publication.mjs
node dist/anmdmr-shell-test-publication/publish-anmdmr-shell-test.js
```

The latter prints `blocked: disabled` without any file access or network
requests by default. A reviewed invocation requires a separately approved
operator run with these trusted local inputs:

- `INTERMED_ANMDMR_SHELL_TEST_PUBLISH_ENABLED=true`
- `INTERMED_ANMDMR_SHELL_TEST_APPROVAL_FILE`: absolute private file (0600)
  containing `{ "approval": AnmdmrPersonalReleaseApproval, "config": CanonicalImporterConfig }`.
  The approval covers the exact wrapped stage SHA-256, workbook SHA-256, clinical
  decision, attribution, authorized use and expiry, and current baseline. Set
  the fixed personal audience and exact Appwrite account. The permission record
  must affirm retrieval, server storage, transformation, display and offline
  cache, and explicitly prohibit redistribution. It never asserts public reuse
  permission. Use a strict millisecond UTC approval timestamp newer than the
  existing generation.
- `INTERMED_ANMDMR_SHELL_TEST_STAGE_FILE`: absolute private file (0600) from
  the reviewed refresh stage. It contains the `PrivateAnmdmrStage` wrapper with
  the catalogue, not just the raw catalogue JSON.
- `INTERMED_ANMDMR_SHELL_TEST_SERVER_KEY`: least-privilege server credential
  supplied only through protected operator environment configuration; never put
  it in Git, an iOS build, a command line argument or approval file.

Prepare and verify the private `import-runs` table before the live run. The
existing fixed lock row uses `sourceId`, `snapshotVersion`, `importerVersion`,
`startedAt`, `completenessStatus`, `publicationStatus` and `approvalReference`
columns (use the checked-in Appwrite table definitions as a schema reference).
The preflight requires row security and no table-level permissions on the lock
and publication tables, and file security with no bucket-level permissions on
the publication bucket. A missing table or inherited ACL blocks publication.
Do not enable broader permissions to get around a preflight failure.

Shell Test validates legacy gzip baseline bytes against the exact descriptor
before bounded decompression and verifies the decoded manifest digest and
catalogue evidence. Full-size new JSON bundles use Appwrite's sequential
multipart upload with a 5 MiB maximum per request and 64 MiB total/readback
limit. Development keeps its existing synthetic-only endpoint and size
limits. On a partial transfer, do not advance the manifest or replace an
existing file; inspect exact file/descriptor/manifest state under the existing
publication lease, and get separate authorization for any cleanup.

The runner returns the released canonical generation identity, decoded digest,
approval references and expiry for the separate iOS grant. No verification in
this document is a substitute for the live, authorized Cloud acceptance or the
physical-device test.

The operator does not grant anonymous access. Each new immutable file, descriptor
and manifest gets exactly `read("user:intermed-personal-ios")`, with no other
ACL entry; an already-created object's mismatched ACL prevents reuse. The new
generation has a separate `-personal-ios` identity. Never change the ACL,
contents or status of earlier publications as part of this run. Authenticate
as the intended account before trying to read the new generation on a device.

#### Offline connector preparation

For an operator using the Appwrite console connector rather than a server key,
set `INTERMED_ANMDMR_SHELL_TEST_PREPARE_ONLY=true` as well as the approved
sources above, without enabling the live flag. Provide these additional local
inputs:

- `INTERMED_ANMDMR_SHELL_TEST_BASELINE_METADATA_FILE`: trusted exact current
  Appwrite metadata from the version and descriptor queries in one private
  0600 JSON file `{ "manifest": rawManifestRow, "descriptor": rawDescriptorRow }`.
- `INTERMED_ANMDMR_SHELL_TEST_BASELINE_BUNDLE_FILE`: the matching existing
  baseline file, in one private 0600 file.
- `INTERMED_ANMDMR_SHELL_TEST_PREVIEW_DIR`: empty absolute 0700 directory.

Preparation runs the reviewed publication engine against an in-memory commit
simulation and verifies the baseline binding. It then writes the exact reviewed
candidate as a gzip file and a `connector-plan.json` with its exact size/digests,
fixed audience, descriptor and manifest. It never uses an Appwrite credential
or contacts Appwrite. Preparation is not a publication receipt or a remote
lease, and it cannot establish that the saved baseline is still current.

Before manually executing the plan, inspect the real ACL/security schema,
assert the approval is still current, acquire the exclusive private
`import-runs` lock and independently re-read/verify that the baseline and all
its digests still match. Under that same lock, create just the exact private
file, verify returned ACL/size and bytes; create just the descriptor, verify its
ACL and exact digest/file link; then recheck the baseline before atomically
committing the manifest row last. Verify all three returned ACLs again and
confirm an anonymous reader cannot read any of the three exact new IDs.
Refuse existing objects with mismatched ACLs or bytes. Release only the lock
that the operator owns; the connector preparation does not take or release a
real lock.
