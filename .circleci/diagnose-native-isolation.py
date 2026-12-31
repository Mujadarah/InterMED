"""One diagnostic run; product, tests and original GitHub gates are unchanged."""
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

ROOT = pathlib.Path.cwd()
EVIDENCE = ROOT / "circleci-isolation-evidence"
EVIDENCE.mkdir(exist_ok=True)
IOS = ROOT / "apps/ios"
DERIVED = ROOT / ".circleci-isolation-derived"
SIGNOUT = "testDemoCatalogueSignOutRefreshesUnfilteredNonemptyQuery"
COPY = "testMedicationDetailRejectsUnsupportedCIMNavigationButPreservesExactCopy"
RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-5"
BRANCH = "raziel/circleci-ready-signout-clipboard-d769e50"
PARENT = "d769e50c4a690622e18248efd5d3e5608622b478"
PARENT_TREE = "618bfa46bcb1152ec419af90ee89785415a86c77"
TEST_CLASS = "InterMEDUITests/InterMEDUITests"
EVENTS = EVIDENCE / "command-events.jsonl"
START = time.monotonic()


def event(label, **fields):
    value = {"label": label, "elapsed": round(time.monotonic() - START, 3), **fields}
    with EVENTS.open("a") as f:
        f.write(json.dumps(value) + "\n")
    print(json.dumps(value), flush=True)


def run(args, label, timeout=30, data=None, output=None, cwd=ROOT, check=True):
    """Preserve stdout/stderr with per-command deadlines; never print clipboard data."""
    before = time.monotonic()
    event(label, phase="start", bound_seconds=timeout)
    try:
        if output is None:
            result = subprocess.run(args, input=data, capture_output=True, cwd=cwd, timeout=timeout)
            stderr = result.stderr.decode(errors="replace")[-1000:]
        else:
            with output.open("wb") as file:
                result = subprocess.run(args, input=data, stdout=file, stderr=subprocess.STDOUT, cwd=cwd, timeout=timeout)
            stderr = ""
        event(label, phase="end", status=result.returncode, seconds=round(time.monotonic() - before, 3), stderr=stderr)
        if check:
            result.check_returncode()
        return result
    except subprocess.TimeoutExpired:
        event(label, phase="timeout", seconds=round(time.monotonic() - before, 3), bound=timeout)
        raise


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def resources(label):
    output = []
    for command in (["df","-h",str(ROOT)], ["vm_stat"], ["sysctl","hw.ncpu","hw.memsize"], ["ps","-axo","pid,comm,%cpu,%mem"]):
        try:
            result = subprocess.run(command, capture_output=True, timeout=10, text=True, check=True).stdout
            if command[0] == "ps":
                result = "\n".join(line for line in result.splitlines() if re.search(r"CoreSimulator|Simulator|testmanagerd|pasteboard|pboard|simctl",line,re.I))
            output.append(result)
        except (OSError,subprocess.SubprocessError) as exc:
            output.append(str(exc))
    (EVIDENCE / (label + "-resources.txt")).write_text("\n".join(output))
    event(label + "-resources", free_gib=round(shutil.disk_usage(ROOT).free/2**30, 2))


def source_guard():
    assert os.environ.get("CIRCLE_BRANCH") == BRANCH
    assert git("rev-parse","HEAD^") == PARENT
    assert git("rev-parse","HEAD^^{tree}") == PARENT_TREE
    assert sorted(git("diff","--name-only","HEAD^","HEAD").splitlines()) == [
        ".circleci/config.yml",".circleci/diagnose-native-isolation.py"
    ]
    for path, digest in {
        "apps/ios/InterMEDApp/InterMEDApp.swift":"bbf63389ff0dc9997dd0a4b415ce9991c2175167",
        "apps/ios/InterMEDUITests/InterMEDUITests.swift":"882f98f425aea2e8ec9aa067cfe61f1625f61648",
        ".github/workflows/ios-checks.yml":"616033d8f3bd6b7a01b05ba30ed15c06df24eb70",
        ".github/ios-ui-shards.json":"f1d0d242611ac920b8f667d31a0497e8c6a3dd3d",
        "package-lock.json":"4e1686fb8a594adce22858f31bf6c2c12a1ab2fe",
    }.items():
        assert git("hash-object",path) == digest, path
    event("exact-source",commit=git("rev-parse","HEAD"),parent=PARENT,tree=git("rev-parse","HEAD^{tree}"))
    assert subprocess.check_output(["xcodebuild","-version"],text=True).splitlines()[-1] == "Build version 17F113"
    assert subprocess.check_output(["uname","-m"],text=True).strip() == "arm64"
    assert shutil.disk_usage(ROOT).free >= 10*2**30
    run(["python3","scripts/ci/verify-ios-ui-shards.py","--manifest",".github/ios-ui-shards.json","--test-file","apps/ios/InterMEDUITests/InterMEDUITests.swift"],"unchanged-inventory",output=EVIDENCE/"inventory.log")


def select_phone():
    # Probe #5 measured discovery at 55.733s on a healthy fresh host.
    # This is an infrastructure observation bound, not a UI-test wait.
    devices = json.loads(run(["xcrun","simctl","list","devices","available","--json"],"devices",timeout=90).stdout)["devices"]
    runtimes = json.loads(run(["xcrun","simctl","list","runtimes","--json"],"runtimes").stdout)["runtimes"]
    match = [r for r in runtimes if r["identifier"] == RUNTIME and r["isAvailable"] and r.get("buildversion") == "23F77"]
    assert len(match) == 1, "Exact simulator runtime unavailable"
    phones = sorted([d for d in devices[RUNTIME] if d["isAvailable"] and d["name"] == "iPhone 17"],key=lambda d:d["udid"])
    assert phones, "Exact iPhone 17 unavailable"
    types = json.loads(run(["xcrun","simctl","list","devicetypes","--json"],"device-types").stdout)["devicetypes"]
    typ = [x["identifier"] for x in types if x["name"] == "iPhone 17"]
    assert len(typ) == 1
    event("selection",first=phones[0]["udid"],type=typ[0],runtime=RUNTIME,build="23F77")
    return phones[0]["udid"], typ[0]


def boot_ready(udid, label):
    run(["xcrun","simctl","bootstatus",udid,"-b"],label,timeout=90,output=EVIDENCE/(label+".log"))


def xcode_args(udid):
    return ["xcodebuild","-project","InterMED.xcodeproj","-scheme","InterMED","-destination",f"platform=iOS Simulator,id={udid},arch=arm64",
            "-parallel-testing-enabled","NO","-derivedDataPath",str(DERIVED),"ARCHS=arm64","ONLY_ACTIVE_ARCH=YES","CODE_SIGNING_ALLOWED=NO"]


def test_once(udid, name, label):
    result = ROOT / (label+".xcresult")
    log = EVIDENCE / (label+".log")
    assert not result.exists()
    code = None
    summary = None
    try:
        r = run(xcode_args(udid)+["-resultBundlePath",str(result),"-only-testing:"+TEST_CLASS+"/"+name,"test-without-building"],
                label, timeout=360, output=log, cwd=IOS, check=False)
        code = r.returncode
    except (OSError,subprocess.SubprocessError) as exc:
        event(label+"-exception", error=str(exc))
    text = log.read_text(errors="replace") if log.exists() else ""
    outcomes = re.findall(r"Test Case .*?\b(test\w+)\]' (passed|failed) \(([\d.]+) seconds\)",text)
    for outcome in outcomes:
        event(label+"-case",name=outcome[0],outcome=outcome[1],seconds=float(outcome[2]))
    if (result/"Info.plist").is_file():
        try:
            s = run(["xcrun","xcresulttool","get","test-results","summary","--path",str(result)],label+"-summary")
            summary = json.loads(s.stdout)
            (EVIDENCE/(label+"-summary.json")).write_text(json.dumps(summary,indent=2))
        except (OSError,ValueError,subprocess.SubprocessError) as exc:
            event(label+"-summary-error",error=str(exc))
        size = sum(p.stat().st_size for p in result.rglob("*") if p.is_file() and not p.is_symlink())
        if size <= 256*1024*1024:
            try:
                run(["ditto","-c","-k","--keepParent",str(result),str(EVIDENCE/(label+".xcresult.zip"))],label+"-archive",timeout=60,check=False)
            except (OSError,subprocess.SubprocessError) as exc:
                event(label+"-archive-error",error=str(exc))
        else:
            event(label+"-archive-omitted",size=size,reason="256MiB cap")
    passed = code == 0 and len(outcomes)==1 and outcomes[0][:2]==(name,"passed") and summary is not None and summary.get("passedTests")==1 and summary.get("failedTests")==0 and summary.get("totalTestCount")==1
    event(label+"-result",xcode_status=code,passed=passed,summary_present=summary is not None)
    return passed


def clipboard_seed(udid,sentinel,tag):
    resources(tag+"-before")
    try:
        run(["xcrun","simctl","pbcopy",udid],tag+"-pbcopy",timeout=20,data=sentinel)
        read = run(["xcrun","simctl","pbpaste",udid],tag+"-pbpaste",timeout=20).stdout
        equal = read == sentinel
        event(tag+"-sentinel",exact=equal,length=len(read),sha256=hashlib.sha256(read).hexdigest())
        if not equal:
            raise RuntimeError("Sentinel mismatch")
    finally:
        resources(tag+"-after")


def clipboard_track(udid):
    manifest = json.loads((ROOT/".github/ios-ui-shards.json").read_text())
    spec = next(s["clipboard"] for s in manifest["shards"] if s["id"]=="two")
    assert spec["test"] == COPY
    sentinel, expected = spec["sentinel"].encode(), spec["expected"].encode()
    assert sentinel == b"INTERMED-CLIPBOARD-SENTINEL-REJECTED-SHARD-TWO"
    assert expected == b"FICT+CIM+004"
    boot_ready(udid,"clipboard-bootstatus")
    try:
        clipboard_seed(udid,sentinel,"clipboard-initial")
    except (OSError,RuntimeError,subprocess.SubprocessError) as exc:
        event("clipboard-one-original-recovery",reason=str(exc))
        run(["xcrun","simctl","shutdown",udid],"clipboard-shutdown",timeout=30)
        boot_ready(udid,"clipboard-recovery-bootstatus")
        clipboard_seed(udid,sentinel,"clipboard-recovery")
    # Original UI test is executed only following byte-exact sentinel proof.
    passed = test_once(udid,COPY,"clipboard-ui")
    resources("clipboard-post-test")
    post = run(["xcrun","simctl","pbpaste",udid],"clipboard-post-pbpaste",timeout=20).stdout
    exact = post == expected
    event("clipboard-final",ui_pass=passed,exact_cim=exact,length=len(post),sha256=hashlib.sha256(post).hexdigest())
    if exact:
        (EVIDENCE/"clipboard-expected-proof.txt").write_bytes(post)
    return passed and exact


def main():
    source_guard()
    resources("initial")
    first, device_type = select_phone()
    boot_ready(first,"signout-bootstatus")
    r = run(xcode_args(first)+["build-for-testing"],"native-build",cwd=IOS,timeout=420,output=EVIDENCE/"build.log")
    assert r.returncode==0 and "** TEST BUILD SUCCEEDED **" in (EVIDENCE/"build.log").read_text(errors="replace")
    signout = test_once(first,SIGNOUT,"signout-ui")
    # Separate simulator control: identical runtime and model, same built binary;
    # no inherited sign-out application state or clipboard. No app/test changes.
    run(["xcrun","simctl","shutdown",first],"signout-shutdown",timeout=30,check=False)
    copy = False
    try:
        second = run(["xcrun","simctl","create","InterMED Clipboard Diagnostic",device_type,RUNTIME],"clipboard-device-create",timeout=30).stdout.decode().strip()
        assert re.fullmatch(r"[0-9A-Fa-f-]{36}",second) and second != first
        event("separate-clipboard-device",udid=second,runtime=RUNTIME)
        copy = clipboard_track(second)
    except (OSError,RuntimeError,subprocess.SubprocessError,AssertionError) as exc:
        event("clipboard-track-blocked",error=str(exc))
    result = {"signout_original_test_passed":signout,"clipboard_original_test_and_exact_host_proof":copy}
    (EVIDENCE/"final.json").write_text(json.dumps(result,indent=2)+"\n")
    event("final",**result)
    return 0 if all(result.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
