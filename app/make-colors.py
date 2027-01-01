"""Works out one map color per block from Mojang's sample pack: make-colors.py <bedrock-samples-full.zip>

Only the average colors are saved, never the textures. Needs Pillow.
"""
import io, json, re, sys, zipfile
from pathlib import Path
from PIL import Image

z = zipfile.ZipFile(sys.argv[1])
names = {n.split("resource_pack/", 1)[-1].lower(): n for n in z.namelist()}


def load(path):
    text = z.read(names[path]).decode("utf-8-sig")
    return json.loads(re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*|/\*.*?\*/', lambda m: m[1] or "", text, flags=re.S))


terrain = load("textures/terrain_texture.json")["texture_data"]
GRASS, LEAVES = (124, 178, 80), (92, 146, 48)
TINT = {n: GRASS for n in "grass grass_block short_grass tall_grass tallgrass double_plant fern large_fern bush".split()}
TINT |= {n: LEAVES for n in "leaves leaves2 oak_leaves jungle_leaves acacia_leaves dark_oak_leaves mangrove_leaves vine".split()}
TINT |= {"spruce_leaves": (97, 153, 97), "birch_leaves": (128, 167, 85), "waterlily": (32, 128, 48), "leaf_litter": (150, 105, 65)}
FIXED = {n: (56, 98, 190) for n in ("water", "flowing_water", "bubble_column")}
FIXED |= {n: (142, 96, 50) for n in ("chest", "trapped_chest")} | {"ender_chest": (40, 58, 60), "bed": (160, 40, 36), "lava": (212, 90, 18), "flowing_lava": (212, 90, 18)}
ALIASES = {"grass_block": "grass", "short_grass": "tallgrass", "tall_grass": "double_plant"}


def paths(key):
    entry = terrain.get(key, {}).get("textures", [])
    for t in entry if isinstance(entry, list) else [entry]:
        yield (t if isinstance(t, str) else t.get("path", "")).lower()


def average(path):
    file = next((names[path + e] for e in (".png", ".tga") if path + e in names), None)
    if not file:
        return None
    pixels = [p for p in Image.open(io.BytesIO(z.read(file))).convert("RGBA").getdata() if p[3] > 25]
    # Averaging squares keeps mixed textures from looking muddy.
    return tuple(round((sum(p[i] ** 2 for p in pixels) / len(pixels)) ** 0.5) for i in range(3)) if pixels else None


colors, missing = {}, []
blocks = load("blocks.json")
for name in [*blocks, *ALIASES]:
    entry = blocks.get(name) or blocks.get(ALIASES.get(name), {})
    if not isinstance(entry, dict):
        continue
    name = name.removeprefix("minecraft:")
    t = entry.get("textures")
    key = t if isinstance(t, str) else (t or {}).get("up") or (t or {}).get("side")
    color = FIXED.get(name) or next((c for c in map(average, paths(key)) if c), None)
    if not color:
        missing.append(name)
        continue
    if name in TINT and name not in FIXED:
        grey = sum(color) / 3 / 150
        color = tuple(min(255, round(c * grey)) for c in TINT[name])
    colors[name] = "%02x%02x%02x" % color

out = Path(__file__).parent / "BuildLibrary/Resources/colors.json"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(dict(sorted(colors.items())), indent=0) + "\n")
print(len(colors), "colors; none for:", " ".join(missing))
