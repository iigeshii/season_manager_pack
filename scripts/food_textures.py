"""Cuts the village dishes' item icons out of the combined art.

Run from anywhere:  python scripts/food_textures.py

Reads images/village_dishes.png: the five dishes side by side on a
transparent background, in this order: Burger, Chili Powder, Stew, Sushi
Roll, Taco. Each is found by the transparent gaps between them, trimmed,
centred on a square, scaled down to 32x32 and given hard edges, then
written to season_manager/season_resource_pack/textures/items/<dish>.png.
To change the art, replace that image (same order) and re-run.

A dish can also have art of its own, in OVERRIDES (an image of just that
dish, on a transparent background); that's used instead of its piece of
the combined image. The Sushi Roll has one.
"""
import os
from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
art = os.path.join(here, "..", "images", "village_dishes.png")
out = os.path.join(here, "..", "season_manager", "season_resource_pack", "textures", "items")
NAMES = ["burger", "chili_powder", "stew", "sushi_roll", "taco"]
SIZE = 32  # 16 loses too much of the art's detail
SOLID = 128  # alpha above this counts as part of a dish when finding it
KEEP = 110  # after scaling, pixels at least this opaque are kept, fully opaque
OVERRIDES = {"sushi_roll": "sushi_roll.png"}  # in images/

image = Image.open(art).convert("RGBA")
alpha = image.getchannel("A")
width, height = image.size

# Columns with any solid pixel; runs of them are the dishes.
solid = [any(alpha.getpixel((x, y)) > SOLID for y in range(0, height, 2)) for x in range(width)]
spans, start = [], None
for x, on in enumerate(solid + [False]):
    if on and start is None:
        start = x
    if not on and start is not None:
        if x - start > 20:
            spans.append((start, x))
        start = None
assert len(spans) == len(NAMES), f"found {len(spans)} dishes, expected {len(NAMES)}"

def icon_from(piece):
    piece = piece.crop(piece.getchannel("A").point(lambda v: 255 if v > SOLID else 0).getbbox())
    side = int(max(piece.size) * 1.04)  # a little margin
    square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    square.paste(piece, ((side - piece.width) // 2, (side - piece.height) // 2))
    icon = square.resize((SIZE, SIZE), Image.BOX)
    pixels = icon.load()
    for y in range(SIZE):
        for x in range(SIZE):
            r, g, b, a = pixels[x, y]
            pixels[x, y] = (r, g, b, 255) if a >= KEEP else (0, 0, 0, 0)
    return icon

for name, (left, right) in zip(NAMES, spans):
    if name in OVERRIDES:
        piece = Image.open(os.path.join(here, "..", "images", OVERRIDES[name])).convert("RGBA")
    else:
        piece = image.crop((left, 0, right, height))
    icon_from(piece).save(os.path.join(out, name + ".png"))
    print("wrote", name, "(own art)" if name in OVERRIDES else "")
