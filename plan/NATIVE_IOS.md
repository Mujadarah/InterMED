# InterMED native iOS: product scope and acceptance

**17 December 2026** — Swift and SwiftUI under apps/ios are the only client. Prior comparisons describe expected behavior. Patient, AI, general account and sync, commercial-provider and clinical-release workflows remain gated.

## Product scope and acceptance

| Area | Native release target | Verification before acceptance |
| ---- | --------------------- | ------------------------------ |
| Catalogue | Authenticated read-only Appwrite access for the exact permitted private generation with local expiry checks, version, source, age, progress and honest offline/update states. | Validate headers, schema, compatibility, exact length and hashes, bounds and record relationships before atomic activation. Invalid, stale or interrupted updates retain the last good data. |
| Search and details | Local brand, DCI, CIM, ATC and manufacturer lookup scoped to the active catalogue. Preserve precise strength/form, verbatim identity, missing fields, source references and back-navigation context. | Shared reference fixtures for Romanian folding, exact/prefix/partial rules, bounded results and stable ties; cold start and deep navigation in airplane mode, with valid local authorization. Verify expired access blocks private lookup. Verify unavailable RCP/PIL details offline and the online ANMDMR Nomenclator fallback (exact CIM search or general form). Require a separately approved exact match on original name, strength, original form, route, CIM and full packaging authorization before opening any external product document; generic register destinations remain fallbacks, not product documents. The deliberate tap reauthorizes against the current valid generation, complete candidate set, evidence and clock rather than trusting a stale displayed URL; expired links refresh back to unavailable without network access. |
| Favorites and recent searches | Preserve stable product IDs across catalogue changes, clearly indicate removed records, and keep preferences on the device. | Local persistence, duplicate/tombstone behavior, click/open-only history, retention, accessible clear confirmations and JSON backup/restore preview. |
| Calculators | Native counterparts to BMI, Mosteller BSA, CKD-EPI 2021 creatinine eGFR and Cockcroft–Gault clearance within their existing development/release gates. | Port exact named and versioned formulas, input rules, units, rounding and warnings; share golden vectors; obtain explicit calculator and version sign-off before clinical use. Never persist input or silently choose a substitute formula. |
| Interaction preview | Debug with `INTERMED_TEST_ENABLE_FIXTURES=1` enables synthetic interaction selection, resolution and evidence UI against frozen synthetic cases. No live clinical provider. | Use shared synthetic scenario vectors. Distinguish unresolved mappings, provider availability, source disagreement and no record; keep per-source evidence and explicit nonclinical labels. |
| Settings and about | Dataset/update status, on-device privacy controls, accessibility and status information. | Dynamic Type, VoiceOver, Reduce Motion, contrast, native light/dark appearance and native back navigation on a physical supported iPhone. |

Evaluate completeness against requirements and approved fixtures. Keep existing data and clinical gates in force.

## Architecture and implementation sequence

1. **Portable domain:** Swift package with independent tests and shared
   equivalents of the published data contracts. Establish a deterministic
   offline search index and persistence boundaries for local preferences.
2. **Native catalogue:** Require an active email-code session for the authorized
   Shell Test account and a separate, unexpired grant for the exact identity-only
   generation. Validate inputs, enforce strict bounds and verify the immutable
   generation before activation. Test rollback within those same permissions.
   Development fixtures remain synthetic. Do not copy live records
   into Git, Xcode assets or CI artifacts.
3. **Native app:** SwiftUI navigation, search, product identity, document links,
   Favorites, recent searches, settings, and explicit local export/restore.
   Favor platform controls and text clarity over custom glass on catalogue
   results. No browser wrapper and no dependency on the web shell.
4. **Development calculators and synthetic interaction preview:** Add both
   areas with versioned reference fixtures, rather than shipping
   placeholders as complete features. Re-review source/approval decisions
   before exposing them beyond current development gates.
5. **Build and release verification:** Use Xcode and signed physical-device
   checks for the native target. Verify clean install, offline cold reopen, failed sync
   with a retained catalogue, privacy and bulk updates before release.

See the [iOS test gates](NATIVE_IOS_TESTING.md) and [Mac build handoff](NATIVE_IOS_BUILD_HANDOFF.md)
for what CI proves and what still needs a physical iPhone.

TestFlight is a verification channel for this app, not the product scope.
Use a separate beta bundle ID if Brandon signs on his Apple Developer team.
Reserve the final bundle ID for the eventual publishing account; keep signing
and App Store Connect secrets out of GitHub. Registering an Apple identifier,
sharing accounts, uploading a build, and App Store distribution are separate
operational actions. Native features follow
[clinical safety](CLINICAL_SAFETY.md) and [data rights](DATA_SOURCES.md).

## Mandatory Apple design acceptance

Use Apple's [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/),
[Design Resources](https://developer.apple.com/design/resources/) and
[Apple design kits](https://www.figma.com/@apple) as design inputs. Follow
[Apple's Liquid Glass adoption guide](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass)
and [material guidance](https://developer.apple.com/design/human-interface-guidelines/materials).
Use native navigation, search, tabs, toolbar items, system typography and SF
Symbols. Reserve system glass for controls and navigation, not medication
values or evidence cards. Support Dynamic Type without truncating medication
strength or form, accessibility labels with understandable reading order,
dark appearance and the system Reduce Motion and Reduce Transparency settings.
Use Apple resources as references, not bundled assets absent eligible terms.
