// Which line of blocks a player points at. No Minecraft imports, so this can be tested outside the game.

/** @typedef {{ x: number, y: number, z: number }} Vec */

/** Straight, and diagonal in every way: 26 directions. @type {Vec[]} */
export const DIRECTIONS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => ({ x, y, z })))).filter(({ x, y, z }) => x || y || z);
export const MAX_LINE = 64;
const SHORTER = 0.002; // looking along a line, nearer blocks win

/** @param {Vec} from @param {Vec} direction @param {number} n */
export const step = (from, direction, n) => ({ x: from.x + direction.x * n, y: from.y + direction.y * n, z: from.z + direction.z * n });

/** How far a block's middle is from where the player looks, in radians. @param {Vec} block @param {Vec} eye @param {Vec} look */
function offSight(block, eye, look) {
  const [x, y, z] = [block.x + 0.5 - eye.x, block.y + 0.5 - eye.y, block.z + 0.5 - eye.z];
  const far = Math.hypot(x, y, z);
  return far < 0.5 ? Infinity : Math.acos(Math.max(-1, Math.min(1, (x * look.x + y * look.y + z * look.z) / far)));
}

/**
 * The line from a block to the place closest to the crosshair, without the block itself. Undefined while the player looks at the block.
 * @param {Vec} from @param {Vec} eye @param {Vec} look a direction of length 1 @returns {{ direction: Vec, length: number } | undefined}
 */
export function pickLine(from, eye, look) {
  let best = offSight(from, eye, look);
  let line;
  for (const direction of DIRECTIONS) {
    for (let n = 1; n <= MAX_LINE; n++) {
      const off = offSight(step(from, direction, n), eye, look) + n * SHORTER;
      if (off < best) {
        best = off;
        line = { direction, length: n };
      }
    }
  }
  return line;
}
