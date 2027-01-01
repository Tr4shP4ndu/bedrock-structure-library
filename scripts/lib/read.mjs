// Reads .mcstructure files. Runs both in Node and inside the iPhone app.
import { Unzlib } from "fflate";
import * as NBT from "nbtify";

/** @typedef {{ id: string, states: Record<string, string | number | boolean> }} BlockData */
/** @typedef {{ size: number[], palette: BlockData[], layers: number[][], blockCount: number }} Structure
 * Both layers hold a palette number per block, or -1: x first, then y, then z. The second one holds water. */

const AIR = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);
const MAX_UNPACKED = 500_000_000;

// Some real exports contain repeated sections, which strict mode refuses.
const readNbt = async (bytes) =>
  /** @type {any} */ ((await NBT.read(bytes, { endian: "little", compression: null, bedrockLevel: false, strict: false })).data);

function unpack(packed) {
  const parts = [];
  let total = 0, isDone = false;
  const stream = new Unzlib((part, isLast) => {
    total += part.length;
    if (total > MAX_UNPACKED) throw new Error("it is too large when unpacked");
    parts.push(part);
    isDone = isLast;
  });
  const bytes = new Uint8Array(packed.buffer, packed.byteOffset, packed.length);
  // In small pieces, so a file that unpacks to far too much is stopped early.
  for (let i = 0; i < bytes.length; i += 65536) stream.push(bytes.subarray(i, i + 65536), i + 65536 >= bytes.length);
  if (!isDone) throw new Error("its block data is cut off");
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** Throws an Error with a readable message if the file is invalid. @param {Uint8Array} bytes @returns {Promise<Structure>} */
export async function readStructure(bytes) {
  let root, structure;
  try {
    root = await readNbt(bytes);
    structure = root.structure;
    // Format version 2 (Minecraft 26.50+) can store this section as zlib-compressed NBT.
    if (structure instanceof Int8Array) structure = await readNbt(unpack(structure));
  } catch (e) {
    throw new Error(`not a readable .mcstructure file (${e.message})`);
  }
  const size = root.size && Array.from(root.size, Number);
  if (size?.length !== 3 || size.some((n) => !Number.isInteger(n) || n < 1)) throw new Error("missing or invalid structure size");
  const found = structure?.block_indices;
  const blocks = structure?.palette?.default?.block_palette;
  if (!found?.length || !Array.isArray(blocks)) throw new Error("missing block data");
  const volume = size[0] * size[1] * size[2];
  const layers = Array.from(found, (layer) => Array.from(layer, Number));
  layers.forEach((layer, i) => {
    // The second (waterlogging) layer may legitimately be empty.
    if (layer.length !== volume && !(i > 0 && layer.length === 0)) throw new Error(`block layer ${i} has ${layer.length} entries, expected ${volume}`);
    if (layer.some((n) => n < -1 || n >= blocks.length)) throw new Error(`block layer ${i} refers to a block that is not in the palette`);
  });
  const palette = blocks.map(({ name, states }) => ({
    id: String(name), states: Object.fromEntries(Object.entries(states ?? {}).map(([key, value]) => [key, value.valueOf()])),
  }));
  const blockCount = layers[0].filter((n) => n >= 0 && !AIR.has(palette[n].id)).length;
  if (blockCount === 0) throw new Error("structure contains no blocks");
  return { size, palette, layers, blockCount };
}
