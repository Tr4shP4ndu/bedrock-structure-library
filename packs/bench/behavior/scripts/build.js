import { system } from "@minecraft/server";
import { buildsForFree, changeStore } from "./items.js";
import { add, check, getLoadedBlock, permutationOf } from "./plan.js";

/** @import { Block, Entity, Player, Vector3 } from "@minecraft/server" */
/** @import { Plan } from "./plan.js" */

const TICKS_BETWEEN = 2;
const PLACED_PER_STEP = 2;
const CHECKED_PER_STEP = 200;

/** @type {Map<string, () => void>} hologram ID to a function that stops its build */
const running = new Map();

/** @param {Entity} hologram */
export const isBuilding = (hologram) => running.has(hologram.id);

/** @param {string} hologramId */
export const stopBuilding = (hologramId) => running.get(hologramId)?.();

/**
 * Places the missing blocks a few at a time. Each block's item leaves the bench as it is placed, so stopping
 * at any moment loses nothing, and starting again simply carries on.
 * @param {Player} player @param {Block} bench @param {Entity} hologram @param {Vector3} origin @param {Plan} plan @param {() => void} onFinish
 */
export function startBuilding(player, bench, hologram, origin, plan, onFinish) {
  const id = hologram.id;
  if (running.has(id)) return;
  let next = 0;
  let placed = 0;
  let blocked = 0;

  /** @param {string} message */
  const finish = (message) => {
    system.clearRun(run);
    running.delete(id);
    onFinish();
    if (player.isValid) player.sendMessage(message);
  };

  const step = () => {
    if (!player.isValid || !hologram.isValid || !bench.isValid) return finish("§eBuilding stopped.");
    let placedNow = 0;
    for (let checked = 0; checked < CHECKED_PER_STEP && placedNow < PLACED_PER_STEP; checked++) {
      if (next >= plan.units.length) {
        const skipped = blocked ? ` §e${blocked} skipped because something is in the way.` : "";
        return finish(`§aBuild finished: ${placed} placed.${skipped}`);
      }
      const unit = plan.units[next];
      const states = unit.cells.map((cell) => check(hologram.dimension, origin, cell));
      if (states.includes("unloaded")) return finish("§ePaused: part of the build is too far away. Move closer and start again.");
      if (states.some((s) => s !== "missing")) {
        if (states.some((s) => s !== "ok")) blocked++;
        next++;
        continue;
      }
      const free = buildsForFree(player);
      if (!free && !changeStore(bench, unit.item, -unit.count)) {
        return finish(`§ePaused: out of ${prettyName(unit.item)}. Feed the bench more and start again.`);
      }
      try {
        for (const cell of unit.cells) {
          getLoadedBlock(hologram.dimension, add(origin, cell.pos))?.setPermutation(permutationOf(cell));
        }
      } catch (e) {
        for (const cell of unit.cells) {
          getLoadedBlock(hologram.dimension, add(origin, cell.pos))?.setType("minecraft:air");
        }
        if (!free) changeStore(bench, unit.item, unit.count);
        return finish(`§cStopped: could not place ${prettyName(unit.item)} (${e}).`);
      }
      next++;
      placed++;
      placedNow++;
    }
  };

  const run = system.runInterval(() => {
    try {
      step();
    } catch (e) {
      finish(`§cBuilding stopped: ${e}`);
    }
  }, TICKS_BETWEEN);
  running.set(id, () => finish(`§eBuilding stopped after ${placed} placed.`));
}

/** @param {string} id */
export const prettyName = (id) =>
  id.replace(/^.*:/, "").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
