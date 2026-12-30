"""Synthetic fixtures only. No supplier requests, credentials or customer data."""

import io
import re
import subprocess
import sys
import unittest
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, ContentStream, DecodedStreamObject, DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from nextsls_dpd_label import LabelError, PHONE, process_pdf


def make_label(phone=PHONE, *, page_count=1, outside_phone=False, combined_glyphs=False, prefix="Phone:"):
    writer = PdfWriter()
    cmap = DecodedStreamObject()
    values = " ".join(f"<{number:04X}>" for number in range(32, 127))
    cmap.set_data(("/CIDInit /ProcSet findresource begin 12 dict begin begincmap\n"
                   "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n"
                   "/CMapName /Test def /CMapType 2 def\n"
                   "1 begincodespacerange <0000> <FFFF> endcodespacerange\n"
                   f"1 beginbfrange <0020> <007E> [{values}] endbfrange\n"
                   "endcmap CMapName currentdict /CMap defineresource pop end end").encode())
    descendant = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/CIDFontType2"),
        NameObject("/BaseFont"): NameObject("/Test"), NameObject("/DW"): NumberObject(600),
        NameObject("/CIDSystemInfo"): DictionaryObject({NameObject("/Registry"): TextStringObject("Adobe"), NameObject("/Ordering"): TextStringObject("Identity"), NameObject("/Supplement"): NumberObject(0)}),
    })
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type0"),
        NameObject("/BaseFont"): NameObject("/Test"), NameObject("/Encoding"): NameObject("/Identity-H"),
        NameObject("/ToUnicode"): writer._add_object(cmap),
        NameObject("/DescendantFonts"): ArrayObject([writer._add_object(descendant)]),
    })
    fonts = DictionaryObject({NameObject("/F6"): writer._add_object(font)})
    image = DecodedStreamObject()
    image.update({NameObject("/Type"): NameObject("/XObject"), NameObject("/Subtype"): NameObject("/Image"), NameObject("/Width"): NumberObject(8), NameObject("/Height"): NumberObject(1), NameObject("/ColorSpace"): NameObject("/DeviceGray"), NameObject("/BitsPerComponent"): NumberObject(8)})
    image.set_data(b"\x00\xff" * 4)
    image_ref = writer._add_object(image)

    def block(text, y):
        encoded = [f"<{ord(char):04X}> Tj" for char in text]
        shown = " 7 0 Td ".join(encoded)
        if combined_glyphs and text == prefix + phone:
            shown = "<" + "".join(f"{ord(char):04X}" for char in text) + "> Tj"
        return f"BT /F6 12 Tf 1 0 0 1 0 0 Tm 10 {y} Td {shown} ET\n"

    for _ in range(page_count):
        page = writer.add_blank_page(284, 284)
        form = DecodedStreamObject()
        form.update({NameObject("/Type"): NameObject("/XObject"), NameObject("/Subtype"): NameObject("/Form"), NameObject("/BBox"): ArrayObject([FloatObject(n) for n in (0, 0, 284, 284)]), NameObject("/Resources"): DictionaryObject({NameObject("/Font"): fonts, NameObject("/XObject"): DictionaryObject({NameObject("/Barcode"): image_ref})})})
        raw = block("Sender", 250) + block("Account:115851", 230) + block(prefix + phone, 210) + block("TRACK-123456789", 180)
        if outside_phone:
            raw += block(PHONE, 160)
        raw += "q 100 0 0 25 10 10 cm /Barcode Do Q\n"
        form.set_data(raw.encode())
        page[NameObject("/Resources")] = DictionaryObject({NameObject("/XObject"): DictionaryObject({NameObject("/TPL0"): writer._add_object(form)})})
        content = DecodedStreamObject()
        content.set_data(b"q /TPL0 Do Q\n")
        page[NameObject("/Contents")] = writer._add_object(content)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


class LabelTests(unittest.TestCase):
    def test_removes_only_digits_preserves_positions_images_and_other_operators(self):
        source = make_label()
        result = process_pdf(source)
        before, after = PdfReader(io.BytesIO(source)), PdfReader(io.BytesIO(result))
        self.assertEqual(after.pages[0].extract_text(), before.pages[0].extract_text().replace(PHONE, ""))
        self.assertIn("Phone:", after.pages[0].extract_text())
        self.assertEqual(before.pages[0].mediabox, after.pages[0].mediabox)
        self.assertEqual(before.pages[0].get_contents().get_data(), after.pages[0].get_contents().get_data())
        old_form = before.pages[0]["/Resources"]["/XObject"]["/TPL0"]
        new_form = after.pages[0]["/Resources"]["/XObject"]["/TPL0"]
        self.assertEqual(old_form["/Resources"]["/XObject"]["/Barcode"].get_data(), new_form["/Resources"]["/XObject"]["/Barcode"].get_data())
        old_ops = ContentStream(old_form, before).operations
        new_ops = ContentStream(new_form, after).operations
        self.assertEqual(len(old_ops) - len(new_ops), 11)
        self.assertEqual([item for item in old_ops if item[1] != b"Tj"], [item for item in new_ops if item[1] != b"Tj"])
        self.assertEqual(old_form["/Resources"]["/Font"]["/F6"]["/ToUnicode"].get_data(), new_form["/Resources"]["/Font"]["/F6"]["/ToUnicode"].get_data())

    def test_idempotent_and_other_phone_untouched(self):
        result = process_pdf(make_label())
        self.assertEqual(process_pdf(result), result)
        other = make_label("01234567890")
        self.assertEqual(process_pdf(other), other)

    def test_all_pages_processed(self):
        result = process_pdf(make_label(page_count=2))
        pages = PdfReader(io.BytesIO(result)).pages
        self.assertEqual(len(pages), 2)
        self.assertTrue(all(PHONE not in page.extract_text() and "Phone:" in page.extract_text() for page in pages))

    def test_unknown_layout_or_target_elsewhere_is_blocked(self):
        for source in (make_label(outside_phone=True), make_label(combined_glyphs=True), make_label(prefix="Tel:")):
            with self.subTest(source_size=len(source)), self.assertRaises(LabelError):
                process_pdf(source)
        blank = PdfWriter()
        blank.add_blank_page(284, 284)
        output = io.BytesIO()
        blank.write(output)
        with self.assertRaises(LabelError):
            process_pdf(output.getvalue())

    def test_failure_cli_has_no_pdf_on_stdout(self):
        script = Path(__file__).resolve().parents[1] / "scripts/nextsls_dpd_label.py"
        result = subprocess.run([sys.executable, str(script)], input=make_label(outside_phone=True), capture_output=True, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, b"")
        self.assertRegex(result.stderr.decode(), r"^NEXTSLS_DPD_LABEL_ERROR:[A-Z_]+\s*$")
        self.assertNotIn(PHONE.encode(), result.stderr)

    def test_invalid_input_blocked(self):
        with self.assertRaises(LabelError):
            process_pdf(b"not a PDF")


if __name__ == "__main__":
    if sys.argv[1:] == ["--fixture"]:
        sys.stdout.buffer.write(make_label())
    elif sys.argv[1:] == ["--text"]:
        sys.stdout.write("\n".join(page.extract_text() for page in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages))
    else:
        unittest.main()
