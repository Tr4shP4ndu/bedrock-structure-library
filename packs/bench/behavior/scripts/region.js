// Region math and naming for the Blueprint Scanner, with no Minecraft imports.

/** @typedef {{ x: number, y: number, z: number }} Vec */
/** @typedef {{ min: Vec, max: Vec }} Region Both corners are included. */

export const MAX_SIZE = { x: 64, y: 384, z: 64 };

/** @param {Vec} a @param {Vec} b @returns {Region} */
export const regionOf = (a, b) => ({
  min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) },
  max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) },
});

/** @param {Region} r */
export const sizeOf = ({ min, max }) => ({ x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 });

/** @param {Region} r */
export function isTooBig(r) {
  const s = sizeOf(r);
  return s.x > MAX_SIZE.x || s.y > MAX_SIZE.y || s.z > MAX_SIZE.z;
}

/** Turns what the player typed into a safe structure name, or "" if nothing usable is left. @param {string} text */
export const toName = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, 40)
    .replace(/^_+|_+$/g, "");

/** Evenly spaced points along the edges of a region. @param {Region} r @param {number} limit @returns {Vec[]} */
export function outline(r, limit) {
  const { min } = r;
  const s = sizeOf(r);
  const step = Math.max(0.5, (4 * (s.x + s.y + s.z)) / limit);
  /** @type {Vec[]} */
  const points = [];
  for (const [axis, b, c] of /** @type {["x" | "y" | "z", "x" | "y" | "z", "x" | "y" | "z"][]} */ ([["x", "y", "z"], ["y", "x", "z"], ["z", "x", "y"]])) {
    for (const [i, j] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
      for (let t = 0; t <= s[axis]; t += step) {
        const p = { ...min };
        p[axis] += t;
        p[b] += i * s[b];
        p[c] += j * s[c];
        points.push(p);
      }
    }
  }
  return points;
}
