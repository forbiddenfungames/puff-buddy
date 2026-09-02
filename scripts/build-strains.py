#!/usr/bin/env python3
"""Build src/data/strains.json from data/cannabis.csv.

Source: the "Cannabis Strains" dataset (Kaggle: kingburrito666/cannabis-strains),
scraped from Leafly. 2,351 strains with type, rating, effects, flavors and a
description. We keep a compact subset so the app bundle stays small.
"""
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "cannabis.csv"
OUT = ROOT / "src" / "data" / "strains.json"

# Tokens that should be written in caps rather than title case.
CAPS = {
    "og", "cbd", "thc", "ak", "gg", "kc", "ny", "nyc", "bc", "bb", "la", "sfv",
    "uk", "usa", "gmo", "lsd", "atf", "tk", "mk", "dj", "xj", "ssh", "xxx",
}


def deslug(slug: str) -> str:
    """Turn a Leafly slug like 'Chemdawg-4-X-Alien-Og-Kush' into 'Chemdawg 4 × Alien OG Kush'."""
    parts = slug.split("-")
    out: list[str] = []
    i = 0
    while i < len(parts):
        p = parts[i]
        nxt = parts[i + 1] if i + 1 < len(parts) else None
        if p == "":
            # 'Northern-Lights--5' -> 'Northern Lights #5'
            if nxt and nxt.isdigit():
                out.append("#" + nxt)
                i += 2
                continue
            i += 1
            continue
        if p.lower() == "x" and 0 < i < len(parts) - 1:
            out.append("×")
            i += 1
            continue
        word = p.upper() if p.lower() in CAPS else p
        word = re.sub(r"^(\d+)St$", r"\1st", word)
        # Short letter prefix + number keeps its hyphen: 'Ak-47' -> 'AK-47', 'G-13'.
        if nxt and nxt.isdigit() and len(p) <= 2 and p.isalpha():
            out.append(f"{word.upper()}-{nxt}")
            i += 2
            continue
        out.append(word)
        i += 1
    return " ".join(out)


def split_list(raw: str) -> list[str]:
    items = [x.strip() for x in raw.split(",")]
    items = [x for x in items if x and x.lower() != "none"]
    # The source has one row where 'Dry Mouth' was split into two tokens.
    if items == ["Dry", "Mouth"]:
        items = ["Dry Mouth"]
    return items


def blurb(desc: str, limit: int = 200) -> str:
    desc = " ".join(desc.split())
    if not desc:
        return ""
    m = re.match(r"(.+?[.!?])(\s|$)", desc)
    first = m.group(1) if m else desc
    if len(first) > limit:
        first = first[: limit - 1].rstrip() + "…"
    return first


def main() -> None:
    seen: set[str] = set()
    strains = []
    with SRC.open(encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            name = deslug(row["Strain"].strip())
            if name.lower() in seen:
                continue
            seen.add(name.lower())
            try:
                rating = float(row["Rating"])
            except ValueError:
                rating = 0.0
            strains.append(
                {
                    "n": name,
                    "t": row["Type"].strip().lower(),
                    "r": rating,
                    "e": split_list(row["Effects"]),
                    "f": split_list(row["Flavor"]),
                    "d": blurb(row["Description"]),
                }
            )
    strains.sort(key=lambda s: s["n"].lower())
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(strains, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"wrote {len(strains)} strains -> {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
