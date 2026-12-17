# InterMED for iOS

InterMED is an offline-first Romanian medication reference for clinicians. Swift and SwiftUI are the only application stack. Open [the Xcode project](apps/ios/InterMED.xcodeproj) and follow the [build instructions](apps/ios/README.md).

**Development only.** The app offers a fictional catalogue. A valid grant is required before accessing a real catalogue. Development calculators and interaction previews have separate clinical approval gates and are excluded from Release.

## Project map

- [Product plan](plan/README.md) and [native acceptance criteria](plan/NATIVE_IOS.md)
- [Stitch responsibilities](plan/STITCH.md)
- [Build and verification](docs/DEVELOPMENT.md) and [privacy](docs/PRIVACY.md)

The TypeScript packages support data preparation, source validation and regression testing. They are outside the iOS runtime. Appwrite provides infrastructure for permitted data distribution. Never embed privileged credentials in the client or commit patient data.
