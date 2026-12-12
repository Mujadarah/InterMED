# Source Decision Registry and Revocation Workflow

This document defines the auditable source governance record (`SourceDecisionRecord` in `packages/domain/src/source-governance.ts`), the Phase 1 rights-gate checklist for the Romanian medication catalogue, and the revocation workflow that halts publication and flags affected client bundles when a source license expires or is terminated.

## 1. Decision Record Schema

Every external clinical or regulatory data source considered for InterMED must have an auditable `SourceDecisionRecord` before ingestion or publication is permitted:

- `recordId` — Stable identifier for the governance record.
- `sourceId` — Canonical `DataSourceId` matching the source's `DataSource` entity.
- `sourceKey` — Allowlist key used by the importer (`approvedSourceAllowlist`).
- `sourceName` & `authority` — Official name and issuing authority.
- `approvalState` — One of:
  - `rights-pending` — Written permission has not yet been obtained.
  - `approved` — Written permission, attribution text, and owner sign-off are on file and valid.
  - `denied` — Permission was refused or terms prohibit InterMED's required uses.
  - `expired` — Permission window (`permissionExpiresAt`) has elapsed.
  - `revoked` — Permission was withdrawn or terminated (`revocation` record populated).
- `rightsStatus` — Mirrors `DataSource.rightsStatus` (`granted`, `unresolved`, `denied`, `expired`).
- `allowedUses` & `prohibitedUses` — Explicit use flags verified against `REQUIRED_PRODUCTION_CATALOGUE_USES` (`server-storage`, `transformation`, `display`, `redistribution`, `offline-cache`).
- `licenseOrPermissionReference` — Pointer to the signed written permission or license agreement.
- `attributionRequirements` — Exact attribution wording required in the UI and documentation.
- `permissionGrantedAt` & `permissionExpiresAt` — ISO timestamps defining the validity window (`null` when not yet granted or non-expiring).
- `ownerSignOff` — Named owner, role, approval timestamp, and reference.
- `revocation` — Populated via `revokeSourceDecision(...)` when a source is revoked, recording `revokedAt`, `revokedBy`, `reason`, `effectiveAt`, and `affectedBundleIds`.

## 2. Current Source Decisions

| Source                                    | Authority                                                                   | Target Phase                                                                  | Approval State   | Rights Status | Notes                                                                                                                                                                                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ANMDMR Nomenclator (`anmdmr-nomenclator`) | Agentia Nationala a Medicamentului si a Dispozitivelor Medicale din Romania | Phase 1 (Offline Romanian medication catalogue + official RCP/SmPC links)     | `rights-pending` | `unresolved`  | Awaiting written permission confirming `server-storage`, `transformation`, `display`, `redistribution`, and `offline-cache` uses. Official RCP/SmPC documents remain external links only unless `cacheRightsStatus === 'permitted'` is explicitly granted. |
| Drug-Interaction Knowledge Base           | TBD (licensed provider)                                                     | Phase 2 (Dual-mode `offline-licensed` snapshot or `online-only` server proxy) | `rights-pending` | `unresolved`  | Phase 1 ships with honest `unavailable` interaction status. Phase 2 requires a licensed provider plus clinician-reviewed CIM/DCI-to-provider ingredient crosswalks.                                                                                        |

## 3. Rights-Gated Ingestion and Publication Enforcement

1. **Staging (`packages/importer/src/stage.ts`)**:
   - Synthetic fixtures (`synthetic: true`) remain restricted to `syntheticAllowlist`.
   - Production datasets (`synthetic: false`) require `sourcePolicy: 'rights-gated'`, explicit membership in `approvedSourceAllowlist`, and a passing `evaluateRawSourceRights(...)` check.
   - `evaluateRawSourceRights` rejects any source with `rightsStatus !== 'granted'`, missing required `allowedUses`, conflicting `prohibitedUses`, missing `licenseOrPermissionReference` or `attributionRequirements`, expired `permissionExpiresAt`, or a non-approved `SourceDecisionRecord`.
   - Regulatory documents with `cachedContentReference` are rejected unless `cacheRightsStatus === 'permitted'`.
2. **Publication (`packages/importer/src/publisher.ts`)**:
   - Re-evaluates `evaluateCatalogueSourceRights(...)` at publication time against the current `evaluationTimestamp` and `sourceDecisionRegistry`.
   - If a license expired or was revoked between staging and publication, publication is halted and the previously active dataset remains untouched.

## 4. Revocation and Expiry Workflow

When a license expires or is terminated:

1. Record the revocation using `revokeSourceDecision(record, { revokedAt, revokedBy, reason, effectiveAt, affectedBundleIds })` in the source decision registry.
2. Identify all client bundles referencing the revoked `sourceId` using `findAffectedBundles(bundles, record, evaluatedAt)`.
3. Because `assessSourceDecision` returns `permitted: false` with `revoked` or `expired`, the importer immediately halts any new staging or publication of datasets containing that `sourceId`.
4. Flag all affected published bundles so clients do not activate revoked generations and operators can retire or replace them without corrupting prior valid state.
