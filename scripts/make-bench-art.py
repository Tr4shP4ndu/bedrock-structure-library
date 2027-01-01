"""Draws the bench's model and textures. Run it again after changing the design: python3 scripts/make-bench-art.py"""
import json, math, os, random, struct, zlib

OUT = os.path.join(os.path.dirname(__file__), "../packs/bench/resource")
rng = random.Random(7)

def save(name, px):
    h, w = len(px), len(px[0])
    raw = b"".join(b"\0" + b"".join(bytes((*c, 255)) for c in row) for row in px)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    with open(f"{OUT}/textures/slib/{name}.png", "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))

def shade(c, d):
    return tuple(max(0, min(255, v + d)) for v in c)

def wood(base, seam):
    px = []
    for y in range(16):
        drift = 0
        row = []
        for x in range(16):
            drift = max(-10, min(10, drift + rng.choice((-4, 0, 0, 4))))
            row.append(shade(base, -34 if y % seam == seam - 1 else drift))
        px.append(row)
    return px

save("bench_wood", wood((122, 84, 52), 4))

MATERIALS = ("wood", "oak", "blueprint", "roll", "goods", "chest", "metal", "iron", "ember", "unlit", "core", "frost", "ice", "brick", "gem", "gold")

def plain(base, wobble=5):
    return [[shade(base, rng.choice((-wobble, 0, wobble))) for _ in range(16)] for _ in range(16)]

save("bench_oak", wood((178, 142, 86), 5))
save("bench_metal", plain((206, 210, 216), 8))
save("bench_iron", plain((66, 68, 76), 6))

# The blueprint: a floor plan in light blue, with a front view of the house below it.
BLUE, GRID, LINE, FRAME = (30, 78, 184), (44, 98, 208), (190, 226, 255), (96, 164, 246)
sheet = [[GRID if x % 4 == 0 or y % 4 == 0 else shade(BLUE, rng.choice((-4, 0, 4))) for x in range(32)] for y in range(32)]
def line(x0, y0, x1, y1, c=LINE):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            sheet[y][x] = c
for x0, y0, x1, y1 in ((1, 1, 30, 1), (1, 30, 30, 30), (1, 1, 1, 30), (30, 1, 30, 30)):
    line(x0, y0, x1, y1, FRAME)
for x0, y0, x1, y1 in ((5, 4, 26, 4), (5, 4, 5, 14), (26, 4, 26, 14), (5, 14, 12, 14), (16, 14, 26, 14), (15, 4, 15, 8), (15, 11, 15, 14), (19, 9, 26, 9)):  # walls, with gaps for doors
    line(x0, y0, x1, y1)
for i in range(6):  # roof
    line(15 - i, 17 + i, 15 - i, 17 + i); line(16 + i, 17 + i, 16 + i, 17 + i)
for x0, y0, x1, y1 in ((9, 23, 22, 23), (10, 23, 10, 28), (21, 23, 21, 28), (10, 28, 21, 28), (14, 25, 14, 28), (17, 25, 17, 28), (14, 25, 17, 25)):
    line(x0, y0, x1, y1)
line(5, 20, 5, 28, FRAME); line(4, 20, 6, 20, FRAME); line(4, 28, 6, 28, FRAME)  # a measuring line
save("bench_blueprint", sheet)
save("bench_roll", [[shade((52, 112, 220), (18 if y % 5 == 2 else 0) + rng.choice((-5, 0, 5))) for _ in range(16)] for y in range(16)])

# What shows in the open crate when something is inside.
save("bench_goods", [[shade((134, 134, 134) if (x // 4 + y // 4) % 2 else (176, 134, 80), rng.choice((-14, -6, 0, 8)) - (30 if x % 4 == 3 or y % 4 == 3 else 0)) for x in range(16)] for y in range(16)])
chest = wood((172, 118, 50), 5)
for i in range(16):
    for a, b in ((0, i), (15, i), (i, 0), (i, 15)):
        chest[a][b] = shade((70, 46, 24), rng.choice((-6, 0, 6)))
save("bench_chest", chest)

# The torch on the lever: a white-hot core, and the red glow around it with a brighter rim.
save("bench_core", [[(255, 252, 220) if y > 9 or x > 11 else (255, 206, 60) for x in range(16)] for y in range(16)])
def glow(middle, rim):
    return [[rim if min(x, y, 15 - x, 15 - y) < 2 else shade(middle, rng.choice((-6, 0, 6))) for x in range(16)] for y in range(16)]
save("bench_unlit", glow((226, 22, 12), (255, 74, 58)))
save("bench_ember", glow((255, 62, 24), (255, 150, 104)))
# The same for the tools, in blue.
save("bench_ice", [[(240, 252, 255) if y > 9 or x > 11 else (120, 214, 255) for x in range(16)] for y in range(16)])
save("bench_frost", glow((20, 92, 236), (92, 178, 255)))
save("bench_brick", [[(92, 48, 40) if y % 4 == 3 or (x + (y // 4 % 2) * 4) % 8 == 7 else shade((168, 84, 66), rng.choice((-8, 0, 8))) for x in range(16)] for y in range(16)])
save("bench_gem", plain((82, 214, 204), 16))
save("bench_gold", plain((244, 196, 62), 14))

def cube(origin, size, material):
    """One texture pixel per model pixel, taken from the middle of the texture."""
    w, h, d = size
    dims = {"north": (w, h), "south": (w, h), "east": (d, h), "west": (d, h), "up": (w, d), "down": (w, d)}
    uv = {}
    for face, (a, b) in dims.items():
        m = material
        a, b = min(16, max(1, a)), min(16, max(1, b))
        if m in ("chest", "core", "ember", "unlit", "ice", "frost") or m == "blueprint" and face == "up":
            uv[face] = {"uv": [0, 0], "uv_size": [16, 16], "material_instance": m}
        else:
            uv[face] = {"uv": [(16 - a) // 2, (16 - b) // 2], "uv_size": [a, b], "material_instance": m}
    return {"origin": origin, "size": size, "uv": uv}

def part(at, size, material, **more):
    """Like cube, but `at` is counted from the block's corner as seen in the game, where models have x mirrored. The front is z = 0."""
    x, y, z = at
    return {**cube([8 - x - size[0], y, z - 8], size, material), **more}

# Keep these in step with packs/bench/behavior/scripts/parts.js, which works out what was tapped.
# A drafting table: a slanted top with a blueprint, a torch lever on one side, the tools on the other, and the storage crate below.
SLANT = {"pivot": [0, 12, 0], "rotation": [22.5, 0, 0]}
desk = [part([x, y, z], size, "iron") for x in (1.4, 13) for y, z, size in ((0, 1.5, [1.6, 1, 13]), (1, 7, [1.6, 10, 2]))] + [
    part([3, 8.2, 7.4], [10, 1.2, 1.2], "iron"),
    part([1.2, 10.6, 3], [2, 0.8, 10], "wood", **SLANT), part([12.8, 10.6, 3], [2, 0.8, 10], "wood", **SLANT),
    part([0, 11.4, 1], [16, 1.2, 14], "oak", **SLANT),
    part([0.4, 12.6, 1.1], [15.2, 0.5, 0.7], "wood", **SLANT),
]
book = [
    part([3.5, 12.6, 2.1], [9, 0.2, 10.4], "blueprint", **SLANT),
    part([3.2, 12.6, 12.5], [9.6, 1.4, 1.4], "roll", **SLANT),
    part([3.7, 12.8, 2.3], [1, 0.5, 1], "metal", **SLANT), part([11.3, 12.8, 2.3], [1, 0.5, 1], "metal", **SLANT),  # weights
]
def drawer(z):
    """An open drawer with a low front, so people nearby can see what is in it."""
    return [
        part([3.6, 0.5, z], [8.8, 4, 0.8], "chest"), part([7, 2, z - 0.6], [2, 1, 0.6], "metal"),
        part([3.6, 0.5, z + 9.2], [8.8, 5.5, 0.8], "chest"),
        part([3.6, 0.5, z + 0.8], [0.8, 4.8, 8.4], "wood"), part([11.6, 0.5, z + 0.8], [0.8, 4.8, 8.4], "wood"),
        part([4.4, 0.5, z + 0.8], [7.2, 0.6, 8.4], "oak"),
    ]
def stuff(z):
    """What is in the drawer: a few things, then half full, then a heap. Each step adds to the one before."""
    put = lambda x, y, dz, size, material: part([x, y, z + dz], size, material)
    return [
        [put(4.9, 1.1, 1.6, [2.6, 2.6, 2.6], "goods"), put(8.6, 1.1, 5.6, [2.4, 2.4, 2.4], "oak"), put(9, 1.1, 1.8, [1.6, 1.6, 1.6], "gem")],
        [put(4.6, 1.1, 5, [3.4, 3.2, 3.6], "brick"), put(8, 1.1, 3.2, [2.2, 2.8, 2.2], "gold"), put(7.7, 1.1, 1, [1.2, 2.2, 1.6], "wood"), put(8.4, 3.5, 5.8, [2.2, 1.6, 2.2], "goods")],
        [put(4.5, 1.1, 0.9, [7, 3.6, 8.2], "goods"), put(4.8, 4.7, 1.2, [2.6, 2, 2.6], "oak"), put(8.2, 4.7, 1.6, [2.4, 1.7, 2.4], "brick"), put(5.4, 4.7, 5, [2.8, 2.2, 2.8], "gold"), put(9, 4.7, 5.2, [2, 1.6, 2], "gem")],
    ]
drawers = {"drawer_closed": drawer(2.5), "drawer_open": drawer(-4.5)}
for name, z in (("closed", 2.5), ("open", -4.5)):
    drawers.update({f"stuff{i + 1}_{name}": cubes for i, cubes in enumerate(stuff(z))})
desk += [part([x, 0, 3], [0.8, 0.6, 9.5], "iron") for x in (3.2, 12)]  # rails

def shell(corner, n, material, **more):
    """A glow: a box seen from the inside. Each side shows only its inner face, so the near ones never hide what is in it."""
    x, y, z = corner
    out = []
    for at, size, face in (([x, y, z], [n, n, 0], "south"), ([x, y, z + n], [n, n, 0], "north"), ([x, y, z], [0, n, n], "east"),
                           ([x + n, y, z], [0, n, n], "west"), ([x, y, z], [n, 0, n], "up"), ([x, y + n, z], [n, 0, n], "down")):
        side = part(at, size, material, **more)
        out.append({**side, "uv": {face: side["uv"][face]}})
    return out
lever_base = [part([0.3, 11.6, 5.8], [2.6, 2.2, 4.4], "iron"), part([0.8, 13.8, 6.6], [1.6, 0.3, 2.8], "metal")]
def lever(tilt, tip):
    turn = {"pivot": [8 - 1.6, 13, 0], "rotation": [tilt, 0, 0]}
    return [part([1, 13, 7.4], [1.2, 4.4, 1.2], "wood", **turn), part([0.8, 16.6, 7.2], [1.6, 1.8, 1.6], "core", **turn)] + shell([-0.1, 15.8, 6.3], 3.4, tip, **turn)
tools = [
    part([13.1, 11.4, 4.6], [2.6, 2.4, 6.8], "iron"),
    part([14, 13.8, 9.2], [0.8, 3, 0.8], "wood"), part([13.7, 16.6, 8.9], [1.4, 1.4, 1.4], "ice"), *shell([13, 15.9, 8.2], 2.8, "frost"),  # wand
    part([14, 13.8, 5.8], [0.8, 1.2, 0.8], "wood"), part([13.4, 15, 5.8], [2, 2, 0.8], "ice"), *shell([13, 14.6, 4.8], 2.8, "frost"),  # scanner
]

geo = {
    "format_version": "1.12.0",
    "minecraft:geometry": [{
        "description": {"identifier": "geometry.slib.bench", "texture_width": 16, "texture_height": 16,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": [
            {"name": name, "pivot": [0, 0, 0], "cubes": cubes} for name, cubes in {
                "desk": desk, **drawers, "book": book,
                "lever": lever_base, "lever_off": lever(-18, "unlit"), "lever_on": lever(18, "ember"), "tools": tools}.items()
        ],
    }],
}
with open(f"{OUT}/models/blocks/slib_bench.geo.json", "w") as f:
    json.dump(geo, f, indent=1)
with open(f"{OUT}/textures/terrain_texture.json", "w") as f:
    json.dump({"resource_pack_name": "slib", "texture_name": "atlas.terrain", "texture_data": {
        f"slib_bench_{n}": {"textures": f"textures/slib/bench_{n}"} for n in MATERIALS}}, f, indent=2)

# The block's looks: every mix of how full the drawer is, open or closed, and lever on or off, turned to face the player.
def looks(amount, opened, on):
    where, elsewhere = ("open", "closed") if opened else ("closed", "open")
    shown = {f"drawer_{where}": True, f"drawer_{elsewhere}": False, "lever_on": on, "lever_off": not on}
    for i in (1, 2, 3):
        shown.update({f"stuff{i}_{where}": i <= amount, f"stuff{i}_{elsewhere}": False})
    return {"identifier": "geometry.slib.bench", "bone_visibility": shown}

BLOCK = os.path.join(os.path.dirname(__file__), "../packs/bench/behavior/blocks/bench.json")
with open(BLOCK) as f:
    block = json.load(f)
about = block["minecraft:block"]
about["description"]["states"] = {"slib:amount": [0, 1, 2, 3], "slib:open": [False, True], "slib:lever": [False, True]}
about["description"]["traits"] = {"minecraft:placement_direction": {"enabled_states": ["minecraft:cardinal_direction"], "y_rotation_offset": 180}}
instance = lambda n: {"texture": f"slib_bench_{n}", "render_method": "opaque", **({"face_dimming": False} if n in ("ember", "unlit", "core", "ice", "frost") else {})}
about["components"]["minecraft:geometry"] = looks(0, False, False)
about["components"]["minecraft:material_instances"] = {"*": instance("wood"), **{n: instance(n) for n in MATERIALS}}
about["components"]["minecraft:tick"] = {"interval_range": [10, 10], "looping": True}
is_ = lambda name, value: ("" if value else "!") + f"q.block_state('slib:{name}')"
about["permutations"] = [
    {"condition": f"q.block_state('minecraft:cardinal_direction') == '{d}'", "components": {"minecraft:transformation": {"rotation": [0, turn, 0]}}}
    for d, turn in (("north", 0), ("west", 90), ("south", 180), ("east", -90))
] + [
    {"condition": " && ".join((f"q.block_state('slib:amount') == {f}", is_("open", o), is_("lever", l))),
     "components": {"minecraft:geometry": looks(f, o, l), "minecraft:light_emission": 11 if l else 9 if f else 4}}
    for f in range(4) for o in (False, True) for l in (False, True)]
with open(BLOCK, "w") as f:
    json.dump(block, f, indent=2)
    f.write("\n")

# ---- Blueprint Wand and its gizmo ----

COLORS = [(235, 64, 52), (88, 201, 70), (66, 120, 245), (250, 204, 50), (245, 248, 255), (208, 84, 226)]  # x, y, z, turn, free, mirror
save("gizmo", [[COLORS[min(5, x // 3)] for x in range(16)] for _ in range(16)])

def handle(name, cubes):
    """Positions are in blocks. Entity models have x mirrored."""
    u = COLORS_AT[name]
    faces = {f: {"uv": [u, 1], "uv_size": [0.5, 0.5]} for f in ("north", "south", "east", "west", "up", "down")}
    out = []
    for (x, y, z), (w, h, d) in cubes:
        out.append({"origin": [-(x + w) * 16, y * 16, z * 16], "size": [w * 16, h * 16, d * 16], "uv": faces})
    return out

COLORS_AT = {"x": 1, "y": 4, "z": 7, "turn": 10, "free": 13, "mirror": 15}
T, P = 0.06, 0.18  # half-thickness of shafts and tips
parts = {
    "x": [((0.5, -T, -T), (1.6, 2 * T, 2 * T)), ((2.1, -P, -P), (0.36, 2 * P, 2 * P))],
    "y": [((-T, 0.5, -T), (2 * T, 1.6, 2 * T)), ((-P, 2.1, -P), (2 * P, 0.36, 2 * P))],
    "z": [((-T, -T, 0.5), (2 * T, 2 * T, 1.6)), ((-P, -P, 2.1), (2 * P, 2 * P, 0.36))],
    # Rotate and mirror sit above the green arrow, where no other handle can line up with them.
    "turn": [((-0.4, 3.12, -0.4), (0.8, 0.16, 0.16)), ((-0.4, 3.12, 0.24), (0.8, 0.16, 0.16)),
             ((-0.4, 3.12, -0.24), (0.16, 0.16, 0.48)), ((0.24, 3.12, -0.24), (0.16, 0.16, 0.48)),
             ((0.32, 3.0, -0.12), (0.24, 0.4, 0.24)), ((-0.56, 3.0, -0.12), (0.24, 0.4, 0.24))],
    # Two halves on either side of a thin divider, readable from every side.
    "mirror": [((-0.4, 3.9, -0.4), (0.26, 0.4, 0.26)), ((0.14, 3.9, -0.4), (0.26, 0.4, 0.26)),
               ((-0.4, 3.9, 0.14), (0.26, 0.4, 0.26)), ((0.14, 3.9, 0.14), (0.26, 0.4, 0.26)),
               ((-0.04, 3.75, -0.04), (0.08, 0.7, 0.08))],
    "free": [((-0.24, -0.24, -0.24), (0.48, 0.48, 0.48))],
}
pivots = {"turn": [0, 3.2 * 16, 0], "mirror": [0, 4.1 * 16, 0]}
bones = [{"name": "all", "pivot": [0, 0, 0]}] + [
    {"name": n, "parent": "all", "pivot": pivots.get(n, [0, 0, 0]), "cubes": handle(n, c)} for n, c in parts.items()]
with open(f"{OUT}/models/entity/slib_gizmo.geo.json", "w") as f:
    json.dump({"format_version": "1.12.0", "minecraft:geometry": [{
        "description": {"identifier": "geometry.slib.gizmo", "texture_width": 16, "texture_height": 16,
                        "visible_bounds_width": 8, "visible_bounds_height": 12, "visible_bounds_offset": [0, 0, 0]},
        "bones": bones}]}, f, indent=1)

def save_icon(name, rows, colors):
    px = [[(*colors[c], 255) if c in colors else (0, 0, 0, 0) for c in row.ljust(16, ".")] for row in rows]
    raw = b"".join(b"\0" + b"".join(bytes(c) for c in row) for row in px)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    with open(f"{OUT}/textures/slib/{name}.png", "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))

# The tools as items look like the ones on the table: a white-hot core in a blue glow with a bright rim.
GLOW = {"R": (92, 178, 255), "F": (20, 92, 236), "f": (38, 120, 250), "I": (120, 214, 255), "W": (240, 252, 255), "K": (74, 48, 28), "S": (150, 106, 62)}
save_icon("wand", [
    ".......RRRRRRRR.", ".......RFFFFFFR.", ".......RFffffFR.", ".......RFfIIWFR.", ".......RFfIWWFR.", ".......RFfWWWFR.",
    ".......RFFFFFFR.", "......KRRRRRRRR.", ".....KSK........", "....KSK.........", "...KSK..........", "..KSK...........",
    ".KSK............", ".KK.............", "................", "................",
], GLOW)
save_icon("scanner", [
    "...RRRRRRRRRR...", "...RFFFFFFFFR...", "...RFffffffFR...", "...RFfIIIIfFR...", "...RFfIWWIfFR...", "...RFfIWWWfFR...",
    "...RFfIWWWfFR...", "...RFffffffFR...", "...RFFFFFFFFR...", "...RRRRRRRRRR...", "......KSSK......", "......KSSK......",
    "......KSSK......", "......KSSK......", "......KKKK......", "................",
], GLOW)

# The little fella's camera: a violet one with a glowing lens, and a yellow button like its helmet.
save_icon("camera", [
    "................", "................", "...YYY...RRRR...", "...YYY..RFFFFR..", ".RRRRRRRRRRRRRR.", ".RFFFFFFFFFFFFR.", ".RFFFFRRRRFFIFR.", ".RFFFRffffRFFFR.",
    ".RFFRffIIffRFFR.", ".RFFRfIWWIfRFFR.", ".RFFRfIWWWfRFFR.", ".RFFRffWWffRFFR.", ".RFFFRffffRFFFR.", ".RRRRRRRRRRRRRR.", "................", "................",
], {"R": (226, 176, 255), "F": (112, 44, 214), "f": (38, 120, 250), "I": (120, 214, 255), "W": (240, 252, 255), "Y": (250, 200, 50)})
# The button that leaves the camera: an open door with an arrow.
save_icon("leave", [
    "................", ".RRRRRRRRR......", ".RFFFFFFFR......", ".RFffffFFR......", ".RFffffFFR..Y...", ".RFffffFFR..YY..", ".RFffffYYYYYYYY.", ".RFfffWYYYYYYYYY",
    ".RFffffYYYYYYYY.", ".RFffffFFR..YY..", ".RFffffFFR..Y...", ".RFffffFFR......", ".RFFFFFFFR......", ".RRRRRRRRR......", "................", "................",
], {"R": (255, 150, 130), "F": (200, 40, 36), "f": (236, 74, 62), "W": (255, 240, 220), "Y": (250, 200, 50)})
# The little fella's egg: its face under the helmet, in the same glowing style.
save_icon("helper_egg", [
    "................", "......HHHH......", "....HHYYYYHH....", "...HYYYYYYYYH...", "...HYYYWWYYYH...", "..OOOOOIIOOOOO..",
    "..RWWWWWWWWWWR..", "..RWDDWWWWDDWR..", "..RWDDWWWWDDWR..", "..RWCCWWWWCCWR..", "..RWWWWWWWWWWR..", "..RPWWPWWPWWPR..",
    "...RPPWPPWPPR...", "....RSPPPPSR....", ".....RRRRRR.....", "................",
], {"H": (222, 158, 24), "Y": (250, 200, 50), "O": (196, 130, 14), "W": (252, 255, 255), "I": (120, 214, 255), "R": (92, 178, 255), "D": (40, 120, 180), "C": (110, 226, 242),
    "P": (206, 240, 250), "S": (150, 214, 240)})

save_icon("spark", [
    "................", ".......O........", ".......O........", ".......M........", "......OMO.......", "......MWM.......", ".....OMWMO......",
    ".OOMMMWWWMMMOO..", "......MWMO......", ".....OMWMO......", "......MWM.......", "......OMO.......", ".......M........", ".......O........", ".......O........",
    "................",
], {"W": (255, 255, 255), "M": (200, 200, 200), "O": (110, 110, 110)})

save_icon("icon_lever", [
    "................", "..........RRR...", ".........RREER..", ".........REEER..", ".........RRERR..", "........KSRRR...", ".......KSK......",
    "......KSK.......", ".....KSK........", "....KSK.........", "..GGGGGGGGG.....", ".GHHHHHHHHHG....", ".GHHHHHHHHHG....", ".GGGGGGGGGGG....", "................", "................",
], {"R": (170, 34, 22), "E": (255, 110, 70), "K": (74, 48, 28), "S": (150, 106, 62), "G": (74, 74, 78), "H": (128, 128, 134)})

save_icon("icon_book", [
    "................", "................", ".CCCCCCCCCCCCCC.", ".CPPPPPCCPPPPPC.", ".CPLLLPPPPLLLPC.", ".CPPPPPPPPPPPPC.", ".CPLLLPPPPLLLPC.",
    ".CPPPPPPPPPPPPC.", ".CPPBPPPPPPBPPC.", ".CPBBBPPPPBBBPC.", ".CPBPBPPPPBPBPC.", ".CPPPPPCCPPPPPC.", ".CCCCCCCCCCCCCC.", "................", "................", "................",
], {"C": (134, 44, 40), "P": (236, 224, 192), "L": (140, 122, 100), "B": (54, 96, 186)})

save_icon("icon_box", [
    "................", "..KKKKKKKKKKKK..", ".KWWWWWWWWWWWWK.", ".KWWWWWWWWWWWWK.", ".KWWWWWWWWWWWWK.", ".KKKKKKGGKKKKKK.", ".KOOOOOGGOOOOOK.",
    ".KOOOOOGGOOOOOK.", ".KKKKKKKKKKKKKK.", ".KOOOOOOOOOOOOK.", ".KOOOOOOOOOOOOK.", ".KKKKKKKKKKKKKK.", ".KOOOOOOOOOOOOK.", ".KKKKKKKKKKKKKK.", "................", "................",
], {"K": (74, 48, 28), "W": (122, 84, 52), "O": (176, 128, 76), "G": (198, 202, 208)})

# ---- Screens: the open book and the storage chest (see packs/bench/resource/ui) ----

def panel(w, h, fill):
    return [[(*fill, 255)] * w for _ in range(h)]

def rect(px, x, y, w, h, c):
    for j in range(y, y + h):
        for i in range(x, x + w):
            px[j][i] = (*c, 255)

def frame(px, x, y, w, h, light, dark):
    rect(px, x, y, w, 1, light); rect(px, x, y, 1, h, light)
    rect(px, x, y + h - 1, w, 1, dark); rect(px, x + w - 1, y, 1, h, dark)

def save_rgba(name, px):
    w, h = len(px[0]), len(px)
    raw = b"".join(b"\0" + b"".join(bytes(c) for c in row) for row in px)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    with open(f"{OUT}/textures/slib/{name}.png", "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))

PAPER = (238, 226, 196)
book_px = panel(340, 204, (104, 32, 30))
frame(book_px, 0, 0, 340, 204, (150, 58, 50), (62, 16, 18))
frame(book_px, 2, 2, 336, 200, (84, 24, 24), (134, 46, 42))
for side in (0, 1):
    x0 = 7 + side * 163
    for edge in range(3):  # the pages underneath
        rect(book_px, x0 - (2 - edge if side == 0 else 0), 7 + edge, 163 + (2 - edge), 192 - edge, shade(PAPER, -40 + edge * 14))
    for y in range(9, 196):
        for x in range(163):
            to_spine = 162 - x if side == 0 else x
            book_px[y][x0 + x] = (*shade(PAPER, rng.choice((-3, 0, 0, 3)) - max(0, 14 - to_spine) * 5), 255)
for x, y in ((13, 14), (322, 14), (13, 185), (322, 185)):  # corner ornaments
    for i in range(5):
        rect(book_px, x + (i if x < 100 else 4 - i), y if y < 100 else y + 4, 1, 1, (176, 146, 96)); rect(book_px, x if x < 100 else x + 4, y + (i if y < 100 else 4 - i), 1, 1, (176, 146, 96))
save_rgba("ui_book", book_px)

box_px = panel(330, 208, (120, 78, 38))
for y in range(208):
    for x in range(330):
        box_px[y][x] = (*shade((140, 94, 46), rng.choice((-5, 0, 5)) - (30 if y % 26 == 25 else 0)), 255)
for t in range(5):
    frame(box_px, t, t, 330 - 2 * t, 208 - 2 * t, shade((84, 54, 28), 24 - t * 6), shade((60, 38, 20), -t * 3))
for x in (1, 322):
    for y in (1, 200):
        rect(box_px, x, y, 7, 7, (178, 182, 190)); frame(box_px, x, y, 7, 7, (226, 230, 236), (110, 114, 122))
rect(box_px, 13, 44, 304, 136, (74, 48, 26))
save_rgba("ui_box", box_px)

def tile(name, w, h, fill, light, dark):
    px = panel(w, h, fill)
    frame(px, 0, 0, w, h, light, dark)
    save_rgba(name, px)

tile("ui_slot", 150, 22, (139, 139, 139), (55, 55, 55), (255, 255, 255))
tile("ui_slot_hover", 150, 22, (178, 186, 206), (90, 110, 160), (255, 255, 255))
tile("ui_button", 142, 20, (196, 160, 104), (232, 204, 150), (120, 88, 48))
tile("ui_button_hover", 142, 20, (226, 194, 132), (255, 236, 186), (120, 88, 48))
tile("ui_row_hover", 130, 16, (220, 200, 156), (196, 168, 116), (196, 168, 116))
tile("ui_photo", 142, 84, (206, 220, 232), (150, 122, 80), (150, 122, 80))

# ---- The build area: a box around the hologram, and the crosses on blocks that are in the way ----
def rgba_grid(w, h, at):
    return [[at(x, y) for x in range(w)] for y in range(h)]
for look, (tint, edge) in enumerate((((90, 170, 255, 0), (170, 215, 255, 210)), ((255, 40, 30, 24), (255, 84, 70, 255)), ((70, 235, 225, 48), (120, 255, 245, 235)))):
    save_rgba(f"area_{look}", rgba_grid(16, 16, lambda x, y: tint if x < 8 else edge))
save_rgba("cross", rgba_grid(16, 16, lambda x, y: (255, 255, 255, 255) if 2 <= x <= 13 and 2 <= y <= 13 and (abs(x - y) < 2 or abs(x + y - 15) < 2) else (0, 0, 0, 0)))
# A bent arrow for blocks that only need turning.
turn = ["................", ".....KKKKKK.....", "....KYYYYYYK....", "...KYYYYYYYYK...", "..KYYYKKKKYYYK..", "..KYYK....KYYK..", "..KKKK....KYYK..", "..........KYYK..",
        ".......KKKKYYKKK", ".......KYYYYYYYK", "........KYYYYYK.", ".........KYYYK..", "..........KYK...", "...........K....", "................", "................"]
save_rgba("turn", rgba_grid(16, 16, lambda x, y: {"Y": (255, 208, 40, 255), "K": (70, 46, 0, 255), ".": (0, 0, 0, 0)}[turn[y][x]]))

# The block that the free camera is at: blue where a block can go, red where something else is, yellow for what was placed from there.
# The right half is for the arrow that shows where the front of the block will point.
for look, (r, g, b) in enumerate(((110, 210, 255), (255, 84, 70), (255, 214, 70))):
    save_rgba(f"cursor_{look}", rgba_grid(32, 16, lambda x, y: (255, 200, 40, 255) if x > 15 else (r, g, b, 245 if min(x, y, 15 - x, 15 - y) < 1 else 50)))

# ---- The little workers: see PARTS in scripts/lib/crew.mjs for where things are ----
worker = [[(0, 0, 0, 0)] * 64 for _ in range(32)]
def paint(x0, y0, w, h, at):
    for y in range(h):
        for x in range(w):
            worker[y0 + y][x0 + x] = tuple(round(v) for v in at(x, y))
mix = lambda a, b, t: tuple(p + (q - p) * t for p, q in zip(a, b))
PALE, SKY = (252, 255, 255, 255), (150, 226, 246, 255)
PATCHES = {"0": 0, "1": 0.12, "2": 0.35, "3": 0.6, "4": 0.9}
def patches(x0, y0, rows, extra={}):
    paint(x0, y0, len(rows[0]), len(rows), lambda x, y: extra[rows[y][x]] if rows[y][x] in extra else mix(PALE, SKY, PATCHES[rows[y][x]]))
# Blocky light, white at the top and blue below, with two-tone eyes.
patches(0, 0, ["00000000", "00000000", "00000000", "00100010", "01000100", "11101101", "12211221", "23322332"])
patches(8, 0, ["00000000", "00000000", "00000000", "0DD00DD0", "0DD00DD0", "1CC11CC1", "12211221", "23322332"], {"D": (62, 158, 206, 255), "C": (128, 236, 246, 255)})
patches(24, 8, ["0110", "1221", "2132", "3323"])  # body
patches(28, 8, ["01", "12", "23", "34"])  # arms and legs
for x0, y0, color in ((24, 0, (190, 244, 252, 165)), (28, 0, (112, 200, 222, 120)), (24, 4, (255, 240, 160, 150)), (28, 4, (225, 250, 255, 220)), (40, 0, (206, 214, 224, 255)), (44, 0, (150, 106, 62, 255))):
    paint(x0, y0, 4, 4, lambda x, y: color)
paint(32, 0, 8, 8, lambda x, y: (255, 226, 110, 255) if y < 2 else (222, 158, 24, 255) if y > 6 else (250, 196 + 6 * ((x + y) % 2), 50, 255))  # the helmet
paint(40, 4, 4, 4, lambda x, y: (240, 246, 255, 255) if (x + y) % 4 else (150, 214, 255, 255))
paint(48, 0, 16, 16, lambda x, y: (240, 252, 255, 255) if y > 9 or x > 11 else (120, 214, 255, 255))  # the wand's core and the lamp
paint(16, 8, 8, 8, lambda x, y: (220, 244, 255, 70) if (x - 3.5) ** 2 + (y - 3.5) ** 2 < 16 else (0, 0, 0, 0))
paint(32, 8, 16, 16, lambda x, y: (150, 215, 255, 200) if min(x, y, 15 - x, 15 - y) < 1 else (50, 130, 255, 80))  # the wand's glow
paint(28, 12, 4, 4, lambda x, y: (70, 150, 214, 255))  # boots
save_rgba("worker", worker)


# ---- The pack's icon: a hologram block on blueprint paper ----

def icon(size=128):
    px = [[(24, 62, 120, 255) if (x % 16 and y % 16) else (44, 92, 160, 255) for x in range(size)] for y in range(size)]
    top, mid, low = (64, 22), (64, 62), (64, 106)
    left, right = (24, 42), (104, 42)
    sides = [  # corner, two edges, color
        (left, (40, -20), (40, 20), (150, 224, 255)),
        (left, (40, 20), (0, 44), (70, 160, 235)),
        (mid, (40, -20), (0, 44), (46, 124, 205)),
    ]
    for (x0, y0), (ax, ay), (bx, by), color in sides:
        det = ax * by - ay * bx
        for y in range(size):
            for x in range(size):
                dx, dy = x + 0.5 - x0, y + 0.5 - y0
                s, t = (dx * by - dy * bx) / det, (ax * dy - ay * dx) / det
                if 0 <= s < 1 and 0 <= t < 1:
                    cell = (int(s * 8), int(t * 8))
                    edge = 0 in cell or 7 in cell
                    px[y][x] = (235, 250, 255, 255) if edge else (*color, 255)
    return px


save_rgba("../../pack_icon", icon())
