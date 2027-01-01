import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { inflateSync } from "node:zlib";
import { unzipSync, strFromU8 } from "fflate";
import COLORS from "../app/BuildLibrary/Resources/colors.json" with { type: "json" };
import config from "../config.json" with { type: "json" };
import { mirrorBlock, turnBlock } from "../packs/bench/behavior/scripts/blocks.js";
import { assembleBench } from "../scripts/lib/bench.mjs";
import { hologramResourceFiles } from "../scripts/lib/hologram.mjs";
import { makeArt, needsOf } from "../scripts/lib/art.mjs";
import { Palette, colorOf, hologramModel, mirrorModel, facesOf } from "../scripts/lib/model.mjs";
import { encodePng } from "../scripts/lib/png.mjs";
import { decodePicture } from "../scripts/lib/pictures.mjs";
import { Textures } from "../scripts/lib/textures.mjs";
import { readStructure } from "../scripts/lib/read.mjs";
import { dustSides, isSolid, shapeOf } from "../scripts/lib/shapes.mjs";

const b = (name, states = {}) => ({ id: `minecraft:${name}`, states });
const SAMPLE = new URL("../structures/starter-hut.mcstructure", import.meta.url);
/** A structure from blocks listed by position. */
function build(size, blocks) {
  const [w, h, d] = size, palette = [], first = Array(w * h * d).fill(-1);
  for (const [[x, y, z], block] of blocks) first[(x * h + y) * d + z] = palette.push(block) - 1;
  return { size, palette, layers: [first, []], blockCount: blocks.length };
}
const sorted = (boxes) => boxes.map((box) => box.map((v) => Math.round(v * 100) / 100 + 0)).sort((p, q) => String(p).localeCompare(String(q)));
const turnBox = ([x0, y0, z0, x1, y1, z1]) => [16 - z1, y0, x0, 16 - z0, y1, x1];
const mirrorBox = ([x0, y0, z0, x1, y1, z1]) => [16 - x1, y0, z0, 16 - x0, y1, z1];

test("every known block has a sensible shape", () => {
  for (const name of Object.keys(COLORS)) {
    const { boxes } = shapeOf(b(name));
    for (const box of boxes) {
      assert.ok(box.length === 6 && box.every((v) => v >= 0 && v <= 16), `${name}: ${box}`);
      assert.ok([0, 1, 2].every((i) => box[i] < box[i + 3]), `${name}: ${box}`);
    }
  }
  assert.deepEqual(shapeOf(b("something_new")).boxes, [[0, 0, 0, 16, 16, 16]]);
  for (const name of ["stone", "oak_planks", "crimson_stem", "red_mushroom_block", "bookshelf", "sea_lantern", "azalea_leaves_flowered", "honeycomb_block"]) {
    assert.deepEqual(shapeOf(b(name)).boxes, [[0, 0, 0, 16, 16, 16]], name);
  }
  assert.ok(isSolid(b("stone")) && !isSolid(b("glass")) && !isSolid(b("oak_slab")) && !isSolid(undefined));
});

const range = (n, from = 0) => Array.from({ length: n }, (_, i) => i + from);
const CARDINAL = ["north", "east", "south", "west"];
const KINDS = [
  ...range(4).flatMap((n) => [0, 1].map((top) => b("oak_stairs", { weirdo_direction: n, upside_down_bit: top }))),
  ...range(4).flatMap((n) => [0, 1].map((open) => b("oak_trapdoor", { direction: n, open_bit: open, upside_down_bit: 0 }))),
  ...CARDINAL.flatMap((side) => [0, 1].flatMap((open) => [
    b("oak_fence_gate", { "minecraft:cardinal_direction": side, open_bit: open }), b("chest", { "minecraft:cardinal_direction": side }),
    ...[0, 1].map((hinge) => b("oak_door", { "minecraft:cardinal_direction": side, open_bit: open, door_hinge_bit: hinge, upper_block_bit: 0 })),
  ])),
  ...range(4, 2).flatMap((n) => ["ladder", "oak_wall_sign", "stone_button", "hopper", "skeleton_skull", "frame"].map((name) => b(name, { facing_direction: n }))),
  ...CARDINAL.flatMap((side) => ["unpowered_repeater", "unpowered_comparator"].map((name) => b(name, { "minecraft:cardinal_direction": side, repeater_delay: 2 }))),
  ...CARDINAL.map((side) => b("torch", { torch_facing_direction: side })),
  ...CARDINAL.map((side) => b("lever", { lever_direction: side })), ...["up_north_south", "down_east_west"].map((v) => b("lever", { lever_direction: v })),
  ...range(16).map((n) => b("vine", { vine_direction_bits: n })), ...range(10).map((n) => b("rail", { rail_direction: n })),
  ...["x", "y", "z"].map((v) => b("iron_chain", { pillar_axis: v })), ...range(4).map((n) => b("oak_standing_sign", { ground_sign_direction: n * 4 })),
];

test("shapes follow a block when it is turned or mirrored", () => {
  for (const block of KINDS) {
    const about = JSON.stringify(block);
    assert.deepEqual(sorted(shapeOf(turnBlock(block, 1)).boxes), sorted(shapeOf(block).boxes.map(turnBox)), `turned ${about}`);
    assert.deepEqual(sorted(shapeOf(mirrorBlock(block)).boxes), sorted(shapeOf(block).boxes.map(mirrorBox)), `mirrored ${about}`);
  }
});

test("fences, walls, panes and stairs join their neighbors", () => {
  const near = (sides) => (x, y, z) => sides[{ "0,-1": "north", "1,0": "east", "0,1": "south", "-1,0": "west" }[`${x},${z}`]];
  const boxes = (block, sides) => shapeOf(block, near(sides)).boxes;
  assert.equal(boxes(b("oak_fence"), {}).length, 1);
  assert.equal(boxes(b("oak_fence"), { north: b("birch_fence"), east: b("stone"), south: b("torch"), west: b("nether_brick_fence") }).length, 5);
  assert.deepEqual(boxes(b("glass_pane"), { east: b("iron_bars") })[1], [9, 0, 7, 16, 16, 9]);
  assert.equal(boxes(b("cobblestone_wall", { wall_post_bit: 0, wall_connection_type_north: "short", wall_connection_type_south: "tall", wall_connection_type_east: "none", wall_connection_type_west: "none" }), {}).length, 2);
  const east = b("oak_stairs", { weirdo_direction: 0, upside_down_bit: 0 }), north = b("oak_stairs", { weirdo_direction: 3, upside_down_bit: 0 });
  assert.deepEqual(boxes(east, {}), [[0, 0, 0, 16, 8, 16], [8, 8, 0, 16, 16, 16]]);
  assert.deepEqual(boxes(east, { east: north }), [[0, 0, 0, 16, 8, 16], [8, 8, 0, 16, 16, 8]]); // outside corner
  assert.deepEqual(boxes(east, { west: north }), [[0, 0, 0, 16, 8, 16], [8, 8, 0, 16, 16, 16], [0, 8, 0, 8, 16, 8]]); // inside corner
  assert.equal(boxes(east, { east: b("oak_stairs", { weirdo_direction: 3, upside_down_bit: 1 }) }).length, 2);
});

test("the two halves of a door agree", () => {
  const lower = b("oak_door", { "minecraft:cardinal_direction": "south", open_bit: 1, upper_block_bit: 0, door_hinge_bit: 0 });
  const upper = b("oak_door", { "minecraft:cardinal_direction": "north", open_bit: 0, upper_block_bit: 1, door_hinge_bit: 1 });
  assert.deepEqual(shapeOf(lower, (x, y) => (y === 1 ? upper : undefined)).boxes, shapeOf(upper, (x, y) => (y === -1 ? lower : undefined)).boxes);
});

const cubesOf = (model, kind = "l") => model.bones.filter(({ name }) => name.startsWith(`${kind}_`)).flatMap(({ cubes }) => cubes);

test("faces between solid blocks are left out, and single layers are closed", () => {
  const stone = b("stone");
  const model = hologramModel(build([2, 2, 1], [[[0, 0, 0], stone], [[1, 0, 0], stone], [[0, 1, 0], stone]]), "geometry.a", new Palette());
  const [first, second, upper] = cubesOf(model);
  assert.deepEqual(Object.keys(first.uv).sort(), ["down", "north", "south", "west"]);
  assert.deepEqual(Object.keys(second.uv).sort(), ["down", "east", "north", "south", "up"]);
  assert.deepEqual(Object.keys(upper.uv).sort(), ["east", "north", "south", "up", "west"]);
  assert.deepEqual(model.bones.filter(({ name }) => name.startsWith("cap")).map(({ name, cubes }) => [name, cubes.map(({ uv }) => Object.keys(uv))]), [["cap_0", [["up"]]], ["cap_1", [["down"]]]]);
  assert.ok(second.origin[0] < first.origin[0], "models run toward negative x");
});

test("models stay inside the build, also mirrored", async () => {
  const structure = await readStructure(await readFile(SAMPLE));
  const [w, h, d] = structure.size;
  const model = hologramModel(structure, "geometry.a", new Palette());
  const flipped = mirrorModel(model, w);
  assert.equal(flipped.description.identifier, "geometry.a_mirrored");
  for (const { origin: [x, y, z], size: [sx, sy, sz] } of [...cubesOf(model), ...cubesOf(flipped)]) {
    assert.ok(x >= 8 - 16 * w && x + sx <= 8 && y >= 0 && y + sy <= 16 * h && z >= -8 && z + sz <= 16 * d - 8);
  }
  assert.deepEqual(mirrorModel(flipped, w).bones, model.bones);
});

test("draws one tile per color, and finds colors by older names", async () => {
  const colors = new Palette();
  colors.uv(b("stone"), "up", [0, 0, 0, 16, 16, 16]);
  colors.uv(b("stone"), "north", [0, 0, 0, 16, 8, 16]);
  assert.deepEqual(colors.uv(b("oak_planks"), "up", [0, 0, 0, 16, 16, 16]), { uv: [32, 16], uv_size: [-16, -16] });
  assert.equal(colorOf("minecraft:sea_lantern"), COLORS.seaLantern);
  for (const part of ["door", "trapdoor", "fence_gate", "button", "pressure_plate", "stairs", "wall_sign"]) assert.notEqual(colorOf(`minecraft:oak_${part}`), colorOf("minecraft:something_new"), part);
  assert.match(colorOf("minecraft:something_new"), /^[0-9a-f]{6}$/);
  const png = await colors.picture();
  const view = new DataView(png.buffer, png.byteOffset);
  assert.deepEqual([view.getUint32(16), view.getUint32(20)], colors.size);
});

test("writes pictures that hold the same pixels", () => {
  const pixels = Uint8Array.from({ length: 24 }, (_, i) => i * 10);
  const png = encodePng(3, 2, pixels);
  const size = new DataView(png.buffer).getUint32(33);
  const rows = inflateSync(png.subarray(41, 41 + size));
  assert.deepEqual([...rows], [0, ...pixels.subarray(0, 12), 0, ...pixels.subarray(12)]);
  assert.throws(() => encodePng(2, 2, pixels), /wrong number/);
});

test("the add-on is made without HoloPrint", async () => {
  const bytes = new Uint8Array(await readFile(SAMPLE));
  const icon = encodePng(1, 1, [1, 2, 3, 255]);
  const files = unzipSync(await assembleBench([{ name: "hut", title: "Hut", size: [7, 6, 7], bytes }], { behavior: {}, resource: { "pack_icon.png": icon } }, config.bench, [1, 0, 0]));
  const entity = JSON.parse(strFromU8(files["bench_resource/entity/slib_hologram.entity.json"]))["minecraft:client_entity"].description;
  const made = JSON.parse(strFromU8(files["bench_resource/models/entity/slib_hologram.geo.json"]))["minecraft:geometry"].map((g) => g.description.identifier);
  for (const name of Object.values(entity.geometry).filter((g) => g.includes("hologram"))) assert.ok(made.includes(name), name);
  assert.ok(files["bench_behavior/pack_icon.png"] && files["bench_resource/pack_icon.png"] && files["bench_resource/textures/slib/hologram.png"]);
  for (const [name, data] of Object.entries(files)) if (/\.(json|js)$/.test(name)) assert.doesNotMatch(strFromU8(data), /holoprint/i, name);
});

test("redstone dust runs to its neighbors, turns corners and climbs", () => {
  const dust = b("redstone_wire", { redstone_signal: 0 });
  const sides = (around) => dustSides((x, y, z) => around[`${x},${y},${z}`]).map(({ side, climbs }) => side + (climbs ? "^" : ""));
  const repeater = (side) => b("unpowered_repeater", { "minecraft:cardinal_direction": side });
  assert.deepEqual(sides({}), []);
  assert.deepEqual(sides({ "0,0,-1": dust, "1,0,0": dust }), ["north", "east"]);
  assert.deepEqual(sides({ "0,0,-1": repeater("north"), "1,0,0": repeater("north") }), ["north"]);
  assert.deepEqual(sides({ "1,0,0": b("stone"), "1,1,0": dust }), ["east^"]);
  assert.deepEqual(sides({ "1,0,0": b("stone"), "1,1,0": dust, "0,1,0": b("stone") }), []);
  assert.deepEqual(sides({ "-1,-1,0": dust }), ["west"]); // down a step
  assert.deepEqual(sides({ "-1,-1,0": dust, "-1,0,0": b("stone") }), []);
  assert.deepEqual(sides({ "0,0,1": b("observer", { "minecraft:facing_direction": "south" }), "0,0,-1": b("observer", { "minecraft:facing_direction": "south" }) }), ["south"]);
  // A line north to south is longer that way than across.
  const [line] = shapeOf(dust, (x, y, z) => (!x && !y && z ? dust : undefined)).boxes;
  assert.deepEqual([line[3] - line[0], line[5] - line[2]], [8, 16]);
});

test("uses Minecraft's textures on the right sides, and plain colors without them", async () => {
  const blocks = {
    furnace: { textures: { down: "top", up: "top", north: "side", east: "side", west: "side", south: "furnace_front" } },
    oak_log: { textures: { up: "log_top", down: "log_top", side: "log" } }, wooden_door: { textures: { down: "low", side: "high", up: "low" } },
    wheat: { textures: "wheat" }, stone: { textures: "gone" },
  };
  const terrain = Object.fromEntries(["top", "side", "furnace_front", "log_top", "log", "low", "high", "gone"].map((key) => [key, { textures: `t/${key}` }]));
  terrain.wheat = { textures: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `t/wheat${n}`) };
  const red = encodePng(16, 16, Array.from({ length: 1024 }, (_, i) => [200, 0, 0, 255][i % 4]));
  const files = new Textures(blocks, terrain, async (path) => (path.endsWith(".png") && !path.includes("gone") ? red : undefined));
  const colors = new Palette(files);
  const path = (block, face, facing) => colors.skin(block, face, facing)?.path;
  assert.equal(path(b("furnace"), "east", "east"), "t/furnace_front");
  assert.equal(path(b("furnace"), "south", "east"), "t/side");
  assert.equal(path(b("oak_log", { pillar_axis: "x" }), "west"), "t/log_top");
  assert.equal(path(b("oak_log", { pillar_axis: "x" }), "up"), "t/log");
  assert.equal(path(b("oak_door", { upper_block_bit: 1 }), "north"), "t/high");
  assert.equal(path(b("wheat", { growth: 7 }), "north"), "t/wheat7");
  assert.equal(path(b("something_new"), "north"), undefined);
  // The lower half of a picture belongs on a bottom slab.
  const side = colors.uv(b("furnace"), "north", [0, 0, 0, 16, 8, 16]);
  assert.deepEqual([side.uv[1] % 16, side.uv_size], [8, [16, 8]]);
  colors.uv(b("stone"), "up", [0, 0, 0, 16, 16, 16]);
  const made = decodePicture(await colors.picture());
  assert.deepEqual([...made.pixels.subarray(0, 4)], [200, 0, 0, 204]);
  assert.equal(made.pixels[16 * 4 + 3], 235, "a missing picture becomes a plain tile");
  assert.equal(await Textures.load(async () => undefined), undefined);
});

test("draws builds, items and the board without a browser", async () => {
  const hut = await readStructure(await readFile(new URL("../structures/starter-hut.mcstructure", import.meta.url)));
  assert.deepEqual(needsOf(hut).slice(0, 2), [["minecraft:oak_planks", 90], ["minecraft:cobblestone", 49]]);
  const art = await makeArt([{ name: "hut", structure: hut, items: ["minecraft:bread", "minecraft:stone"] }]);
  const picture = decodePicture(art.builds.hut);
  assert.deepEqual([picture.width, picture.height], [256, 256]);
  assert.equal(picture.pixels[3], 0, "corners are empty");
  assert.equal(picture.pixels[(128 * 256 + 128) * 4 + 3], 255, "the middle isn't");
  assert.equal(art.boards.hut.length, 1);
  assert.ok(art.items.stone && art.items.oak_planks);
  assert.equal(art.items.bread, undefined, "an item without a picture isn't drawn as a block");
});

test("models for the app show both halves of a turned fence", () => {
  const colors = new Palette(undefined, { isSolid: true });
  const faces = facesOf(b("oak_fence"), (x, y, z) => (x === 1 && !y && !z ? b("oak_fence") : undefined), colors);
  const xs = faces.flatMap(({ corners }) => corners.map(([x]) => x));
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [6, 16]);
});

/** Textures where every block has its own picture, which is named after it. */
const ownTextures = (names) => {
  const blocks = Object.fromEntries(names.map((name) => [name, { textures: name }]));
  const terrain = Object.fromEntries([...names, "redstone_dust_line", "rail_normal_turned"].map((name) => [name, { textures: `t/${name}` }]));
  const grey = encodePng(16, 32, new Uint8Array(16 * 32 * 4).fill(150));
  return new Textures(blocks, terrain, async (path) => (path.endsWith(".png") && !path.includes("odd") ? grey : undefined));
};

test("turned and mirrored textures of the game show the same as our own picture", () => {
  const textures = ownTextures(["stone"]);
  const ours = new Palette(textures), own = new Palette(textures);
  own.own = new Map([["t/stone", 16]]);
  /** Which pixel of the texture is at a place on a side, from 0 to 1. */
  const pixel = ({ uv: [u, v], uv_size: [w, h], uv_rotation = 0 }, s, t) => {
    for (let i = 0; i < uv_rotation / 90; i++) [s, t] = [t, 1 - s];
    return [u + s * w, v + t * h];
  };
  const box = (turns) => Object.assign([2, 3, 4, 10, 16, 15], { look: { turns } });
  const one = (colors, face, turns) => ({ bones: [{ name: "l_0", cubes: [{ origin: [0, 0, 0], size: [1, 1, 1], uv: { [face]: colors.uv(b("stone"), face, box(turns)) } }] }], description: {} });
  for (let turns = 0; turns < 4; turns++) {
    for (const face of ["north", "east", "up", "down"]) {
      for (const change of [(m) => m, (m) => mirrorModel(m, 1)]) {
        const side = (colors) => Object.values(change(one(colors, face, turns)).bones[0].cubes[0].uv)[0];
        for (const [s, t] of [[0.1, 0.2], [0.9, 0.3]]) {
          let [x, y] = pixel(side(ours), s, t);
          // Our picture holds one tile per turn, already turned.
          [x, y] = [x % 16, y % 16];
          for (let i = 0; i < turns; i++) [x, y] = [y, 16 - x];
          pixel(side(own), s, t).forEach((n, i) => assert.ok(Math.abs(n - [x, y][i]) < 1e-6, `${face}, ${turns} turns`));
        }
      }
    }
  }
});

test("holograms point to the game's textures, and copy only what the game can't draw", async () => {
  const build = (...names) => ({ size: [names.length, 1, 1], palette: names.map((name) => b(name)), layers: [names.map((_, i) => i), []], blockCount: names.length });
  const files = await hologramResourceFiles([build("stone", "air", "oak_leaves"), build("stone", "odd")], ownTextures(["stone", "oak_leaves", "odd"]));
  const read = (name) => JSON.parse(strFromU8(files[name]));
  const entity = read("entity/slib_hologram.entity.json")["minecraft:client_entity"].description;
  const { render_controllers: looks } = read("render_controllers/slib_hologram.json");
  const shown = Object.fromEntries(Object.entries(entity.textures).filter(([name]) => name.startsWith("hologram_")).map(([name, path]) => [path, name]));
  assert.deepEqual(Object.keys(shown).sort(), ["t/oak_leaves", "t/stone", "textures/slib/hologram"]);
  const when = Object.assign({}, ...entity.render_controllers.filter((c) => typeof c === "object"));
  assert.equal(when[`controller.render.slib.${shown["t/stone"]}`], "1.0");
  assert.equal(when[`controller.render.slib.${shown["t/oak_leaves"]}`], "q.property('slib:structure') == 0");
  assert.equal(when[`controller.render.slib.${shown["textures/slib/hologram"]}`], "q.property('slib:structure') == 1");
  const { color } = looks[`controller.render.slib.${shown["t/oak_leaves"]}`];
  assert.ok(color.g > color.r && color.a < 1, "leaves are green and see-through");
  const made = [...read("models/entity/slib_hologram.geo.json")["minecraft:geometry"], ...read("models/entity/slib_hologram_own.geo.json")["minecraft:geometry"]];
  const ids = new Set(made.map((m) => m.description.identifier));
  assert.equal(ids.size, made.length);
  for (const id of Object.values(entity.geometry).filter((g) => /hologram/.test(g))) assert.ok(ids.has(id), id);
  for (const { arrays } of Object.values(looks)) for (const name of Object.values(arrays?.geometries ?? {}).flat()) assert.ok(entity.geometry[name.replace("Geometry.", "")], name);
  assert.equal(made.find((m) => m.description.identifier === `geometry.slib.${shown["t/stone"]}_1`).description.texture_height, 32);
});

test("touching blocks have no gaps between them, and only the outside is smaller", () => {
  const cubesOf = (size, names) => {
    const palette = names.map(([name, states]) => b(name, states));
    const model = hologramModel({ size, palette, layers: [names.map((_, i) => i), []], blockCount: names.length }, "", new Palette());
    return model.bones.filter(({ name }) => name.startsWith("l_")).flatMap(({ cubes }) => cubes);
  };
  const range = ({ origin, size }, axis) => [origin[axis], origin[axis] + size[axis]];
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
  // West to east is toward negative x in the model.
  const [first, second] = cubesOf([2, 1, 1], [["stone"], ["dirt"]]);
  near(range(first, 0)[0], range(second, 0)[1]);
  assert.ok(range(first, 0)[1] < 8 && range(second, 0)[0] > -24);
  assert.ok(!first.uv.east && !second.uv.west);
  // A slab beside a full block reaches it, and the full block still shows its side.
  const [full, slab] = cubesOf([2, 1, 1], [["stone"], ["oak_slab"]]);
  near(range(full, 0)[0], range(slab, 0)[1]);
  assert.ok(full.uv.east && !slab.uv.west);
  // The two parts of a stair.
  const [low, high] = cubesOf([1, 1, 1], [["oak_stairs", { weirdo_direction: 0 }]]);
  near(range(low, 1)[1], range(high, 1)[0]);
  assert.ok(low.uv.up && !high.uv.down);
  // Glass reaches stone, and stone is still seen through the glass.
  const [glass, stone] = cubesOf([2, 1, 1], [["glass"], ["stone"]]);
  near(range(glass, 0)[0], range(stone, 0)[1]);
  assert.ok(stone.uv.west && !glass.uv.east);
});

test("repeats the edge of each tile, so that no lines show between blocks", async () => {
  const wide = new Palette(undefined, { isSolid: true, gap: 2 }), plain = new Palette(undefined, { isSolid: true });
  const place = ["stone", "gold_block"].map((id) => [wide, plain].map((colors) => colors.part(b(id), "up", [0, 0, 0, 16, 16, 16])));
  assert.deepEqual(place, [[[2, 2, 18, 18], [0, 0, 16, 16]], [[22, 2, 38, 18], [16, 0, 32, 16]]]);
  const { width, height, pixels } = await wide.pixels(), at = (x, y) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
  assert.deepEqual([width, height], [320, 20]);
  assert.deepEqual([at(0, 0), at(19, 19)], [at(10, 10), at(10, 10)]);
  assert.deepEqual([at(20, 0), at(39, 19)], [at(30, 10), at(30, 10)]);
  assert.notDeepEqual(at(19, 10), at(20, 10));
});
