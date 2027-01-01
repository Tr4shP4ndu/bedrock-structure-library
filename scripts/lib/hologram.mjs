import { strToU8 } from "fflate";
import { BOARD_SIZE, EMPTY_ROW, READY, ROWS } from "../../packs/bench/behavior/scripts/board.js";
import { crewResources } from "./crew.mjs";
import { ALPHA, Palette, hologramModel, mirrorModel, splitModel } from "./model.mjs";
import { greyOf } from "./textures.mjs";

/** @import { Structure } from "./read.mjs" */
/** @import { Textures } from "./textures.mjs" */

const json = (value) => strToU8(JSON.stringify(value));

/** The box around a build: tinted sides and thin bars along the edges. It covers the same space as the build's model. */
function areaModel([w, h, d], i) {
  const [x, y, z] = [8 - 16 * w, 0, -8];
  const [sx, sy, sz] = [16 * w, 16 * h, 16 * d];
  const faces = (u) => Object.fromEntries(["north", "south", "east", "west", "up", "down"].map((f) => [f, { uv: [u, 4], uv_size: [1, 1] }]));
  const T = 0.8; // thickness of the bars
  const bars = [];
  for (const a of [0, 1]) {
    for (const b of [0, 1]) {
      bars.push([[x, y + a * sy, z + b * sz], [sx, 0, 0]], [[x + a * sx, y, z + b * sz], [0, sy, 0]], [[x + a * sx, y + b * sy, z], [0, 0, sz]]);
    }
  }
  return {
    description: { identifier: `geometry.slib.area_${i}`, texture_width: 16, texture_height: 16 },
    bones: [
      { name: "hologram_alignment_wrapper" },
      {
        name: "area", parent: "hologram_alignment_wrapper",
        cubes: [
          { origin: [x - 0.3, y + 0.3, z - 0.3], size: [sx + 0.6, sy, sz + 0.6], uv: faces(3) },
          ...bars.map(([from, size]) => ({ origin: from.map((v) => v - T / 2), size: size.map((v) => v + T), uv: faces(12) })),
        ],
      },
    ],
  };
}

const MAX_OWN = 60; // the game draws each texture separately, so a build with more uses our picture for the rest

/** Every build's models, split by texture. @param {Structure[]} structures @param {Textures} [textures] */
async function hologramModels(structures, textures) {
  const colors = new Palette(textures);
  /** @type {Map<string, number | undefined>} */
  const heights = new Map();
  /** One entry per texture, with a model for each build that uses it. @type {Map<string, Map<number, any>>} */
  const parts = new Map();
  for (const [i, structure] of structures.entries()) {
    colors.own = new Map();
    if (textures) {
      // A first try with everything finds which textures the build uses most.
      const uses = colors.usesOf(structure);
      await Promise.all([...uses.keys()].map(async (path) => heights.has(path) || heights.set(path, await textures.height(path).catch(() => undefined))));
      colors.own = new Map([...uses].sort((a, b) => b[1] - a[1]).flatMap(([path]) => (heights.get(path) ? [[path, heights.get(path)]] : [])).slice(0, MAX_OWN));
    }
    for (const [key, model] of splitModel(hologramModel(structure, "", colors))) {
      if (!parts.has(key)) parts.set(key, new Map());
      parts.get(key)?.set(i, model);
    }
  }
  // Glass and water are drawn last, or what is behind them would be missing.
  const isClear = (/** @type {string} */ key) => /glass|ice|slime|honey|water|portal/.test(key);
  const sorted = [...parts].sort(([a], [b]) => Number(isClear(a)) - Number(isClear(b)));
  return { colors, parts: sorted.map(([key, models], n) => {
    const [path, tint] = key ? JSON.parse(key) : ["textures/slib/hologram"];
    const [texture_width, texture_height] = key ? [16, heights.get(path)] : colors.size;
    const named = (/** @type {any} */ model, /** @type {string} */ name) => ({ ...model, description: { ...model.description, identifier: `geometry.slib.${name}`, texture_width, texture_height } });
    return {
      n, path, isOwn: !!key,
      color: key ? { ...Object.fromEntries(["r", "g", "b"].map((c, i) => [c, tint ? Math.min(1, Math.round((tint[i] / greyOf(path)) * 1000) / 1000) : 1])), a: ALPHA } : undefined,
      models: [...models].map(([i, model]) => ({ i, normal: named(model, `hologram_${n}_${i}`), mirrored: named(mirrorModel(model, structures[i].size[0]), `hologram_${n}_${i}_mirrored`) })),
    };
  }) };
}

/** The hologram entity's models, looks and movement. @param {Structure[]} structures in the order of slib:structure @param {Textures} [textures] */
export async function hologramResourceFiles(structures, textures) {
  const { colors, parts } = await hologramModels(structures, textures);
  const all = parts.flatMap(({ isOwn, models }) => models.flatMap(({ normal, mirrored }) => [normal, mirrored].map((model) => ({ isOwn, model }))));
  const nameOf = (/** @type {{ description: { identifier: string } }} */ model) => model.description.identifier.replace("geometry.slib.", "");

  const bones = {
    // Cancels the entity's own facing. Models run toward negative x, hence 180.
    hologram_alignment_wrapper: { rotation: [0, "180 + 90 * q.property('slib:rotation') - q.body_y_rotation", 0] },
  };
  // Every layer is shown when slib:layer is -1, otherwise only the chosen one, with its top and bottom closed.
  for (let y = 0; y < Math.max(...structures.map((s) => s.size[1])); y++) {
    bones[`l_${y}`] = { scale: `(q.property('slib:layer') < 0 || q.property('slib:layer') == ${y}) ? 1 : 0` };
    bones[`cap_${y}`] = { scale: `q.property('slib:layer') == ${y} ? 1 : 0` };
  }

  const crew = crewResources(structures.map((s) => s.size));
  return {
    ...crew.files,
    "models/entity/slib_hologram.geo.json": json({ format_version: "1.12.0", "minecraft:geometry": [...all.filter(({ isOwn }) => !isOwn).map(({ model }) => model), ...structures.map((s, i) => areaModel(s.size, i))] }),
    // Turned pictures need a newer format.
    ...(all.some(({ isOwn }) => isOwn) ? { "models/entity/slib_hologram_own.geo.json": json({ format_version: "1.21.0", "minecraft:geometry": all.filter(({ isOwn }) => isOwn).map(({ model }) => model) }) } : {}),
    "textures/slib/hologram.png": await colors.picture(),
    "animations/slib_hologram.animation.json": json({
      format_version: "1.8.0",
      animations: { "animation.slib.hologram": { loop: true, bones } },
    }),
    "render_controllers/slib_hologram.json": json({
      format_version: "1.8.0",
      render_controllers: {
        ...Object.fromEntries(parts.map(({ n, color, models }) => {
          // Builds without this texture never get here, so any model will do for them.
          const list = [/** @type {const} */ ("normal"), /** @type {const} */ ("mirrored")].flatMap((kind) => structures.map((_, i) => `Geometry.${nameOf((models.find((m) => m.i === i) ?? models[0])[kind])}`));
          return [`controller.render.slib.hologram_${n}`, {
            arrays: { geometries: { "Array.models": list } },
            geometry: `Array.models[q.property('slib:structure') + (q.property('slib:mirrored') ? ${structures.length} : 0)]`,
            materials: [{ "*": "Material.default" }],
            textures: [`Texture.hologram_${n}`],
            ignore_lighting: true,
            ...(color ? { color } : {}),
            overlay_color: { r: 0.16, g: 0.5, b: 1, a: "q.property('slib:blue') ? 0.3 : 0" },
          }];
        })),
        "controller.render.slib.area": {
          arrays: {
            geometries: { "Array.areas": structures.map((_, i) => `Geometry.area_${i}`) },
            textures: { "Array.looks": ["Texture.area_0", "Texture.area_1", "Texture.area_2"] },
          },
          geometry: "Array.areas[q.property('slib:structure')]",
          materials: [{ "*": "Material.area" }],
          textures: ["Array.looks[math.min(q.property('slib:look'), 2)]"],
          ignore_lighting: true,
        },
      },
    }),
    "entity/slib_hologram.entity.json": json({
      format_version: "1.10.0",
      "minecraft:client_entity": {
        description: {
          identifier: "slib:hologram",
          materials: { default: "slib_hologram", area: "slib_area", ...crew.materials },
          textures: { ...Object.fromEntries(parts.map(({ n, path }) => [`hologram_${n}`, path])), ...Object.fromEntries([0, 1, 2].map((n) => [`area_${n}`, `textures/slib/area_${n}`])), ...crew.textures },
          geometry: { ...crew.geometry, ...Object.fromEntries([
            ...all.map(({ model }) => [nameOf(model), model.description.identifier]),
            ...structures.map((_, i) => [`area_${i}`, `geometry.slib.area_${i}`]),
          ]) },
          animations: { layers: "animation.slib.hologram", ...crew.animations },
          scripts: { initialize: crew.initialize, pre_animation: crew.pre_animation, animate: ["layers", ...crew.animate], should_update_bones_and_effects_offscreen: "1.0" },
          render_controllers: [crew.controllers.body, ...parts.map(({ n, models }) => ({
            [`controller.render.slib.hologram_${n}`]: models.length === structures.length ? "1.0" : models.map(({ i }) => `q.property('slib:structure') == ${i}`).join(" || "),
          })), { "controller.render.slib.area": "q.property('slib:look') < 3" }, crew.controllers.glow],
        },
      },
    }),
  };
}

// ---- The materials board ----

const DIGITS = 4;
/** Where things are on a page's picture, in pixels. The engine draws it, and the model shows the parts below the paper. */
export const BOARD_LAYOUT = {
  sheet: 512,
  paper: { w: 512, h: 384 },
  row: (i) => ({ x: 12 + (i % 2) * 248, y: 56 + Math.floor(i / 2) * 80, w: 240, h: 74 }),
  amount: { x: 68, y: 45, w: 168, h: 24 }, // in a row: the digits, then "/64"
  digit: { w: 18, h: 24 },
  ready: (i) => ({ x: 2 + (i % 2) * 172, y: 386 + Math.floor(i / 2) * 28 }), // replaces the amount when there is enough
  glyph: (n) => ({ x: 350 + (n % 5) * 20, y: 386 + Math.floor(n / 5) * 28 }),
  arrow: { x: 350, y: 448, w: 32, h: 48 }, // points left
  wood: { x: 388, y: 448, w: 48, h: 48 },
  colors: { iron: [452, 456], gold: [472, 456] },
};

/** The board's model and looks. `sheets` are the names of the pages' pictures: every page of every build, in order. */
export function boardResourceFiles(sheets) {
  const { sheet, paper, row, amount, digit, ready, glyph, arrow, wood, colors } = BOARD_LAYOUT;
  const { half, paperHalf, paperTop, top } = BOARD_SIZE;
  const scale = (2 * paperHalf) / paper.w; // model units per pixel
  const bottom = paperTop - paper.h * scale;
  const sides = (uv, uv_size) => Object.fromEntries(["north", "south", "east", "west", "up", "down"].map((f) => [f, { uv, uv_size }]));
  const solid = (origin, size, color) => ({ origin, size, uv: color === "wood" ? sides([wood.x, wood.y], [wood.w, wood.h]) : sides(colors[color], [1, 1]) });
  /** A flat piece of the picture, placed by pixels on the paper. */
  const patch = (x, y, { w, h }, from, z) => ({
    origin: [-paperHalf + x * scale, paperTop - (y + h) * scale, z], size: [w * scale, h * scale, 0],
    uv: { north: { uv: [from.x, from.y], uv_size: [w, h] } },
  });
  const side = half - paperHalf;
  const frame = [
    solid([-half, bottom - 1.5, 0], [2 * half, top - bottom + 1.5, 1], "wood"),
    solid([-half - 0.3, paperTop, -0.9], [2 * half + 0.6, top - paperTop, 2.1], "wood"),
    solid([-half - 0.3, bottom - 1.6, -0.9], [2 * half + 0.6, 1.6, 2.1], "wood"),
    ...[-half, paperHalf].map((x) => solid([x, bottom, -0.5], [side, paper.h * scale, 0.5], "wood")),
    ...[-14.8, 13.3].flatMap((x) => [solid([x, 0, 1.2], [1.5, top + 1.5, 1.5], "iron"), solid([x, 0, -4], [1.5, 1, 11], "iron")]),
    ...[-half + 0.5, half - 1.5].flatMap((x) => [paperTop + 0.25, bottom - 1.3].map((y) => solid([x, y, -1.2], [1, 1, 0.3], "gold"))),
    patch(0, 0, paper, { x: 0, y: 0 }, -0.1),
  ];

  const bones = [{ name: "board", pivot: [0, 0, 0], cubes: frame }];
  const scales = {};
  const add = (name, cubes, shown) => {
    bones.push({ name, parent: "board", pivot: [0, 0, 0], cubes });
    scales[name] = { scale: shown };
  };
  const middle = (paperTop + bottom) / 2;
  for (const [name, x] of [["back", -half + 0.3], ["next", paperHalf + 0.3]]) {
    const w = side - 0.6;
    const flip = name === "next";
    add(name, [
      solid([x, middle - 3.5, -1.3], [w, 7, 0.8], "gold"),
      { origin: [x + 0.3, middle - 2.2, -1.4], size: [w - 0.6, 4.4, 0], uv: { north: { uv: [arrow.x + (flip ? arrow.w : 0), arrow.y], uv_size: [flip ? -arrow.w : arrow.w, arrow.h] } } },
    ], "q.property('slib:pages') > 1 ? 1 : 0");
  }
  const digits = [];
  for (let i = 0; i < ROWS; i++) {
    const at = { x: row(i).x + amount.x, y: row(i).y + amount.y };
    add(`ready${i}`, [patch(at.x, at.y, amount, ready(i), -0.25)], `q.property('slib:row${i}') == ${READY} ? 1 : 0`);
    for (let p = 0; p < DIGITS; p++) {
      const size = 10 ** p;
      // Leading zeros are left out, and rows without an amount show nothing.
      digits.push(`v.d${i}_${p} = q.property('slib:row${i}') >= ${p ? size : 0} ? math.mod(math.floor(q.property('slib:row${i}') / ${size}), 10) : ${EMPTY_ROW};`);
      for (let n = 0; n < 10; n++) add(`d${i}_${p}_${n}`, [patch(at.x + (DIGITS - 1 - p) * digit.w, at.y, digit, glyph(n), -0.25)], `v.d${i}_${p} == ${n} ? 1 : 0`);
    }
  }

  return {
    "models/entity/slib_board.geo.json": json({
      format_version: "1.12.0",
      "minecraft:geometry": [{
        description: { identifier: "geometry.slib.board", texture_width: sheet, texture_height: sheet, visible_bounds_width: 4, visible_bounds_height: 4, visible_bounds_offset: [0, 1, 0] },
        bones,
      }],
    }),
    "animations/slib_board.animation.json": json({
      format_version: "1.8.0",
      animations: {
        "animation.slib.board": {
          loop: true,
          bones: {
            board: { rotation: [0, "180 + 90 * q.property('slib:facing') - q.body_y_rotation", 0] }, // the same turn as the hologram
            ...scales,
          },
        },
      },
    }),
    "render_controllers/slib_board.json": json({
      format_version: "1.8.0",
      render_controllers: {
        "controller.render.slib.board": {
          arrays: { textures: { "Array.sheets": sheets.length ? sheets.map((_, i) => `Texture.sheet_${i}`) : ["Texture.sheet_0"] } },
          geometry: "Geometry.default",
          materials: [{ "*": "Material.default" }],
          textures: ["Array.sheets[q.property('slib:sheet')]"],
          ignore_lighting: true,
        },
      },
    }),
    "entity/slib_board.entity.json": json({
      format_version: "1.10.0",
      "minecraft:client_entity": {
        description: {
          identifier: "slib:board",
          materials: { default: "entity" },
          textures: sheets.length ? Object.fromEntries(sheets.map((name, i) => [`sheet_${i}`, `textures/slib/board/${name}`])) : { sheet_0: "textures/slib/icon_box" },
          geometry: { default: "geometry.slib.board" },
          animations: { pose: "animation.slib.board" },
          scripts: { pre_animation: digits, animate: ["pose"], should_update_bones_and_effects_offscreen: "1.0" },
          render_controllers: ["controller.render.slib.board"],
        },
      },
    }),
  };
}
