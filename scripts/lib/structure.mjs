import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { structureId } from "./bench.mjs";
import { readStructure } from "./read.mjs";

export const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Checks .mcstructure bytes. Throws an Error with a readable message if invalid. */
export async function parseStructure(bytes) {
  const { size, blockCount } = await readStructure(bytes);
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
  for (const key of ["title", "author", "description", "folder"]) {
    if (raw?.[key] === undefined) continue;
    if (typeof raw[key] !== "string") throw new Error(`"${key}" in its .json file must be text`);
    meta[key] = raw[key];
  }
  return meta;
}
