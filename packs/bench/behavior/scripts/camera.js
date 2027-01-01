// The Free Camera: the player stays where they are, while the view circles a block that flies around and builds.
// It uses the free camera and not the orbit camera, because that one jumps inside the blocks it can't see through.
import { BlockPermutation, BlockTypes, ButtonState, EasingType, EntitySwingSource, InputButton, InputMode, InputPermissionCategory, ItemLockMode, ItemStack, system, world } from "@minecraft/server";
import { CHANGES_ALONE, EMPTY, itemCount, mustPlaceByHand, placedAs, turnBlock, withoutOldNames } from "./blocks.js";
import { prettyName } from "./build.js";
import { hasPetNear } from "./helpers.js";
import { buildsForFree, countInventory, giveItems, takeItems, usableItem } from "./items.js";
import { getLoadedBlock } from "./plan.js";
import { findTool, toolFor, toolName, wearTool } from "./tools.js";
import { TURN_STATES, frontOf, nextTurn, placedFrom, turnsOf } from "./turning.js";

/** @import { Block, Dimension, Entity, Player, Vector3 } from "@minecraft/server" */
/** @import { BlockData, States } from "./blocks.js" */
/** @import { Region } from "./region.js" */
/** @typedef {{ block: BlockData, item: string, count: number, isFree: boolean }} Placed */
/**
 * @typedef {object} Session
 * @property {Dimension} dimension
 * @property {Region} region where the block may go
 * @property {number} slot the hotbar slot of the tool, which stays in hand so that every tap is noticed
 * @property {Vector3} at the middle of the flying block
 * @property {Vector3} speed blocks per tick
 * @property {Entity} cursor shows the block that a tap is for
 * @property {Vector3} home where the player stands
 * @property {string} [item] the item that is placed
 * @property {BlockData} [block] the block it makes, turned the way the player wants
 * @property {Map<string, Placed>} placed
 * @property {number} picked the hotbar slot of that item, or of the leave button for a controller
 * @property {{ way: number, tick: number }} step the last step through the hotbar with a controller or a mouse wheel
 * @property {{ hotbar: number, bag: number, id: string } | undefined} moved what made room for the leave button
 * @property {boolean} waitsForSneak the player was sneaking already, so that doesn't count as going down yet
 * @property {{ Jump: number, Sneak: number }} pressed when each button was last pressed
 * @property {number} lastTap
 * @property {number} lastTurn
 * @property {string} [note]
 * @property {number} noteUntil
 */

export const CAMERA = "slib:camera";
const LEAVE = "slib:leave"; // in the hotbar while the camera is on
const CURSOR = "slib:cursor";
const TURNS = "slib:turns"; // how the player last turned each kind of block
const MAX_TURNS = 100;
const DISTANCE = 8; // from the camera to the block
const FRONTS = ["", "down", "up", "north", "south", "west", "east"]; // the values of slib:facing
const IN_CAMERA = "slib:inCamera";
const RANGE = 24; // blocks around the starting point
const FAR = 48; // from the player, because things further away may not be loaded
const PET_RANGE = 24;
const FAST = 0.45; // blocks per tick, a little slower than flying in Creative
const SHORT_PRESS = 3; // ticks; even the quickest press moves about one block
const TAP_PAUSE = 6; // ticks; one tap can arrive as several events
const LOOKS = { free: 0, taken: 1, ours: 2 };
const AXES = /** @type {const} */ (["x", "y", "z"]);
/** Sneak stays on, because that is how the game tells that a finger is still on the button. */
const LOCKED = [InputPermissionCategory.LateralMovement, InputPermissionCategory.Jump, InputPermissionCategory.Mount];
/** @type {Record<string, [number, number, number]>} */
const SIDES = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], West: [-1, 0, 0], East: [1, 0, 0] };

/** Items that make a block with another name. @type {Record<string, string>} */
const BLOCKS = { "minecraft:repeater": "minecraft:unpowered_repeater", "minecraft:comparator": "minecraft:unpowered_comparator", "minecraft:redstone": "minecraft:redstone_wire" };
/** @param {string} item */
const blockIdOf = (item) => BLOCKS[item] ?? item;

/** @type {Map<string, Session>} */
const sessions = new Map();

/** @param {Player} player */
export const isInCamera = (player) => sessions.has(player.id);

/** @param {Vector3} p */
const keyOf = (p) => `${p.x},${p.y},${p.z}`;
/** @param {Vector3} at */
const cellOf = (at) => ({ x: Math.floor(at.x), y: Math.floor(at.y), z: Math.floor(at.z) });
/** @param {Player} player */
const held = (player) => player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId;
/** @param {Player} player @param {string} text */
const tell = (player, text) => player.onScreenDisplay.setActionBar(text);

/** Keeps a message in view for a moment. @param {Session} session @param {string} text */
function note(session, text) {
  session.note = text;
  session.noteUntil = system.currentTick + 40;
}

/** @param {string | undefined} id */
function isBlockItem(id) {
  if (!id || EMPTY.has(id)) return false;
  try {
    return !!BlockPermutation.resolve(blockIdOf(id));
  } catch {
    return false;
  }
}

/** How the player last turned each kind of block. @param {Player} player @returns {Record<string, States>} */
const savedTurns = (player) => JSON.parse(String(player.getDynamicProperty(TURNS) ?? "{}"));

/** @param {Player} player @param {BlockData} block */
function saveTurn(player, { id, states }) {
  const { [id]: _, ...others } = savedTurns(player);
  player.setDynamicProperty(TURNS, JSON.stringify(Object.fromEntries([...Object.entries(others).slice(1 - MAX_TURNS), [id, states]])));
}

/** The states of a block as it is placed first, including directions that the game leaves out of its list. @param {string} id @returns {States} */
function statesOf(id) {
  const permutation = BlockPermutation.resolve(id), states = permutation.getAllStates();
  for (const name of TURN_STATES) {
    const value = name in states ? undefined : permutation.getState(/** @type {any} */ (name));
    if (value !== undefined) states[name] = value;
  }
  return withoutOldNames(states);
}

/** Makes sure that every state is really set, because the game can ignore some of them without an error. @param {BlockData} block */
function permutationFor({ id, states }) {
  let permutation = BlockPermutation.resolve(id, /** @type {any} */ (states));
  for (const [name, value] of Object.entries(states)) {
    if (permutation.getState(/** @type {any} */ (name)) === value) continue;
    try {
      permutation = permutation.withState(/** @type {any} */ (name), /** @type {any} */ (value));
    } catch {
      // checkTurn tells the player if this matters.
    }
  }
  return permutation;
}

/** Tells the player if the game turned a block another way than was asked. @param {Player} player @param {Block} target @param {BlockData} wanted */
function checkTurn(player, target, { id, states }) {
  const { permutation } = target;
  if (permutation.type.id !== id) return; // something changed it, for example redstone
  const wrong = TURN_STATES.filter((name) => name in states && name !== "rail_direction" && permutation.getState(/** @type {any} */ (name)) !== states[name]);
  if (wrong.length) player.sendMessage(`§e${prettyName(id)} didn't turn.§r ${wrong.map((name) => `${name}: asked ${states[name]}, got ${permutation.getState(/** @type {any} */ (name))}`).join("; ")}. It has ${JSON.stringify(permutation.getAllStates())}`);
}

/** The block an item makes, turned like the last time, or else to go with the view. Undefined if it can't be built like this. @param {Player} player @param {string} item @returns {BlockData | undefined} */
function blockFor(player, item) {
  const id = blockIdOf(item), states = statesOf(id);
  const block = { id, states };
  if (id.startsWith("slib:") || mustPlaceByHand(block) || ("upper_block_bit" in states && !id.endsWith("carpet"))) return undefined;
  if ("persistent_bit" in states) states.persistent_bit = true; // leaves placed by a player don't wither
  const saved = savedTurns(player)[id];
  // Only what this block really has, in case it was saved by an older version.
  if (saved) return { id, states: { ...states, ...Object.fromEntries(Object.entries(saved).filter(([name]) => name in states)) } };
  const { y: yaw } = player.getRotation();
  return placedFrom(block, yaw) ?? turnBlock(block, ((Math.round(yaw / 90) % 4) + 4) % 4) ?? block;
}

/** @param {Player} player */
function release(player) {
  player.camera.clear();
  for (const category of LOCKED) player.inputPermissions.setPermissionCategory(category, true);
  player.setDynamicProperty(IN_CAMERA, undefined);
  const bag = player.getComponent("minecraft:inventory")?.container;
  for (let i = 0; i < (bag?.size ?? 0); i++) if (bag?.getItem(i)?.typeId === LEAVE) bag.setItem(i, undefined);
}

/** Puts the leave button in the hotbar: in an empty slot, or else something moves to the rest of the inventory for now. Returns false if everything is full. @param {Player} player @param {number} toolSlot */
function addLeaveButton(player, toolSlot) {
  const bag = player.getComponent("minecraft:inventory")?.container;
  if (!bag) return false;
  const button = new ItemStack(LEAVE, 1);
  button.lockMode = ItemLockMode.slot; // so it can't be dropped or put in a chest
  const empty = [8, 7, 6, 5, 4, 3, 2, 1, 0].find((i) => i !== toolSlot && !bag.getItem(i));
  if (empty !== undefined) {
    bag.setItem(empty, button);
    return { moved: undefined };
  }
  const last = toolSlot === 8 ? 7 : 8, item = bag.getItem(last);
  for (let i = 9; item && i < bag.size; i++) {
    if (bag.getItem(i)) continue;
    bag.setItem(i, item);
    bag.setItem(last, button);
    return { moved: { hotbar: last, bag: i, id: item.typeId } };
  }
  return false;
}

/** Puts back what made room for the leave button, if it is still where it was put. @param {Player} player @param {Session} session */
function moveBack(player, { moved }) {
  const bag = player.getComponent("minecraft:inventory")?.container, item = moved && bag?.getItem(moved.bag);
  if (!bag || !moved || item?.typeId !== moved.id || bag.getItem(moved.hotbar)) return;
  bag.setItem(moved.hotbar, item);
  bag.setItem(moved.bag, undefined);
}

/** Gives the view and the controls back. @param {Player} player @param {string} [why] */
function leave(player, why) {
  const session = sessions.get(player.id);
  sessions.delete(player.id);
  if (session?.cursor.isValid) session.cursor.remove();
  if (!player.isValid) return;
  release(player);
  if (session) moveBack(player, session);
  tell(player, why ?? "§bBack to normal");
}

/**
 * Starts at a block, or in an area that the player selected.
 * @param {Player} player @param {{ at?: Vector3, region?: Region }} where
 */
export function startCamera(player, { at, region }) {
  if (isInCamera(player)) return;
  if (!buildsForFree(player) && !hasPetNear(player, PET_RANGE)) return tell(player, "§eThe Free Camera needs your little fella nearby");
  const slot = player.selectedSlotIndex;
  const home = { ...player.location }, here = cellOf(home);
  const first = at ?? (region ? { x: Math.floor((region.min.x + region.max.x) / 2), y: region.min.y, z: Math.floor((region.min.z + region.max.z) / 2) } : here);
  const area = region ?? { min: { x: first.x - RANGE, y: first.y - RANGE, z: first.z - RANGE }, max: { x: first.x + RANGE, y: first.y + RANGE, z: first.z + RANGE } };
  const { min, max } = dimensionHeight(player.dimension);
  const limits = {
    min: { x: Math.max(area.min.x, here.x - FAR), y: Math.max(area.min.y, here.y - FAR, min), z: Math.max(area.min.z, here.z - FAR) },
    max: { x: Math.min(area.max.x, here.x + FAR), y: Math.min(area.max.y, here.y + FAR, max - 1), z: Math.min(area.max.z, here.z + FAR) },
  };
  if (AXES.some((k) => limits.min[k] > limits.max[k])) return tell(player, "§eThat is too far away. Stand closer and try again.");
  const middle = { x: 0, y: 0, z: 0 };
  for (const k of AXES) middle[k] = Math.min(limits.max[k], Math.max(limits.min[k], first[k])) + 0.5;

  const { dimension } = player;
  const cursor = dimension.spawnEntity(CURSOR, { ...middle, y: middle.y - 0.5 });
  const room = addLeaveButton(player, slot);
  if (!room) {
    cursor.remove();
    return tell(player, "§eYour inventory is full. Make room for one item first.");
  }
  /** @type {Session} */
  const session = {
    dimension, region: limits, slot, at: middle, speed: { x: 0, y: 0, z: 0 }, cursor, home, placed: new Map(),
    waitsForSneak: player.isSneaking, pressed: { Jump: -100, Sneak: -100 }, lastTap: system.currentTick, lastTurn: -100, noteUntil: 0,
    picked: slot, step: { way: 0, tick: -100 }, moved: room.moved,
  };
  const block = hotbar(player).findIndex((_, i) => canPlace(player, i));
  if (block >= 0) choose(player, session, block);
  sessions.set(player.id, session);
  try {
    player.setDynamicProperty(IN_CAMERA, true);
    for (const category of LOCKED) player.inputPermissions.setPermissionCategory(category, false);
    aimCamera(player, session);
  } catch (e) {
    leave(player);
    throw e;
  }
  player.playSound("random.orb");
  const isPad = player.inputInfo.lastInputModeUsed === InputMode.Gamepad;
  player.sendMessage("§bFree Camera:§r fly with the " + (isPad ? "left stick, hold jump to go up, and sneak to go down. The shoulder buttons choose a block, the button for placing places it, and the button for attacking turns it."
    : "joystick, hold jump to go up, and sneak to go down. Pick a block in your hotbar and tap to place it. The attack button turns it, and so does picking it again.")
    + " Do the same on a block you placed to take it away or turn it. §eTo leave, choose the red door in your hotbar.");
}

/** Looks at the flying block from wherever the player turns to. The short glide fills in the frames between two ticks. @param {Player} player @param {Session} session */
function aimCamera(player, { at }) {
  const rotation = player.getRotation(), yaw = (rotation.y * Math.PI) / 180, pitch = (rotation.x * Math.PI) / 180;
  const look = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
  player.camera.setCamera("minecraft:free", {
    location: { x: at.x - look.x * DISTANCE, y: at.y - look.y * DISTANCE, z: at.z - look.z * DISTANCE },
    rotation, easeOptions: { easeTime: 0.1, easeType: EasingType.Linear },
  });
}

/** Turns the block that is placed next, or the one that is here if it was placed by this player. @param {Player} player @param {Session} session */
function turn(player, session) {
  const cell = cellOf(session.at), placed = lookAt(session, cell) === LOOKS.ours ? session.placed.get(keyOf(cell)) : undefined;
  const block = placed?.block ?? session.block;
  if (!block) return note(session, "§bPick a block in your hotbar first");
  const next = nextTurn(block);
  if (!next) return note(session, `§e${prettyName(block.id)} looks the same from every side`);
  if (placed) {
    const target = getLoadedBlock(session.dimension, cell);
    target?.setPermutation(permutationFor(next.block));
    if (target) checkTurn(player, target, next.block);
    placed.block = next.block;
  }
  if (session.block?.id === block.id) session.block = next.block;
  saveTurn(player, next.block);
  player.playSound("random.click");
  note(session, `§b${prettyName(block.id)}  §7Turned, ${next.number} of ${next.of}`);
}

/** @param {Dimension} dimension */
const dimensionHeight = (dimension) => dimension.heightRange ?? { min: -64, max: 320 };

/** Flies like in Creative: gains speed, slows down, and then settles on a whole block. @param {Player} player @param {Session} session */
function fly(player, session) {
  const { at, speed, region } = session;
  const stick = player.inputInfo.getMovementVector(); // x is positive to the left
  const yaw = (player.getRotation().y * Math.PI) / 180;
  /** @param {"Jump" | "Sneak"} button */
  const isShort = (button) => system.currentTick - session.pressed[button] < SHORT_PRESS;
  const goesUp = isShort("Jump") || player.inputInfo.getButtonState(InputButton.Jump) === ButtonState.Pressed;
  const sneaks = player.isSneaking || player.inputInfo.getButtonState(InputButton.Sneak) === ButtonState.Pressed;
  if (!sneaks) session.waitsForSneak = false;
  const goesDown = !goesUp && ((sneaks && !session.waitsForSneak) || isShort("Sneak"));
  const push = Math.min(1, 1 / (Math.hypot(stick.x, stick.y) || 1));
  const want = {
    x: (stick.x * Math.cos(yaw) - stick.y * Math.sin(yaw)) * push * FAST,
    y: goesUp ? FAST * 0.8 : goesDown ? -FAST * 0.8 : 0,
    z: (stick.x * Math.sin(yaw) + stick.y * Math.cos(yaw)) * push * FAST,
  };
  for (const k of AXES) {
    speed[k] += (want[k] - speed[k]) * 0.4;
    at[k] += speed[k];
    if (Math.abs(want[k]) < 0.01 && Math.abs(speed[k]) < 0.08) {
      speed[k] = 0;
      at[k] += (Math.floor(at[k]) + 0.5 - at[k]) * 0.3;
    }
    at[k] = Math.min(region.max[k] + 0.5, Math.max(region.min[k] + 0.5, at[k]));
  }
  return goesDown;
}

/** Whether this is still the block that was placed. Turning it is fine, but a cake that someone ate from isn't the same. @param {BlockData} placed @param {Block} block */
function isSame({ id, states }, { typeId, permutation }) {
  return placedAs(typeId) === placedAs(id) && Object.entries(states).every(([name, value]) =>
    TURN_STATES.includes(name) || CHANGES_ALONE.test(name) || permutation.getState(/** @type {any} */ (name)) === value);
}

/** What a tap would do here. @param {Session} session @param {Vector3} cell */
function lookAt(session, cell) {
  const block = getLoadedBlock(session.dimension, cell);
  if (!block) return LOOKS.taken;
  if (EMPTY.has(block.typeId)) return LOOKS.free;
  const placed = session.placed.get(keyOf(cell));
  return placed && isSame(placed.block, block) ? LOOKS.ours : LOOKS.taken;
}

/** What is in the hotbar. @param {Player} player @returns {(string | undefined)[]} */
const hotbar = (player) => Array.from({ length: 9 }, (_, i) => player.getComponent("minecraft:inventory")?.container?.getItem(i)?.typeId);

/** The leave button, an empty slot and other tools leave the camera. @param {string | undefined} id */
const leaves = (id) => !id || (id !== CAMERA && (id.startsWith("slib:") || /_(sword|pickaxe|axe|shovel|hoe)$/.test(id)));

/** @param {Player} player @param {number} slot */
function canPlace(player, slot) {
  const id = usableItem(player, slot)?.typeId;
  return !!id && isBlockItem(id) && !!blockFor(player, id);
}

/** @param {Player} player @param {Session} session @param {number} slot */
function choose(player, session, slot) {
  session.picked = slot;
  session.item = hotbar(player)[slot];
  session.block = session.item ? blockFor(player, session.item) : undefined;
  session.noteUntil = 0;
}

/** Whether a controller, or a mouse wheel, is stepping through the hotbar. The tool always goes back to its slot, so only the direction counts. @param {Player} player @param {Session} session @param {number} way */
function isStep(player, { step }, way) {
  const mode = player.inputInfo.lastInputModeUsed;
  // With a keyboard, the first step may also be a number key. More steps the same way soon after it are a wheel.
  return mode === InputMode.Gamepad || (mode === InputMode.KeyboardAndMouse && Math.abs(way) === 1 && step.way === way && system.currentTick - step.tick < 20);
}

/** The player picked another hotbar slot: a block is for building, and the leave button leaves. Returns whether the camera goes on. @param {Player} player @param {Session} session */
function pickSlot(player, session) {
  const slot = player.selectedSlotIndex;
  if (slot === session.slot) return true;
  const ids = hotbar(player), id = ids[slot];
  const way = ((slot - session.slot + 13) % 9) - 4; // the short way round, from -4 to 4
  const steps = isStep(player, session, way);
  session.step = { way, tick: system.currentTick };
  if (steps) {
    player.selectedSlotIndex = session.slot;
    // On to the next block or the leave button. That one only leaves when it is used, or it would be impossible to get past it.
    for (let left = Math.abs(way), i = session.picked, n = 0; left > 0 && n < 36; n++) {
      i = (i + Math.sign(way) + 9) % 9;
      if (ids[i] !== LEAVE && !canPlace(player, i)) continue;
      session.picked = i;
      left--;
    }
    if (ids[session.picked] !== LEAVE) choose(player, session, session.picked);
    player.playSound("random.click");
    return true;
  }
  if (!id || leaves(id)) {
    leave(player);
    return false;
  }
  player.selectedSlotIndex = session.slot;
  if (!isBlockItem(id)) note(session, `§e${prettyName(id)} has to be placed by hand  §7The red door leaves`);
  else if (!usableItem(player, slot)) note(session, "§eBlocks with a name are never used");
  else if (id === session.item && session.picked === slot && player.inputInfo.lastInputModeUsed !== InputMode.KeyboardAndMouse) turn(player, session);
  else if (!blockFor(player, id)) note(session, `§e${prettyName(id)} has to be placed by hand  §7The red door leaves`);
  else {
    choose(player, session, slot);
    player.playSound("random.click");
  }
  return true;
}

/** @param {Player} player @param {Session} session */
function update(player, session) {
  if (player.dimension.id !== session.dimension.id || !session.cursor.isValid) return leave(player);
  if (!pickSlot(player, session)) return;
  const tool = held(player);
  if (tool !== CAMERA && tool !== "slib:scanner") return leave(player);
  const isFree = buildsForFree(player);
  if (system.currentTick % 20 === 0 && !isFree && !hasPetNear(player, PET_RANGE)) return leave(player, "§eYour little fella went too far away");

  const goesDown = fly(player, session);
  const cell = cellOf(session.at), look = lookAt(session, cell);
  aimCamera(player, session);
  const spot = { x: cell.x + 0.5, y: cell.y, z: cell.z + 0.5 };
  if (keyOf(session.cursor.location) !== keyOf(spot)) session.cursor.teleport(spot);
  if (session.cursor.getProperty("slib:look") !== look) session.cursor.setProperty("slib:look", look);
  const shown = look === LOOKS.ours ? session.placed.get(keyOf(cell))?.block : session.block;
  const facing = Math.max(0, FRONTS.indexOf(shown ? frontOf(shown) : ""));
  if (session.cursor.getProperty("slib:facing") !== facing) session.cursor.setProperty("slib:facing", facing);
  // Sneaking also lowers a player who was flying.
  if (Math.abs(player.location.y - session.home.y) > 0.3) player.teleport(session.home);

  if (system.currentTick % 4) return;
  const { item } = session;
  const amount = item && !isFree ? ` x${countInventory(player).get(item) ?? 0}` : "";
  tell(player, isOnLeave(player, session) ? "§cLeave the camera?  §7Press the button for placing"
    : system.currentTick < session.noteUntil ? String(session.note)
    : goesDown ? "§7Going down. To stop, let go of sneak or press it again"
    : look === LOOKS.ours ? takeAwayText(player, session, cell)
    : !item ? "§bPick a block in your hotbar  §7The red door leaves"
    : look === LOOKS.taken ? `§c${prettyName(item)}${amount}  §7Something is here`
    : `§b${prettyName(item)}${amount}  §7Tap to place`);
}

/** Only a controller can stop on the leave button. @param {Player} player @param {Session} session */
const isOnLeave = (player, session) => hotbar(player)[session.picked] === LEAVE;

/** @param {Player} player @param {Session} session @param {Vector3} cell */
function takeAwayText(player, session, cell) {
  const block = getLoadedBlock(session.dimension, cell), need = block && !buildsForFree(player) && toolFor(block.permutation);
  if (!need) return "§eTap to take this block away";
  const tool = findTool(player, need);
  return tool ? `§eTap to take this block away  §7${prettyName(tool.item.typeId)}${tool.left === Infinity ? "" : `, ${tool.left} uses left`}` : `§cYou need ${toolName(need)} to take this away`;
}

/** @param {Dimension} dimension @param {Vector3} at */
const isInsideSomeone = (dimension, at) =>
  dimension.getPlayers().some(({ location: p }) => Math.abs(p.x - at.x - 0.5) < 0.8 && Math.abs(p.z - at.z - 0.5) < 0.8 && at.y + 1 > p.y && at.y < p.y + 1.8);

/** Places a block, or takes one away that was placed from here. @param {Player} player */
function tap(player) {
  const session = sessions.get(player.id);
  if (!session || !player.isValid) return;
  const repeats = system.currentTick - session.lastTap < TAP_PAUSE;
  session.lastTap = system.currentTick;
  if (repeats) return;
  if (isOnLeave(player, session)) return leave(player);
  const { dimension, item, placed } = session;
  const cell = cellOf(session.at), key = keyOf(cell), look = lookAt(session, cell);
  const target = getLoadedBlock(dimension, cell);
  const middle = { x: cell.x + 0.5, y: cell.y + 0.5, z: cell.z + 0.5 };
  if (!target) return note(session, "§eThat is too far away");

  if (look === LOOKS.ours) {
    const before = /** @type {Placed} */ (placed.get(key));
    const inside = target.getComponent("minecraft:inventory")?.container;
    if (inside && inside.emptySlotsCount < inside.size) return note(session, "§eThere is something inside, so take it away by hand");
    const need = buildsForFree(player) ? undefined : toolFor(target.permutation), tool = need && findTool(player, need);
    if (need && !tool) {
      player.playSound("note.bass");
      return note(session, `§cYou need ${toolName(need)} to take this away`);
    }
    target.setType("minecraft:air");
    if (tool) wearTool(player, tool);
    placed.delete(key);
    if (!before.isFree) giveItems(player, before.item, before.count);
    dimension.playSound("random.pop", middle, { pitch: 0.7 });
    return;
  }
  if (!item) return note(session, "§bPick a block in your hotbar first");
  if (look === LOOKS.taken) return note(session, "§eSomething is here already");
  if (isInsideSomeone(dimension, cell)) return note(session, "§eSomeone is standing here");
  const { block } = session;
  if (!block) return;
  const count = itemCount(block), isFree = buildsForFree(player);
  if (!isFree && !takeItems(player, item, count)) return note(session, `§cYou have no ${prettyName(item)} left`);
  try {
    target.setPermutation(permutationFor(block));
  } catch (e) {
    if (!isFree) giveItems(player, item, count);
    throw e;
  }
  placed.set(key, { block, item, count, isFree });
  checkTurn(player, target, block);
  dimension.playSound("random.pop", middle, { pitch: 1.2 });
  dimension.spawnParticle("slib:spark", middle);
}

/** Tries every way to turn every block, without placing anything, and tells the player which ones the game refuses. @param {Player} player */
function* checkEveryBlock(player) {
  let blocks = 0, ways = 0;
  /** @type {string[]} */
  const wrong = [];
  for (const { id } of BlockTypes.getAll()) {
    yield;
    if (!id.startsWith("minecraft:")) continue;
    try {
      const turns = turnsOf({ id, states: statesOf(id) });
      if (turns.length < 2) continue;
      blocks++;
      for (const states of turns) {
        ways++;
        const permutation = permutationFor({ id, states });
        const name = TURN_STATES.find((n) => n in states && permutation.getState(/** @type {any} */ (n)) !== states[n]);
        if (!name) continue;
        wrong.push(`${prettyName(id)} (${name} ${states[name]})`);
        break;
      }
    } catch (e) {
      wrong.push(`${prettyName(id)} (${e})`);
    }
  }
  if (!player.isValid) return;
  player.sendMessage(`§bChecked ${blocks} blocks in ${ways} directions.§r ${wrong.length ? `§c${wrong.length} went wrong:§r ${wrong.slice(0, 15).join(", ")}` : "§aAll of them turn."}`);
}

/** Runs something for a player, and gives the view back if it goes wrong. @param {Player} player @param {() => void} work */
function safely(player, work) {
  try {
    work();
  } catch (e) {
    leave(player);
    if (player.isValid) player.sendMessage(`§cThe Free Camera stopped: ${e}`);
  }
}

export function startCameras() {
  // For testing: /scriptevent slib:check_blocks
  system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id === "slib:check_blocks" && sourceEntity?.typeId === "minecraft:player") system.runJob(checkEveryBlock(/** @type {Player} */ (sourceEntity)));
  }, { namespaces: ["slib"] });
  /** When each player last tapped a block, because that can also arrive as a use of the item. @type {Map<string, number>} */
  const blockTaps = new Map();
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      const session = sessions.get(player.id);
      if (session) safely(player, () => update(player, session));
    }
  }, 1);
  world.afterEvents.playerButtonInput.subscribe(({ player, button, newButtonState }) => {
    const session = sessions.get(player.id);
    if (session && newButtonState === ButtonState.Pressed) session.pressed[button] = system.currentTick;
  });
  world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (isInCamera(source)) return safely(source, () => tap(source));
    if (itemStack.typeId === LEAVE) return release(source); // left over, for example after a crash
    if (itemStack.typeId !== CAMERA) return;
    // A tap on a block arrives separately and knows which side was tapped, so wait a moment for it.
    system.runTimeout(() => {
      if (!source.isValid || isInCamera(source) || system.currentTick - (blockTaps.get(source.id) ?? -100) < 8) return;
      const eye = source.getHeadLocation(), look = source.getViewDirection();
      safely(source, () => startCamera(source, { at: cellOf({ x: eye.x + look.x * 5, y: eye.y + look.y * 5, z: eye.z + look.z * 5 }) }));
    }, 3);
  });
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const { player, block, blockFace, itemStack } = event;
    if (isInCamera(player)) {
      event.cancel = true;
      system.run(() => safely(player, () => tap(player)));
    } else if (itemStack?.typeId === CAMERA) {
      event.cancel = true;
      const [x, y, z] = SIDES[blockFace] ?? SIDES.Up, { location: l } = block;
      system.run(() => {
        const isNew = system.currentTick - (blockTaps.get(player.id) ?? -100) >= TAP_PAUSE;
        blockTaps.set(player.id, system.currentTick);
        if (isNew && player.isValid) safely(player, () => startCamera(player, { at: { x: l.x + x, y: l.y + y, z: l.z + z } }));
      });
    }
  });
  world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    if (!isInCamera(event.player)) return;
    event.cancel = true;
    system.run(() => safely(event.player, () => tap(event.player)));
  });
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    if (isInCamera(event.player)) event.cancel = true;
  });
  world.afterEvents.playerSwingStart.subscribe(({ player, swingSource }) => {
    const session = sessions.get(player.id);
    if (!session || (swingSource !== EntitySwingSource.Attack && swingSource !== EntitySwingSource.Mine)) return;
    const repeats = system.currentTick - session.lastTurn < TAP_PAUSE; // holding the button swings again and again
    session.lastTurn = system.currentTick;
    if (!repeats) safely(player, () => turn(player, session));
  });
  world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
    if (sessions.has(hurtEntity.id)) leave(/** @type {Player} */ (hurtEntity), "§cSomething hurt you!");
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    const session = sessions.get(playerId);
    sessions.delete(playerId);
    blockTaps.delete(playerId);
    if (session?.cursor.isValid) session.cursor.remove();
  });
  // The game remembers locked controls, so they are also given back when a player joins again.
  world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (isInCamera(player)) leave(player);
    else if (player.getDynamicProperty(IN_CAMERA)) release(player);
  });
  world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (!entity.isValid || entity.typeId !== CURSOR) return;
    if (![...sessions.values()].some((s) => s.cursor.id === entity.id)) entity.remove(); // left over from a closed game
  });
}
