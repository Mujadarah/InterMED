# Development

Open apps/ios/InterMED.xcodeproj in Xcode and select InterMED. See [native commands](../apps/ios/README.md). Run swift test from apps/ios, unsigned Debug and Release simulator builds, and the iPhone UI suite. Exercise affected flows in airplane mode, after relaunch and with failed updates. Record outcomes against the native acceptance criteria.

For data tools only, use Node 24.24.0 with npm 11.19.0. The official Node distribution bundles a different npm version. Run `node scripts/install-repository-npm.mjs`, prepend the printed directory to your shell’s PATH, and verify `node --version` and `npm --version` before using npm. Set INTERMED_NODE22_RUNTIME to an independent Node 22.23.2 executable for artifact tests. Run npm ci --no-fund, npm run check and npm run package:release from the root. Release packaging covers the importer only. Never publish or contact live infrastructure during tests.
