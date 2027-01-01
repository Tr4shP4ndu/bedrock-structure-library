import { StructureSaveMode, system, world } from "@minecraft/server";
import { ModalFormData } from "@minecraft/server-ui";
import { prettyName } from "./build.js";
import { isInCamera, startCamera } from "./camera.js";
import { showForm } from "./forms.js";
import { MAX_SIZE, isTooBig, outline, regionOf, sizeOf, toName } from "./region.js";

/** @import { Dimension, Player, Vector3 } from "@minecraft/server" */
/** @import { Region } from "./region.js" */
/** @typedef {{ dimensionId: string, first: Vector3, region?: Region }} Selection */

export const SCANNER = "slib:scanner";
const SAVED = "slib_saved:"; // scripts/lib/world.mjs looks for this in exported worlds
const REACH = 48;

/** @type {Map<string, Selection>} */
const selections = new Map();
/** Players with a scanner menu open. @type {Set<string>} */
const busy = new Set();
/** @type {Map<string, number>} */
const lastBlockTap = new Map();

/** @param {Player} player @param {string} text */
const hint = (player, text) => player.onScreenDisplay.setActionBar(text);

/** @param {Region} region */
const sizeText = (region) => Object.values(sizeOf(region)).join(" x ");

/** @param {Player} player */
function selectionOf(player) {
  const selection = selections.get(player.id);
  return selection?.dimensionId === player.dimension.id ? selection : undefined;
}

/** A tap directly on a block. @param {Player} player @param {Vector3} location */
export function tapScannerOnBlock(player, location) {
  const last = lastBlockTap.get(player.id) ?? -100;
  lastBlockTap.set(player.id, system.currentTick);
  if (system.currentTick - last >= 6) tap(player, location); // holding a finger down repeats the event
}

/** A tap that may or may not have been on a block: block taps arrive separately, so wait to see if one does. @param {Player} player */
export function tapScanner(player) {
  system.runTimeout(() => {
    if (!player.isValid || system.currentTick - (lastBlockTap.get(player.id) ?? -100) < 8) return;
    tap(player, player.getBlockFromViewDirection({ maxDistance: REACH })?.block.location);
  }, 3);
}

/** @param {Player} player @param {Vector3 | undefined} location */
function tap(player, location) {
  if (busy.has(player.id)) return;
  const selection = selectionOf(player);
  if (selection?.region) {
    busy.add(player.id);
    openMenu(player, selection)
      .catch((e) => player.isValid && player.sendMessage(`§cBlueprint Scanner error: ${e}`))
      .finally(() => busy.delete(player.id));
    return;
  }
  if (!location) return;
  if (!selection) {
    selections.set(player.id, { dimensionId: player.dimension.id, first: location });
  } else {
    const region = regionOf(selection.first, location);
    if (isTooBig(region)) return player.sendMessage(tooBig(region));
    selection.region = region;
  }
  player.playSound("random.orb");
}

/** @param {Region} region */
const tooBig = (region) => `§eThat is ${sizeText(region)}. The biggest a structure can be is ${Object.values(MAX_SIZE).join(" x ")}.`;

/** @param {Player} player @param {Selection} selection */
async function openMenu(player, selection) {
  const { region } = selection;
  if (!region) return;
  /** @param {number} top @param {number} bottom */
  const resize = (top, bottom) => () => {
    const next = {
      min: { ...region.min, y: region.min.y + bottom },
      max: { ...region.max, y: region.max.y + top },
    };
    if (isTooBig(next)) player.sendMessage(tooBig(next));
    else selection.region = next;
    return openMenu(player, selection);
  };
  /** @type {[string, () => unknown][]} */
  const buttons = [
    ["Save this region", () => save(player, selection)],
    ["Build here with the free camera", () => startCamera(player, { region })],
    ["Add a layer on top", resize(1, 0)],
    ["Add a layer below", resize(0, -1)],
  ];
  if (sizeOf(region).y > 1) buttons.push(["Remove top layer", resize(-1, 0)], ["Remove bottom layer", resize(0, 1)]);
  buttons.push(["Start again", () => selections.delete(player.id)]);
  const saved = savedNames();
  if (saved.length) buttons.push([`Saved structures (${saved.length})`, () => openSaved(player, selection)]);
  await showForm(player, "Blueprint Scanner", `Selected: ${sizeText(region)}`, buttons);
}

const savedNames = () =>
  world.structureManager.getWorldStructureIds().filter((id) => id.startsWith(SAVED)).map((id) => id.slice(SAVED.length)).sort();

/** @param {Player} player @param {Selection} selection @returns {Promise<void>} */
function openSaved(player, selection) {
  return showForm(player, "Saved structures", "Saved in this world. Choose one to delete it.", [
    ...savedNames().map((name) => /** @type {[string, () => unknown]} */ ([prettyName(name), () =>
      showForm(player, "Delete?", `Delete the saved copy of ${prettyName(name)}? The blocks in the world stay.`, [
        ["Delete", () => {
          world.structureManager.delete(SAVED + name);
          player.sendMessage(`Deleted ${prettyName(name)}.`);
        }],
        ["Back", () => openSaved(player, selection)],
      ])])),
    ["Back", () => openMenu(player, selection)],
  ]);
}

/** @param {Dimension} dimension @param {Region} region */
function isLoaded(dimension, { min, max }) {
  for (let x = min.x; ; x = Math.min(x + 16, max.x)) {
    for (let z = min.z; ; z = Math.min(z + 16, max.z)) {
      if (!dimension.getBlock({ x, y: min.y, z })) return false;
      if (z === max.z) break;
    }
    if (x === max.x) break;
  }
  return true;
}

/** @param {Player} player @param {Selection} selection */
async function save(player, selection) {
  const { region } = selection;
  if (!region) return;
  const response = await new ModalFormData().title("Save structure").textField("Name", "Stone Bridge").show(player);
  if (!response.formValues) return;
  const name = toName(String(response.formValues[0] ?? ""));
  if (!name) return player.sendMessage("§eType a name using letters or numbers.");

  const store = () => {
    if (!player.isValid) return;
    if (player.dimension.id !== selection.dimensionId || !isLoaded(player.dimension, region)) {
      return player.sendMessage("§ePart of the region is too far away. Stand closer to the middle and try again.");
    }
    const manager = world.structureManager;
    const id = SAVED + name;
    if (savedNames().includes(name)) manager.delete(id);
    manager.createFromWorld(id, player.dimension, region.min, region.max, {
      includeEntities: false,
      saveMode: StructureSaveMode.World,
    });
    selections.delete(player.id);
    player.playSound("random.levelup");
    player.sendMessage(`§aSaved ${prettyName(name)} (${sizeText(region)}) in this world.§r When you have saved everything, export this world and import it into your structure library.`);
  };
  if (!savedNames().includes(name)) return store();
  await showForm(player, "Replace?", `${prettyName(name)} is already saved.`, [
    ["Replace it", store],
    ["Use another name", () => save(player, selection)],
  ]);
}

/** @param {Player} player */
function update(player) {
  const selection = selectionOf(player);
  if (!selection) return hint(player, "§bTap the first corner");
  if (!isInCamera(player)) hint(player, selection.region ? `§b${sizeText(selection.region)}  §7Tap for options` : "§bTap the opposite corner");
  for (const point of outline(selection.region ?? regionOf(selection.first, selection.first), 160)) {
    try {
      player.dimension.spawnParticle("slib:outline", point);
    } catch {
      // That edge is not loaded; keep drawing the rest.
    }
  }
}

export function startScanners() {
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      const held = player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex);
      if (held?.typeId === SCANNER) update(player);
    }
  }, 10);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    selections.delete(playerId);
    busy.delete(playerId);
    lastBlockTap.delete(playerId);
  });
}
