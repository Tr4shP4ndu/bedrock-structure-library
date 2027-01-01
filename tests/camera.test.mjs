import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as mc from "./fake-minecraft.mjs";
import { frontOf, nextTurn, placedFrom, turnsOf } from "../packs/bench/behavior/scripts/turning.js";

const { askToBuild, isInCamera, startCamera, startCameras } = await import("../packs/bench/behavior/scripts/camera.js");
startCameras();
const m = (name) => `minecraft:${name}`;
const resolve = globalThis.__fake["@minecraft/server"].BlockPermutation.resolve;
globalThis.__fake["@minecraft/server"].BlockPermutation.resolve = (id, states) => {
  if (!/stone|dirt|stairs|bed$|sand|observer|unpowered/.test(id)) throw new Error("not a block");
  return resolve(id, states ?? (id.endsWith("observer") ? { "minecraft:facing_direction": "south", powered_bit: false } : id.endsWith("stairs") ? { weirdo_direction: 3, upside_down_bit: false } : {}));
};

let player, inventory, said, locked, view, stick, jumps, pet, n = 0;
const tapAir = async () => {
  for (const f of mc.events.itemUse) f({ source: player, itemStack: { typeId: "slib:camera" } });
  await mc.tick(8);
};
/** Asks the little fella, which is beside the block that the tests build on. */
const begin = async () => {
  askToBuild(player, pet);
  await mc.tick(8);
};
const tapBlock = async (x, y, z, blockFace = "Up") => {
  const event = { player, blockFace, block: mc.getBlock(x, y, z), itemStack: { typeId: "slib:camera" } };
  for (const f of mc.events.playerInteractWithBlock) f(event);
  assert.ok(event.cancel);
  await mc.tick(8);
};
const shown = (type) => mc.dimension.getEntities({ type });
const cursor = () => { const { x, y, z } = shown("slib:cursor")[0].location; return [x - 0.5, y, z - 0.5]; };
const at = (x, y, z) => mc.getBlock(x, y, z).typeId;

beforeEach(() => {
  mc.blocks.clear(); mc.inventories.clear(); mc.messages.length = 0; mc.dropped.length = 0;
  mc.entities.forEach((e) => (e.isValid = false));
  inventory = new mc.Container([["slib:camera", 1], [m("stone"), 2], [m("oak_stairs"), 5], [m("red_bed"), 1], [m("apple"), 1], undefined, [m("dirt"), 3, "Mine"], undefined, undefined]);
  locked = new Set(); view = undefined; stick = { x: 0, y: 0 }; jumps = false; said = "";
  const links = {};
  player = { id: `c${n++}`, isValid: true, isSneaking: false, dimension: mc.dimension, selectedSlotIndex: 0, location: { x: 0.5, y: 64, z: 0.5 }, yaw: 0, mode: "Survival",
    getGameMode: () => player.mode, getHeadLocation: () => ({ x: 0.5, y: 65.6, z: 0.5 }), getViewDirection: () => ({ x: 0, y: 0, z: 1 }), getRotation: () => ({ x: 0, y: player.yaw }),
    getComponent: () => ({ container: inventory }), playSound() {}, onScreenDisplay: { setActionBar: (t) => (said = t) }, sendMessage: (t) => mc.messages.push(t), teleport: (l) => { player.location = l; },
    getDynamicProperty: (k) => links[k], setDynamicProperty: (k, v) => { links[k] = v; },
    camera: { setCamera: (_, o) => { view = o.location; }, clear: () => { view = undefined; } },
    inputPermissions: { setPermissionCategory: (c, on) => (on ? locked.delete(c) : locked.add(c)) },
    inputInfo: { getMovementVector: () => stick, getButtonState: (b) => (b === "Jump" && jumps ? "Pressed" : "Released") } };
  mc.players.splice(0, Infinity, player);
  pet = mc.dimension.spawnEntity("slib:helper", { x: 0.5, y: 64.2, z: 5.5 });
  pet.setDynamicProperty("owner", player.id);
  mc.setBlock({ x: 0, y: 63, z: 5 }, m("stone"), {});
});

test("starts where the little fella is, and an empty slot gives everything back", async () => {
  await begin();
  assert.ok(isInCamera(player));
  assert.deepEqual(cursor(), [0, 64, 5]);
  assert.deepEqual(view, { x: 0.5, y: 64.5, z: -2.5 }, "looks at the block from eight blocks away");
  assert.equal(locked.size, 3);
  player.selectedSlotIndex = 5;
  await mc.tick(2);
  assert.ok(!isInCamera(player) && view === undefined && locked.size === 0);
  assert.equal(shown("slib:cursor").length, 0);
});

test("flies smoothly for as long as a button is held, then settles on a whole block", async () => {
  await begin();
  jumps = true;
  await mc.tick(20);
  jumps = false;
  await mc.tick(20);
  const [, high] = cursor();
  assert.ok(high >= 69 && high <= 72, `up to ${high}`);
  player.isSneaking = true;
  await mc.tick(10);
  player.isSneaking = false;
  await mc.tick(20);
  assert.ok(cursor()[1] < high - 1);
  stick = { x: 0, y: 1 };
  player.yaw = 45; // south-west
  await mc.tick(20);
  stick = { x: 0, y: 0 };
  await mc.tick(20);
  const [x, , z] = cursor();
  assert.ok(x <= -5 && Math.abs(x + (z - 5)) <= 1, `diagonal to ${x}, ${z}`);
  assert.ok(Math.abs(view.y - Math.floor(view.y) - 0.5) < 0.01);
  stick = { x: 0, y: 1 };
  player.yaw = 0;
  await mc.tick(300);
  assert.equal(cursor()[2], 5 + 24, "stops at the edge");
  assert.deepEqual(player.location, { x: 0.5, y: 64, z: 0.5 });
});

test("a quick press moves one block", async () => {
  await begin();
  for (const [button, height] of [["Jump", 65], ["Jump", 66], ["Sneak", 65]]) {
    for (const f of mc.events.buttons) f({ player, button, newButtonState: "Pressed" });
    await mc.tick(25);
    assert.equal(cursor()[1], height);
  }
});

test("sneaking before the start doesn't count as going down", async () => {
  player.isSneaking = true;
  await begin();
  await mc.tick(20);
  assert.equal(cursor()[1], 64);
});

test("places blocks from the inventory, and takes its own away again", async () => {
  await begin();
  await tapAir();
  assert.equal(at(0, 64, 5), m("stone"));
  assert.equal(inventory.total(m("stone")), 1);
  await tapBlock(9, 9, 9); // where the finger lands doesn't matter
  assert.equal(at(0, 64, 5), m("air"));
  assert.equal(inventory.total(m("stone")), 2);
  await tapAir();
  mc.setBlock({ x: 0, y: 64, z: 5 }, m("dirt"), {});
  await tapAir();
  assert.equal(at(0, 64, 5), m("dirt"), "what someone else placed stays");
});

const swing = async (swingSource = "Attack") => {
  for (const f of mc.events.swings) f({ player, swingSource });
  await mc.tick(8);
};

test("the attack button turns the block, and that is remembered", async () => {
  inventory.items[5] = { typeId: m("observer"), amount: 9, maxAmount: 64 };
  await begin();
  player.selectedSlotIndex = 5;
  await mc.tick(4);
  const facing = (x = 0) => mc.getBlock(x, 64, 5).permutation.getState("minecraft:facing_direction");
  const arrow = () => shown("slib:cursor")[0].getProperty("slib:facing");
  assert.equal(arrow(), 4, "south");
  await swing();
  assert.equal(arrow(), 5, "west");
  await swing("Interact");
  assert.equal(arrow(), 5, "tapping isn't turning");
  player.yaw = 180;
  player.selectedSlotIndex = 5; // picking it again turns it too
  await mc.tick(8);
  await tapAir();
  assert.equal(facing(), "up", "the view doesn't change it");
  await swing();
  assert.equal(facing(), "down", "a placed block is turned where it is");
  assert.equal(inventory.total(m("observer")), 8);
  await tapAir();
  assert.equal(at(0, 64, 5), m("air"));
  inventory.items[4] = undefined;
  player.selectedSlotIndex = 4;
  await mc.tick(2);
  player.selectedSlotIndex = 0;
  await begin();
  player.selectedSlotIndex = 5;
  await mc.tick(4);
  await tapAir();
  assert.equal(facing(), "down", "also the next time");
});

test("turning goes through every direction once, and the arrow shows the front", () => {
  const all = (id, states) => {
    let block = { id: m(id), states };
    const seen = [];
    for (let i = 0; i < turnsOf(block).length; i++) seen.push((block = nextTurn(block).block));
    assert.equal(new Set(seen.map((b) => JSON.stringify(b.states))).size, turnsOf(block).length);
    return seen.map(frontOf);
  };
  assert.deepEqual(all("sticky_piston", { facing_direction: 1 }).sort(), ["down", "east", "north", "south", "up", "west"]);
  assert.equal(frontOf({ id: m("piston"), states: { facing_direction: 2 } }), "south");
  assert.equal(all("hopper", { facing_direction: 0 }).length, 5);
  assert.equal(all("oak_stairs", { weirdo_direction: 0, upside_down_bit: false }).length, 8);
  assert.equal(all("oak_log", { pillar_axis: "y" }).length, 3);
  assert.equal(all("oak_slab", { "minecraft:vertical_half": "bottom" }).length, 2);
  assert.equal(all("crafter", { crafting: false, orientation: "up_north" }).length, 12);
  assert.equal(all("grindstone", { attachment: "standing", direction: 0 }).length, 12);
  assert.equal(all("lantern", { hanging: false }).length, 2);
  assert.equal(all("furnace", { "minecraft:cardinal_direction": "south" }).length, 4);
  const front = (id, states) => frontOf(placedFrom({ id: m(id), states }, 0) ?? { id: "", states: {} }); // looking south
  assert.equal(front("furnace", { "minecraft:cardinal_direction": "south" }), "north", "faces the player");
  assert.equal(front("observer", { "minecraft:facing_direction": "down" }), "south", "watches what the player looks at");
  assert.equal(nextTurn({ id: m("stone"), states: {} }), undefined);
});

test("picking a block keeps the camera in hand", async () => {
  await begin();
  player.selectedSlotIndex = 2;
  await mc.tick(4);
  assert.equal(player.selectedSlotIndex, 0);
  assert.match(said, /Oak Stairs x5/);
  for (const [slot, why] of [[3, /by hand/], [6, /name/]]) {
    player.selectedSlotIndex = slot;
    await mc.tick(4);
    assert.match(said, why);
    assert.ok(isInCamera(player));
  }
  player.selectedSlotIndex = 4;
  await mc.tick(4);
  assert.match(said, /Apple has to be placed/);
  player.selectedSlotIndex = 5;
  await mc.tick(1);
  assert.ok(!isInCamera(player), "an empty slot leaves");
});

test("runs out of blocks in Survival, but not in Creative", async () => {
  await begin();
  for (let i = 0; i < 3; i++) {
    await tapAir();
    stick = { x: 1, y: 0 };
    await mc.tick(8);
    stick = { x: 0, y: 0 };
    await mc.tick(20);
  }
  const count = () => [...mc.blocks.values()].filter((p) => p.type.id === m("stone")).length - 1;
  assert.equal(count(), 2);
  player.mode = "Creative";
  await tapAir();
  assert.equal(count(), 3);
});

test("stays inside a selected area", async () => {
  startCamera(player, { region: { min: { x: 2, y: 64, z: 2 }, max: { x: 5, y: 66, z: 9 } } });
  jumps = true;
  stick = { x: 1, y: 1 };
  await mc.tick(100);
  assert.deepEqual(cursor(), [5, 66, 9]);
});

test("needs the little fella in Survival", async () => {
  pet.location = { x: 90, y: 64, z: 0 };
  startCamera(player, {});
  assert.ok(!isInCamera(player));
  assert.match(said, /little fella/);
});

test("the leave button is there while the camera is on", async () => {
  await begin();
  assert.equal(inventory.items[8].typeId, "slib:leave");
  assert.equal(inventory.items[8].lockMode, "slot");
  player.selectedSlotIndex = 8;
  await mc.tick(1);
  assert.ok(!isInCamera(player));
  assert.equal(inventory.total("slib:leave"), 0);
});

test("a full hotbar makes room for both buttons, and gets its items back", async () => {
  const items = [...["stone", "dirt", "sand", "apple", "stone", "stone", "stone", "stone", "oak_sign"].map(m), m("dirt"), undefined, undefined];
  const ids = () => inventory.items.map((item) => item?.typeId);
  inventory = new mc.Container(items.map((id) => id && [id, 7]));
  player.selectedSlotIndex = 2;
  await begin();
  assert.deepEqual([ids()[8], ids()[3], ids()[10], ids()[11]], ["slib:leave", "slib:camera", m("oak_sign"), m("apple")], "blocks stay, other things move");
  assert.equal(player.selectedSlotIndex, 3);
  player.selectedSlotIndex = 8;
  await mc.tick(1);
  assert.deepEqual(ids(), items);
  assert.equal(player.selectedSlotIndex, 2, "and the same item is in hand");
  inventory.items[10] = { typeId: m("dirt"), amount: 1, maxAmount: 64 };
  const before = ids();
  await begin();
  assert.ok(!isInCamera(player));
  assert.match(said, /inventory is too full/);
  assert.deepEqual(ids(), before, "room for only one changes nothing");
  assert.equal(shown("slib:cursor").length, 0);
});

test("a controller steps through the blocks, past everything else, and to the leave button", async () => {
  player.inputInfo.lastInputModeUsed = "Gamepad";
  inventory.items[5] = { typeId: m("observer"), amount: 9, maxAmount: 64 };
  await begin();
  const press = async (way) => {
    player.selectedSlotIndex = (player.selectedSlotIndex + way + 9) % 9;
    await mc.tick(4);
    assert.ok(isInCamera(player));
    assert.equal(player.selectedSlotIndex, 0);
    return said;
  };
  assert.match(said, /Stone/);
  assert.match(await press(1), /Oak Stairs/);
  assert.match(await press(1), /Observer/, "past the bed and the apple");
  assert.match(await press(1), /Leave the camera/);
  assert.match(await press(1), /Stone/, "round again");
  assert.match(await press(-1), /Leave the camera/);
  await tapAir();
  assert.ok(!isInCamera(player));
  assert.equal(at(0, 64, 5), m("air"), "nothing was placed");
});

test("being hurt, or joining again, gives the view back", async () => {
  await begin();
  for (const f of mc.events.entityHurt) f({ hurtEntity: player });
  assert.ok(!isInCamera(player) && locked.size === 0);
  player.setDynamicProperty("slib:inCamera", true);
  locked.add(4);
  inventory.items[5] = { typeId: "slib:leave", amount: 1 };
  for (const f of mc.events.playerSpawn) f({ player, initialSpawn: true });
  assert.equal(inventory.total("slib:leave"), 0);
  assert.ok(locked.size === 0 && !player.getDynamicProperty("slib:inCamera"));
});

/** Like the real game: some blocks list their direction twice, and the old name wins. */
async function withOldNames(work) {
  const fake = globalThis.__fake["@minecraft/server"], before = fake.BlockPermutation.resolve;
  const NUMBERS = ["down", "up", "north", "south", "west", "east"];
  fake.BlockPermutation.resolve = (id, states = {}) => {
    const name = /observer/.test(id) ? "minecraft:facing_direction" : /furnace/.test(id) ? "minecraft:cardinal_direction" : undefined;
    if (!name) return before(id, states);
    const way = NUMBERS[states.facing_direction] ?? states[name] ?? "south";
    return resolve(id, { [name]: way, facing_direction: NUMBERS.indexOf(way) });
  };
  try {
    await work(fake);
  } finally {
    fake.BlockPermutation.resolve = before;
  }
}

for (const [name, state, ways] of [["observer", "minecraft:facing_direction", 6], ["furnace", "minecraft:cardinal_direction", 4]]) {
  test(`turns a placed ${name}, which has its direction under two names`, () => withOldNames(async () => {
    inventory.items[5] = { typeId: m(name), amount: 9, maxAmount: 64 };
    await begin();
    player.selectedSlotIndex = 5;
    await mc.tick(4);
    await tapAir();
    const seen = new Set();
    for (let i = 0; i < ways; i++) {
      await swing();
      seen.add(mc.getBlock(0, 64, 5).permutation.getState(state));
    }
    assert.equal(seen.size, ways);
    assert.equal(mc.messages.length, 1, "only the welcome");
    await tapAir();
    assert.equal(at(0, 64, 5), m("air"), "it is still the player's own");
  }));
}

test("the check in the game goes through every block", () => withOldNames(async (fake) => {
  const check = async () => {
    for (const f of mc.events.scripts) f({ id: "slib:check_blocks", sourceEntity: { ...player, typeId: "minecraft:player" } });
    await mc.tick(3);
    return mc.messages.at(-1);
  };
  fake.BlockTypes.getAll = () => ["observer", "furnace", "stone"].map((name) => ({ id: m(name) }));
  assert.match(await check(), /2 blocks in 10 directions.*All of them turn/);
}));

test("a bed or a cushion doesn't close the camera", async () => {
  inventory.items[4] = { typeId: m("red_cushion"), amount: 1, maxAmount: 64 };
  await begin();
  player.selectedSlotIndex = 4;
  await mc.tick(4);
  assert.ok(isInCamera(player));
  assert.match(said, /Red Cushion has to be placed by hand/);
  assert.equal(player.selectedSlotIndex, 0);
});

test("a cake that was eaten from doesn't come back whole", async () => {
  const fake = globalThis.__fake["@minecraft/server"].BlockPermutation, before = fake.resolve;
  fake.resolve = (id, states) => (id.endsWith("cake") ? resolve(id, { bite_counter: 0, ...states }) : before(id, states));
  try {
    inventory.items[5] = { typeId: m("cake"), amount: 1, maxAmount: 1 };
    await begin();
    player.selectedSlotIndex = 5;
    await mc.tick(4);
    await tapAir();
    const block = mc.getBlock(0, 64, 5);
    assert.equal(block.typeId, m("cake"));
    block.setPermutation(block.permutation.withState("bite_counter", 2));
    await tapAir();
    assert.equal(at(0, 64, 5), m("cake"));
    assert.equal(inventory.total(m("cake")), 0);
  } finally {
    fake.resolve = before;
  }
});

test("a repeater is a block too", async () => {
  inventory.items[5] = { typeId: m("repeater"), amount: 2, maxAmount: 64 };
  await begin();
  player.selectedSlotIndex = 5;
  await mc.tick(4);
  await tapAir();
  assert.equal(at(0, 64, 5), m("unpowered_repeater"));
  assert.equal(inventory.total(m("repeater")), 1);
});

test("in Survival, taking a block away needs the right tool and wears it down", async () => {
  const tool = (typeId, damage, level = 0) => {
    const durability = { damage, maxDurability: 100, unbreakable: false, getDamageChance: (n) => 100 / (n + 1) };
    return { typeId: m(typeId), amount: 1, maxAmount: 1, getComponent: (n) => (n === "minecraft:durability" ? durability : { getEnchantment: () => level && { level } }), durability };
  };
  inventory.getItem = (i) => inventory.items[i];
  mc.tags[m("stone")] = ["minecraft:is_pickaxe_item_destructible", "minecraft:iron_tier_destructible"];
  const random = Math.random;
  try {
    await begin();
    await tapAir();
    inventory.items[4] = tool("iron_axe", 0);
    inventory.items[5] = tool("stone_pickaxe", 0);
    inventory.items[7] = tool("iron_pickaxe", 99);
    await tapAir();
    assert.equal(at(0, 64, 5), m("stone"), "wrong kind, too weak, and about to break");
    assert.match(said, /need a iron pickaxe|need an iron pickaxe/);
    const best = (inventory.items[8] = tool("diamond_pickaxe", 10)), good = (inventory.items[7] = tool("iron_pickaxe", 50, 1));
    inventory.items[6] = undefined; // room for the block
    Math.random = () => 0.4;
    await mc.tick(40);
    assert.match(said, /Iron Pickaxe, 49 uses left/);
    await tapAir();
    assert.equal(at(0, 64, 5), m("air"));
    assert.equal(inventory.total(m("stone")), 2, "the block comes back");
    assert.deepEqual([good.durability.damage, best.durability.damage], [51, 10]);
    await tapAir();
    Math.random = () => 0.6;
    await tapAir();
    assert.equal(good.durability.damage, 51, "Unbreaking spares it half of the time");
    await tapAir();
    player.mode = "Creative";
    inventory.items[7] = inventory.items[8] = undefined;
    await tapAir();
    assert.equal(at(0, 64, 5), m("air"), "Creative needs nothing");
  } finally {
    Math.random = random;
    delete mc.tags[m("stone")];
  }
});

test("the little fella builds beside the box, and its real self stays where it is", async () => {
  await begin();
  const [builder] = shown("slib:builder");
  assert.equal(pet.getProperty("slib:away"), true);
  stick = { x: 0, y: 1 };
  await mc.tick(40);
  stick = { x: 0, y: 0 };
  await mc.tick(40);
  const box = cursor(), { x, y, z } = builder.location;
  assert.ok(Math.abs(x - (box[0] - 1)) < 0.1 && Math.abs(z - (box[2] + 0.5)) < 0.1 && Math.abs(y - box[1]) < 0.2, `beside it, at ${x}, ${y}, ${z}`);
  assert.deepEqual(pet.location, { x: 0.5, y: 64.2, z: 5.5 });
  mc.setBlock({ x: Math.floor(x), y: box[1], z: Math.floor(z) }, m("stone"), {});
  await mc.tick(60);
  assert.ok(builder.location.x > box[0] + 1, "goes to the other side when something is in the way");
  await tapAir();
  assert.equal(builder.getProperty("slib:cheer"), true);
  await mc.tick(20);
  assert.equal(builder.getProperty("slib:cheer"), false);
  player.selectedSlotIndex = 8;
  await mc.tick(1);
  assert.equal(shown("slib:builder").length, 0);
  assert.equal(pet.getProperty("slib:away"), false);
  assert.equal(inventory.total("slib:camera"), 0, "nothing stays behind");
});

test("the edge only shows when it is near, and only around the box", async () => {
  const dots = [];
  player.spawnParticle = (id, at, variables) => id === "slib:edge" && dots.push({ ...at, strength: variables["variable.strength"] });
  await begin();
  await mc.tick(20);
  assert.equal(dots.length, 0, "in the middle");
  stick = { x: 0, y: 1 };
  await mc.tick(200);
  assert.match(said, /This is the edge/);
  dots.length = 0;
  await mc.tick(10);
  assert.ok(dots.length > 10 && dots.length < 50, String(dots.length));
  assert.ok(dots.every(({ z, strength }) => z === 5 + 24 + 1 && strength > 0 && strength <= 1));
  stick = { x: 0, y: 0 };
  await mc.tick(20);
  assert.doesNotMatch(said, /edge/);
});

test("a camera from an older version goes away and tells what to do now", async () => {
  await tapBlock(0, 63, 5);
  assert.ok(!isInCamera(player));
  assert.equal(inventory.total("slib:camera"), 0);
  assert.match(said, /Sneak and tap your little fella/);
});

test("in Creative any block can be turned and taken away, but not a bench or a full chest", async () => {
  const stairs = () => mc.setBlock({ x: 0, y: 64, z: 5 }, m("oak_stairs"), { weirdo_direction: 3, upside_down_bit: false });
  stairs();
  await begin();
  await swing();
  await tapAir();
  assert.deepEqual(mc.getBlock(0, 64, 5).permutation.getAllStates(), { weirdo_direction: 3, upside_down_bit: false }, "Survival leaves it alone");
  player.mode = "Creative";
  await mc.tick(40);
  assert.match(said, /take this block away/);
  await swing();
  assert.notDeepEqual(mc.getBlock(0, 64, 5).permutation.getAllStates(), { weirdo_direction: 3, upside_down_bit: false });
  const before = inventory.total(m("oak_stairs"));
  await tapAir();
  assert.equal(at(0, 64, 5), m("air"));
  assert.equal(inventory.total(m("oak_stairs")), before, "nothing for free");
  for (const id of ["slib:bench", m("chest")]) {
    mc.setBlock({ x: 0, y: 64, z: 5 }, id, {});
    Object.defineProperty(mc.getBlock(0, 64, 5).getComponent("minecraft:inventory")?.container ?? {}, "emptySlotsCount", { value: 26 });
    await tapAir();
    assert.equal(at(0, 64, 5), id);
  }
});
