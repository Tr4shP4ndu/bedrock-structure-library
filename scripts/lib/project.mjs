import { readFile } from "node:fs/promises";
import path from "node:path";
import { loadLibrary } from "./structure.mjs";

export const ROOT = path.resolve(import.meta.dirname, "../..");
export const config = JSON.parse(await readFile(path.join(ROOT, "config.json"), "utf8"));

/** Loads the library, prints problems, and exits if any structure is invalid. */
export async function loadLibraryOrExit() {
  const { structures, errors, warnings } = await loadLibrary(path.join(ROOT, "structures"), config.limits);
  warnings.forEach((w) => console.warn(`Warning: ${w}`));
  errors.forEach((e) => console.error(`Error: ${e}`));
  if (errors.length) process.exit(1);
  return structures;
}
