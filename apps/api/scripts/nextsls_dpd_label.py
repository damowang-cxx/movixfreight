"""Remove only the configured DPD sender phone's glyphs, without rasterizing.

Binary PDF on stdin/stdout. No network, credentials, temporary files or image
conversion. Unknown layouts fail closed; they must never publish the source PDF.
"""

from __future__ import annotations

import io
import logging
import re
import sys

from pypdf import PdfReader, PdfWriter


PHONE = "02073790344"
PREFIX = "Phone:"
MAX_BYTES = 10_000_000
MAX_PAGES = 32


class LabelError(ValueError):
    pass


def require(condition: bool, code: str) -> None:
    if not condition:
        raise LabelError(code)


def glyph_map(font) -> dict[int, str]:
    """Read the two-byte Identity-H font map used by the verified DPD layout."""
    require(font.get("/Encoding") == "/Identity-H", "UNSUPPORTED_FONT")
    require("/ToUnicode" in font, "MISSING_UNICODE_MAP")
    cmap = font["/ToUnicode"].get_data()
    mapping: dict[int, str] = {}
    for match in re.finditer(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^]]*)\]", cmap):
        first, last = int(match[1], 16), int(match[2], 16)
        values = re.findall(rb"<([0-9A-Fa-f]+)>", match[3])
        require(0 <= last - first < 65536 and len(values) == last - first + 1, "INVALID_UNICODE_MAP")
        for offset, value in enumerate(values):
            mapping[first + offset] = bytes.fromhex(value.decode("ascii")).decode("utf-16-be")
    require(bool(mapping), "UNSUPPORTED_UNICODE_MAP")
    return mapping


def edit_form(form) -> tuple[bool, int]:
    """Match a standalone Phone text block in a form containing Sender.

    The verified layout emits one two-byte glyph per hex Tj operator. Leave
    every positioning operator and every non-target byte in the stream alone.
    Other encodings or combined strings require an explicit new layout review.
    """
    resources = form.get("/Resources")
    if not resources:
        return False, 0
    fonts = resources.get_object().get("/Font", {})
    if hasattr(fonts, "get_object"):
        fonts = fonts.get_object()
    raw = form.get_data()
    blocks = []
    maps = {}
    for block in re.finditer(rb"\bBT\b.*?\bET\b", raw, re.S):
        font_ops = list(re.finditer(rb"(/[^\s/]+)\s+[0-9.]+\s+Tf\b", block[0]))
        if len(font_ops) != 1:
            continue
        name = font_ops[0][1].decode("ascii")
        if name not in fonts:
            continue
        if name not in maps:
            try:
                maps[name] = glyph_map(fonts[name].get_object())
            except LabelError:
                maps[name] = {}
        mapping = maps[name]
        glyphs = list(re.finditer(rb"<([0-9A-Fa-f]{4})>\s*Tj\b", block[0]))
        text = "".join(mapping.get(int(item[1], 16), "\ufffd") for item in glyphs)
        blocks.append((block, glyphs, text))

    if not any(text == "Sender" for _, _, text in blocks):
        return False, 0
    fields = [(block, glyphs, text) for block, glyphs, text in blocks if re.fullmatch(r"Phone:\d*", text)]
    if not fields:
        return False, 0

    spans = []
    removed = 0
    for block, glyphs, text in fields:
        if text == PREFIX + PHONE:
            require(len(glyphs) == len(PREFIX + PHONE), "UNSUPPORTED_PHONE_GLYPHS")
            spans.extend((block.start() + item.start(), block.start() + item.end()) for item in glyphs[len(PREFIX):])
            removed += 1
    if spans:
        for start, end in sorted(spans, reverse=True):
            raw = raw[:start] + raw[end:]
        form.set_data(raw)
    return True, removed


def process_pdf(source: bytes) -> bytes:
    require(source.startswith(b"%PDF-") and len(source) <= MAX_BYTES, "INVALID_PDF")
    reader = PdfReader(io.BytesIO(source))
    require(not reader.is_encrypted, "ENCRYPTED_PDF")
    require(0 < len(reader.pages) <= MAX_PAGES, "INVALID_PAGE_COUNT")
    require(not list(reader.attachments), "UNSUPPORTED_ATTACHMENTS")
    before_text = [page.extract_text() for page in reader.pages]

    writer = PdfWriter()
    writer.clone_document_from_reader(reader)
    removed = 0
    visited = {}

    def visit(resources, ancestors: set) -> tuple[bool, int]:
        known_layout = False
        count = 0
        for ref in resources.get("/XObject", {}).values():
            form = ref.get_object()
            if form.get("/Subtype") != "/Form":
                continue
            key = id(form)
            require(key not in ancestors, "CYCLIC_FORM")
            # Count each rendered reference, but modify a shared object only once.
            if key not in visited:
                known, hits = edit_form(form)
                nested = form.get("/Resources")
                if nested:
                    nested_known, nested_hits = visit(nested.get_object(), ancestors | {key})
                    known, hits = known or nested_known, hits + nested_hits
                visited[key] = (known, hits)
            known, hits = visited[key]
            known_layout, count = known_layout or known, count + hits
        return known_layout, count

    for page in writer.pages:
        require(not page.get("/Annots"), "UNSUPPORTED_ANNOTATIONS")
        resources = page.get("/Resources")
        require(bool(resources), "MISSING_RESOURCES")
        known, count = visit(resources.get_object(), set())
        require(known, "UNSUPPORTED_LABEL_LAYOUT")
        removed += count

    require(sum(text.count(PHONE) for text in before_text) == removed, "TARGET_OUTSIDE_SUPPORTED_PHONE_FIELD")
    if not removed:
        return source  # Already sanitized, or a different sender number: no changes.

    output = io.BytesIO()
    writer.write(output)  # Full rewrite: no incremental revision retaining old text.
    result = output.getvalue()
    require(len(result) <= MAX_BYTES, "OUTPUT_TOO_LARGE")
    after = PdfReader(io.BytesIO(result))
    require(len(after.pages) == len(reader.pages), "PAGE_COUNT_CHANGED")
    for index, page in enumerate(after.pages):
        require(page.extract_text() == before_text[index].replace(PHONE, ""), "TEXT_VALIDATION_FAILED")
        require(page.mediabox == reader.pages[index].mediabox and page.cropbox == reader.pages[index].cropbox and page.rotation == reader.pages[index].rotation, "PAGE_GEOMETRY_CHANGED")
    return result


def main() -> None:
    logging.getLogger("pypdf").setLevel(logging.CRITICAL)
    try:
        result = process_pdf(sys.stdin.buffer.read(MAX_BYTES + 1))
    except LabelError as error:
        print(f"NEXTSLS_DPD_LABEL_ERROR:{error}", file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Never include PDF data, addresses, paths or credentials in errors.
        print("NEXTSLS_DPD_LABEL_ERROR:INVALID_OR_UNSUPPORTED_PDF", file=sys.stderr)
        sys.exit(1)
    sys.stdout.buffer.write(result)


if __name__ == "__main__":
    main()
