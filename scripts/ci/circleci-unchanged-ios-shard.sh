set -euo pipefail
shard="$SHARD_ID"
shard_root="$RUNNER_TEMP/ios-ui-shard-$shard"
evidence_dir="$shard_root/evidence"
result_root="$shard_root/results"
mkdir -p "$evidence_dir" "$result_root"
SHARD_WORK="$shard_root" python3 - <<'PY'
import json
import os
import sys
from pathlib import Path

shard_id = os.environ["SHARD_ID"]
out = Path(os.environ["SHARD_WORK"])
manifest_path = Path(os.environ["GITHUB_WORKSPACE"]) / ".github/ios-ui-shards.json"
manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
matches = [entry for entry in manifest["shards"] if entry["id"] == shard_id]
if len(matches) != 1:
    sys.exit(f"No unique shard manifest entry for {shard_id}")
shard = matches[0]
clipboard = shard["clipboard"]
files = {
    "tests.txt": "\n".join(shard["tests"]) + "\n",
    "clipboard-test.txt": clipboard["test"] + "\n",
    "clipboard-sentinel.txt": clipboard["sentinel"],
    "clipboard-expected.txt": clipboard["expected"],
    "clipboard-case.txt": clipboard["case"] + "\n",
}
for name, content in files.items():
    (out / name).write_text(content, encoding="utf-8")
PY

copy_test="$(tr -d '\r\n' < "$shard_root/clipboard-test.txt")"
clipboard_sentinel="$(cat "$shard_root/clipboard-sentinel.txt")"
clipboard_expected="$(tr -d '\r\n' < "$shard_root/clipboard-expected.txt")"
clipboard_case="$(tr -d '\r\n' < "$shard_root/clipboard-case.txt")"
test_class="InterMEDUITests/InterMEDUITests"
simulator="$(
  xcrun simctl list devices available --json | python3 -c '
import json, sys

devices = json.load(sys.stdin)["devices"]
ios = "com.apple.CoreSimulator.SimRuntime.iOS-"
runtimes = sorted(
    (key for key in devices if key.startswith(ios)),
    key=lambda key: tuple(int(part) for part in key[len(ios):].split("-")),
    reverse=True,
)
for runtime in runtimes:
    phones = [device for device in devices[runtime]
              if device["isAvailable"] and device["name"].startswith("iPhone")]
    if not phones:
        continue
    phone = min(phones, key=lambda device: (device["name"] != "iPhone 17", device["name"], device["udid"]))
    print("Using " + phone["name"] + " on " + runtime, file=sys.stderr)
    print(phone["udid"])
    break
else:
    sys.exit("No available iPhone simulator")
'
)"
architecture="$(uname -m)"
xcrun simctl boot "$simulator" >/dev/null 2>&1 || true

test_args=()
while IFS= read -r test_name; do
  [[ -n "$test_name" ]] || continue
  if [[ "$test_name" != "$copy_test" ]]; then
    test_args+=("-only-testing:$test_class/$test_name")
  fi
done < "$shard_root/tests.txt"
manifest_count="$(grep -c . "$shard_root/tests.txt" | tr -d ' ')"
expected_general_count=$((manifest_count - 1))
if [[ "${#test_args[@]}" -ne "$expected_general_count" ]]; then
  printf 'Shard %s general selection count %s does not equal expected %s\n' \
    "$shard" "${#test_args[@]}" "$expected_general_count" >&2
  exit 1
fi
printf 'Shard %s selected %s general tests plus clipboard test %s\n' \
  "$shard" "${#test_args[@]}" "$copy_test"

xcodebuild -project InterMED.xcodeproj -scheme InterMED \
  -destination "platform=iOS Simulator,id=$simulator,arch=$architecture" \
  -parallel-testing-enabled NO \
  -derivedDataPath "$RUNNER_TEMP/intermed-ios-derived-data-$shard" \
  "ARCHS=$architecture" ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO \
  build-for-testing
xcrun simctl bootstatus "$simulator" -b

run_ui_tests() {
  local result_bundle="$1"
  local log_file="$2"
  shift 2
  rm -rf "$result_bundle"
  if xcodebuild -project InterMED.xcodeproj -scheme InterMED \
    -destination "platform=iOS Simulator,id=$simulator,arch=$architecture" \
    -parallel-testing-enabled NO \
    -derivedDataPath "$RUNNER_TEMP/intermed-ios-derived-data-$shard" \
    -resultBundlePath "$result_bundle" \
    "$@" \
    "ARCHS=$architecture" ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO \
    test-without-building 2>&1 | tee "$log_file"; then
    return 0
  else
    return $?
  fi
}

verify_copy_case() {
  local test_name="$1"
  local sentinel="$2"
  local expected="$3"
  local result_bundle="$4"
  local log_file="$5"
  if ! python3 - "$simulator" "$sentinel" <<'PY'
import subprocess
import sys

device, sentinel_text = sys.argv[1:]
sentinel = sentinel_text.encode("utf-8")
failures = (subprocess.SubprocessError, OSError, RuntimeError)

def simctl(*args, timeout, data=None, stdout=None):
    return subprocess.run(
        ["xcrun", "simctl", *args], input=data, stdout=stdout,
        check=True, timeout=timeout,
    )

def boot_ready():
    simctl("bootstatus", device, "-b", timeout=90)

def seed():
    simctl("pbcopy", device, data=sentinel, timeout=20)
    actual = simctl("pbpaste", device, stdout=subprocess.PIPE,
                    timeout=20).stdout
    if actual != sentinel:
        raise RuntimeError("Clipboard seed readback mismatch")

try:
    boot_ready()
    try:
        seed()
    except failures as exc:
        # Recover the dedicated simulator once, before the focused test.
        print(f"Clipboard readiness failed ({exc}); restarting simulator once",
              file=sys.stderr, flush=True)
        simctl("shutdown", device, timeout=30)
        boot_ready()
        seed()
except failures as exc:
    print(f"Clipboard preflight failed: {exc}", file=sys.stderr, flush=True)
    sys.exit(1)
print("Verified exact simulator clipboard sentinel", flush=True)
PY
  then
    printf 'Unable to seed simulator clipboard for %s\n' "$test_name" >&2
    return 1
  fi
  run_ui_tests "$result_bundle" "$log_file" "-only-testing:$test_class/$test_name"
  local test_status=$?
  local clipboard=""
  local paste_status=0
  clipboard="$(xcrun simctl pbpaste "$simulator")" || paste_status=$?
  printf '%s' "$clipboard" > "$evidence_dir/clipboard.txt"
  if [[ "$paste_status" -ne 0 ]]; then
    printf 'Unable to read simulator clipboard after %s\n' "$test_name" >&2
    return 1
  fi
  if [[ "$test_status" -ne 0 ]]; then
    printf 'Focused copy test failed: %s\n' "$test_name" >&2
    return 1
  fi
  if [[ "$clipboard" != "$expected" ]]; then
    printf 'Expected simulator clipboard %s after %s, got: %s\n' "$expected" "$test_name" "$clipboard" >&2
    return 1
  fi
  printf 'Verified exact simulator clipboard after %s\n' "$test_name"
}

set +e
run_ui_tests "$result_root/$shard-general.xcresult" "$evidence_dir/general.log" "${test_args[@]}"
general_status=$?
printf '%s\n' "$general_status" > "$evidence_dir/general-status.txt"
verify_copy_case \
  "$copy_test" \
  "$clipboard_sentinel" \
  "$clipboard_expected" \
  "$result_root/$shard-copy-$clipboard_case.xcresult" \
  "$evidence_dir/copy-$clipboard_case.log"
copy_status=$?
printf '%s\n' "$copy_status" > "$evidence_dir/copy-status.txt"
set -e
printf 'Shard %s statuses: general=%s clipboard=%s\n' "$shard" "$general_status" "$copy_status"
if [[ "$general_status" -ne 0 || "$copy_status" -ne 0 ]]; then
  exit 1
fi
