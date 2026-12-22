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
pinned release artifact into the gitignored `.tools/` cache. The pinned
archive digest is verified before extraction and the pinned executable digest
is verified on every invocation, including cache hits; a tampered, replaced
or symlinked cached binary is never executed — the cache is wiped and
refetched once, and a second mismatch aborts the run. Never run unpinned
binaries or remote install scripts. The configuration in `.swiftlint.yml` is
deliberately conservative: correctness rules stay enabled even where legacy
sources violate them (those findings are reported honestly), and only
style/size/formatting rules with widespread legacy violations are disabled,
each documented as a candidate for future per-file opt-in. Read-only linting
never modifies files.

- `node scripts/swift-lint.mjs` — lint Swift files changed vs the `origin/main`
  merge base, including staged, unstaged and untracked working-tree files.
- `node scripts/swift-lint.mjs --base <ref>` — same, against an explicit ref.
- `node scripts/swift-lint.mjs --all` — lint every tracked Swift file.
- `node scripts/swift-lint.mjs --fix file.swift ...` — developer-invoked safe
  autocorrect. It requires explicitly named, tracked Swift files (never
  `--all`, never the implicit diff) and applies only whitespace-pure rules
  (`trailing_whitespace`, `trailing_newline`, `vertical_whitespace`), so
  semantic, correctness, clinical or test logic cannot be rewritten; it then
  re-lints read-only and reports any remaining violations. Diff-review the
  result before committing. There is no auto-fix in CI.

Any violation — error or warning — is reported with its severity and exits
non-zero; warnings are never silently passed, and unparseable linter output
is never treated as a clean result even when the process exit code is zero.
File arguments follow a portable contract: backslashes are accepted as
separators on input, and every path inside the runner is a repo-relative
forward-slash path. Symlinked lint targets, paths escaping the repository
through symlinked parent directories and symlinked `.tools` cache ancestors
are all refused before any linting, deleting or downloading happens.
Synthetic fixtures under `tests/fixtures/swiftlint/` are never selected
implicitly; they exist for toolchain smoke tests and durable vitest
regression coverage (`tests/swift-lint.test.ts`) of the path guards,
integrity verification, selection semantics, output interpretation,
read-only behavior and fix guards. The git-dependent regression tests use
isolated temporary repositories with explicit refs rather than the checkout
they run in, so they pass identically in shallow detached CI checkouts.

CI runs the lint in the isolated `Swift lint` workflow (only for changes
touching Swift sources or the lint tooling), never inside the native iOS job:
a blocking fixture smoke validates the toolchain end to end, and the
changed-file lint step is advisory (`continue-on-error`). No existing
required check is advisory or otherwise changed. Known limits: the pinned
artifact is the macOS portable build, so linting requires macOS; in
changed-file mode, pre-existing violations inside a file you touch are
reported along with new ones; the disabled style rules in `.swiftlint.yml`
are documented candidates for future per-file opt-in.

## Private beta archives

For an authorized private beta, manually start the Xcode Cloud workflow
whose iOS **Archive** action selects **InterMED Beta**. Use only the internal
TestFlight group **InterMED Private**. Record the actual Xcode Cloud build
number separately from the repository version. See the
[build handoff](../../plan/NATIVE_IOS_BUILD_HANDOFF.md#manual-xcode-cloud-beta-archive)
for checks before starting the workflow.

Keep signing keys, account credentials, proprietary data and patient
information out of source, fixtures and CI logs.
