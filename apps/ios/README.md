# InterMED for iOS

The native Swift/SwiftUI client is the sole application. See the [native scope
and parity checklist](../../plan/NATIVE_IOS.md). The current development
revision implements native navigation, local search, details, Favorites, recent
searches, JSON backup/restore and a confirmed local-data reset in Settings.
Normal launches do not offer a fictional catalogue or interaction preview. The
personal Shell Test build can download only its exact private ANMDMR lookup
generation after the tester signs in. Debug simulator tests explicitly enable
isolated fictional fixtures. They are never exposed in Release builds.

The native transport checks authenticated Shell Test downloads before activation. It binds the release and bundle metadata, limits file sizes, and
verifies the compressed and decoded lengths and SHA-256 digests. It also checks
the embedded generation, source set, record counts, and the same internal
fingerprint as the published dataset contract, validates each record and checks that its links
resolve. The offline store keeps a previous validated generation when a write
fails or a newer download is corrupt. The iOS runtime binds storage and display
to a separate, unexpired permission for the exact identity-only generation.
On first launch with a grant, the app uses the verified local catalogue if available;
otherwise it downloads the matching Appwrite publication. Later launches use the
verified cache offline. Without a grant, it neither opens the cache nor makes a request.

## Private catalogue session

An authorized personal build requires an independently approved Appwrite
publication (manifest row, bundle row and private file) readable only by the
dedicated personal test account. Register the actual signed beta bundle ID
with Appwrite when platform registration is needed. No server API key or user
email goes into the app. The empty Catalog screen offers InterMED sign-in
directly; the same controls remain available in Settings. The tester can supply
the authorized email, request an Appwrite one-time code and enter it on that
device. No ANMDMR account is required. Catalog shows progress as it prepares
the snapshot, and search is visible once a snapshot is ready. The client
checks the account ID and stores the first-party session cookie in the
device-only Keychain. No mail is sent until the user taps the request button.

The app never issues an anonymous catalogue request and fetches only exact
generation IDs named in its independent grants. It keeps the verified snapshot
available offline on the same device until either the source permission or
the known Appwrite session expiry. Server-side revocation is detected on the
next authenticated request, not while the device is offline. Local sign-out
deletes the credential and downloaded catalogue; it does not remotely revoke
the Appwrite session on other devices. The checked-in personal grant is bound
to one exact generation, one account, and an expiration. It does not
authorize old snapshots, public distribution, or clinical decision support.

## Build and test

- Portable local search and preferences tests: `cd apps/ios && swift test`.
  Swift 6 or newer is required. Running these tests on Linux does not build
  SwiftUI or validate iOS behavior.
- On a Mac with a supported Xcode and iOS simulator SDK, open
  `apps/ios/InterMED.xcodeproj`, select the **InterMED** scheme and a simulator.
  The project uses a local Swift package and no third-party packages.
- On an ordinary launch, a build without an approved catalogue should show
  that none is available, not substitute a fictional list. Run the XCTest target
  to exercise search and Favorites with explicitly enabled test fixtures.
- Use **InterMED** for ordinary local development and tests; its Archive
  action uses **Release**. The separate **InterMED Beta** scheme archives
  only the iOS app using **Beta** with bundle ID `com.brandon.intermed.beta`.
  CI builds this Beta app without signing and checks its bundle ID.

## Swift lint

Swift sources are linted with [SwiftLint](https://github.com/realm/SwiftLint)
(free, open source, Apache-2.0). `scripts/swift-lint.mjs` downloads exactly one
pinned release artifact into the gitignored `.tools/` cache and verifies its
SHA-256 before first execution; never run unpinned binaries or remote install
scripts. The configuration in `.swiftlint.yml` is deliberately conservative:
only rules the existing codebase already passes are active, so no legacy file
needs mass edits. Read-only linting never modifies files.

- `node scripts/swift-lint.mjs` — lint Swift files changed on the current branch.
- `node scripts/swift-lint.mjs --all` — lint every tracked Swift file.
- `node scripts/swift-lint.mjs --fix <files>` — developer-invoked safe
  autocorrect, scoped to the given files only; diff-review the result before
  committing. There is no auto-fix in CI.

CI runs the same changed-file lint as an advisory step (`continue-on-error`)
in the native iOS job; it never blocks the gate. Known limits: the pinned
artifact is the macOS portable build, so the runner requires macOS; in
changed-file mode, pre-existing violations inside a file you touch are
reported along with new ones; the disabled legacy style rules in
`.swiftlint.yml` are documented candidates for future per-file opt-in.

## Private beta archives

For an authorized private beta, manually start the Xcode Cloud workflow
whose iOS **Archive** action selects **InterMED Beta**. Use only the internal
TestFlight group **InterMED Private**. Record the actual Xcode Cloud build
number separately from the repository version. See the
[build handoff](../../plan/NATIVE_IOS_BUILD_HANDOFF.md#manual-xcode-cloud-beta-archive)
for checks before starting the workflow.

Keep signing keys, account credentials, proprietary data and patient
information out of source, fixtures and CI logs.
