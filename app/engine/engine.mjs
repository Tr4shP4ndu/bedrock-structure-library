// What the iPhone app calls. It runs in a hidden web view.
import { itemCount, itemFor, normalize } from "../../packs/bench/behavior/scripts/blocks.js";
import { itemPicture, makeArt, nameOf, pngOf } from "../../scripts/lib/art.mjs";
import { assembleBench, assembleBuilds } from "../../scripts/lib/bench.mjs";
import { Palette, facesOf, kindOf } from "../../scripts/lib/model.mjs";
import { readStructure } from "../../scripts/lib/read.mjs";
import { SAMPLES, Textures } from "../../scripts/lib/textures.mjs";

const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

const files = new Map();
/** The app downloads Minecraft's files once and keeps them: see EngineFiles in Engine.swift. */
function getFile(name) {
  if (!files.has(name)) {
    files.set(name, fetch(SAMPLES.replace("https://cdn.jsdelivr.net/", "cdn/") + name).then(async (answer) => {
      if (answer.ok) return new Uint8Array(await answer.arrayBuffer());
      if (answer.status !== 404 && answer.status !== 403) throw new Error(`Minecraft's ${name} could not be downloaded (${answer.status})`);
    }).catch((e) => {
      files.delete(name); // try again next time
      throw e;
    }));
  }
  return files.get(name);
}
let textures;
/** Without these, for example without internet the first time, blocks are drawn in plain colors. */
const loadTextures = async () => (textures ??= await Textures.load(getFile).catch(() => undefined));

/**
 * The model of every block in a one-block-high, one-block-deep row. `near` has the neighbors of each block that is shown, as [x, y, z, where in the row].
 * Each face is 24 numbers: kind, normal, then x, y, z (0 to 16), u, v for four corners. Models run toward negative x.
 */
async function models(row, near) {
  const { palette, layers: [blocks] } = await readStructure(fromBase64(row));
  const found = await loadTextures();
  const colors = new Palette(found, { alpha: 1, isSolid: true, gap: 2 });
  const made = near.map((around, i) => facesOf(palette[blocks[i]], (x, y, z) => palette[blocks[around.find((n) => n[0] === x && n[1] === y && n[2] === z)?.[3] ?? -1]], colors));
  const picture = await colors.pixels();
  const { width, height } = picture;
  return {
    texture: toBase64(pngOf(picture)), isPlain: !found,
    blocks: made.map((faces) => faces.flatMap(({ normal: [x, y, z], corners }) => [
      kindOf(picture, corners), -x, y, z, ...corners.flatMap(([cx, cy, cz, u, v]) => [16 - cx, cy, cz, u / width, 1 - v / height]),
    ])),
  };
}

const iconFor = async (id, block) => {
  const picture = await itemPicture(id, block, await loadTextures()).catch(() => undefined);
  return picture && toBase64(pngOf(picture));
};
const LIQUIDS = { "minecraft:water": "minecraft:water_bucket", "minecraft:lava": "minecraft:lava_bucket" };
/** The other half of something that is placed as one, or something the game adds by itself. */
const isExtra = ({ id, states }) => (states.upper_block_bit && !id.endsWith("carpet")) || (id.endsWith("bed") && states.head_piece_bit) || /piston_?arm|moving_?block|^minecraft:(flowing_|bubble_column)/i.test(id);

/** The items needed for a row of blocks, where `counts` says how many of each there are. */
async function materials(row, counts) {
  const { palette, layers: [blocks] } = await readStructure(fromBase64(row));
  const found = new Map();
  counts.forEach((count, i) => {
    const block = palette[blocks[i]];
    if (!block || isExtra(block)) return;
    const placed = normalize(block.id, block.states), id = LIQUIDS[block.id] ?? itemFor(placed.id);
    const old = found.get(id);
    if (old) old.count += count * itemCount(placed);
    else found.set(id, { id, block, count: count * itemCount(placed) });
  });
  return Promise.all([...found.values()].map(async ({ id, block, count }) => ({ id: id.replace("minecraft:", ""), name: nameOf(id), count, icon: await iconFor(id, block) })));
}

/** Names and pictures for items. `rows` has each item's position in the row of blocks, or -1 if it isn't a block. */
async function items(names, row, rows) {
  const made = row ? await readStructure(fromBase64(row)) : undefined;
  return Promise.all(names.map(async (id, i) => ({ id, name: nameOf(id), count: 1, icon: await iconFor(id, made?.palette[made.layers[0][rows[i]]]) })));
}

/** Makes a builds pack, or without `builds` the Structure Bench itself. `input` has name, title, folder, size, data and stock for each structure, and `builds` the title and uuid. */
async function pack(input, version, builds) {
  const structures = input.map((s) => ({ ...s, bytes: fromBase64(s.data) }));
  const { ids, behavior, resource } = await (await fetch("bench.json")).json();
  const unpack = (all) => Object.fromEntries(Object.entries(all).map(([name, text]) => [name, fromBase64(text)]));
  const source = { behavior: unpack(behavior), resource: unpack(resource) }, found = await loadTextures();
  return toBase64(await (builds ? assembleBuilds(structures, source, builds, version, found) : assembleBench(structures, source, ids, version, found)));
}

window.engine = { models, pack, materials, items };
