// Downloads files of Minecraft's resource pack from Mojang once, and keeps them in .cache. Only for Node: the app keeps its own.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./project.mjs";
import { SAMPLES } from "./textures.mjs";

/** @type {import("./textures.mjs").GetFile} */
export async function minecraftFile(name) {
  const file = path.join(ROOT, ".cache/minecraft", /** @type {RegExpMatchArray} */ (SAMPLES.match(/@([^/]+)/))[1], name);
  const saved = await readFile(file).catch(() => undefined);
  if (saved) return new Uint8Array(saved);
  const answer = await fetch(SAMPLES + name);
  if (answer.status === 404 || answer.status === 403) return undefined; // it answers 403 for some files that do not exist
  if (!answer.ok) throw new Error(`Minecraft's ${name} could not be downloaded (${answer.status})`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  return bytes;
}
