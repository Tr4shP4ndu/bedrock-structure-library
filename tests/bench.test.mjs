import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as mc from "./fake-minecraft.mjs";
import { compare, itemCount, itemFor, makeUnits, mirrorBlock, normalize, turnBlock } from "../packs/bench/behavior/scripts/blocks.js";
import { mirrorModel } from "../scripts/lib/hologram.mjs";
import { afterMirror, alongAxis, originAfterTurn, pickHandle } from "../packs/bench/behavior/scripts/gizmo.js";
import { outline, regionOf, toName } from "../packs/bench/behavior/scripts/region.js";
import { rotate } from "../packs/bench/behavior/scripts/rotate.js";

const m = (id) => `minecraft:${id}`;

test("rotates clockwise around the first block", () => {
  const p = { x: 2, y: 5, z: 1 };
  assert.deepEqual([0, 1, 2, 3].map((n) => rotate(p, n)), [
    { x: 2, y: 5, z: 1 }, { x: -1, y: 5, z: 2 }, { x: -2, y: 5, z: -1 }, { x: 1, y: 5, z: -2 },
  ]);
});

test("turns block directions clockwise", () => {
  const turn = (id, states, n = 1) => turnBlock({ id: m(id), states }, n)?.states;
  assert.deepEqual(turn("oak_stairs", { weirdo_direction: 0 }), { weirdo_direction: 2 }); // east to south
  assert.deepEqual(turn("ladder", { facing_direction: 2 }), { facing_direction: 5 }); // north to east
  assert.deepEqual(turn("oak_log", { pillar_axis: "x" }), { pillar_axis: "z" });
  assert.deepEqual(turn("rail", { rail_direction: 2 }), { rail_direction: 5 }); // climbs east to south
  assert.deepEqual(turn("oak_door", { "minecraft:cardinal_direction": "west" }), { "minecraft:cardinal_direction": "north" });
  assert.deepEqual(turn("vine", { vine_direction_bits: 9 }), { vine_direction_bits: 3 });
  assert.equal(turn("x", { coral_direction: 1 }), undefined);
  assert.deepEqual(turn("x", { coral_direction: 1 }, 0), { coral_direction: 1 });
});

test("mirrors block directions east to west", () => {
  const mirror = (id, states) => mirrorBlock({ id: m(id), states })?.states;
  assert.deepEqual(mirror("oak_stairs", { weirdo_direction: 0, "minecraft:corner": "inner_left" }), { weirdo_direction: 1, "minecraft:corner": "inner_right" });
  assert.deepEqual(mirror("oak_stairs", { weirdo_direction: 2 }), { weirdo_direction: 2 });
  assert.deepEqual(mirror("rail", { rail_direction: 6 }), { rail_direction: 7 });
  assert.deepEqual(mirror("furnace", { "minecraft:cardinal_direction": "east" }), { "minecraft:cardinal_direction": "west" });
  // Doors store south when they face east, so east to west is south to north.
  assert.deepEqual(mirror("oak_door", { "minecraft:cardinal_direction": "south", door_hinge_bit: false }), { "minecraft:cardinal_direction": "north", door_hinge_bit: true });
  assert.equal(mirror("x", { huge_mushroom_bits: 3 }), undefined);
});

test("mirroring keeps the same box, and twice restores it", () => {
  const cells = (o, [w, , d], t, mir) => {
    const list = [];
    for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
      const r = rotate({ x: mir ? w - 1 - x : x, y: 0, z }, t);
      list.push([x, z, o.x + r.x, o.z + r.z]);
    }
    return list;
  };
  for (const size of [[4, 1, 3], [5, 1, 2], [1, 1, 6]]) for (let t = 0; t < 4; t++) for (const mir of [false, true]) {
    for (const look of [{ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 }]) {
      const start = { x: 7, y: 64, z: -9 };
      const once = afterMirror(start, size, t, mir, look);
      const before = cells(start, size, t, mir);
      const after = cells(once.origin, size, once.turns, once.mirrored);
      const axis = look.z ? 2 : 3;
      const sum = Math.min(...before.map((c) => c[axis])) + Math.max(...before.map((c) => c[axis]));
      assert.deepEqual(after, before.map((c) => c.map((v, i) => (i === axis ? sum - v : v))));
      assert.deepEqual(afterMirror(once.origin, size, once.turns, once.mirrored, look), { origin: start, turns: t, mirrored: mir });
    }
  }
});

test("mirrored models stay inside the structure", () => {
  const mesh = { positions: [[8, 0, -8], [-40, 16, 8]], normals: [[1, 0, 0]], polys: [[[0, 0, 0], [1, 0, 1]]] };
  const model = mirrorModel({ description: { identifier: "g" }, bones: [{ name: "a" }, { poly_mesh: mesh }] }, 4);
  assert.deepEqual(model.bones[1].poly_mesh.positions, [[-56, 0, -8], [-8, 16, 8]]);
  assert.equal(model.description.identifier, "g_mirrored");
});

test("counts what blocks really cost", () => {
  assert.equal(itemCount({ id: m("oak_double_slab"), states: {} }), 2);
  assert.equal(itemFor(m("oak_double_slab")), m("oak_slab"));
  assert.equal(itemFor(m("waxed_double_cut_copper_slab")), m("waxed_cut_copper_slab"));
  assert.equal(itemCount({ id: m("candle"), states: { candles: 3 } }), 4);
  assert.equal(itemFor(m("spruce_wall_sign"), "x"), m("spruce_sign"));
  assert.deepEqual(normalize(m("wheat"), { growth: 7 }).states, { growth: 0 });
  assert.deepEqual(normalize(m("composter"), { composter_fill_level: 8 }).states, { composter_fill_level: 0 });
});

test("a door is one item, and fragile blocks come last", () => {
  const cell = (id, y, states = {}) => ({ id: m(id), states, pos: { x: 0, y, z: 0 } });
  const { units, byHand } = makeUnits([
    cell("torch", 0), cell("oak_door", 1, { upper_block_bit: false }), cell("oak_door", 2, { upper_block_bit: true }),
    cell("stone", 3), cell("water", 4), cell("oak_door", 5, { upper_block_bit: true }),
  ]);
  assert.deepEqual(units.map((u) => [u.cells[0].id, u.cells.length]), [[m("stone"), 1], [m("torch"), 1], [m("oak_door"), 2]]);
  assert.deepEqual(byHand.map((c) => c.id), [m("water"), m("oak_door")]);
});

test("ignores changes made by the game when checking", () => {
  const want = { id: m("oak_door"), states: { open_bit: false, "minecraft:cardinal_direction": "west" } };
  assert.equal(compare(want, { id: m("oak_door"), states: { ...want.states, open_bit: true } }), "ok");
  assert.equal(compare(want, { id: m("oak_door"), states: { ...want.states, "minecraft:cardinal_direction": "east" } }), "turned");
  assert.equal(compare(want, { id: m("stone"), states: {} }), "wrong");
  assert.equal(compare({ id: m("furnace"), states: {} }, { id: m("lit_furnace"), states: {} }), "ok");
});

// ---- Whole bench, in a fake world ----

mc.STRUCTURE_LIST.push({ name: "wall", title: "Wall", size: [5, 3, 1] });
const cells = [];
for (let x = 0; x < 5; x++) for (let y = 0; y < 3; y++) if (x !== 2 || y === 2) cells.push([x, y, 0, m("stone"), {}]);
cells.push([2, 0, 0, m("oak_door"), { upper_block_bit: false, "minecraft:cardinal_direction": "north" }]);
cells.push([2, 1, 0, m("oak_door"), { upper_block_bit: true, "minecraft:cardinal_direction": "north" }]);
mc.addStructure("slib:wall", [5, 3, 1], cells);
await import("../packs/bench/behavior/scripts/main.js");
let component;
mc.startup.forEach((f) => f({ blockComponentRegistry: { registerCustomComponent: (_, c) => (component = c) } }));

let inventory, player, bench;
let players = 0;
beforeEach(() => {
  mc.blocks.clear(); mc.saved.clear(); mc.worldStructures.clear();
  for (const list of [mc.forms, mc.messages, mc.dropped]) list.length = 0;
  mc.entities.forEach((e) => (e.isValid = false));
  mc.failPlacing.id = undefined;
  mc.dimension.loaded = () => true;
  mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", { "slib:filled": false });
  bench = mc.getBlock(0, 64, 0);
  inventory = new mc.Container([undefined, [m("stone"), 64, "Keep me"], [m("stone"), 28], [m("oak_door"), 1], [m("dirt"), 5], undefined]);
  player = {
    id: `player-${++players}`, isValid: true, location: { x: 0, y: 64, z: 3 }, dimension: mc.dimension, selectedSlotIndex: 0,
    isSneaking: false, eye: { x: 2.5, y: 65.6, z: 8 }, look: { x: 0, y: 0, z: -1 }, links: {},
    getHeadLocation: () => player.eye, getViewDirection: () => player.look,
    getDynamicProperty: (k) => player.links[k], setDynamicProperty: (k, v) => { player.links[k] = v; },
    getBlockFromViewDirection: () => player.sees,
    getGameMode: () => "Survival", getComponent: () => ({ container: inventory }), playSound() {},
    onScreenDisplay: { setActionBar: (t) => mc.messages.push(t) }, sendMessage: (t) => mc.messages.push(t),
  };
  mc.players.splice(0, Infinity, player);
});

const use = async () => { component.onPlayerInteract({ player, block: bench }); await mc.tick(5); };
async function press(label) {
  const form = mc.forms.pop();
  const i = form.buttons.findIndex((b) => b.startsWith(label));
  assert.ok(i >= 0, `no "${label}" in ${form.buttons}`);
  form.resolve({ selection: i });
  await mc.tick(5);
}
const close = async () => { mc.forms.pop().resolve({}); await mc.tick(); };
const placed = (id) => [...mc.blocks.values()].filter((p) => p.type.id === m(id)).length;
const last = () => mc.messages.at(-1);
const inside = () => JSON.parse([...mc.saved.values()][0] ?? "{}");
const filled = () => bench.permutation.getState("slib:filled");
const show = async () => { await use(); await press("Wall"); };
const build = async () => { await use(); await press("Auto-build"); await press("Build"); };
/** Every plain stone, wherever it is. */
const allStone = () =>
  placed("stone") + inventory.total(m("stone")) - 64 + (inside()[m("stone")] ?? 0) +
  mc.dropped.reduce((n, i) => n + (i.typeId === m("stone") ? i.amount : 0), 0);

test("auto-build feeds itself and uses exactly what it places", async () => {
  await show();
  await build();
  await mc.tick(60);
  assert.match(last(), /finished: 14 placed/);
  assert.equal(placed("stone"), 13);
  assert.equal(placed("oak_door"), 2);
  assert.equal(inventory.total(m("oak_door")), 0);
  assert.equal(allStone(), 28);
  assert.equal(inventory.items[1].amount, 64, "named items are kept");
  assert.deepEqual(inside(), {});
  assert.equal(filled(), false);
});

test("tapping with a needed material feeds only what is needed", async () => {
  await show();
  player.selectedSlotIndex = 2;
  await use();
  assert.equal(mc.forms.length, 0);
  assert.deepEqual(inside(), { [m("stone")]: 13 });
  assert.equal(inventory.items[2].amount, 15);
  assert.equal(filled(), true);
  assert.match(last(), /Stone: 13\/13/);
  await use(); // already full, so the menu opens
  assert.equal(mc.forms.length, 1);
  await close();
  player.selectedSlotIndex = 1; // named
  await use();
  assert.equal(mc.forms.length, 1);
  assert.equal(inventory.items[1].amount, 64);
});

test("quick repeated taps open one menu", async () => {
  for (let i = 0; i < 5; i++) component.onPlayerInteract({ player, block: bench });
  await mc.tick(5);
  assert.equal(mc.forms.length, 1);
  await close();
  await use();
  assert.equal(mc.forms.length, 1);
});

test("feeds everything needed from the menu, and gives it all back", async () => {
  await show();
  await use();
  await press("Materials");
  await press("Feed");
  assert.deepEqual(inside(), { [m("stone")]: 13, [m("oak_door")]: 1 });
  assert.equal(inventory.total(m("dirt")), 5);
  await press("Back");
  await press("Take items out");
  assert.deepEqual(inside(), {});
  assert.equal(inventory.total(m("oak_door")), 1);
  assert.equal(allStone(), 28);
  assert.equal(filled(), false);
});

test("a rotated build lands where the hologram is", async () => {
  await show();
  await use();
  await press("Rotate");
  await build();
  await mc.tick(60);
  // The wall ran east from x=2 to x=6. Turned around its middle, it runs south from z=-2 to z=2.
  assert.equal(mc.getBlock(4, 64, -2).typeId, m("stone"));
  assert.equal(mc.getBlock(4, 64, 2).typeId, m("stone"));
  assert.equal(mc.getBlock(4, 64, 0).permutation.getAllStates()["minecraft:cardinal_direction"], "east");
});

test("does not start without all the materials", async () => {
  inventory.items[2].amount = 10;
  await show();
  await use();
  await press("Auto-build");
  assert.deepEqual(mc.forms.at(-1).buttons, ["Back"]);
  assert.match(mc.forms.at(-1).bodyText, /10\/13/);
  assert.equal(placed("stone"), 0);
});

test("can be stopped and carried on", async () => {
  await show();
  await build();
  await use();
  await press("Stop");
  const n = placed("stone");
  assert.ok(n > 0 && n < 13);
  await mc.tick(60);
  assert.equal(placed("stone"), n);
  assert.equal(allStone(), 28);
  await build();
  await mc.tick(60);
  assert.equal(placed("stone"), 13);
  assert.equal(allStone(), 28);
});

test("never replaces other blocks, and reports them", async () => {
  mc.setBlock({ x: 2, y: 64, z: 0 }, m("diamond_block"));
  await show();
  await build();
  await mc.tick(60);
  assert.equal(mc.getBlock(2, 64, 0).typeId, m("diamond_block"));
  assert.match(last(), /13 placed.*1 skipped/);
  await use();
  await press("Check for mistakes");
  assert.match(last(), /14 correct, 0 missing, §c1 wrong/);
});

test("keeps the item if placing fails, and won't build into unloaded chunks", async () => {
  await show();
  mc.failPlacing.id = m("oak_door");
  await build();
  await mc.tick(60);
  assert.match(last(), /could not place Oak Door/);
  assert.deepEqual(inside(), { [m("oak_door")]: 1 });
  assert.equal(placed("oak_door"), 0);
  mc.dimension.loaded = (p) => p.x < 4;
  await use();
  await press("Auto-build");
  assert.match(mc.forms.at(-1).bodyText, /too far away/);
});

test("breaking the bench mid-build drops what is left inside", async () => {
  await show();
  await build();
  component.onBreak({ block: bench });
  assert.notDeepEqual(inside(), {}, "a change of look is not a break");
  mc.setBlock({ x: 0, y: 64, z: 0 }, m("air"));
  component.onBreak({ block: bench });
  const n = placed("stone");
  await mc.tick(60);
  assert.equal(placed("stone"), n);
  assert.deepEqual(inside(), {});
  assert.equal(allStone(), 28);
  assert.equal(mc.dimension.getEntities({ type: "slib:hologram" }).length, 0);
});

test("choosing another structure keeps the place, and Back changes nothing", async () => {
  mc.STRUCTURE_LIST.push({ name: "post", title: "Post", size: [1, 2, 1] });
  await show();
  const [hologram] = mc.dimension.getEntities({ type: "slib:hologram" });
  hologram.teleport({ x: 9.5, y: 64, z: 9.5 });
  await use();
  await press("Choose another");
  await press("Back");
  assert.equal(mc.forms.at(-1).titleText, "Wall");
  await press("Choose another");
  await press("Post");
  mc.STRUCTURE_LIST.pop();
  assert.equal(mc.dimension.getEntities({ type: "slib:hologram" }).length, 1);
  assert.equal(hologram.getDynamicProperty("structure"), "post");
  assert.equal(hologram.location.x, 9.5);
});

// ---- Wand ----

const toward = (from, to) => {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const n = Math.hypot(d.x, d.y, d.z);
  return { x: d.x / n, y: d.y / n, z: d.z / n };
};

test("turning four times returns to the start for every size", () => {
  for (const size of [[5, 3, 1], [4, 1, 7], [6, 2, 2], [1, 1, 1]]) {
    let origin = { x: 10, y: 64, z: -3 };
    for (let t = 0; t < 4; t++) origin = originAfterTurn(origin, size, t);
    assert.deepEqual(origin, { x: 10, y: 64, z: -3 });
  }
});

test("picks the handle being looked at", () => {
  const center = { x: 0, y: 0, z: 0 };
  const eye = { x: 1, y: 2, z: 9 };
  const pick = (x, y, z) => pickHandle(center, eye, toward(eye, { x, y, z }))?.name;
  assert.deepEqual([pick(2.2, 0, 0), pick(0, 2.2, 0), pick(0, 0, 0), pick(0, 3.2, 0), pick(0, 4.1, 0), pick(8, 0, 0), pick(2, 4, 18)],
    ["x", "y", "free", "turn", "mirror", undefined, undefined]);
  assert.equal(alongAxis(center, { x: 1, y: 0, z: 0 }, { x: -5, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), undefined);
});

async function holdWand() {
  await show();
  inventory.items[0] = Object.assign(inventory.getItem(2), { typeId: "slib:wand", amount: 1 });
  player.selectedSlotIndex = 0;
  await use(); // links the bench
  assert.equal(mc.forms.length, 0);
  await mc.tick(8);
  return mc.dimension.getEntities({ type: "slib:hologram" })[0];
}
const tap = async () => {
  mc.events.itemUse.forEach((f) => f({ source: player, itemStack: { typeId: "slib:wand" } }));
  const event = { player, itemStack: { typeId: "slib:wand" }, block: mc.getBlock(9, 9, 9), cancel: false };
  mc.events.playerInteractWithBlock.forEach((f) => f(event)); // the same tap, reported twice
  assert.equal(event.cancel, true);
  await mc.tick(8);
};
const lookAt = async (x, y, z) => { player.look = toward(player.eye, { x, y, z }); await mc.tick(4); };
const gizmos = () => mc.dimension.getEntities({ type: "slib:gizmo" });

test("dragging an arrow moves the hologram along that axis only", async () => {
  const hologram = await holdWand();
  assert.deepEqual(gizmos()[0].location, { x: 4.5, y: 65.5, z: 0.5 });
  await lookAt(6.5, 65.5, 0.5);
  assert.equal(gizmos()[0].getProperty("slib:hover"), 1);
  await tap();
  await lookAt(9.5, 67, 0.5);
  assert.deepEqual(hologram.location, { x: 5.5, y: 64, z: 0.5 });
  assert.equal(gizmos()[0].location.x, 7.5);
  await tap();
  await lookAt(20, 65.5, 0.5);
  assert.equal(hologram.location.x, 5.5, "dropped");
});

test("sneak and tap undoes a drag, and moving too far is refused", async () => {
  const hologram = await holdWand();
  await lookAt(4.5, 67.5, 0.5);
  await tap();
  await lookAt(4.5, 70.5, 0.5);
  assert.equal(hologram.location.y, 67);
  await lookAt(4.5, 500, 0.5);
  assert.ok(hologram.location.y <= 64 + 48);
  player.isSneaking = true;
  await tap();
  assert.equal(hologram.location.y, 64);
});

test("the center cube carries it, the round handle turns it", async () => {
  const hologram = await holdWand();
  await lookAt(4.5, 65.5, 0.5);
  await tap();
  player.sees = { block: mc.getBlock(20, 63, 10), face: "Up" };
  await mc.tick(4);
  assert.deepEqual(hologram.location, { x: 18.5, y: 64, z: 10.5 });
  await tap();
  player.eye = { x: 21, y: 66, z: 18 };
  await lookAt(20.5, 68.7, 10.5);
  await tap();
  assert.equal(hologram.getProperty("slib:rotation"), 1);
  assert.deepEqual(gizmos()[0].location, { x: 20.5, y: 65.5, z: 10.5 }, "turns around its middle");
});

test("the gizmo disappears with the wand, and is off while building", async () => {
  const hologram = await holdWand();
  await lookAt(6.5, 65.5, 0.5);
  player.selectedSlotIndex = 5;
  await mc.tick(4);
  assert.equal(gizmos().length, 0);
  await build();
  player.selectedSlotIndex = 0;
  await mc.tick(2);
  await tap();
  await lookAt(12, 65.5, 0.5);
  assert.equal(hologram.location.x, 2.5);
});

test("a mirrored build matches the mirrored hologram", async () => {
  mc.addStructure("slib:ell", [3, 1, 2], [
    [0, 0, 0, m("stone"), {}], [1, 0, 0, m("stone"), {}], [2, 0, 0, m("oak_stairs"), { weirdo_direction: 0 }], [0, 0, 1, m("stone"), {}],
  ]);
  mc.STRUCTURE_LIST.push({ name: "ell", title: "Ell", size: [3, 1, 2] });
  inventory.items[0] = Object.assign(inventory.getItem(2), { typeId: m("oak_stairs"), amount: 1 });
  await use();
  await press("Ell");
  player.selectedSlotIndex = 5;
  await use();
  await press("Mirror");
  await build();
  await mc.tick(30);
  assert.equal(mc.getBlock(2, 64, 0).permutation.getAllStates().weirdo_direction, 1);
  assert.equal(mc.getBlock(4, 64, 1).typeId, m("stone"));
  assert.equal(mc.getBlock(2, 64, 1).typeId, m("air"));
  await use();
  await press("Check for mistakes");
  assert.match(last(), /4 correct, 0 missing, §c0 wrong block§r, §e0 wrong/);
  mc.STRUCTURE_LIST.pop();
});

// ---- Scanner ----

test("makes safe names, and outlines stay on the region's edges", () => {
  assert.deepEqual(["Casa do João!", "  My--House 2 ", "???", "x".repeat(60)].map(toName), ["casa_do_joao", "my_house_2", "", "x".repeat(40)]);
  const points = outline(regionOf({ x: 3, y: 5, z: 1 }, { x: 0, y: 5, z: 40 }), 160);
  assert.ok(points.length > 40 && points.length <= 180, String(points.length));
  for (const p of points) {
    const edges = [p.x === 0 || p.x === 4, p.y === 5 || p.y === 6, p.z === 1 || p.z === 41];
    assert.ok(edges.filter(Boolean).length >= 2);
  }
});

/** One tap on a block arrives as two events. */
async function scan(x, y, z) {
  const itemStack = { typeId: "slib:scanner" };
  mc.events.itemUse.forEach((f) => f({ source: player, itemStack }));
  const event = { player, itemStack, block: mc.getBlock(x, y, z), cancel: false };
  mc.events.playerInteractWithBlock.forEach((f) => f(event));
  assert.equal(event.cancel, true);
  await mc.tick(12);
}
async function type(text) {
  mc.forms.pop().resolve({ formValues: [text] });
  await mc.tick(3);
}

test("scans a region and saves it in the world under a name", async () => {
  await scan(5, 64, 5);
  await scan(2, 66, 9);
  assert.equal(mc.forms.length, 0);
  await scan(0, 0, 0);
  assert.match(mc.forms.at(-1).bodyText, /4 x 3 x 5/);
  await press("Add a layer on top");
  await press("Save");
  await type("Big Barn");
  assert.deepEqual([...mc.worldStructures], [["slib_saved:big_barn", {
    from: { x: 2, y: 64, z: 5 }, to: { x: 5, y: 67, z: 9 }, options: { includeEntities: false, saveMode: "World" },
  }]]);
  assert.match(last(), /Saved Big Barn \(4 x 4 x 5\)/);
});

test("asks before replacing, and refuses regions that are too big or far away", async () => {
  mc.worldStructures.set("slib_saved:barn", "old");
  await scan(0, 64, 0);
  await scan(90, 64, 0);
  assert.match(last(), /biggest/);
  await scan(3, 64, 0);
  await scan(3, 64, 0);
  await press("Save");
  await type("barn");
  assert.equal(mc.worldStructures.get("slib_saved:barn"), "old");
  mc.dimension.loaded = () => false;
  await press("Replace");
  assert.match(last(), /too far away/);
  assert.equal(mc.worldStructures.get("slib_saved:barn"), "old");
  mc.dimension.loaded = () => true;
  await scan(3, 64, 0);
  await press("Save");
  await type("barn");
  await press("Replace");
  assert.notEqual(mc.worldStructures.get("slib_saved:barn"), "old");
});

test("tapping the air uses the block being looked at", async () => {
  player.sees = { block: mc.getBlock(7, 70, 7), face: "Up" };
  for (let i = 0; i < 2; i++) {
    mc.events.itemUse.forEach((f) => f({ source: player, itemStack: { typeId: "slib:scanner" } }));
    await mc.tick(12);
  }
  await scan(1, 1, 1);
  assert.match(mc.forms.at(-1).bodyText, /1 x 1 x 1/);
  await press("Start again");
});

test("creative players can take each tool once from the bench", async () => {
  await use();
  assert.ok(!mc.forms.at(-1).buttons.includes("Get tools"), "survival players craft them");
  await close();
  player.getGameMode = () => "Creative";
  for (let i = 0; i < 2; i++) {
    await use();
    await press("Get tools");
  }
  assert.deepEqual(inventory.items.filter((i) => i?.typeId.startsWith("slib:")).map((i) => i.typeId), ["slib:wand", "slib:scanner"]);
  assert.match(last(), /already have/);
});
