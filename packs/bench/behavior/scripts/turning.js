// The ways a block can be turned by hand. No Minecraft imports, so this can be tested outside the game.

/** @import { BlockData, States } from "./blocks.js" */

const SIDES = ["north", "east", "south", "west"];
const ALL = [...SIDES, "up", "down"];
/** What the numbers of `facing_direction` mean. */
const NUMBERED = ["down", "up", "north", "south", "west", "east"];
/** Where the high side of stairs is, for each `weirdo_direction`. */
const STAIRS = ["east", "west", "south", "north"];
const OPPOSITE = /** @type {Record<string, string>} */ ({ north: "south", south: "north", east: "west", west: "east" });
const LIES_DOWN = /piston$|dispenser$|dropper$|observer$|barrel$|_rod$|button$|command_block$/; // blocks that can also point up and down

/** The values of each state in the order that turning goes through them, clockwise first. @type {[string, (id: string) => (string | number | boolean)[]][]} */
const WAYS = [
  // The names of today come first, because a block can have an old one as well.
  ["minecraft:facing_direction", () => ALL],
  ["minecraft:block_face", () => ALL],
  ["minecraft:cardinal_direction", () => SIDES],
  ["facing_direction", (id) => (LIES_DOWN.test(id) ? ALL : id.endsWith("hopper") ? [...SIDES, "down"] : /_(skull|head)$/.test(id) ? ["up", ...SIDES] : SIDES).map((way) => NUMBERED.indexOf(way))],
  ["weirdo_direction", () => SIDES.map((way) => STAIRS.indexOf(way))],
  ["direction", () => [0, 1, 2, 3]],
  ["pillar_axis", () => ["y", "x", "z"]],
  ["torch_facing_direction", () => ["top", ...SIDES]],
  ["orientation", () => [...SIDES.map((way) => `${way}_up`), ...SIDES.map((way) => `up_${way}`), ...SIDES.map((way) => `down_${way}`)]],
  ["lever_direction", () => [...SIDES, "up_north_south", "up_east_west", "down_north_south", "down_east_west"]],
  ["rail_direction", (id) => (id.endsWith(":rail") ? [0, 1, 6, 7, 8, 9] : [0, 1])],
];
/** The same for the half of the block space it is in. @type {[string, (string | boolean)[]][]} */
const HALVES = [
  ["upside_down_bit", [false, true]], ["minecraft:vertical_half", ["bottom", "top"]],
  ["attachment", ["standing", "hanging", "side"]], ["hanging", [false, true]], // grindstones and bells, and lanterns
];
/** All names of states that say how a block is turned. */
export const TURN_STATES = [...WAYS, ...HALVES].map(([name]) => name);

/** Every way to turn a block. One or none means that it can't be turned. @param {BlockData} block @returns {States[]} */
export function turnsOf({ id, states }) {
  const way = WAYS.find(([key]) => key in states), half = id.endsWith("hanging_sign") ? undefined : HALVES.find(([key]) => key in states);
  /** @type {States[]} */
  const ways = way ? way[1](id).map((value) => ({ ...states, [way[0]]: value })) : [states];
  return half ? half[1].flatMap((value) => ways.map((s) => ({ ...s, [half[0]]: value }))) : ways;
}

/** The next way to turn a block, and which one that is. @param {BlockData} block @returns {{ block: BlockData, number: number, of: number } | undefined} */
export function nextTurn(block) {
  const ways = turnsOf(block);
  if (ways.length < 2) return undefined;
  const now = ways.findIndex((way) => Object.entries(way).every(([key, value]) => block.states[key] === value));
  const next = (now + 1) % ways.length;
  return { block: { id: block.id, states: ways[next] }, number: next + 1, of: ways.length };
}

/** Where its front points, for the arrow: the face of an observer, the head of a piston, the high side of stairs. "" if that isn't clear. @param {BlockData} block */
export function frontOf({ id, states }) {
  if (/repeater$|comparator$|door$|anvil$/.test(id)) return "";
  if ("weirdo_direction" in states) return STAIRS[Number(states.weirdo_direction)] ?? "";
  const named = states["minecraft:facing_direction"] ?? states["minecraft:cardinal_direction"] ?? states["minecraft:block_face"];
  if (named !== undefined) return String(named);
  if ("facing_direction" in states) {
    const way = NUMBERED[Number(states.facing_direction)] ?? "";
    return /piston$/.test(id) ? OPPOSITE[way] ?? way : way; // pistons save the other side, unless it is up or down
  }
  return "";
}

/**
 * How the game would place a block for someone who looks this way: most fronts point to the player, and stairs and observers away.
 * Undefined if the block has no clear front. @param {BlockData} block @param {number} yaw @returns {BlockData | undefined}
 */
export function placedFrom(block, yaw) {
  const view = ["south", "west", "north", "east"][((Math.round(yaw / 90) % 4) + 4) % 4];
  const front = /stairs$|observer$/.test(block.id) ? view : OPPOSITE[view];
  const states = turnsOf(block).find((way) => frontOf({ id: block.id, states: way }) === front);
  return states && { id: block.id, states };
}
