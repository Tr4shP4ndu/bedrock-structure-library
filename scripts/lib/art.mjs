// Pictures of builds and items, and the materials board. Runs both in Node and inside the iPhone app.
import { MAX_PAGES, ROWS, pagesOf } from "../../packs/bench/behavior/scripts/board.js";
import { itemFor, makeUnits, normalize, placedAs } from "../../packs/bench/behavior/scripts/blocks.js";
import { drawText, textWidth, twoLines } from "./font.mjs";
import { BOARD_LAYOUT } from "./hologram.mjs";
import { Palette, blocksOf, facesOf, isKnownBlock, kindOf } from "./model.mjs";
import { Paint, resize } from "./paint.mjs";
import { encodePng } from "./png.mjs";
import { isSolid, needsNear, shapeOf } from "./shapes.mjs";

/** @import { Picture } from "./pictures.mjs" */
/** @import { BlockData, Structure } from "./read.mjs" */
/** @import { Textures } from "./textures.mjs" */

const AIR = /^minecraft:(cave_|void_)?air$/;
/** @param {Picture} picture */
export const pngOf = ({ width, height, pixels }) => encodePng(width, height, pixels);

/** Draws a structure from a corner with a depth buffer, on a transparent background. @param {Structure} structure @param {Textures | undefined} textures @param {number} side how large the picture is @param {boolean} [isCropped] fill the picture, however much air there is */
export async function drawStructure(structure, textures, side, isCropped = true) {
  const [X, Y, Z] = structure.size, [solids, liquids] = structure.layers;
  const size = side * 2; // drawn large and then halved, which smooths the edges
  const [across, down] = [0.866, 0.5];
  const scale = (size - 8) / Math.max((X + Z) * across, (X + Z) * down + Y);
  const left = (size - (X + Z) * across * scale) / 2 + Z * across * scale;
  const top = (size - ((X + Z) * down + Y) * scale) / 2 + Y * scale;
  const colors = new Palette(textures, { alpha: 1, isSolid: true });
  const at = blocksOf(structure);
  const hides = structure.palette.map((block) => isSolid(block));
  const isHidden = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => x < X && y < Y && z < Z && !!hides[solids[(x * Y + y) * Z + z]];

  /** @typedef {{ faces: import("./model.mjs").Face[], shown?: { isClear: boolean, light: number, points: { x: number, y: number, d: number, u: number, v: number }[] }[] }} Drawn */
  /** @type {{ x: number, y: number, z: number, drawn: Drawn }[]} */
  const cells = [];
  /** @type {Map<BlockData, Drawn>} */
  const known = new Map();
  for (let x = 0; x < X; x++) {
    for (let y = 0; y < Y; y++) {
      for (let z = 0; z < Z; z++) {
        if (isHidden(x + 1, y, z) && isHidden(x, y + 1, z) && isHidden(x, y, z + 1)) continue; // can't be seen
        const i = (x * Y + y) * Z + z;
        for (const block of [structure.palette[solids[i]], structure.palette[liquids?.[i] ?? -1]]) {
          if (!block || AIR.test(block.id)) continue;
          let drawn = known.get(block);
          if (!drawn) {
            drawn = { faces: facesOf(block, (dx, dy, dz) => at(x + dx, y + dy, z + dz), colors) };
            if (!needsNear(block.id)) known.set(block, drawn);
          }
          cells.push({ x, y, z, drawn });
        }
      }
    }
  }

  const picture = await colors.pixels();
  const pixels = new Uint8Array(size * size * 4), depths = new Float32Array(size * size).fill(-Infinity);
  const prepare = (/** @type {Drawn} */ drawn) => (drawn.shown ??= drawn.faces.flatMap(({ normal: [nx, ny, nz], corners }) => {
    const kind = kindOf(picture, corners);
    if (kind === 0 && nx + ny + nz < 0.01) return []; // points away
    return [{
      isClear: kind === 2, light: ny > 0.5 ? 1 : Math.abs(nx) > 0.5 ? 0.62 : 0.8,
      points: corners.map(([x, y, z, u, v]) => ({ x: ((x - z) / 16) * across * scale, y: (((x + z) / 16) * down - y / 16) * scale, d: (x + y + z) / 16, u, v })),
    }];
  }));

  /** @typedef {{ x: number, y: number, d: number, u: number, v: number }} Point */
  const triangle = (/** @type {Point} */ a, /** @type {Point} */ b, /** @type {Point} */ c, /** @type {number} */ ox, /** @type {number} */ oy, /** @type {number} */ od, /** @type {number} */ light, /** @type {boolean} */ isClear) => {
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-9) return;
    const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) + ox - 0.5)), x1 = Math.min(size - 1, Math.floor(Math.max(a.x, b.x, c.x) + ox - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) + oy - 0.5)), y1 = Math.min(size - 1, Math.floor(Math.max(a.y, b.y, c.y) + oy - 0.5));
    const [u0, u1] = [Math.min(a.u, b.u, c.u), Math.max(a.u, b.u, c.u) - 1e-3], [v0, v1] = [Math.min(a.v, b.v, c.v), Math.max(a.v, b.v, c.v) - 1e-3];
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const [dx, dy] = [px + 0.5 - ox - a.x, py + 0.5 - oy - a.y];
        const s = (dx * (c.y - a.y) - (c.x - a.x) * dy) / area, t = ((b.x - a.x) * dy - dx * (b.y - a.y)) / area;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        const i = py * size + px, d = a.d + (b.d - a.d) * s + (c.d - a.d) * t + od;
        if (d < depths[i] - 1e-5) continue;
        const u = Math.floor(Math.min(u1, Math.max(u0, a.u + (b.u - a.u) * s + (c.u - a.u) * t)));
        const v = Math.floor(Math.min(v1, Math.max(v0, a.v + (b.v - a.v) * s + (c.v - a.v) * t)));
        const from = (v * picture.width + u) * 4, to = i * 4, alpha = picture.pixels[from + 3] / 255;
        if (isClear ? alpha < 0.02 : alpha < 0.5) continue;
        const mix = isClear ? alpha : 1;
        for (let k = 0; k < 3; k++) pixels[to + k] = Math.round(pixels[to + k] * (1 - mix) + picture.pixels[from + k] * light * mix);
        pixels[to + 3] = Math.max(pixels[to + 3], mix * 255);
        if (!isClear) depths[i] = d;
      }
    }
  };
  for (const isClear of [false, true]) {
    for (const { x, y, z, drawn } of cells) {
      const [ox, oy] = [left + (x - z) * across * scale, top + ((x + z) * down - y) * scale];
      for (const { light, points: [a, b, c, d], isClear: own } of prepare(drawn)) {
        if (own !== isClear) continue;
        triangle(a, b, c, ox, oy, x + y + z, light, isClear);
        triangle(a, c, d, ox, oy, x + y + z, light, isClear);
      }
    }
  }

  let part = [0, 0, size, size];
  if (isCropped) {
    let [x0, y0, x1, y1] = [size, size, 0, 0];
    for (let i = 0; i < size * size; i++) {
      if (!pixels[i * 4 + 3]) continue;
      const [x, y] = [i % size, Math.floor(i / size)];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
    }
    const wide = Math.max(1, x1 - x0, y1 - y0);
    part = [(x0 + x1 - wide) / 2, (y0 + y1 - wide) / 2, wide, wide];
  }
  return resize({ width: size, height: size, pixels }, part, side, side);
}

/** An item's picture: its own if it has one, otherwise its block. @param {string} id @param {BlockData | undefined} block @param {Textures | undefined} textures @returns {Promise<Picture | undefined>} */
export async function itemPicture(id, block, textures) {
  const shape = block && shapeOf(block);
  const isCube = shape?.boxes.length === 1 && shape.boxes[0].every((v, i) => v === (i < 3 ? 0 : 16)) && !shape.isPlant;
  if (!isCube) {
    const own = await textures?.item(id.replace(/^minecraft:/, "")).catch(() => undefined);
    if (own) return own;
  }
  if (!block || !shape?.boxes.length) return undefined;
  if (textures && (shape.isPlant || shape.boxes[0].look?.isFlat || /torch$|pane$|bars$/.test(block.id))) {
    const skin = new Palette(textures).skin(block, "south", "", shape.boxes[0].look);
    const pixels = skin && (await textures.draw(skin).catch(() => undefined));
    if (pixels) return { width: 16, height: 16, pixels };
  }
  // Fences and walls look like themselves only as a pair.
  const isPair = /fence$|_wall$/.test(block.id);
  return drawStructure({ size: [isPair ? 2 : 1, 1, 1], palette: [block], layers: [isPair ? [0, 0] : [0], []], blockCount: 1 }, textures, 96);
}

/** What a build needs, most first, counted the way the bench does. @param {Structure} structure @returns {[string, number][]} */
export function needsOf({ size: [w, h, d], palette, layers: [blocks] }) {
  const cells = [];
  for (let x = 0, i = 0; x < w; x++) for (let y = 0; y < h; y++) for (let z = 0; z < d; z++, i++) {
    const block = palette[blocks[i]];
    if (block && !AIR.test(block.id)) cells.push({ ...normalize(block.id, block.states), pos: { x, y, z } });
  }
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const unit of makeUnits(cells).units) {
    const id = itemFor(unit.cells[0].id);
    counts.set(id, (counts.get(id) ?? 0) + unit.count);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

export const nameOf = (/** @type {string} */ id) => id.replace(/^.*:/, "").replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Draws one page of the materials board, and below the paper the pieces the model shows on it: see BOARD_LAYOUT. @param {[string, number][]} needs @param {Record<string, Picture>} icons @param {number} page */
export function drawBoard(needs, icons, page) {
  const { sheet, paper, row, amount, digit, ready, glyph, arrow, wood, colors } = BOARD_LAYOUT;
  const ctx = new Paint(sheet, sheet);
  const fill = (/** @type {string} */ color, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const [INK, CARD, EDGE, RED, GREEN] = ["#3b2614", "#f1dfb4", "#c9a76a", "#c02a1c", "#23802a"];
  const pages = pagesOf({ needs });
  fill("#dfc08a", 0, 0, paper.w, paper.h);
  for (let y = 0; y < paper.h; y += 8) for (let x = 0; x < paper.w; x += 8) if (((x * 7 + y * 13) / 8) % 11 < 3) fill("#d8b77e", x, y, 8, 8);
  drawText(ctx, "Required", 16, 16, 4, INK);
  const left = needs.length - MAX_PAGES * ROWS;
  const note = `${left > 0 ? `+${left} more  ` : ""}${pages > 1 ? `${page + 1}/${pages}` : ""}`;
  drawText(ctx, note, paper.w - 16 - textWidth(note) * 3, 20, 3, "#7a5a34");

  /** As large as fits. */
  const number = (/** @type {string} */ text, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {string} */ color) => {
    const scale = textWidth(text) * 3 <= width ? 3 : 2;
    drawText(ctx, text, x, y + (scale === 3 ? 0 : 5), scale, color);
  };
  for (const [i, [id, count]] of needs.slice(page * ROWS, (page + 1) * ROWS).entries()) {
    const { x, y, w, h } = row(i);
    fill(EDGE, x, y, w, h);
    fill(CARD, x + 2, y + 2, w - 4, h - 4);
    const name = id.replace(/^.*:/, "");
    if (icons[name]) {
      const size = icons[name].width > 32 ? 60 : 48; // whole pixels for the game's own 16 pixel pictures
      ctx.draw(icons[name], x + 34 - size / 2, y + 37 - size / 2, size, size);
    }
    const lines = twoLines(nameOf(id), amount.w / 2);
    lines.forEach((line, n) => drawText(ctx, line, x + amount.x, y + (lines.length > 1 ? 6 : 16) + n * 18, 2, INK));
    const digits = 4 * digit.w;
    number(`/${count}`, x + amount.x + digits, y + amount.y + 1, amount.w - digits, INK);
    // The same place once there is enough: a tick and the full amount.
    const r = ready(i);
    fill(CARD, r.x - 2, r.y - 1, amount.w + 4, amount.h + 2); // a little larger, so no edge shows
    for (const [k, v] of [3, 4, 5, 4, 3, 2, 1].entries()) fill(GREEN, r.x + 2 + k * 3, r.y + 1 + v * 3, 3, 6);
    number(String(count), r.x + 32, r.y + 1, amount.w - 32, GREEN);
  }

  for (let n = 0; n < 10; n++) {
    const { x, y } = glyph(n);
    fill(CARD, x - 1, y - 1, digit.w + 2, digit.h + 2);
    drawText(ctx, String(n), x, y + 1, 3, RED);
  }
  fill("#f2c94c", arrow.x, arrow.y, arrow.w, arrow.h);
  for (let k = 0; k < 5; k++) fill(INK, arrow.x + 6 + k * 4, arrow.y + 22 - k * 4, 4, 4 + k * 8);
  fill("#8a6238", wood.x, wood.y, wood.w, wood.h);
  for (let y = 0; y < wood.h; y += 2) {
    for (let x = 0; x < wood.w; x += 6) if ((x * 5 + y * 11) % 14 < 4) fill("#7c5630", wood.x + x, wood.y + y, 6, 2);
    if (y % 12 === 10) fill("#5f4023", wood.x, wood.y + y, wood.w, 2);
  }
  for (const [name, color] of Object.entries({ iron: "#42444c", gold: "#f2c94c" })) fill(color, colors[name][0] - 6, colors[name][1] - 6, 14, 14);
  return ctx;
}

/** Pictures of the builds, and of every item they need. @param {{ name: string, structure: Structure, items?: string[] }[]} builds `items` are other items to draw, such as what is in containers @param {Textures} [textures] */
export async function makeArt(builds, textures) {
  const art = {
    /** @type {Record<string, Uint8Array>} */ builds: {}, /** @type {Record<string, Uint8Array>} */ items: {}, /** @type {Record<string, number>} */ blocks: {},
    /** @type {Record<string, Uint8Array[]>} */ boards: {}, /** @type {Record<string, [string, number][]>} */ needs: {},
  };
  /** @type {Record<string, Picture>} */
  const icons = {};
  const addIcon = async (/** @type {string} */ id, /** @type {BlockData | undefined} */ block) => {
    const short = id.replace("minecraft:", "");
    if (short in icons || !/^\w+$/.test(short)) return;
    const icon = await itemPicture(id, block, textures);
    if (icon) icons[short] = icon;
  };
  for (const { name, structure, items = [] } of builds) {
    art.builds[name] = pngOf(await drawStructure(structure, textures, 256));
    art.blocks[name] = structure.blockCount;
    for (const block of structure.palette) {
      if (AIR.test(block.id)) continue;
      // Blocks placed by hand are listed under their own name.
      for (const id of new Set([itemFor(placedAs(block.id)), block.id])) await addIcon(id, block);
    }
    for (const id of items) await addIcon(id, isKnownBlock(id) ? { id, states: {} } : undefined);
    const needs = needsOf(structure);
    if (!needs.length) continue;
    art.boards[name] = Array.from({ length: pagesOf({ needs }) }, (_, page) => pngOf(drawBoard(needs, icons, page)));
    art.needs[name] = needs.slice(0, MAX_PAGES * ROWS);
  }
  for (const [id, icon] of Object.entries(icons)) art.items[id] = pngOf(icon);
  return art;
}
