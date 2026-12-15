"""Subset the Material Symbols font to just the icons the app uses (keeps the repo small).

    python scripts/subset_icons.py <material-symbols-outlined.woff2> <output.woff2> icon1 icon2 ...

Icons in this font are ligatures: the letters "dashboard" are substituted by one glyph.
We find each icon's ligature glyph via the GSUB table, keep only those glyphs plus the
letters needed to type the names, and turn off layout closure so other icons aren't pulled in.
"""
import subprocess, sys
from fontTools.ttLib import TTFont

src, dst, *icons = sys.argv[1:]
font = TTFont(src)
cmap = font.getBestCmap()
by_char = {chr(c): g for c, g in cmap.items()}
gsub = font["GSUB"].table
wanted, found = {}, {}
for name in icons:
    wanted[tuple(by_char[ch] for ch in name)] = name
for lookup in gsub.LookupList.Lookup:
    for st in lookup.SubTable:
        st = getattr(st, "ExtSubTable", st)
        for first, ligs in getattr(st, "ligatures", {}).items():
            for lig in ligs:
                seq = (first,) + tuple(lig.Component)
                if seq in wanted:
                    found[wanted[seq]] = lig.LigGlyph
missing = [i for i in icons if i not in found]
if missing:
    sys.exit(f"icons not found in font: {missing}")
letters = sorted({ch for name in icons for ch in name})
glyphs = sorted(set(found.values()) | {by_char[ch] for ch in letters} | {".notdef"})
subprocess.run(["pyftsubset", src, "--glyphs=" + ",".join(glyphs), "--no-layout-closure",
                "--layout-features=liga,rlig,calt", "--flavor=woff2", f"--output-file={dst}"], check=True)
print(f"{len(found)} icons -> {dst}")
