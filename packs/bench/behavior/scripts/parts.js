// Works out which part of the bench a player tapped. Pure, so it can be tested outside the game.

/** @typedef {{ x: number, y: number, z: number }} Vec */
/** @typedef {"box" | "book" | "lever" | "tools"} Part */

// Sizes are in 1/16 blocks, for a bench whose front faces north. Keep them in step with scripts/make-bench-art.py.
// Only the lever, the tools and the table top have their own places. Everything else is the storage crate.
/** @type {[Part, from: number[], to: number[]][]} */
const PARTS = [
  ["lever", [0, 11.5, 5], [3.4, 19.6, 11]],
  ["tools", [12.6, 11, 2], [16, 19, 13]], // the whole side of the table, since the tools are small
];
/** The table top before it is tilted around its middle. */
const TOP = { from: [0, 11.2, 1], to: [16, 14, 15], pivot: [12, 8], tilt: (22.5 * Math.PI) / 180 };

/** Turns a horizontal offset back to how it would be if the bench faced north. @type {Record<string, (x: number, z: number) => [number, number]>} */
const TO_NORTH = {
  north: (x, z) => [x, z],
  west: (x, z) => [-z, x],
  south: (x, z) => [-x, -z],
  east: (x, z) => [z, -x],
};

/** The other way around. @type {Record<string, (x: number, z: number) => [number, number]>} */
const FROM_NORTH = { north: TO_NORTH.north, west: TO_NORTH.east, south: TO_NORTH.south, east: TO_NORTH.west };

/** A place on the bench from the block's lowest corner, however the bench is turned. @param {string} facing @param {number} px @param {number} py @param {number} pz @returns {Vec} */
function placeOf(facing, px, py, pz) {
  const [x, z] = (FROM_NORTH[facing] ?? FROM_NORTH.north)(px / 16 - 0.5, pz / 16 - 0.5);
  return { x: x + 0.5, y: py / 16, z: z + 0.5 };
}
/** The torch on the lever. @param {string} facing */
export const leverTip = (facing) => placeOf(facing, 1.6, 17.6, 8);
/** The glowing ends of the tools. @param {string} facing */
export const toolTips = (facing) => [placeOf(facing, 14.4, 17.4, 9.6), placeOf(facing, 14.4, 16, 6.2)];

/** Whether the line from the eye through a point meets the bench's block. @param {Vec} eye @param {Vec} point */
export const hitsBlock = (eye, point) => enters([eye.x, eye.y, eye.z], [point.x, point.y, point.z], [0, 0, 0], [1, 1, 1]) < Infinity;

/**
 * Repairs a touch position. The game sometimes gives it from the wrong corner, depending on where the block is (MCPE-223452).
 * @param {Vec} point @param {string} face the side that was touched @returns {Vec}
 */
export function repairTouch(point, face) {
  const inside = (/** @type {number} */ v) => (v < 0 || v > 1 ? v - Math.floor(v) : v);
  const fixed = { x: inside(point.x), y: inside(point.y), z: inside(point.z) };
  const known = /** @type {Record<string, Partial<Vec>>} */ ({ Up: { y: 1 }, Down: { y: 0 }, North: { z: 0 }, South: { z: 1 }, West: { x: 0 }, East: { x: 1 } });
  return { ...fixed, ...known[face] };
}

/**
 * Follows the line from the player's eye through the tapped point.
 * @param {Vec} eye @param {Vec} point both counted from the block's lowest corner @param {string} facing where the bench's front points
 * @returns {Part}
 */
export function partAt(eye, point, facing) {
  const turn = TO_NORTH[facing] ?? TO_NORTH.north;
  const local = (/** @type {Vec} */ p) => {
    const [x, z] = turn(p.x - 0.5, p.z - 0.5);
    return [(x + 0.5) * 16, p.y * 16, (z + 0.5) * 16];
  };
  const from = local(eye);
  const to = local(point);
  /** @type {Part} */
  let best = "box";
  let nearest = Infinity;
  for (const [part, low, high] of PARTS) {
    const at = enters(from, to, low, high);
    if (at < nearest) {
      nearest = at;
      best = part;
    }
  }
  return enters(flatten(from), flatten(to), TOP.from, TOP.to) < nearest ? "book" : best;
}

/** Tilts a point back, as if the table top were level. @param {number[]} p */
function flatten([x, y, z]) {
  const [cos, sin] = [Math.cos(TOP.tilt), Math.sin(TOP.tilt)];
  const [dy, dz] = [y - TOP.pivot[0], z - TOP.pivot[1]];
  return [x, TOP.pivot[0] + dy * cos - dz * sin, TOP.pivot[1] + dy * sin + dz * cos];
}

/** How far along the line it enters a box, or Infinity if it misses. @param {number[]} from @param {number[]} to @param {number[]} low @param {number[]} high */
function enters(from, to, low, high) {
  let enter = 0;
  let leave = Infinity;
  for (let i = 0; i < 3; i++) {
    const step = to[i] - from[i];
    if (Math.abs(step) < 1e-9) {
      if (from[i] < low[i] || from[i] > high[i]) return Infinity;
      continue;
    }
    const a = (low[i] - from[i]) / step;
    const b = (high[i] - from[i]) / step;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave ? enter : Infinity;
}

const TURNS = ["north", "east", "south", "west"];
/** How many quarter turns clockwise from north. @param {string} facing */
export const turnsOf = (facing) => Math.max(0, TURNS.indexOf(facing));

/** From the middle of the bench to a place beside it, as seen by someone in front. @param {string} facing @param {number} right in blocks @returns {{ x: number, z: number }} */
export function beside(facing, right) {
  const [x, z] = (FROM_NORTH[facing] ?? FROM_NORTH.north)(-right, 0);
  return { x: x + 0, z: z + 0 };
}
