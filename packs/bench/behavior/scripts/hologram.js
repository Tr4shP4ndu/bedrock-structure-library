import { BUILDS, hologramOf, indexOf, mayCome } from "./builds.js";
import { afterMirror, originAfterTurn } from "./gizmo.js";
import { rotate } from "./rotate.js";

/** @import { Build } from "./builds.js" */
/** @import { Block, Entity, Vector3 } from "@minecraft/server" */

const FAMILY = "slib_hologram"; // every builds pack has a hologram of its own
export const MAX_MOVE = 48; // keeps the hologram loaded whenever its bench is
export const TOO_FAR = `§eThe hologram must stay within ${MAX_MOVE} blocks of the bench.`;

/** @param {Vector3} l */
export const locationKey = ({ x, y, z }) => `${x},${y},${z}`;

/** @param {Pick<Block, "dimension" | "location">} bench @returns {Entity | undefined} */
export function findHologram(bench) {
  return bench.dimension
    .getEntities({ families: [FAMILY] })
    .find((e) => e.getDynamicProperty("bench") === locationKey(bench.location));
}

/** @param {Entity} entity */
export const isHologram = (entity) => /^slib(_\w+)?:hologram$/.test(entity.typeId);

/** Structures are remembered by name, because their order changes when the pack is updated. @param {Entity} hologram @returns {Build | undefined} */
export function syncStructure(hologram) {
  const name = String(hologram.getDynamicProperty("structure"));
  const build = BUILDS.find((b) => b.name === name);
  if (!build) {
    if (!mayCome(name)) hologram.remove();
    return undefined;
  }
  const index = indexOf(build);
  if (hologram.getProperty("slib:structure") !== index) hologram.setProperty("slib:structure", index);
  return build;
}

/** @param {Entity} e */
export const originOf = ({ location: l }) => ({ x: Math.floor(l.x), y: Math.floor(l.y + 0.01), z: Math.floor(l.z) });

/** @param {Entity} e @param {"slib:layer" | "slib:rotation"} name */
export const numberOf = (e, name) => Number(e.getProperty(name));

/** What the workers do. Their moves are in the hologram's animation, made by scripts/lib/crew.mjs. */
export const CREW = { AWAY: 0, IDLE: 1, BUILDING: 2, CHEERING: 3 };

/** Whether the player wants to see the workers. @param {Entity} hologram */
export const showsCrew = (hologram) => hologram.getDynamicProperty("noCrew") !== true;

/** @param {Entity} hologram @param {number} doing one of CREW */
export function setCrew(hologram, doing) {
  const next = showsCrew(hologram) ? doing : CREW.AWAY;
  if (hologram.getProperty("slib:crew") !== next) hologram.setProperty("slib:crew", next);
}

/** Sends the workers to a block. @param {Entity} hologram @param {Vector3} pos counted from the hologram's first block */
export function sendCrew(hologram, pos) {
  const at = rotate(pos, (4 - numberOf(hologram, "slib:rotation")) % 4); // the model is turned afterwards
  for (const axis of /** @type {const} */ (["x", "y", "z"])) hologram.setProperty(`slib:at_${axis}`, Math.abs(at[axis]));
}

/** Shows a structure, in place of the current one if there is one. @param {Block} bench @param {Build} structure */
export function showHologram(bench, structure) {
  const current = findHologram(bench), type = hologramOf(structure);
  if (current?.typeId === type) {
    current.setDynamicProperty("structure", structure.name);
    current.setProperty("slib:layer", -1);
    syncStructure(current);
    return;
  }
  const { x, y, z } = bench.location;
  const hologram = bench.dimension.spawnEntity(type, current?.location ?? { x: x + 2.5, y, z: z + 0.5 });
  if (current) {
    // From another pack, so it is another entity. Everything the player chose stays.
    for (const name of ["slib:rotation", "slib:mirrored", "slib:blue"]) hologram.setProperty(name, current.getProperty(name) ?? 0);
    for (const name of ["noBoard", "noFill", "noCrew"]) hologram.setDynamicProperty(name, current.getDynamicProperty(name));
    current.remove();
  }
  hologram.setDynamicProperty("bench", locationKey(bench.location));
  hologram.setDynamicProperty("structure", structure.name);
  syncStructure(hologram);
}

/** Moves the hologram unless that is too far from its bench. @param {Entity} hologram @param {Vector3} to @returns {boolean} whether it moved */
export function moveHologram(hologram, to) {
  const [x, y, z] = String(hologram.getDynamicProperty("bench")).split(",").map(Number);
  if (Math.max(Math.abs(to.x - x), Math.abs(to.y - y), Math.abs(to.z - z)) > MAX_MOVE) return false;
  hologram.teleport({ x: to.x + 0.5, y: to.y, z: to.z + 0.5 });
  return true;
}

/** Turns the hologram clockwise around its middle. @param {Entity} hologram @param {{ size: number[] }} structure */
export function turnHologram(hologram, structure) {
  const turns = numberOf(hologram, "slib:rotation");
  if (!moveHologram(hologram, originAfterTurn(originOf(hologram), structure.size, turns))) return false;
  hologram.setProperty("slib:rotation", (turns + 1) % 4);
  return true;
}

/** @param {Entity} e */
export const isMirrored = (e) => e.getProperty("slib:mirrored") === true;

/** Mirrors the hologram left to right as the player sees it. @param {Entity} hologram @param {{ size: number[] }} structure @param {Vector3} look */
export function mirrorHologram(hologram, structure, look) {
  const next = afterMirror(originOf(hologram), structure.size, numberOf(hologram, "slib:rotation"), isMirrored(hologram), look);
  if (!moveHologram(hologram, next.origin)) return false;
  hologram.setProperty("slib:rotation", next.turns);
  hologram.setProperty("slib:mirrored", next.mirrored);
  return true;
}
