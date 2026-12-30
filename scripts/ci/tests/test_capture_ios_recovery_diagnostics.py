"""Offline executable tests for the host checkpoint protocol; no Simulator needed."""
import importlib.util
import pathlib
import tempfile
import unittest
import struct
import zlib
import subprocess
import os
import types
import plistlib
import base64
from unittest.mock import patch

MODULE = pathlib.Path(__file__).resolve().parents[1] / "capture-ios-recovery-diagnostics.py"
NONCE = "a" * 32

def png():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + chunk(b"IEND", b""))

class DiagnosticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not MODULE.is_file():
            raise AssertionError("Required host diagnostic implementation does not exist")
        spec = importlib.util.spec_from_file_location("capture_diagnostics", MODULE)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        self.container = self.root / "runner-data"
        self.path = self.container / "Documents" / "InterMEDCaptureDiagnostics" / NONCE
        self.path.mkdir(parents=True)
        self.out = self.root / "evidence"
        self.out.mkdir()
        self.calls = []
        self.failure = None
        self.s = self.m.CaptureSession(NONCE, self.out, self.capture)

    def capture(self, path):
        self.calls.append(path.name)
        if self.failure:
            raise self.failure
        path.write_bytes(png())

    def request(self, stage, value=None):
        data = (NONCE + "\n" + stage) if value is None else value
        (self.path / (stage + ".request")).write_text(data, encoding="utf-8")

    def test_preflight_validates_nonce_before_capture(self):
        self.request("failed-download")
        self.s.poll(self.container)
        self.assertEqual(self.calls, [])
        self.request("preflight")
        self.s.poll(self.container)
        self.assertEqual((self.path / "preflight.ack").read_text(), NONCE + "\npreflight")
        self.s.poll(self.container)
        self.assertEqual(self.calls, ["failed-download.png"])

    def test_exact_two_snapshots_and_ack(self):
        for stage in ("preflight", "failed-download", "verified-ready"):
            self.request(stage)
            self.s.poll(self.container)
            self.assertEqual((self.path / (stage + ".ack")).read_text(), NONCE + "\n" + stage)
        self.assertEqual(self.calls, ["failed-download.png", "verified-ready.png"])
        self.assertTrue(self.s.complete)
        self.assertTrue((self.out / "failed-download.png").is_file())
        self.assertTrue((self.out / "verified-ready.png").is_file())
        self.s.poll(self.container)
        self.assertEqual(len(self.calls), 2)

    def test_wrong_nonce_never_acknowledged(self):
        self.request("preflight", "b" * 32 + "\npreflight")
        self.s.poll(self.container)
        self.assertFalse((self.path / "preflight.ack").exists())
        self.assertFalse(self.s.complete)
        self.assertEqual(self.calls, [])

    def test_invalid_or_timed_out_capture_not_acknowledged(self):
        self.request("preflight")
        self.s.poll(self.container)
        self.request("failed-download")
        self.failure = subprocess.TimeoutExpired("fake simctl", 5)
        self.s.poll(self.container)
        self.s.poll(self.container)
        self.assertEqual(self.calls, ["failed-download.png"])
        self.assertFalse((self.path / "failed-download.ack").exists())
        self.assertFalse(self.s.complete)
        self.assertTrue(self.s.errors)

    def test_non_png_is_not_counted(self):
        self.s.capture = lambda path: path.write_bytes(b"not a PNG")
        self.request("preflight")
        self.s.poll(self.container)
        self.request("failed-download")
        self.s.poll(self.container)
        self.assertFalse((self.path / "failed-download.ack").exists())
        self.assertFalse(self.s.complete)
        self.assertTrue(self.s.errors)

    def test_wrong_container_is_not_trusted(self):
        self.request("preflight")
        self.s.poll(self.container)
        other = self.root / "other"
        otherpath = other / "Documents" / "InterMEDCaptureDiagnostics" / NONCE
        otherpath.mkdir(parents=True)
        (otherpath / "failed-download.request").write_text(NONCE + "\nfailed-download")
        self.s.poll(other)
        self.assertEqual(self.calls, [])
        self.assertFalse(self.s.complete)

    def test_symlink_request_is_not_followed(self):
        foreign = self.root / "foreign"
        foreign.write_text(NONCE + "\npreflight")
        (self.path / "preflight.request").symlink_to(foreign)
        self.s.poll(self.container)
        self.assertFalse((self.path / "preflight.ack").exists())
        self.assertFalse(self.s.complete)

    def test_diagnostic_result_cannot_replace_failed_xctest(self):
        for stage in ("preflight", "failed-download", "verified-ready"):
            self.request(stage)
            self.s.poll(self.container)
        self.assertEqual(self.m.exit_status(65, self.s), 65)
        self.assertEqual(self.m.exit_status(0, self.s), 0)

    def test_xctest_evidence_requires_exact_pass_and_named_attachments(self):
        log = self.out / "focused.log"
        bundle = self.out / "recovery.xcresult"
        bundle.mkdir()
        (bundle / "Info.plist").write_text("result")
        passed = "Test Case '-[InterMEDUITests.InterMEDUITests testCatalogueRetryRecoversCorruptCacheAfterFailedDownload]' passed (4.500 seconds)."
        first = "t = 1.00s Added attachment named 'Failed download – no verified offline catalogue'"
        second = "t = 2.00s Added attachment named 'Verified replacement ready offline'"
        log.write_text("\n".join([passed, first]), encoding="utf-8")
        self.assertFalse(self.m.valid_xctest_evidence(log, bundle))
        log.write_text("\n".join([passed, first, second]), encoding="utf-8")
        self.assertTrue(self.m.valid_xctest_evidence(log, bundle))
        log.write_text("\n".join([passed, passed, first, second]), encoding="utf-8")
        self.assertFalse(self.m.valid_xctest_evidence(log, bundle))
        (bundle / "Info.plist").unlink()
        log.write_text("\n".join([passed, first, second]), encoding="utf-8")
        self.assertFalse(self.m.valid_xctest_evidence(log, bundle))

    def run_fake_driver(self, *, fail_xctest=False, fail_capture=False):
        tools = self.root / "fake-tools"
        tools.mkdir()
        derived = self.root / "derived"
        plist = derived / "Build/Products/Debug-iphonesimulator/InterMEDUITests-Runner.app/Info.plist"
        plist.parent.mkdir(parents=True)
        plist.write_bytes(plistlib.dumps({"CFBundleIdentifier": self.m.RUNNER_PREFIX + ".xctrunner"}))
        project = self.root / "InterMED.xcodeproj"
        project.mkdir()
        container = self.root / "test-runner-container"
        (container / "Documents").mkdir(parents=True)
        output = self.root / "driver-output"
        fake_xcrun = """#!/usr/bin/env python3
import os, sys, pathlib, base64
args = sys.argv[1:]
if args[0:2] == ["simctl", "get_app_container"]:
    print(os.environ["FAKE_CONTAINER"])
elif args[0:2] == ["simctl", "io"] and args[3] == "screenshot":
    if os.environ.get("FAKE_CAPTURE_FAILURE") == "1":
        sys.exit(7)
    pathlib.Path(args[4]).write_bytes(base64.b64decode(os.environ["FAKE_PNG"]))
else:
    sys.exit(99)
"""
        fake_xcodebuild = r"""#!/usr/bin/env python3
import os, pathlib, sys, time
args = sys.argv[1:]
assert args[-1] == "test-without-building"
assert "-only-testing:InterMEDUITests/InterMEDUITests/testCatalogueRetryRecoversCorruptCacheAfterFailedDownload" in args
nonce = os.environ["TEST_RUNNER_INTERMED_RECOVERY_CAPTURE_NONCE"]
root = pathlib.Path(os.environ["FAKE_CONTAINER"]) / "Documents" / "InterMEDCaptureDiagnostics" / nonce
root.mkdir(parents=True)
for stage, name in [("preflight", ""), ("failed-download", "Failed download – no verified offline catalogue"), ("verified-ready", "Verified replacement ready offline")]:
    token = nonce + "\n" + stage
    pending = root / (stage + ".pending")
    pending.write_text(token)
    pending.rename(root / (stage + ".request"))
    until = time.monotonic() + 1.5
    while time.monotonic() < until and not (root / (stage + ".ack")).exists():
        time.sleep(0.01)
    if stage == "preflight":
        assert (root / "preflight.ack").read_text() == token
    else:
        print("Added attachment named '" + name + "'", flush=True)
        if os.environ.get("FAKE_XCTEST_FAILURE") == "1":
            sys.exit(65)
result = pathlib.Path(args[args.index("-resultBundlePath") + 1])
result.mkdir()
(result / "Info.plist").write_text("result")
print("Test Case '-[InterMEDUITests.InterMEDUITests testCatalogueRetryRecoversCorruptCacheAfterFailedDownload]' passed (4.500 seconds).")
"""
        for name, body in [("xcrun", fake_xcrun), ("xcodebuild", fake_xcodebuild)]:
            file = tools / name
            file.write_text(body, encoding="utf-8")
            file.chmod(0o755)
        env = {"PATH": str(tools) + os.pathsep + os.environ["PATH"],
               "FAKE_CONTAINER": str(container), "FAKE_PNG": base64.b64encode(png()).decode(),
               "FAKE_XCTEST_FAILURE": str(int(fail_xctest)),
               "FAKE_CAPTURE_FAILURE": str(int(fail_capture))}
        with patch.dict(os.environ, env):
            status = self.m.run(types.SimpleNamespace(device="11111111-2222-3333-4444-555555555555",
                derived_data=derived, output=output, project=project, timeout=30))
        return status, output

    def test_real_driver_process_contract_success(self):
        status, output = self.run_fake_driver()
        self.assertEqual(status, 0)
        self.assertTrue((output / "failed-download.png").is_file())
        self.assertTrue((output / "verified-ready.png").is_file())

    def test_real_driver_preserves_failed_test_status(self):
        status, output = self.run_fake_driver(fail_xctest=True)
        self.assertEqual(status, 65)
        self.assertTrue((output / "failed-download.png").is_file())
        self.assertFalse((output / "verified-ready.png").exists())

    def test_real_driver_rejects_missing_host_capture_even_if_test_passes(self):
        status, output = self.run_fake_driver(fail_capture=True)
        self.assertEqual(status, 2)
        self.assertTrue((output / "recovery.xcresult" / "Info.plist").is_file())
        self.assertFalse((output / "failed-download.png").exists())

    def test_missing_evidence_fails_diagnostic_not_xctest_status(self):
        self.request("preflight")
        self.s.poll(self.container)
        self.assertNotEqual(self.m.exit_status(0, self.s), 0)

if __name__ == "__main__":
    unittest.main()
