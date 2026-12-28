#!/usr/bin/env python3
"""Fail-closed inventory and evidence verification for the native iOS UI shards."""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

TEST_DECLARATION = re.compile(r"^    func (test\w+)\(", re.MULTILINE)
TEST_EVENT = re.compile(
    r"Test Case '-\[InterMEDUITests\.InterMEDUITests (test\w+)\]' "
    r"(passed|failed|skipped)(?: \((\d+(?:\.\d+)?) seconds\))?"
)
SAFE_LABEL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def fail(errors: list[str], message: str) -> None:
    errors.append(message)


def load_source_tests(path: Path, errors: list[str]) -> list[str]:
    if not path.is_file():
        fail(errors, f"UI test source file is missing: {path}")
        return []
    tests = TEST_DECLARATION.findall(path.read_text(encoding="utf-8"))
    duplicates = sorted(name for name, count in Counter(tests).items() if count > 1)
    if duplicates:
        fail(errors, f"duplicate UI test declarations: {', '.join(duplicates)}")
    if not tests:
        fail(errors, f"no UI test declarations found in {path}")
    return tests


def load_manifest(path: Path, errors: list[str]) -> dict[str, Any]:
    if not path.is_file():
        fail(errors, f"shard manifest is missing: {path}")
        return {}
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        fail(errors, f"shard manifest is not valid JSON: {error}")
        return {}
    if not isinstance(value, dict):
        fail(errors, "shard manifest root must be an object")
        return {}
    return value


def validate_inventory(
    manifest: dict[str, Any], declared: list[str], errors: list[str]
) -> dict[str, dict[str, Any]]:
    if not manifest or not declared:
        return {}
    if manifest.get("schemaVersion") != 1:
        fail(errors, "shard manifest schemaVersion must be 1")
    if manifest.get("testClass") != "InterMEDUITests/InterMEDUITests":
        fail(errors, "shard manifest testClass must be InterMEDUITests/InterMEDUITests")

    shards_value = manifest.get("shards")
    if not isinstance(shards_value, list) or len(shards_value) != 2:
        fail(errors, "shard manifest must define exactly two shards")
        return {}
    shards: list[dict[str, Any]] = []
    for index, shard in enumerate(shards_value):
        if not isinstance(shard, dict):
            fail(errors, f"shard entry {index} must be an object")
            return {}
        shards.append(shard)

    shard_ids = [str(shard.get("id", "")) for shard in shards]
    if len(set(shard_ids)) != 2 or any(not SAFE_LABEL.fullmatch(shard_id) for shard_id in shard_ids):
        fail(errors, f"shard IDs must be unique safe labels, got {shard_ids}")

    artifact_names: list[str] = []
    clipboard_tests: list[str] = []
    clipboard_sentinels: list[str] = []
    all_manifest_tests: list[str] = []
    shard_info: dict[str, dict[str, Any]] = {}

    for shard in shards:
        shard_id = str(shard.get("id", ""))
        tests = shard.get("tests")
        if not isinstance(tests, list) or not all(isinstance(test, str) for test in tests):
            fail(errors, f"shard {shard_id}: tests must be a string array")
            continue
        duplicates = sorted(name for name, count in Counter(tests).items() if count > 1)
        if duplicates:
            fail(errors, f"shard {shard_id}: duplicate assigned tests: {', '.join(duplicates)}")
        all_manifest_tests.extend(tests)

        for key in ("evidenceArtifact", "diagnosticsArtifact"):
            value = shard.get(key)
            if not isinstance(value, str) or not SAFE_LABEL.fullmatch(value):
                fail(errors, f"shard {shard_id}: {key} must be a safe nonempty artifact label")
            else:
                artifact_names.append(value)

        clipboard = shard.get("clipboard")
        if not isinstance(clipboard, dict):
            fail(errors, f"shard {shard_id}: clipboard must be an object")
            continue
        case = clipboard.get("case")
        clipboard_test = clipboard.get("test")
        sentinel = clipboard.get("sentinel")
        expected = clipboard.get("expected")
        if not isinstance(case, str) or not SAFE_LABEL.fullmatch(case):
            fail(errors, f"shard {shard_id}: clipboard case must be a safe nonempty label")
        if not isinstance(clipboard_test, str) or clipboard_test not in tests:
            fail(errors, f"shard {shard_id}: clipboard test is absent from its shard assignment")
        elif clipboard_test not in declared:
            fail(errors, f"shard {shard_id}: clipboard test is not a declared UI test")
        else:
            clipboard_tests.append(clipboard_test)
        if not isinstance(sentinel, str) or not sentinel:
            fail(errors, f"shard {shard_id}: clipboard sentinel must be nonempty")
        else:
            clipboard_sentinels.append(sentinel)
        if not isinstance(expected, str) or not expected:
            fail(errors, f"shard {shard_id}: expected clipboard value must be nonempty")
        shard_info[shard_id] = {"shard": shard, "tests": tests}

    if len(artifact_names) != len(set(artifact_names)):
        fail(errors, "evidence and diagnostics artifact names must all be distinct")
    if len(clipboard_tests) != 2 or len(set(clipboard_tests)) != 2:
        fail(errors, "each shard must own a distinct clipboard test")
    if len(clipboard_sentinels) != 2 or len(set(clipboard_sentinels)) != 2:
        fail(errors, "clipboard sentinels must be distinct across shards")

    manifest_duplicates = sorted(
        name for name, count in Counter(all_manifest_tests).items() if count > 1
    )
    if manifest_duplicates:
        fail(errors, f"tests assigned to multiple shards: {', '.join(manifest_duplicates)}")
    missing = sorted(set(declared) - set(all_manifest_tests))
    unexpected = sorted(set(all_manifest_tests) - set(declared))
    if missing:
        fail(errors, f"declared UI tests missing from shard manifest: {', '.join(missing)}")
    if unexpected:
        fail(errors, f"shard manifest contains undeclared UI tests: {', '.join(unexpected)}")

    counts = [len(info["tests"]) for info in shard_info.values()]
    if len(counts) == 2 and abs(counts[0] - counts[1]) > 1:
        fail(errors, f"shard test counts are not balanced: {counts}")

    measured = manifest.get("measuredSeconds")
    if not isinstance(measured, dict):
        fail(errors, "measuredSeconds must be an object covering every declared UI test")
    else:
        missing_measurements = sorted(set(declared) - set(measured))
        unexpected_measurements = sorted(set(measured) - set(declared))
        if missing_measurements:
            fail(errors, f"missing measuredSeconds entries: {', '.join(missing_measurements)}")
        if unexpected_measurements:
            fail(errors, f"unexpected measuredSeconds entries: {', '.join(unexpected_measurements)}")
        invalid_measurements = sorted(
            name
            for name in set(declared).intersection(measured)
            if not isinstance(measured[name], (int, float)) or measured[name] <= 0
        )
        if invalid_measurements:
            fail(errors, f"invalid measuredSeconds values: {', '.join(invalid_measurements)}")
        if not missing_measurements and not unexpected_measurements and not invalid_measurements:
            totals = {
                shard_id: sum(float(measured[test]) for test in info["tests"])
                for shard_id, info in shard_info.items()
            }
            mean = sum(totals.values()) / len(totals)
            spread = max(totals.values()) - min(totals.values())
            if mean > 0 and spread / mean > 0.05:
                fail(errors, f"shard measured durations are not balanced: {totals}")
            for shard_id in sorted(totals):
                print(
                    f"inventory shard {shard_id}: {len(shard_info[shard_id]['tests'])} tests, "
                    f"measured estimate {totals[shard_id]:.3f}s"
                )

    print(f"inventory declared UI tests: {len(declared)}")
    return shard_info


def parse_test_log(path: Path, errors: list[str]) -> list[tuple[str, str, float | None]]:
    if not path.is_file():
        fail(errors, f"missing xcodebuild evidence log: {path}")
        return []
    events: list[tuple[str, str, float | None]] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = TEST_EVENT.search(line)
        if match:
            duration = float(match.group(3)) if match.group(3) is not None else None
            events.append((match.group(1), match.group(2), duration))
    return events


def validate_evidence(
    manifest: dict[str, Any],
    declared: list[str],
    shard_info: dict[str, dict[str, Any]],
    evidence_root: Path,
    job_results: dict[str, str],
    errors: list[str],
) -> None:
    if not evidence_root.is_dir():
        fail(errors, f"evidence root is missing: {evidence_root}")
        return
    for name, result in job_results.items():
        if result != "success":
            fail(errors, f"required job {name} did not succeed: {result or 'missing result'}")

    declared_set = set(declared)
    global_passes: Counter[str] = Counter()
    for shard_id in sorted(shard_info):
        info = shard_info[shard_id]
        shard = info["shard"]
        tests = info["tests"]
        clipboard = shard["clipboard"]
        artifact = shard["evidenceArtifact"]
        evidence_dir = evidence_root / artifact
        if not evidence_dir.is_dir():
            fail(errors, f"shard {shard_id}: evidence artifact directory is missing: {evidence_dir}")
            continue

        for filename in ("general-status.txt", "copy-status.txt"):
            status_path = evidence_dir / filename
            if not status_path.is_file():
                fail(errors, f"shard {shard_id}: missing {filename}")
            elif status_path.read_text(encoding="utf-8").strip() != "0":
                fail(errors, f"shard {shard_id}: {filename} is not zero")

        clipboard_path = evidence_dir / "clipboard.txt"
        clipboard_exact = False
        if not clipboard_path.is_file():
            fail(errors, f"shard {shard_id}: missing host pasteboard proof clipboard.txt")
        elif clipboard_path.read_bytes() != str(clipboard["expected"]).encode("utf-8"):
            fail(errors, f"shard {shard_id}: host pasteboard proof does not exactly match expected value")
        else:
            clipboard_exact = True

        general_events = parse_test_log(evidence_dir / "general.log", errors)
        copy_events = parse_test_log(evidence_dir / f"copy-{clipboard['case']}.log", errors)
        for test, outcome, _duration in general_events + copy_events:
            if test not in declared_set:
                fail(errors, f"shard {shard_id}: undeclared test appeared in xcodebuild evidence: {test}")
            if outcome != "passed":
                fail(errors, f"shard {shard_id}: {test} ended as {outcome}, not passed")

        general_passes = Counter(test for test, outcome, _ in general_events if outcome == "passed")
        copy_passes = Counter(test for test, outcome, _ in copy_events if outcome == "passed")
        clipboard_test = str(clipboard["test"])
        for test in tests:
            if test == clipboard_test:
                if copy_passes[test] != 1 or general_passes[test] != 0:
                    fail(
                        errors,
                        f"shard {shard_id}: clipboard test {test} must pass exactly once in the focused log "
                        "and not in the general log",
                    )
            elif general_passes[test] != 1 or copy_passes[test] != 0:
                fail(
                    errors,
                    f"shard {shard_id}: assigned test {test} must pass exactly once in the general log "
                    "and not in the clipboard log",
                )
        for test in set(general_passes).union(copy_passes):
            if test not in tests:
                fail(errors, f"shard {shard_id}: unassigned declared test executed: {test}")
        global_passes.update(general_passes)
        global_passes.update(copy_passes)

        local_passes = general_passes + copy_passes
        passed_count = sum(1 for test in tests if local_passes[test] == 1)
        durations = [
            duration
            for _test, outcome, duration in general_events + copy_events
            if outcome == "passed" and duration is not None
        ]
        duration_text = f", observed passed-test duration sum {sum(durations):.3f}s" if durations else ""
        clipboard_text = "clipboard proof exact" if clipboard_exact else "clipboard proof missing or mismatched"
        print(
            f"evidence shard {shard_id}: {passed_count}/{len(tests)} assigned tests passed, "
            f"{clipboard_text}{duration_text}"
        )

    for test in declared:
        if global_passes[test] != 1:
            fail(errors, f"declared UI test did not pass exactly once across both shards: {test}")
    if not errors:
        print(f"verified all {len(declared)} unique declared UI tests exactly once across two shards")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--test-file", required=True, type=Path)
    parser.add_argument("--evidence-root", type=Path)
    parser.add_argument("--prepare-result")
    parser.add_argument("--build-result")
    parser.add_argument("--shard-result")
    args = parser.parse_args()

    errors: list[str] = []
    declared = load_source_tests(args.test_file, errors)
    manifest = load_manifest(args.manifest, errors)
    shard_info = validate_inventory(manifest, declared, errors)

    if errors:
        for error in errors:
            print(f"::error::{error}")
        return 1

    if args.evidence_root is not None:
        job_results = {
            "prepare-ios-shards": args.prepare_result or "",
            "native-build": args.build_result or "",
            "ui-shard": args.shard_result or "",
        }
        validate_evidence(
            manifest,
            declared,
            shard_info,
            args.evidence_root,
            job_results,
            errors,
        )

    if errors:
        for error in errors:
            print(f"::error::{error}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
