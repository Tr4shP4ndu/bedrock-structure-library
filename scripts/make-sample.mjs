// Writes structures/starter-hut.mcstructure, a small build for testing the whole pipeline.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as NBT from "nbtify";
import { ROOT } from "./lib/project.mjs";

const VERSION = (1 << 24) | (21 << 16) | (60 << 8);
const size = [7, 6, 7];
const [sx, sy, sz] = size;
const palette = [];
const keys = new Map();
const byte = (n) => new NBT.Int8(n);
const int = (n) => new NBT.Int32(n);

function block(name, states = {}) {
  const key = name + JSON.stringify(states, (_, v) => (typeof v === "object" ? v : String(v)));
  if (!keys.has(key)) {
    keys.set(key, palette.length);
    palette.push({ name: `minecraft:${name}`, states, version: int(VERSION) });
  }
  return keys.get(key);
}

const air = block("air");
const cobble = block("cobblestone");
const planks = block("oak_planks");
const log = block("oak_log", { pillar_axis: "y" });
const glass = block("glass");
const slab = block("oak_slab", { "minecraft:vertical_half": "bottom" });
const lantern = block("lantern", { hanging: byte(1) });
const stairs = (dir) => block("oak_stairs", { upside_down_bit: byte(0), weirdo_direction: int(dir) });

function blockAt(x, y, z) {
  const edgeX = x === 0 || x === sx - 1;
  const edgeZ = z === 0 || z === sz - 1;
  if (y === 0) return cobble;
  if (y <= 3) {
    if (edgeX && edgeZ) return log;
    if (x === 3 && z === 0 && y <= 2) return air; // doorway
    if (edgeX || edgeZ) return y === 2 && (x === 3 || z === 3) ? glass : planks;
    return x === 3 && z === 3 && y === 3 ? lantern : air;
  }
  if (y === 4) {
    if (x === 0) return stairs(0); // ascends east
    if (x === sx - 1) return stairs(1); // ascends west
    return planks;
  }
  return x >= 2 && x <= 4 ? slab : air;
}

const first = [];
for (let x = 0; x < sx; x++) for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) first.push(int(blockAt(x, y, z)));

const data = {
  format_version: int(1),
  size: size.map(int),
  structure: {
    block_indices: [first, first.map(() => int(-1))],
    entities: [],
    palette: { default: { block_palette: palette, block_position_data: {} } },
  },
  structure_world_origin: [int(0), int(0), int(0)],
};
const out = path.join(ROOT, "structures/starter-hut.mcstructure");
await writeFile(out, await NBT.write(data, { endian: "little", compression: null, rootName: "", bedrockLevel: false }));
console.log(`Wrote ${out}`);
