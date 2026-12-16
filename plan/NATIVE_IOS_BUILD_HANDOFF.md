# InterMED iOS build handoff

The SwiftUI app lives in `apps/ios` in the same repository as the web app.
Development stays separate from the deployed web app. Always build a specific
commit whose **Native iOS checks** and **Web checks** passed; a green check on
an earlier commit does not cover the current draft. Do not select a signing
team to run the simulator.

## Build and run on Brandon's Mac

1. Fetch draft PR [#198](https://github.com/Mujadarah/InterMED/pull/198).
   The verified cancellable-search build is
   [`597927a`](https://github.com/Mujadarah/InterMED/tree/597927a254b36863977b6c70fc54805a04199ca2).
   It passed [native CI](https://github.com/Mujadarah/InterMED/actions/runs/49885783065)
   and [web CI](https://github.com/Mujadarah/InterMED/actions/runs/49885783039).
   Earlier fallback with Debug calculators and backups:
   [`f0f6b52`](https://github.com/Mujadarah/InterMED/tree/f0f6b52201002b45098ce68afb0e12a5f4ab5dab).
2. Open `apps/ios/InterMED.xcodeproj`. Select **InterMED** and an iPhone
   simulator. CI verified Xcode 26.6 and an iPhone 17 simulator on iOS 26.5.
   Press **⌘R**. The Swift package is local and needs no dependency download,
   account, or secret.
3. In the app, go to **Stare și setări → Deschide catalogul demonstrativ** and
   confirm. In **Catalog**, search `sirex`, open **Șirex 40**, add it to
   **Favorite**, then return and confirm the search stays. Quit and run again;
   the Favorite should remain even before reopening the demo catalogue.
4. To reproduce CI, use `swift test` from `apps/ios` and **Product → Test** in
   Xcode with the shared scheme. See the [complete test gates](NATIVE_IOS_TESTING.md).

The verified build includes demo search, backup/restore, local-data controls,
and Debug-only calculators and fictional interaction preview. No real
catalogue is enabled, and it is not the full web-parity build. Newer features must have their own evidence on the commit being
handed off.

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
