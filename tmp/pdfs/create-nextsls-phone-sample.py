"""Local-only proof of concept for the inspected DPD test PDF; no API calls."""

from __future__ import annotations

import hashlib
import io
import json
import re
import statistics
import time
from pathlib import Path

import psutil
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "tmp/nextsls-dpd-local/results/DPD-15504437017500.pdf"
OUTPUT = ROOT / "output/pdf/DPD-15504437017500-phone-removed.pdf"
REPORT = ROOT / "tmp/pdfs/nextsls-phone-sample-report.json"
PHONE = "02073790344"
PREFIX = "Phone:"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def glyph_map(font) -> dict[int, str]:
    # This sample has a two-byte Identity-H font with array-form bfranges.
    # Stop rather than attempt an unsafe replacement on a different layout.
    assert font["/Encoding"] == "/Identity-H"
    cmap = font["/ToUnicode"].get_data()
    result = {}
    for match in re.finditer(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^]]*)\]", cmap):
        first, last = int(match[1], 16), int(match[2], 16)
        values = re.findall(rb"<([0-9A-Fa-f]+)>", match[3])
        assert len(values) == last - first + 1
        for offset, value in enumerate(values):
            result[first + offset] = bytes.fromhex(value.decode("ascii")).decode("utf-16-be")
    assert result
    return result


def remove_phone(source_bytes: bytes) -> tuple[bytes, dict]:
    writer = PdfWriter()
    writer.clone_document_from_reader(PdfReader(io.BytesIO(source_bytes)))
    assert len(writer.pages) == 1
    form = writer.pages[0]["/Resources"]["/XObject"]["/TPL0"]
    assert form["/Subtype"] == "/Form"
    mapping = glyph_map(form["/Resources"]["/Font"]["/F6"])
    original_stream = form.get_data()

    hits = []
    for block in re.finditer(rb"\bBT\b.*?\bET\b", original_stream, re.S):
        if not re.search(rb"/F6\s+[0-9.]+\s+Tf\b", block[0]):
            continue
        glyphs = list(re.finditer(rb"<([0-9A-Fa-f]{4})>\s*Tj\b", block[0]))
        text = "".join(mapping.get(int(item[1], 16), "\ufffd") for item in glyphs)
        if text == PREFIX + PHONE:
            assert len(glyphs) == len(PREFIX + PHONE)
            hits.append((block, glyphs))

    assert len(hits) == 1, "Expected exactly one matching Phone text block"
    block, glyphs = hits[0]
    # Remove the text-showing operators themselves, leaving all positioning,
    # the Phone: glyphs, fonts, paths, images and other streams untouched.
    remove_spans = [
        (block.start() + item.start(), block.start() + item.end())
        for item in glyphs[len(PREFIX):]
    ]
    modified_stream = original_stream
    for start, end in reversed(remove_spans):
        modified_stream = modified_stream[:start] + modified_stream[end:]
    form.set_data(modified_stream)
    output = io.BytesIO()
    writer.write(output)  # Complete new file, not an incremental PDF update.
    return output.getvalue(), {
        "removed_glyph_show_operators": len(remove_spans),
        "original_form_stream_bytes": len(original_stream),
        "modified_form_stream_bytes": len(modified_stream),
    }


def asset_hashes(reader: PdfReader) -> dict[str, str]:
    form = reader.pages[0]["/Resources"]["/XObject"]["/TPL0"]
    resources = form["/Resources"]
    result = {}
    for name, ref in resources["/XObject"].items():
        obj = ref.get_object()
        result[str(name)] = sha(obj.get_data())
        if obj.get("/Mask") and hasattr(obj["/Mask"], "get_data"):
            result[str(name) + "/Mask"] = sha(obj["/Mask"].get_data())
    font = resources["/Font"]["/F6"]
    result["font/ToUnicode"] = sha(font["/ToUnicode"].get_data())
    descriptor = font["/DescendantFonts"][0].get_object()["/FontDescriptor"]
    for key in ("/FontFile", "/FontFile2", "/FontFile3"):
        if key in descriptor:
            result["font" + key] = sha(descriptor[key].get_data())
    return result


def validate(source_bytes: bytes, output_bytes: bytes) -> dict:
    before = PdfReader(io.BytesIO(source_bytes))
    after = PdfReader(io.BytesIO(output_bytes))
    before_text = before.pages[0].extract_text()
    after_text = after.pages[0].extract_text()
    assert before_text.count(PHONE) == 1
    assert after_text == before_text.replace(PHONE, "")
    assert PREFIX in after_text and PHONE not in after_text
    assert len(before.pages) == len(after.pages) == 1
    for name in ("mediabox", "cropbox", "rotation"):
        assert getattr(before.pages[0], name) == getattr(after.pages[0], name)
    assert before.pages[0].get_contents().get_data() == after.pages[0].get_contents().get_data()
    assert asset_hashes(before) == asset_hashes(after)

    def form_ops(reader):
        form = reader.pages[0]["/Resources"]["/XObject"]["/TPL0"]
        return ContentStream(form, reader).operations

    old_ops, new_ops = form_ops(before), form_ops(after)
    # Every new operator must be an unchanged original operator, with exactly
    # 11 text-showing operators omitted. No image/path/positioning operator changes.
    old_index = new_index = 0
    omitted = []
    while old_index < len(old_ops):
        if new_index < len(new_ops) and old_ops[old_index] == new_ops[new_index]:
            new_index += 1
        else:
            omitted.append(old_ops[old_index])
        old_index += 1
    assert new_index == len(new_ops)
    assert len(omitted) == 11 and all(op == b"Tj" for _, op in omitted)
    return {
        "text_changed_only_by_removing_target_phone": True,
        "phone_prefix_preserved": True,
        "page_geometry_unchanged": True,
        "page_content_stream_unchanged": True,
        "all_other_form_operators_unchanged": True,
        "image_and_font_decoded_stream_sha256": asset_hashes(after),
        "source_bytes": len(source_bytes),
        "output_bytes": len(output_bytes),
        "source_sha256": sha(source_bytes),
        "output_sha256": sha(output_bytes),
    }


def main():
    source_bytes = SOURCE.read_bytes()
    source_hash = sha(source_bytes)
    output_bytes, edit = remove_phone(source_bytes)
    validation = validate(source_bytes, output_bytes)
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_bytes(output_bytes)
    assert sha(SOURCE.read_bytes()) == source_hash

    durations = []
    cpu_start = time.process_time()
    for _ in range(100):
        start = time.perf_counter()
        data, _ = remove_phone(source_bytes)
        text = PdfReader(io.BytesIO(data)).pages[0].extract_text()
        assert PHONE not in text and PREFIX in text
        durations.append((time.perf_counter() - start) * 1000)
    cpu_ms = (time.process_time() - cpu_start) * 1000
    report = {
        "source": str(SOURCE),
        "output": str(OUTPUT),
        "edit": edit,
        "validation": validation,
        "benchmark": {
            "runs": len(durations),
            "includes": "PDF parse, clone, text-operator removal, serialize, reopen, and text extraction check; excludes process startup, disk/network I/O, rendering and scanning",
            "median_wall_ms": statistics.median(durations),
            "p95_wall_ms": sorted(durations)[94],
            "mean_cpu_ms_per_document": cpu_ms / len(durations),
            "python_process_rss_after_runs_mib_not_incremental_per_document": psutil.Process().memory_info().rss / 1024 ** 2,
        },
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
