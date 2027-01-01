import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as mc from "./fake-minecraft.mjs";
import { compare, itemCount, itemFor, makeUnits, mirrorBlock, normalize, turnBlock } from "../packs/bench/behavior/scripts/blocks.js";
import { crewResources, workersFor } from "../scripts/lib/crew.mjs";
import { drawText, fitText, textWidth, twoLines } from "../scripts/lib/font.mjs";
import { BOARD_LAYOUT, boardResourceFiles } from "../scripts/lib/hologram.mjs";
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
  mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", { "slib:amount": 0, "slib:open": false, "slib:lever": false });
  bench = mc.getBlock(0, 64, 0);
  inventory = new mc.Container([undefined, [m("stone"), 64, "Keep me"], [m("stone"), 28], [m("oak_door"), 1], [m("dirt"), 5], undefined]);
  player = {
    id: `player-${++players}`, isValid: true, location: { x: 0, y: 64, z: 3 }, dimension: mc.dimension, selectedSlotIndex: 0,
    isSneaking: false, eye: { x: 2.5, y: 65.6, z: 8 }, look: { x: 0, y: 0, z: -1 }, links: {},
    getHeadLocation: () => player.eye, getViewDirection: () => player.look,
    getDynamicProperty: (k) => player.links[k], setDynamicProperty: (k, v) => { player.links[k] = v; },
    getBlockFromViewDirection: () => player.sees, getEntitiesFromViewDirection: () => (player.seesBoard ? [{ entity: player.seesBoard }] : []),
    getGameMode: () => "Survival", getComponent: () => ({ container: inventory }), playSound() {},
    onScreenDisplay: { setActionBar: (t) => mc.messages.push(t) }, sendMessage: (t) => mc.messages.push(t),
  };
  mc.players.splice(0, Infinity, player);
});

/** Taps the bench from the front, at a height in blocks: the blueprint is at 0.8 and the crate at 0.2. */
const tapAt = async (y) => {
  const { eye, look } = player;
  player.eye = { x: 0.5, y: 65.6, z: -1.5 };
  player.look = { x: 0, y: 64 + y - 65.6, z: y > 0.5 ? 2 : 1.6 };
  component.onPlayerInteract({ player, block: bench });
  await mc.tick(5);
  Object.assign(player, { eye, look });
};
const useBox = () => tapAt(0.2);
/** Opens the full menu, or the list of builds if none is shown yet. */
const use = async () => {
  await tapAt(0.8);
  if (mc.forms.at(-1)?.buttons.some((b) => b.startsWith("Move, turn and more"))) await press("Move, turn and more");
};
async function press(label) {
  const form = mc.forms.pop();
  const i = form.buttons.findIndex((b) => b.replace(/^( |§.)+/, "").startsWith(label));
  assert.ok(i >= 0, `no "${label}" in ${form.buttons}`);
  form.resolve({ selection: i });
  await mc.tick(5);
}
const close = async () => { mc.forms.pop().resolve({}); await mc.tick(); };
const placed = (id) => [...mc.blocks.values()].filter((p) => p.type.id === m(id)).length;
const last = () => mc.messages.at(-1);
const inside = () => JSON.parse([...mc.saved.values()][0] ?? "{}");
const filled = () => bench.permutation.getState("slib:amount") > 0;
/** Opens the book from the desk and shows a build. */
const pick = async (name) => { await press(name); await press("Show this build"); };
const show = async () => { await use(); await pick("Wall"); };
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
  await useBox();
  assert.equal(mc.forms.length, 0);
  assert.deepEqual(inside(), { [m("stone")]: 13 });
  assert.equal(inventory.items[2].amount, 15);
  assert.equal(filled(), true);
  assert.match(last(), /Stone: 13\/13/);
  await useBox(); // already full, so the menu opens
  assert.equal(mc.forms.length, 1);
  await close();
  player.selectedSlotIndex = 1; // named
  await useBox();
  assert.equal(mc.forms.length, 1);
  assert.equal(inventory.items[1].amount, 64);
  await close();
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
  await press("Storage box");
  assert.match(mc.forms.at(-1).bodyText, /14 items still needed/);
  await press("Put in all");
  assert.match(mc.forms.at(-1).bodyText, /Pull the lever/);
  assert.deepEqual(inside(), { [m("stone")]: 13, [m("oak_door")]: 1 });
  assert.equal(inventory.total(m("dirt")), 5);
  await press("Take items out");
  assert.deepEqual(inside(), {});
  assert.equal(inventory.total(m("oak_door")), 1);
  assert.equal(allStone(), 28);
  assert.equal(filled(), false);
  await close();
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
  await tapPart("lever");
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
  await press("Move, turn and more");
  assert.equal(shownText(mc.forms.at(-1).titleText), "Wall");
  await press("Choose another");
  await pick("Post");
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
  await pick("Ell");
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

test("players can take each tool once from the bench", async () => {
  for (let i = 0; i < 2; i++) {
    await use();
    await press("Get tools");
  }
  assert.deepEqual(inventory.items.filter((i) => i?.typeId.startsWith("slib:")).map((i) => i.typeId), ["slib:wand", "slib:scanner"]);
  assert.match(last(), /already have/);
});

const shownText = (t) => t.replace(/§./g, "").trim();

test("the book lists builds by folder, and shows the chosen one", async () => {
  const before = structuredClone(mc.STRUCTURE_LIST);
  mc.STRUCTURE_LIST.push({ name: "barn", title: "Barn", folder: "Farms", size: [1, 1, 1], blocks: 1, picture: true });
  await use();
  let form = mc.forms.at(-1);
  assert.equal(form.titleText, "§s§l§i§b§o§rWall");
  assert.deepEqual(form.buttons.slice(3).map(shownText), ["Farms (1)", `Other (${before.length})`, ...before.map((s) => s.title)]);
  assert.ok(form.buttons.slice(0, 3).every((b) => b.endsWith("§p§g")) && !form.buttons.slice(3).some((b) => b.includes("§p§g")));
  await press("Farms");
  await press("Barn");
  form = mc.forms.at(-1);
  assert.equal(shownText(form.titleText), "Barn");
  assert.equal(form.bodyText, "1 x 1 x 1\n1 blocks");
  assert.equal(form.icons[0], "textures/slib/build/barn");
  mc.forms.pop().resolve({ selection: 0 }); // the picture does the same as the button
  await mc.tick(5);
  assert.equal(mc.dimension.getEntities({ type: "slib:hologram" })[0].getDynamicProperty("structure"), "barn");
  mc.STRUCTURE_LIST.splice(0, mc.STRUCTURE_LIST.length, ...before);
});

test("simple menus have the same choices without the hidden codes", async () => {
  await show();
  await use();
  await press("Use simple menus");
  await press("Storage box");
  const form = mc.forms.at(-1);
  assert.deepEqual(form.buttons.map(shownText), ["Put in all", "More", "Stone\n0 of 13", "Oak Door\n0 of 1"]);
  assert.ok(![form.titleText, ...form.buttons].some((t) => /§[pgsx]/.test(t)));
  await press("Stone");
  assert.deepEqual(inside(), { [m("stone")]: 13 });
  await close();
});

test("sneaking and tapping puts in everything the build needs", async () => {
  await show();
  player.isSneaking = true;
  const event = { player, block: bench, itemStack: { typeId: m("dirt") }, cancel: false };
  mc.events.playerInteractWithBlock.forEach((f) => f(event));
  assert.equal(event.cancel, true, "the held block must not be placed");
  await mc.tick(5);
  assert.deepEqual(inside(), { [m("stone")]: 13, [m("oak_door")]: 1 });
  assert.match(last(), /Ready to build/);
  assert.equal(mc.forms.length, 0);
  assert.equal(filled(), true);
});

test("building puts on a show, and big builds stay quick", async () => {
  const size = [40, 5, 20];
  const all = [];
  for (let x = 0; x < 40; x++) for (let y = 0; y < 5; y++) for (let z = 0; z < 20; z++) all.push([x, y, z, m("bricks"), {}]);
  mc.addStructure("slib:block", size, all);
  mc.STRUCTURE_LIST.push({ name: "block", title: "Block", size });
  player.getGameMode = () => "Creative";
  mc.particles.length = 0;
  await use();
  await pick("Block");
  await use();
  await press("Auto-build");
  while (!mc.forms.length) await mc.tick(50);
  await press("Build");
  await mc.tick(90);
  assert.match(last(), /Build finished: 4000 placed/);
  assert.equal(placed("bricks"), 4000);
  const count = (id) => mc.particles.filter((p) => p.id === id).length;
  assert.equal(count("slib:burst"), 6, "five for the build, and one for the little fella that comes to look");
  assert.ok(count("slib:orb") > 100 && count("slib:orb") <= 81 * 3, String(count("slib:orb")));
  assert.ok(count("slib:spark") <= 81 * 8);
  const orb = mc.particles.find((p) => p.id === "slib:orb");
  assert.ok(mc.blocks.size && Number.isFinite(orb.vars["variable.to"].x));
  mc.STRUCTURE_LIST.pop();
});

// ---- Parts of the bench ----

const { boardPartAt, pagesOf, rowsOf, sheetOf } = await import("../packs/bench/behavior/scripts/board.js");
const { partAt, repairTouch } = await import("../packs/bench/behavior/scripts/parts.js");
/** Middles of the parts for a bench facing north, as they look in the game. */
const SPOTS = { box: [8, 5, 0], book: [8, 13, 6], lever: [1.6, 13, 6], tools: [14.4, 13, 6] };
const TURNS = { north: 0, west: 1, south: 2, east: 3 };
/** Turns a point around the block's middle, as the game does with the model. */
const turned = ([x, y, z], facing) => {
  let [a, b] = [x / 16 - 0.5, z / 16 - 0.5];
  for (let i = 0; i < TURNS[facing]; i++) [a, b] = [b, -a];
  return { x: a + 0.5, y: y / 16, z: b + 0.5 };
};

test("finds the tapped part whichever way the bench faces", () => {
  for (const facing of Object.keys(TURNS)) {
    for (const [part, spot] of Object.entries(SPOTS)) {
      for (const [ex, ez] of [[8, -28], [-10, -22], [26, -22]]) {
        const eye = turned([ex, 26, ez], facing);
        const target = turned(spot, facing);
        // The game reports where the line enters the block, not the part itself.
        const at = (t) => ({ x: eye.x + (target.x - eye.x) * t, y: eye.y + (target.y - eye.y) * t, z: eye.z + (target.z - eye.z) * t });
        let t = 0;
        while (t < 1 && !Object.values(at(t)).every((v) => v >= 0 && v <= 1)) t += 0.001;
        assert.equal(partAt(eye, at(t), facing), part, `${part}, facing ${facing}, seen from ${ex}`);
      }
    }
  }
});

const tapPart = async (part, touch = false) => {
  const facing = "south";
  mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", { ...bench.permutation.getAllStates(), "minecraft:cardinal_direction": facing });
  const eye = turned([8, 26, -28], facing);
  player.eye = { x: eye.x, y: 64 + eye.y, z: eye.z };
  const spot = turned(SPOTS[part], facing);
  player.look = toward(eye, spot);
  // With a crosshair, the wrong position the game reports (MCPE-223452) must not matter.
  let point = spot; // where the line enters the block
  for (let t = 1; Object.values(point).every((v) => v > 0.001 && v < 0.999) && t > 0; t -= 0.002) {
    point = { x: eye.x + (spot.x - eye.x) * t, y: eye.y + (spot.y - eye.y) * t, z: eye.z + (spot.z - eye.z) * t };
  }
  const wrong = { x: 1 - spot.x, y: spot.y, z: 1 - spot.z };
  if (touch) player.look = { x: 0, y: 1, z: 0 };
  player.inputInfo = { lastInputModeUsed: "Touch", touchOnlyAffectsHotbar: !touch };
  component.onPlayerInteract({ player, block: bench, face: part === "box" ? "South" : "Up", faceLocation: touch ? point : wrong });
  await mc.tick(5);
};
const state = (name) => bench.permutation.getState(`slib:${name}`);

test("the lever builds at once, glows while building, and stops a build", async () => {
  await show();
  await tapPart("lever");
  assert.equal(mc.forms.length, 0, "no questions when everything is ready");
  assert.equal(state("lever"), true);
  const some = placed("stone");
  assert.ok(some > 0 && some < 13);
  await tapPart("lever");
  assert.equal(state("lever"), false);
  assert.match(last(), /Building stopped/);
  await tapPart("lever");
  await mc.tick(60);
  assert.equal(placed("stone"), 13);
  assert.equal(state("lever"), false);
  assert.equal(allStone(), 28);
});

test("the lever explains what is wrong instead of building", async () => {
  await tapPart("lever");
  assert.match(last(), /Choose a build first/);
  await pick("Wall");
  inventory.items[2].amount = 10;
  await tapPart("lever");
  assert.match(mc.forms.at(-1).bodyText, /10\/13/);
  await close();
  inventory.items[2].amount = 28;
  mc.setBlock({ x: 2, y: 64, z: 0 }, m("diamond_block"));
  await tapPart("lever");
  assert.match(mc.forms.at(-1).bodyText, /1 block is in the way/);
  assert.equal(placed("stone"), 0);
});

test("touching works without a crosshair", async () => {
  await tapPart("book", true);
  await pick("Wall");
  await tapPart("box", true);
  assert.match(mc.forms.at(-1).titleText, /Storage: Wall/);
  await close();
});

test("repairs touch positions counted from the wrong corner", () => {
  assert.deepEqual(repairTouch({ x: -0.25, y: 1, z: 1.5 }, "Up"), { x: 0.75, y: 1, z: 0.5 });
  assert.deepEqual(repairTouch({ x: 0.25, y: 0.5, z: 0 }, "South"), { x: 0.25, y: 0.5, z: 1 });
});

test("the lever sparkles, more so while building", () => {
  mc.particles.length = 0;
  component.onTick({ block: bench });
  assert.deepEqual(mc.particles.map((p) => p.id).filter((id) => id !== "slib:mote"), ["minecraft:redstone_torch_dust_particle"]);
});

test("the storage box opens its lid and takes one kind at a time", async () => {
  await show();
  await tapPart("box");
  assert.equal(state("open"), true);
  const form = mc.forms.at(-1);
  assert.equal(form.buttons.length, 15, "12 slots and 3 buttons");
  assert.deepEqual(form.buttons.slice(0, 3).map(shownText), ["Stone\n0 of 13", "Oak Door\n0 of 1", ""]);
  assert.equal(form.icons[0], "textures/slib/item/stone");
  await press("Oak Door");
  assert.deepEqual(inside(), { [m("oak_door")]: 1 });
  assert.equal(state("open"), true, "stays open");
  assert.equal(state("amount") > 0, true);
  assert.equal(shownText(mc.forms.at(-1).buttons[1]), "Oak Door\n1 ready");
  await press("Take items out");
  assert.deepEqual(inside(), {});
  assert.equal(inventory.total(m("oak_door")), 1);
  await close();
  await mc.tick(2);
  assert.equal(state("open"), false);
});

test("the tool holder hands out tools and takes them back", async () => {
  const tools = () => inventory.items.filter((i) => i?.typeId.startsWith("slib:")).length;
  await tapPart("tools");
  assert.equal(tools(), 2);
  await tapPart("tools");
  assert.equal(tools(), 0);
  assert.equal(inventory.total(m("stone")), 92, "nothing else is touched");
});

test("a lever left on by closing the game goes back by itself", async () => {
  mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", { "slib:amount": 0, "slib:lever": true, "slib:open": true });
  component.onTick({ block: bench });
  assert.equal(state("lever"), false);
  assert.equal(state("open"), false);
});

test("the screens' layout files fit together and match the scripts", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const root = new URL("../packs/bench/resource/", import.meta.url);
  const read = (file) => JSON.parse(readFileSync(new URL(file, root), "utf8"));
  const forms = read("ui/slib_forms.json");
  const text = JSON.stringify(forms) + JSON.stringify(read("ui/server_form.json"));
  for (const [, name] of text.matchAll(/slib_ui\.(\w+)/g)) assert.ok(forms[name], `slib_ui.${name} is missing`);
  for (const [, file] of text.matchAll(/"(textures\/slib\/\w+)"/g)) assert.ok(existsSync(new URL(`${file}.png`, root)), `${file} is missing`);
  const { SLOTS_PER_BOX } = await import("../packs/bench/behavior/scripts/forms.js");
  const slots = forms.box.controls.find((c) => c.slots).slots;
  assert.equal(slots.grid_dimensions[0] * slots.grid_dimensions[1], SLOTS_PER_BOX);
  const places = (part) => [...JSON.stringify(forms[part]).matchAll(/"collection_index":(\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(places("box"), [0, 1, 2].map((i) => SLOTS_PER_BOX + i));
  assert.deepEqual(places("book_right"), [0, 1, 2]);
  const source = readFileSync(new URL("../packs/bench/behavior/scripts/forms.js", import.meta.url), "utf8");
  for (const [, code] of text.matchAll(/#(?:title|form_button)_text - '([^']+)'/g)) assert.ok(source.includes(code) || source.includes(code.replace("§s§l§i§b", "${LOOK}")), code);
  for (const look of [forms.book, forms.box]) assert.equal(look.visible, false, "hidden unless its title asks for it");
});

test("the full menu uses the book, and normal menus have a long title", async () => {
  await show();
  await use();
  const form = mc.forms.at(-1);
  assert.match(form.titleText, /^§s§l§i§b§o/);
  assert.deepEqual(form.buttons.slice(1, 3).map(shownText), ["Auto-build", "Choose another structure"]);
  await press("Next layer up");
  assert.match(mc.forms.at(-1).bodyText, /Layer shown: 1 of/, "stays on the page");
  await press("Use simple menus");
  assert.equal(mc.forms.at(-1).titleText, "Structure Bench: Wall");
  await close();
});

test("every spot on the front of the crate opens the storage, from near and far", () => {
  for (const facing of Object.keys(TURNS)) {
    for (const ex of [2, 8, 14]) for (const ez of [-8, -20, -50]) for (const x of [4, 8, 12]) for (const y of [0.5, 3, 6]) {
      assert.equal(partAt(turned([ex, 26, ez], facing), turned([x, y, 2.5], facing), facing), "box", `${facing}: from ${ex},${ez} to ${x},${y}`);
    }
    // The blueprint, from its front edge to its back edge.
    for (const [y, z] of [[10, 2.5], [12.4, 8], [14.5, 13]]) assert.equal(partAt(turned([8, 26, -12], facing), turned([8, y, z], facing), facing), "book");
  }
});

test("names the part under the crosshair once, not all the time", async () => {
  player.eye = { x: 0.5, y: 65.6, z: -1.5 };
  player.sees = { block: bench };
  player.look = { x: 0, y: -1.4, z: 1.6 };
  await mc.tick(12);
  assert.deepEqual(mc.messages, ["§6Storage"]);
  player.look = { x: 0, y: -0.8, z: 2 };
  await mc.tick(8);
  assert.deepEqual(mc.messages, ["§6Storage", "§9Blueprint"]);
});

/** Lets the bench look after itself for a while. */
const wait = async (ticks) => { for (let i = 0; i < ticks; i += 10) { component.onTick({ block: bench }); await mc.tick(10); } };
const hologram = () => mc.dimension.getEntities({ type: "slib:hologram" })[0];
const boards = () => mc.dimension.getEntities({ type: "slib:board" });
const withNeeds = async (run) => {
  const wall = mc.STRUCTURE_LIST.find((s) => s.name === "wall");
  wall.needs = [[m("stone"), 13], [m("oak_door"), 1]];
  try { await run(); } finally { delete wall.needs; }
};

test("the area turns red with crosses when something is in the way, and shows when a build is finished", async () => {
  await show();
  await wait(60);
  assert.equal(hologram().getProperty("slib:look"), 0);
  const { x, y, z } = hologram().location;
  mc.setBlock({ x: Math.floor(x), y, z: Math.floor(z) }, m("dirt"));
  player.spawnParticle = (id, at, vars) => mc.particles.push({ id, at, vars });
  mc.particles.length = 0;
  await wait(60);
  assert.equal(hologram().getProperty("slib:look"), 1);
  const cross = mc.particles.find((p) => p.id === "slib:cross");
  assert.ok(cross.vars["variable.size"] >= 0.3 && cross.vars["variable.size"] <= 0.5);
  assert.ok(mc.messages.includes("§eClear §c1 block§e marked with an X"));
  await tapAt(0.8); await close();
  mc.setBlock({ x: Math.floor(x), y, z: Math.floor(z) }, m("air"));
  await wait(60);
  assert.equal(hologram().getProperty("slib:look"), 0);
  assert.equal(mc.messages.filter((t) => t.startsWith("§aAll clear")).length, 1);
  await build();
  await mc.tick(60);
  await wait(60);
  assert.equal(hologram().getProperty("slib:look"), 2);
  await wait(260);
  assert.equal(hologram().getProperty("slib:look"), 3, "the box goes away after a while");
});

test("the materials board stands beside the bench, fills up, and opens the storage", () => withNeeds(async () => {
  await show();
  await wait(60);
  const [board] = boards();
  assert.equal(boards().length, 1);
  assert.deepEqual(board.location, { x: -1.05, y: 64, z: 0.5 }, "on the side without the hologram");
  assert.deepEqual([0, 1].map((i) => board.getProperty(`slib:row${i}`)), [0, 0]);
  assert.equal(board.getProperty("slib:pages"), 1);
  player.selectedSlotIndex = 2;
  mc.events.playerInteractWithEntity.forEach((f) => f({ player, target: board }));
  await mc.tick(5);
  await wait(60);
  assert.deepEqual([0, 1].map((i) => board.getProperty(`slib:row${i}`)), [-1, 0]);
  player.selectedSlotIndex = 0;
  mc.events.entityHitEntity.forEach((f) => f({ damagingEntity: Object.assign(player, { typeId: "minecraft:player" }), hitEntity: board }));
  await mc.tick(5);
  assert.match(mc.forms.at(-1).titleText, /Storage: Wall/);
  await close();
  mc.STRUCTURE_LIST.find((s) => s.name === "wall").needs = [[m("oak_door"), 1]];
  await wait(20);
  assert.deepEqual([0, 1].map((i) => board.getProperty(`slib:row${i}`)), [0, -2], "no old rows");
  mc.setBlock({ x: -1, y: 65, z: 0 }, m("stone"));
  await wait(20);
  assert.equal(boards().length, 0, "no room");
  mc.setBlock({ x: -1, y: 65, z: 0 }, m("air"));
  await wait(20);
  assert.equal(boards().length, 1);
  mc.setBlock({ x: 0, y: 64, z: 0 }, m("air"));
  component.onBreak({ block: bench });
  assert.equal(boards().length + mc.dimension.getEntities({ type: "slib:hologram" }).length, 0);
}));

test("rows show amounts until nothing is lacking, a page at a time", () => {
  const needs = [["a", 100], ["b", 10], ["c", 20000], ...Array.from({ length: 6 }, (_, i) => [`x${i}`, 1])];
  const needed = new Map([["a", 100], ["b", 5], ["c", 20000], ["x5", 1]]);
  assert.deepEqual(rowsOf(needs, 0, needed, new Map([["a", 50], ["c", 19999]])), [50, 5, 9999, -1, -1, -1, -1, -1]);
  assert.deepEqual(rowsOf(needs, 1, needed, new Map()), [0, -2, -2, -2, -2, -2, -2, -2]);
  assert.equal(pagesOf({ needs }), 2);
  assert.equal(pagesOf({}), 0);
  assert.equal(sheetOf([{ needs }, {}, { needs }], 2, 1), 3);
});

test("finds the board's arrows whichever way it faces", () => {
  for (const [facing, look] of Object.entries({ north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] })) {
    const [lx, lz] = look;
    const right = { x: -lz, z: lx }; // of someone looking that way
    const at = (across, up = 1.3) => boardPartAt({ x: -2 * lx + right.x * across, y: up, z: -2 * lz + right.z * across }, { x: lx, y: 0, z: lz }, facing);
    assert.deepEqual([-0.9, -0.5, 0, 0.5, 0.9, 1.2].map((x) => at(x)), [-1, 0, 0, 0, 1, undefined], facing);
    assert.equal(at(0, 2.6), undefined);
    const behind = { x: 2 * lx + right.x * 0.9, y: 1.3, z: 2 * lz + right.z * 0.9 };
    assert.equal(boardPartAt(behind, { x: -lx, y: 0, z: -lz }, facing), 0, "no arrows at the back");
    assert.equal(boardPartAt(behind, { x: lx, y: 0, z: lz }, facing), undefined, "looking away");
  }
});

test("the arrows turn the board's pages, once per tap", () => withNeeds(async () => {
  const wall = mc.STRUCTURE_LIST.find((s) => s.name === "wall");
  wall.needs = [...wall.needs, ...Array.from({ length: 16 }, (_, i) => [m(`extra_${i}`), 1])];
  bench.setPermutation(bench.permutation.withState("minecraft:cardinal_direction", "north"));
  await show();
  await wait(60);
  const [board] = boards();
  const aim = (across) => { // the front looks north, so right is west
    player.eye = { x: board.location.x - across, y: 65.3, z: -2 };
    player.look = { x: 0, y: 0, z: 1 };
  };
  const tap = () => mc.events.playerInteractWithEntity.forEach((f) => f({ player, target: board }));
  const sheet = () => board.getProperty("slib:sheet");
  const first = sheet();
  assert.equal(board.getProperty("slib:pages"), 3);
  aim(0.9);
  player.seesBoard = board;
  mc.messages.length = 0;
  await mc.tick(5);
  assert.deepEqual(mc.messages.filter((t) => /page/.test(t)), ["§6Next page"]);
  tap(); tap();
  assert.equal(sheet(), first + 1, "a hit and a touch count once");
  await mc.tick(5);
  tap();
  assert.equal(sheet(), first + 2);
  assert.deepEqual([0, 1, 2].map((i) => board.getProperty(`slib:row${i}`)), [-1, -1, -2], "shows its rows at once");
  await mc.tick(5);
  tap();
  assert.equal(sheet(), first, "goes round");
  await mc.tick(5);
  aim(-0.9);
  tap();
  assert.equal(sheet(), first + 2);
  await wait(20);
  assert.equal(sheet(), first + 2, "stays on its page");
  assert.equal(mc.forms.length, 0);
  aim(0);
  tap();
  await mc.tick(5);
  assert.match(mc.forms.at(-1).titleText, /Storage: Wall/);
  await close();
}));

test("the board's parts stay on its paper, and every picture has a name", () => {
  const files = boardResourceFiles(["wall_0", "wall_1"]);
  const read = (name) => JSON.parse(new TextDecoder().decode(files[name]));
  const [{ bones }] = read("models/entity/slib_board.geo.json")["minecraft:geometry"];
  const paper = bones[0].cubes.at(-1);
  const shown = bones.filter(({ name }) => /^(ready|d)\d/.test(name));
  assert.equal(shown.length, 8 + 8 * 4 * 10);
  for (const { cubes: [{ origin, size, uv }] } of shown) {
    for (const i of [0, 1]) assert.ok(origin[i] >= paper.origin[i] && origin[i] + size[i] <= paper.origin[i] + paper.size[i]);
    const { uv: from, uv_size: by } = uv.north;
    assert.ok(from[1] >= BOARD_LAYOUT.paper.h && from[0] + by[0] <= BOARD_LAYOUT.sheet && from[1] + by[1] <= BOARD_LAYOUT.sheet, "drawn below the paper");
  }
  const { row } = BOARD_LAYOUT;
  assert.ok(row(7).y + row(7).h <= BOARD_LAYOUT.paper.h && row(7).x + row(7).w <= BOARD_LAYOUT.paper.w);
  assert.deepEqual(read("entity/slib_board.entity.json")["minecraft:client_entity"].description.textures, { sheet_0: "textures/slib/board/wall_0", sheet_1: "textures/slib/board/wall_1" });
  assert.ok(boardResourceFiles([])["entity/slib_board.entity.json"], "packs without pictures still load");
});

// ---- Workers ----

/** Runs the animation's own formulas, a frame at a time. */
function crewStage(size) {
  const made = crewResources([size]);
  const { bones } = JSON.parse(new TextDecoder().decode(made.files["animations/slib_crew.animation.json"])).animations["animation.slib.crew_0"];
  const rad = Math.PI / 180;
  const math = {
    ...Object.fromEntries(["min", "max", "abs", "floor"].map((n) => [n, Math[n]])),
    sin: (a) => Math.sin(a * rad), cos: (a) => Math.cos(a * rad), atan2: (a, b) => Math.atan2(a, b) / rad,
    clamp: (x, a, b) => Math.min(b, Math.max(a, x)), lerp: (a, b, t) => a + (b - a) * t, pow: Math.pow, min_angle: (a) => ((((a + 180) % 360) + 360) % 360) - 180,
  };
  const props = { "slib:crew": 1, "slib:at_x": 0, "slib:at_y": 0, "slib:at_z": 0 };
  const q = { life_time: 0, delta_time: 1 / 30, property: (n) => props[n] };
  const v = {};
  const run = (code) => new Function("v", "q", "math", `${code}`)(v, q, math);
  made.initialize.forEach(run);
  const think = new Function("v", "q", "math", made.pre_animation.join("\n"));
  const places = Object.entries(bones).filter(([name]) => /^worker_\d$/.test(name)).map(([, b]) => new Function("v", "q", "math", `return { at: [${b.position}], yaw: ${b.rotation[1]}, scale: ${b.scale[0]} }`));
  return {
    props,
    after(seconds, each = () => {}) {
      let now;
      for (let i = 0; i < seconds * 30; i++) {
        q.life_time += q.delta_time;
        think(v, q, math);
        now = places.map((f) => f(v, q, math));
        each(now);
      }
      return now;
    },
  };
}

test("workers fly smoothly and stay outside the build", () => {
  for (const size of [[1, 1, 1], [5, 3, 1], [12, 9, 20], [64, 40, 30]]) {
    const stage = crewStage(size);
    const [halfX, halfZ] = [size[0] * 8, size[2] * 8];
    let last;
    stage.after(40, (now) => {
      assert.equal(now.length, workersFor(size));
      for (const { at: [x, y, z], yaw } of now) {
        assert.ok([x, y, z, yaw].every(Number.isFinite));
        assert.ok(Math.abs(x) > halfX + 5 || Math.abs(z) > halfZ + 5, `inside at ${x}, ${z}`);
        assert.ok(y >= 0 && y <= Math.max(16, size[1] * 16 + 4));
      }
      if (last) {
        now.forEach(({ at, yaw }, n) => {
          assert.ok(Math.hypot(...at.map((a, k) => a - last[n].at[k])) * 30 < 16 * 14, "no jumps"); // blocks a second
          assert.ok(Math.abs(yaw - last[n].yaw) < 25, "no sudden turns");
        });
      }
      last = now;
    });
  }
});

test("workers gather around the block being placed, and shrink away when they leave", () => {
  const size = [12, 9, 20];
  const stage = crewStage(size);
  stage.after(2);
  Object.assign(stage.props, { "slib:crew": 2, "slib:at_x": 10, "slib:at_y": 4, "slib:at_z": 3 });
  const s = 1.5;
  for (const { at: [x, y, z] } of stage.after(3)) {
    // The model's middle is 8 - 8w, 8d - 8, and block x, z has its middle at -16x, 16z.
    const block = [-160 - (8 - 8 * 12), 64, 48 - (8 * 20 - 8)];
    assert.ok(Math.abs(Math.hypot(x - block[0], z - block[2]) - 15 * s) < 1, `${x}, ${z}`);
    assert.ok(y > block[1] + 8 && y < block[1] + 24);
  }
  stage.props["slib:crew"] = 0;
  assert.ok(stage.after(3)[0].scale < 0.01);
});

test("workers look at the block they are placing, and both of their models have the same joints", () => {
  const stage = crewStage([5, 3, 1]);
  Object.assign(stage.props, { "slib:crew": 2, "slib:at_x": 2, "slib:at_y": 1 });
  for (const { at: [x, , z], yaw } of stage.after(4)) {
    const ahead = [x - 10 * Math.sin(yaw * Math.PI / 180), z - 10 * Math.cos(yaw * Math.PI / 180)];
    assert.ok(Math.hypot(...ahead) < Math.hypot(x, z) - 5, `${x}, ${z} facing ${yaw}`);
  }
  const { files } = crewResources([[5, 3, 1]]);
  const [body, glow] = JSON.parse(new TextDecoder().decode(files["models/entity/slib_crew.geo.json"]))["minecraft:geometry"];
  const joints = ({ bones }) => bones.map(({ name, parent, pivot }) => ({ name, parent, pivot }));
  assert.deepEqual(joints(body), joints(glow));
  assert.ok(!body.bones.some(({ name }) => /wing|low|-/.test(name)));
  const sides = ["left", "right"].map((side) => glow.bones.find(({ name }) => name === `worker_0_leg_${side}`).cubes);
  const edge = (cubes, pick, far) => pick(...cubes.map(({ origin, size }) => origin[0] + (far ? size[0] : 0)));
  assert.ok(edge(sides[1], Math.min, false) - edge(sides[0], Math.max, true) > 0.6, "a clear gap between the legs' outlines");
  const { bones } = JSON.parse(new TextDecoder().decode(files["animations/slib_crew.animation.json"])).animations["animation.slib.crew_0"];
  assert.deepEqual(Object.keys(bones).filter((n) => !body.bones.some((b) => b.name === n)), []);
});

test("the board's letters all have even rows, and long names fit", () => {
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/+.-'?") {
    const dots = [];
    drawText({ fillRect: (x, y) => dots.push([x, y]) }, c, 0, 0, 1);
    assert.ok(dots.length && dots.every(([x, y]) => x < textWidth(c) && y < 8), c);
  }
  assert.equal(textWidth("Oak"), 16);
  assert.deepEqual(twoLines("Oak Planks", 84), ["Oak Planks"]);
  assert.deepEqual(twoLines("Polished Blackstone Brick Stairs", 84).length, 2);
  for (const line of twoLines("Waxed Weathered Cut Copper Stairs", 84)) assert.ok(textWidth(line) <= 84, line);
  assert.ok(textWidth(fitText("Extraordinarilylongword", 60)) <= 60);
});

test("workers are told what to do, and can be hidden", async () => {
  const doing = () => hologram().getProperty("slib:crew");
  await show();
  await wait(60);
  assert.equal(doing(), 1);
  await tapPart("lever");
  assert.equal(doing(), 2);
  await mc.tick(60);
  assert.deepEqual(["x", "y", "z"].map((a) => hologram().getProperty(`slib:at_${a}`)).every((n) => n >= 0 && n < 5), true);
  await wait(60);
  assert.equal(doing(), 3, "cheering");
  await wait(260);
  assert.equal(doing(), 0);
  mc.setBlock({ ...hologram().location, x: Math.floor(hologram().location.x), z: Math.floor(hologram().location.z) }, m("air"));
  await wait(60);
  assert.equal(doing(), 1, "back when there is work");
  await use();
  await press("Hide workers");
  await close();
  await wait(20);
  assert.equal(doing(), 0);
});

test("workers go to the right block however the hologram is turned", async () => {
  const { sendCrew } = await import("../packs/bench/behavior/scripts/hologram.js");
  for (let turns = 0; turns < 4; turns++) {
    const props = { "slib:rotation": turns };
    sendCrew({ getProperty: (n) => props[n], setProperty: (n, v) => { props[n] = v; } }, rotate({ x: 4, y: 2, z: 7 }, turns));
    assert.deepEqual([props["slib:at_x"], props["slib:at_y"], props["slib:at_z"]], [4, 2, 7]);
  }
});

test("blocks that only need turning get an arrow, and hidden blocks get no mark", async () => {
  const { showMarks } = await import("../packs/bench/behavior/scripts/magic.js");
  player.spawnParticle = (id, at, vars) => mc.particles.push({ id, at, vars });
  player.eye = { x: 0.5, y: 70.5, z: 10 };
  mc.particles.length = 0;
  showMarks(mc.dimension, "slib:cross", [0, 1, 2].map((z) => ({ x: 0, y: 70, z })));
  assert.equal(mc.particles.length, 1, "only the front one of a row");
  await show();
  const { x, y, z } = hologram().location;
  mc.setBlock({ x: Math.floor(x) + 2, y, z: Math.floor(z) }, m("oak_door"), { upper_block_bit: false, "minecraft:cardinal_direction": "south" });
  mc.particles.length = 0;
  await wait(60);
  assert.ok(mc.particles.some((p) => p.id === "slib:turn") && !mc.particles.some((p) => p.id === "slib:cross"));
  assert.equal(hologram().getProperty("slib:look"), 0, "not red");
  await tapPart("lever");
  assert.ok(mc.messages.some((t) => /need turning/.test(t)));
  await close();
});

test("the crosshair decides, whatever place the game reports and whichever way the bench faces", async () => {
  const seen = { box: /Storage/, book: /Wall/, lever: /Choose a build first/, tools: /took the wand/ };
  for (const facing of Object.keys(TURNS)) {
    for (const [part, expected] of Object.entries(seen)) {
      mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", { ...bench.permutation.getAllStates(), "minecraft:cardinal_direction": facing });
      inventory.items[0] = inventory.items[5] = undefined;
      mc.messages.length = 0;
      const eye = turned([8, 26, -20], facing);
      const spot = turned(SPOTS[part], facing);
      player.eye = { ...eye, y: 64 + eye.y };
      player.look = toward(eye, spot);
      player.inputInfo = { lastInputModeUsed: "Touch", touchOnlyAffectsHotbar: false }; // as phones may report it
      component.onPlayerInteract({ player, block: bench, face: "Up", faceLocation: { x: 1 - spot.x, y: 1, z: 1 - spot.z } });
      await mc.tick(5);
      assert.match([...mc.messages, mc.forms.at(-1)?.titleText].join(), expected, `${part}, facing ${facing}`);
      if (mc.forms.length) await close();
    }
  }
});

test("the drawer looks fuller as items go in, and stays that way when closed", async () => {
  await show();
  await wait(60);
  assert.equal(state("amount"), 0);
  const slot = (n) => { inventory.items[2] = Object.assign(inventory.getItem(2) ?? inventory.getItem(1), { amount: n, nameTag: undefined }); player.selectedSlotIndex = 2; };
  for (const [n, look] of [[2, 1], [6, 2]]) {
    slot(n);
    await useBox();
    await wait(20);
    assert.equal(state("amount"), look);
  }
  slot(28);
  await tapAt(0.2);
  player.selectedSlotIndex = 3;
  await tapAt(0.2);
  await wait(20);
  assert.equal(state("amount"), 3);
  assert.equal(state("open"), false);
});

test("the bench's recipe is complete and expensive", async () => {
  const { readFile } = await import("node:fs/promises");
  const { pattern, key } = JSON.parse(await readFile(new URL("../packs/bench/behavior/recipes/bench.json", import.meta.url), "utf8"))["minecraft:recipe_shaped"];
  assert.deepEqual([...new Set(pattern.join(""))].sort(), Object.keys(key).sort());
  const count = (id) => [...pattern.join("")].filter((c) => key[c].item === m(id)).length;
  assert.deepEqual(["netherite_ingot", "diamond", "redstone_block"].map(count), [1, 2, 2]);
});

/** Runs with a build of a chest at the west end and a hopper at the east end. */
const withShop = async (run) => {
  const shop = { name: "shop", title: "Shop", size: [3, 1, 1], stock: [
    [0, 0, 0, [[0, m("dirt"), 3], [5, m("stone"), 2, "Filter"]], 1],
    [2, 0, 0, [[4, m("dirt"), 1]]],
  ] };
  mc.inventories.clear();
  mc.STRUCTURE_LIST.push(shop);
  mc.addStructure("slib:shop", [3, 1, 1], [[0, 0, 0, m("chest"), {}], [2, 0, 0, m("hopper"), {}]]);
  try {
    await use();
    await pick("Shop");
    await run();
  } finally { mc.STRUCTURE_LIST.splice(mc.STRUCTURE_LIST.indexOf(shop), 1); }
};
const insideOf = (x) => {
  const { location: l } = mc.entities.find((e) => e.isValid && e.typeId === "slib:hologram");
  return mc.getBlock(Math.floor(l.x) + x, l.y, Math.floor(l.z)).getComponent("minecraft:inventory").container;
};

test("auto-build fills containers with the player's items, once", () => withShop(async () => {
  inventory.items[0] = { typeId: m("chest"), amount: 1 };
  inventory.items[5] = { typeId: m("hopper"), amount: 1 };
  await build();
  await mc.tick(40);
  assert.match(mc.messages.find((t) => /finished/.test(t)), /2 placed, 2 containers filled\.\n.*1 special/s);
  const chest = insideOf(0);
  assert.deepEqual([chest.items[0].typeId, chest.items[0].amount, chest.items[5].amount, chest.items[5].nameTag], [m("dirt"), 3, 2, "Filter"]);
  assert.equal(insideOf(2).items[4].amount, 1);
  assert.equal(inventory.total(m("dirt")), 1, "5 dirt, of which 4 were needed");
  assert.equal(inventory.total(m("stone")), 64 + 26);
  assert.deepEqual(inside(), {});
  // Items that a hopper moved on aren't put in again.
  chest.items[0] = undefined;
  await use();
  await press("Auto-build");
  assert.match(mc.forms.at(-1).bodyText, /Nothing left to place/);
  await close();
  assert.equal(inventory.total(m("dirt")), 1);
}));

test("missing contents don't stop a build, and can be added later", () => withShop(async () => {
  inventory.items[0] = { typeId: m("chest"), amount: 1 };
  inventory.items[5] = { typeId: m("hopper"), amount: 1 };
  inventory.items[4] = { typeId: m("dirt"), amount: 3 };
  await build();
  await mc.tick(40);
  assert.match(mc.messages.find((t) => /finished/.test(t)), /1 container filled.*1 container couldn't be filled yet/s);
  assert.equal(insideOf(2).items[4], undefined, "nothing is put in half");
  inventory.items[4] = { typeId: m("dirt"), amount: 2 };
  await use();
  await press("Auto-build");
  assert.match(mc.forms.at(-1).bodyText, /^Fill the containers\?/);
  await press("Build");
  await mc.tick(40);
  assert.equal(insideOf(2).items[4].amount, 1);
}));

test("creative fills for free, never replaces items, and filling can be turned off", () => withShop(async () => {
  player.getGameMode = () => "Creative";
  await use();
  await press("Leave containers empty");
  await close();
  await build();
  await mc.tick(40);
  assert.equal(insideOf(0).items[0], undefined);
  insideOf(0).items[0] = { typeId: m("diamond"), amount: 1 };
  await use();
  await press("Fill containers");
  await close();
  await build();
  await mc.tick(40);
  assert.equal(insideOf(0).items[0].typeId, m("diamond"));
  assert.equal(insideOf(0).items[5].amount, 2);
  assert.equal(inventory.total(m("dirt")), 5);
}));

test("contents go to the right place in mirrored and turned builds", () => withShop(async () => {
  const shown = mc.entities.find((e) => e.isValid && e.typeId === "slib:hologram");
  const { toFill } = await import("../packs/bench/behavior/scripts/stock.js");
  const shop = mc.STRUCTURE_LIST.find((s) => s.name === "shop");
  const spots = () => toFill(shown, shop).map(({ pos }) => [pos.x - Math.floor(shown.location.x), pos.z - Math.floor(shown.location.z)]);
  assert.deepEqual(spots(), [[0, 0], [2, 0]]);
  shown.setProperty("slib:mirrored", true);
  assert.deepEqual(spots(), [[2, 0], [0, 0]]);
  shown.setProperty("slib:rotation", 1);
  assert.deepEqual(spots().map((p) => p.map((n) => n + 0)), [[0, 2], [0, 0]]);
}));
