import { BlockPermutation, system, world } from "@minecraft/server";
import { EMPTY, compare, itemFor, makeUnits, mirrorBlock, normalize, turnBlock } from "./blocks.js";
import { rotate } from "./rotate.js";

/** @import { Block, Dimension, Vector3 } from "@minecraft/server" */
/** @import { BlockData, Cell, Unit } from "./blocks.js" */
/** @typedef {{ units: (Unit & { item: string })[], byHand: Cell[] }} Plan Positions are relative to the structure's first block. */

/** Runs slow work a little per tick, so large structures don't freeze the game. @template T @param {() => Generator<void, T, void>} work @returns {Promise<T>} */
export function inBackground(work) {
  return new Promise((resolve, reject) => {
    system.runJob(
      (function* () {
        try {
          resolve(yield* work());
        } catch (e) {
          reject(e);
        }
      })(),
    );
  });
}

/** @type {Map<string, Promise<Plan>>} */
const plans = new Map();

/** @param {string} id Structure ID @param {number} turns @param {boolean} mirrored */
export function getPlan(id, turns, mirrored) {
  const key = `${id}/${turns}/${mirrored}`;
  let plan = plans.get(key);
  if (!plan) {
    plan = inBackground(() => makePlan(id, turns, mirrored));
    plans.set(key, plan);
    plan.catch(() => plans.delete(key));
  }
  return plan;
}

/** @param {string} id @param {number} turns @param {boolean} mirrored @returns {Generator<void, Plan, void>} */
function* makePlan(id, turns, mirrored) {
  const structure = world.structureManager.get(id);
  if (!structure) throw new Error(`structure ${id} was not found`);
  const { x: w, y: h, z: d } = structure.size;
  /** @type {Cell[]} */
  const cells = [];
  /** @type {Cell[]} */
  const cannotTurn = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let z = 0; z < d; z++) {
        const permutation = structure.getBlockPermutation({ x, y, z });
        if (!permutation || EMPTY.has(permutation.type.id)) continue;
        const block = normalize(permutation.type.id, permutation.getAllStates());
        const pos = rotate({ x: mirrored ? w - 1 - x : x, y, z }, turns);
        const flipped = mirrored ? mirrorBlock(block) : block;
        const turned = flipped && turnBlock(flipped, turns);
        if (turned) cells.push({ ...turned, pos });
        else cannotTurn.push({ ...block, pos });
      }
      yield;
    }
  }
  const { units, byHand } = makeUnits(cells);
  return {
    units: units.map((u) => ({ ...u, item: itemFor(u.cells[0].id, permutationOf(u.cells[0]).getItemStack(1)?.typeId) })),
    byHand: [...byHand, ...cannotTurn],
  };
}

/** @param {BlockData} block */
export const permutationOf = ({ id, states }) => BlockPermutation.resolve(id, /** @type {any} */ (states));

/** @param {Vector3} a @param {Vector3} b */
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** Returns undefined if the block is not loaded. @param {Dimension} dimension @param {Vector3} pos @returns {Block | undefined} */
export function getLoadedBlock(dimension, pos) {
  try {
    return dimension.getBlock(pos);
  } catch {
    return undefined; // outside the world's height
  }
}

/** @param {Dimension} dimension @param {Vector3} origin @param {Cell} cell */
export function check(dimension, origin, cell) {
  const block = getLoadedBlock(dimension, add(origin, cell.pos));
  if (!block) return "unloaded";
  return compare(cell, { id: block.typeId, states: block.permutation.getAllStates() });
}

/** @param {Dimension} dimension @param {Vector3} origin @param {Plan} plan */
export function survey(dimension, origin, plan) {
  return inBackground(function* () {
    const result = {
      ok: 0,
      missing: 0,
      unloaded: 0,
      /** @type {Vector3[]} */ wrong: [],
      /** @type {Vector3[]} */ turned: [],
      /** @type {Map<string, number>} */ needed: new Map(),
    };
    for (const unit of plan.units) {
      let allMissing = true;
      for (const cell of unit.cells) {
        const state = check(dimension, origin, cell);
        if (state !== "missing") allMissing = false;
        if (state === "wrong" || state === "turned") result[state].push(add(origin, cell.pos));
        else result[state]++;
      }
      if (allMissing) result.needed.set(unit.item, (result.needed.get(unit.item) ?? 0) + unit.count);
      yield;
    }
    return result;
  });
}
