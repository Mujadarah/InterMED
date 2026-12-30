---
name: intermed-native-design
description: Use when designing, reviewing, polishing, or delegating InterMED native iOS SwiftUI screens, medication search and filters, clinical detail rows, sign-in, offline status, accessibility, component reuse, or visual QA; especially when a screen looks cramped, inconsistent, or passes tests without credible visual evidence.
---

# InterMED native design quality

Design an approachable, precise clinical reference, not a decorative demo. Native Swift and SwiftUI are absolute: no web/PWA, webview wrappers, React/HTML/CSS UI, Android components, cross-platform UI layer, or replacement of native navigation. Preserve the authorized clinical scope and source permissions.

## Before drawing or coding

1. Read the repo's `AGENTS.md`, `DESIGN.md`, `plan/NATIVE_IOS.md`, and `plan/CLINICAL_SAFETY.md`; inspect the exact current app and active PRs. If DESIGN.md is absent, use these rules plus incumbent code, and report that the standard is missing. Do not silently invent a design system.
2. Write the brief in this order: clinician's task and use context; current friction and measured baseline (steps/time to exact task if evidence exists); accepted native reference and alternatives; reusable component decision; expected hierarchy/interactions/states; concrete visual and behavioral acceptance tests. Identify unmeasured assumptions instead of manufacturing benchmark numbers.
3. Research before deciding. Compare incumbent patterns with Apple HIG, relevant high-quality native clinical reference workflows (e.g. Mediately, without copying proprietary content), and free, reputable native SwiftUI components. Select what is demonstrably better, including your own implementation if stronger. A third-party component must be native SwiftUI or appropriate Apple-native API, compatible with deployment targets, accessible, usable offline where needed, license-compatible with explicit provenance, maintained and dependency/privacy/security-reviewed. Do not install dependencies or copy assets/code without checking rights and authorization. A web component may inspire a pattern, not become the app's runtime. Use candidates only when they improve the workflow, not for novelty.
4. Prefer Apple-native navigation, SF/system typography and semantic colors, existing shared patterns, and system-defined safe areas. Adapt content in points using Dynamic Type and available width. Treat non-Apple references as concepts rather than imported breakpoint scales, branded controls or conflicting tokens. Avoid arbitrary values: use the project's actual scale; document justified new tokens and reuse them.

## Reference priority

- [Apple HIG layout](https://developer.apple.com/design/human-interface-guidelines/layout): authority for native hierarchy, adaptive layout, safe areas and Dynamic Type; [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility) and [components](https://developer.apple.com/design/human-interface-guidelines/components) for native behaviors.
- [Material Design 3 canonical layouts](https://m3.material.io/foundations/layout/canonical-examples/overview): list/detail and supporting-content concepts, not Android widgets.
- [Fluent 2 layout](https://fluent2.microsoft.design/layout), [Carbon spacing](https://carbondesignsystem.com/building-blocks/foundations/spacing/overview), [Atlassian spacing](https://atlassian.design/foundations/spacing/): grouping, rhythm, consistency and density.
- [Ant Design layout](https://ant.design/docs/spec/layout/): dashboard/grid inspiration only; do not impose its desktop grid on iPhone.
- Use Impeccable and build-ios-apps SwiftUI UI patterns/Liquid Glass/debugger skills when available; use real native simulator screenshots and tests rather than web approximation for acceptance. Design research never changes clinical licensing or review gates.

## Implement and review

- Prioritize exact medication identity (name, DCI, strength, form, package and CIM), clear filter logic and preserved search/back/favorites context. A dense result row must remain legible, distinct and tappable; never trade away high-risk differentiators to look clean.
- Use a single logical primary action, visible and hittable while keyboard is active; confirm its entire frame and the focused field remain simultaneously visible, above keyboard/action, at default and largest supported accessibility text. Let content flow/scroll; preserve functional focus, secure masked OTP, explicit verification, immutable requests, real native edit menus and exact input boundaries.
- Keep source trust states distinct: demo/fictitious vs approved source; fresh checked metadata vs pinned payload's own source version; stale/offline/recovered vs failed or unavailable. Never collapse unknown into no risk, hide required warnings, infer verified source rights, or activate data. Use truthful compact status with accessible details, not a warning banner that obscures the task or a cosmetic badge alone.
- Use labeled controls and meaningful VoiceOver focus order; a caution communicates by text and icon in addition to color. Use >=44x44 pt effective hit targets by default; support light/dark, Dynamic Type including AX5 (SwiftUI `.accessibility5`; UIKit `.accessibilityExtraExtraExtraLarge`), not ordinary `.xxxLarge`, Reduce Motion/Transparency, long localized text, small and larger supported dimensions. Do not cap accessibility text or rely on color alone to communicate clinical status.
- Check empty/loading/error/recovery, long exact values, offline/no connectivity, keyboard open, interactions and transition/back context relevant to the change. Use representative fictional fixtures only unless separately authorized.

## Native evidence contract

1. Capture current and proposed actual renders with the native simulator, same relevant fixture/state, sizes, and environment; compare alignment, whitespace, hierarchy, truncation, hit areas and task steps. Compare meaningful alternatives before polishing. A SwiftUI browser subset preview is exploration only, never native acceptance.
2. Run focused regression on the changed behavior and preserved boundaries. Add test-first acceptance and negative cases; don't remove or weaken assertions, switch to coordinates to bypass an actual broken control, or blindly rerun CI. For global controls verify visible occurrence, frame geometry and real semantic action at the interaction boundary.
3. Record an evidence matrix: exact commit or tree, simulator model/OS/Xcode, fixture, state, default and AX5 (record requested and observed effective size), dark/light, VoiceOver/focus order, reduced motion/transparency if relevant, viewport/keyboard/target geometry, screenshot or video and test outcome. Distinguish observed, untested and blocked; don't claim coverage from an attachment title.
4. Screenshot/AX disagreement is a real open issue until reconciled. Preserve logs, inspect capture timing and recording; do not assert that secure-input redaction explains missing keyboard without evidence. If simultaneous input and action visibility is unproven, report it and hold visual acceptance. Use fresh native evidence for changed UI; pass full repo/macOS checks before merge. Physical iPhone and VoiceOver acceptance are separate release gates.
5. Present a short conclusion: user-task improvement vs baseline, design choices and reuse rationale, exact evidence, residual limitations and next gate. Before dispatching a coding agent, include the brief, exact scoped files, relevant @ skills/plugins (when supported), fixtures, source/authorization boundaries and test/evidence gates. Do not ask for a cosmetic redesign without specifying the clinical task.

## Worked example: medication lookup

Goal: distinguish two packages of the same official presentation while maintaining filters after opening and returning from detail. Compare incumbent native List row with a candidate reusable SwiftUI row; keep exact form/strength and package/CIM visible, wrap filters dynamically, and prefer the native row that minimizes errors and taps. Use synthetic same-name/strength/form x10 and x20 packages with distinct CIMs; test exact selection, detail identity, copy and back context, reset, invalid/no-match, normal and AX5. Compare native screenshots and measured flows, including dark mode and VoiceOver order where available. If a candidate is prettier but obscures pack identity, reject it. Do not ship with unresolved clinical or visual blockers.
