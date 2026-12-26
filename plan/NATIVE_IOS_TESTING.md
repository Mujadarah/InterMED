# InterMED iOS test gates

Native CI runs Swift package tests, builds unsigned Debug and Release simulator
apps and runs XCTest smoke tests with fictional data and isolated preferences.
It also builds an unsigned Beta for a generic iPhone destination and checks the
bundle ID. CI produces no signed build and does not deploy or test on hardware.

## Required on native pull requests

| Layer | What it must catch |
| --- | --- |
| Swift unit and parity tests | Romanian folding and search order (brand, DCI, CIM, ATC, manufacturer); duplicate identities; expiry and retention; versioned calculator vectors with invalid/missing inputs and edge rounding; all synthetic interaction outcomes and source labels. |
| Integration tests with fake network and temporary files | Interrupted, corrupt, stale or concurrent updates; never replace the last valid offline catalogue; cold reopen; stable Favorites across versions; preview and merge for web-compatible backup files; preserve existing Favorites and do not import recent searches. |
| XCTest UI smoke on an iPhone simulator | Start empty with Debug fixtures enabled and use the fictional catalogue. Search, open the exact strength, save a Favorite, go back with the query preserved, terminate and relaunch and verify the Favorite. Extend the smoke flows as backup, update recovery, calculators and preview become usable. |
| Automated accessibility on the simulator | Audit search, detail, settings and results for clipped or unlabeled content, short touch targets and contrast. Test large text and dark mode. Keep deterministic fixture state, stable accessibility identifiers and explicit assertions; never rely on live Appwrite in PR UI tests. |

Start with one specific available iPhone simulator, an unsigned build and
a short UI suite. Preserve the Swift tests and independent data CI. Run the
native and data checks for the exact current commit after every push;
a prior green run is not evidence for a new commit. Capture the Xcode
result bundle on failures when it can be kept free of private data.

The package includes a search check on 32,873 fictional products. It holds
visible results to 50, keeps the full count and order, and checks cancelled
search work. This protects result behavior, not a physical-device latency or
memory target.

## Wave 1 M1 signed iPhone acceptance (proposed)

Build 4's positive private offline feedback is qualitative history. Current main still needs its own signed physical pass. Obtain separate approval for the exact build and test scope first. For each run record SHA, build number, scheme/configuration, fixture settings, device model, iOS version and dataset version where permitted. Mark each step passed, failed, blocked (with exact reason) or untested. Record unavailable features explicitly. A blocked or unavailable check cannot count as a pass. Keep simulator, signed Debug and normal private build evidence separate.

### Normal private Beta or Release (no fixture flags)

- Start clean without fixture flags. Expect no demo or interaction preview. Verify signed-out access stays closed. Within approved private scope only, sign in by email code and verify the exact authorized identity generation.
- With valid local authorization, complete three airplane-mode force-quit/reopen cycles with Wi-Fi off. Check exact identity lookup, Favorites and visible freshness each time. Verify RCP and PIL remain marked unavailable. The app downloads no documents for offline use.
- Online, check the ANMDMR Nomenclator destination for a valid CIM (search filtered by the exact CIM) and for a missing or invalid CIM (general form). Verify the app distinguishes catalogue search from direct document access. Record any unavailable case as blocked. A browser handoff proves neither a matching result nor a successful PDF load. Before opening any external document, confirm the name, strength, form and exact CIM all match.
- Interrupt a controlled update and verify the same valid generation and preferences survive. Separately verify that expired authorization blocks private lookup even with cached bytes. Record any unavailable test setup as blocked. Never bypass expiry or alter production to induce failure.
- Measure cold startup and reopen to usable search, query-to-results latency, peak memory, update duration and low-storage recovery. Record sample counts and conditions. Report search P95 against a provisional target below 150 ms on the oldest supported iPhone. No hardware target is claimed here.

### Signed Debug with fictional fixtures

Launch from Xcode with `INTERMED_TEST_ENABLE_FIXTURES=1` and a fresh UUID in `INTERMED_TEST_PREFERENCES_ID` for each independent run. Reuse both settings across relaunches within that run to keep the same isolated preferences. Use a disposable install without private sign-in. Simulator-only injection cannot establish device behavior. Complete ten synthetic search → exact detail → Favorite → back journeys, including similar strengths and rapid query changes. Check form, strength and CIM where supplied, explicit missing fields, saved state and preserved query. Require zero wrong selections. Include the following checks.

1. Record the exact commit, scheme/configuration, iPhone model, and iOS version.
   Start on a fresh install and confirm the private catalogue stays unavailable.
   Explicitly open the fictional catalogue in Settings.
2. With the demo open, search `sirex`, then replace the query with `fictivol`.
   Confirm the old rows disappear and only the new match can be opened.
   Reopen `Șirex 40`, add it to Favorites, go Back, and verify query preservation.
3. Enable airplane mode and turn Wi-Fi off, force-quit and relaunch with the fixture flag. Check that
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

## Apple Files round trip (physical iPhone, not yet verified)

Simulator CI injects fictional backup bytes before the system picker. It
covers preview and restore behavior, not the Files UI, security-scoped URL,
or export write. Run the full synthetic sequence on a fresh, disposable signed Debug install
with the Debug settings above and `INTERMED_TEST_PREFERENCES_BACKUP` unset. Use the actual system picker and save panel. Repeat on a disposable
normal private beta without fixtures using only the synthetic backup. In that
run skip opening a demo result and expect zero recent searches throughout.
Record the recent-search case as untested on that build. Record build, iOS version, Files location,
and pass/fail for each step. Use no real data.

1. Place a fictional InterMED v1 JSON backup in a writable Files location.
   Include one stable product ID, such as `mp\u001ffictional\u001fbackup-favorite`
   in JSON. The app deliberately omits built-in demo Favorites from export,
   so saving only a demo Favorite cannot verify a round trip.
2. In **Stare și setări → Importă favoritele**, cancel at the system picker;
   verify no preview appears and nothing changes. Reopen, select the JSON,
   check its basename, export date, and one new Favorite, then cancel from
   the app preview and confirm Favorites is unchanged. Reopen and confirm;
   verify exactly one Favorite was added.
3. In **fixture Debug only**, open a fictional result to create one recent search.
   Skip that preparation in Beta.

   **In both Debug and Beta**, choose **Exportă preferințele**, cancel at
   the system save panel, and verify no
   file appeared. Reopen, save a uniquely named `.json`, and confirm it is
   visible in Files. Inspect the JSON and confirm it contains one Favorite
   and either one fictional recent search (fixture Debug) or none (beta).
4. Confirm a local reset only in this disposable install. Verify the saved JSON
   is still present in Files. Reimport that exact file and confirm the preview
   reports one new Favorite and ignores one recent search in fixture Debug
   or zero in beta. Verify exactly one
   Favorite, no restored recents, and no duplicates when opening the same file
   again. Force-quit and relaunch; verify the Favorite persists.

## Before a beta is distributed

- Run clean install and in-place update on a physical iPhone. Download the
  exact authorized identity generation with valid access, switch to airplane mode, fully close and relaunch, and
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
