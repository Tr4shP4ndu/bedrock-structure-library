import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as mc from "./fake-minecraft.mjs";
import { helperResourceFiles } from "../scripts/lib/helper.mjs";

const { HELPER, helpersVisit, onBuilt, setHelpersVisit, startHelpers } = await import("../packs/bench/behavior/scripts/helpers.js");
startHelpers();

let player, bench, inventory;
const helpers = () => mc.dimension.getEntities({ type: HELPER });
const tap = async (helper) => {
  for (const f of mc.events.playerInteractWithEntity) f({ player, target: helper });
  await mc.tick(3);
};
const random = Math.random;
beforeEach(() => {
  Math.random = random;
  mc.saved.clear(); mc.blocks.clear(); mc.messages.length = 0;
  mc.entities.forEach((e) => (e.isValid = false));
  const links = {};
  inventory = new mc.Container([undefined, undefined]);
  player = { id: "me", typeId: "minecraft:player", isValid: true, isSneaking: false, dimension: mc.dimension, mode: "Survival", getGameMode: () => player.mode,
    getDynamicProperty: (k) => links[k], setDynamicProperty: (k, v) => { links[k] = v; }, sendMessage: (t) => mc.messages.push(t),
    getComponent: () => ({ container: inventory }), playSound() {}, onScreenDisplay: { setActionBar() {} } };
  mc.players.splice(0, Infinity, player);
  mc.setBlock({ x: 0, y: 64, z: 0 }, "slib:bench", {});
  bench = mc.getBlock(0, 64, 0);
});

test("the first large build always brings a little fella, and later ones sometimes", () => {
  onBuilt(player, bench, 29);
  onBuilt(player, bench, 0);
  assert.equal(helpers().length, 0);
  Math.random = () => 0.99;
  onBuilt(player, bench, 30);
  assert.equal(helpers().length, 1);
  assert.match(mc.messages.at(-1), /Amethyst Shard/);
  Math.random = () => 0;
  onBuilt(player, bench, 500);
  assert.equal(helpers().length, 1, "one visitor at a time");
  helpers()[0].remove();
  Math.random = () => 0.3;
  onBuilt(player, bench, 500);
  assert.equal(helpers().length, 0);
  Math.random = () => 0.2;
  onBuilt(player, bench, 500);
  assert.equal(helpers().length, 1);
});

test("a visitor leaves after five minutes, unless it is tamed", async () => {
  onBuilt(player, bench, 30);
  await mc.tick(295 * 20);
  assert.equal(helpers().length, 1);
  await mc.tick(10 * 20);
  assert.equal(helpers().length, 0);

  Math.random = () => 0;
  onBuilt(player, bench, 30);
  const [helper] = helpers();
  await tap(helper);
  assert.equal(helper.getDynamicProperty("owner"), undefined, "a tap without a shard does nothing");
  helper.isTamed = true;
  await tap(helper);
  assert.equal(helper.getDynamicProperty("owner"), "me");
  assert.match(mc.messages.at(-1), /You have a little fella/);
  assert.equal(inventory.total("slib:camera"), 1, "it gives its camera");
  inventory.items.fill(undefined);
  player.isSneaking = true;
  const event = { player, target: helper, cancel: false };
  for (const f of mc.events.beforeTouch) f(event);
  assert.ok(event.cancel, "sneaking doesn't make it sit");
  assert.equal(inventory.total("slib:camera"), 1, "and gives another");
  const count = mc.messages.length;
  await tap(helper);
  assert.equal(mc.messages.length, count, "only said once");
  await mc.tick(600 * 20);
  assert.equal(helpers().length, 1);
});

test("visits can be turned off, which leaves pets alone", () => {
  onBuilt(player, bench, 30);
  const pet = mc.dimension.spawnEntity(HELPER, { x: 1, y: 64, z: 1 });
  setHelpersVisit(false);
  assert.deepEqual(helpers(), [pet]);
  Math.random = () => 0;
  onBuilt(player, bench, 30);
  assert.equal(helpers().length, 1);
  setHelpersVisit(true);
  assert.equal(helpersVisit(), true);
});

test("pets nearby cheer for a while when a build is done", async () => {
  const near = mc.dimension.spawnEntity(HELPER, { x: 5, y: 64, z: 1 }), far = mc.dimension.spawnEntity(HELPER, { x: 90, y: 64, z: 1 });
  onBuilt(player, bench, 3);
  assert.equal(near.getProperty("slib:cheer"), true);
  assert.ok(!far.getProperty("slib:cheer"));
  await mc.tick(85);
  assert.equal(near.getProperty("slib:cheer"), false);
});

test("only its owner can let one go, by sneaking and hitting it in Creative", () => {
  const pet = mc.dimension.spawnEntity(HELPER, { x: 1, y: 64, z: 1 });
  pet.setDynamicProperty("owner", "me");
  const hit = (who) => mc.events.entityHitEntity.forEach((f) => f({ damagingEntity: who, hitEntity: pet }));
  hit(player);
  player.isSneaking = true;
  hit(player);
  player.mode = "Creative";
  hit({ ...player, id: "friend" });
  assert.equal(pet.isValid, true);
  hit(player);
  assert.equal(pet.isValid, false);
});

test("its moves use joints that its models have", () => {
  const read = (name) => JSON.parse(new TextDecoder().decode(helperResourceFiles()[name]));
  const [body, glow, cushion] = read("models/entity/slib_helper.geo.json")["minecraft:geometry"].map((m) => m.bones.map(({ name }) => name));
  assert.deepEqual(body, glow);
  for (const name of Object.keys(read("animations/slib_helper.animation.json").animations["animation.slib.helper"].bones)) assert.ok(body.includes(name) || cushion.includes(name), name);
});

/** Runs what the game works out every frame. */
function think() {
  const { scripts } = JSON.parse(new TextDecoder().decode(helperResourceFiles()["entity/slib_helper.entity.json"]))["minecraft:client_entity"].description;
  const turn = (f) => (a) => f((a * Math.PI) / 180);
  const math = { min: Math.min, max: Math.max, exp: Math.exp, sin: turn(Math.sin), cos: turn(Math.cos), mod: (a, b) => a % b, lerp: (a, b, t) => a + (b - a) * t, clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
    random_integer: (a, b) => a + Math.floor(Math.random() * (b - a + 1)) };
  const v = {}, q = { delta_time: 0.05, modified_move_speed: 0, is_sitting: 0, property: () => q.cheers };
  const run = (lines) => new Function("v", "q", "math", lines.join("\n"))(v, q, math);
  run(scripts.initialize);
  return { v, q, pass: (ticks) => { for (let i = 0; i < ticks; i++) run(scripts.pre_animation); } };
}

test("it faces forward again after cheering", () => {
  const { v, q, pass } = think();
  for (const ticks of [7, 20]) {
    q.cheers = true;
    pass(ticks);
    assert.ok(v.party > 20);
    q.cheers = false;
    pass(60);
    assert.ok(Math.min(v.party, 360 - v.party) < 0.1, String(v.party));
  }
});

test("the cushion pops up when it sits down and goes away when it gets up, with a random trick", () => {
  const { v, q, pass } = think();
  pass(40);
  assert.equal(v.pop, 0);
  const tricks = [new Set(), new Set()];
  for (let i = 0; i < 200; i++) {
    q.is_sitting = true;
    pass(1);
    tricks[0].add(v.trick);
    pass(4);
    assert.ok(v.pop > 0.9 && v.sit < 0.1, "the cushion is there before it sits");
    pass(60);
    assert.ok(Math.abs(v.pop - 1) < 0.01 && v.sit > 0.95 && v.turned === 360);
    q.is_sitting = false;
    pass(1);
    tricks[1].add(v.trick);
    pass(60);
    assert.ok(v.pop === 0 && v.sit < 0.05 && v.cheer < 0.05 && v.turned === 360);
  }
  assert.deepEqual(tricks.map((t) => [...t].sort()), [[0, 1, 2, 3], [0, 1, 2, 3, 4]]);
});
