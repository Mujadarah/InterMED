# InterMED review context

Apply these checks to InterMED PRs only. Swift and SwiftUI are the only client. TypeScript supports medication data, validation and release tooling. Do not propose reintroducing a browser or PWA client.

- Review against the exact head, with separate evidence for native iOS and shared medication data checks. Distinguish simulator evidence from real-device verification and diagnostic instrumentation from a behavior fix. Flag weaker assertions, skipped gates or unsupported release claims.
- For catalogue and sign-in changes, check least-privilege access, provenance, preservation of the last validated snapshot and Favorites, and clear recovery behavior. Use synthetic data in tests; do not introduce patient data, secrets, or fictional catalogue data in normal releases.
- Check clinical changes against approved sources, frozen vectors, output units and acceptance gates. Flag any change that widens clinical behavior or data rights without recorded approval.
- Report material defects with the file or line, evidence, and impact. Treat agent findings as advisory; they do not replace passing CI or maintainer review. Do not request broader access, edit the PR description, approve on someone else's behalf, merge, or distribute as part of this review.

See [native acceptance](plan/NATIVE_IOS.md), [test and release gates](plan/NATIVE_IOS_TESTING.md), and [clinical safety](plan/CLINICAL_SAFETY.md).
