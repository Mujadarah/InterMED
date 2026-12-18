# InterMED iOS build handoff

Build the SwiftUI app in apps/ios from a specific commit whose native and data checks passed. A green check on
an earlier commit does not cover the current draft. Do not select a signing
team to run the simulator.

## Build and run on Brandon's Mac

1. Fetch `origin/main` and check out the exact post-merge commit identified in
   the handoff message after its native and medication-data checks pass.
2. Open `apps/ios/InterMED.xcodeproj`. Select **InterMED** and an iPhone
   simulator. CI verified Xcode 26.6 and an iPhone 17 simulator on iOS 26.5.
   Press **⌘R**. The Swift package is local and needs no dependency download,
   account, or secret.
3. In an ordinary launch, a build without an approved catalogue shows that none
   is available and does not offer a demo. Run the XCTest target for isolated
   fixture-based search and Favorites coverage. This does not verify the real
   catalogue on a signed iPhone.
4. To reproduce CI, use `swift test` from `apps/ios` and **Product → Test** in
   Xcode with the shared scheme. See the [complete test gates](NATIVE_IOS_TESTING.md).

The checked-in configuration does not enable a real catalogue. A real-data
handoff requires a reviewed exact Appwrite publication, online validation and
offline device verification; a green simulator run does not establish those.

The native target includes the existing InterMED monogram as an opaque 1024 px
image in an [Apple app icon asset catalog](https://developer.apple.com/documentation/xcode/configuring-your-app-icon).
iOS applies the icon shape. It doesn't require any Apple kit art or third-party assets.

## Separate device build

Use the separately agreed beta bundle identifier and the authorized Apple
team before building for a physical device. Keep team-specific settings local.
Never commit credentials, a signing certificate, or provisioning material.
Record the commit, iPhone model and iOS version with device results. TestFlight
upload and release are separate from the simulator handoff and require their
own approval. No individual registration, signing, or upload has been
performed by this draft.
