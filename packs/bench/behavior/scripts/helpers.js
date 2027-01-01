// The little fellas: workers that come to look at a finished build, and can be tamed. How they fly, follow and sit is in entities/helper.json.
import { GameMode, system, world } from "@minecraft/server";

/** @import { Block, Dimension, Entity, Player, Vector3 } from "@minecraft/server" */

export const HELPER = "slib:helper";
const MIN_PLACED = 30; // smaller builds don't draw a crowd
const CHANCE = 0.25; // after the first one, which always comes
const STAYS_FOR = 300; // seconds
const CHECK_EVERY = 5; // seconds
const CHEER_TICKS = 80;
const NEARBY = 32;
const OFF = "slib:noHelpers";

/** @param {Entity} helper Only visitors have a time at which they leave. */
const timeLeft = (helper) => /** @type {number | undefined} */ (helper.getDynamicProperty("timeLeft"));
/** @param {Vector3} a @param {Vector3} b */
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Whether little fellas come to look at builds in this world. */
export const helpersVisit = () => world.getDynamicProperty(OFF) !== true;

/** @param {boolean} visit */
export function setHelpersVisit(visit) {
  world.setDynamicProperty(OFF, visit ? undefined : true);
  if (visit) return;
  for (const helper of loadedHelpers()) if (timeLeft(helper) !== undefined) sendAway(helper);
}

/** Those in every dimension that has a player in it. */
function loadedHelpers() {
  const dimensions = new Map(world.getAllPlayers().map((player) => [player.dimension.id, player.dimension]));
  return [...dimensions.values()].flatMap((dimension) => dimension.getEntities({ type: HELPER }));
}

/** @param {Dimension} dimension @param {string} particle @param {Vector3} at @param {string} sound */
function puff(dimension, particle, at, sound) {
  try {
    dimension.spawnParticle(particle, { x: at.x, y: at.y + 0.5, z: at.z });
    dimension.playSound(sound, at);
  } catch {
    // Only for show, so an unloaded area doesn't matter.
  }
}

/** When each player last asked theirs to build, because holding a finger down repeats it. @type {Map<string, number>} */
const asked = new Map();
/** @type {Map<string, number>} helper ID to the tick at which it stops cheering */
const cheering = new Map();

/** @param {Entity} helper */
function cheer(helper) {
  cheering.set(helper.id, system.currentTick + CHEER_TICKS);
  helper.setProperty("slib:cheer", true);
  puff(helper.dimension, "slib:spark", helper.location, "mob.slib_helper.happy");
  system.runTimeout(() => {
    if (system.currentTick < (cheering.get(helper.id) ?? 0)) return; // it was cheered up again
    cheering.delete(helper.id);
    if (helper.isValid) helper.setProperty("slib:cheer", false);
  }, CHEER_TICKS);
}

/** The player's own little fella that is closest. @param {Player} player @param {number} range @returns {Entity | undefined} */
export const petNear = (player, range) =>
  player.dimension.getEntities({ type: HELPER })
    .filter((helper) => helper.getDynamicProperty("owner") === player.id && distance(helper.location, player.location) <= range)
    .sort((a, b) => distance(a.location, player.location) - distance(b.location, player.location))[0];

/** @param {Player} player @param {number} range */
export const hasPetNear = (player, range) => !!petNear(player, range);

/** Those that are building with the Free Camera. They stay where they are, out of sight, so they still sit or follow afterwards. @type {Set<string>} */
const building = new Set();

/** @param {Entity} helper */
export function goBuild(helper) {
  building.add(helper.id);
  helper.setProperty("slib:away", true);
}

/** @param {Entity} helper */
export function comeBack(helper) {
  building.delete(helper.id);
  if (!helper.isValid) return;
  helper.setProperty("slib:away", false);
  puff(helper.dimension, "slib:spark", helper.location, "random.pop");
}

/** @param {Entity} helper */
function sendAway(helper) {
  puff(helper.dimension, "slib:burst", helper.location, "mob.slib_helper.bye");
  helper.remove();
}

/** A free place to appear: above the bench, or beside it. @param {Block} bench @returns {Vector3 | undefined} */
function placeBy({ dimension, location: { x, y, z } }) {
  for (const [dx, dy, dz] of [[0, 2, 0], [0, 1, 0], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
    try {
      if (dimension.getBlock({ x: x + dx, y: y + dy, z: z + dz })?.typeId === "minecraft:air") return { x: x + dx + 0.5, y: y + dy + 0.1, z: z + dz + 0.5 };
    } catch {
      // Above the top of the world, or not loaded.
    }
  }
}

/** Called when a build is finished: little fellas nearby cheer, and a new one may come. @param {Player} player @param {Block} bench @param {number} placed */
export function onBuilt(player, bench, placed) {
  if (!placed || !bench.isValid) return;
  const near = bench.dimension.getEntities({ type: HELPER }).filter((helper) => distance(helper.location, bench.location) < NEARBY);
  near.forEach(cheer);
  if (placed < MIN_PLACED || !player.isValid || !helpersVisit() || near.some((helper) => timeLeft(helper) !== undefined)) return;
  const hasMet = player.getDynamicProperty("slib:metHelper") === true;
  if (hasMet && Math.random() >= CHANCE) return;
  const at = placeBy(bench);
  if (!at) return;
  const helper = bench.dimension.spawnEntity(HELPER, at);
  helper.setDynamicProperty("timeLeft", STAYS_FOR);
  helper.triggerEvent("slib:visit");
  player.setDynamicProperty("slib:metHelper", true);
  puff(bench.dimension, "slib:burst", at, "random.pop");
  cheer(helper);
  player.sendMessage("§dA little fella came to look at your build!§r Give it an §dAmethyst Shard§r within five minutes and it stays with you.");
}

/** Visitors leave after a while. Time only passes while someone is there. */
function passTime() {
  for (const helper of loadedHelpers()) {
    if (helper.getProperty("slib:cheer") && !cheering.has(helper.id)) helper.setProperty("slib:cheer", false); // the game was closed while it cheered
    if (helper.getProperty("slib:away") && !building.has(helper.id)) helper.setProperty("slib:away", false); // or while it was building
    const left = timeLeft(helper);
    if (left === undefined) continue;
    if (helper.getComponent("minecraft:is_tamed")) helper.setDynamicProperty("timeLeft", undefined);
    else if (left <= CHECK_EVERY) sendAway(helper);
    else helper.setDynamicProperty("timeLeft", left - CHECK_EVERY);
  }
}

/** The game does the taming. This remembers who did it, and celebrates. @param {Player} player @param {Entity} helper */
function onTouched(player, helper) {
  if (!helper.isValid || !player.isValid || !helper.getComponent("minecraft:is_tamed") || helper.getDynamicProperty("owner") !== undefined) return;
  helper.setDynamicProperty("owner", player.id);
  helper.setDynamicProperty("timeLeft", undefined);
  puff(helper.dimension, "slib:burst", helper.location, "random.levelup");
  cheer(helper);
  player.sendMessage("§aYou have a little fella!§r It follows you. Tap it to let it wait, and tap again to go on. A Name Tag gives it a name.\n§dSneak and tap it to build together:§r it flies around with the Free Camera and places your blocks for you.");
}

/** Nothing hurts them, so this is how to let one go. @param {Player} player @param {Entity} helper */
function onHit(player, helper) {
  const owner = helper.getDynamicProperty("owner");
  if (player.isSneaking && player.getGameMode() === GameMode.Creative && (owner === undefined || owner === player.id)) sendAway(helper);
}

/** @param {(player: Player, helper: Entity) => void} onAsked what to do when a player sneaks and taps their own */
export function startHelpers(onAsked) {
  system.runInterval(passTime, CHECK_EVERY * 20);
  world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
    // A moment later, when the game has changed it into a pet.
    if (target.isValid && target.typeId === HELPER) system.runTimeout(() => onTouched(player, target), 2);
  });
  // Sneaking asks it to build, instead of letting it sit or stand up.
  world.beforeEvents.playerInteractWithEntity.subscribe((event) => {
    const { player, target } = event;
    if (event.cancel || !player.isSneaking || target.typeId !== HELPER || target.getDynamicProperty("owner") !== player.id) return;
    event.cancel = true;
    if (system.currentTick - (asked.get(player.id) ?? -100) < 10) return;
    asked.set(player.id, system.currentTick);
    system.run(() => {
      if (player.isValid && target.isValid) onAsked(player, target);
    });
  });
  world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
    if (hitEntity.isValid && hitEntity.typeId === HELPER && damagingEntity.typeId === "minecraft:player") onHit(/** @type {Player} */ (damagingEntity), hitEntity);
  });
}
