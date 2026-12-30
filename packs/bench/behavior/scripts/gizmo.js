// The gizmo's geometry, with no Minecraft imports. Handle positions match the model in scripts/make-bench-art.py.
import { rotate } from "./rotate.js";

/** @typedef {{ x: number, y: number, z: number }} Vec */
/** @typedef {{ name: "x" | "y" | "z" | "turn" | "free", hover: number, points: Vec[] }} Handle */

/** @param {Vec} a @param {Vec} b */
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
/** @param {Vec} a @param {Vec} b @param {number} [s] */
export const plus = (a, b, s = 1) => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });

/** @type {Record<"x" | "y" | "z", Vec>} */
export const AXES = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };
const ORIGIN = { x: 0, y: 0, z: 0 };
/** Points along an arrow, from its base to its tip. @param {Vec} axis */
const arrow = (axis) => [0.8, 1.2, 1.6, 2, 2.3].map((s) => plus(ORIGIN, axis, s));

/** @type {Handle[]} */
export const HANDLES = [
  { name: "x", hover: 1, points: arrow(AXES.x) },
  { name: "y", hover: 2, points: arrow(AXES.y) },
  { name: "z", hover: 3, points: arrow(AXES.z) },
  { name: "turn", hover: 4, points: [{ x: 1.4, y: 0, z: 1.4 }] },
  { name: "free", hover: 5, points: [ORIGIN] },
];

/** Finds the handle being looked at. Aiming gets more forgiving with distance. @param {Vec} center @param {Vec} eye @param {Vec} look a unit vector */
export function pickHandle(center, eye, look) {
  /** @type {Handle | undefined} */
  let best;
  let bestAngle = Infinity;
  for (const handle of HANDLES) {
    for (const point of handle.points) {
      const to = plus(plus(center, point), eye, -1);
      const along = dot(to, look);
      if (along <= 0) continue;
      const miss = Math.sqrt(Math.max(0, dot(to, to) - along * along));
      if (miss < Math.max(0.35, along * 0.045) && miss / along < bestAngle) {
        best = handle;
        bestAngle = miss / along;
      }
    }
  }
  return best;
}

/** How far along an axis the player is looking, or undefined when looking straight down it. @param {Vec} center @param {Vec} axis @param {Vec} eye @param {Vec} look */
export function alongAxis(center, axis, eye, look) {
  const w = plus(eye, center, -1);
  const slope = dot(axis, look);
  const spread = 1 - slope * slope;
  if (spread < 0.02) return undefined;
  const s = (dot(axis, w) - slope * dot(look, w)) / spread;
  return dot(plus(plus(center, axis, s), eye, -1), look) > 0 ? s : undefined;
}

/** The middle block of the bottom layer, relative to the first block. Turning happens around it. @param {number[]} size @param {number} turns */
export const pivotOf = ([w, , d], turns) => rotate({ x: Math.floor((w - 1) / 2), y: 0, z: Math.floor((d - 1) / 2) }, turns);

/** Where the first block goes when turning once clockwise around the middle. @param {Vec} origin @param {number[]} size @param {number} turns */
export const originAfterTurn = (origin, size, turns) =>
  plus(plus(origin, pivotOf(size, turns)), pivotOf(size, (turns + 1) % 4), -1);
