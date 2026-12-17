# InterMED for iOS

The native Swift/SwiftUI client is the sole application. See the [native scope
and parity checklist](../../plan/NATIVE_IOS.md). The current development
revision implements native navigation and a clearly marked, optional fictional
catalogue with local search, details, Favorites, recent searches and JSON
backup/restore and a confirmed local-data reset in Settings. The checked-in build does not download the hosted
catalogue or read real medication data because it has no independent grant. Debug builds have development calculators with no saved
inputs and an opt-in interaction preview with a fixed set of fictional products
and an optional comparison between two fictional sources. These tools are excluded from Release builds and
are not for clinical use.

The native transport can validate an anonymous Shell Test download as a
candidate. It binds the release and bundle metadata, limits file sizes, and
verifies the compressed and decoded lengths and SHA-256 digests. It also checks
the embedded generation, source set, record counts, and the same internal
fingerprint as the published dataset contract, validates each record and checks that its links
resolve. The offline store keeps a previous validated generation when a write
fails or a newer download is corrupt. The iOS runtime binds storage and display
to a separate, unexpired permission for the exact identity-only generation.
Without a configured grant, it neither opens cached data nor makes a request.

## Build and test

- Portable local search and preferences tests: `cd apps/ios && swift test`.
  Swift 6 or newer is required. Running these tests on Linux does not build
  SwiftUI or validate iOS behavior.
- On a Mac with a supported Xcode and iOS simulator SDK, open
  `apps/ios/InterMED.xcodeproj`, select the **InterMED** scheme and a simulator.
  The project uses a local Swift package and no third-party packages.
- On first launch, open **Stare și setări → Deschide catalogul demonstrativ**.
  Search for `șirex` or `sirex`, inspect both strengths, save one product
  to **Favorite**, then return to the same search.
- The development bundle identifier in the Xcode project is for unsigned
  simulator builds. For device tests, use a separately selected and
  team-owned beta identifier and signing configuration. This repository
  does not register identifiers, perform signing, or upload builds.

Keep signing keys, account credentials, proprietary data and patient
information out of source, fixtures and CI logs.
