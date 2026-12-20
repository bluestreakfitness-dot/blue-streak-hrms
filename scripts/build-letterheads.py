#!/usr/bin/env python3
"""Builds the offer-letter templates in src/letterheads/ from the branch letterheads Vishal shared.

Each template keeps the letterhead's header, footer, images and page setup, and has an empty body with a
single {{BODY}} paragraph that the app replaces with the letter. Usage:

    python3 scripts/build-letterheads.py /path/to/letterheads/folder

FIT7 Haridwar and Yamunanagar put their branding in the page body, so they are rebuilt from the
Saharanpur header and footer with their own branch name, address, managing firm and GST number.
"""
import re
import sys
import zipfile
from pathlib import Path

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/project-files/letterheads")
OUT = Path(__file__).resolve().parent.parent / "src" / "letterheads"

PLACEHOLDER = '<w:p><w:r><w:t>{{BODY}}</w:t></w:r></w:p>'


def build(src_name, out_code, replace=None):
    replace = replace or {}
    src = SRC / src_name
    dst = OUT / f"{out_code}.docx"
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == "word/document.xml":
                xml = data.decode("utf8")
                sect = re.findall(r"<w:sectPr\b.*?</w:sectPr>", xml, flags=re.S)[-1]
                body_start = xml.index("<w:body>") + len("<w:body>")
                body_end = xml.index("</w:body>")
                xml = xml[:body_start] + PLACEHOLDER + sect + xml[body_end:]
                data = xml.encode("utf8")
            elif item.filename.startswith("word/header") or item.filename.startswith("word/footer"):
                xml = data.decode("utf8")
                for (part, old), new in replace.items():
                    if item.filename.startswith(f"word/{part}"):
                        if old not in xml:
                            raise SystemExit(f"{out_code}: '{old}' not found in {item.filename}")
                        xml = xml.replace(old, new)
                data = xml.encode("utf8")
            elif item.filename == "docProps/core.xml":
                data = re.sub(rb"<dc:title>.*?</dc:title>", b"<dc:title>Offer letter</dc:title>", data)
            zout.writestr(item, data)
    print("built", dst.name)


OUT.mkdir(parents=True, exist_ok=True)
build("FIT7_Saharanpur.docx", "FIT7-SRE")
build("FIT7_Saharanpur.docx", "FIT7-HDW", {
    ("header", ">SAHARANPUR<"): ">HARIDWAR<",
    ("footer", "Plot No. 710 New Avas Vikas Saharanpur, Uttar Pradesh "): "Plot No. 770 Khanna Nagar, Haridwar, Uttarakhand ",
    ("footer", ">247001<"): ">249407<",
    ("footer", "09AASFB5882H1ZT"): "05AASFB5882H1Z1",
})
build("FIT7_Saharanpur.docx", "FIT7-YNR", {
    ("header", ">SAHARANPUR<"): ">YAMUNANAGAR<",
    ("footer", "Plot No. 710 New Avas Vikas Saharanpur, Uttar Pradesh "): "Plot No. 17-A Model Town, Yamunanagar, Haryana ",
    ("footer", ">247001<"): ">135001<",
    ("footer", "MANAGED BY: BLUE STREAK FITNESS"): "MANAGED BY: RAW FITNESS     ",
    ("footer", "09AASFB5882H1ZT"): "06AAYFR5944G1ZK",
})
for code in ("ICN-KNL", "ICN-DDN"):
    build("ICONIC_Karnal_Dehradun.docx", code, {
        ("footer", "Introduction Privilege — Terms &amp; Conditions"): "Offer of Employment",
    })
build("Eternity_Health_Studios.docx", "EHS")
build("Haridwar_Sports_Complex.docx", "HSC")
build("Roorkee_Sports_Complex_offer_sample.docx", "RSC")
