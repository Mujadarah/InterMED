#!/usr/bin/env python3
"""DIAGNOSTICS ONLY for PR #211 — remove before merge.

Streams an xcodebuild invocation's merged output to stdout unchanged while
watching for the intermittent CI signature where an accessibility query stops
producing output for a prolonged gap. On the first matching gap it takes one
bounded, non-privileged stack sample of the simulator app process and the
test runner/testmanagerd processes, and writes a small report. It never
interacts with the simulator, the app or the test run, and it propagates the
child process exit code exactly.

Usage: ios-stall-watch.py <diagnostics-dir> -- <command...>
Active only when INTERMED_STALL_WATCH_ACTIVE=true; otherwise pure pass-through.
"""

import os
import re
import subprocess
import sys
import threading
import time

AX_QUERY = re.compile(rb"Checking existence of")
# Below the ~30s XCTest remote query timeout seen hanging in CI logs.
# In healthy CI runs the longest silence after an accessibility query line is
# under 2s, so 20s only fires during a genuine stall. INTERMED_STALL_WATCH_GAP_SECONDS
# is a local-validation override only.
GAP_TRIGGER_SECONDS = float(os.environ.get("INTERMED_STALL_WATCH_GAP_SECONDS", "20"))
POLL_SECONDS = 2.0
MAX_TRIGGERS = 1
SAMPLE_DURATION_SECONDS = 2

state = {
    "lock": threading.Lock(),
    "last_output_at": None,
    "last_query_at": None,
    "last_query_line": None,
    "triggers": 0,
    "done": False,
}


def identify_processes():
    """Return [(label, pid, command)] for the app, test runner and testmanagerd."""
    found = []
    seen = set()
    probes = [
        ("simulator-app", ["pgrep", "-f", r"InterMED\.app/InterMED"]),
        ("test-runner", ["pgrep", "-f", r"InterMEDUITests-Runner\.app/InterMEDUITests-Runner"]),
        ("testmanagerd", ["pgrep", "-x", "testmanagerd"]),
    ]
    for label, cmd in probes:
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        except Exception as error:  # noqa: BLE001 - diagnostics must never abort the run
            found.append((label, None, "probe error: %s" % error))
            continue
        pids = [pid for pid in out.stdout.split() if pid.isdigit()]
        if not pids:
            found.append((label, None, "no matching process (pgrep exit %d)" % out.returncode))
        for pid in pids[:2]:
            if pid in seen:
                continue
            seen.add(pid)
            try:
                command = subprocess.run(
                    ["ps", "-p", pid, "-o", "command="], capture_output=True, text=True, timeout=10
                ).stdout.strip()
            except Exception as error:  # noqa: BLE001
                command = "ps error: %s" % error
            found.append((label, int(pid), command))
    return found


def take_samples(diag_dir, trigger_line, gap):
    started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    lines = [
        "DIAGNOSTIC ONLY capture for PR #211",
        "trigger timestamp (UTC): " + started,
        "output gap before trigger: %.1f seconds" % gap,
        "triggering line: " + trigger_line.decode("utf-8", "replace").rstrip()[:500],
        "sample permission: non-privileged same-user `sample`, no sudo, no sysdiagnose",
        "",
    ]
    print("\n[ios-stall-watch] AX query output gap of %.1f s detected; sampling once." % gap, flush=True)
    for label, pid, command in identify_processes():
        if pid is None:
            lines.append("%s: %s" % (label, command))
            continue
        lines.append("%s: pid %d: %s" % (label, pid, command[:300]))
        path = os.path.join(diag_dir, "sample-%s-%d.txt" % (label, pid))
        try:
            result = subprocess.run(
                ["/usr/bin/sample", str(pid), str(SAMPLE_DURATION_SECONDS), "-file", path],
                capture_output=True, text=True, timeout=30,
            )
            size = os.path.getsize(path) if os.path.exists(path) else 0
            lines.append(
                "  sample exit %d, %d bytes written; stderr: %s"
                % (result.returncode, size, result.stderr.strip()[:300] or "(none)")
            )
        except Exception as error:  # noqa: BLE001
            lines.append("  sample error: %s" % error)
    with open(os.path.join(diag_dir, "stall-capture-report.txt"), "w") as handle:
        handle.write("\n".join(lines) + "\n")


def monitor(diag_dir):
    while True:
        time.sleep(POLL_SECONDS)
        with state["lock"]:
            if state["done"] or state["triggers"] >= MAX_TRIGGERS:
                return
            now = time.monotonic()
            last_output_at = state["last_output_at"]
            last_query_at = state["last_query_at"]
            last_line = state["last_query_line"]
            if last_output_at is None or last_query_at is None:
                continue
            gap = now - last_output_at
            # The gap must follow an accessibility query: the query is the most
            # recent output and nothing new has arrived for GAP_TRIGGER_SECONDS.
            if not (last_query_at >= last_output_at and gap >= GAP_TRIGGER_SECONDS):
                continue
            state["triggers"] += 1
            state["done"] = True
            trigger_line = last_line or b"(unavailable)"
        take_samples(diag_dir, trigger_line, gap)
        return


def main():
    if len(sys.argv) < 4 or sys.argv[2] != "--":
        sys.exit("usage: ios-stall-watch.py <diagnostics-dir> -- <command...>")
    diag_dir = sys.argv[1]
    command = sys.argv[3:]
    os.makedirs(diag_dir, exist_ok=True)

    active = os.environ.get("INTERMED_STALL_WATCH_ACTIVE") == "true"
    process = subprocess.Popen(
        command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )

    journal = open(os.path.join(diag_dir, "ax-query-journal.txt"), "w", buffering=1)
    watcher = None
    if active:
        watcher = threading.Thread(target=monitor, args=(diag_dir,), daemon=True)
        watcher.start()
    else:
        journal.write("watcher inactive: INTERMED_STALL_WATCH_ACTIVE is not true\n")

    while True:
        chunk = process.stdout.readline()
        if not chunk:
            break
        sys.stdout.buffer.write(chunk)
        sys.stdout.buffer.flush()
        if AX_QUERY.search(chunk):
            with state["lock"]:
                state["last_output_at"] = time.monotonic()
                state["last_query_at"] = state["last_output_at"]
                state["last_query_line"] = chunk
            journal.write(
                "%.3f %s" % (time.time(), chunk.decode("utf-8", "replace").rstrip()[:300]) + "\n"
            )
        else:
            with state["lock"]:
                state["last_output_at"] = time.monotonic()

    code = process.wait()
    with state["lock"]:
        state["done"] = True
    journal.write("xcodebuild exit code: %d\n" % code)
    journal.close()
    if watcher is not None:
        watcher.join(timeout=1)
    sys.exit(code)


if __name__ == "__main__":
    main()
