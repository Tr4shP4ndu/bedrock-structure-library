import { GameMode, ItemStack, world } from "@minecraft/server";

/** @import { Block, Dimension, Player, Vector3 } from "@minecraft/server" */
/** @typedef {Map<string, number>} Counts Item ID to amount */

// ---- What is inside a bench. Saved with the world, so it survives closing the game. ----

/** @param {Dimension} dimension @param {Vector3} l */
const storeKey = (dimension, l) => `slib:store:${dimension.id}:${l.x},${l.y},${l.z}`;

/** @param {Block} bench @returns {Counts} */
export function readStore(bench) {
  const saved = world.getDynamicProperty(storeKey(bench.dimension, bench.location));
  return new Map(typeof saved === "string" ? Object.entries(JSON.parse(saved)) : []);
}

/** @param {Block} bench @param {Counts} counts */
function writeStore(bench, counts) {
  const kept = [...counts].filter(([, n]) => n > 0);
  world.setDynamicProperty(
    storeKey(bench.dimension, bench.location),
    kept.length ? JSON.stringify(Object.fromEntries(kept)) : undefined,
  );
}

/** Adds (or with a negative amount, removes) stored items. Returns false, changing nothing, if there are too few. @param {Block} bench @param {string} id @param {number} amount */
export function changeStore(bench, id, amount) {
  const store = readStore(bench);
  const total = (store.get(id) ?? 0) + amount;
  if (total < 0) return false;
  store.set(id, total);
  writeStore(bench, store);
  return true;
}

// ---- The player's inventory ----

/** @param {Player} player */
const inventoryOf = (player) => player.getComponent("minecraft:inventory")?.container;

/** Named items are never counted or used. @param {Player} player @param {number} slot */
export function usableItem(player, slot) {
  const item = inventoryOf(player)?.getItem(slot);
  return item && !item.nameTag ? item : undefined;
}

/** @param {Player} player @returns {Counts} */
export function countInventory(player) {
  const counts = new Map();
  for (let i = 0; i < (inventoryOf(player)?.size ?? 0); i++) {
    const item = usableItem(player, i);
    if (item) counts.set(item.typeId, (counts.get(item.typeId) ?? 0) + item.amount);
  }
  return counts;
}

/** Moves up to `limit` items from one inventory slot into the bench. @param {Player} player @param {Block} bench @param {number} slot @param {number} limit @returns {number} how many were moved */
export function feedSlot(player, bench, slot, limit) {
  const item = usableItem(player, slot);
  const container = inventoryOf(player);
  if (!item || !container || limit <= 0) return 0;
  const moved = Math.min(limit, item.amount);
  if (moved === item.amount) container.setItem(slot, undefined);
  else {
    item.amount -= moved;
    container.setItem(slot, item);
  }
  changeStore(bench, item.typeId, moved);
  return moved;
}

/** Moves everything the build still needs from the player into the bench. @param {Player} player @param {Block} bench @param {Counts} needed @returns {number} how many were moved */
export function feedNeeded(player, bench, needed) {
  let moved = 0;
  for (let i = 0; i < (inventoryOf(player)?.size ?? 0); i++) {
    const id = usableItem(player, i)?.typeId;
    if (id) moved += feedSlot(player, bench, i, (needed.get(id) ?? 0) - (readStore(bench).get(id) ?? 0));
  }
  return moved;
}

/** Empties the bench: into the player's inventory if given, and onto the ground for the rest. @param {Block} bench @param {Player} [player] */
export function emptyStore(bench, player) {
  const container = player && inventoryOf(player);
  const { x, y, z } = bench.location;
  for (const [id, amount] of readStore(bench)) {
    for (let left = amount; left > 0; ) {
      const item = new ItemStack(id, 1);
      item.amount = Math.min(left, item.maxAmount);
      const size = item.amount;
      const rest = container ? container.addItem(item) : item;
      if (rest) bench.dimension.spawnItem(rest, player?.location ?? { x: x + 0.5, y: y + 0.5, z: z + 0.5 });
      left -= size;
      changeStore(bench, id, -size);
    }
  }
}

/** @param {Player} player */
export const buildsForFree = (player) => player.getGameMode() === GameMode.Creative;

const TOOLS = ["slib:wand", "slib:scanner"];

/** Puts the player's tools back in the bench's holder. @param {Player} player */
export function putToolsAway(player) {
  const container = inventoryOf(player);
  for (let i = 0; i < (container?.size ?? 0); i++) {
    if (TOOLS.includes(container?.getItem(i)?.typeId ?? "")) container?.setItem(i, undefined);
  }
}

/** Gives the player the tools they aren't already carrying. @param {Player} player @returns {number} how many were given */
export function giveTools(player) {
  const carried = new Set();
  for (let i = 0; i < (inventoryOf(player)?.size ?? 0); i++) carried.add(inventoryOf(player)?.getItem(i)?.typeId);
  const missing = TOOLS.filter((id) => !carried.has(id));
  for (const id of missing) {
    const rest = inventoryOf(player)?.addItem(new ItemStack(id, 1));
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
  return missing.length;
}

/** Takes items from the player, or nothing if there are too few. @param {Player} player @param {string} id @param {number} amount */
export function takeItems(player, id, amount) {
  const container = inventoryOf(player);
  if (!container || (countInventory(player).get(id) ?? 0) < amount) return false;
  for (let i = 0, left = amount; i < container.size && left > 0; i++) {
    const item = usableItem(player, i);
    if (item?.typeId !== id) continue;
    const taken = Math.min(left, item.amount);
    left -= taken;
    if (taken === item.amount) container.setItem(i, undefined);
    else {
      item.amount -= taken;
      container.setItem(i, item);
    }
  }
  return true;
}

/** Gives items to the player, and drops what doesn't fit. @param {Player} player @param {string} id @param {number} amount */
export function giveItems(player, id, amount) {
  for (let left = amount; left > 0; ) {
    const item = new ItemStack(id, 1);
    item.amount = Math.min(left, item.maxAmount);
    left -= item.amount;
    const rest = inventoryOf(player)?.addItem(item);
    if (rest) player.dimension.spawnItem(rest, player.location);
  }
}

/** Gives one of these, unless the player has one. @param {Player} player @param {string} id @returns {boolean} */
export function giveOnce(player, id) {
  const container = inventoryOf(player);
  for (let i = 0; i < (container?.size ?? 0); i++) if (container?.getItem(i)?.typeId === id) return false;
  giveItems(player, id, 1);
  return true;
}
