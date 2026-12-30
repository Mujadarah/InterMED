# InterMED native iOS design standard

**Status:** Initial design governance and audit standard. This document does not itself change the app, clinical data, or licensing permissions. Existing SwiftUI patterns are the baseline; values called proposed need a focused design review before adoption.

**Baseline inspected:** `ccabab6346e19b612cc9998219194ae6a8b28f2d` (native SwiftUI source and UI-test configuration). Source inspection describes the current implementation; it is not blanket visual or accessibility acceptance. Validate against the current branch before implementation.

## 1. Product and platform

InterMED is an offline-first medication reference for clinicians. It must help a clinician locate and distinguish an exact presentation quickly, understand the identity and source, and safely return to the workflow. It should look like a carefully designed contemporary iOS app: calm, concise, precise, readable and consistent, with clear actions and intentional whitespace.

- **100% native iOS:** Swift and SwiftUI, system-native navigation, pickers, sheets, forms, keyboard, accessibility and platform affordances. Do not introduce webviews as app screens, HTML/CSS/JavaScript UI, a PWA, React, Android widgets, cross-platform UI layers or browser wrappers. The separate informational website is not the native client.
- Clinical accuracy, exact product identity, truthful availability and source provenance take priority over aesthetics; all actual clinical data, interaction evidence, rights and release approvals remain governed by `plan/CLINICAL_SAFETY.md` and existing engineering rules.
- Design for the clinician's real task, often under time pressure and intermittent connectivity. Favor recognition over recall, minimize needless taps and context changes, keep the current search/filter selection, and make offline/stale/failed states unambiguous. Do not optimize the number of taps by removing safety boundaries.

## 2. Research and design-system hierarchy

Apple's platform guidance is authoritative for native behavior and layout. The other systems provide transferable principles, never a competing runtime or an instruction to copy their whole design language. Evaluate components by their quality, not their origin: reuse an excellent existing native component when it is stronger; use an original implementation when it demonstrably fits better.

| Reference | Apply | Do not import |
| --- | --- | --- |
| [Apple Human Interface Guidelines — Layout](https://developer.apple.com/design/human-interface-guidelines/layout) | Native hierarchy, system margins/safe areas, Dynamic Type, adaptive size classes and progressive disclosure. [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) informs interaction/accessibility; [Design Resources](https://developer.apple.com/design/resources/) supports native visual work. | No imitation of another platform at the expense of native behavior. |
| [Material Design 3 — canonical layouts](https://m3.material.io/foundations/layout/canonical-examples/overview) ([official adaptive list/detail examples](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts)) | Adapt list/detail, supporting content and navigation to available space. | Android components, dp breakpoints or Material styling as iOS mandates. |
| [Microsoft Fluent 2 — Layout](https://fluent2.microsoft.design/layout) | Proximity, alignment, visual grouping and systematic spacing. | Fluent-specific controls or its whole numeric ramp as a competing scale. |
| [IBM Carbon — Spacing](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview) | Legible dense data, semantic spacing and visual grouping. | Enterprise browser styling or indiscriminate density. |
| [Atlassian — Spacing](https://atlassian.design/foundations/spacing/) | Intentional spacing tokens shared across related screens and states. | Atlassian branding or forcing external token names over existing native behavior. |
| [Ant Design — Layout](https://ant.design/docs/spec/layout/) | Structured dense dashboard concepts for a future appropriate surface. | Desktop 24-column grid on iPhone or Ant/React components. |

Before implementation, research comparable clinical workflows (e.g. Mediately) and excellent existing free/native SwiftUI patterns. Assess the current screen and at least one credible alternative for significant new UI or redesign. Record the actual clinician task, expected steps, error risks, discoverability, current friction, and observed timings or tap counts when evidence exists. If not measured, mark the baseline unmeasured; never invent metrics. Competitor workflows are inspiration only: do not copy proprietary assets or data.

**Component reuse decision:** Compare incumbent, original proposal and reputable reusable native candidates against task fit, accessibility (including maximum text and VoiceOver), consistency, responsiveness, offline resilience, performance, native platform behavior, maintainability, dependencies, security/privacy, license and attribution. Prefer clear free/open-source license, maintained project and minimum dependency surface. Approved reuse may be an excellent component source or an independently adapted native pattern; do not casually copy code or assets without permission, add paid services, or import web components into the app. Write down why the selected option is superior. If the incumbent wins, retain it. If an alternative is worse, reject it. Every subsequent change must earn its complexity.

## 3. Native foundations and visual rhythm

Use SwiftUI's semantic system styles rather than hard-coded colors, arbitrary font sizes or a manually simulated system theme. Honor any later approved project tokens. These values are **observed** in native `InterMEDApp.swift` (and the noted calculator view) at the audited baseline, not a new token API:

| Pattern | Existing implementation | Policy |
| --- | --- | --- |
| Typography | `.headline` medicine heading; `.subheadline` DCI/form; `.footnote` package/CIM (semibold); `.caption`, `.caption2` metadata; detail `.title2.bold()`; numeric results monospaced in `DevelopmentCalculatorsView.swift` where appropriate. | Use semantic text styles and Dynamic Type, preserve all high-risk identity text, use monospaced digits for appropriate numeric values rather than an arbitrary font. |
| Color | `.primary`, `.secondary`, system backgrounds and accent; selected filter `.accentColor.opacity(0.16)`; warning filter `.orange.opacity(0.18)` with warning icon and contextual status text/accessibility hint. | Semantic light/dark colors. No invented custom severity palette or color-only warnings. Destructive actions use native roles, not decorative red controls. System tint may remain until a separate reviewed brand-token decision. |
| Rhythm | Existing 2 pt near-line/row gaps; filter flow 6 pt inter-item/row spacing; chip 10 pt leading, 10 pt trailing when unselected / 2 pt beside the selected clear control, and 8 pt vertical padding; 10/12 pt search/row gaps and 12 pt search horizontal padding/corner radius. | Use these incumbent values consistently where same relationship; prefer native List/Form margins and adaptive spacing. Avoid arbitrary one-off values. Document a justified semantic token or exception before introducing new values. |
| Interaction | Search, row actions, filter choices and clear controls generally use minimum 44 pt hit geometry; chip's primary button width cap 280 pt (separate 44 pt clear control when selected). | Use at least 44×44 pt effective touch target as default and retain padding and focus visibility. A visual glyph can be smaller; its touch region cannot be clipped. Width caps must not crop exact values or constrain accessibility; adapt when needed. |
| Material | Search uses `.regularMaterial`; filters use capsules and system backgrounds; system sheets and toolbars. | Use restrained native material, with Liquid Glass guidance for eligible system navigation/controls, not content filled with glass cards. Respect Reduce Transparency/Motion, device and deployment availability. |
| Spacing primitives | Private `WrapFlowLayout` defaults 8×6 pt; catalogue overrides 6×6 pt. Native helpers are private patterns, not a public token/component library. | Prefer existing helpers and system defaults. If repeated custom values warrant extraction, propose descriptive shared tokens in a separate narrowly scoped SwiftUI change. Do not refactor all screens or declare fictitious current tokens. |

Keep a consistent leading alignment, related content closer together, separate sections with proportionate space, and emphasize only the most meaningful item. Use progressive disclosure for secondary explanations while leaving critical warnings, source scope and exact product values accessible. Avoid random borders, giant cards, excess chrome, competing actions, unnecessary decoration, rigid fixed heights, unlabeled icons, forced text truncation and information hiding.

## 4. Screen patterns

The source is `apps/ios/InterMEDApp/InterMEDApp.swift` unless noted. Exact anchors are method names and view semantics; inspect current code because line numbers can move.

| Surface | Quality standard |
| --- | --- |
| Navigation | Root native `TabView` contains Catalog (screen title Medicamente), Favorite, and Stare și setări (existing system icons); each tab owns a native `NavigationStack`. Keep typed `CatalogueProductIdentity` navigation for catalogue and favorites. Back returns to the same query, filters and list context; title adapts to keyboard and available height. |
| Catalogue search/filter | Search accepts Romanian diacritics and official full presentation queries as supported by existing model. Keep search in the catalogue view where needed to retain tab access; keyboard should not conceal core actions. Use clear, wrapping filter chips with selected value and accessibility label, native searchable dimension sheet, independent apply/clear/reset. Make actual enabled vs unsupported filters truthful and preserve exact identity across combinations; don't make filter choices visually similar if their meaning differs. |
| Medication row/detail | Prioritize commercial name and strength, DCI and pharmaceutical form, package and exact CIM. Identical presentations in different packages must stay distinguishable. Never deduplicate or silently substitute variants with distinct exact identifiers. Preserve exact copy/clipboard payloads. Use same row hierarchy in Favorites. Use readable native List detail sections for identity, documents, composition, authorization and source when available. Don’t imply fields that aren’t provided. Action belongs next to the correct content with explicit exact identifier, not decorative information density. |
| Favorites | Reuse exact native row; explicit empty state, distinguish identical names by original DCI/pack/CIM when needed, clear destructive action with confirmation as required, native back behavior and recovery. |
| Sign-in/OTP | One logical primary Send/Verify button, no duplicate CTA, fully visible and hittable while keyboard is active. The focused input and CTA must simultaneously remain visible in normal and maximum Dynamic Type; prioritize the interactive input at accessibility sizes and scroll longer explanations without suppressing warnings. Preserve masked leading-zero OTP, explicit verification, immutable request and correct native focus/menu behavior. No shortcut around authentication or keyboard. |
| Source status / documents | Clearly distinguish fictional demo, authorized verified snapshot, source version, app version, refreshed metadata versus unchanged pinned payload, offline/recovered/stale, failed/unavailable, unknown and not furnished. Compact summary plus accessible detail, but do not hide material warning or classify unknown as safe. Direct vs generic document access must remain labeled; preserve exact identity, source link and tap-time checks. |
| Calculators | Native Form/Pickers/numeric keyboard and accessible standard typography. Show units and exact required inputs; distinguish unavailable output from a valid result; synthetic/development-only status and underlying formula approval gates unchanged. Use clinically appropriate precision, no silent assumptions. |
| Interactions | Preserve synthetic-only boundary until approved. Warning text plus meaningful icon, not color-only tags or invented severity. Distinguish unsupported/unknown evidence, and never imply absence of interaction from lack of evidence. |

## 5. Adaptive and accessibility requirements

- Use available geometry and native size classes, not hard-coded device-specific pixel placements. Keep screen behavior consistent, moving related controls into vertical/scrolling arrangements as space shrinks. Honor safe areas, keyboard, tab bar, localization, text and display zoom.
- Test default and maximum accessibility Dynamic Type (SwiftUI [`.accessibility5`](https://developer.apple.com/documentation/swiftui/dynamictypesize/accessibility5), UIKit [`.accessibilityExtraExtraExtraLarge`](https://developer.apple.com/documentation/uikit/uicontentsizecategory/accessibilityextraextraextralarge), AX5), not ordinary XXXL (`.xxxLarge`). Existing selected UI tests request `UICTContentSizeCategoryAccessibilityXXXL` using launch arguments; record the actual effective size and observation, rather than assuming coverage from a test name. Test smallest and larger **supported** screen sizes. If iPad or landscape is supported, include appropriate regular/compact classes and orientation; do not imply support not configured or tested. Use native scrolling and visibility management instead of cap, shrink-to-fit or truncating material text.
- Test light/dark, VoiceOver labels, grouping, reading order, focus after navigation/error, effective touch targets; Reduce Motion and Transparency where relevant. Pair caution/error with clear text/icon, not color alone. Verify contrast of actual rendered foreground/background where custom values are used. Avoid unneeded custom gestures or motion.
- Verify keyboard-open input and the complete logical CTA simultaneously visible, enabled/hittable at intended interaction boundary. Include screen/keyboard/target frame evidence where available, not only test names. Secure input masking must not reveal OTP.
- Preserve exact product identity/semantic context and safety information at all sizes. If a design fits only the default demo, it is unfinished.

## 6. Design and verification workflow for every UI change

Before coding, a short brief defines:
1. Clinician's intent, baseline steps/time if measured, pain point and intended improvement.
2. Current native components/tokens and reference alternatives, reuse decision, source/license and compatibility if external.
3. Actual screen hierarchy, navigation, copy, interactions and layout adaptation; normal/loading/empty/error/offline/long text/high-cardinality data and relevant security/clinical boundaries.
4. Specific acceptance tests with synthetic fixtures, exact product identity, localization and accessibility. Plan what would fail before the change, then run focused and full checks without weakening assertions.

After implementation, inspect actual before/after native renders using the same representative fixture/current state. Use default and largest text, supported sizes, relevant light/dark, keyboard state, VoiceOver/focus, reduced motion/transparency; exercise real semantic taps and filter/back flows. Record:

| Evidence | Record |
| --- | --- |
| Provenance | Exact commit/tree, fixture identity, device, OS/Xcode/simulator or physical device, relevant mode/size and state; source URL and associated active generation/date when applicable. No clinical/patient data in recordings. |
| Visual | Actual native screenshots/video before and after; check alignment, rhythm, safe area, clipping, wrap, contrast, controls, explicit hierarchy and touch targets. Note state/exact evidence; mark any untested combination. |
| Behavior | Focused new regression and existing invariant tests; name exact pass/fail, exact clipboard checks where relevant, real taps, keyboard/field/action frames, preserved search/identity/clinical constraints. |
| Outcome | State verified, untested, or blocked separately. Compare task steps/time if measured. Screenshot vs AX disagreement remains open until reconciled. A green assertion does not overrule actual visible failure. |

Use relevant installed native SwiftUI skills, Impeccable, design tools for exploration and comparison, and Xcode or a real iPhone Simulator for native acceptance. Rendered SwiftUI browser subsets, static Figma/Stitch or web mocks may inform design but are **not** native acceptance. Do not use web-based components as runtime. No speculative reruns, tests weakened to make a PR green, or fake visual claims. Report material visual or behavioral issues as a blocker. Main and native CI remain governed by existing engineering rules; physical iPhone and VoiceOver verification are separate release acceptance.

### Example: exact presentation filter

A fictional catalogue contains two x10/x20 packages of identical name, strength and form but different CIMs. User searches full presentation, chooses strength/form, opens exact package detail, returns and confirms query/filters/context, then clears. Compare the incumbent row with a vetted native alternative and select the best task accuracy/clarity; test both package IDs and clipboard. Check selected chips, long Romanian terms, empty/no-match, normal and AX5, keyboard, VoiceOver reading order and before/after native screenshots. Reject any design that obscures a package differentiator, loses exact CIM or pretends uncovered clinical evidence is safe.

### Agent handoff

The implementation brief must include the clinical task, reference examples/alternatives and chosen source, exact files/scope, design tokens and expected states, precise fixtures and assertions, and native evidence gates. Invoke task-specific available @ skills/plugins (native SwiftUI, Impeccable, testing, security as appropriate). Independently review the actual result rather than accepting a green test or attractive mockup. Use the `intermed-native-design` skill for reusable design-review workflow and this file for project-specific choices.
