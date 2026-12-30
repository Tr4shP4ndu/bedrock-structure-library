/**
 * Turns a structure position clockwise (seen from above) around the structure's first block.
 * @param {{ x: number, y: number, z: number }} pos
 * @param {number} turns 0 to 3
 */
export function rotate({ x, y, z }, turns) {
  switch (turns) {
    case 1: return { x: -z, y, z: x };
    case 2: return { x: -x, y, z: -z };
    case 3: return { x: z, y, z: -x };
    default: return { x, y, z };
  }
}
