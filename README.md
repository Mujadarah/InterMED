# InterMED for iOS

InterMED is an offline-first Romanian medication reference for clinicians. The sole application is native iOS, built with Swift and SwiftUI. Open [the Xcode project](apps/ios/InterMED.xcodeproj) and follow the [build instructions](apps/ios/README.md).

**Private evaluation only.** Normal launches offer neither a fictional catalogue nor an interaction preview. Both require Debug with `INTERMED_TEST_ENABLE_FIXTURES=1`. Development calculators are Debug-only. Clinical use remains unapproved.

The private Shell Test requires email-code sign-in and a separate grant for one exact identity-only catalogue generation. A verified download supports local lookup while authorization remains valid.

This catalogue has no verified direct RCP or patient leaflet (PIL) links. The app downloads no documents for offline use. Online, the ANMDMR Nomenclator action requests a catalogue search filtered by exact CIM when valid. A missing or invalid CIM leads to the general search form. Before opening any external document, confirm the product name, strength, form and exact CIM match.

## Project map

- [Product plan](plan/README.md) and [native acceptance criteria](plan/NATIVE_IOS.md)
- [Native roadmap](plan/ROADMAP.md), [testing and release gates](plan/NATIVE_IOS_TESTING.md), and [Stitch responsibilities](plan/STITCH.md)
- [Build and verification](docs/DEVELOPMENT.md) and [privacy](docs/PRIVACY.md)

The TypeScript packages support data preparation, source validation and regression testing. They are outside the iOS runtime. Appwrite provides infrastructure for permitted data distribution. Never embed privileged credentials in the client or commit patient data.
