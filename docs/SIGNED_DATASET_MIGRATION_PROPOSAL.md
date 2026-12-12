# Signed dataset migration proposal

Status: draft for review. This proposal recovers the work from #111 and
documents the separate decisions exposed by #98 and #108. It does not enable
clinical use, publish datasets, or change infrastructure. The existing
[clinical safety plan](../plan/CLINICAL_SAFETY.md) and
[Appwrite runbook](APPWRITE_RUNBOOK.md) still apply.

## Manifest and compatibility

- Version the signed manifest contract. Bind the dataset identifier, release
  sequence, dataset version, minimum compatible client, bundle checksum,
  signing key identifier, and any expiry fields to the signature. Verify the
  manifest before accepting its bundle; verify the bundle before activation.
- Ship support and test with fictional data before requiring signatures.
  Keep older supported generations readable, but never let an already
  migrated client silently fall back to unsigned updates. A client that
  cannot use a new manifest must keep its last verified usable generation and
  report that an update was not applied.
- Persist the highest accepted release sequence per dataset and apply the
  sequence decision with activation. An approved correction ships at a
  **higher** sequence, even if it restores older contents. Clearing or
  reinstalling the app removes local history; separately define a trusted
  minimum-sequence baseline for fresh installs where rollback protection is
  required.

## Keys and operational decisions

- Pin public verification keys in trusted client configuration. Keep private
  signing material outside the client and source repository; never trust a
  new key solely because a manifest names it.
- Rehearse key rotation with synthetic fixtures: ship the replacement public
  key in an authenticated update, verify old and new client behavior during
  the transition, then retire the previous key. Document the revocation and
  recovery path before production. Missing or unknown keys and failed checks
  must leave the active generation untouched.
- Keep source authorization distinct from signature validity. A source
  owner decision must specify the approved version, permitted uses (including
  display, redistribution and offline caching), expiry/withdrawal handling
  and clinical reviewer. An unsigned, unlicensed or unvalidated feed is not
  eligible for clinical activation.

## Publication baseline and verification

- Do not replace the baseline bundle integrity check with a manifest-only read.
  A future optimization should validate the exact immutable baseline artifact,
  then recheck its identity under the publication lease before committing.
  Preserve failure behavior when the manifest or its bundle changes or cannot
  be verified.
- Before a separate implementation PR, agree on fixture tests for old clients,
  new clients receiving unsigned manifests, key rotation/revocation, missing
  metadata, reordered releases, damaged bundles, failed storage writes,
  and migration interrupted between staging and activation. Verify that every
  failure preserves the latest usable local generation.
- No production release or rights changes are part of this proposal.
