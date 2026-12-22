#!/usr/bin/env python3
"""Generate the placeholder SYP icons (public/icon/*.png) with Pillow.

The icon is deliberately generic (a loop of two arrows on a solid tile) so it
does not resemble any service's branding. Replace when the project has a logo.
"""
from pathlib import Path
import math

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public" / "icon"
BG = (76, 63, 196)      # indigo tile
FG = (255, 255, 255)
SIZES = [16, 32, 48, 96, 128]
BASE = 512


def draw_icon(size: int) -> Image.Image:
    s = BASE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    radius = int(s * 0.22)
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=radius, fill=BG)

    # Two arcs forming a loop, each with an arrowhead, like a sync symbol.
    cx = cy = s / 2
    r = s * 0.30
    w = int(s * 0.085)
    box = (cx - r, cy - r, cx + r, cy + r)
    d.arc(box, start=200, end=340, fill=FG, width=w)
    d.arc(box, start=20, end=160, fill=FG, width=w)

    def head(angle_deg: float, clockwise: bool) -> None:
        a = math.radians(angle_deg)
        tip = (cx + r * math.cos(a), cy + r * math.sin(a))
        # tangent direction
        t = (-math.sin(a), math.cos(a))
        if not clockwise:
            t = (-t[0], -t[1])
        n = (math.cos(a), math.sin(a))
        L = s * 0.13
        W = s * 0.11
        p1 = (tip[0] + t[0] * L, tip[1] + t[1] * L)
        p2 = (tip[0] + n[0] * W, tip[1] + n[1] * W)
        p3 = (tip[0] - n[0] * W, tip[1] - n[1] * W)
        d.polygon([p1, p2, p3], fill=FG)

    head(340, clockwise=True)
    head(160, clockwise=True)

    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        draw_icon(size).save(OUT / f"{size}.png")
    print(f"wrote {len(SIZES)} icons to {OUT}")


if __name__ == "__main__":
    main()
