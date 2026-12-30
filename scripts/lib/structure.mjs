import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import * as NBT from "nbtify";

export const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** The structure's in-game ID. */
export const structureId = (name) => name.replaceAll("-", "_");

const AIR = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air"]);

// Some real exports contain repeated sections, which strict mode refuses.
const readNbt = async (bytes) =>
  (await NBT.read(bytes, { endian: "little", compression: null, bedrockLevel: false, strict: false })).data;

/** Parses .mcstructure bytes (little-endian NBT). Throws an Error with a readable message if invalid. */
export async function parseStructure(bytes) {
  let root;
  let structure;
  try {
    root = await readNbt(bytes);
    structure = root.structure;
    // Format version 2 (Minecraft 26.50+) can store this section as zlib-compressed NBT.
    if (structure instanceof Int8Array) {
      structure = await readNbt(inflateSync(structure, { maxOutputLength: 500_000_000 }));
    }
  } catch (e) {
    throw new Error(`not a readable .mcstructure file (${e.message})`);
  }
  const size = root.size && Array.from(root.size, Number);
  if (size?.length !== 3 || size.some((n) => !Number.isInteger(n) || n < 1)) {
    throw new Error("missing or invalid structure size");
  }
  const layers = structure?.block_indices;
  const palette = structure?.palette?.default?.block_palette;
  if (!layers?.length || !Array.isArray(palette)) {
    throw new Error("missing block data");
  }
  const volume = size[0] * size[1] * size[2];
  const indices = Array.from(layers, (layer) => Array.from(layer, Number));
  indices.forEach((layer, i) => {
    // The second (waterlogging) layer may legitimately be empty.
    if (layer.length !== volume && !(i > 0 && layer.length === 0)) {
      throw new Error(`block layer ${i} has ${layer.length} entries, expected ${volume}`);
    }
    if (layer.some((n) => n < -1 || n >= palette.length)) {
      throw new Error(`block layer ${i} refers to a block that is not in the palette`);
    }
  });
  const blockCount = indices[0].filter((n) => n >= 0 && !AIR.has(String(palette[n].name))).length;
  if (blockCount === 0) throw new Error("structure contains no blocks");
  return { size, blockCount };
}

/** Loads and checks every structure. Never throws for a bad structure: problems are returned in `errors`. */
export async function loadLibrary(dir, limits) {
  const files = (await readdir(dir)).filter((f) => !f.startsWith(".")).sort();
  const errors = [];
  const warnings = [];
  const structures = [];
  const seen = new Set();
  const structureFiles = files.filter((f) => f.toLowerCase().endsWith(".mcstructure"));

  for (const file of files) {
    if (structureFiles.includes(file) || file === "README.md") continue;
    if (!file.endsWith(".json")) errors.push(`${file}: only .mcstructure and .json files belong here`);
    else if (!structureFiles.includes(file.replace(/\.json$/, ".mcstructure"))) {
      errors.push(`${file}: there is no matching .mcstructure file`);
    }
  }

  for (const file of structureFiles) {
    const name = file.slice(0, -".mcstructure".length);
    try {
      const id = structureId(name.toLowerCase());
      if (seen.has(id)) throw new Error("another file has the same name (- and _ count as the same)");
      seen.add(id);
      if (!file.endsWith(".mcstructure") || !NAME_PATTERN.test(name)) {
        throw new Error("use only lowercase letters, numbers, - and _ in the file name");
      }
      const bytes = await readFile(path.join(dir, file));
      if (bytes.length > limits.maxFileBytes) throw new Error(`file is larger than ${limits.maxFileBytes} bytes`);
      const info = await parseStructure(bytes);
      if (info.size.some((n, i) => n > limits.maxSize[i])) {
        throw new Error(`size ${info.size.join("x")} is over the ${limits.maxSize.join("x")} limit`);
      }
      if (info.blockCount > limits.warnBlocks) {
        warnings.push(`${file}: ${info.blockCount} blocks may run slowly on phones`);
      }
      const meta = files.includes(`${name}.json`) ? await readMeta(path.join(dir, `${name}.json`)) : {};
      structures.push({ name, file, bytes, title: name.replaceAll(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()), ...meta, ...info });
    } catch (e) {
      errors.push(`${file}: ${e.message}`);
    }
  }
  // HoloPrint built 40 varied structures into one pack in testing, but ran out of memory at 80.
  if (structureFiles.length > limits.maxStructures) {
    errors.push(`${structureFiles.length} structures is over the limit of ${limits.maxStructures} per pack`);
  }
  if (!structureFiles.length) errors.push("no .mcstructure files found");
  return { structures, errors, warnings };
}

async function readMeta(file) {
  let raw;
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    throw new Error(`its .json file is invalid (${e.message})`);
  }
  const meta = {};
  for (const key of ["title", "author", "description"]) {
    if (raw?.[key] === undefined) continue;
    if (typeof raw[key] !== "string") throw new Error(`"${key}" in its .json file must be text`);
    meta[key] = raw[key];
  }
  return meta;
}
