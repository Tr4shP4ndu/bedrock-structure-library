import { system, world } from "@minecraft/server";
import { isBuilding } from "./build.js";
import { AXES, alongAxis, pickHandle, pivotOf, plus } from "./gizmo.js";
import { TOO_FAR, findHologram, locationKey, mirrorHologram, moveHologram, numberOf, originOf, syncStructure, turnHologram } from "./hologram.js";

/** @import { Block, Entity, Player, Vector3 } from "@minecraft/server" */
/** @typedef {{ name: "x" | "y" | "z" | "free", from: Vector3, center: Vector3, start: number }} Drag */
/** @typedef {{ gizmo?: Entity, drag?: Drag, lastTap: number }} Session */

export const GIZMO = "slib:gizmo";
const LINK = "slib:linked";
const HEIGHT = 1.5; // about eye level when standing beside the hologram
const REACH = 48;

/** @type {Map<string, Session>} */
const sessions = new Map();

/** @param {Entity} gizmo */
export const isGizmoInUse = (gizmo) => [...sessions.values()].some((s) => s.gizmo?.id === gizmo.id);

/** @param {Player} player */
export const holdsWand = (player) =>
  player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === "slib:wand";

/** Links the wand's holder to a bench. Returns whether that is a change. @param {Player} player @param {Block} bench */
export function linkWand(player, bench) {
  const link = `${bench.dimension.id}|${locationKey(bench.location)}`;
  if (player.getDynamicProperty(LINK) === link) return false;
  player.setDynamicProperty(LINK, link);
  const session = sessions.get(player.id);
  if (session) session.drag = undefined;
  player.playSound("random.orb");
  player.onScreenDisplay.setActionBar("§bBench selected");
  return true;
}

/** @param {Player} player */
function linkedHologram(player) {
  const [dimensionId, bench] = String(player.getDynamicProperty(LINK) ?? "").split("|");
  if (!bench || player.dimension.id !== dimensionId) return undefined;
  const [x, y, z] = bench.split(",").map(Number);
  const hologram = findHologram({ dimension: player.dimension, location: { x, y, z } });
  const structure = hologram && syncStructure(hologram);
  return hologram && structure ? { hologram, structure } : undefined;
}

/** @param {Entity} hologram @param {{ size: number[] }} structure */
function centerOf(hologram, structure) {
  const pivot = plus(originOf(hologram), pivotOf(structure.size, numberOf(hologram, "slib:rotation")));
  return { x: pivot.x + 0.5, y: pivot.y + HEIGHT, z: pivot.z + 0.5 };
}

/** Handles one tap of the wand. One tap can arrive as two events, so close repeats are ignored. @param {Player} player */
export function tapWand(player) {
  const session = sessions.get(player.id);
  const tick = system.currentTick;
  if (session && tick - session.lastTap < 6) return;
  if (session) session.lastTap = tick;
  const target = linkedHologram(player);
  if (!session || !target) {
    return player.onScreenDisplay.setActionBar("§eTap a Structure Bench that is showing a hologram");
  }
  const { hologram, structure } = target;
  if (session.drag) {
    if (player.isSneaking) moveHologram(hologram, session.drag.from);
    player.playSound("random.click");
    session.drag = undefined;
    return;
  }
  if (isBuilding(hologram)) return player.onScreenDisplay.setActionBar("§eStop building before moving the hologram");

  const center = centerOf(hologram, structure);
  const eye = player.getHeadLocation();
  const look = player.getViewDirection();
  const handle = pickHandle(center, eye, look);
  if (!handle) return;
  player.playSound("random.click");
  if (handle.name === "turn" || handle.name === "mirror") {
    const done = handle.name === "turn" ? turnHologram(hologram, structure) : mirrorHologram(hologram, structure, look);
    if (!done) player.onScreenDisplay.setActionBar(TOO_FAR);
    return;
  }
  const start = handle.name === "free" ? 0 : alongAxis(center, AXES[handle.name], eye, look);
  if (start === undefined) return player.onScreenDisplay.setActionBar("§eStep to the side to drag this arrow");
  session.drag = { name: handle.name, from: originOf(hologram), center, start };
}

/** Moves the hologram to follow the player's view. @param {Player} player @param {Drag} drag @param {Entity} hologram @param {{ size: number[] }} structure */
function follow(player, drag, hologram, structure) {
  /** @type {Vector3} */
  let to;
  if (drag.name === "free") {
    const hit = player.getBlockFromViewDirection({ maxDistance: REACH });
    if (!hit) return true;
    const side = { Up: [0, 1, 0], Down: [0, -1, 0], North: [0, 0, -1], South: [0, 0, 1], West: [-1, 0, 0], East: [1, 0, 0] }[hit.face];
    const spot = plus(hit.block.location, { x: side[0], y: side[1], z: side[2] });
    to = plus(spot, pivotOf(structure.size, numberOf(hologram, "slib:rotation")), -1);
  } else {
    const axis = AXES[drag.name];
    const now = alongAxis(drag.center, axis, player.getHeadLocation(), player.getViewDirection());
    if (now === undefined) return true;
    to = plus(drag.from, axis, Math.round(now - drag.start));
  }
  return locationKey(to) === locationKey(originOf(hologram)) || moveHologram(hologram, to);
}

/** @param {Player} player */
function update(player) {
  const target = holdsWand(player) ? linkedHologram(player) : undefined;
  let session = sessions.get(player.id);
  if (!target) {
    if (session?.gizmo?.isValid) session.gizmo.remove();
    sessions.delete(player.id);
    return;
  }
  const { hologram, structure } = target;
  if (!session) sessions.set(player.id, (session = { lastTap: -100 }));
  if (isBuilding(hologram)) session.drag = undefined;

  let hover = 0;
  if (session.drag) {
    const { name } = session.drag;
    const moved = follow(player, session.drag, hologram, structure);
    hover = { x: 1, y: 2, z: 3, free: 5 }[name];
    const o = originOf(hologram);
    player.onScreenDisplay.setActionBar(moved ? `${o.x}, ${o.y}, ${o.z}  §7Tap to drop, sneak and tap to undo` : TOO_FAR);
  }
  const center = centerOf(hologram, structure);
  if (!session.drag) {
    const handle = pickHandle(center, player.getHeadLocation(), player.getViewDirection());
    hover = handle?.hover ?? 0;
    if (handle) player.onScreenDisplay.setActionBar({ turn: "Tap to rotate", mirror: "Tap to mirror" }[String(handle.name)] ?? "Tap to grab");
  }

  if (!session.gizmo?.isValid) session.gizmo = player.dimension.spawnEntity(GIZMO, center);
  else if (locationKey(session.gizmo.location) !== locationKey(center)) session.gizmo.teleport(center);
  if (session.gizmo.getProperty("slib:hover") !== hover) session.gizmo.setProperty("slib:hover", hover);
}

export function startWands() {
  system.runInterval(() => {
    for (const player of world.getAllPlayers()) {
      try {
        update(player);
      } catch (e) {
        // For example, the area was unloaded mid-drag. Start afresh next time.
        const gizmo = sessions.get(player.id)?.gizmo;
        if (gizmo?.isValid) gizmo.remove();
        sessions.delete(player.id);
        console.warn(`Blueprint Wand: ${e}`);
      }
    }
  }, 2);
  world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    const gizmo = sessions.get(playerId)?.gizmo;
    if (gizmo?.isValid) gizmo.remove();
    sessions.delete(playerId);
  });
}
