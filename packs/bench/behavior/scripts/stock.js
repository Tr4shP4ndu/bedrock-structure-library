import { ItemStack } from "@minecraft/server";
import { isMirrored, locationKey, numberOf, originOf } from "./hologram.js";
import { changeStore, readStore } from "./items.js";
import { add, getLoadedBlock } from "./plan.js";
import { rotate } from "./rotate.js";

/** @import { Block, Entity, Vector3 } from "@minecraft/server" */
/** @typedef {[slot: number, id: string, count: number, name?: string]} Stocked */
/** @typedef {[x: number, y: number, z: number, items: Stocked[], special?: number]} Stock What was in one container. `special` counts items that can't be made again, such as potions and enchanted gear. */
/** @typedef {{ name: string, size: number[], stock?: Stock[], pack?: string }} Structure */
/** @typedef {{ i: number, pos: Vector3, items: Stocked[], special: number }} ToFill `pos` is in the world */

/** Whether the player wants containers filled. @param {Entity} hologram */
export const fillsContainers = (hologram) => hologram.getDynamicProperty("noFill") !== true;

/** Filled containers are remembered for as long as the hologram stays where it is, so items that hoppers move on aren't put in again. @param {Entity} hologram @param {Structure} structure */
const placeOf = (hologram, structure) => `${structure.name}|${locationKey(originOf(hologram))}|${numberOf(hologram, "slib:rotation")}|${isMirrored(hologram)}`;

/** @param {Entity} hologram @param {Structure} structure @returns {Set<number>} */
function filledIn(hologram, structure) {
  const saved = String(hologram.getDynamicProperty("filled") ?? "").split("/");
  return new Set(saved[0] === placeOf(hologram, structure) && saved[1] ? saved[1].split(",").map(Number) : []);
}

/** The containers that haven't been filled yet. @param {Entity} hologram @param {Structure} structure @returns {ToFill[]} */
export function toFill(hologram, structure) {
  if (!structure.stock?.length || !fillsContainers(hologram)) return [];
  const filled = filledIn(hologram, structure), origin = originOf(hologram);
  const [turns, mirrored] = [numberOf(hologram, "slib:rotation"), isMirrored(hologram)];
  return structure.stock.flatMap(([x, y, z, items, special = 0], i) =>
    filled.has(i) ? [] : [{ i, items, special, pos: add(origin, rotate({ x: mirrored ? structure.size[0] - 1 - x : x, y, z }, turns)) }]);
}

/** What goes into them. @param {ToFill[]} list */
export function itemsIn(list) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { items } of list) for (const [, id, count] of items) counts.set(id, (counts.get(id) ?? 0) + count);
  return counts;
}

/** Whether there is enough for one container. @param {ToFill} container @param {Map<string, number>} have */
export const canFill = (container, have) => [...itemsIn([container])].every(([id, n]) => (have.get(id) ?? 0) >= n);

/**
 * Fills one container from the bench: all of it or nothing, so nothing is ever put in twice. Slots in use are left alone.
 * @param {Block} bench @param {Entity} hologram @param {Structure} structure @param {ToFill} container @param {boolean} free
 * @returns {{ isFilled: boolean, special: number }} `isFilled` is false if the block isn't there or items are missing
 */
export function fillContainer(bench, hologram, structure, container, free) {
  const inside = getLoadedBlock(hologram.dimension, container.pos)?.getComponent("minecraft:inventory")?.container;
  if (!inside || (!free && !canFill(container, readStore(bench)))) return { isFilled: false, special: 0 };
  let { special } = container;
  for (const [slot, id, count, name] of container.items) {
    let at = slot;
    if (inside.size > 27 && inside.getItem(at)) {
      // The two halves of a large chest share their slots, so the second half goes wherever there is room.
      at = Array.from({ length: inside.size }, (_, n) => n).find((n) => !inside.getItem(n)) ?? inside.size;
    }
    if (at >= inside.size || inside.getItem(at)) continue;
    try {
      const item = new ItemStack(id, 1);
      item.amount = Math.min(item.maxAmount, count);
      if (name) item.nameTag = name;
      inside.setItem(at, item);
      if (!free) changeStore(bench, id, -item.amount);
    } catch {
      special += count; // this version of the game doesn't know the item, or the slot doesn't take it
    }
  }
  const filled = filledIn(hologram, structure).add(container.i);
  hologram.setDynamicProperty("filled", `${placeOf(hologram, structure)}/${[...filled].join(",")}`);
  return { isFilled: true, special };
}
