"""Builds the app's Roboto Flex font files from the variable Roboto Flex font.

Usage (needs fontTools):
    python3 scripts/build-roboto-flex.py <path to RobotoFlex[...].ttf> [out dir]

The variable font is Google Fonts' ofl/robotoflex file, under the SIL Open
Font License 1.1 (see THIRD_PARTY_NOTICES.md). It makes:

- RobotoFlexTime.ttf: the run screen's time. Still variable in width (wdth
  25-151) and weight (wght 100-1000), so the time can narrow and thin as it
  runs out; only the digits and the colon, at the largest optical size.
- RobotoFlex<Size><Weight>.ttf: fixed instances for words and labels. React
  Native can't set a font's variation axes, so each weight the run screen uses
  is its own file, at an optical size near the size it's drawn at (a browser
  picks the optical size from the font size by itself).
"""

import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

# Every axis but these stays at its default.
FIXED_AXES = ["GRAD", "slnt", "XOPQ", "YOPQ", "XTRA", "YTUC", "YTLC", "YTAS", "YTDE", "YTFI"]

# Basic Latin, Latin-1, general punctuation (dashes, quotes, ellipsis), ×.
TEXT_UNICODES = list(range(0x20, 0x7F)) + list(range(0xA0, 0x100)) + list(range(0x2010, 0x2028)) + [0x2212]

# (file name, optical size, weight)
STATIC = [
    ("RobotoFlexText400", 16, 400),
    ("RobotoFlexText700", 16, 700),
    ("RobotoFlexText750", 16, 750),
    ("RobotoFlexText800", 16, 800),
    ("RobotoFlexText820", 16, 820),
    ("RobotoFlexText900", 16, 900),
    ("RobotoFlexDisplay700", 58, 700),
    ("RobotoFlexDisplay760", 58, 760),
]


def rename(font: TTFont, family: str) -> None:
    """One family per file, named like the file, so each loads as its own font."""
    name = font["name"]
    for record in list(name.names):
        if record.nameID in (16, 17, 21, 22, 25):
            name.removeNames(nameID=record.nameID)
    for name_id, value in ((1, family), (2, "Regular"), (3, family), (4, family), (6, family)):
        name.setName(value, name_id, 3, 1, 0x409)
        name.setName(value, name_id, 1, 0, 0)


def subset(font: TTFont, unicodes: list[int]) -> None:
    options = Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.hinting = False
    subsetter = Subsetter(options)
    # Subset before pinning axes: the instancer's output can't be subset again.
    subsetter.populate(unicodes=unicodes)
    subsetter.subset(font)


def main() -> None:
    source = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "assets" / "fonts"
    out.mkdir(parents=True, exist_ok=True)

    time = TTFont(source)
    subset(time, [ord(c) for c in "0123456789:"])
    time = instancer.instantiateVariableFont(time, {**{tag: None for tag in FIXED_AXES}, "opsz": 144})
    rename(time, "RobotoFlexTime")
    time.save(out / "RobotoFlexTime.ttf")

    for family, opsz, weight in STATIC:
        font = TTFont(source)
        subset(font, TEXT_UNICODES)
        font = instancer.instantiateVariableFont(
            font, {**{tag: None for tag in FIXED_AXES}, "opsz": opsz, "wdth": 100, "wght": weight}
        )
        rename(font, family)
        font["OS/2"].usWeightClass = 400  # each file is its own family's only (regular) face
        font.save(out / f"{family}.ttf")

    for path in sorted(out.glob("RobotoFlex*.ttf")):
        print(f"{path.name}: {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
