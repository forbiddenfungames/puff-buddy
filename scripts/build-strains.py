#!/usr/bin/env python3
"""Bundle the curated Leafly CSV and the page slugs that differ from strain names."""
import csv
import json
import re
import string
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "cannabis.csv"
OUT = ROOT / "src" / "data"


def write_json(filename: str, data: object) -> None:
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (OUT / filename).write_text(text + "\n", encoding="utf-8")


def main() -> None:
    strains = []
    overrides = {}
    seen = set()
    with SRC.open(encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            name = row["Strain"].strip()
            slug = row["Slug"]
            rating = float(row["Rating"])
            if not name or name.lower() in seen:
                raise ValueError(f"Missing or duplicate strain name: {name!r}")
            seen.add(name.lower())
            if row["Type"] not in ("hybrid", "indica", "sativa") or not 0 <= rating <= 5:
                raise ValueError(f"Invalid type or rating for {name}")
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", slug):
                raise ValueError(f"Invalid Leafly slug for {name}")

            # Keep history links accurate without loading the entire picker catalog.
            if name.lower().replace(" ", "-") != slug:
                overrides[name.lower()] = slug
            strains.append({
                "n": name,
                "t": row["Type"],
                "r": rating,
                "e": row["Effects"].split(",") if row["Effects"] else [],
                "f": row["Flavor"].split(",") if row["Flavor"] else [],
                "d": row["Description"],
            })

    strains.sort(key=lambda s: s["n"].lower())
    OUT.mkdir(parents=True, exist_ok=True)
    effects = sorted({effect for strain in strains for effect in strain["e"]})
    types = ["hybrid", "indica", "sativa"]
    rows = [[s["n"], types.index(s["t"]), s["r"], *(effects.index(e) for e in s["e"])] for s in strains]
    write_json("strains.json", {"types": types, "effects": effects, "rows": rows})

    # A saved name can open its card without downloading the search index.
    # The first ASCII letter also groups punctuation variants of the same name.
    shards = {letter: [] for letter in [*string.ascii_lowercase, "other"]}
    for strain in strains:
        letter = re.search("[a-z]", unicodedata.normalize("NFKC", strain["n"]).lower())
        shards[letter[0] if letter else "other"].append(strain)
    (OUT / "strain-details").mkdir(exist_ok=True)
    for letter, shard in shards.items():
        write_json(f"strain-details/{letter}.json", shard)
    write_json("leafly-slugs.json", overrides)
    print(f"Wrote {len(strains)} strains and {len(overrides)} Leafly slug overrides")


if __name__ == "__main__":
    main()
