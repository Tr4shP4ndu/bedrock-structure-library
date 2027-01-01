// The Builder's Wand: copies a block and builds a line of it, with help from a little fella.
import { BlockPermutation, MolangVariableMap, system, world } from "@minecraft/server";
import { EMPTY, compare, itemCount, itemFor, mustPlaceByHand, normalize } from "./blocks.js";
import { prettyName } from "./build.js";
import { cheer, petNear, work } from "./helpers.js";
import { buildsForFree, countInventory, giveItems, takeItems } from "./items.js";
import { pickLine, step } from "./line.js";
import { sendOrb } from "./magic.js";
import { getLoadedBlock } from "./plan.js";

/** @import { Dimension, Entity, Player, Vector3 } from "@minecraft/server" */
/** @import { BlockData } from "./blocks.js" */
/** @typedef {{ block: BlockData, item: string, count: number }} Copy `count` is how many items one block costs */
/** @typedef {{ dimensionId: string, copy: Copy, from: Vector3 }} Start */
/** @typedef {{ start: Start, placed: Vector3[], isFree: boolean }} Line */

export const BUILDER = "slib:builder";
const REACH = 12;
const PET_RANGE = 24;
const TAP_PAUSE = 6; // ticks; holding a finger down repeats a tap

/** What each player copied, and where the next line starts. @type {Map<string, Start>} */
const starts = new Map();
/** The last line of each player, for undoing. @type {Map<string, Line>} */
const lines = new Map();
/** Players whose line is being built. @type {Set<string>} */
const busy = new Set();
/** @type {Map<string, number>} */
const lastTap = new Map();
/** @type {Map<string, number>} */
const lastBlockTap = new Map();

/** @param {Player} player @param {string} text */
const tell = (player, text) => player.onScreenDisplay.setActionBar(text);

/** @param {Player} player */
const holdsBuilder = (player) => player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === BUILDER;

/** @param {Player} player */
function startOf(player) {
  const start = starts.get(player.id);
  return start?.dimensionId === player.dimension.id ? start : undefined;
}

/** In Survival the wand only works with a little fella nearby. @param {Player} player */
const mayBuild = (player) => buildsForFree(player) || !!petNear(player, PET_RANGE);
const NEEDS_PET = "§eThis wand needs your little fella nearby";

/** @param {Player} player @param {Vector3} location */
function copyBlock(player, location) {
  const found = getLoadedBlock(player.dimension, location);
  if (!found || EMPTY.has(found.typeId)) return;
  const { permutation } = found;
  const block = normalize(permutation.type.id, permutation.getAllStates());
  if (block.id.startsWith("slib:") || mustPlaceByHand(block) || ("upper_block_bit" in block.states && !block.id.endsWith("carpet"))) {
    return tell(player, `§e${prettyName(block.id)} can't be built in a line`);
  }
  if ("persistent_bit" in block.states) block.states.persistent_bit = true; // leaves placed by a player don't wither
  starts.set(player.id, {
    dimensionId: player.dimension.id, from: { ...location },
    copy: { block, item: itemFor(block.id, permutation.getItemStack(1)?.typeId), count: itemCount(block) },
  });
  lines.delete(player.id);
  player.playSound("random.orb");
}

/** Whether a block can go here: only in air, and not inside a player. @param {Dimension} dimension @param {Vector3} at */
function isFree(dimension, at) {
  const block = getLoadedBlock(dimension, at);
  if (!block || !EMPTY.has(block.typeId)) return false;
  return !dimension.getPlayers().some(({ location: p }) => Math.abs(p.x - at.x - 0.5) < 0.8 && Math.abs(p.z - at.z - 0.5) < 0.8 && at.y + 1 > p.y && at.y < p.y + 1.8);
}

/** The blocks of the line the player points at, up to the first thing in the way, and how many of those there are items for. @param {Player} player @param {Start} start */
function planLine(player, { from, copy }) {
  const line = pickLine(from, player.getHeadLocation(), player.getViewDirection());
  /** @type {Vector3[]} */
  const cells = [];
  for (let n = 1; line && n <= line.length; n++) {
    const at = step(from, line.direction, n);
    if (!isFree(player.dimension, at)) break;
    cells.push(at);
  }
  const ready = buildsForFree(player) ? cells.length : Math.min(cells.length, Math.floor((countInventory(player).get(copy.item) ?? 0) / copy.count));
  return { cells, ready, isBlocked: !!line && !cells.length };
}

/** Builds the line one block at a time. Each block's items are taken as it is placed. @param {Player} player @param {Start} start */
function build(player, start) {
  if (!mayBuild(player)) return tell(player, NEEDS_PET);
  const { cells, ready, isBlocked } = planLine(player, start);
  if (!ready) {
    player.playSound("note.bass");
    return tell(player, isBlocked ? "§eSomething is in the way" : cells.length ? `§cYou have no ${prettyName(start.copy.item)}` : "§eLook at where the line should end");
  }
  const { dimension } = player;
  const { block, item, count } = start.copy;
  const free = buildsForFree(player);
  const permutation = BlockPermutation.resolve(block.id, /** @type {any} */ (block.states));
  const pet = petNear(player, PET_RANGE);
  /** @type {Line} */
  const line = { start, placed: [], isFree: free };
  busy.add(player.id);
  lines.set(player.id, line);
  if (pet) work(pet, true);
  const left = cells.slice(0, ready);

  const finish = () => {
    system.clearRun(run);
    busy.delete(player.id);
    if (pet?.isValid) {
      work(pet, false);
      if (line.placed.length >= 8) cheer(pet);
    }
    const last = line.placed.at(-1);
    if (!last) return lines.delete(player.id);
    // The next line goes on from here.
    if (player.isValid && startOf(player) === start) starts.set(player.id, { ...start, from: last });
    if (player.isValid) tell(player, `§a${line.placed.length} placed  §7Sneak and tap to undo`);
  };
  const run = system.runInterval(() => {
    try {
      const at = left.shift();
      if (!at || !player.isValid || !isFree(dimension, at) || (!free && !takeItems(player, item, count))) return finish();
      try {
        getLoadedBlock(dimension, at)?.setPermutation(permutation);
      } catch (e) {
        if (!free) giveItems(player, item, count);
        throw e;
      }
      line.placed.push(at);
      const middle = { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 };
      sendOrb(dimension, pet?.isValid ? { ...pet.location, y: pet.location.y + 0.6 } : player.getHeadLocation(), middle);
      if (line.placed.length % 3 === 1) dimension.playSound(pet ? "mob.slib_helper.work" : "random.pop", middle, { pitch: 0.9 + Math.min(0.5, line.placed.length * 0.02) });
    } catch (e) {
      finish();
      if (player.isValid) player.sendMessage(`§cThe line stopped: ${e}`);
    }
  }, 1);
}

/** Takes the last line away again and gives its items back. Blocks that were changed since stay. @param {Player} player @param {Line} line */
function undo(player, { start, placed, isFree: wasFree }) {
  lines.delete(player.id);
  let removed = 0;
  for (const at of placed) {
    const block = getLoadedBlock(player.dimension, at);
    if (!block || compare(start.copy.block, { id: block.typeId, states: block.permutation.getAllStates() }) !== "ok") continue;
    const inside = block.getComponent("minecraft:inventory")?.container;
    if (inside && inside.emptySlotsCount < inside.size) continue;
    block.setType("minecraft:air");
    removed++;
  }
  if (!wasFree) giveItems(player, start.copy.item, removed * start.copy.count);
  starts.set(player.id, start);
  player.playSound("random.pop");
  tell(player, removed === placed.length ? "§bLine undone" : `§b${removed} of ${placed.length} undone. The others were changed or have something inside.`);
}

/** @param {Player} player @param {Vector3} [location] the block that was tapped, if any */
function tap(player, location) {
  const tick = system.currentTick, last = lastTap.get(player.id) ?? -100;
  lastTap.set(player.id, tick);
  if (tick - last < TAP_PAUSE || busy.has(player.id)) return;
  const start = startOf(player);
  const line = lines.get(player.id);
  if (player.isSneaking) {
    if (line && line.start.dimensionId === player.dimension.id) return undo(player, line);
    if (start) {
      starts.delete(player.id);
      player.playSound("random.click");
    }
    return;
  }
  if (start) return build(player, start);
  if (!mayBuild(player)) return tell(player, NEEDS_PET);
  const at = location ?? player.getBlockFromViewDirection({ maxDistance: REACH })?.block.location;
  if (at) copyBlock(player, at);
}

/** Shows the line to its player. @param {Player} player */
function update(player) {
  if (busy.has(player.id)) return;
  if (!mayBuild(player)) return tell(player, NEEDS_PET);
  const start = startOf(player);
  if (!start) return tell(player, "§dTap a block to copy it");
  const { cells, ready, isBlocked } = planLine(player, start);
  const name = prettyName(start.copy.item);
  const shown = cells.length ? cells : [start.from];
  shown.forEach((at, i) => {
    const variables = new MolangVariableMap();
    variables.setFloat("variable.ready", !cells.length || i < ready ? 1 : 0);
    player.spawnParticle("slib:ghost", { x: at.x + 0.5, y: at.y + 0.5, z: at.z + 0.5 }, variables);
  });
  if (system.currentTick - (lastTap.get(player.id) ?? -100) < 40 && lines.has(player.id)) return; // still telling how the last line went
  tell(player, isBlocked ? "§eSomething is in the way" : !cells.length ? `§d${name}  §7Look at where the line should end`
    : ready < cells.length ? `§c${ready} of ${cells.length} ${name}  §7Tap to build what you have` : `§d${cells.length} ${name}  §7Tap to build`);
}

export function startBuilders() {
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      try {
        if (holdsBuilder(player)) update(player);
      } catch {
        // The player is changing worlds, or part of the line isn't loaded.
      }
    }
  }, 4);
  world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId !== BUILDER) return;
    // A tap on a block arrives separately and knows which block it was, so wait a moment for it.
    system.runTimeout(() => {
      if (source.isValid && system.currentTick - (lastBlockTap.get(source.id) ?? -100) >= 8) tap(source);
    }, 3);
  });
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    const { player, block, itemStack } = event;
    if (itemStack?.typeId !== BUILDER || block.typeId === "slib:bench") return;
    event.cancel = true;
    const { location } = block;
    system.run(() => {
      lastBlockTap.set(player.id, system.currentTick);
      if (player.isValid) tap(player, location);
    });
  });
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    for (const map of [starts, lines, lastTap, lastBlockTap]) map.delete(playerId);
    busy.delete(playerId);
  });
}
