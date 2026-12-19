# InterMED Stitch loops for native iOS

The Denis workspace uses the six named loops below. This map supersedes the retired numbered loops and browser backlog. InterMED has one client: Swift and SwiftUI in `apps/ios`. TypeScript medication data tooling and its Linux/Windows checks are not a web runtime.

| Loop | Owns and verifies |
| --- | --- |
| Native Product & UX | Onboarding, search, medication details, Favorites and accessibility. Verify VoiceOver, Dynamic Type and navigation on iPhone. |
| Catalogue & Appwrite | Official-source provenance, importer and validation, compatible snapshots and private data delivery. Flag permission or source-rights questions before publishing. |
| Offline & Performance | Local download, indexing, storage, last-valid recovery, startup and hardware performance. Verify offline reopen and preservation of Favorites. |
| Clinical Safety | Clinical approval gates, source limits and frozen calculator test vectors. Escalate discrepancies to the maintainer; do not activate unapproved clinical behavior. |
| Security & Privacy | Device data protection, credentials, permissions, privacy declarations and dependency integrity. Recommend defensive remediation only. |
| Build & Release | Xcode and native CI, simulator evidence, device acceptance and private TestFlight handoffs. Do not equate simulator or diagnostic-only success with device verification or a fix. |

Background loops suggest evidence-backed work. Check main and existing tasks, branches and PRs before proposing anything. Assign one owner per gap and route overlap to that owner. Start implementation only on specific maintainer direction. Use synthetic fixtures for test work; keep real catalogue access in the approved private environment. Do not merge, distribute, change access, or buy services on the strength of a suggestion.

See [the roadmap](ROADMAP.md), [native acceptance](NATIVE_IOS.md), and [testing and release gates](NATIVE_IOS_TESTING.md).
