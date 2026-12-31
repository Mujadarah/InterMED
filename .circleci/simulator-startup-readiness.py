"""Fresh read-only startup probes; no build, test, restart, or additional attempt."""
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
EVIDENCE = ROOT / "circleci-startup-evidence"
EVIDENCE.mkdir(exist_ok=True)
EVENTS = EVIDENCE / "events.jsonl"
START = time.monotonic()
BRANCH = "raziel/circleci-simulator-startup-d769e50"
PARENT = "d769e50c4a690622e18248efd5d3e5608622b478"
RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-5"


def event(label, **fields):
    entry = {"stage": label, "elapsed": round(time.monotonic()-START,3), **fields}
    with EVENTS.open("a") as f:
        f.write(json.dumps(entry)+"\n")
    print(json.dumps(entry), flush=True)


def snapshot(label):
    output = []
    for argv in (["df","-h",str(ROOT)], ["vm_stat"], ["sysctl","hw.ncpu","hw.memsize"], ["ps","-axo","pid,comm,%cpu,%mem"]):
        try:
            r = subprocess.run(argv, capture_output=True, timeout=5, text=True, check=True).stdout
            if argv[0]=="ps":
                r="\n".join(line for line in r.splitlines() if re.search(r"CoreSimulator|Simulator|testmanagerd|pasteboard|pboard|simctl",line,re.I))
            output.append(r)
        except (OSError,subprocess.SubprocessError) as exc:
            output.append(str(exc))
    (EVIDENCE/(label+"-resources.txt")).write_text("\n".join(output))
    event(label+"-resources",free_gib=round(shutil.disk_usage(ROOT).free/2**30,2))


def probe(label, argv, bound, data=None, monitor=False):
    """One process per probe. Periodic sampling observes same process; never retries."""
    before=time.monotonic()
    event(label,phase="start",bound_seconds=bound)
    p=subprocess.Popen(argv,stdin=subprocess.PIPE if data is not None else subprocess.DEVNULL,
                       stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    pending_input=data
    while True:
        remain=bound-(time.monotonic()-before)
        if remain<=0:
            p.kill()
            stdout,stderr=p.communicate()
            event(label,phase="timeout",seconds=round(time.monotonic()-before,3),bound_seconds=bound,
                  stderr=stderr.decode(errors="replace")[-2000:])
            if label!="clipboard-read":
                (EVIDENCE/(label+"-partial.stdout")).write_bytes(stdout)
            raise subprocess.TimeoutExpired(argv,bound)
        try:
            stdout,stderr=p.communicate(input=pending_input,timeout=min(15,remain) if monitor else remain)
            break
        except subprocess.TimeoutExpired:
            pending_input=None
            elapsed=time.monotonic()-before
            if monitor and elapsed<bound:
                event(label,phase="still_waiting",seconds=round(elapsed,3))
                snapshot(label+"-waiting-"+str(int(elapsed)))
                continue
            p.kill()
            stdout,stderr=p.communicate()
            event(label,phase="timeout",seconds=round(time.monotonic()-before,3),bound_seconds=bound,
                  stderr=stderr.decode(errors="replace")[-2000:])
            if label!="clipboard-read":
                (EVIDENCE/(label+"-partial.stdout")).write_bytes(stdout)
            raise subprocess.TimeoutExpired(argv,bound)
    event(label,phase="end",seconds=round(time.monotonic()-before,3),status=p.returncode,
          stderr=stderr.decode(errors="replace")[-2000:])
    if label!="clipboard-read":
        (EVIDENCE/(label+".stdout")).write_bytes(stdout)
    if p.returncode:
        raise subprocess.CalledProcessError(p.returncode,argv)
    return stdout


def git(*args):
    return subprocess.check_output(["git",*args],cwd=ROOT,text=True).strip()


def main():
    status={"source_verified":False,"device_discovery":False,"runtime_verified":False,"boot_ready":False,"clipboard_sentinel_exact":False}
    failure=None
    try:
        assert os.environ.get("CIRCLE_BRANCH")==BRANCH
        assert git("rev-parse","HEAD^")==PARENT
        assert git("rev-parse","HEAD^^{tree}")=="618bfa46bcb1152ec419af90ee89785415a86c77"
        assert sorted(git("diff","--name-only","HEAD^","HEAD").splitlines())==[
            ".circleci/config.yml",".circleci/simulator-startup-readiness.py"]
        status["source_verified"]=True
        event("exact-source",commit=git("rev-parse","HEAD"),parent=PARENT)
        assert subprocess.check_output(["xcodebuild","-version"],text=True).splitlines()[-1]=="Build version 17F113"
        assert subprocess.check_output(["uname","-m"],text=True).strip()=="arm64"
        snapshot("initial")
        assert shutil.disk_usage(ROOT).free>=10*2**30
        # Diagnostic changes only startup observation bound; never touches UI test waits.
        discovery=json.loads(probe("device-discovery",["xcrun","simctl","list","devices","available","--json"],90,monitor=True))
        phones=sorted([d for d in discovery["devices"][RUNTIME] if d["isAvailable"] and d["name"]=="iPhone 17"],key=lambda d:d["udid"])
        assert phones
        status["device_discovery"]=True
        runtime=json.loads(probe("runtime-discovery",["xcrun","simctl","list","runtimes","--json"],30))
        assert len([r for r in runtime["runtimes"] if r["identifier"]==RUNTIME and r["isAvailable"] and r.get("buildversion")=="23F77"])==1
        status["runtime_verified"]=True
        uid=phones[0]["udid"]
        event("chosen-device",udid=uid,device=phones[0]["name"],runtime=RUNTIME,build="23F77",initial_state=phones[0]["state"])
        probe("boot-ready",["xcrun","simctl","bootstatus",uid,"-b"],90,monitor=True)
        status["boot_ready"]=True
        snapshot("after-boot")
        # Host-only synthetic sentinel, not a medication-copy UI test.
        sentinel=b"INTERMED-STARTUP-DIAGNOSTIC-SENTINEL"
        probe("clipboard-write",["xcrun","simctl","pbcopy",uid],20,data=sentinel)
        read=probe("clipboard-read",["xcrun","simctl","pbpaste",uid],20)
        equal=read==sentinel
        event("clipboard-roundtrip",exact=equal,length=len(read),sha256=hashlib.sha256(read).hexdigest())
        status["clipboard_sentinel_exact"]=equal
        assert equal,"Synthetic clipboard sentinel mismatch"
    except (OSError,ValueError,AssertionError,KeyError,subprocess.SubprocessError) as exc:
        failure=str(exc)
        event("blocked",error=failure)
    finally:
        snapshot("final")
        result={"app_build_started":False,"ui_tests_started":False,**status,"error":failure}
        (EVIDENCE/"final.json").write_text(json.dumps(result,indent=2)+"\n")
        event("final",**result)
    return 0 if all(status.values()) and not failure else 1


if __name__=="__main__":
    sys.exit(main())
