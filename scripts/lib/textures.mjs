// Finds which of Minecraft's textures belongs on each side of a block. The pictures are Mojang's: they are downloaded when a pack is made, and never kept in this project.
import { strFromU8 } from "fflate";
import { decodePicture } from "./pictures.mjs";

/** @import { BlockData } from "./read.mjs" */
/** @import { Look } from "./shapes.mjs" */
/** @typedef {{ path: string, tint?: number[], turns: number, alpha?: number }} Skin `turns` are quarter turns clockwise */
/** @typedef {(path: string) => Promise<Uint8Array | undefined>} GetFile reads a file of Minecraft's resource pack, or nothing if there is none */

export const SAMPLES = "https://cdn.jsdelivr.net/gh/Mojang/bedrock-samples@v1.26.70.3/resource_pack/";

const GRASS = [124, 178, 80], LEAVES = [92, 146, 48];
/** Saved in grey, because the game colors them by where they grow. @type {[RegExp, number[]][]} */
const TINTS = [
  [/^(grass|grass_block|short_grass|tall_grass|tallgrass|double_plant|fern|large_fern|bush)$/, GRASS],
  [/^(oak|jungle|acacia|dark_oak|mangrove)_leaves$|^leaves2?$|^vine$/, LEAVES],
  [/^spruce_leaves$/, [97, 153, 97]], [/^birch_leaves$/, [128, 167, 85]], [/^waterlily$/, [32, 128, 48]], [/^leaf_litter$/, [150, 105, 65]],
  [/^(flowing_)?water$|^bubble_column$/, [70, 115, 225]], [/^(melon|pumpkin)_stem$/, [150, 170, 60]],
];
/** These are creatures' textures in the game, which don't fit on a box. */
const PLAIN = /(^|_)(skull|head)$|banner$|statue$|^conduit$|^decorated_pot$/;

const SIDES = ["south", "west", "north", "east"]; // clockwise, from the side most blocks have their front on
const OPPOSITE = { north: "south", south: "north", east: "west", west: "east", up: "down", down: "up" };
/** How far to turn each side's picture when the block's top points another way. @type {Record<string, Record<string, number>>} */
const LYING = {
  up: {}, down: { north: 2, south: 2, east: 2, west: 2 },
  north: { down: 2, east: 1, west: 3 }, south: { up: 2, east: 3, west: 1 },
  east: { up: 1, north: 3, south: 1, down: 1 }, west: { up: 3, north: 1, south: 3, down: 3 },
};

const parse = (/** @type {Uint8Array} */ bytes) =>
  JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, "").replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text) => text ?? ""));
/** How bright the grey in a picture is that gets its color from us. @param {string} path */
export const greyOf = (path) => (/water|redstone_dust/.test(path) ? 200 : 150);
const plain = (/** @type {string} */ name) => name.replaceAll("_", "").toLowerCase();

const tokens = (/** @type {string} */ name) => name.toLowerCase().replace("darkoak", "dark_oak").replace("light_gray", "silver").split("_")
  .map((word) => ({ wooden: "wood", golden: "gold" })[word] ?? word).sort().join("_");
/** Items whose picture has quite another name. @type {Record<string, string>} */
const PICTURES = {
  redstone: "redstone_dust", bucket: "bucket_empty", minecart: "minecart_normal", book: "book_normal", writable_book: "book_writable", cod: "fish_raw", salmon: "fish_salmon_raw",
  tropical_fish: "fish_clownfish_raw", pufferfish: "fish_pufferfish_raw", sugar_cane: "reeds", glass_bottle: "potion_bottle_empty", potion: "potion_bottle_drinkable",
  splash_potion: "potion_bottle_splash", lingering_potion: "potion_bottle_lingering", slime_ball: "slimeball", frame: "item_frame", glow_frame: "glow_item_frame", bed: "bed_red",
  bone_meal: "dye_powder_white_new", lapis_lazuli: "dye_powder_blue_new", melon_slice: "melon", bow: "bow_standby", crossbow: "crossbow_standby", empty_map: "map_empty", map: "map_empty",
  filled_map: "map_filled", compass: "compass_item", clock: "clock_item", firework_rocket: "fireworks", firework_star: "fireworks_charge", totem_of_undying: "totem", fire_charge: "fireball",
};

export class Textures {
  /** @type {Map<string, string>} */
  items = new Map();

  /** @param {Record<string, any>} blocks blocks.json @param {Record<string, any>} terrain what is in terrain_texture.json @param {GetFile} getFile */
  constructor(blocks, terrain, getFile) {
    this.blocks = new Map(Object.entries(blocks).map(([name, entry]) => [plain(name.replace(/^minecraft:/, "")), entry?.textures]));
    this.terrain = terrain;
    this.getFile = getFile;
  }

  /** Returns nothing if Minecraft's files can't be had, for example without internet. @param {GetFile} getFile */
  static async load(getFile) {
    const [blocks, terrain, items] = await Promise.all(["blocks.json", "textures/terrain_texture.json", "textures/item_texture.json"].map(getFile));
    if (!blocks || !terrain) return undefined;
    const made = new Textures(parse(blocks), parse(terrain).texture_data, getFile);
    for (const { textures } of Object.values(items ? parse(items).texture_data : {})) {
      for (const entry of Array.isArray(textures) ? textures : [textures]) {
        const path = typeof entry === "string" ? entry : entry?.path;
        if (path) made.items.set(tokens(path.replace(/^.*\//, "")), path);
      }
    }
    return made;
  }

  /** The flat picture that an item has in the inventory, if any. @param {string} name without "minecraft:" */
  async item(name) {
    const names = [PICTURES[name], name, name.replace(/^oak_/, "wooden_"), name.replace(/^oak_/, ""), `${name}_raw`, name.replace(/_dye$/, "_dye_powder"), name.replace(/_dye$/, "_dye_powder_new"), name.replace(/^music_disc_/, "record_")];
    const path = names.map((other) => other && this.items.get(tokens(other))).find(Boolean);
    const file = path && ((await this.getFile(`${path}.png`)) ?? (await this.getFile(`${path}.tga`)));
    if (!file) return undefined;
    const picture = decodePicture(file);
    return picture.height > picture.width ? { width: picture.width, height: picture.width, pixels: picture.pixels.slice(0, picture.width * picture.width * 4) } : picture;
  }

  /** @param {string} key @param {(paths: string[]) => number} pick */
  #path(key, pick) {
    const found = this.terrain[key]?.textures;
    const paths = (Array.isArray(found) ? found : [found]).map((t) => (typeof t === "string" ? t : t?.path));
    return paths[pick(paths)] ?? paths[0];
  }

  /**
   * What to draw on one side of a block. @param {BlockData} block @param {string} face @param {string} facing where its front or top points, or ""
   * @param {(name: string) => string[]} names other names to look under @param {Look} [look] @returns {Skin | undefined}
   */
  skin(block, face, facing, names, look) {
    const name = block.id.replace(/^minecraft:/, ""), { states } = block;
    const tint = look?.tint ?? TINTS.find(([pattern]) => pattern.test(name))?.[1];
    if (look?.texture) {
      const path = this.#path(look.texture, () => 0);
      return path ? { path, tint, turns: look.turns ?? 0 } : undefined;
    }
    if (PLAIN.test(name)) return undefined;
    const entry = names(name === "grass_block" ? "grass" : name).map((other) => this.blocks.get(other)).find(Boolean);
    if (!entry) return undefined;
    const last = (/** @type {number} */ n, /** @type {number} */ most) => (/** @type {string[]} */ paths) => Math.round((Math.min(n, most) / most) * (paths.length - 1));
    const pick = "growth" in states ? last(Number(states.growth), 7) : "age" in states && /wart|cocoa/.test(name) ? last(Number(states.age), name === "cocoa" ? 2 : 3)
      : name === "lit_pumpkin" ? () => 1 : name === "iron_door" ? (/** @type {string[]} */ paths) => Math.max(0, paths.findIndex((p) => /iron/.test(p))) : () => 0;
    const path = (/** @type {string} */ key) => this.#path(key, pick);
    if (typeof entry === "string") return path(entry) ? { path: path(entry), tint, turns: look?.turns ?? 0 } : undefined;

    const of = (/** @type {string} */ side) => entry[side] ?? entry.side ?? entry.up;
    let key = of(face), turns = look?.turns ?? 0;
    if ("upper_block_bit" in states) key = states.upper_block_bit ? (/door$|^sunflower$/.test(name) ? of("side") : of("up")) : of("down");
    else if (states.pillar_axis && states.pillar_axis !== "y") {
      const top = states.pillar_axis === "x" ? "east" : "north";
      key = face === top || face === OPPOSITE[top] ? of("up") : of("north");
      turns = LYING[top][face] ?? 0;
    } else if (/piston$/.test(name) && facing) {
      key = face === facing ? (name === "piston" ? "piston_top_normal" : "piston_top_sticky") : face === OPPOSITE[facing] ? of("down") : of("side");
      turns = LYING[facing][face] ?? 0;
    } else if (facing) {
      const front = ["south", "north", "east", "west"].find((side) => /front|face|_saw|barrel_top$|observer_north/.test(entry[side] ?? ""));
      if (front && SIDES.includes(facing)) {
        if (SIDES.includes(face)) key = of(SIDES[(SIDES.indexOf(face) - SIDES.indexOf(facing) + SIDES.indexOf(front) + 4) % 4]);
      } else if (front) {
        const isDispenser = /^(dispenser|dropper)$/.test(name);
        key = face === facing ? (isDispenser ? entry.east : entry[front]) : face === OPPOSITE[facing] && !isDispenser ? of(OPPOSITE[front]) : isDispenser ? of("up") : of(SIDES[(SIDES.indexOf(front) + 1) % 4]);
      } else if (/repeater$|comparator$|anvil$|glazed/.test(name) && face === "up" && SIDES.includes(facing)) turns = SIDES.indexOf(facing);
    }
    return path(key) ? { path: path(key), tint, turns } : undefined;
  }

  /** How tall a picture is for a width of 16: moving ones are a strip. Nothing if the game's own can't be used. @param {string} path */
  async height(path) {
    if (/grass_side$/.test(path)) return undefined; // only its top is colored, so we color it ourselves
    const file = (await this.getFile(`${path}.png`)) ?? (await this.getFile(`${path}.tga`));
    if (!file) return undefined;
    const { width, height } = decodePicture(file);
    return (16 * height) / width;
  }

  /** The picture as 16 by 16 pixels, or nothing if it can't be read. @param {Skin} skin */
  async draw({ path, tint, turns }) {
    const file = (await this.getFile(`${path}.png`)) ?? (await this.getFile(`${path}.tga`));
    if (!file) return undefined;
    const { width, pixels } = decodePicture(file);
    const out = new Uint8Array(1024);
    // Grass has earth and grass in one picture, and marks the earth as see-through.
    const isHalfGrass = /grass_side$/.test(path);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        let [u, v] = [x, y];
        for (let i = 0; i < turns; i++) [u, v] = [v, 15 - u];
        // Moving textures are a tall strip, of which this is the first picture.
        const at = (Math.floor((v * width) / 16) * width + Math.floor((u * width) / 16)) * 4;
        let color = [...pixels.subarray(at, at + 4)];
        if (isHalfGrass && color[3] < 128) color[3] = 255;
        else if (tint) color = [...tint.map((c, i) => Math.min(255, Math.round((color[i] * c) / greyOf(path)))), color[3]];
        out.set(color, (y * 16 + x) * 4);
      }
    }
    return out;
  }
}
