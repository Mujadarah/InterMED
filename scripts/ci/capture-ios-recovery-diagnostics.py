#!/usr/bin/env python3
"""Opt-in, single-test Simulator screenshot diagnosis (no CI workflow change).

Run after building the diagnostic test target for the selected booted simulator.
An independent capture never substitutes for the original XCTest attachment.
"""
import argparse
import json
import os
import pathlib
import platform
import plistlib
import re
import signal
import struct
import subprocess
import time
import uuid
import zlib

STAGES = ("preflight", "failed-download", "verified-ready")
TEST = "InterMEDUITests/InterMEDUITests/testCatalogueRetryRecoversCorruptCacheAfterFailedDownload"
RUNNER_PREFIX = "org.intermed.reference.development.uitests"


def valid_png(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 20 * 1024 * 1024:
        return False
    data = path.read_bytes()
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return False
    offset, header, pixels = 8, False, False
    while offset + 12 <= len(data):
        size = struct.unpack_from(">I", data, offset)[0]
        end = offset + 12 + size
        if end > len(data):
            return False
        tag, body = data[offset + 4:offset + 8], data[offset + 8:end - 4]
        if zlib.crc32(tag + body) != struct.unpack_from(">I", data, end - 4)[0]:
            return False
        if not header:
            if tag != b"IHDR" or size != 13:
                return False
            width, height = struct.unpack_from(">II", body)
            if not (0 < width <= 8192 and 0 < height <= 8192):
                return False
            header = True
        elif tag == b"IDAT" and size:
            pixels = True
        elif tag == b"IEND":
            return size == 0 and pixels and end == len(data)
        offset = end
    return False


class CaptureSession:
    def __init__(self, nonce, output, capture):
        if not re.fullmatch(r"[a-f0-9]{32}", nonce):
            raise ValueError("Invalid run nonce")
        self.nonce = nonce
        self.output = output
        self.capture = capture
        self.container = None
        self.attempted = set()
        self.succeeded = set()
        self.errors = []

    def event(self, stage, status, **details):
        record = {"host_monotonic_ns": time.monotonic_ns(), "stage": stage,
                  "status": status, **details}
        line = json.dumps(record, sort_keys=True)
        with (self.output / "host-events.jsonl").open("a", encoding="utf-8") as file:
            file.write(line + "\n")
        print(line, flush=True)

    def fail(self, stage, error):
        self.errors.append(stage)
        self.event(stage, "error", error=str(error))

    def poll(self, container):
        if container is None:
            return
        try:
            root = container.resolve(strict=True)
        except OSError:
            return
        if self.container is not None and root != self.container:
            return
        directory = root / "Documents" / "InterMEDCaptureDiagnostics" / self.nonce
        # The protocol reads only files of this run in the test runner's own container.
        if not directory.is_dir() or directory.resolve() != directory:
            return
        # Do not consume a later checkpoint before the earlier one.
        for stage in STAGES:
            if stage in self.attempted:
                continue
            request = directory / (stage + ".request")
            if not request.is_file():
                return
            self.attempted.add(stage)
            token = self.nonce + "\n" + stage
            try:
                if request.is_symlink() or request.stat().st_size > 100:
                    raise ValueError("Unsafe checkpoint file")
                if request.read_text(encoding="utf-8") != token:
                    raise ValueError("Checkpoint does not match run nonce and stage")
                if stage != "preflight" and "preflight" not in self.succeeded:
                    raise ValueError("Preflight not acknowledged")
                if stage == "preflight":
                    self.container = root
                self.event(stage, "request_seen")
                if stage != "preflight":
                    image = self.output / (stage + ".png")
                    self.event(stage, "capture_started")
                    self.capture(image)
                    if not valid_png(image):
                        raise ValueError("Independent capture did not produce a validated PNG")
                    self.event(stage, "capture_completed", bytes=image.stat().st_size)
                ack, pending = directory / (stage + ".ack"), directory / (stage + ".ack.tmp")
                if ack.exists() or ack.is_symlink():
                    raise ValueError("Unexpected existing acknowledgment")
                with pending.open("x", encoding="utf-8") as file:
                    file.write(token)
                pending.rename(ack)
                self.succeeded.add(stage)
                self.event(stage, "acknowledged")
            except (OSError, ValueError, UnicodeError, subprocess.SubprocessError) as error:
                self.fail(stage, error)
                if isinstance(error, subprocess.CalledProcessError) and error.stderr:
                    detail = error.stderr.decode("utf-8", "replace") if isinstance(error.stderr, bytes) else error.stderr
                    self.event(stage, "simctl_stderr", stderr=detail[:2000])
            return

    @property
    def complete(self):
        return not self.errors and self.succeeded == set(STAGES)


def exit_status(test_status, session):
    # A missing screenshot or failed handshake cannot become a successful diagnostic,
    # and independent evidence can never override a failed XCTest.
    return (test_status if test_status > 0 else 1) if test_status else (0 if session.complete else 2)


def valid_xctest_evidence(log, result_bundle):
    if not (result_bundle / "Info.plist").is_file() or not log.is_file():
        return False
    text = log.read_text(encoding="utf-8", errors="replace")
    case = "Test Case '-[InterMEDUITests.InterMEDUITests testCatalogueRetryRecoversCorruptCacheAfterFailedDownload]'"
    passed = re.findall(re.escape(case) + r" passed \(\d+(?:\.\d+)? seconds\)\.", text)
    return (len(passed) == 1 and case + " failed" not in text
            and text.count("Added attachment named 'Failed download – no verified offline catalogue'") == 1
            and text.count("Added attachment named 'Verified replacement ready offline'") == 1)


def resolve_container(device, runner_id):
    try:
        completed = subprocess.run(
            ["xcrun", "simctl", "get_app_container", device, runner_id, "data"],
            check=True, capture_output=True, text=True, timeout=2,
        )
        path = pathlib.Path(completed.stdout.strip())
        return path if path.is_absolute() and path.is_dir() else None
    except (OSError, subprocess.SubprocessError):
        return None


def runner_bundle_id(derived):
    plists = list(derived.glob("Build/Products/*-iphonesimulator/InterMEDUITests-Runner.app/Info.plist"))
    if len(plists) != 1:
        raise ValueError("Expected exactly one built simulator UI test runner")
    with plists[0].open("rb") as file:
        runner_id = plistlib.load(file).get("CFBundleIdentifier", "")
    if runner_id not in {RUNNER_PREFIX, RUNNER_PREFIX + ".xctrunner"}:
        raise ValueError("Unexpected test runner bundle identifier")
    return runner_id


def stop_process(process):
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run(args):
    device = str(uuid.UUID(args.device)).upper()
    derived = args.derived_data.resolve(strict=True)
    project = args.project.resolve(strict=True)
    runner_id = runner_bundle_id(derived)
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    nonce = uuid.uuid4().hex

    def capture(path):
        subprocess.run(["xcrun", "simctl", "io", device, "screenshot", str(path)],
                       check=True, capture_output=True, timeout=5)

    session = CaptureSession(nonce, output, capture)
    env = os.environ.copy()
    env["TEST_RUNNER_INTERMED_RECOVERY_CAPTURE_NONCE"] = nonce
    architecture = platform.machine()
    command = [
        "xcodebuild", "-project", str(project), "-scheme", "InterMED",
        "-destination", f"platform=iOS Simulator,id={device},arch={architecture}",
        "-parallel-testing-enabled", "NO", "-derivedDataPath", str(derived),
        "-resultBundlePath", str(output / "recovery.xcresult"),
        f"-only-testing:{TEST}", f"ARCHS={architecture}", "ONLY_ACTIVE_ARCH=YES",
        "CODE_SIGNING_ALLOWED=NO", "test-without-building",
    ]
    session.event("run", "started", nonce=nonce, simulator=device, runner_id=runner_id,
                  test=TEST, command=command)
    deadline = time.monotonic() + args.timeout
    timed_out = False
    with (output / "focused.log").open("wb") as log:
        process = subprocess.Popen(command, env=env, stdout=log, stderr=subprocess.STDOUT,
                                   start_new_session=True)
        try:
            container = None
            next_resolve = 0.0
            while process.poll() is None and time.monotonic() < deadline:
                if session.container is None and time.monotonic() >= next_resolve:
                    container = resolve_container(device, runner_id)
                    next_resolve = time.monotonic() + 0.5
                session.poll(session.container or container)
                time.sleep(0.05)
            if process.poll() is None:
                timed_out = True
                session.event("run", "deadline_exceeded")
        finally:
            stop_process(process)
    test_status = 124 if timed_out else process.returncode
    if not test_status and not valid_xctest_evidence(output / "focused.log", output / "recovery.xcresult"):
        session.fail("run", "Required exact XCTest pass, named attachments or finalized result bundle missing")
    result = exit_status(test_status, session)
    session.event("run", "finished", xctest_status=test_status, diagnostic_status=result,
                  acknowledged=sorted(session.succeeded), errors=session.errors)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--device", required=True, help="exact already-booted Simulator UDID")
    parser.add_argument("--derived-data", type=pathlib.Path, required=True,
                        help="derived data from build-for-testing with candidate applied")
    parser.add_argument("--project", type=pathlib.Path, default=pathlib.Path("apps/ios/InterMED.xcodeproj"))
    parser.add_argument("--output", type=pathlib.Path, required=True, help="new evidence directory")
    parser.add_argument("--timeout", type=int, default=300, choices=range(30, 601), metavar="30..600")
    args = parser.parse_args()
    if platform.system() != "Darwin":
        parser.error("Native diagnostic requires macOS and Xcode; run host protocol tests on Linux.")
    return run(args)


if __name__ == "__main__":
    raise SystemExit(main())
