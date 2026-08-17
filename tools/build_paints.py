#!/usr/bin/env python3
"""Validate researched paint-range JSON and write docs/data/paints.json.

Usage: python3 tools/build_paints.py <raw.json>
Input shape: {"ranges":[{"brand","series","source","colors":[{"code","name","hex"},...]}]}
Picks a mixing-base subset per common pigment roles by fuzzy name match.
"""
import json
import re
import sys
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# pigment roles for the recipe solver: role -> name patterns, first match per role wins
MIXER_ROLES = [
    ("white", r"titanium white|titan(ium)? buff|^white$"),
    ("black", r"oxide black|carbon black|mars black|ivory black|lamp black|^black$"),
    ("yellow", r"primary yellow|azo yellow (medium|light)|cadmium yellow medium|yellow medium|hansa yellow"),
    ("ochre", r"yellow ochre|yellow oxide"),
    ("red", r"naphthol red( medium)?|pyrrole red|cadmium red medium|vermilion"),
    ("magenta", r"primary magenta|quinacridone (magenta|rose)|permanent rose"),
    ("ultramarine", r"ultramarine( blue)?$|ultramarine deep"),
    ("cyan", r"primary cyan|phthalo blue|brilliant blue|cerulean"),
    ("green", r"phthalo green|permanent green deep|viridian"),
    ("sienna", r"burnt sienna"),
    ("umber", r"burnt umber"),
]

# finishes that cannot be colour-matched from a screen swatch
UNMATCHABLE = re.compile(r"pearl|reflex|silver|gold|copper|bronze|pewter|graphite|iridescent|fluorescent|neon", re.I)

def main(path):
    raw = json.load(open(path))
    out = {"ranges": [], "mixers": [], "note": ""}
    hexre = re.compile(r"^#[0-9a-f]{6}$")
    merged = {}   # (brand, series) -> range dict; first source wins on duplicate codes
    for rng in raw.get("ranges", []):
        key = (rng["brand"], rng.get("series", ""))
        dest = merged.setdefault(key, {"brand": rng["brand"], "series": rng.get("series", ""),
                                       "source": rng.get("source", ""), "colors": [], "_codes": set()})
        for c in rng.get("colors", []):
            h = str(c.get("hex", "")).strip().lower()
            if not h.startswith("#"):
                h = "#" + h
            name = str(c.get("name", "") or "").strip()
            code = str(c.get("code", "") or "").strip()
            if not hexre.match(h) or not name:
                continue
            if UNMATCHABLE.search(name):
                continue
            dedupe = code or name
            if dedupe in dest["_codes"]:
                continue
            dest["_codes"].add(dedupe)
            dest["colors"].append({"code": code, "name": name, "hex": h})

    for rng in merged.values():
        del rng["_codes"]
        uniq = {c["hex"] for c in rng["colors"]}
        if len(rng["colors"]) < 10 or len(uniq) < len(rng["colors"]) * 0.5:
            print(f"SKIP {rng['brand']}: {len(rng['colors'])} valid colours, {len(uniq)} unique — not credible")
            continue
        out["ranges"].append(rng)
        print(f"OK   {rng['brand']} {rng['series']}: {len(rng['colors'])} colours")

    # mixing bases: for each role, try its name patterns in priority order,
    # preferring earlier ranges (Amsterdam first = manufacturer-published values)
    for role, pat in MIXER_ROLES:
        hit = None
        for sub in pat.split("|"):
            rx = re.compile(sub, re.I)
            for rng in out["ranges"]:
                for c in rng["colors"]:
                    if c["code"] and rx.search(c["name"]):
                        hit = {"brand": rng["brand"], "code": c["code"], "_name": c["name"]}
                        break
                if hit:
                    break
            if hit:
                break
        if hit:
            out["mixers"].append({"brand": hit["brand"], "code": hit["code"]})
            print(f"  mixer {role:12s} -> {hit['brand']} {hit['code']} {hit['_name']}")
        else:
            print(f"  mixer {role:12s} -> (none found)")

    out["note"] = "; ".join(f"{r['brand']} {r['series']}: {r['source']}" for r in out["ranges"])
    dest = os.path.join(ROOT, "docs", "data", "paints.json")
    json.dump(out, open(dest, "w"), separators=(",", ":"))
    total = sum(len(r["colors"]) for r in out["ranges"])
    print(f"\nwrote {dest}: {len(out['ranges'])} ranges, {total} colours, {len(out['mixers'])} mixers")

if __name__ == "__main__":
    main(sys.argv[1])
