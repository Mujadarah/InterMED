# InterMED architecture

## Canonical system

The only client is apps/ios. SwiftUI views consume native state and Swift domain services. The local Swift package owns validation and offline behavior. Keep the UI independent from provider implementations.

Privileged ingestion runs separately in packages/importer with packages/domain and packages/data-access. Publish permitted, validated generations to Appwrite. The native reader checks grants, validates downloads and atomically activates local data. Keep credentials server-side.

## Provider contracts

| Interface | Responsibility and required behavior |
| --- | --- |
| MedicationCatalogProvider | Versioned product/ingredient lookup, search and regulatory references; returns missing/unresolved fields explicitly |
| DrugInteractionProvider | Structured ingredient-set evaluation; source vocabulary, provenance and coverage; distinguishes unavailable from no reported record |
| GuidelineProvider | Later licensed/versioned evidence retrieval |
| AIProvider | Later constrained explanation/extraction; never clinical authority |
| AuthenticationProvider | Later optional account/session capabilities and deletion; absent in anonymous MVP |
| BackupProvider | Later encrypted versioned export/import, separate from synchronization |
| RemoteCaseStore | Later permitted patient storage after privacy/compliance gate |

AnmdmrMedicationAdapter, AppwriteRemoteStore and GoogleDriveBackupAdapter/DropboxBackupAdapter/OneDriveBackupAdapter are infrastructure candidates. Provider substitution must not require rewriting domain logic. Account identity, dataset access and patient identity are separate concepts.

## Data and offline responsibilities

MedicationProduct is distinct from ActiveIngredient; MedicationIngredient is their normalized join. Stable source identifiers and source versions preserve lineage. RegulatoryDocument references are not assumed to include licensed cached document bodies. Interaction records carry source-specific severity, evidence and management only when supplied.

On startup, open local data first, then check the published dataset manifest in the background. Download and validate outside IndexedDB transactions, stage an immutable generation, then atomically switch the active pointer. Readers pin one generation. Interrupted downloads, invalid data or quota failures retain the previous working generation. See [OFFLINE.md](OFFLINE.md) for multitab handling, compatibility and rollback.

The service worker controls application-shell releases, not clinical dataset truth. SW and dataset versions are independent, with a compatibility contract. IndexedDB is not guaranteed permanent or encrypted storage: browser eviction/private-mode restrictions must be acknowledged and tested.

## Backend and permissions

Choose the final Appwrite database product/configuration during milestone 3. TablesDB is a candidate for typed normalized tables; the physical schema, indexes, transactions and limits require a decision record against the current hosted service. Domain normalization does not depend on a vendor's table/document API.

Publish only approved reference manifests/bundles with public read permission. No public writes; raw imports, logs, review queues and credentials stay private. Appwrite table-level grants cannot be treated as row-level denials: audit effective permissions at every resource level. Server keys bypass resource permissions within their scopes, so Functions enforce their own authorization and validation.

[APPWRITE.md](APPWRITE.md) specifies Sites configuration, least privilege, API keys and deployment boundaries. [DATA_SOURCES.md](DATA_SOURCES.md) controls rights. No patient data or mandatory anonymous Auth session are part of medication dataset delivery.

## Security and extensibility

Use HTTPS, reviewed CSP/security headers, untrusted-text sanitization, validated inputs, server-only secrets, endpoint rate limits and safe logs. Avoid logging medication query contents, identities or future patient facts. Clinical content imports require both technical validation and content governance.

Later patient data require an explicit encryption/key-management, retention/deletion/export, access-control and hosting/compliance design. A browser PIN or WebAuthn session is not a claim of native biometric/database security. Browser XSS risk must be included in that design.

Preserve FHIR-aware clinical models, terminology licensing checks, longitudinal observations, optional identifiers, deterministic pathway signals and evidence/rule versions. Cloud backup is separate from real-time sync and requires visible conflicts and recovery semantics.
