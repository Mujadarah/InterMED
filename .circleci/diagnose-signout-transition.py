"""Warm-sequence sign-out trace only; no test, release behavior, or GitHub gate modifications."""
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
EVIDENCE = ROOT / "circleci-signout-trace-evidence"
EVIDENCE.mkdir(exist_ok=True)
IOS = ROOT / "apps/ios"
DERIVED = ROOT / ".circleci-signout-trace-derived"
SIGNOUT = "testDemoCatalogueSignOutRefreshesUnfilteredNonemptyQuery"
CASES = (
    "testCatalogueFilterSelectionSurvivesSuccessfulCatalogueRefresh",
    "testCatalogueRetryRecoversCorruptCacheAfterFailedDownload",
    "testCatalogueSignInCanCorrectEmailFromEitherEntryPoint",
    "testCompletePresentationSearchBackPreservesContextAtAccessibilityXXXL",
    "testCompletePresentationSearchMatchesConnectorFormPhraseInMainField",
    SIGNOUT,
)
RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-5"
BRANCH = "raziel/circleci-signout-trace-v2-d769e50"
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
        ".circleci/config.yml",".circleci/diagnose-signout-transition.py",
        "apps/ios/InterMEDApp/InterMEDApp.swift", "apps/ios/InterMEDApp/NativeReferenceState.swift"
    ]
    for path, digest in {
        "apps/ios/InterMEDApp/InterMEDApp.swift": "bbf63389ff0dc9997dd0a4b415ce9991c2175167",
        "apps/ios/InterMEDApp/NativeReferenceState.swift": "44bd54faad68e117b2f6b95167b91401cddee849",
        "apps/ios/InterMEDUITests/InterMEDUITests.swift": "882f98f425aea2e8ec9aa067cfe61f1625f61648",
    }.items():
        assert git("rev-parse", "HEAD^:"+path) == digest, path
    assert not git("status","--porcelain","--untracked-files=no")
    for path, digest in {
        "apps/ios/InterMEDApp/InterMEDApp.swift":"7c583a3d6b6d80811adef4a6c3e657314573a75f",
        "apps/ios/InterMEDApp/NativeReferenceState.swift":"b70f78c72a50d6a86a966c2ed3fc5ed6970c9001",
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
    assert phones[0]["state"] == "Shutdown", "Expected fresh shutdown simulator, no erase/retry"
    event("selection",udid=phones[0]["udid"],runtime=RUNTIME,build="23F77",initial_state=phones[0]["state"])
    return phones[0]["udid"]


def boot_ready(udid, label):
    run(["xcrun","simctl","bootstatus",udid,"-b"],label,timeout=90,output=EVIDENCE/(label+".log"))


def xcode_args(udid):
    return ["xcodebuild","-project","InterMED.xcodeproj","-scheme","InterMED","-destination",f"platform=iOS Simulator,id={udid},arch=arm64",
            "-parallel-testing-enabled","NO","-derivedDataPath",str(DERIVED),"ARCHS=arm64","ONLY_ACTIVE_ARCH=YES","CODE_SIGNING_ALLOWED=NO"]



def parse_cases(text):
    """Existing xcodebuild case lines; compare observed start and finish order."""
    starts = re.findall(r"Test Case .*?\b(test\w+)\]' started\.",text)
    finish = re.findall(r"Test Case .*?\b(test\w+)\]' (passed|failed) \(([\d.]+) seconds\)",text)
    return starts, finish


def collect_trace(udid):
    log = EVIDENCE / "signout-trace.log"
    try:
        # Restrict to the branch's synthetic-only logger; do not capture broad
        # OS logs. Notice messages are normally persisted by Unified Logging.
        r = run(["xcrun","simctl","spawn",udid,"log","show","--last","30m","--style","compact",
                 "--predicate",'subsystem == "org.intermed.reference.development" AND category == "signout-navigation"'],
                "targeted-trace",timeout=30,output=log,check=False)
        text = log.read_text(errors="replace")
        event("trace-summary",status=r.returncode, milestones=re.findall(r"milestone=([a-z-]+)",text))
        # Earlier successful tab changes establish instrumentation was active;
        # absent post-signout tab request is then meaningful evidence.
        required={"tab-request","tab-change","signout-button","signout-task-entry",
                  "signout-state-start","signout-search-invalidated",
                  "signout-state-complete","signout-task-return",
                  "signout-route-cleared","search-committed"}
        observed=set(re.findall(r"milestone=([a-z-]+)",text))
        return r.returncode==0 and required.issubset(observed)
    except (OSError,subprocess.SubprocessError) as exc:
        event("trace-error", error=str(exc))
        return False


def collect_result(bundle):
    summary = None
    archived = False
    if not (bundle/"Info.plist").is_file():
        event("result-missing")
        return summary, archived
    try:
        s = run(["xcrun","xcresulttool","get","test-results","summary","--path",str(bundle)],"result-summary")
        summary = json.loads(s.stdout)
        (EVIDENCE/"result-summary.json").write_text(json.dumps(summary,indent=2))
    except (OSError,ValueError,subprocess.SubprocessError) as exc:
        event("result-summary-error",error=str(exc))
    # Preserve the XCResult (including original failure screenshot/movie/AX
    # attachments). Explicit failure-only export is secondary and optional.
    size = sum(p.stat().st_size for p in bundle.rglob("*") if p.is_file() and not p.is_symlink())
    if size <= 256*1024*1024:
        try:
            r=run(["ditto","-c","-k","--keepParent",str(bundle),str(EVIDENCE/"warm-signout.xcresult.zip")],
                  "result-archive",timeout=60,check=False)
            archived=r.returncode==0
        except (OSError,subprocess.SubprocessError) as exc:
            event("result-archive-error",error=str(exc))
    else:
        event("result-archive-omitted",size=size,reason="256MiB cap")
    if summary and summary.get("failedTests",0):
        # Export outside artifact directory until size is checked; the raw
        # bundle remains independently available if the export CLI differs.
        destination=ROOT/"warm-signout-failure-attachments"
        try:
            r=run(["xcrun","xcresulttool","export","attachments","--path",str(bundle),
                   "--output-path",str(destination),"--only-failures"],"failure-attachments",timeout=45,check=False,
                  output=EVIDENCE/"failure-attachments-export.log")
            total=sum(p.stat().st_size for p in destination.rglob("*") if p.is_file() and not p.is_symlink())
            if r.returncode==0 and total<=128*1024*1024:
                shutil.move(str(destination),str(EVIDENCE/"failure-attachments"))
            else:
                event("failure-attachments-not-exported",status=r.returncode,size=total)
        except (OSError,subprocess.SubprocessError) as exc:
            event("failure-attachments-error",error=str(exc))
    return summary, archived


def main():
    source_guard()
    resources("initial")
    first = select_phone()
    # Mirror GitHub: boot once, build while it starts, then verify boot status.
    run(["xcrun","simctl","boot",first],"signout-boot",timeout=90)
    r=run(xcode_args(first)+["build-for-testing"],"native-build",cwd=IOS,timeout=420,output=EVIDENCE/"build.log")
    assert r.returncode==0 and "** TEST BUILD SUCCEEDED **" in (EVIDENCE/"build.log").read_text(errors="replace")
    boot_ready(first,"signout-bootstatus")
    result=ROOT/"warm-signout.xcresult"
    log=EVIDENCE/"warm-signout-xcodebuild.log"
    assert not result.exists()
    code=None
    try:
        # Same single nonparallel invocation, exact six original tests in the
        # observed sequence. No extra UI action, retries, or modified assertions.
        args=xcode_args(first)+["-resultBundlePath",str(result)]
        args += ["-only-testing:"+TEST_CLASS+"/"+name for name in CASES]
        r=run(args+["test-without-building"],"warm-signout",timeout=750,output=log,cwd=IOS,check=False)
        code=r.returncode
    except (OSError,subprocess.SubprocessError) as exc:
        event("warm-signout-exception",error=str(exc))
    trace_complete=collect_trace(first)
    starts, finish=parse_cases(log.read_text(errors="replace") if log.exists() else "")
    summary, archived=collect_result(result)
    order_exact=tuple(starts)==CASES and tuple(x[0] for x in finish)==CASES
    for name,status,seconds in finish:
        event("case",name=name,outcome=status,seconds=float(seconds))
    predecessors_pass=order_exact and all(x[1]=="passed" for x in finish[:-1])
    target=finish[-1][1] if order_exact else "unverified"
    summary_consistent=(summary is not None and summary.get("totalTestCount")==6 and
                        summary.get("passedTests")==sum(x[1]=="passed" for x in finish) and
                        summary.get("failedTests")==sum(x[1]=="failed" for x in finish))
    complete=order_exact and predecessors_pass and summary_consistent and trace_complete and archived
    final={"xcode_status":code,"order_exact":order_exact,"predecessors_pass":predecessors_pass,
           "original_signout":target,"summary_consistent":summary_consistent,
           "targeted_trace_complete":trace_complete,"xcresult_archived":archived,
           "evidence_complete":complete,"root_cause_proven":False}
    (EVIDENCE/"final.json").write_text(json.dumps(final,indent=2)+"\n")
    event("final",**final)
    # A reproduced failure is still a native test failure; don't turn it green.
    return 0 if complete and code==0 and target=="passed" else 1


if __name__=="__main__":
    sys.exit(main())
