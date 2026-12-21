#!/usr/bin/env python3
"""DIAGNOSTICS ONLY for PR #211 — remove before merge.

Streams an xcodebuild invocation's merged output to stdout unchanged while
watching for the intermittent CI signature where an accessibility query stops
producing output for a prolonged gap. On the first matching gap it takes one
bounded, non-privileged stack sample of the simulator app, test runner and
testmanagerd processes in parallel, using process identities continuously
tracked before the stall so no serial discovery sits in the critical path.
It never interacts with the simulator, the app or the test run, and it
propagates the child process exit code exactly.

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
# Well below the ~30s XCTest remote query timeout, far above the <2s maximum
# silence after a query line in healthy runs. INTERMED_STALL_WATCH_GAP_SECONDS
# is a local-validation override only.
GAP_TRIGGER_SECONDS = float(os.environ.get("INTERMED_STALL_WATCH_GAP_SECONDS", "12"))
POLL_SECONDS = 1.0
MAX_TRIGGERS = 1
SAMPLE_DURATION_SECONDS = 2
TRACK_INTERVAL_SECONDS = 4.0

state = {
    "lock": threading.Lock(),
    "last_output_at": None,
    "last_query_at": None,
    "last_query_line": None,
    "triggers": 0,
    "done": False,
    # Continuously refreshed process identities: {label: (pid, command, tracked_at)}
    "tracked": {},
    "tracking": False,
}

PROBES = [
    ("simulator-app", ["pgrep", "-f", r"InterMED\.app/InterMED"]),
    ("test-runner", ["pgrep", "-f", r"InterMEDUITests-Runner\.app/InterMEDUITests-Runner"]),
    ("testmanagerd", ["pgrep", "-x", "testmanagerd"]),
]


def probe_processes():
    """Snapshot current process identities. Runs outside the critical path."""
    found = {}
    for label, cmd in PROBES:
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
            pids = [pid for pid in out.stdout.split() if pid.isdigit()]
            if pids:
                pid = int(pids[0])
                command = subprocess.run(
                    ["ps", "-p", str(pid), "-o", "command="],
                    capture_output=True, text=True, timeout=10,
                ).stdout.strip()
                found[label] = (pid, command, time.time())
        except Exception:
            pass
    return found


def tracker():
    while True:
        try:
            found = probe_processes()
            with state["lock"]:
                state["tracked"] = found
                state["tracking"] = True
                if state["done"]:
                    return
        except Exception:
            pass
        time.sleep(TRACK_INTERVAL_SECONDS)


def utcnow():
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + ("%.3f" % (time.time() % 1))[1:]


def host_snapshot():
    """Tiny allowlisted non-privileged host-state reads for the starvation question."""
    lines = []
    for cmd in (["uptime"], ["sysctl", "vm.swapusage"], ["vm_stat"]):
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
            text = out.stdout.strip().replace("\n", " | ")[:400]
            lines.append("$ " + " ".join(cmd) + "\n" + text)
        except Exception as error:  # noqa: BLE001
            lines.append("$ " + " ".join(cmd) + " -> error: %s" % error)
    return "\n".join(lines)


def take_samples(diag_dir, trigger_line, gap, query_wall, query_monotonic):
    trigger_wall = time.time()
    lines = [
        "DIAGNOSTIC ONLY capture for PR #211",
        "triggering query line received at (UTC): " + time.strftime(
            "%Y-%m-%dT%H:%M:%S", time.gmtime(query_wall)) + ("%.3f" % (query_wall % 1))[1:],
        "triggering line: " + trigger_line.decode("utf-8", "replace").rstrip()[:500],
        "trigger detected at (UTC): " + utcnow(),
        "output gap at detection: %.1f seconds" % gap,
        "sample permission: non-privileged same-user `sample`, no sudo, no sysdiagnose",
        "",
    ]
    print("\n[ios-stall-watch] AX query output gap of %.1f s detected; sampling once." % gap, flush=True)

    with state["lock"]:
        tracked = dict(state["tracked"])
    lines.append("process identities (pretracked, no discovery in critical path):")
    procs = {}
    spawn_at = {}
    for label in ("simulator-app", "test-runner", "testmanagerd"):
        entry = tracked.get(label)
        if not entry:
            lines.append("  %s: no process tracked before trigger" % label)
            continue
        pid, command, tracked_at = entry
        age = trigger_wall - tracked_at
        alive = True
        try:
            os.kill(pid, 0)
        except OSError:
            alive = False
        lines.append("  %s: pid %d tracked %.1fs before trigger, alive=%s, cmd: %s"
                     % (label, pid, age, alive, command[:200]))
        if not alive:
            continue
        path = os.path.join(diag_dir, "sample-%s-%d.txt" % (label, pid))
        try:
            procs[label] = (pid, subprocess.Popen(
                ["/usr/bin/sample", str(pid), str(SAMPLE_DURATION_SECONDS), "-file", path],
                stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True,
            ), path)
            spawn_at[label] = time.time()
        except Exception as error:  # noqa: BLE001
            lines.append("  %s: sample spawn error: %s" % (label, error))
    lines.append("")
    lines.append("parallel sampling (all spawned within %.3f s of trigger):"
                 % (max(spawn_at.values()) - trigger_wall if spawn_at else -1))
    deadline = time.monotonic() + 30
    for label, (pid, proc, path) in procs.items():
        remaining = max(1.0, deadline - time.monotonic())
        try:
            proc.wait(timeout=remaining)
            finished = time.time()
            size = os.path.getsize(path) if os.path.exists(path) else 0
            has_graph = False
            if os.path.exists(path):
                with open(path, errors="replace") as handle:
                    has_graph = "Call graph" in handle.read(4000)
            lines.append(
                "  %s pid %d: spawned %.3fs after trigger, exit %d at %.3fs after trigger,"
                " %d bytes, call graph: %s"
                % (label, pid, spawn_at[label] - trigger_wall, proc.returncode,
                   finished - trigger_wall, size, has_graph))
        except Exception as error:  # noqa: BLE001
            lines.append("  %s pid %d: wait error: %s" % (label, pid, error))
    lines.append("")
    lines.append("host state at capture:")
    lines.append(host_snapshot())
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
            query_wall = state.get("last_query_wall")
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
        take_samples(diag_dir, trigger_line, gap, query_wall or time.time(), last_query_at)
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
        threading.Thread(target=tracker, daemon=True).start()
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
        now_mono = time.monotonic()
        if AX_QUERY.search(chunk):
            with state["lock"]:
                state["last_output_at"] = now_mono
                state["last_query_at"] = now_mono
                state["last_query_line"] = chunk
                state["last_query_wall"] = time.time()
            journal.write(
                "%.3f %s" % (time.time(), chunk.decode("utf-8", "replace").rstrip()[:300]) + "\n"
            )
        else:
            with state["lock"]:
                state["last_output_at"] = now_mono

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
