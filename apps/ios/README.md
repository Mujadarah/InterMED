# InterMED for iOS

The native Swift/SwiftUI client is the sole application. See the [native scope
and parity checklist](../../plan/NATIVE_IOS.md). The current development
revision implements native navigation, local search, details, Favorites, recent
searches, JSON backup/restore and a confirmed local-data reset in Settings.
Normal launches do not offer a fictional catalogue or interaction preview. The
checked-in build does not download the hosted catalogue or read real medication
data because it has no independent grant. Debug simulator tests explicitly
enable isolated fictional fixtures. They are never exposed in Release builds.

The native transport can validate an anonymous Shell Test download as a
candidate. It binds the release and bundle metadata, limits file sizes, and
verifies the compressed and decoded lengths and SHA-256 digests. It also checks
the embedded generation, source set, record counts, and the same internal
fingerprint as the published dataset contract, validates each record and checks that its links
resolve. The offline store keeps a previous validated generation when a write
fails or a newer download is corrupt. The iOS runtime binds storage and display
to a separate, unexpired permission for the exact identity-only generation.
On first launch with a grant, the app uses the verified local catalogue if available;
otherwise it downloads the matching Appwrite publication. Later launches use the
verified cache offline. Without a grant, it neither opens the cache nor makes a request.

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
- The development bundle identifier in the Xcode project is for unsigned
  simulator builds. For device tests, use a separately selected and
  team-owned beta identifier and signing configuration. This repository
  does not register identifiers, perform signing, or upload builds.

Keep signing keys, account credentials, proprietary data and patient
information out of source, fixtures and CI logs.
