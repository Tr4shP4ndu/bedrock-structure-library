// Builds dist/structure-bench.mcaddon.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assembleBench } from "./lib/bench.mjs";
import { packVersion } from "./lib/pack.mjs";
import { ROOT, config, loadLibraryOrExit } from "./lib/project.mjs";
import { minecraftFile } from "./lib/samples.mjs";
import { Textures } from "./lib/textures.mjs";

async function readTree(dir) {
  const files = {};
  for (const entry of await readdir(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[path.relative(path.join(ROOT, dir), file).split(path.sep).join("/")] = new Uint8Array(await readFile(file));
  }
  return files;
}

const version = packVersion(process.env.BUILD_NUMBER);
const structures = await loadLibraryOrExit();
const source = { behavior: await readTree("packs/bench/behavior"), resource: await readTree("packs/bench/resource") };
const addon = await assembleBench(structures, source, config.bench, version, await Textures.load(minecraftFile));

const out = path.join(ROOT, "dist/structure-bench.mcaddon");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, addon);
console.log(`Wrote ${out} (v${version.join(".")}, ${structures.length} structures, ${Math.round(addon.length / 1024)} KB)`);
