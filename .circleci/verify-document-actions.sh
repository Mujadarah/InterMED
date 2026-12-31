#!/bin/bash
set -euo pipefail
root="$PWD"
evidence="$root/circleci-document-evidence"
mkdir -p "$evidence"
[[ "${CIRCLE_BRANCH:-}" == raziel/circleci-document-buttons-5a954fea ]]
[[ "$(git rev-parse HEAD^)" == 5a954fea1d412d03802832c96c2074eaf25d44c1 ]]
[[ "$(git rev-parse HEAD^^{tree})" == f6965768f9adb2498baeaf1f1c8c2dab99aad54e ]]
expected="$(printf '%s\n' .circleci/config.yml .circleci/verify-document-actions.sh apps/ios/InterMEDApp/InterMEDApp.swift apps/ios/InterMEDUITests/InterMEDUITests.swift | LC_ALL=C sort)"
[[ "$(git diff --name-only HEAD^ HEAD | LC_ALL=C sort)" == "$expected" ]]
[[ "$(git hash-object apps/ios/InterMEDApp/InterMEDApp.swift)" == e6f3c7a6feef31845f8e791d247dd4912fbc8e48 ]]
[[ "$(git hash-object apps/ios/InterMEDUITests/InterMEDUITests.swift)" == 392feacd0944bd2105d2374f433be32bc0aa5e65 ]]
[[ "$(git hash-object .github/workflows/ios-checks.yml)" == 616033d8f3bd6b7a01b05ba30ed15c06df24eb70 ]]
[[ "$(git hash-object .github/ios-ui-shards.json)" == f1d0d242611ac920b8f667d31a0497e8c6a3dd3d ]]
python3 scripts/ci/verify-ios-ui-shards.py --manifest .github/ios-ui-shards.json --test-file apps/ios/InterMEDUITests/InterMEDUITests.swift
{ git rev-parse HEAD HEAD^; sw_vers; uname -m; xcodebuild -version; swift --version; sysctl hw.ncpu hw.memsize; df -h "$root"; } | tee "$evidence/environment-before.txt"
[[ "$(xcodebuild -version | tail -1)" == 'Build version 17F113' ]]
[[ "$(uname -m)" == arm64 ]]
free_kib="$(df -Pk "$root" | tail -1 | awk '{ print $4 }')"
[[ "$free_kib" -ge 10485760 ]] || { echo "Insufficient disk headroom, stopping before build"; exit 1; }
xcrun simctl list devices available --json > "$evidence/devices.json"
xcrun simctl list runtimes --json > "$evidence/runtimes.json"
simulator="$(python3 - "$evidence" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1])
runtime_id = "com.apple.CoreSimulator.SimRuntime.iOS-26-5"
runtimes = json.loads((root / "runtimes.json").read_text())["runtimes"]
matches = [r for r in runtimes if r["identifier"] == runtime_id and r["isAvailable"] and r.get("buildversion") == "23F77"]
if len(matches) != 1:
    sys.exit("Exact iOS 26.5 build 23F77 unavailable.")
devices = json.loads((root / "devices.json").read_text())["devices"]
phones = sorted((d for d in devices[runtime_id] if d["isAvailable"] and d["name"] == "iPhone 17"), key=lambda d: d["udid"])
if not phones:
    sys.exit("Exact iPhone 17 unavailable.")
chosen = phones[0]
(root / "selection.json").write_text(json.dumps({"device":chosen["name"],"udid":chosen["udid"],"runtime":runtime_id,"build":"23F77"},indent=2)+"\n")
print(chosen["udid"])
PY
)"
[[ -n "$simulator" ]]
cat "$evidence/selection.json"
xcrun simctl boot "$simulator" >/dev/null 2>&1 || true
cd "$root/apps/ios"
derived="$root/.circleci-document-derived"
result="$root/.circleci-document-result.xcresult"
[[ ! -e "$result" ]]
args=(-project InterMED.xcodeproj -scheme InterMED -destination "platform=iOS Simulator,id=$simulator,arch=arm64" -parallel-testing-enabled NO -derivedDataPath "$derived" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO)
xcodebuild "${args[@]}" build-for-testing 2>&1 | tee "$evidence/build.log"
xcrun simctl bootstatus "$simulator" -b
status=0
xcodebuild "${args[@]}" -resultBundlePath "$result" -only-testing:InterMEDUITests/InterMEDUITests/testVerifiedProductDocumentsOpenExactSyntheticTargetsWithoutNetwork test-without-building 2>&1 | tee "$evidence/test.log" || status=$?
printf '%s\n' "$status" > "$evidence/test-status.txt"
df -h "$root" > "$evidence/environment-after.txt"
if [[ -f "$result/Info.plist" ]]; then
    xcrun xcresulttool get test-results summary --path "$result" > "$evidence/summary.json" 2> "$evidence/summary-error.txt" || true
    size="$(du -sk "$result" | awk '{print $1}')"
    printf '%s\n' "$size" > "$evidence/result-kib.txt"
    if [[ "$size" -le 262144 ]]; then
        ditto -c -k --keepParent "$result" "$evidence/result.xcresult.zip"
    else
        echo "Result size exceeded 256 MiB cap; raw native test and summary retained." > "$evidence/result-not-uploaded.txt"
    fi
fi
[[ "$status" == 0 ]]
[[ -f "$result/Info.plist" && -s "$evidence/summary.json" ]]
python3 - "$evidence" <<'PY'
import json, pathlib, re, sys
root = pathlib.Path(sys.argv[1])
text = (root / "test.log").read_text(errors="replace")
name = "testVerifiedProductDocumentsOpenExactSyntheticTargetsWithoutNetwork"
passes = re.findall(r"Test Case .*?\b(" + name + r")\]' passed \(", text)
failures = re.findall(r"Test Case .*\]' failed \(", text)
if passes != [name] or failures:
    sys.exit("Expected exactly one successful document action test; no failures.")
summary = json.loads((root / "summary.json").read_text())
if summary.get("passedTests") != 1 or summary.get("failedTests") != 0 or summary.get("totalTestCount") != 1:
    sys.exit("Finalized XCResult did not independently confirm one pass: " + str(summary))
for kind in ("RCP", "PIL"):
    pattern = r"DOCUMENT_ACTION_GEOMETRY " + kind + r" \(\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+),\s*([-\d.]+)\s*\)"
    frames = re.findall(pattern, text)
    if len(frames) != 1:
        sys.exit("Expected exactly one observed " + kind + " action frame.")
    x, y, w, h = map(float, frames[0])
    if w < 44 or h < 44:
        sys.exit(f"{kind} actual frame too small: {w} x {h}")
    print(f"{kind} measured accessibility frame: {w:.2f} x {h:.2f} points at ({x:.2f}, {y:.2f})")
print("Focused native test: 1/1 passed with both original exact-target single-tap assertions and independently verified 44-point action frames.")
PY
