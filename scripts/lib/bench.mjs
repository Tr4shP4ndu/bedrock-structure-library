// Puts the Structure Bench add-on together. Runs both in Node and inside the iPhone app.
import { strFromU8, strToU8, zipSync } from "fflate";
import { makeArt } from "./art.mjs";
import { helperResourceFiles } from "./helper.mjs";
import { boardResourceFiles, hologramResourceFiles } from "./hologram.mjs";
import { readStructure } from "./read.mjs";

const json = (value) => strToU8(JSON.stringify(value, null, 2));

/** The structure's in-game ID. */
export const structureId = (name) => name.replaceAll("-", "_");
const boardSheet = (name, page) => `${structureId(name)}_${page}`;

/** @typedef {{ name: string, title: string, folder?: string, size: number[], bytes: Uint8Array, stock?: import("../../packs/bench/behavior/scripts/stock.js").Stock[] }} Input `stock` is what goes into containers */
/** @typedef {{ behavior: Record<string, Uint8Array>, resource: Record<string, Uint8Array> }} Source files from packs/bench */
/** @typedef {import("./textures.mjs").Textures} Textures without them, holograms and pictures are in plain colors */

/** What the bench knows about the builds, and everything to show them. @param {Input[]} structures @param {Textures} [textures] */
async function showBuilds(structures, textures) {
  const read = await Promise.all(structures.map((s) => readStructure(s.bytes)));
  const { builds, items, blocks, boards, needs } = await makeArt(
    structures.map(({ name, stock = [] }, i) => ({ name, structure: read[i], items: [...new Set(stock.flatMap(([, , , inside]) => inside.map(([, id]) => id)))] })), textures);
  return {
    list: structures.map(({ name, title, folder, size, stock }) => ({
      name: structureId(name), title, folder, size, blocks: blocks[name], picture: name in builds, needs: name in boards ? needs[name] : undefined, stock: stock?.length ? stock : undefined,
    })),
    icons: Object.keys(items),
    resource: {
      ...(await hologramResourceFiles(read, textures)),
      ...boardResourceFiles(structures.flatMap(({ name }) => (boards[name] ?? []).map((_, page) => boardSheet(name, page)))),
      ...Object.fromEntries(Object.entries(boards).flatMap(([name, pages]) => pages.map((png, page) => [`textures/slib/board/${boardSheet(name, page)}.png`, new Uint8Array(png)]))),
      ...Object.fromEntries(Object.entries(builds).map(([name, png]) => [`textures/slib/build/${structureId(name)}.png`, new Uint8Array(png)])),
      ...Object.fromEntries(Object.entries(items).map(([id, png]) => [`textures/slib/item/${id}.png`, new Uint8Array(png)])),
    },
  };
}

/** Both halves of a pack. @param {{ title: string, description: string, folders: [string, string], ids: Record<string, string>, version: number[] }} about @param {Record<string, Uint8Array>} behavior @param {Record<string, Uint8Array>} resource */
function zipPack({ title, description, folders, ids, version }, behavior, resource) {
  const header = (name, uuid) => ({ name, description, uuid, version, min_engine_version: [1, 26, 30] });
  return zipSync({
    [folders[0]]: {
      ...behavior,
      "manifest.json": json({
        format_version: 2,
        header: header(title, ids.behaviorHeader),
        modules: [
          { type: "data", uuid: ids.behaviorData, version },
          { type: "script", language: "javascript", entry: "scripts/main.js", uuid: ids.behaviorScript, version },
        ],
        dependencies: [
          { uuid: ids.resourceHeader, version },
          { module_name: "@minecraft/server", version: "2.8.0" },
          ...(behavior["scripts/forms.js"] ? [{ module_name: "@minecraft/server-ui", version: "2.0.0" }] : []),
        ],
      }),
    },
    [folders[1]]: {
      ...resource,
      "manifest.json": json({
        format_version: 2,
        header: header(`${title} Resources`, ids.resourceHeader),
        modules: [{ type: "resources", uuid: ids.resourceModule, version }],
      }),
    },
  });
}

/**
 * The bench, with a few builds of its own.
 * @param {Input[]} structures @param {Source} source @param {Record<string, string>} ids "bench" in config.json @param {number[]} version @param {Textures} [textures]
 * @returns {Promise<Uint8Array>} an .mcaddon file
 */
export async function assembleBench(structures, source, ids, version, textures) {
  const { list, icons, resource } = await showBuilds(structures, textures);
  return zipPack({ title: "Structure Bench", description: "Shows your builds as holograms, lists what they need and builds them for you.", folders: ["bench_behavior", "bench_resource"], ids, version }, {
    ...source.behavior,
    ...Object.fromEntries(structures.map((s) => [`structures/slib/${structureId(s.name)}.mcstructure`, new Uint8Array(s.bytes)])),
    "pack_icon.png": source.resource["pack_icon.png"],
    "scripts/structures.js": strToU8(`export const STRUCTURES = ${JSON.stringify(list)};\nexport const ICONS = ${JSON.stringify(icons)};\n`),
  }, { ...source.resource, ...helperResourceFiles(), ...resource });
}

const PART = 1500; // characters; the game allows 2048 in one message

/** A list for the bench, in pieces: see builds.js. @param {string} space @param {unknown} list @param {string} stamp */
export function messagesFor(space, list, stamp) {
  const text = JSON.stringify(list).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const count = Math.ceil(text.length / PART);
  return Array.from({ length: count }, (_, i) => `${space}|${stamp}|${i}|${count}|${text.slice(i * PART, (i + 1) * PART)}`);
}

/** Sends the list when the world opens, and again when the bench asks. */
const SENDER = `import { system } from "@minecraft/server";
import { MESSAGES } from "./messages.js";

let next = 0;
system.runInterval(() => {
  for (let n = 0; n < 8 && next < MESSAGES.length; n++) system.sendScriptEvent("slib:builds", MESSAGES[next++]);
}, 1);
system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id === "slib:who") next = 0;
}, { namespaces: ["slib"] });
`;

/** Gives files made for the bench names of their own, so packs don't replace each other's. What they share, like the workers' looks, stays in the bench. @param {Record<string, Uint8Array>} files @param {string} space */
const renamed = (files, space) => Object.fromEntries(Object.entries(files).map(([name, data]) => [
  name.replace(/(^|\/)slib_/, `$1${space}_`).replace(/^textures\/slib\/(hologram|board|build)/, `textures/${space}/$1`),
  name.endsWith(".json") ? strToU8(strFromU8(data)
    .replace(/\b(geometry|animation|controller\.render)\.slib\./g, `$1.${space}.`)
    .replace(/"slib:(hologram|board)"/g, `"${space}:$1"`)
    .replace(/textures\/slib\/(hologram|board\/)/g, `textures/${space}/$1`)) : data,
]));

/**
 * A pack with only builds, for a bench that is already in the game.
 * @param {Input[]} structures @param {Source} source @param {{ uuid: string, title: string }} pack a pack with the same uuid replaces the last one @param {number[]} version @param {Textures} [textures]
 * @returns {Promise<Uint8Array>} an .mcaddon file
 */
export async function assembleBuilds(structures, source, { uuid, title }, version, textures) {
  const id = uuid.toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new Error("This pack has no proper ID.");
  const space = `slib_${id.slice(0, 8)}`;
  // All its parts need an ID, and the last digit is enough to tell them apart.
  const ids = Object.fromEntries(["behaviorHeader", "behaviorData", "behaviorScript", "resourceHeader", "resourceModule"].map((name, i) => [name, id.slice(0, -1) + i]));
  const { list, icons, resource } = await showBuilds(structures, textures);
  const entities = Object.fromEntries(["hologram", "board"].map((name) => [`entities/slib_${name}.json`, source.behavior[`entities/${name}.json`]]));
  return zipPack({ title, description: "Builds for the Structure Bench. Turn on the Structure Bench as well.", folders: [`${space}_behavior`, `${space}_resource`], ids, version }, {
    ...renamed(entities, space),
    ...Object.fromEntries(structures.map((s) => [`structures/${space}/${structureId(s.name)}.mcstructure`, new Uint8Array(s.bytes)])),
    "pack_icon.png": source.resource["pack_icon.png"],
    "scripts/main.js": strToU8(SENDER),
    "scripts/messages.js": strToU8(`export const MESSAGES = ${JSON.stringify(messagesFor(space, { format: 1, builds: list, icons }, version.join(".")))};\n`),
  }, { ...renamed(resource, space), "pack_icon.png": source.resource["pack_icon.png"] });
}
