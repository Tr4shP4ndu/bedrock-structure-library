// Builds dist/structure-bench.mcaddon.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { benchResourceFiles } from "./lib/hologram.mjs";
import { makeHologramPack } from "./lib/holoprint.mjs";
import { packVersion } from "./lib/pack.mjs";
import { ROOT, config, loadLibraryOrExit } from "./lib/project.mjs";
import { structureId } from "./lib/structure.mjs";

const version = packVersion(process.env.BUILD_NUMBER);
const ids = config.bench;
const json = (value) => strToU8(JSON.stringify(value, null, 2));

async function readTree(dir) {
  const files = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[path.relative(dir, file).split(path.sep).join("/")] = new Uint8Array(await readFile(file));
  }
  return files;
}

const header = (name, uuid) => ({
  name,
  description: "Holograms made with HoloPrint by SuperLlama88888, CC BY-NC-SA 4.0.",
  uuid,
  version,
  min_engine_version: [1, 26, 30],
});
const metadata = {
  authors: ["HoloPrint", "SuperLlama88888"],
  license: "CC BY-NC-SA 4.0",
  url: "https://github.com/SuperLlama88888/holoprint",
};

const structures = await loadLibraryOrExit();
const { bytes } = await makeHologramPack(structures, { PACK_NAME: "Structure Bench" });
const generated = unzipSync(bytes);

const behavior = {
  ...(await readTree(path.join(ROOT, "packs/bench/behavior"))),
  ...Object.fromEntries(structures.map((s) => [`structures/slib/${structureId(s.name)}.mcstructure`, new Uint8Array(s.bytes)])),
  "pack_icon.png": generated["pack_icon.png"],
  "scripts/structures.js": strToU8(
    `export const STRUCTURES = ${JSON.stringify(structures.map(({ name, title, size }) => ({ name: structureId(name), title, size })))};\n`,
  ),
  "manifest.json": json({
    format_version: 2,
    header: header("Structure Bench", ids.behaviorHeader),
    modules: [
      { type: "data", uuid: ids.behaviorData, version },
      { type: "script", language: "javascript", entry: "scripts/main.js", uuid: ids.behaviorScript, version },
    ],
    dependencies: [
      { uuid: ids.resourceHeader, version },
      { module_name: "@minecraft/server", version: "2.8.0" },
      { module_name: "@minecraft/server-ui", version: "2.0.0" },
    ],
    metadata,
  }),
};
const resource = {
  ...(await readTree(path.join(ROOT, "packs/bench/resource"))),
  ...benchResourceFiles(generated, structures),
  "pack_icon.png": generated["pack_icon.png"],
  "manifest.json": json({
    format_version: 2,
    header: header("Structure Bench Resources", ids.resourceHeader),
    modules: [{ type: "resources", uuid: ids.resourceModule, version }],
    metadata,
  }),
};

const dist = path.join(ROOT, "dist");
await mkdir(dist, { recursive: true });
const out = path.join(dist, "structure-bench.mcaddon");
const addon = zipSync({ bench_behavior: behavior, bench_resource: resource });
await writeFile(out, addon);
console.log(`Wrote ${out} (v${version.join(".")}, ${structures.length} structures, ${Math.round(addon.length / 1024)} KB)`);
