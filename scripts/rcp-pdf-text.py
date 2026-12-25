#!/usr/bin/env python3
"""Bounded local PDF page-text extraction helper for the private RCP pilot.

This operator-only helper writes extracted page text to an explicit local JSON
file. It intentionally has no network access and emits no document text on
stdout/stderr. The external `pypdf` package is an operator prerequisite; it is
not an InterMED runtime or release dependency.
"""

import json
import os
import stat
import sys
from pathlib import Path

MAX_PAGES = 400
MAX_TOTAL_CHARACTERS = 5_000_000
MAX_PAGE_CHARACTERS = 200_000


def fail(code: str) -> None:
    print(json.dumps({"status": "failed", "code": code}, separators=(",", ":")))
    sys.exit(1)


def parse_paths() -> tuple[Path, Path]:
    if len(sys.argv) != 3:
        fail("usage")
    input_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    if not input_path.is_absolute() or not output_path.is_absolute():
        fail("absolute-paths-required")
    if not input_path.is_file():
        fail("input-unavailable")
    return input_path, output_path


def import_pypdf():
    try:
        from pypdf import PdfReader  # type: ignore[import-not-found]
        import pypdf  # type: ignore[import-not-found]
    except Exception:
        fail("pypdf-unavailable")
    return PdfReader, pypdf


def bounded_page_text(page) -> str:
    try:
        text = page.extract_text() or ""
    except Exception:
        fail("page-text-extraction-failed")
    if len(text) > MAX_PAGE_CHARACTERS:
        fail("page-text-too-large")
    return text


def extract_pages(input_path: Path, pdf_reader_type) -> list[dict[str, object]]:
    try:
        reader = pdf_reader_type(str(input_path), strict=True)
        if reader.is_encrypted:
            fail("encrypted-pdf")
        pages = []
        total = 0
        for index, page in enumerate(reader.pages):
            if index >= MAX_PAGES:
                fail("too-many-pages")
            text = bounded_page_text(page)
            total += len(text)
            if total > MAX_TOTAL_CHARACTERS:
                fail("document-text-too-large")
            pages.append({"pageNumber": index + 1, "text": text})
        return pages
    except SystemExit:
        raise
    except Exception:
        fail("pdf-unreadable")


def prepare_private_output(output_path: Path) -> None:
    if output_path.parent.is_symlink():
        fail("output-write-failed")
    output_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if output_path.parent.is_symlink():
        fail("output-write-failed")
    if stat.S_IMODE(output_path.parent.stat().st_mode) != 0o700:
        fail("output-directory-not-private")
    if output_path.is_symlink():
        fail("output-write-failed")
    if output_path.exists():
        if not output_path.is_file():
            fail("output-write-failed")
        output_path.unlink()


def write_private_payload(output_path: Path, payload: dict[str, object]) -> None:
    try:
        prepare_private_output(output_path)
        descriptor = os.open(
            output_path,
            os.O_WRONLY | os.O_CREAT | os.O_EXCL,
            0o600,
        )
        with os.fdopen(descriptor, "w", encoding="utf-8") as output_file:
            output_file.write(
                json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            )
    except SystemExit:
        raise
    except Exception:
        fail("output-write-failed")


def main() -> None:
    input_path, output_path = parse_paths()
    pdf_reader_type, pypdf = import_pypdf()
    pages = extract_pages(input_path, pdf_reader_type)
    payload = {
        "extractor": {
            "name": "pypdf",
            "version": getattr(pypdf, "__version__", "unknown"),
        },
        "pages": pages,
    }
    write_private_payload(output_path, payload)
    print(json.dumps({"status": "ok", "pages": len(pages)}, separators=(",", ":")))


if __name__ == "__main__":
    main()
