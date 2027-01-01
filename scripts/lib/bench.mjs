// Puts the Structure Bench add-on together. Runs both in Node and inside the iPhone app.
import { strToU8, zipSync } from "fflate";
import { makeArt } from "./art.mjs";
import { helperResourceFiles } from "./helper.mjs";
import { boardResourceFiles, hologramResourceFiles } from "./hologram.mjs";
import { readStructure } from "./read.mjs";

const json = (value) => strToU8(JSON.stringify(value, null, 2));

/** The structure's in-game ID. */
export const structureId = (name) => name.replaceAll("-", "_");
const boardSheet = (name, page) => `${structureId(name)}_${page}`;

/**
 * @param {{ name: string, title: string, folder?: string, size: number[], bytes: Uint8Array, stock?: import("../../packs/bench/behavior/scripts/stock.js").Stock[] }[]} structures `stock` is what goes into containers
 * @param {{ behavior: Record<string, Uint8Array>, resource: Record<string, Uint8Array> }} source files from packs/bench
 * @param {Record<string, string>} ids "bench" in config.json
 * @param {number[]} version
 * @param {import("./textures.mjs").Textures} [textures] without them, holograms and pictures are in plain colors
 * @returns {Promise<Uint8Array>} an .mcaddon file
 */
export async function assembleBench(structures, source, ids, version, textures) {
  const read = await Promise.all(structures.map((s) => readStructure(s.bytes)));
  const { builds, items, blocks, boards, needs } = await makeArt(
    structures.map(({ name, stock = [] }, i) => ({ name, structure: read[i], items: [...new Set(stock.flatMap(([, , , inside]) => inside.map(([, id]) => id)))] })), textures);
  const header = (name, uuid) => ({
    name,
    description: "Shows your builds as holograms, lists what they need and builds them for you.",
    uuid,
    version,
    min_engine_version: [1, 26, 30],
  });
  const list = structures.map(({ name, title, folder, size, stock }) => ({
    name: structureId(name), title, folder, size, blocks: blocks[name], picture: name in builds, needs: name in boards ? needs[name] : undefined, stock: stock?.length ? stock : undefined,
  }));
  const pictures = {
    ...Object.fromEntries(Object.entries(boards).flatMap(([name, pages]) => pages.map((png, page) => [`textures/slib/board/${boardSheet(name, page)}.png`, new Uint8Array(png)]))),
    ...Object.fromEntries(Object.entries(builds).map(([name, png]) => [`textures/slib/build/${structureId(name)}.png`, new Uint8Array(png)])),
    ...Object.fromEntries(Object.entries(items).map(([id, png]) => [`textures/slib/item/${id}.png`, new Uint8Array(png)])),
  };

  return zipSync({
    bench_behavior: {
      ...source.behavior,
      ...Object.fromEntries(structures.map((s) => [`structures/slib/${structureId(s.name)}.mcstructure`, new Uint8Array(s.bytes)])),
      "pack_icon.png": source.resource["pack_icon.png"],
      "scripts/structures.js": strToU8(`export const STRUCTURES = ${JSON.stringify(list)};\nexport const ICONS = ${JSON.stringify(Object.keys(items))};\n`),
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
      }),
    },
    bench_resource: {
      ...source.resource,
      ...(await hologramResourceFiles(read, textures)),
      ...helperResourceFiles(),
      ...boardResourceFiles(structures.flatMap(({ name }) => (boards[name] ?? []).map((_, page) => boardSheet(name, page)))),
      ...pictures,
      "manifest.json": json({
        format_version: 2,
        header: header("Structure Bench Resources", ids.resourceHeader),
        modules: [{ type: "resources", uuid: ids.resourceModule, version }],
      }),
    },
  });
}
