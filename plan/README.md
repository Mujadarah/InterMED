# InterMED product plan

**Decision of 17 December 2026.** Swift and SwiftUI on iOS are the only client. This decision overrides every older platform, hosting, browser testing and dual-client instruction. Preserve product behavior, source hierarchy, clinical approvals and privacy limits. Earlier implementation notes, evidence and comparisons remain historical references only.

1. Follow [product scope](PRODUCT_SPEC.md), [requirements](REQUIREMENTS.md) and [native acceptance criteria](NATIVE_IOS.md). Track incomplete behaviors against stable examples and requirement IDs.
2. Keep [clinical safeguards](CLINICAL_SAFETY.md), [medication data](MEDICATION_DATA.md), [interaction rules](INTERACTIONS.md) and [source policy](DATA_SOURCES.md). ANMDMR is primary for Romania. Use EMA where applicable with explicit provenance and permissions.
3. Validate [offline operation](OFFLINE.md) and [native tests](NATIVE_IOS_TESTING.md). Preserve the historical feature matrix as regression evidence. A successful build alone cannot establish completeness.
4. Follow the [native roadmap](ROADMAP.md) and [sequential build plan](CODEX_BUILD_PLAN.md). Historical [revision audit](REVISION_AUDIT.md) and [traceability](REQUIREMENTS_TRACEABILITY.md) records preserve prior decisions, not implementation instructions.
5. Use [Stitch ownership](STITCH.md) and [development instructions](../docs/DEVELOPMENT.md). No App Store submission or clinical release is authorized by this decision.
