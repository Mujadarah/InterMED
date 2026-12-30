# Opt-in catalogue recovery screenshot diagnostic

This diagnostic is intentionally **not wired into regular CI**. It is a candidate
for targeted investigation of the screenshot timeout seen in the #248
post-merge run. It changes no app code, release settings, test inventory,
clinical data, clipboard gate or normal CI workflow.

The host and XCTest use a fresh per-run nonce and a controlled handshake in the
test runner's own Documents container, discovered with
`xcrun simctl get_app_container <exact-UDID> <built-runner-bundle-ID> data`.
The original test explicitly verifies the handshake before it launches its
synthetic recovery flow. No global `/tmp` or polling of unrelated containers.

At each original attachment checkpoint, XCTest atomically writes a request and
immediately invokes its original `app.screenshot()`, without an intentional
wait. The host independently captures the selected device using
`xcrun simctl io <exact-UDID> screenshot`, within five seconds per capture,
validates the PNG and atomically acknowledges the matching nonce/stage.
After the original XCTest capture and named attachment, the test waits no more
than eight seconds for the host acknowledgment before continuing the original
assertions. The host logs exact outcomes and returns a nonzero diagnostic exit
if either independent screenshot is missing/invalid, either original
attachment is missing, the exact test isn't reported passing once, or the
result bundle is not finalized. A failed XCTest cannot be converted into a pass.

## Native verification (after separate authorization)

Use a fresh isolated worktree on macOS, with a prebooted, confirmed iPhone
Simulator and Xcode. Use only the synthetic fixtures in the named test.
First build using the exact candidate (example below; substitute actual
device and fresh paths). No CI run or push is necessary.

```bash
device="<EXACT_BOOTED_IPHONE_UDID>"
derived="<FRESH_ABSOLUTE_DERIVED_DATA_PATH>"
evidence="<NEW_ABSOLUTE_EVIDENCE_DIRECTORY>"
arch="$(uname -m)"
xcodebuild -project apps/ios/InterMED.xcodeproj -scheme InterMED \
  -destination "platform=iOS Simulator,id=$device,arch=$arch" \
  -parallel-testing-enabled NO -derivedDataPath "$derived" \
  "ARCHS=$arch" ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO build-for-testing
python3 scripts/ci/capture-ios-recovery-diagnostics.py \
  --device "$device" --derived-data "$derived" --output "$evidence"
```

Record Xcode, macOS, runtime build, simulator ID, exact commit and candidate diff.
The evidence directory includes raw XCTest logs, the XCResult, independent
PNGs and JSONL host events. Review both screenshots against the corresponding
original XCTest attachment or a separately recorded simulator video, including
actual unavailable catalogue versus verified offline-ready state. Validate
exact test and no failed assertions. Review before/after timing markers: the
host capture may overlap the XCTest capture, and post-capture waiting can affect
later test timing. Do not compare host and runner monotonic timestamps as if
they share a clock unless that is established. A non-reproduction is not proof
of a permanent fix or of a particular XCTest service failure. If the handshake
fails, stop; no speculative retries or changes to timeouts.

## Offline verification

```bash
python3 -m unittest discover -s scripts/ci/tests -v
python3 scripts/ci/verify-ios-ui-shards.py \
  --manifest .github/ios-ui-shards.json \
  --test-file apps/ios/InterMEDUITests/InterMEDUITests.swift
```

The host tests use synthetic files and fake executables for the Apple command
boundary. They are not native Simulator or Swift compilation evidence. Do not
activate this in regular CI before the native experiment establishes that the
runner's container and both capture paths work as expected.
