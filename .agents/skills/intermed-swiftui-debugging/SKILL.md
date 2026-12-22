---
name: intermed-swiftui-debugging
description: Triage authorized SwiftUI/XCUITest failures in the InterMED iOS CI suite — use when a simulator UI test fails intermittently (element never appeared, tap had no effect, accessibility query hung) and you must distinguish lost system input from readiness races and rendering bugs before proposing any fix.
---

# InterMED SwiftUI/XCUITest failure triage

Hard rules, verified empirically in this repository (December 2026):

1. **Never retap, retry-loop, add sleeps, or weaken an assertion to make a failure pass.** A green run proves nothing about root cause. If a proposed "fix" is a repeat of the same action, stop — that is masking, not repair.
2. **One single bounded tap per action.** The tests are written this way deliberately; preserve it.

## Step 1 — Pin the exact evidence before theorizing

- Record the exact commit SHA, the runner image version (from the "Set up job" log), the job start time, and `timeout-minutes` of the workflow.
- Extract the timestamp-aligned XCTest event log (`t = Ns` lines) for the failing test only. Tests in this suite share helpers and fixture strings, so always confirm which test a log line belongs to by checking `Test Case ... started/failed` boundaries.
- **Preserve the xcresult artifact before anything can destroy it.** If the job hit its timeout, cancellation skips the artifact upload step entirely (`if: failure()` never runs) — the failure hierarchy and screenshots are then unrecoverable. Say so explicitly when this happened; it is missing evidence, not a detail.

## Step 2 — Recognize the runner blackout signature

The recurring infrastructure failure on these runners looks like this:

- An accessibility query hangs ~30 s: the log shows `Checking existence of ...` followed by the identical line `(retry 1)` exactly ~31 s later, with total silence in between.
- Recovery is gradual, not instant: queries start answering but multi-second stalls continue for another 10–50 s.
- Input synthesized in the first seconds after recovery can vanish with zero effect while every subsequent accessibility query answers in ~1 s.

If there is no blackout in the failing test's timeline, the failure is probably _not_ this infrastructure issue — investigate the app and test first.

## Step 3 — Classify the failure: three mutually exclusive causes

For a tap that "did nothing", determine which of these applies. Do not guess; each has a different evidence signature and a different (or absent) fix.

**A. Readiness race (fixable, test-side).** The element was hittable but _disabled_ when tapped. Verified fact: SwiftUI buttons remain hittable while disabled, and a tap on a disabled button is silently swallowed — the closure never fires, with no visible effect. Signature: a state transition in flight (e.g. an async load) that ends in the element's enabled transition; the correct fix is a bounded `wait(for: \.isEnabled, toEqual: true)` before the existing single tap. Prove it with a controlled reproduction that holds the busy window open (fixture gate, never freeze the main thread) and shows `enabled=false` at tap time.

**B. Rendering/logic bug (fixable, product-side).** The tap worked but the expected element legitimately isn't rendered. Determine what _should_ render by reading the view state machine: in this codebase, catalogue retry/error states render deterministically from `snapshot`/`hasCatalogueGrant`/`hasPrivateSession` — there is no async or layout dependency once the state is set. If the state says the element must be visible and it isn't, you have a real product bug; reproduce deterministically and fix the product code.

**C. Lost system input (NOT fixable in this repo).** The element was found, the interrupt check passed, the idle wait completed, synthesis succeeded — and the app remained fully responsive to queries afterwards (polls answering in ~1 s) while the action never happened. Signature confirms: the tap lands inside a post-blackout recovery window. There is nothing in the app to synchronize with — the element was already in its final actionable state. No test or product change can fix input dropped below the app; report it as runner infrastructure with the evidence chain, and do not open a speculative PR.

## Step 4 — Evidence discipline

- A final-hierarchy state that is _unreachable through any execution path_ of the tapped action proves the action never ran (proof by elimination). Enumerate the paths in code before claiming this.
- Compare the tap timestamp against the blackout window: seconds-after-recovery is the danger zone.
- Local reproduction must use the same synthetic fixture, the same simulator/OS/Xcode versions as CI, and controlled fault injection (e.g. SIGSTOP the app process for a bounded window). Report negative reproductions honestly: "could not reproduce" plus the concrete next diagnostic is a valid outcome.
- Distinguish "the mechanism exists" (reproducible under forced conditions) from "the mechanism caused the historical CI failure" (requires direct evidence from that run). Never claim the second from the first.
- Record exactly what evidence is missing (destroyed artifact, absent hierarchy, untimed event) rather than filling the gap with a plausible story.

## Step 5 — Fix criteria

Propose a fix only when: the failure is reproduced under controlled conditions, the minimal change eliminates the reproduction, every pre-existing assertion is unchanged, and the full suite passes unmodified. Report evidence and limits; never claim a fix from a green CI run alone.
