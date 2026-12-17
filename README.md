# InterMED for iOS

InterMED is an offline-first Romanian medication reference for clinicians. The sole application is native iOS, built with Swift and SwiftUI. The former web/PWA client is retired from the product plan; its archived evidence does not establish native readiness. Open [the Xcode project](apps/ios/InterMED.xcodeproj) and follow the [build instructions](apps/ios/README.md).

**Development only.** The app offers a fictional catalogue. A valid grant is required before accessing a real catalogue. Development calculators and interaction previews have separate clinical approval gates and are excluded from Release.

## Project map

- [Product plan](plan/README.md) and [native acceptance criteria](plan/NATIVE_IOS.md)
- [Native roadmap](plan/ROADMAP.md), [testing and release gates](plan/NATIVE_IOS_TESTING.md), and [Stitch responsibilities](plan/STITCH.md)
- [Build and verification](docs/DEVELOPMENT.md) and [privacy](docs/PRIVACY.md)

The TypeScript packages support data preparation, source validation and regression testing. They are outside the iOS runtime. Appwrite provides infrastructure for permitted data distribution. Never embed privileged credentials in the client or commit patient data.
