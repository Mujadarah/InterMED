#!/usr/bin/env python3
"""Bounded local PDF page-text extraction helper for the private RCP pilot.

This operator-only helper writes extracted page text to an explicit local JSON
file. It intentionally has no network access and emits no document text on
stdout/stderr. The external `pypdf` package is an operator prerequisite; it is
not an InterMED runtime or release dependency.
"""

import json
import sys
from pathlib import Path

MAX_PAGES = 300
MAX_TOTAL_CHARACTERS = 5_000_000
MAX_PAGE_CHARACTERS = 200_000


def fail(code: str) -> None:
    print(json.dumps({"status": "failed", "code": code}, separators=(",", ":")))
    sys.exit(1)


def main() -> None:
    if len(sys.argv) != 3:
        fail("usage")
    input_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])
    if not input_path.is_absolute() or not output_path.is_absolute():
        fail("absolute-paths-required")
    if not input_path.is_file():
        fail("input-unavailable")
    try:
        from pypdf import PdfReader  # type: ignore[import-not-found]
        import pypdf  # type: ignore[import-not-found]
    except Exception:
        fail("pypdf-unavailable")

    try:
        reader = PdfReader(str(input_path), strict=True)
        if reader.is_encrypted:
            fail("encrypted-pdf")
        pages = []
        total = 0
        for index, page in enumerate(reader.pages):
            if index >= MAX_PAGES:
                fail("too-many-pages")
            try:
                text = page.extract_text() or ""
            except Exception:
                fail("page-text-extraction-failed")
            if len(text) > MAX_PAGE_CHARACTERS:
                fail("page-text-too-large")
            total += len(text)
            if total > MAX_TOTAL_CHARACTERS:
                fail("document-text-too-large")
            pages.append({"pageNumber": index + 1, "text": text})
    except SystemExit:
        raise
    except Exception:
        fail("pdf-unreadable")

    payload = {
        "extractor": {
            "name": "pypdf",
            "version": getattr(pypdf, "__version__", "unknown"),
        },
        "pages": pages,
    }
    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
    except Exception:
        fail("output-write-failed")
    print(json.dumps({"status": "ok", "pages": len(pages)}, separators=(",", ":")))


if __name__ == "__main__":
    main()
