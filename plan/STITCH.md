# InterMED Stitch loops for native iOS

Raziel verified these six live objectives on 25 December. Stitch exposed only Title and Objective. Each objective was saved with Save, retaining the existing title, ID, history and metrics. No one used Save & Rerun or started an engineering task during this update. At verification, zero tasks were in progress and zero were ready.

The objectives specify activation conditions, priorities, completion criteria, coordination, duplicate checks and reporting. Event-driven criteria are instructions. Scheduler behavior was not verified.

Swift and SwiftUI in `apps/ios` are the sole client. TypeScript and Windows/Ubuntu checks support data tooling.

| Loop | ID | Objective summary |
| --- | --- | --- |
| Native Product & UX | `rsVCZcZRdkg` | Evaluate exact medication search, strength, form, CIM, RCP availability, ANMDMR search fallback, explicit missing fields, Favorites and back navigation. Check provenance, coverage, history, VoiceOver, Dynamic Type and synthetic clinical workflows against M1. |
| Catalogue & Appwrite | `f8tARQl6WgQ` | Highest immediate priority. Preserve source identities through normalization of combinations, salts, moieties, strengths and forms. Maintain the source registry and immutable generation checks. Plan a versioned identity and evidence graph with change history and review queues. Keep RCP §4.5, PIDB and EMA inputs provider-neutral, distinguish evidence from reuse rights and quarantine conflicting or unresolved records for review. |
| Offline & Performance | `KZsKCOYX7-A` | Keep search local without per-keystroke requests. Measure startup, search, reopen, memory, updates, low storage and recovery on identified hardware. Report missing, current, stale, updating, failed and recovered data separately from authorization and expiry. Search P95 below 150 ms on the oldest supported iPhone is a provisional target only. |
| Clinical Safety | `VKTHrrNXo7Y` | Trace each assertion to its evidence. Track exact identity, unresolved inputs, evaluated coverage, evidence source, version, qualifications and approval lifecycle. Negative findings never establish safety. Review existing formula versions and frozen vectors without adding formulas or activating content. Tests cannot supply human clinical approval. |
| Security & Privacy | `KZsKCOYX6SA` | Keep data local by default. Review least privilege, device protection, credentials, backups, logs, privacy declarations and dependencies. Propose future review of signed manifests, key rotation, rollback and expiry controls when justified by risk. No patient backend or production changes. |
| Build & Release | `hgJqe9DX1Kg` | Preserve [Brandon’s build workflow](NATIVE_IOS_BUILD_HANDOFF.md). Verify scoped Swift/TypeScript parity, exact-commit CI, simulator evidence and separately authorized signed private iPhone acceptance. Record engineering, clinical, rights, privacy/security, regulatory and release readiness separately. CI alone cannot establish production readiness. |

Suggestions only. Report the triggering evidence, priority, accountable owner, completion checks and blockers. No autonomous code changes, PRs, deployments, paid tasks or clinical approvals. Check main, tasks, branches and open PRs first. Route overlap to one accountable owner. Work sequentially unless independent. Stop if no meaningful gap remains. Implementation requires specific maintainer direction. Keep fixtures synthetic and real catalogue access within the approved private environment. Suggestions authorize no merge, distribution, access change, agency contact or paid work.

See [the roadmap](ROADMAP.md), [native acceptance](NATIVE_IOS.md), and [testing and release gates](NATIVE_IOS_TESTING.md).
