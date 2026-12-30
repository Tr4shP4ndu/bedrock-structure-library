import { system, world } from "@minecraft/server";
import { isBuilding, prettyName, startBuilding, stopBuilding } from "./build.js";
import { buildsForFree, countInventory, emptyStore, feedNeeded, feedSlot, giveTools, readStore, usableItem } from "./items.js";
import { showForm } from "./forms.js";
import { HOLOGRAM, TOO_FAR, findHologram, isMirrored, locationKey, mirrorHologram, moveHologram, numberOf, originOf, showHologram, syncStructure, turnHologram } from "./hologram.js";
import { getPlan, survey } from "./plan.js";
import { SCANNER, startScanners, tapScanner, tapScannerOnBlock } from "./scanner.js";
import { STRUCTURES } from "./structures.js";
import { GIZMO, holdsWand, isGizmoInUse, linkWand, startWands, tapWand } from "./wand.js";

/** @import { Block, Dimension, Entity, Player, Vector3 } from "@minecraft/server" */

const BENCH = "slib:bench";
/** @type {any} Not a vanilla state, so the type list does not know it. */
const FILLED = "slib:filled";
const MAX_MARKERS = 40;

// ---- Feeding ----

/** Shows the crate as full or empty. @param {Block} bench */
function updateCrate(bench) {
  if (!bench.isValid || bench.typeId !== BENCH) return;
  const filled = readStore(bench).size > 0;
  if (bench.permutation.getState(FILLED) !== filled) {
    bench.setPermutation(bench.permutation.withState(FILLED, filled));
  }
}

/** Feeds the held item to the bench if the build needs it. @param {Player} player @param {Block} bench @returns {Promise<boolean>} */
async function feedHeldItem(player, bench) {
  const slot = player.selectedSlotIndex;
  const id = usableItem(player, slot)?.typeId;
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!id || !hologram || !structure) return false;
  const needed = (await surveyHologram(hologram, structure)).result.needed.get(id) ?? 0;
  // The player may have switched items or broken the bench while the build was being checked.
  if (!player.isValid || !bench.isValid || bench.typeId !== BENCH || usableItem(player, slot)?.typeId !== id) return true;
  const moved = feedSlot(player, bench, slot, needed - (readStore(bench).get(id) ?? 0));
  if (!moved) return false;
  updateCrate(bench);
  player.playSound("random.pop");
  player.onScreenDisplay.setActionBar(`${prettyName(id)}: ${readStore(bench).get(id)}/${needed}`);
  return true;
}

/** @param {Player} player @param {Block} bench */
function takeOut(player, bench) {
  emptyStore(bench, player);
  updateCrate(bench);
}

// ---- Menus ----

/** Creative players can take the tools from the bench; others craft them. @param {Player} player @returns {[string, () => unknown][]} */
const toolButtons = (player) =>
  buildsForFree(player)
    ? [["Get tools", () => player.sendMessage(giveTools(player) ? "§aYou got the bench's tools." : "§eYou already have both tools.")]]
    : [];

/**
 * Shows a bench menu. Nothing happens if the bench or hologram disappears while it is open.
 * @param {Player} player @param {Block} bench @param {Entity | undefined} hologram @param {string} title @param {string} body
 * @param {[label: string, action: () => unknown][]} buttons
 */
const showMenu = (player, bench, hologram, title, body, buttons) =>
  showForm(player, title, body, buttons, () => bench.isValid && bench.typeId === BENCH && (!hologram || hologram.isValid));

/** @param {Player} player @param {Block} bench @param {Entity} [hologram] the one being replaced */
function chooseStructure(player, bench, hologram) {
  /** @type {[string, () => unknown][]} */
  const buttons = STRUCTURES.map((s) => [`${s.title}\n${s.size.join(" x ")}`, () => {
    if (hologram && isBuilding(hologram)) return player.sendMessage("§eStop building before choosing another structure.");
    showHologram(bench, s);
  }]);
  if (hologram) buttons.push(["Back", () => openBench(player, bench)]);
  else if (readStore(bench).size) buttons.push(["Take items out", () => takeOut(player, bench)]);
  if (!hologram) buttons.push(...toolButtons(player));
  return showMenu(player, bench, hologram, "Structure Bench", "Choose a structure to build.", buttons);
}

/** @param {Player} player @param {Block} bench */
async function openBench(player, bench) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!hologram || !structure) {
    return chooseStructure(player, bench);
  }

  const height = structure.size[1];
  const layer = numberOf(hologram, "slib:layer");
  const setLayer = (/** @type {number} */ n) => hologram.setProperty("slib:layer", n);
  /** @type {[string, () => unknown][]} */
  const buttons = [["Materials and feeding", () => showMaterials(player, bench, hologram, structure)]];
  if (isBuilding(hologram)) {
    buttons.push(["Stop building", () => stopBuilding(hologram.id)]);
  } else {
    buttons.push(
      ["Auto-build", () => confirmBuild(player, bench, hologram, structure)],
      ["Choose another structure", () => chooseStructure(player, bench, hologram)],
      ["Take items out", () => takeOut(player, bench)],
      ["Move", () => openMove(player, bench, hologram)],
      ["Rotate", () => {
        if (!turnHologram(hologram, structure)) player.sendMessage(TOO_FAR);
      }],
      ["Mirror", () => {
        if (!mirrorHologram(hologram, structure, player.getViewDirection())) player.sendMessage(TOO_FAR);
      }],
    );
  }
  buttons.push(
    ["Check for mistakes", () => checkMistakes(player, hologram, structure)],
    ["Next layer up", () => setLayer(layer + 1 < height ? layer + 1 : -1)],
  );
  if (layer >= 0) buttons.push(["Show all layers", () => setLayer(-1)]);
  buttons.push(...toolButtons(player));
  buttons.push(["Remove hologram", () => {
    stopBuilding(hologram.id);
    hologram.remove();
  }]);
  const layerText = layer < 0 ? "all" : `${layer + 1} of ${height}`;
  await showMenu(player, bench, hologram, structure.title, `Size: ${structure.size.join(" x ")}\nLayer shown: ${layerText}`, buttons);
}

/** @param {Player} player @param {Block} bench @param {Entity} hologram @returns {Promise<void>} */
function openMove(player, bench, hologram) {
  const o = originOf(hologram);
  const by = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => () => {
    if (!moveHologram(hologram, { x: o.x + x, y: o.y + y, z: o.z + z })) player.sendMessage(TOO_FAR);
    return openMove(player, bench, hologram);
  };
  const p = player.location;
  return showMenu(player, bench, hologram, "Move", `First corner: ${o.x}, ${o.y}, ${o.z}`, [
    ["To where I'm standing", () => {
      if (!moveHologram(hologram, { x: Math.floor(p.x), y: Math.floor(p.y + 0.01), z: Math.floor(p.z) })) player.sendMessage(TOO_FAR);
    }],
    ["Up", by(0, 1, 0)],
    ["Down", by(0, -1, 0)],
    ["North", by(0, 0, -1)],
    ["South", by(0, 0, 1)],
    ["West", by(-1, 0, 0)],
    ["East", by(1, 0, 0)],
  ]);
}

/** @param {Entity} hologram @param {{ name: string }} structure */
async function surveyHologram(hologram, structure) {
  const plan = await getPlan(`slib:${structure.name}`, numberOf(hologram, "slib:rotation"), isMirrored(hologram));
  const origin = originOf(hologram);
  return { plan, origin, result: await survey(hologram.dimension, origin, plan) };
}

/** @param {{ id: string }[]} cells */
function byHandText(cells) {
  if (!cells.length) return "";
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { id } of cells) counts.set(id, (counts.get(id) ?? 0) + 1);
  return `\n\n§ePlace these yourself:§r\n${[...counts].map(([id, n]) => `${n} ${prettyName(id)}`).join("\n")}`;
}

/** @param {Map<string, number>} needed @param {Map<string, number>} have */
function materialText(needed, have) {
  return [...needed]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => {
      const h = have.get(id) ?? 0;
      return `${h >= n ? "§a" : "§c"}${h}/${n}§r ${prettyName(id)}`;
    })
    .join("\n");
}

/** @param {Player} player @param {Block} bench @param {Entity} hologram @param {{ name: string }} structure */
async function showMaterials(player, bench, hologram, structure) {
  const { plan, result } = await surveyHologram(hologram, structure);
  if (!bench.isValid || !player.isValid) return;
  const list = materialText(result.needed, readStore(bench)) || "§aNothing left to gather.";
  const far = result.unloaded ? "\n\n§ePart of the build is too far away to count." : "";
  await showMenu(player, bench, hologram, "Materials",
    `Inside the bench / still needed:\n\n${list}${byHandText(plan.byHand)}${far}\n\n§7Tip: tap the bench with a material in your hand to feed it.`,
    [
      ["Feed from my inventory", () => {
        const moved = feedNeeded(player, bench, result.needed);
        updateCrate(bench);
        player.sendMessage(moved ? `§aFed ${moved} items to the bench.` : "§eYou aren't carrying anything the build still needs.");
        return showMaterials(player, bench, hologram, structure);
      }],
      ["Back", () => openBench(player, bench)],
    ]);
}

/** @param {Player} player @param {Block} bench @param {Entity} hologram @param {{ name: string }} structure */
async function confirmBuild(player, bench, hologram, structure) {
  const { plan, origin, result } = await surveyHologram(hologram, structure);
  if (!bench.isValid || !player.isValid || !hologram.isValid) return;
  /** @type {[string, () => unknown]} */
  const back = ["Back", () => openBench(player, bench)];
  const have = readStore(bench);
  for (const [id, n] of countInventory(player)) have.set(id, (have.get(id) ?? 0) + n);
  const inTheWay = result.wrong.length + result.turned.length;

  if (result.unloaded) {
    return showMenu(player, bench, hologram, "Auto-build", "Part of the build is too far away. Move closer and try again.", [back]);
  }
  if (!result.missing) {
    return showMenu(player, bench, hologram, "Auto-build", `Nothing left to place.${byHandText(plan.byHand)}`, [back]);
  }
  if (!buildsForFree(player) && [...result.needed].some(([id, n]) => (have.get(id) ?? 0) < n)) {
    return showMenu(player, bench, hologram, "Auto-build", `You need more materials, counting the bench and your inventory:\n\n${materialText(result.needed, have)}`, [back]);
  }
  const warning = inTheWay ? `\n\n§e${inTheWay} spots already have a different block and will be left alone.§r` : "";
  const pose = () => `${locationKey(originOf(hologram))}/${numberOf(hologram, "slib:rotation")}/${isMirrored(hologram)}`;
  const plannedPose = pose();
  await showMenu(player, bench, hologram, "Auto-build",
    `Place ${result.missing} blocks? Anything the bench is missing is fed from your inventory first.${warning}${byHandText(plan.byHand)}`,
    [
      ["Build", () => {
        // Another player may have moved or turned the hologram while this was open.
        if (pose() !== plannedPose) {
          return player.sendMessage("§eThe hologram was moved. Open the bench and try again.");
        }
        if (!buildsForFree(player)) feedNeeded(player, bench, result.needed);
        updateCrate(bench);
        startBuilding(player, bench, hologram, origin, plan, () => updateCrate(bench));
      }],
      back,
    ]);
}

/** @param {Player} player @param {Entity} hologram @param {{ name: string }} structure */
async function checkMistakes(player, hologram, structure) {
  const { plan, result } = await surveyHologram(hologram, structure);
  if (!player.isValid || !hologram.isValid) return;
  const { ok, missing, wrong, turned, unloaded } = result;
  player.sendMessage(
    `${ok} correct, ${missing} missing, §c${wrong.length} wrong block§r, §e${turned.length} wrong direction or shape§r` +
      (unloaded ? `, ${unloaded} too far away to check` : "") +
      (plan.byHand.length ? `, ${plan.byHand.length} not checked` : ""),
  );
  mark(player, hologram.dimension, "slib:wrong", wrong);
  mark(player, hologram.dimension, "slib:turned", turned);
}

/** Highlights the closest mistakes for ten seconds. @param {Player} player @param {Dimension} dimension @param {string} particle @param {Vector3[]} positions */
function mark(player, dimension, particle, positions) {
  const p = player.location;
  const distance = (/** @type {Vector3} */ a) => (a.x - p.x) ** 2 + (a.y - p.y) ** 2 + (a.z - p.z) ** 2;
  const nearest = [...positions].sort((a, b) => distance(a) - distance(b)).slice(0, MAX_MARKERS);
  if (!nearest.length) return;
  const faces = [[0.5, 0.5, -0.1], [0.5, 0.5, 1.1], [-0.1, 0.5, 0.5], [1.1, 0.5, 0.5], [0.5, 1.1, 0.5], [0.5, -0.1, 0.5]];
  let left = 10;
  const run = system.runInterval(() => {
    for (const { x, y, z } of nearest) {
      for (const [dx, dy, dz] of faces) {
        try {
          dimension.spawnParticle(particle, { x: x + dx, y: y + dy, z: z + dz });
        } catch {
          // The area was unloaded; keep marking the rest.
        }
      }
    }
    if (--left <= 0) system.clearRun(run);
  }, 20);
}

// ---- Events ----

/** Players whose tap is still being handled, so that holding a finger down doesn't stack up menus. @type {Set<string>} */
const busy = new Set();

/** @param {Player} player @param {Block} bench */
async function onTap(player, bench) {
  const { id } = player;
  if (busy.has(id)) return;
  busy.add(id);
  try {
    if (holdsWand(player)) {
      if (linkWand(player, bench) && findHologram(bench)) return;
    }
    if (!(await feedHeldItem(player, bench))) await openBench(player, bench);
  } catch (e) {
    if (player.isValid) player.sendMessage(`§cStructure Bench error: ${e}`);
  } finally {
    busy.delete(id);
  }
}

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent(BENCH, {
    onPlayerInteract({ player, block }) {
      if (player) onTap(player, block);
    },
    onBreak({ block }) {
      if (block.typeId === BENCH) return; // only its look changed
      const hologram = findHologram(block);
      if (hologram) {
        stopBuilding(hologram.id);
        hologram.remove();
      }
      emptyStore(block);
    },
  });
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => busy.delete(playerId));

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  if (!entity.isValid) return;
  if (entity.typeId === HOLOGRAM) syncStructure(entity);
  else if (entity.typeId === GIZMO && !isGizmoInUse(entity)) entity.remove(); // left over from an earlier session
});

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (itemStack.typeId === "slib:wand") tapWand(source);
  if (itemStack.typeId === SCANNER) tapScanner(source);
});
// Tapping a block with a tool uses the tool, instead of opening chests or doors.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  const { player, block, itemStack } = event;
  if (itemStack?.typeId === SCANNER) {
    event.cancel = true;
    const { location } = block;
    system.run(() => tapScannerOnBlock(player, location));
  } else if (itemStack?.typeId === "slib:wand" && block.typeId !== BENCH) {
    event.cancel = true;
    system.run(() => tapWand(player));
  }
});
startWands();
startScanners();
