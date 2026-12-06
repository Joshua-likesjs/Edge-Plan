#!/usr/bin/env python3
"""Extract the complete guide into optimized chapter WebP pages.

Run from edge-plan with: .\\.venv\\Scripts\\python.exe scripts\\extract-pdf-pages.py
"""
from __future__ import annotations

import io
import json
import re
import shutil
from pathlib import Path

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PDF_PATH = ROOT / "Passaporte-Inteli-Edicao-Completa.pdf"
PUBLIC_ROOT = ROOT / "public" / "chapters"
MANIFEST_PATH = ROOT / "data" / "chapters" / "pages-manifest.json"
DPI = 180
QUALITY = 88
CHAPTER_START = re.compile(r"CAP[ÍI]TULO\s+(\d+)\s+Cap[íi]tulo\s+\1\b", re.IGNORECASE)
ANSWER_START = re.compile(r"(?:Gabarito\s+comentado\s+[—-]\s+Cap[íi]tulo\s+(\d+)|Quest[aã]o\s+1\s+[—-]\s+Resposta)", re.IGNORECASE)
VOLUME_COVER = re.compile(r"G\s*U\s*I\s*A\s+D\s*E\s+E\s*S\s*T\s*U\s*D\s*O\s*S.*V\s*O\s*L\s*U\s*M\s*E", re.IGNORECASE)
SUPPLEMENT_ANSWER = re.compile(r"Gabarito\s+comentado\s+[—-]\s+Treino\s+Suplementar", re.IGNORECASE)
SUPPLEMENT_START = re.compile(r"B[ÔO]NUS\s+(?:FINAL\s+)?TREINO\s+SUPLEMENTAR", re.IGNORECASE)


def render_webp(page: pymupdf.Page, target: Path) -> None:
    scale = DPI / 72
    pixmap = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
    with Image.open(io.BytesIO(pixmap.tobytes("png"))) as image:
        image.convert("RGB").save(target, "WEBP", quality=QUALITY, method=6)


def main() -> None:
    if not PDF_PATH.exists():
        raise FileNotFoundError(f"PDF not found: {PDF_PATH}")
    document = pymupdf.open(PDF_PATH)
    chapter_starts: dict[int, int] = {}
    answer_starts: dict[int, int] = {}
    stop_pages: set[int] = set()
    shared_stop_pages: set[int] = set()
    for page_index, page in enumerate(document):
        text = page.get_text("text")
        if match := CHAPTER_START.search(text):
            number = int(match.group(1))
            if 1 <= number <= 18:
                chapter_starts.setdefault(number, page_index)
        if match := ANSWER_START.search(text):
            number = int(match.group(1)) if match.group(1) else None
            if number and 1 <= number <= 18:
                answer_starts.setdefault(number, page_index)
        if VOLUME_COVER.search(text) or SUPPLEMENT_ANSWER.search(text):
            stop_pages.add(page_index)
        if SUPPLEMENT_START.search(text):
            shared_stop_pages.add(page_index)
    missing = [str(n) for n in range(1, 19) if n not in chapter_starts or n not in answer_starts]
    if missing:
        raise RuntimeError(f"Could not find chapter and answer markers for: {', '.join(missing)}")

    manifest: dict[str, dict[str, list[str]]] = {}
    for number in range(1, 19):
        chapter_start, answer_start = chapter_starts[number], answer_starts[number]
        next_chapter = chapter_starts.get(number + 1, len(document))
        next_stop = min((page for page in stop_pages if page > answer_start), default=len(document))
        # A supplement can start after the last chapter answer on the same page.
        # Keep that shared transition page, but never include subsequent supplement pages.
        next_shared_stop = min(
            (page + 1 for page in shared_stop_pages if page > answer_start),
            default=len(document),
        )
        # Shared transition pages are intentionally exported to both lists so no content is lost.
        study_indices = range(chapter_start, answer_start + 1)
        answer_indices = range(answer_start, min(next_chapter + 1, next_stop, next_shared_stop))
        chapter_dir = PUBLIC_ROOT / f"cap-{number:02d}"
        if chapter_dir.exists():
            shutil.rmtree(chapter_dir)
        chapter_dir.mkdir(parents=True, exist_ok=True)
        study_pages: list[str] = []
        answer_pages: list[str] = []
        for output_number, page_index in enumerate(study_indices, 1):
            filename = f"study-{output_number:02d}.webp"
            render_webp(document[page_index], chapter_dir / filename)
            study_pages.append(f"/chapters/cap-{number:02d}/{filename}")
        for output_number, page_index in enumerate(answer_indices, 1):
            filename = f"answer-{output_number:02d}.webp"
            render_webp(document[page_index], chapter_dir / filename)
            answer_pages.append(f"/chapters/cap-{number:02d}/{filename}")
        manifest[f"CAP {number}"] = {"studyPages": study_pages, "answerPages": answer_pages}
        print(f"CAP {number:02d}: {len(study_pages)} study, {len(answer_pages)} answer")
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Manifest written to {MANIFEST_PATH}")


if __name__ == "__main__":
    main()
