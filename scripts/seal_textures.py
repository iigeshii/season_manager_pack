"""Draws the five village seals' textures (placeholder art) into the resource pack.

Run from anywhere:  python scripts/seal_textures.py

Writes, in season_manager/season_resource_pack/textures/blocks/:
  seal_<name>.png       the top: a 16-frame animation, frames stacked
                        vertically (see textures/flipbook_textures.json)
  seal_<name>_side.png  the edge

Every seal has a glimmer running around its rim; each symbol has its own
animation (the sun's rays turn, a wave runs out along the snowflake, the
wheat flickers like embers, light rises through the pinecone, a shine
slides along the horn). The round shape matches the block model
(models/blocks/season_seal.geo.json): the corners outside rows/cols 1-14
and the cut corners are never drawn.
"""
import os, math
from PIL import Image

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "season_manager", "season_resource_pack", "textures", "blocks")
N = 16  # frames

def in_mask(x, y):
    if not (1 <= x <= 14 and 1 <= y <= 14): return False
    if y in (1, 2, 13, 14): return 3 <= x <= 12
    return True
def edge(x, y):
    return in_mask(x, y) and any(not in_mask(x+dx, y+dy) for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)))

def rgb(h): h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in (0,2,4))
def mix(a, b, t):
    t = max(0.0, min(1.0, t)); return tuple(round(a[i]+(b[i]-a[i])*t) for i in range(3))

# Rim pixels in order around the seal (clockwise from top-left), for the glimmer.
cx = cy = 7.5
RIM = sorted([(x, y) for y in range(16) for x in range(16) if edge(x, y)],
             key=lambda p: math.atan2(p[1]-cy, p[0]-cx))
WHITE = (255, 255, 255)

SEALS = {
 "hearth": dict(rim="#6e4218", face="#d4a03f", face2="#c48f34", glim="#ffe7a0",
   sym={"#":"#fff2b8","+":"#8a5a1c","o":"#5a3410"},
   art=["..#.#.#..", ".##.#.##.", ".##.#.##.", "..#+#+#..", "...+++...", "..ooooo..", "...+++...", "..+.+.+..", ".+..+..+."]),
 "sun": dict(rim="#a07c40", face="#e3cb8a", face2="#d6bb76", glim="#fff3a0",
   sym={"#":"#ffd83a","+":"#e09a1c","o":"#fff6c0"},
   art=["....+....", ".+..+..+.", "..+###+..", "..#ooo#..", "++#ooo#++", "..#ooo#..", "..+###+..", ".+..+..+.", "....+...."]),
 "frost": dict(rim="#3f6496", face="#94c2ea", face2="#86b4de", glim="#e8f8ff",
   sym={"#":"#d2ecff","+":"#b8dcf6","o":"#5f8cc4"},
   art=["....#....", ".#..#..#.", "..#+#+#..", "...###...", "#+##o##+#", "...###...", "..#+#+#..", ".#..#..#.", "....#...."]),
 "pines": dict(rim="#33200f", face="#6a4322", face2="#5e3a1d", glim="#ffc060",
   sym={"#":"#e08e1c","+":"#5f9a3a","o":"#3a2410"},
   art=["...+.+...", "....+....", "...###...", "..#o#o#..", "..o#o#o..", "..#o#o#..", "..o#o#o..", "...#o#...", "....#...."]),
 "herd": dict(rim="#7e331a", face="#c9652f", face2="#b95a29", glim="#ffe6c0",
   sym={"#":"#f2e0bc","+":"#c8aa80","o":"#5a2a12"},
   art=["......o..", ".....o#o.", ".....o#o.", "....o#+o.", "...o#+o..", "o.o##+o..", "o###++o..", "o#++oo...", ".ooo....."]),
}

def hash01(*v):
    h = 2166136261
    for n in v: h = ((h ^ (n & 0xffff)) * 16777619) & 0xffffffff
    return (h % 1000) / 1000

# Per-seal symbol animation: (name, frame, art row, art col, char, base colour) -> colour
def anim_symbol(name, k, r, c, ch, base, s):
    ph = k / N
    if name == "sun":
        if ch == "+":
            ortho = (r == 4 or c == 4)
            lit = 0.5 + 0.5 * math.cos(2*math.pi*ph) if ortho else 0.5 - 0.5 * math.cos(2*math.pi*ph)
            return mix(rgb(s["face"]), mix(base, rgb("#fff0a0"), lit), 0.65 + 0.35*lit)
        if ch in "#o":
            pulse = 0.5 + 0.5 * math.sin(2*math.pi*ph)
            return mix(base, WHITE, 0.55*pulse)
    if name == "frost":
        if ch in "#+":
            d = max(abs(r-4), abs(c-4))
            front = ph * 6 - 1
            lit = max(0.0, 1 - abs(d - front) / 1.3)
            return mix(base, WHITE, lit)
        if ch == "o":
            return mix(base, rgb("#cfe8ff"), 0.5 + 0.5*math.sin(2*math.pi*ph))
    if name == "hearth":
        if ch == "#":
            step = k // 2
            t = hash01(r, c, step)
            return mix(rgb("#ffd060"), rgb("#fff6c8"), t)
    if name == "pines":
        if ch == "#":
            front = 9 - ph * 10  # rises from the bottom row to the top
            lit = max(0.0, 1 - abs(r - front) / 1.6)
            return mix(base, rgb("#ffe08a"), lit)
        if ch == "+":
            return mix(base, rgb("#9ad46a"), 0.5 + 0.5*math.sin(2*math.pi*(ph + c/9)))
    if name == "herd":
        if ch in "#+":
            along = (c - r + 8) / 16  # 0 at the base (bottom left), 1 at the tip
            front = ph * 1.6 - 0.3
            lit = max(0.0, 1 - abs(along - front) / 0.12)
            return mix(base, WHITE, lit)
    return base

for name, s in SEALS.items():
    strip = Image.new("RGBA", (16, 16*N), (0,0,0,0))
    px = strip.load()
    head_step = len(RIM) / N
    for k in range(N):
        oy = 16*k
        head = k * head_step
        for y in range(16):
            for x in range(16):
                if not in_mask(x, y): continue
                if edge(x, y):
                    col = rgb(s["rim"])
                    i = RIM.index((x, y))
                    behind = (head - i) % len(RIM)
                    if behind < 5:  # bright head with a fading tail
                        col = mix(col, mix(rgb(s["glim"]), WHITE, 0.3 if behind < 1 else 0), 1 - behind/5)
                else:
                    col = rgb(s["face"] if (x+y) % 2 else s["face2"])
                    if name == "frost":  # ice sparkles winking on the surface
                        t = hash01(x, y)
                        if t < 0.06 and (k + int(t*1000)) % N in (0, 1):
                            col = mix(col, WHITE, 0.9 if (k + int(t*1000)) % N == 0 else 0.5)
                px[x, oy+y] = col + (255,)
        for r, row in enumerate(s["art"]):
            for c, ch in enumerate(row):
                if ch in s["sym"]:
                    px[3+c, oy+3+r] = anim_symbol(name, k, r, c, ch, rgb(s["sym"][ch]), s) + (255,)
    strip.save(f"{out}/seal_{name}.png")

    # The edge: rim colour, lighter along the top, darker along the bottom.
    side = Image.new("RGBA", (16, 16))
    sp = side.load()
    r, g, b = rgb(s["rim"])
    for x in range(16):
        sp[x, 0] = (min(255, r+40), min(255, g+40), min(255, b+40), 255)
        for y in range(1, 15):
            sp[x, y] = (r, g, b, 255) if (x+y) % 3 else (max(0, r-15), max(0, g-15), max(0, b-15), 255)
        sp[x, 15] = (max(0, r-35), max(0, g-35), max(0, b-35), 255)
    side.save(f"{out}/seal_{name}_side.png")

print(f"Wrote {len(SEALS)} seals to {os.path.normpath(out)}")
