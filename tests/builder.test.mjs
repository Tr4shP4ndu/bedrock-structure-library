import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as mc from "./fake-minecraft.mjs";
import { DIRECTIONS, MAX_LINE, pickLine, step } from "../packs/bench/behavior/scripts/line.js";

const { startBuilders } = await import("../packs/bench/behavior/scripts/builder.js");
startBuilders();
const m = (name) => `minecraft:${name}`;
const towards = (eye, { x, y, z }) => {
  const [dx, dy, dz] = [x + 0.5 - eye.x, y + 0.5 - eye.y, z + 0.5 - eye.z], far = Math.hypot(dx, dy, dz);
  return { x: dx / far, y: dy / far, z: dz / far };
};

let player, inventory, said;
const aim = (at) => { player.look = towards(player.eye, at); };
const tapBlock = async (x, y, z) => {
  const event = { player, block: mc.getBlock(x, y, z), itemStack: { typeId: "slib:builder" } };
  for (const f of mc.events.playerInteractWithBlock) f(event);
  assert.ok(event.cancel);
  await mc.tick(8);
};
const tapAir = async () => {
  for (const f of mc.events.itemUse) f({ source: player, itemStack: { typeId: "slib:builder" } });
  await mc.tick(10);
};
const at = (x, y, z) => mc.getBlock(x, y, z).typeId;
const placed = (name) => [...mc.blocks.values()].filter((p) => p.type.id === m(name)).length;
let n = 0;
beforeEach(async () => {
  mc.blocks.clear(); mc.entities.forEach((e) => (e.isValid = false)); mc.dropped.length = 0; mc.inventories.clear(); mc.messages.length = 0;
  await mc.tick(20);
  inventory = new mc.Container([["slib:builder", 1], [m("stone"), 5, "Keep me"], [m("stone"), 6], [m("stone"), 6], undefined]);
  player = { id: `p${n++}`, isValid: true, isSneaking: false, dimension: mc.dimension, selectedSlotIndex: 0, location: { x: 0.5, y: 64, z: 8.5 }, eye: { x: 0.5, y: 65.6, z: 8.5 }, mode: "Survival",
    getGameMode: () => player.mode, getHeadLocation: () => player.eye, getViewDirection: () => player.look, getBlockFromViewDirection: () => undefined,
    getComponent: () => ({ container: inventory }), playSound() {}, spawnParticle: (id) => mc.particles.push({ id }), onScreenDisplay: { setActionBar: (t) => (said = t) }, sendMessage: (t) => mc.messages.push(t) };
  mc.players.splice(0, Infinity, player);
  mc.dimension.spawnEntity("slib:helper", { x: 2, y: 65, z: 8 }).setDynamicProperty("owner", player.id);
  mc.setBlock({ x: 0, y: 64, z: 0 }, m("stone"), {});
});

test("a line ends at the block that is looked at, in all 26 directions", () => {
  assert.equal(DIRECTIONS.length, 26);
  const from = { x: 0, y: 70, z: 0 }, eye = { x: 3.3, y: 74.1, z: 7.7 };
  for (const direction of DIRECTIONS) {
    for (const length of [1, 3, 9]) assert.deepEqual(pickLine(from, eye, towards(eye, step(from, direction, length))), { direction, length });
  }
  assert.equal(pickLine(from, eye, towards(eye, from)), undefined);
  const { length } = pickLine(from, { x: 0.5, y: 71.6, z: 0.5 }, { x: 1, y: 0, z: 0 });
  assert.ok(length <= MAX_LINE);
});

test("copies a block and builds a line with the player's items, then goes on from its end", async () => {
  await tapBlock(0, 64, 0);
  aim({ x: 5, y: 64, z: 0 });
  await mc.tick(8);
  assert.match(said, /5 Stone.*Tap to build/);
  await tapAir();
  assert.equal(placed("stone"), 6);
  assert.equal(at(5, 64, 0), m("stone"));
  assert.equal(inventory.total(m("stone")), 5 + 7, "named items are kept");
  aim({ x: 5, y: 68, z: 0 });
  await tapAir();
  assert.equal(at(5, 68, 0), m("stone"));
  assert.equal(inventory.total(m("stone")), 5 + 3);
});

test("stops when the items run out, and never replaces a block", async () => {
  await tapBlock(0, 64, 0);
  aim({ x: 20, y: 64, z: 0 });
  await mc.tick(45);
  assert.match(said, /12 of 20/);
  await tapAir();
  await mc.tick(20);
  assert.equal(placed("stone"), 13);
  assert.equal(inventory.total(m("stone")), 5);
  player.mode = "Creative";
  mc.setBlock({ x: 12, y: 64, z: -3 }, m("dirt"), {});
  aim({ x: 12, y: 64, z: -6 });
  await tapAir();
  assert.equal(at(12, 64, -2), m("stone"));
  assert.equal(at(12, 64, -3), m("dirt"));
  assert.equal(at(12, 64, -4), m("air"));
});

test("sneaking undoes the line, gives the items back, and then lets go of the block", async () => {
  await tapBlock(0, 64, 0);
  aim({ x: 4, y: 64, z: 0 });
  await tapAir();
  mc.setBlock({ x: 2, y: 64, z: 0 }, m("dirt"), {});
  player.isSneaking = true;
  await tapAir();
  assert.equal(placed("stone"), 1);
  assert.equal(at(2, 64, 0), m("dirt"), "a changed block stays");
  assert.equal(inventory.total(m("stone")), 5 + 12 - 1);
  await tapAir();
  player.isSneaking = false;
  await mc.tick(45);
  assert.match(said, /Tap a block to copy/);
});

test("in Survival it needs the player's own little fella, and Creative doesn't", async () => {
  mc.dimension.getEntities({ type: "slib:helper" })[0].setDynamicProperty("owner", "friend");
  await tapBlock(0, 64, 0);
  assert.match(said, /needs your little fella/);
  aim({ x: 3, y: 64, z: 0 });
  await tapAir();
  assert.equal(placed("stone"), 1);
  player.mode = "Creative";
  await tapBlock(0, 64, 0);
  await tapAir();
  assert.equal(placed("stone"), 4);
  assert.equal(inventory.total(m("stone")), 17);
});

test("refuses what can't be in a line, and doesn't bury players", async () => {
  player.mode = "Creative";
  mc.setBlock({ x: 1, y: 64, z: 0 }, m("oak_door"), { upper_block_bit: false });
  await tapBlock(1, 64, 0);
  assert.match(said, /Tap a block to copy|can't be built/);
  await tapBlock(0, 64, 0);
  aim({ x: 0, y: 64, z: 7 });
  player.eye = { x: 6.5, y: 65.6, z: 4.5 };
  aim({ x: 0, y: 64, z: 12 });
  await tapAir();
  await mc.tick(10);
  assert.equal(at(0, 64, 7), m("stone"));
  assert.equal(at(0, 64, 8), m("air"));
});
