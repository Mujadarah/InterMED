# InterMED iOS test gates

A green web run does not cover iOS. The native job runs Swift package tests,
compiles unsigned Debug and Release simulator apps, and runs an XCTest smoke
flow in the shared Xcode scheme. The smoke uses fictional data only, with an isolated
preferences directory. It does not sign, deploy, or test a physical iPhone.

## Required on native pull requests

| Layer | What it must catch |
| --- | --- |
| Swift unit and parity tests | Romanian folding and search order (brand, DCI, CIM, ATC, manufacturer); duplicate identities; expiry and retention; versioned calculator vectors with invalid/missing inputs and edge rounding; all synthetic interaction outcomes and source labels. |
| Integration tests with fake network and temporary files | Interrupted, corrupt, stale or concurrent updates; never replace the last valid offline catalogue; cold reopen; stable Favorites across versions; preview and merge for web-compatible backup files; preserve existing Favorites and do not import recent searches. |
| XCTest UI smoke on an iPhone simulator | Start empty; use the fictional catalogue; search, open the exact strength, save a Favorite, go back with the query preserved, terminate and relaunch and verify the Favorite. Extend the smoke flows as backup, update recovery, calculators and preview become usable. |
| Automated accessibility on the simulator | Audit search, detail, settings and results for clipped or unlabeled content, short touch targets and contrast. Test large text and dark mode. Keep deterministic fixture state, stable accessibility identifiers and explicit assertions; never rely on live Appwrite in PR UI tests. |

Start with one specific available iPhone simulator, an unsigned build and
a short UI suite. Preserve the Swift tests and independent web CI. Run the
native and web checks for the exact current commit after every push;
a prior green run is not evidence for a new commit. Capture the Xcode
result bundle on failures when it can be kept free of private data.

The package includes a search check on 32,873 fictional products. It holds
visible results to 50, keeps the full count and order, and checks cancelled
search work. This protects result behavior, not a physical-device latency or
memory target.

## First physical iPhone pass (synthetic only)

1. Record the exact commit, scheme/configuration, iPhone model, and iOS version.
   Start on a fresh install; confirm the official catalogue stays unavailable
   and the app clearly requires opting into fictional data.
2. With the demo open, search `sirex`, then replace the query with `fictivol`.
   Confirm the old rows disappear and only the new match can be opened.
   Reopen `Șirex 40`, add it to Favorites, go Back, and verify query preservation.
3. Enable airplane mode and turn Wi-Fi off, force-quit and relaunch. Check that
   Favorites persists before reopening the demo and that the demo can be
   reopened and searched with no network. This tests bundled demo data, not
   offline recovery of an approved downloaded catalogue.
4. Repeat the search, detail, and add-to-Favorites steps with VoiceOver and the
   largest accessibility text size. Verify the spoken result identifies both
   name and strength, the favorite action announces its state, and the controls
   remain reachable. Cancel a data reset and confirm the Favorite remains;
   then confirm a reset and verify it is gone.

Record pass/fail per step and omit patient data, credentials, or identifiers
from screenshots and logs. A Release build should not show the Debug-only
calculators or fictional interaction tool.

## Before a beta is distributed

- Run clean install and in-place update on a physical iPhone. Download the
  approved sample, switch to airplane mode, fully close and relaunch, and
  verify the catalogue, search and Favorites. Interrupt a later update and
  confirm both the active data and saved preferences are unchanged.
- Verify device-level VoiceOver order; the largest supported Dynamic Type
  setting; Dark Mode, Reduce Motion and Reduce Transparency; system keyboard
  and back gestures. An automated accessibility audit does not replace this.
- On a representative older supported iPhone, measure cold launch, search
  latency and peak memory while loading or indexing a representative-sized
  dataset. Establish baselines and agreed regression limits before making
  performance a gate. Exercise backgrounding, app termination, lock/unlock,
  low storage, file pickers and protected local storage.
- Verify there is no query, calculator input or patient information in
  diagnostic logs or network requests. Prefer synthetic records for smoke
  tests; never put live records or Apple signing credentials in CI artifacts.
  Keep calculator sign-off and the opt-in synthetic interaction label
  independent of technical CI. A signed beta and physical-device pass
  require the separately authorized Apple workflow.

Apple references: [Xcode testing](https://developer.apple.com/documentation/xcode/testing),
[accessibility audits](https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app),
[physical and simulated devices](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices).
