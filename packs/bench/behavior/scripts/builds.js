// Every build the bench can show: its own, and those of the builds packs in this world. A builds pack sends its list in pieces,
// because one message can't be long. They are made by assembleBuilds in scripts/lib/bench.mjs.
import { system, world } from "@minecraft/server";
import { pagesOf } from "./board.js";
import { ICONS, STRUCTURES } from "./structures.js";

/** @import { Stock } from "./stock.js" */
/** @typedef {{ name: string, title: string, folder?: string, size: number[], blocks?: number, picture?: boolean, needs?: [string, number][], stock?: Stock[], pack?: string }} Build `pack` is the builds pack it comes from, and then its name starts with that */

export const ASK = "slib:who";
export const ANSWER = "slib:builds";
const FORMAT = 1;
const PACK = /^slib_[a-z0-9]{8}$/;
const MAX_PARTS = 2000;
const MAX_BUILDS = 64; // the values of slib:structure

/** @type {Build[]} */
export const BUILDS = STRUCTURES;
/** Items with a picture, without "minecraft:". */
export const pictured = new Set(ICONS);
/** The packs that sent their list. @type {Set<string>} */
const known = new Set();
/** Lists that are still coming in. @type {Map<string, { stamp: string, parts: string[], left: number }>} */
const incoming = new Map();

/** @param {{ pack?: string }} build */
const spaceOf = ({ pack }) => pack ?? "slib";
/** The ID of its structure file. @param {{ name: string, pack?: string }} build */
export const structureOf = ({ name, pack }) => (pack ? name : `slib:${name}`);
/** @param {{ name: string, pack?: string, picture?: boolean }} build */
export const pictureOf = (build) => (build.picture ? `textures/${spaceOf(build)}/build/${build.name.replace(/^.*:/, "")}` : "textures/slib/icon_book");
/** @param {{ pack?: string }} build */
export const hologramOf = (build) => `${spaceOf(build)}:hologram`;
/** @param {{ pack?: string }} build */
export const boardOf = (build) => `${spaceOf(build)}:board`;

/** Its number in its own pack, which is how the hologram knows what to show. @param {{ name: string, pack?: string }} build */
export const indexOf = (build) => BUILDS.filter((b) => b.pack === build.pack).findIndex((b) => b.name === build.name);
/** The number of a page's picture in its pack. @param {{ name: string, pack?: string }} build @param {number} page */
export const sheetFor = (build, page) => BUILDS.filter((b) => b.pack === build.pack).slice(0, indexOf(build)).reduce((sum, b) => sum + pagesOf(b), 0) + page;

/** Whether a build can still turn up, because its pack didn't send its list yet. @param {string} name */
export const mayCome = (name) => {
  const [pack, rest] = name.split(":");
  return rest !== undefined && !known.has(pack);
};

/** @param {any} b @returns {boolean} */
const isBuild = (b) => typeof b?.name === "string" && /^[a-z0-9_]+$/.test(b.name) && typeof b.title === "string" && Array.isArray(b.size) && b.size.length === 3 && b.size.every((/** @type {unknown} */ n) => Number.isInteger(n) && Number(n) > 0);

/** @param {string} pack @param {string} text */
function add(pack, text) {
  const { format, builds, icons } = JSON.parse(text);
  if (format !== FORMAT) {
    world.sendMessage("§eA builds pack was made for another version of the Structure Bench.§r Make both again in the app.");
    return;
  }
  // All or nothing, because holograms and boards go by number.
  if (!Array.isArray(builds) || builds.length > MAX_BUILDS || !builds.every(isBuild)) throw new Error("the list is damaged");
  for (let i = BUILDS.length - 1; i >= 0; i--) if (BUILDS[i].pack === pack) BUILDS.splice(i, 1);
  BUILDS.push(...builds.map((b) => ({ ...b, pack, name: `${pack}:${b.name}` })));
  for (const id of Array.isArray(icons) ? icons : []) pictured.add(String(id));
  known.add(pack);
}

/** One piece: pack|stamp|number|how many|text @param {string} message */
function receive(message) {
  const [, pack, stamp, number, count, text] = /^([^|]*)\|([^|]*)\|(\d+)\|(\d+)\|([^]*)$/.exec(message) ?? [];
  const [i, n] = [Number(number), Number(count)];
  if (!PACK.test(pack ?? "") || !(n > 0 && n <= MAX_PARTS && i < n)) return;
  let list = incoming.get(pack);
  if (list?.stamp !== stamp || list.parts.length !== n) incoming.set(pack, (list = { stamp, parts: Array(n).fill(""), left: n }));
  if (!list.parts[i]) list.left--;
  list.parts[i] = text;
  if (list.left) return;
  incoming.delete(pack);
  try {
    add(pack, list.parts.join(""));
  } catch (e) {
    console.warn(`Structure Bench: the builds of ${pack} can't be used: ${e}`);
  }
}

export function startBuilds() {
  system.afterEvents.scriptEventReceive.subscribe(({ id, message }) => {
    if (id === ANSWER) receive(message);
  }, { namespaces: ["slib"] });
  // Packs also send their list by themselves when the world opens, but maybe before this one is listening.
  world.afterEvents.worldLoad.subscribe(() => system.sendScriptEvent(ASK, String(FORMAT)));
}
