// Builds dist/structure-guide.mcpack. Add --preview to also save a picture of the holograms.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeHologramPack } from "./lib/holoprint.mjs";
import { packVersion, stampPack } from "./lib/pack.mjs";
import { ROOT, config, loadLibraryOrExit } from "./lib/project.mjs";

const version = packVersion(process.env.BUILD_NUMBER);
const structures = await loadLibraryOrExit();
const dist = path.join(ROOT, "dist");
await mkdir(dist, { recursive: true });

const { bytes, problems } = await makeHologramPack(
  structures,
  { PACK_NAME: config.packName, SHOW_PREVIEW_WIDGETS: false },
  { screenshot: process.argv.includes("--preview") ? path.join(dist, "preview.png") : undefined },
);
for (const p of new Set(problems)) console.warn(`HoloPrint: ${p}`);

const out = path.join(dist, "structure-guide.mcpack");
const pack = stampPack(bytes, config.guide, version);
await writeFile(out, pack);
console.log(`Wrote ${out} (v${version.join(".")}, ${structures.length} structures, ${Math.round(pack.length / 1024)} KB)`);
