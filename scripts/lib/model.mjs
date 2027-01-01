// Turns a build into a hologram: see-through boxes with bright edges, in each block's own color. Runs both in Node and inside the iPhone app.
// Models run toward negative x: a block's middle is at -16 times its x, and 16 times its z.
import COLORS from "../../app/BuildLibrary/Resources/colors.json" with { type: "json" };
import { encodePng } from "./png.mjs";
import { shapeOf } from "./shapes.mjs";

/** @import { BlockData, Structure } from "./read.mjs" */
/** @import { Look } from "./shapes.mjs" */
/** @import { Picture } from "./pictures.mjs" */
/** @import { Skin, Textures } from "./textures.mjs" */
/** One side of a cube. `own` says which of the game's own textures it uses; without it, the side uses our picture. @typedef {{ uv: number[], uv_size: number[], uv_rotation?: number, own?: string }} Side */
/** @typedef {{ origin: number[], size: number[], uv: Record<string, Side>, pivot?: number[], rotation?: number[] }} Cube */

const TILE = 16, ACROSS = 16; // pixels per tile, and tiles side by side
export const ALPHA = 0.8; // how solid textures look
const INSET = 0.16; // the outside of a hologram is a little smaller, so that a real block covers it instead of flickering with it
const THIN = 4; // smaller faces are all edge, or their picture would be squeezed
const AIR = /^minecraft:(cave_|void_)?air$/;

const plainName = (/** @type {string} */ name) => name.replace(/^minecraft:/, "").replaceAll("_", "").toLowerCase();
const known = new Map(Object.entries(COLORS).map(([name, hex]) => [plainName(name), hex]));

const PART = /(double)?(slab|stairs|wall|fence|fencegate|door|trapdoor|button|pressureplate|(standing|wall|hanging)?sign|shelf)$/;
/** Other names to look under, in order: some lists still have a block's older name, and parts look like the block they are made of. @type {((name: string) => string)[]} */
const OTHER_NAMES = [
  (name) => name.replace(/^lit/, ""),
  (name) => name.replace(/^oak/, "wooden"),
  (name) => name.replace(/^oak/, ""),
  (name) => name.replace(PART, "planks"),
  (name) => name.replace(PART, ""),
  (name) => name.replace(PART, "s"),
  (name) => name.replace(PART, "block"),
];

const namesOf = (/** @type {string} */ id) => {
  const name = plainName(id);
  return [name, ...OTHER_NAMES.map((change) => change(name))];
};

/** Whether this is a block we know, and not only an item. @param {string} id */
export const isKnownBlock = (id) => namesOf(id).some((name) => known.has(name));

/** A block's color as six hex digits. @param {string} id */
export function colorOf(id) {
  for (const other of namesOf(id)) {
    const color = known.get(other);
    if (color) return color;
  }
  return "a8b0b8";
}

/** What is next to a block, as shapeOf() asks for it. @param {Structure} structure */
export function blocksOf({ size: [w, h, d], palette, layers: [blocks] }) {
  return (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) =>
    x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? undefined : palette[blocks[(x * h + y) * d + z]];
}

// Each face: its name in the model, the block next to it, and which number of a box touches that block.
const FACES = /** @type {const} */ ([
  ["east", [1, 0, 0], 3, 16], ["west", [-1, 0, 0], 0, 0], ["up", [0, 1, 0], 4, 16],
  ["down", [0, -1, 0], 1, 0], ["south", [0, 0, 1], 5, 16], ["north", [0, 0, -1], 2, 0],
]);

/** @typedef {{ normal: number[], corners: number[][] }} Face `corners` are x, y, z from 0 to 16 and the place in the picture, clockwise from the top left */

/** Every side of a block, for drawing it outside the game. @param {BlockData} block @param {import("./shapes.mjs").Near} near @param {Palette} colors @returns {Face[]} */
export function facesOf(block, near, colors) {
  const { boxes, isPlant, facing } = shapeOf(block, near);
  const quad = (/** @type {number[]} */ normal, /** @type {number[][]} */ places, /** @type {number[]} */ [u0, v0, u1, v1]) =>
    ({ normal, corners: [[...places[0], u0, v0], [...places[1], u1, v0], [...places[2], u1, v1], [...places[3], u0, v1]] });
  if (isPlant && colors.skin(block, "north")) {
    const part = colors.part(block, "north", [0, 0, 0, 16, 16, 16]), [a, b] = [2.3, 13.7], n = Math.SQRT1_2;
    return [
      quad([n, 0, -n], [[a, 16, a], [b, 16, b], [b, 0, b], [a, 0, a]], part),
      quad([n, 0, n], [[a, 16, b], [b, 16, a], [b, 0, a], [a, 0, b]], part),
    ];
  }
  return boxes.flatMap((box) => {
    const [x0, y0, z0, x1, y1, z1] = box, only = box.look?.isFlat && colors.textures ? flatFace(box) : undefined;
    /** @type {Record<string, number[][]>} */
    const places = {
      north: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], south: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]],
      west: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], east: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]],
      up: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], down: [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]],
    };
    return FACES.flatMap(([face, normal]) => (only && face !== only ? [] : [quad([...normal], places[face], colors.part(block, face, box, facing))]));
  });
}

/** 0 solid, 1 has holes, 2 see-through: decided by the pixels a face shows. @param {Picture} picture @param {number[][]} corners */
export function kindOf({ width, pixels }, corners) {
  const us = corners.map((c) => c[3]), vs = corners.map((c) => c[4]);
  let kind = 0;
  for (let v = Math.floor(Math.min(...vs) + 0.01); v < Math.max(...vs) - 0.01; v++) {
    for (let u = Math.floor(Math.min(...us) + 0.01); u < Math.max(...us) - 0.01; u++) {
      const alpha = pixels[(v * width + u) * 4 + 3];
      if (alpha > 12 && alpha < 243) return 2;
      if (alpha <= 12) kind = 1;
    }
  }
  return kind;
}

/** A side that uses a texture of the game. The game turns the picture itself, after cutting out a part. @param {Skin} skin @param {string} face @param {number[] & { look?: Look }} box @returns {Side} */
function ownSide({ path, tint, turns }, face, box) {
  const isEnd = face === "up" || face === "down";
  let [u0, v0, u1, v1] = (isEnd ? box.look?.end : box.look?.side) ?? partFor(face, box);
  for (let i = 0; i < turns; i++) [u0, v0, u1, v1] = [v0, 16 - u1, v1, 16 - u0];
  if (isEnd) [u0, v0, u1, v1] = [u1, v1, u0, v0];
  return { uv: [u0, v0], uv_size: [u1 - u0, v1 - v0], ...(turns ? { uv_rotation: 90 * turns } : {}), own: JSON.stringify([path, tint ?? null]) };
}

/** The one face that a flat box shows. It is seen from behind, too. @param {number[]} box */
function flatFace(box) {
  const size = [0, 1, 2].map((i) => box[i + 3] - box[i]);
  return ["east", "up", "south"][size.indexOf(Math.min(...size))];
}

/** Whether one side of a box lies within a side of another box. Both are boxes of the same block or of neighbors. @param {number[]} inner @param {number[]} outer @param {number} axis */
const isWithin = (inner, outer, axis) => [0, 1, 2].every((a) => a === axis || (inner[a] >= outer[a] && inner[a + 3] <= outer[a + 3]));

const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 + 0;

/** The part of a block's picture that belongs on one side of a box: left, top, right, bottom. @param {string} face @param {number[]} box */
function partFor(face, [x0, y0, z0, x1, y1, z1]) {
  if (face === "up") return [x0, z0, x1, z1];
  if (face === "down") return [x0, 16 - z1, x1, 16 - z0];
  const [left, right] = { north: [16 - x1, 16 - x0], south: [x0, x1], west: [z0, z1], east: [16 - z1, 16 - z0] }[face] ?? [0, 16];
  return [left, 16 - y1, right, 16 - y0];
}

/** Every picture that the builds need, as tiles in one picture. Without Minecraft's textures, blocks are see-through boxes with bright edges. */
export class Palette {
  /** @type {Map<string, { color: string, skin?: Skin, n: number }>} */
  #tiles = new Map();
  /** Textures to take from the game, so they follow the player's texture packs, with the height of each for a width of 16. @type {Map<string, number>} */
  own = new Map();

  /** @param {Textures} [textures] @param {{ alpha?: number, isSolid?: boolean, gap?: number }} [look] how solid textures are, and whether plain colors can be seen through, and how many pixels to repeat around each tile, for where edges would show the tile beside it */
  constructor(textures, { alpha = ALPHA, isSolid = false, gap = 0 } = {}) {
    this.textures = textures;
    this.alpha = alpha;
    this.isSolid = isSolid;
    this.gap = gap;
  }

  /** @param {{ color: string, skin?: Skin }} tile */
  #tile(tile) {
    const key = JSON.stringify(tile.skin ?? tile.color);
    const n = this.#tiles.get(key)?.n ?? this.#tiles.size;
    if (n === this.#tiles.size) this.#tiles.set(key, { ...tile, n });
    return this.#corner(n);
  }

  /** Where a tile starts in the picture. @param {number} n */
  #corner(n) {
    const step = TILE + 2 * this.gap;
    return [(n % ACROSS) * step + this.gap, Math.floor(n / ACROSS) * step + this.gap];
  }

  /** @param {BlockData} block @param {string} face @param {string} [facing] @param {Look} [look] */
  skin(block, face, facing = "", look) {
    return this.textures?.skin(block, face, facing, namesOf, look);
  }

  /** The part of the picture for one side of a box: left, top, right, bottom. @param {BlockData} block @param {string} face @param {number[] & { look?: Look }} box @param {string} [facing] */
  part(block, face, box, facing) {
    const color = colorOf(block.id), skin = this.skin(block, face, facing, box.look);
    const [x, y] = this.#tile({ color, skin });
    if (!skin) {
      const size = face === "up" || face === "down" ? [box[3] - box[0], box[5] - box[2]] : [face === "north" || face === "south" ? box[3] - box[0] : box[5] - box[2], box[4] - box[1]];
      return Math.min(...size) < THIN ? [x + 1, y, x + TILE - 1, y + 1] : [x, y, x + TILE, y + TILE];
    }
    const isEnd = face === "up" || face === "down";
    const [u0, v0, u1, v1] = (isEnd ? box.look?.end : box.look?.side) ?? partFor(face, box);
    return [x + u0, y + v0, x + u1, y + v1];
  }

  /** The same, as the game's models want it. @param {BlockData} block @param {string} face @param {number[] & { look?: Look }} box @param {string} [facing] */
  uv(block, face, box, facing) {
    const skin = this.own.size ? this.skin(block, face, facing, box.look) : undefined;
    if (skin && this.own.has(skin.path)) return ownSide(skin, face, box);
    const [u0, v0, u1, v1] = this.part(block, face, box, facing);
    // The game draws tops and bottoms turned half around.
    return face === "up" || face === "down" ? { uv: [u1, v1], uv_size: [u0 - u1, v0 - v1] } : { uv: [u0, v0], uv_size: [u1 - u0, v1 - v0] };
  }

  /** How many sides of a build use each texture. @param {Structure} structure */
  usesOf(structure) {
    /** @type {Map<string, number>} */
    const uses = new Map();
    const counter = new Palette(this.textures);
    counter.skin = (block, face, facing, look) => {
      const skin = this.skin(block, face, facing, look);
      if (skin) uses.set(skin.path, (uses.get(skin.path) ?? 0) + 1);
      return skin;
    };
    hologramModel(structure, "", counter);
    return uses;
  }

  get size() {
    const step = TILE + 2 * this.gap;
    return [ACROSS * step, Math.max(1, Math.ceil(this.#tiles.size / ACROSS)) * step];
  }

  /** @returns {Promise<Picture>} */
  async pixels() {
    const [w, h] = this.size;
    const pixels = new Uint8Array(w * h * 4);
    await Promise.all([...this.#tiles.values()].map(async ({ color, skin, n }) => {
      const drawn = skin && (await this.textures?.draw(skin).catch(() => undefined)); // a picture that can't be read becomes a plain color
      const rgb = [0, 2, 4].map((i) => parseInt(color.slice(i, i + 2), 16));
      const [left, top] = this.#corner(n), inside = (/** @type {number} */ i) => Math.min(Math.max(i, 0), TILE - 1);
      for (let row = -this.gap; row < TILE + this.gap; row++) {
        for (let column = -this.gap; column < TILE + this.gap; column++) {
          const x = inside(column), y = inside(row), at = ((top + row) * w + left + column) * 4;
          if (drawn) {
            const from = (y * TILE + x) * 4;
            pixels.set([...drawn.subarray(from, from + 3), Math.round(drawn[from + 3] * this.alpha)], at);
            continue;
          }
          const rim = Math.min(x, y, TILE - 1 - x, TILE - 1 - y);
          const [white, alpha] = rim === 0 ? [0.5, 235] : rim === 1 ? [0.12, 150] : [0, 112];
          pixels.set(this.isSolid ? [...rgb, 255] : [...rgb.map((c) => Math.round(c + (255 - c) * white)), alpha], at);
        }
      }
    }));
    return { width: w, height: h, pixels };
  }

  async picture() {
    const { width, height, pixels } = await this.pixels();
    return encodePng(width, height, pixels);
  }
}

/**
 * A build's model. Each layer has a bone `l_0`, `l_1`, and so on. Tops and bottoms hidden by the next layer are in `cap_0`, `cap_1`...,
 * for when only one layer is shown.
 * @param {Structure} structure @param {string} identifier @param {Palette} colors
 */
export function hologramModel(structure, identifier, colors) {
  const [w, h, d] = structure.size;
  const at = blocksOf(structure);
  /** @type {Map<number, import("./shapes.mjs").Shape>} */
  const shapes = new Map();
  const shapeAt = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {BlockData} */ block) => {
    const i = (x * h + y) * d + z;
    let shape = shapes.get(i);
    if (!shape) shapes.set(i, (shape = shapeOf(block, (dx, dy, dz) => at(x + dx, y + dy, z + dz))));
    return shape;
  };
  /** @type {Record<"l" | "cap", Cube[][]>} */
  const layers = { l: [], cap: [] };
  for (let y = 0; y < h; y++) {
    /** @type {Cube[]} */
    const shown = [], caps = [];
    for (let x = 0; x < w; x++) {
      for (let z = 0; z < d; z++) {
        const block = at(x, y, z);
        if (!block || AIR.test(block.id)) continue;
        const { boxes, isClear, isPlant, facing } = shapeAt(x, y, z, block);
        if (isPlant && colors.skin(block, "north")) {
          const middle = [-16 * x, 16 * y, 16 * z];
          const uv = { north: colors.uv(block, "north", [0, 0, 0, 16, 16, 16]) };
          for (const angle of [45, -45]) shown.push({ origin: [middle[0] - 8, middle[1], middle[2]], size: [16, 16, 0], pivot: middle, rotation: [0, angle, 0], uv });
          continue;
        }
        for (const box of boxes) {
          const only = box.look?.isFlat && colors.textures ? flatFace(box) : undefined;
          const thin = only ? FACES.findIndex(([face]) => face === only) >> 1 : -1;
          const place = [...box];
          /** @type {Cube["uv"]} */
          const uv = {}, cap = {};
          for (const [face, [dx, dy, dz], i, edge] of FACES) {
            const axis = i % 3, out = i > 2 ? 1 : -1;
            if (only) {
              // Flat pieces meet at their ends, and lie just off the surface.
              if (axis === thin) place[i] += out * INSET;
              if (face !== only) continue;
            } else {
              const inside = boxes.some((other) => other !== box && other[(i + 3) % 6] === box[i] && isWithin(box, other, axis));
              const next = box[i] === edge ? at(x + dx, y + dy, z + dz) : undefined;
              const shape = next && !AIR.test(next.id) ? shapeAt(x + dx, y + dy, z + dz, next) : undefined;
              const hides = (/** @type {boolean} */ isOtherClear) => !isOtherClear || next?.id === block.id;
              const touching = shape && !shape.isPlant ? shape.boxes.filter((other) => !other.look?.isFlat && other[(i + 3) % 6] === 16 - edge) : [];
              const cover = shape && hides(shape.isClear) ? touching.find((other) => isWithin(box, other, axis)) : undefined;
              // Sides that are hidden reach what hides them, so there is no gap. Two that hide each other meet in the middle.
              const isShared = cover && hides(isClear) && isWithin(cover, box, axis);
              place[i] += out * (isShared ? 0 : cover || inside ? INSET : -INSET);
              if (inside || (cover && !dy)) continue;
              if (cover) {
                cap[face] = colors.uv(block, face, box, facing);
                continue;
              }
            }
            uv[face] = colors.uv(block, face, box, facing);
          }
          const [x0, y0, z0, x1, y1, z1] = place;
          const cube = { origin: [-16 * x + 8 - x1, 16 * y + y0, 16 * z - 8 + z0].map(round), size: [x1 - x0, y1 - y0, z1 - z0].map(round) };
          if (Object.keys(uv).length) shown.push({ ...cube, uv });
          if (Object.keys(cap).length) caps.push({ ...cube, uv: cap });
        }
      }
    }
    layers.l.push(shown);
    layers.cap.push(caps);
  }
  const across = 2 * Math.hypot(w, d) + 2; // the first block stays put while the rest turns around it
  const root = "hologram_alignment_wrapper";
  return {
    description: {
      identifier, texture_width: 0, texture_height: 0, // set once every color is known
      visible_bounds_width: Math.ceil(across), visible_bounds_height: h + 2, visible_bounds_offset: [0, h / 2, 0],
    },
    bones: [
      { name: root, pivot: [0, 0, 0] },
      ...Object.entries(layers).flatMap(([kind, all]) => all.flatMap((cubes, y) => (cubes.length ? [{ name: `${kind}_${y}`, parent: root, pivot: [0, 0, 0], cubes }] : []))),
    ],
  };
}

/** Splits a model by texture, because the game draws one texture at a time. The key is what `own` says, or "" for our picture. @param {ReturnType<typeof hologramModel>} model */
export function splitModel(model) {
  const keys = new Set(model.bones.flatMap((bone) => ("cubes" in bone ? bone.cubes.flatMap(({ uv }) => Object.values(uv).map(({ own }) => own ?? "")) : [])));
  return new Map([...keys].map((key) => [key, {
    ...model,
    bones: model.bones.flatMap((bone) => {
      if (!("cubes" in bone)) return [bone];
      const cubes = bone.cubes.flatMap((cube) => {
        const uv = Object.fromEntries(Object.entries(cube.uv).flatMap(([face, { own = "", ...side }]) => (own === key ? [[face, side]] : [])));
        return Object.keys(uv).length ? [{ ...cube, uv }] : [];
      });
      return cubes.length ? [{ ...bone, cubes }] : [];
    }),
  }]));
}

/** Copies a model, swapping east and west within a build of the given width. @param {ReturnType<typeof hologramModel>} model @param {number} width */
export function mirrorModel(model, width) {
  const middle = (/** @type {number} */ x) => round(-16 * (width - 1) - x);
  // Pictures are mirrored, too, or parts of them would end up on the wrong half.
  const swap = (/** @type {Cube["uv"]} */ uv) => Object.fromEntries(Object.entries(uv).map(([face, { uv: [u, v], uv_size: [w, h], ...rest }]) =>
    // A picture on its side is flipped the other way.
    [{ east: "west", west: "east" }[face] ?? face, (rest.uv_rotation ?? 0) % 180 ? { uv: [u, v + h], uv_size: [w, -h], ...rest } : { uv: [u + w, v], uv_size: [-w, h], ...rest }]));
  return {
    description: { ...model.description, identifier: `${model.description.identifier}_mirrored` },
    bones: model.bones.map((bone) => ("cubes" in bone ? {
      ...bone,
      cubes: bone.cubes.map(({ origin: [x, y, z], size, uv, pivot, rotation }) => ({
        origin: [middle(x + size[0]), y, z], size, uv: swap(uv),
        ...(pivot && rotation ? { pivot: [middle(pivot[0]), pivot[1], pivot[2]], rotation: [0, -rotation[1] + 0, 0] } : {}),
      })),
    } : bone)),
  };
}
