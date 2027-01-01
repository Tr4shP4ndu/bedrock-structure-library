import { system } from "@minecraft/server";
import { buildsForFree, changeStore } from "./items.js";
import { CREW, sendCrew, setCrew } from "./hologram.js";
import { showFinish, showStep } from "./magic.js";
import { fillContainer, toFill } from "./stock.js";
import { add, check, getLoadedBlock, permutationOf } from "./plan.js";

/** @import { Block, Entity, Player, Vector3 } from "@minecraft/server" */
/** @import { Plan } from "./plan.js" */
/** @import { Structure, ToFill } from "./stock.js" */

// Every build takes about four seconds, until this many blocks a tick is as fast as it goes.
const STEPS_PER_BUILD = 80;
const MAX_PLACED_PER_STEP = 64;
const CHECKED_PER_STEP = 400;
// Tiny builds take a little longer per block, so there is time to see the workers.
const MIN_BUILD_TICKS = 60;
const MAX_TICKS_PER_STEP = 3;
const CREW_MOVES_EVERY = 3; // steps
const SETTLE_TICKS = 10; // lets redstone lock its hoppers before anything is put in them
const FILLED_PER_STEP = 30;

/** @type {Map<string, () => void>} hologram ID to a function that stops its build */
const running = new Map();

/** @param {Entity} hologram */
export const isBuilding = (hologram) => running.has(hologram.id);

/** @param {string} hologramId */
export const stopBuilding = (hologramId) => running.get(hologramId)?.();

/**
 * Places the missing blocks a few at a time. Each block's item leaves the bench as it is placed, so stopping
 * at any moment loses nothing, and starting again simply carries on.
 * @param {Player} player @param {Block} bench @param {Entity} hologram @param {Vector3} origin @param {Plan} plan @param {(placed: number) => void} onFinish gets how many were placed, or 0 if it was stopped early @param {Structure} [structure] whose containers to fill
 */
export function startBuilding(player, bench, hologram, origin, plan, onFinish, structure) {
  const id = hologram.id;
  if (running.has(id)) return;
  let next = 0;
  let placed = 0;
  let blocked = 0;
  let steps = 0;
  const perStep = Math.min(MAX_PLACED_PER_STEP, Math.ceil(plan.units.length / STEPS_PER_BUILD));
  const area = areaOf(origin, plan);

  /** @param {string} message @param {boolean} [isDone] */
  const finish = (message, isDone = false) => {
    system.clearRun(run);
    running.delete(id);
    onFinish(isDone ? placed : 0);
    if (player.isValid) player.sendMessage(message);
  };

  /** @type {ToFill[] | undefined} */
  let containers;
  let fillAt = 0;
  let filled = 0;
  let unfilled = 0;
  let special = 0;
  /** Fills the containers once every block is placed. @returns {boolean} whether there is nothing left to do */
  const fill = () => {
    if (!structure) return true;
    if (!containers) {
      containers = toFill(hologram, structure);
      fillAt = system.currentTick + (placed ? SETTLE_TICKS : 0);
    }
    if (containers.length && system.currentTick < fillAt) return false;
    for (const container of containers.splice(0, FILLED_PER_STEP)) {
      const result = fillContainer(bench, hologram, structure, container, buildsForFree(player));
      if (result.isFilled) filled++;
      else unfilled++;
      special += result.special;
    }
    return !containers.length;
  };

  const step = () => {
    if (!player.isValid || !hologram.isValid || !bench.isValid) return finish("§eBuilding stopped.");
    /** @type {Vector3[]} */
    const placedNow = [];
    steps++;
    for (let checked = 0; checked < CHECKED_PER_STEP && placedNow.length < perStep; checked++) {
      if (next >= plan.units.length) {
        if (!fill()) break;
        if (placed) showFinish(hologram.dimension, area);
        const skipped = blocked ? ` §e${blocked} skipped because something is in the way.` : "";
        const many = (/** @type {number} */ n) => `${n} container${n === 1 ? "" : "s"}`;
        const notes = [
          ...(unfilled ? [`§e${many(unfilled)} couldn't be filled yet. Put in what the storage box still lists and pull the lever again.`] : []),
          ...(special ? [`§6${special} special items, such as potions or enchanted gear, are for you to put in.`] : []),
        ];
        return finish([`§aBuild finished: ${placed} placed${filled ? `, ${many(filled)} filled` : ""}.${skipped}`, ...notes].join("\n"), true);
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
      if (!placedNow.length && steps % CREW_MOVES_EVERY === 1) sendCrew(hologram, unit.cells[0].pos);
      const { x, y, z } = add(origin, unit.cells[0].pos);
      placedNow.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
    }
    showStep(bench, placedNow, area, steps, plan.units.length ? next / plan.units.length : 1);
  };

  setCrew(hologram, CREW.BUILDING);
  const run = system.runInterval(() => {
    try {
      step();
    } catch (e) {
      finish(`§cBuilding stopped: ${e}`);
    }
  }, Math.max(1, Math.min(MAX_TICKS_PER_STEP, Math.floor(MIN_BUILD_TICKS / Math.max(1, plan.units.length)))));
  running.set(id, () => finish(`§eBuilding stopped after ${placed} placed.`));
}

/** The box around everything in the plan. @param {Vector3} origin @param {Plan} plan */
function areaOf(origin, plan) {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const { cells } of plan.units) {
    for (const { pos } of cells) {
      for (const axis of /** @type {const} */ (["x", "y", "z"])) {
        min[axis] = Math.min(min[axis], origin[axis] + pos[axis]);
        max[axis] = Math.max(max[axis], origin[axis] + pos[axis] + 1);
      }
    }
  }
  return { min, max };
}

/** @param {string} id */
export const prettyName = (id) =>
  id.replace(/^.*:/, "").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
