# InterMED engineering rules

Read plan/README.md, plan/NATIVE_IOS.md, plan/CLINICAL_SAFETY.md, plan/STITCH.md and CONTRIBUTING.md before changes. Native Swift and SwiftUI in apps/ios are the sole client. Older platform instructions are historical. Never reintroduce a browser client or wrapper.

Check active work and open PRs first. One owner per change. Preserve importer validation, least privilege, source permissions, privacy and approval gates. Never invent missing fields, silently select a substitute, change approved clinical behavior or expose real data without authorization.

Run the checks in docs/DEVELOPMENT.md. Require macOS builds and relevant simulator tests for native changes. Record untested scenarios and blocked approvals. Do not weaken tests, retries, timeouts, dependency audits or release controls.
