// What shows around a bench: the materials board, the workers, the box around the hologram, and marks on blocks that are in the way.
import { system } from "@minecraft/server";
import { ROWS, EMPTY_ROW, pagesOf, rowsOf } from "./board.js";
import { isBuilding } from "./build.js";
import { boardOf, sheetFor } from "./builds.js";
import { CREW, findHologram, locationKey, numberOf, originOf, setCrew, syncStructure } from "./hologram.js";
import { readStore } from "./items.js";
import { showMarks } from "./magic.js";
import { beside, turnsOf } from "./parts.js";
import { rotate } from "./rotate.js";

/** @import { Block, Entity, Vector3 } from "@minecraft/server" */
/** @typedef {{ missing: number, unloaded: number, wrong: Vector3[], turned: Vector3[], needed: Map<string, number> }} Survey */
/** @typedef {{ name: string, size: number[], needs?: [id: string, count: number][], pack?: string }} Structure */

export const BOARDS = "slib_board"; // the family of boards: every builds pack has one of its own
/** @param {Entity} entity */
export const isBoard = (entity) => /^slib(_\w+)?:board$/.test(entity.typeId);
const AREA = { CLEAR: 0, BLOCKED: 1, DONE: 2, HIDDEN: 3 };
const BOARD_DISTANCE = 1.55;
const CHECK_EVERY = 40; // ticks
const DONE_FOR = 200; // ticks the "finished" box stays
const TELL_RANGE = 10; // blocks around the hologram
const TELL_AGAIN = 100; // ticks
const OPEN_SPACE = /^minecraft:(air|short_grass|tall_grass|fern|large_fern|snow_layer)$/;

/** @typedef {{ next: number, checking: boolean, pose?: string, survey?: Survey, doneAt?: number, told: Map<string, { text: string, at: number }> }} Stage `told` is what each player was last told */
/** @type {Map<string, Stage>} */
const stages = new Map();
/** @param {Block} bench */
const keyOf = (bench) => `${bench.dimension.id}|${locationKey(bench.location)}`;

/** @param {Block} bench @returns {Entity[]} */
const boardsOf = (bench) => bench.dimension.getEntities({ families: [BOARDS] }).filter((e) => e.getDynamicProperty("bench") === locationKey(bench.location));

/** The bench a board belongs to. @param {Entity} board @returns {Block | undefined} */
export function benchOf(board) {
  const [x, y, z] = String(board.getDynamicProperty("bench")).split(",").map(Number);
  try {
    return board.dimension.getBlock({ x, y, z });
  } catch {
    return undefined;
  }
}

/** Removes everything around a bench. @param {Block} bench */
export function clearStage(bench) {
  stages.delete(keyOf(bench));
  for (const board of boardsOf(bench)) board.remove();
}

/** Checks the build again soon, after something changed. @param {Block} bench */
export function refreshStage(bench) {
  const stage = stages.get(keyOf(bench));
  if (stage) stage.next = 0;
}

/** How full the drawer looks: 0 is empty, 1 has a few things, 2 is half full, and 3 has everything the build needs. @param {Block} bench */
export function amountIn(bench) {
  const have = readStore(bench);
  if (!have.size) return 0;
  const needed = stages.get(keyOf(bench))?.survey?.needed;
  if (!needed?.size) return 1;
  let total = 0;
  let ready = 0;
  for (const [id, n] of needed) {
    total += n;
    ready += Math.min(n, have.get(id) ?? 0);
  }
  return ready >= total ? 3 : ready * 2 >= total ? 2 : 1;
}

/** Whether the player wants the board next to this hologram. @param {Entity} hologram */
export const showsBoard = (hologram) => hologram.getDynamicProperty("noBoard") !== true;

/**
 * Called a few times a second for every bench.
 * @param {Block} bench @param {string} facing
 * @param {(hologram: Entity, structure: Structure) => Promise<{ result: Survey }>} check
 */
export function updateStage(bench, facing, check) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!hologram || !structure) return clearStage(bench);

  const key = keyOf(bench);
  /** @type {Stage} */
  const stage = stages.get(key) ?? { next: 0, checking: false, told: new Map() };
  stages.set(key, stage);
  const building = isBuilding(hologram);
  const pose = [structure.name, locationKey(originOf(hologram)), numberOf(hologram, "slib:rotation"), hologram.getProperty("slib:mirrored")].join("/");
  if (stage.pose !== pose) Object.assign(stage, { pose, survey: undefined, doneAt: undefined, next: 0, told: new Map() });

  if (!stage.checking && !building && system.currentTick >= stage.next) {
    const started = system.currentTick;
    stage.checking = true;
    check(hologram, structure)
      .then(({ result }) => {
        if (stage.pose === pose) stage.survey = result;
      })
      .catch(() => {}) // the build can't be read right now
      .finally(() => {
        stage.checking = false;
        // Large builds take longer to check, so they are checked less often.
        stage.next = system.currentTick + Math.max(CHECK_EVERY, (system.currentTick - started) * 4);
      });
  }

  showArea(hologram, stage, building);
  setCrew(hologram, crewFor(Number(hologram.getProperty("slib:look")), building));
  if (!building && stage.survey) tellBlocked(hologram, structure, stage, stage.survey);
  showBoard(bench, facing, hologram, structure, stage.survey);
}

/** @param {Entity} hologram @param {Stage} stage @param {boolean} building */
function showArea(hologram, stage, building) {
  const { survey } = stage;
  const now = Number(hologram.getProperty("slib:look"));
  let look = now;
  if (building) {
    look = AREA.CLEAR;
  } else if (survey) {
    const isDone = !survey.wrong.length && !survey.turned.length && !survey.missing && !survey.unloaded;
    if (!isDone) stage.doneAt = undefined;
    showMarks(hologram.dimension, "slib:cross", survey.wrong);
    showMarks(hologram.dimension, "slib:turn", survey.turned);
    if (survey.wrong.length) {
      look = AREA.BLOCKED;
    } else if (!isDone) {
      look = AREA.CLEAR;
    } else if (now !== AREA.HIDDEN) {
      stage.doneAt ??= system.currentTick;
      look = system.currentTick - stage.doneAt > DONE_FOR ? AREA.HIDDEN : AREA.DONE;
    }
  }
  if (look !== now) hologram.setProperty("slib:look", look);
}

/** What the workers are up to. @param {number} look @param {boolean} building */
const crewFor = (look, building) => (building ? CREW.BUILDING : look === AREA.DONE ? CREW.CHEERING : look === AREA.HIDDEN ? CREW.AWAY : CREW.IDLE);

/** Tells players near the hologram how much is left to clear, when that changes and now and then. @param {Entity} hologram @param {Structure} structure @param {Stage} stage @param {Survey} survey */
function tellBlocked(hologram, { size: [w, h, d] }, { told }, { wrong, turned }) {
  const count = (/** @type {number} */ n) => `${n} ${n === 1 ? "block" : "blocks"}`;
  const text = wrong.length ? `§eClear §c${count(wrong.length)}§e marked with an X` : turned.length ? `§e${count(turned.length)} to turn, marked with an arrow` : "";
  const o = originOf(hologram);
  const far = rotate({ x: w - 1, y: h - 1, z: d - 1 }, numberOf(hologram, "slib:rotation"));
  /** How far outside the box. @param {number} at @param {number} from @param {number} by */
  const outside = (at, from, by) => Math.max(Math.min(from, from + by) - at, at - Math.max(from, from + by) - 1, 0);
  for (const player of hologram.dimension.getPlayers()) {
    const { x, y, z } = player.location;
    const isNear = Math.max(outside(x, o.x, far.x), outside(y, o.y, far.y), outside(z, o.z, far.z)) <= TELL_RANGE;
    const last = told.get(player.id);
    if (!isNear || (!text && !last)) {
      told.delete(player.id);
    } else if (!text) {
      told.delete(player.id);
      player.onScreenDisplay.setActionBar("§aAll clear! Pull the lever to build.");
    } else if (last?.text !== text || system.currentTick - last.at >= TELL_AGAIN) {
      told.set(player.id, { text, at: system.currentTick });
      player.onScreenDisplay.setActionBar(text);
    }
  }
}

/** Keeps one board beside the bench, wherever there is room. @param {Block} bench @param {string} facing @param {Entity} hologram @param {Structure} structure @param {Survey} [survey] */
function showBoard(bench, facing, hologram, structure, survey) {
  const all = boardsOf(bench), type = boardOf(structure), board = all.find((b) => b.typeId === type);
  for (const extra of all) if (extra !== board) extra.remove();
  const place = structure.needs?.length && showsBoard(hologram) ? findPlace(bench, facing, hologram, structure) : undefined;
  if (!place) return board?.remove();
  const shown = board ?? bench.dimension.spawnEntity(type, place);
  if (!board) shown.setDynamicProperty("bench", locationKey(bench.location));
  const { x, z } = shown.location;
  if (Math.abs(x - place.x) + Math.abs(z - place.z) > 0.01) shown.teleport(place);
  setIfNew(shown, "slib:facing", turnsOf(facing));
  fillBoard(shown, bench, structure, survey);
}

/** @param {Entity} entity @param {string} name @param {number} value */
function setIfNew(entity, name, value) {
  if (entity.getProperty(name) !== value) entity.setProperty(name, value);
}

/** The page a board is on. Another build starts at its first page. @param {Entity} board @param {Structure} structure */
const pageOf = (board, structure) => (board.getDynamicProperty("pageOf") === structure.name ? Number(board.getDynamicProperty("page")) % pagesOf(structure) : 0);

/** @param {Entity} board @param {Block} bench @param {Structure} structure @param {Survey} [survey] */
function fillBoard(board, bench, structure, survey) {
  const page = pageOf(board, structure);
  setIfNew(board, "slib:sheet", sheetFor(structure, page));
  setIfNew(board, "slib:pages", pagesOf(structure));
  const rows = survey ? rowsOf(structure.needs ?? [], page, survey.needed, readStore(bench)) : [];
  for (let i = 0; i < ROWS; i++) setIfNew(board, `slib:row${i}`, rows[i] ?? EMPTY_ROW);
}

/** Shows the next or previous page, going round at the ends. @param {Entity} board @param {Block} bench @param {number} by @returns {boolean} whether there was another page */
export function turnPage(board, bench, by) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  const pages = structure ? pagesOf(structure) : 0;
  if (!structure || pages < 2) return false;
  const page = (pageOf(board, structure) + by + pages) % pages;
  board.setDynamicProperty("pageOf", structure.name);
  board.setDynamicProperty("page", page);
  fillBoard(board, bench, structure, stages.get(keyOf(bench))?.survey);
  return true;
}

/** @param {Block} bench @param {string} facing @param {Entity} hologram @param {Structure} structure @returns {Vector3 | undefined} */
function findPlace(bench, facing, hologram, { size: [w, , d] }) {
  const { x, y, z } = bench.location;
  const o = originOf(hologram);
  const far = rotate({ x: w - 1, y: 0, z: d - 1 }, numberOf(hologram, "slib:rotation"));
  const inside = (/** @type {number} */ v, /** @type {number} */ from, /** @type {number} */ by) => v >= Math.min(from, from + by) && v <= Math.max(from, from + by);
  for (const side of [1, -1]) {
    const isFree = [1, 2].every((away) => {
      const to = beside(facing, side * away);
      const at = { x: x + to.x, y, z: z + to.z };
      if (inside(at.x, o.x, far.x) && inside(at.z, o.z, far.z)) return false; // the build goes here
      return [0, 1].every((up) => {
        try {
          return OPEN_SPACE.test(bench.dimension.getBlock({ ...at, y: y + up })?.typeId ?? "");
        } catch {
          return false;
        }
      });
    });
    if (!isFree) continue;
    const to = beside(facing, side * BOARD_DISTANCE);
    return { x: x + 0.5 + to.x, y, z: z + 0.5 + to.z };
  }
}
