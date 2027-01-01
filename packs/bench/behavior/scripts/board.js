// The materials board's measurements and pages. Pure, because the tools that draw the board use it too.
import { beside } from "./parts.js";

/** Items on one page. */
export const ROWS = 8;
export const MAX_PAGES = 8;
/** What a row can show instead of an amount. */
export const READY = -1;
export const EMPTY_ROW = -2;
export const MAX_SHOWN = 9999; // room for four digits
/** In 1/16 blocks, from the middle of the board's foot. The arrows are on the wood at both sides of the paper. */
export const BOARD_SIZE = { half: 16, paperHalf: 12.5, top: 34.5, paperTop: 33 };

/** @param {{ needs?: unknown[] }} structure */
export const pagesOf = ({ needs }) => Math.min(MAX_PAGES, Math.ceil((needs?.length ?? 0) / ROWS));

/** Every page of every build is one picture, in order. @param {{ needs?: unknown[] }[]} structures @param {number} index @param {number} page */
export const sheetOf = (structures, index, page) => structures.slice(0, index).reduce((sum, s) => sum + pagesOf(s), 0) + page;

/**
 * What each row of a page shows: how many there are, or READY. What is already built counts as well as what is in the drawer.
 * @param {[id: string, count: number][]} needs @param {number} page
 * @param {Map<string, number>} needed still to be placed @param {Map<string, number>} have
 */
export function rowsOf(needs, page, needed, have) {
  return Array.from({ length: ROWS }, (_, i) => {
    const need = needs[page * ROWS + i];
    if (!need) return EMPTY_ROW;
    const [id, count] = need;
    const lacking = Math.max(0, (needed.get(id) ?? 0) - (have.get(id) ?? 0));
    return lacking ? Math.max(0, Math.min(MAX_SHOWN, count - lacking)) : READY;
  });
}

/**
 * The part of the board under the crosshair: -1 for the left arrow, 1 for the right one, 0 for the rest. Undefined if it isn't on the board.
 * @param {{ x: number, y: number, z: number }} eye counted from the board's foot @param {{ x: number, y: number, z: number }} look @param {string} facing
 */
export function boardPartAt(eye, look, facing) {
  const right = beside(facing, 1);
  const front = { x: -right.z, z: right.x };
  const away = eye.x * front.x + eye.z * front.z;
  const along = -away / (look.x * front.x + look.z * front.z);
  if (!Number.isFinite(along) || along < 0) return undefined;
  const across = 16 * ((eye.x + look.x * along) * right.x + (eye.z + look.z * along) * right.z);
  const up = 16 * (eye.y + look.y * along);
  if (Math.abs(across) > BOARD_SIZE.half || up < 0 || up > BOARD_SIZE.top) return undefined;
  return away > 0 && Math.abs(across) > BOARD_SIZE.paperHalf ? Math.sign(across) : 0; // the back has no arrows
}
