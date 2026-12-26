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

The checked-in Shell Test grant enables sign-in for one private Appwrite
publication. Read-only access requires the authorized account’s email-code
session and valid permission for that exact identity-only generation. Offline
access to the verified cache ends at the earlier of session or permission
expiry. The app detects server-side revocation on the next authenticated
request. A private handoff still requires review of the exact publication,
online validation and offline verification on a signed iPhone build.

The native target includes the existing InterMED monogram as an opaque 1024 px
image in an [Apple app icon asset catalog](https://developer.apple.com/documentation/xcode/configuring-your-app-icon).
iOS applies the icon shape. It doesn't require any Apple kit art or third-party assets.

## Manual Xcode Cloud Beta Archive

The standard **InterMED** scheme is for local development and tests, and its
Archive action uses **Release**. The shared **InterMED Beta** scheme archives
only the iOS app, using the existing **Beta** configuration and bundle ID
`com.brandon.intermed.beta`. CI verifies that identifier in an unsigned iPhone
build; it does not test Cloud signing or distribution.

1. Before starting anything, have the authorized Apple team verify that the
   Xcode Cloud Beta workflow is manual-only, that its iOS **Archive** action
   selects **InterMED Beta**, and that the Default workflow cannot trigger an
   unintended archive. Those settings cannot be verified from this repo.
2. With separate approval, manually start the Beta workflow for the verified
   commit. Limit TestFlight distribution to the internal **InterMED Private**
   group; do not use external testing or App Store distribution.
3. Record the commit and actual Xcode Cloud build number. The live Cloud build
   number is separate from the version and build settings in the repository.
   Record the iPhone model and iOS version with any device test results.

Never commit credentials, a signing certificate, or provisioning material.
This handoff does not authorize signing, uploading, or release.
