"""Draws the bench's model and textures. Run it again after changing the design: python3 scripts/make-bench-art.py"""
import json, os, random, struct, zlib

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

# Crate: planks with a dark frame and an iron latch.
crate = wood((156, 112, 66), 4)
for i in range(16):
    for a, b in ((0, i), (15, i), (i, 0), (i, 15)):
        crate[a][b] = shade((92, 62, 38), rng.choice((-6, 0, 6)))
for y in range(6, 9):
    for x in range(7, 9):
        crate[y][x] = (198, 202, 208) if y < 8 else (120, 124, 132)
save("bench_crate", crate)

# Blueprint: a white house plan on a blue grid.
BLUE, GRID, LINE = (32, 84, 176), (54, 112, 204), (226, 240, 255)
sheet = [[GRID if x % 4 == 1 or y % 4 == 1 else shade(BLUE, rng.choice((-5, 0, 5))) for x in range(16)] for y in range(16)]
save("bench_roll", [[shade(c, 14 if y % 4 == 1 else 0) for c in row] for y, row in enumerate(sheet)])
PLAN = [
    "................",
    "................",
    ".......##.......",
    "......#..#......",
    ".....#....#.....",
    "....#......#....",
    "...##########...",
    "...#........#...",
    "...#.##..##.#...",
    "...#.##..##.#...",
    "...#........#...",
    "...#...##...#...",
    "...#...##...#...",
    "...##########...",
    "................",
    "................",
]
for y, row in enumerate(PLAN):
    for x, c in enumerate(row):
        if c == "#":
            sheet[y][x] = LINE
save("bench_blueprint", sheet)

# What shows in the open crate when something is inside.
goods = [[shade((134, 134, 134) if (x // 4 + y // 4) % 2 else (176, 134, 80), rng.choice((-14, -6, 0, 8)) - (30 if x % 4 == 3 or y % 4 == 3 else 0)) for x in range(16)] for y in range(16)]
save("bench_goods", goods)

def cube(origin, size, material):
    """One texture pixel per model pixel, taken from the middle of the texture."""
    w, h, d = size
    dims = {"north": (w, h), "south": (w, h), "east": (d, h), "west": (d, h), "up": (w, d), "down": (w, d)}
    uv = {}
    for face, (a, b) in dims.items():
        m = "wood" if material == "crate" and face in ("up", "down") else material
        a, b = min(16, max(1, a)), min(16, max(1, b))
        if m in ("crate", "blueprint") and face in (("north", "south", "east", "west") if m == "crate" else ("up",)):
            uv[face] = {"uv": [0, 0], "uv_size": [16, 16], "material_instance": m}
        else:
            uv[face] = {"uv": [(16 - a) // 2, (16 - b) // 2], "uv_size": [a, b], "material_instance": m}
    return {"origin": origin, "size": size, "uv": uv}

legs = [cube([x, 0, z], [2, 11, 2], "wood") for x in (-8, 6) for z in (-8, 6)]
table = legs + [
    cube([-8, 11, -8], [16, 2, 16], "wood"),
    cube([-7, 13, -5], [14, 0.25, 12], "blueprint"),
    cube([-7, 13, -7.5], [14, 2, 2], "roll"),  # rolled-up end of the sheet
]
crate_sides = [
    cube([-5.5, 0, -5.5], [11, 1, 11], "wood"),
    cube([-5.5, 1, -5.5], [11, 6, 1], "crate"),
    cube([-5.5, 1, 4.5], [11, 6, 1], "crate"),
    cube([-5.5, 1, -4.5], [1, 6, 9], "crate"),
    cube([4.5, 1, -4.5], [1, 6, 9], "crate"),
]
goods_cubes = [cube([-4.5, 1, -4.5], [9, 6, 9], "goods"), cube([-4, 7, 0], [4, 3, 4], "goods"), cube([0.5, 7, -1], [4, 2, 4], "goods"), cube([-2, 7, -4], [4, 3, 3], "goods")]

geo = {
    "format_version": "1.12.0",
    "minecraft:geometry": [{
        "description": {"identifier": "geometry.slib.bench", "texture_width": 16, "texture_height": 16,
                        "visible_bounds_width": 2, "visible_bounds_height": 2, "visible_bounds_offset": [0, 0.5, 0]},
        "bones": [
            {"name": "table", "pivot": [0, 0, 0], "cubes": table},
            {"name": "crate", "pivot": [0, 0, 0], "cubes": crate_sides},
            {"name": "goods", "pivot": [0, 0, 0], "cubes": goods_cubes},
        ],
    }],
}
with open(f"{OUT}/models/blocks/slib_bench.geo.json", "w") as f:
    json.dump(geo, f, indent=1)
with open(f"{OUT}/textures/terrain_texture.json", "w") as f:
    json.dump({"resource_pack_name": "slib", "texture_name": "atlas.terrain", "texture_data": {
        f"slib_bench_{n}": {"textures": f"textures/slib/bench_{n}"} for n in ("wood", "crate", "blueprint", "roll", "goods")}}, f, indent=2)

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

save_icon("wand", [
    "..........DDDD..", ".........DBBBBD.", "........DBLWWBBD", "........DBWLBWBD", "........DBWBLWBD", "........DBBWWLBD",
    ".........DBBBBD.", "........KSDDDD..", ".......KSK......", "......KSK.......", ".....KSK........", "....KSK.........",
    "...KSK..........", "..KSK...........", "..KK............", "................",
], {"D": (18, 48, 110), "B": (44, 108, 210), "L": (120, 180, 255), "W": (235, 245, 255), "K": (74, 48, 28), "S": (150, 106, 62)})

save_icon("scanner", [
    "................", ".LLL......LLL...", ".L..........L...", ".L.DDDDDDDD.L...", "...DWWWWWWD.....", "...DWBBBBWD.....",
    "...DWBLLBWD.....", "...DWBLLBWD.....", "...DWBBBBWD.....", "...DWWWWWWD.....", ".L.DDDDDDDD.L...", ".L....KS....L...",
    ".LLL..KS..LLL...", "......KS........", "......KS........", "......KK........",
], {"D": (18, 48, 110), "B": (44, 108, 210), "L": (90, 210, 255), "W": (235, 245, 255), "K": (74, 48, 28), "S": (150, 106, 62)})
