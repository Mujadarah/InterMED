# InterMED Stitch loops for native iOS

The existing 18 Stitch loops were aligned to this native-only ownership map on 17 December 2026. Reuse those loop IDs; do not create duplicates. Leave obsolete browser backlog undispatched and carry forward only unmet native requirements with no existing owner. Coordinate work already covered by draft PRs before dispatch.

| Loop | Objective and acceptance evidence |
| --- | --- |
| 1 | Coordinate priorities and dependencies. Assign one owner per gap and reconcile the backlog against main. |
| 2 | Compare clinician workflows with competing products. Propose measurable gaps without copying assets or restricted data. |
| 3 | Review complete journeys for product quality. Route UI implementation to 14 and feature gaps to 13. |
| 4 | Maintain clinical governance, provenance and approval records. Escalate decisions to the maintainer. |
| 5 | Maintain importer and Appwrite permissions, dependency integrity and server-side secret handling. |
| 6 | Review data retention, exports and privacy policy. Send native remediation to 17. |
| 7 | Validate source refreshes, manifests, integrity and rollback before publishing candidate data. |
| 8 | Measure importer throughput, bundle size and resource use on reproducible fixtures. |
| 9 | Specify clinical tasks, navigation outcomes and usability scenarios. Coordinate with 14. |
| 10 | Verify VoiceOver, Dynamic Type, contrast, motion and touch targets on iPhone. Report reproducible failures to 14. |
| 11 | Maintain shared data contracts and tooling. Require compatibility tests before schema changes. |
| 12 | Own data CI, lockfile audits, importer packaging and attestation. Leave Xcode jobs to 18. |
| 13 | Implement missing native workflows against product requirements, including search, details, favorites, history, settings and recovery. Track acceptance per requirement. |
| 14 | Implement SwiftUI navigation, typography, accessibility and adaptive layout. Use system materials where legible and supported. |
| 15 | Verify native clinical outputs using frozen approved vectors for calculations, units, rounding, validation, interaction coverage and missing data. Refer discrepancies to 4. |
| 16 | Own device storage, indexing, offline recovery, synchronization, launch time, memory and energy. Test interrupted activation and last-valid recovery. |
| 17 | Own native data protection, Keychain where needed, transport security, logging, privacy manifests and permissions. |
| 18 | Own Xcode, macOS CI, simulator execution, regression infrastructure and release readiness. Diagnose failures without weakening checks. |

Before dispatch, inspect main, active tasks, branches and PRs. Run independent changes concurrently only with disjoint ownership. Do not generate busywork. Require focused PRs with tests and measured outcomes. No paid services, new clinical logic, source grants, publication or deployment without approval. Use synthetic data. Report blocked work honestly.
