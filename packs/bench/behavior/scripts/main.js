import { system, world } from "@minecraft/server";
import { boardPartAt } from "./board.js";
import { isBuilding, prettyName, startBuilding, stopBuilding } from "./build.js";
import { askToBuild, isInCamera, startCameras } from "./camera.js";
import { buildsForFree, countInventory, emptyStore, feedNeeded, feedSlot, giveTools, putToolsAway, readStore, usableItem } from "./items.js";
import { SLOTS_PER_BOX, setPlain, short, showBook, showBox, showForm, usesPlain } from "./forms.js";
import { helpersVisit, onBuilt, setHelpersVisit, startHelpers } from "./helpers.js";
import { HOLOGRAM, TOO_FAR, findHologram, isMirrored, locationKey, mirrorHologram, moveHologram, numberOf, originOf, showHologram, showsCrew, syncStructure, turnHologram } from "./hologram.js";
import { showBlueLight, showLever } from "./magic.js";
import { hitsBlock, leverTip, partAt, repairTouch, toolTips } from "./parts.js";
import { getPlan, survey } from "./plan.js";
import { BOARD, amountIn, benchOf, clearStage, refreshStage, showsBoard, turnPage, updateStage } from "./stage.js";
import { canFill, fillsContainers, itemsIn, toFill } from "./stock.js";
import { SCANNER, startScanners, tapScanner, tapScannerOnBlock } from "./scanner.js";
import { ICONS, STRUCTURES } from "./structures.js";
import { GIZMO, holdsWand, isGizmoInUse, linkWand, startWands, tapWand } from "./wand.js";

/** @import { Block, Dimension, Entity, Player, Vector3 } from "@minecraft/server" */
/** @import { Button } from "./forms.js" */
/** @import { Part } from "./parts.js" */
/** @import { Structure } from "./stock.js" */

const BENCH = "slib:bench";
const MAX_MARKERS = 40;
/** @param {string} name */
const icon = (name) => `textures/slib/${name}`;
/** @param {{ name: string, picture?: boolean }} build */
const pictureOf = (build) => icon(build.picture ? `build/${build.name}` : "icon_book");
const pictured = new Set(ICONS);
/** @param {string} id */
const itemIcon = (id) => {
  const name = id.replace(/^minecraft:/, "");
  return pictured.has(name) ? icon(`item/${name}`) : undefined;
};

// ---- Looks ----

/** @type {any} Not a vanilla state, so the type list does not know it. */
const LEVER = "slib:lever";
/** Where the bench's front points. @param {Block} bench */
const facingOf = (bench) => String(bench.permutation.getState("minecraft:cardinal_direction"));

/** Who has each bench's drawer open. @type {Map<string, Set<string>>} */
const openBoxes = new Map();
/** @param {Block} bench */
const benchKey = (bench) => `${bench.dimension.id}|${locationKey(bench.location)}`;

/** Shows how full the drawer is, whether it is open, and whether the lever is on. @param {Block} bench */
function updateLook(bench) {
  if (!bench.isValid || bench.typeId !== BENCH) return;
  const hologram = findHologram(bench);
  const look = {
    "slib:amount": amountIn(bench),
    "slib:open": (openBoxes.get(benchKey(bench))?.size ?? 0) > 0,
    "slib:lever": !!hologram && isBuilding(hologram),
  };
  let next = bench.permutation;
  let changed = false;
  for (const [name, value] of Object.entries(look)) {
    const state = /** @type {any} Not a vanilla state, so the type list does not know it. */ (name);
    if (next.getState(state) === value) continue;
    next = next.withState(state, value);
    changed = true;
  }
  if (changed) bench.setPermutation(next);
  refreshStage(bench);
}

/** @param {Player} player @param {string} sound @param {number} [pitch] */
const play = (player, sound, pitch = 1) => player.playSound(sound, { pitch });

// ---- Feeding ----

/** Feeds the held item to the bench if the build needs it. @param {Player} player @param {Block} bench @returns {Promise<boolean>} */
async function feedHeldItem(player, bench) {
  const slot = player.selectedSlotIndex;
  const id = usableItem(player, slot)?.typeId;
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!id || !hologram || !structure) return false;
  const needed = (await surveyHologram(hologram, structure)).all.get(id) ?? 0;
  // The player may have switched items or broken the bench while the build was being checked.
  if (!player.isValid || !bench.isValid || bench.typeId !== BENCH || usableItem(player, slot)?.typeId !== id) return true;
  const moved = feedSlot(player, bench, slot, needed - (readStore(bench).get(id) ?? 0));
  if (!moved) return false;
  updateLook(bench);
  player.playSound("random.pop");
  player.onScreenDisplay.setActionBar(`${prettyName(id)}: ${readStore(bench).get(id)}/${needed}`);
  return true;
}

/** Moves everything the build still needs from the player into the bench, without opening a menu. @param {Player} player @param {Block} bench */
async function feedEverything(player, bench) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!hologram || !structure) return player.onScreenDisplay.setActionBar("§eChoose a structure first");
  const { all: needed } = await surveyHologram(hologram, structure);
  if (!player.isValid || !bench.isValid || bench.typeId !== BENCH) return;
  const moved = feedNeeded(player, bench, needed);
  updateLook(bench);
  const store = readStore(bench);
  const missing = [...needed].reduce((sum, [id, n]) => sum + Math.max(0, n - (store.get(id) ?? 0)), 0);
  if (moved) player.playSound("random.pop");
  player.onScreenDisplay.setActionBar(
    missing ? `§b${moved} items added§r, ${missing} still needed` : moved ? `§a${moved} items added. Ready to build!` : "§aThe bench has everything it needs",
  );
}

/** @param {Player} player @param {Block} bench */
function takeOut(player, bench) {
  emptyStore(bench, player);
  updateLook(bench);
}

// ---- Menus ----

/** @param {Player} player @param {Block} bench @returns {Button} */
const toolButton = (player, bench) => ["Get tools", () => {
  const given = giveTools(player);
  linkWand(player, bench);
  player.sendMessage(given ? "§aYou got the bench's tools." : "§eYou already have both tools.");
}, icon("wand")];

/**
 * Shows a bench menu. Nothing happens if the bench or hologram disappears while it is open.
 * @param {Player} player @param {Block} bench @param {Entity | undefined} hologram @param {string} title @param {string} body
 * @param {Button[]} buttons
 */
const showMenu = (player, bench, hologram, title, body, buttons) => showForm(player, title, body, buttons, stillThere(bench, hologram));

/** @param {Block} bench @param {Entity} [hologram] */
const stillThere = (bench, hologram) => () => bench.isValid && bench.typeId === BENCH && (!hologram || hologram.isValid);

/**
 * The book: every build on the left page, and the chosen one on the right.
 * @param {Player} player @param {Block} bench @param {string} [name] the build to show @param {string} [folder] the open folder
 * @returns {Promise<void>}
 */
function openBook(player, bench, name, folder) {
  const hologram = findHologram(bench);
  const current = hologram && syncStructure(hologram);
  const chosen = STRUCTURES.find((s) => s.name === name) ?? current ?? STRUCTURES[0];
  if (!chosen) return showMenu(player, bench, undefined, "Builds", "This pack has no builds in it yet.", []);

  const folderOf = (/** @type {{ folder?: string }} */ s) => s.folder ?? "Other";
  const folders = [...new Set(STRUCTURES.map(folderOf))].sort();
  const open = folder ?? folderOf(chosen);
  /** @type {Button[]} */
  const rows = [];
  for (const f of folders) {
    const isOpen = folders.length < 2 || f === open;
    if (folders.length > 1) rows.push([`${f} (${STRUCTURES.filter((s) => folderOf(s) === f).length})`, () => openBook(player, bench, chosen.name, f)]);
    if (!isOpen) continue;
    for (const s of STRUCTURES) {
      if (folderOf(s) !== f) continue;
      const indent = folders.length > 1 ? "   " : "";
      rows.push([`${indent}${s === chosen ? "§9" : ""}${short(s.title)}`, () => openBook(player, bench, s.name, f)]);
    }
  }

  const isShown = chosen === current;
  const use = () => {
    if (hologram?.isValid && isBuilding(hologram)) return player.sendMessage("§eStop building before choosing another structure.");
    showHologram(bench, chosen);
    play(player, "random.orb");
    player.onScreenDisplay.setActionBar("§bFill the box, then pull the lever");
  };
  const more = () => openBench(player, bench);
  return showBook(player, {
    title: chosen.title,
    about: `${chosen.size.join(" x ")}${chosen.blocks ? `\n${chosen.blocks} blocks` : ""}${isShown ? "\n§2Showing now" : ""}`,
    picture: pictureOf(chosen),
    open: isShown ? more : use,
    first: isShown ? ["Move, turn and more", more] : ["Show this build", use],
    second: hologram && !isShown ? ["Current build", more] : isShown ? undefined : ["Get tools", toolButton(player, bench)[1]],
    rows,
  }, stillThere(bench, hologram));
}

/** @param {Player} player @param {Block} bench */
async function openBench(player, bench) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  if (!hologram || !structure) return openBook(player, bench);

  const height = structure.size[1];
  const layer = numberOf(hologram, "slib:layer");
  // Stays on this page, so a build can be turned or looked through step by step.
  const again = (/** @type {() => unknown} */ action) => () => {
    action();
    return openBench(player, bench);
  };
  const setLayer = (/** @type {number} */ n) => again(() => hologram.setProperty("slib:layer", n));
  const building = isBuilding(hologram);
  /** @type {Button[]} */
  const rows = [["Storage box", () => openStorage(player, bench)]];
  if (!building) {
    rows.push(
      ["Take items out", () => takeOut(player, bench)],
      ["Move", () => openMove(player, bench, hologram)],
      ["Rotate", again(() => {
        if (!turnHologram(hologram, structure)) player.sendMessage(TOO_FAR);
      })],
      ["Mirror", again(() => {
        if (!mirrorHologram(hologram, structure, player.getViewDirection())) player.sendMessage(TOO_FAR);
      })],
    );
  }
  rows.push(
    ["Check for mistakes", () => checkMistakes(player, hologram, structure)],
    ["Next layer up", setLayer(layer + 1 < height ? layer + 1 : -1)],
  );
  if (layer >= 0) rows.push(["Show all layers", setLayer(-1)]);
  const isBlue = hologram.getProperty("slib:blue") !== false;
  rows.push([isBlue ? "Show block colors" : "Show as blueprint", again(() => hologram.setProperty("slib:blue", !isBlue))]);
  const hasBoard = showsBoard(hologram);
  rows.push([hasBoard ? "Hide materials board" : "Show materials board", again(() => hologram.setDynamicProperty("noBoard", hasBoard || undefined))]);
  if (structure.stock?.length) {
    const fills = fillsContainers(hologram);
    rows.push([fills ? "Leave containers empty" : "Fill containers", again(() => hologram.setDynamicProperty("noFill", fills || undefined))]);
  }
  const hasCrew = showsCrew(hologram);
  rows.push([hasCrew ? "Hide workers" : "Show workers", again(() => hologram.setDynamicProperty("noCrew", hasCrew || undefined))]);
  const visit = helpersVisit();
  rows.push([visit ? "Stop little fellas visiting" : "Let little fellas visit", again(() => setHelpersVisit(!visit))]);
  const [toolLabel, toolAction] = toolButton(player, bench);
  rows.push([toolLabel, toolAction]);
  rows.push([usesPlain(player) ? "Use book and chest screens" : "Use simple menus", () => {
    setPlain(player, !usesPlain(player));
    return openBench(player, bench);
  }]);
  rows.push(["Remove hologram", () => {
    stopBuilding(hologram.id);
    hologram.remove();
    clearStage(bench);
  }]);
  const layerText = layer < 0 ? "all" : `${layer + 1} of ${height}`;
  const build = () => confirmBuild(player, bench, hologram, structure);
  const choose = () => openBook(player, bench);
  await showBook(player, {
    title: structure.title,
    about: `Size: ${structure.size.join(" x ")}\nLayer shown: ${layerText}`,
    picture: pictureOf(structure),
    open: choose,
    first: building ? ["Stop building", () => stopBuilding(hologram.id)] : ["Auto-build", build],
    second: building ? undefined : ["Choose another structure", choose],
    rows,
  }, stillThere(bench, hologram));
}

/** @param {Player} player @param {Block} bench @param {Entity} hologram @returns {Promise<void>} */
function openMove(player, bench, hologram) {
  const o = originOf(hologram);
  const by = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => () => {
    if (!moveHologram(hologram, { x: o.x + x, y: o.y + y, z: o.z + z })) player.sendMessage(TOO_FAR);
    return openMove(player, bench, hologram);
  };
  const p = player.location;
  const structure = syncStructure(hologram);
  return showBook(player, {
    title: "Move",
    about: `First corner:\n${o.x}, ${o.y}, ${o.z}`,
    picture: structure ? pictureOf(structure) : icon("icon_book"),
    open: () => openBench(player, bench),
    first: ["To where I'm standing", () => {
      if (!moveHologram(hologram, { x: Math.floor(p.x), y: Math.floor(p.y + 0.01), z: Math.floor(p.z) })) player.sendMessage(TOO_FAR);
    }],
    second: ["Back", () => openBench(player, bench)],
    rows: [
      ["Up", by(0, 1, 0)],
      ["Down", by(0, -1, 0)],
      ["North", by(0, 0, -1)],
      ["South", by(0, 0, 1)],
      ["West", by(-1, 0, 0)],
      ["East", by(1, 0, 0)],
    ],
  }, stillThere(bench, hologram));
}

/** `inside` is what containers still need, and `all` is that together with the blocks. @param {Entity} hologram @param {Structure} structure */
async function surveyHologram(hologram, structure) {
  const plan = await getPlan(`slib:${structure.name}`, numberOf(hologram, "slib:rotation"), isMirrored(hologram));
  const origin = originOf(hologram);
  const result = await survey(hologram.dimension, origin, plan);
  const containers = hologram.isValid ? toFill(hologram, structure) : [];
  const inside = itemsIn(containers);
  const all = new Map(result.needed);
  for (const [id, n] of inside) all.set(id, (all.get(id) ?? 0) + n);
  return { plan, origin, result, containers, inside, all };
}

/** Parts the game adds by itself, so nobody has to place them. */
const AUTOMATIC = /piston_arm|moving_block/;

/** @param {{ id: string }[]} all */
function byHandText(all) {
  const cells = all.filter(({ id }) => !AUTOMATIC.test(id));
  if (!cells.length) return "";
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { id } of cells) counts.set(id, (counts.get(id) ?? 0) + 1);
  return `\n\n§ePlace these yourself:§r\n${[...counts].map(([id, n]) => `${n} ${prettyName(id)}`).join("\n")}`;
}

/** @param {Map<string, number>} needed @param {Map<string, number>} have */
function materialText(needed, have) {
  return [...needed]
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => {
      const h = have.get(id) ?? 0;
      return `${h >= n ? "§a" : "§c"}${h}/${n}§r ${prettyName(id)}`;
    })
    .join("\n");
}

/** Pulls the drawer out for as long as the player looks inside. @param {Player} player @param {Block} bench */
async function openStorage(player, bench) {
  const key = benchKey(bench);
  const { id } = player;
  const viewers = openBoxes.get(key) ?? new Set();
  openBoxes.set(key, viewers.add(id));
  updateLook(bench);
  play(player, "block.barrel.open");
  let next;
  try {
    next = await showStorage(player, bench);
  } finally {
    viewers.delete(id);
    if (!viewers.size) openBoxes.delete(key);
    updateLook(bench);
    if (player.isValid) play(player, "block.barrel.close");
  }
  await next?.();
}

/** Everything in the box and everything still needed. Returns what to do after closing it. @param {Player} player @param {Block} bench @returns {Promise<(() => unknown) | undefined>} */
async function showStorage(player, bench) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  const survey = hologram && structure ? await surveyHologram(hologram, structure) : undefined;
  const needed = survey?.all ?? new Map();
  /** @type {Map<string, number>} */
  const byHand = new Map();
  for (const { id } of survey?.plan.byHand ?? []) if (!AUTOMATIC.test(id)) byHand.set(id, (byHand.get(id) ?? 0) + 1);
  const free = buildsForFree(player);
  /** @type {(() => unknown) | undefined} */
  let next;
  let page = 0;
  for (let isOpen = true; isOpen && player.isValid && bench.isValid && bench.typeId === BENCH; ) {
    isOpen = false;
    const stayOpen = (/** @type {() => unknown} */ action) => () => {
      action();
      updateLook(bench);
      isOpen = true;
    };
    const have = readStore(bench);
    /** @param {Map<string, number>} wanted */
    const putIn = (wanted) => stayOpen(() => {
      const moved = feedNeeded(player, bench, wanted);
      if (moved) play(player, "random.pop");
      player.onScreenDisplay.setActionBar(moved ? `§a${moved} items put in` : "§eYou aren't carrying anything more that the build needs");
    });
    const nothing = stayOpen(() => {});
    const lacks = (/** @type {[string, number]} */ [id, n]) => Math.max(0, n - (have.get(id) ?? 0));
    const sorted = [...needed].sort((a, b) => lacks(b) - lacks(a) || b[1] - a[1]);
    const left = sorted.reduce((sum, entry) => sum + lacks(entry), 0);
    const extra = [...have].filter(([id]) => !needed.has(id));

    /** @type {Button[]} */
    const slots = [
      ...sorted.map(([id, n]) => /** @type {Button} */ ([
        `${short(prettyName(id))}\n${lacks([id, n]) ? `§c${have.get(id) ?? 0} of ${n}` : `§a${n} ready`}`,
        lacks([id, n]) ? putIn(new Map([[id, n]])) : nothing,
        itemIcon(id),
      ])),
      ...extra.map(([id, n]) => /** @type {Button} */ ([`${short(prettyName(id))}\n§7${n} extra`, nothing, itemIcon(id)])),
      ...[...byHand].map(([id, n]) => /** @type {Button} */ ([`${short(prettyName(id))}\n§6${n} by hand`, nothing, itemIcon(id)])),
    ];
    const pages = Math.max(1, Math.ceil(slots.length / SLOTS_PER_BOX));
    page %= pages;

    /** @type {Button[]} */
    const actions = [["Put in all", putIn(needed)]];
    actions.push(have.size && !(hologram && isBuilding(hologram)) ? ["Take items out", stayOpen(() => takeOut(player, bench))] : ["More", () => { next = () => openBench(player, bench); }]);
    if (pages > 1) actions.push([`Page ${page + 1} of ${pages}`, stayOpen(() => page++)]);

    const about = !structure ? "Choose a build in the book to see what it needs."
      : survey?.result.unloaded ? "§ePart of the build is too far away to count."
      : free ? "§aCreative builds for free. Just pull the lever!"
      : left ? `§e${left} items still needed.§r Tap one to put it in.`
      : needed.size ? "§aEverything is here. Pull the lever!" : "§aNothing left to gather.";
    await showBox(player, {
      title: structure ? `Storage: ${structure.title}` : "Storage",
      about: byHand.size ? `${about}\n§6"By hand" items are for you to place.` : about,
      slots: slots.slice(page * SLOTS_PER_BOX, (page + 1) * SLOTS_PER_BOX),
      actions,
    }, stillThere(bench, hologram));
  }
  return next;
}

/**
 * Starts building, or says what is missing.
 * @param {Player} player @param {Block} bench @param {Entity} hologram @param {Structure} structure
 * @param {boolean} [atOnce] start without asking, unless something is in the way
 */
async function confirmBuild(player, bench, hologram, structure, atOnce = false) {
  const { plan, origin, result, containers, inside, all } = await surveyHologram(hologram, structure);
  if (!bench.isValid || !player.isValid || !hologram.isValid) return;
  /** @type {Button} */
  const back = ["Back", () => openBench(player, bench)];
  const have = readStore(bench);
  for (const [id, n] of countInventory(player)) have.set(id, (have.get(id) ?? 0) + n);
  const inTheWay = result.wrong.length + result.turned.length;
  const count = (/** @type {number} */ n) => (n === 1 ? "1 block is" : `${n} blocks are`);
  const problems = [
    ...(result.wrong.length ? [`§c${count(result.wrong.length)} in the way,§r marked with a white X.`] : []),
    ...(result.turned.length ? [`§e${count(result.turned.length)} turned or shaped wrong,§r marked with a yellow arrow.`] : []),
  ];

  if (result.unloaded) {
    return showMenu(player, bench, hologram, "Auto-build", "Part of the build is too far away. Move closer and try again.", [back]);
  }
  const free = buildsForFree(player);
  if (!result.missing && !containers.some((c) => free || canFill(c, have))) {
    return showMenu(player, bench, hologram, "Auto-build", `Nothing left to place.${inside.size ? `\n\nThe containers still need:\n${materialText(inside, have)}` : ""}${byHandText(plan.byHand)}`, [back]);
  }
  if (!buildsForFree(player) && [...result.needed].some(([id, n]) => (have.get(id) ?? 0) < n)) {
    return showMenu(player, bench, hologram, "Auto-build", `You need more materials, counting the bench and your inventory:\n\n${materialText(result.needed, have)}`, [back]);
  }
  // Missing contents never stop a build: the blocks come first, and the rest can be put in later.
  const isShort = !free && [...all].some(([id, n]) => (have.get(id) ?? 0) < n);
  const shortInside = isShort ? "\n\n§eThere isn't enough to fill every container.§r You can add the rest later and pull the lever again." : "";
  const warning = inTheWay ? `\n\n${problems.join("\n")} Fix this for a complete build, or build around them.` : "";
  const pose = () => `${locationKey(originOf(hologram))}/${numberOf(hologram, "slib:rotation")}/${isMirrored(hologram)}`;
  const plannedPose = pose();
  const start = () => {
    // Another player may have moved or turned the hologram while this was open.
    if (pose() !== plannedPose) return player.sendMessage("§eThe hologram was moved. Open the bench and try again.");
    if (!buildsForFree(player)) feedNeeded(player, bench, all);
    startBuilding(player, bench, hologram, origin, plan, (placed) => {
      updateLook(bench);
      onBuilt(player, bench, placed);
    }, structure);
    updateLook(bench);
  };
  if (atOnce && inTheWay) {
    play(player, "note.bass");
    player.onScreenDisplay.setActionBar(result.wrong.length ? `§cCan't build here yet: clear what is marked with an X (${result.wrong.length})` : `§eSome blocks need turning: look for the yellow arrows (${result.turned.length})`);
  }
  if (atOnce && !inTheWay) {
    start();
    const note = byHandText(plan.byHand).trim();
    if (note) player.sendMessage(note);
    return;
  }
  await showMenu(player, bench, hologram, "Auto-build",
    `${result.missing ? `Place ${result.missing} blocks` : "Fill the containers"}? Anything the bench is missing is fed from your inventory first.${shortInside}${warning}${byHandText(plan.byHand)}`,
    [
      [inTheWay ? "Build around them" : "Build", start, icon("icon_lever")],
      back,
    ]);
}

/** @param {Player} player @param {Entity} hologram @param {Structure} structure */
async function checkMistakes(player, hologram, structure) {
  const { plan, result } = await surveyHologram(hologram, structure);
  if (!player.isValid || !hologram.isValid) return;
  const { ok, missing, wrong, turned, unloaded } = result;
  player.sendMessage(
    `${ok} correct, ${missing} missing, §c${wrong.length} wrong block§r, §e${turned.length} wrong direction or shape§r` +
      (unloaded ? `, ${unloaded} too far away to check` : "") +
      (plan.byHand.length ? `, ${plan.byHand.length} not checked` : ""),
  );
  mark(player, hologram.dimension, "slib:wrong", wrong);
  mark(player, hologram.dimension, "slib:turned", turned);
}

/** Highlights the closest mistakes for ten seconds. @param {Player} player @param {Dimension} dimension @param {string} particle @param {Vector3[]} positions */
function mark(player, dimension, particle, positions) {
  const p = player.location;
  const distance = (/** @type {Vector3} */ a) => (a.x - p.x) ** 2 + (a.y - p.y) ** 2 + (a.z - p.z) ** 2;
  const nearest = [...positions].sort((a, b) => distance(a) - distance(b)).slice(0, MAX_MARKERS);
  if (!nearest.length) return;
  const faces = [[0.5, 0.5, -0.1], [0.5, 0.5, 1.1], [-0.1, 0.5, 0.5], [1.1, 0.5, 0.5], [0.5, 1.1, 0.5], [0.5, -0.1, 0.5]];
  let left = 10;
  const run = system.runInterval(() => {
    for (const { x, y, z } of nearest) {
      for (const [dx, dy, dz] of faces) {
        try {
          dimension.spawnParticle(particle, { x: x + dx, y: y + dy, z: z + dz });
        } catch {
          // The area was unloaded; keep marking the rest.
        }
      }
    }
    if (--left <= 0) system.clearRun(run);
  }, 20);
}

// ---- Events ----

/** Players whose tap is still being handled, so that holding a finger down doesn't stack up menus. @type {Set<string>} */
const busy = new Set();

/** Starts the build, or stops it if it is running. @param {Player} player @param {Block} bench */
async function pullLever(player, bench) {
  const hologram = findHologram(bench);
  const structure = hologram && syncStructure(hologram);
  play(player, "random.lever_click");
  if (!hologram || !structure) {
    player.onScreenDisplay.setActionBar("§eChoose a build first");
    return openBook(player, bench);
  }
  if (isBuilding(hologram)) return stopBuilding(hologram.id);
  await confirmBuild(player, bench, hologram, structure, true);
}

/** Takes the tools from their holder, or puts them back. @param {Player} player @param {Block} bench */
function swapTools(player, bench) {
  if (giveTools(player)) {
    linkWand(player, bench);
    player.onScreenDisplay.setActionBar("§aYou took the wand and scanner");
  } else {
    putToolsAway(player);
    player.onScreenDisplay.setActionBar("§bTools put away");
  }
  play(player, "random.pop");
}

/**
 * The part under the crosshair. Undefined if the crosshair isn't on the bench.
 * @param {Player} player @param {Block} bench @returns {Part | undefined}
 */
function aimedPart(player, bench) {
  const { eye, look } = sightOf(player, bench);
  const ahead = { x: eye.x + look.x, y: eye.y + look.y, z: eye.z + look.z };
  return hitsBlock(eye, ahead) ? partAt(eye, ahead, facingOf(bench)) : undefined;
}

/** The player's eye, counted from the bench, and where they look. @param {Player} player @param {Block} bench */
function sightOf(player, bench) {
  const head = player.getHeadLocation();
  const { x, y, z } = bench.location;
  return { eye: { x: head.x - x, y: head.y - y, z: head.z - z }, look: player.getViewDirection() };
}

/**
 * The crosshair decides whenever it is on the bench. The place the game reports for a touch can swap sides depending on
 * where the bench stands (MCPE-223452), so it is only used when someone touches a bench they aren't looking straight at.
 * @param {Player} player @param {Block} bench @param {{ point: Vector3, face: string }} [touch] @returns {Part}
 */
function tappedPart(player, bench, touch) {
  const aimed = aimedPart(player, bench);
  if (aimed || !touch) return aimed ?? "book";
  return partAt(sightOf(player, bench).eye, repairTouch(touch.point, touch.face), facingOf(bench));
}

/** @param {Player} player @param {Block} bench @param {{ isSneaking?: boolean, touch?: { point: Vector3, face: string } }} [how] */
async function onTap(player, bench, { isSneaking, touch } = {}) {
  const { id } = player;
  if (busy.has(id)) return;
  busy.add(id);
  try {
    if (isSneaking) return await feedEverything(player, bench);
    const part = tappedPart(player, bench, touch);
    if (part === "lever") return await pullLever(player, bench);
    if (part === "tools") return swapTools(player, bench);
    // The first tap with the wand selects the bench. After that, the book opens as usual.
    if (part === "book" && holdsWand(player) && linkWand(player, bench) && findHologram(bench)) return;
    if (part === "book") {
      play(player, "item.book.page_turn");
      return await openBook(player, bench);
    }
    if (await feedHeldItem(player, bench)) return;
    await openStorage(player, bench);
  } catch (e) {
    if (player.isValid) player.sendMessage(`§cStructure Bench error: ${e}`);
  } finally {
    busy.delete(id);
  }
}

/** The part of the board under the crosshair. @param {Player} player @param {Entity} board @param {Block} bench */
function aimedBoardPart(player, board, bench) {
  const head = player.getHeadLocation();
  const { x, y, z } = board.location;
  return boardPartAt({ x: head.x - x, y: head.y - y, z: head.z - z }, player.getViewDirection(), facingOf(bench));
}

/** When each player last turned a page, because one tap can count as both a hit and a touch. @type {Map<string, number>} */
const turnedAt = new Map();
const TURN_PAUSE = 4; // ticks

/** A tap on the materials board turns the page, puts in the held item, or opens the storage. @param {Player} player @param {Entity} board */
async function onTapBoard(player, board) {
  const { id } = player;
  if (busy.has(id)) return;
  const bench = benchOf(board);
  if (!bench) return; // too far away
  if (bench.typeId !== BENCH) return board.remove();
  const part = aimedBoardPart(player, board, bench);
  // The space around the board that can be tapped is deeper than the board, so it can cover part of the bench.
  if (part === undefined && aimedPart(player, bench)) return onTap(player, bench, { isSneaking: player.isSneaking });
  if (part) {
    if (system.currentTick - (turnedAt.get(id) ?? -TURN_PAUSE) < TURN_PAUSE) return;
    if (turnPage(board, bench, part)) {
      turnedAt.set(id, system.currentTick);
      return play(player, "item.book.page_turn");
    }
  }
  busy.add(id);
  try {
    if (player.isSneaking) return await feedEverything(player, bench);
    if (!(await feedHeldItem(player, bench))) await openStorage(player, bench);
  } catch (e) {
    if (player.isValid) player.sendMessage(`§cStructure Bench error: ${e}`);
  } finally {
    busy.delete(id);
  }
}
world.afterEvents.playerInteractWithEntity.subscribe(({ player, target }) => {
  if (target.isValid && target.typeId === BOARD) onTapBoard(player, target);
});
world.afterEvents.entityHitEntity.subscribe(({ damagingEntity, hitEntity }) => {
  if (hitEntity.isValid && hitEntity.typeId === BOARD && damagingEntity.typeId === "minecraft:player") onTapBoard(/** @type {Player} */ (damagingEntity), hitEntity);
});

/** @type {Record<Part, string>} */
const PART_NAMES = { box: "§6Storage", book: "§9Blueprint", lever: "§cLever: build or stop", tools: "§bWand and scanner" };
/** The part each player aims at. @type {Map<string, string>} */
const aims = new Map();

/** Names the part under the crosshair, so it is clear what a tap will do. */
function showAims() {
  for (const player of world.getAllPlayers()) {
    if (busy.has(player.id)) continue;
    let aim;
    try {
      const block = player.getBlockFromViewDirection({ maxDistance: 7 })?.block;
      const part = block?.typeId === BENCH ? aimedPart(player, block) : undefined;
      if (block && part) {
        aim = `${benchKey(block)}|${part}`;
        if (aims.get(player.id) !== aim) player.onScreenDisplay.setActionBar(PART_NAMES[part]);
      } else {
        const board = player.getEntitiesFromViewDirection({ maxDistance: 7, type: BOARD })[0]?.entity;
        const owner = board && benchOf(board);
        const side = board && owner?.typeId === BENCH ? aimedBoardPart(player, board, owner) : undefined;
        if (board && side && Number(board.getProperty("slib:pages")) > 1) {
          aim = `${board.id}|${side}`;
          if (aims.get(player.id) !== aim) player.onScreenDisplay.setActionBar(side < 0 ? "§6Previous page" : "§6Next page");
        }
      }
    } catch {
      // The player is changing worlds or the area isn't loaded.
    }
    if (aim) aims.set(player.id, aim);
    else aims.delete(player.id);
  }
}
system.runInterval(showAims, 4);

system.beforeEvents.startup.subscribe(({ blockComponentRegistry }) => {
  blockComponentRegistry.registerCustomComponent(BENCH, {
    onPlayerInteract({ player, block, face, faceLocation }) {
      if (player) onTap(player, block, { touch: faceLocation && { point: faceLocation, face } });
    },
    onTick({ block }) {
      updateLook(block); // puts the lever back after the game was closed in the middle of a build
      updateStage(block, facingOf(block), surveyHologram);
      const tip = leverTip(facingOf(block));
      const { x, y, z } = block.location;
      showLever(block.dimension, { x: x + tip.x, y: y + tip.y, z: z + tip.z }, block.permutation.getState(LEVER) ? 4 : 1);
      const lights = [{ x: 0.5, y: 1, z: 0.5 }, ...toolTips(facingOf(block))]; // above the blueprint and around the tools
      for (const at of lights) if (Math.random() < 0.4) showBlueLight(block.dimension, { x: x + at.x, y: y + at.y, z: z + at.z });
    },
    onBreak({ block }) {
      if (block.typeId === BENCH) return; // only its look changed
      clearStage(block);
      const hologram = findHologram(block);
      if (hologram) {
        stopBuilding(hologram.id);
        hologram.remove();
      }
      emptyStore(block);
    },
  });
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  busy.delete(playerId);
  aims.delete(playerId);
  turnedAt.delete(playerId);
  for (const viewers of openBoxes.values()) viewers.delete(playerId);
});

world.afterEvents.entityLoad.subscribe(({ entity }) => {
  if (!entity.isValid) return;
  if (entity.typeId === HOLOGRAM) syncStructure(entity);
  else if (entity.typeId === GIZMO && !isGizmoInUse(entity)) entity.remove(); // left over from an earlier session
});

world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (isInCamera(source)) return;
  if (itemStack.typeId === "slib:wand") tapWand(source);
  if (itemStack.typeId === SCANNER) tapScanner(source);
});
// Tapping a block with a tool uses the tool, instead of opening chests or doors.
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  const { player, block, itemStack } = event;
  if (isInCamera(player)) return;
  if (itemStack?.typeId === SCANNER) {
    event.cancel = true;
    const { location } = block;
    system.run(() => tapScannerOnBlock(player, location));
  } else if (block.typeId === BENCH && player.isSneaking) {
    event.cancel = true; // otherwise a block in the player's hand would be placed
    system.run(() => {
      if (block.isValid) onTap(player, block, { isSneaking: true });
    });
  } else if (itemStack?.typeId === "slib:wand" && block.typeId !== BENCH) {
    event.cancel = true;
    system.run(() => tapWand(player));
  }
});
startWands();
startScanners();
startHelpers(askToBuild);
startCameras();
