// What each kind of block looks like, as a few boxes. Our own simple shapes: enough to recognize a block and see which way it points.
// Boxes are [x0, y0, z0, x1, y1, z1] in sixteenths of a block. North is toward z 0 and west toward x 0.

/** @import { BlockData } from "./read.mjs" */
/** What Minecraft's texture needs to fit on a box. `side` and `end` are the parts of the picture to use (left, top, right, bottom), and a flat box shows only one face.
 * @typedef {{ texture?: string, side?: number[], end?: number[], turns?: number, tint?: number[], isFlat?: boolean }} Look */
/** @typedef {number[] & { look?: Look }} Box */
/** @typedef {"north" | "east" | "south" | "west"} Side */
/** @typedef {(dx: number, dy: number, dz: number) => BlockData | undefined} Near the block next to this one */
/** @typedef {{ boxes: Box[], isClear: boolean, isPlant: boolean, facing: string }} Shape `facing` is where its front or top points, or "" */

const SIDES = /** @type {const} */ (["north", "east", "south", "west"]);
/** @type {Record<Side, [number, number]>} */
const STEP = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
const FULL = [0, 0, 0, 16, 16, 16];
/** @param {Side} side @param {number} [turns] clockwise from above @returns {Side} */
const turned = (side, turns = 1) => SIDES[(SIDES.indexOf(side) + turns) % 4];
/** @param {Side} side */
const opposite = (side) => turned(side, 2);

/** Turns boxes made for north toward another side. @param {Side} side @param {Box[]} boxes */
const toward = (side, ...boxes) => boxes.map((box) => {
  let b = box;
  for (let i = SIDES.indexOf(side); i > 0; i--) b = [16 - b[5], b[1], b[0], 16 - b[2], b[4], b[3]];
  return dressed(box.look, b)[0];
});
/** @param {Look | undefined} look @param {Box[]} boxes @returns {Box[]} */
const dressed = (look, ...boxes) => boxes.map((box) => (look ? Object.assign([...box], { look }) : box));
/** Lays boxes that stand upright along another axis. @param {string} axis @param {Box[]} boxes */
const along = (axis, ...boxes) => boxes.map(([a, b, c, d, e, f]) => (axis === "x" ? [b, a, c, e, d, f] : axis === "z" ? [a, c, b, d, f, e] : [a, b, c, d, e, f]));
const upsideDown = (/** @type {Box[]} */ ...boxes) => boxes.flatMap((box) => dressed(box.look, [box[0], 16 - box[4], box[2], box[3], 16 - box[1], box[5]]));

const FACES = ["down", "up", "north", "south", "west", "east"];
const COMPASS = /** @type {const} */ (["south", "west", "north", "east"]);
const STAIRS = /** @type {const} */ (["east", "west", "south", "north"]);

/** Which way a block faces, whatever its state is called. */
function facingOf({ states }) {
  const named = states["minecraft:cardinal_direction"] ?? states["minecraft:facing_direction"] ?? states["minecraft:block_face"] ?? states.torch_facing_direction;
  if (named !== undefined) return String(named);
  if ("facing_direction" in states) return FACES[Number(states.facing_direction)] ?? "north";
  return COMPASS[Number(states.direction ?? 2)] ?? "north";
}
/** @returns {Side} */
const sideOf = (block) => {
  const facing = facingOf(block);
  return SIDES.includes(/** @type {any} */ (facing)) ? /** @type {Side} */ (facing) : "north";
};

const nameOf = (id) => id.replace(/^minecraft:/, "");
const isStairs = (block) => !!block && /stairs$/.test(block.id);
const isOn = (value) => value !== undefined && value !== "none" && !!value;

const THIN = [7, 0, 7, 9, 16, 9];
const plate = (height, inset = 0) => [[inset, 0, inset, 16 - inset, height, 16 - inset]];
/** Two thin plates that cross, for plants. */
const cross = (height, width = 12) => [[8 - width / 2, 0, 7.5, 8 + width / 2, height, 8.5], [7.5, 0, 8 - width / 2, 8.5, height, 8 + width / 2]];
/** A post in the middle with arms toward some sides. */
const joined = (post, arms, sides) => [...post, ...sides.flatMap((side) => toward(side, ...arms))];

/** Walls, fences, panes and bars reach toward their neighbors. @param {BlockData} block @param {Near} near @param {(other: string) => boolean} fits */
function reach(block, near, fits) {
  return SIDES.filter((side) => {
    const saved = block.states[`minecraft:connection_${side}`] ?? block.states[`wall_connection_type_${side}`];
    if (saved !== undefined) return isOn(saved);
    const [dx, dz] = STEP[side];
    const other = near(dx, 0, dz);
    return !!other && (fits(nameOf(other.id)) || isSolid(other));
  });
}

/** Stairs turn a corner when other stairs meet them in front or behind. @param {BlockData} block @param {Near} near */
function stairBoxes(block, near) {
  const top = !!block.states.upside_down_bit;
  const high = (/** @type {BlockData} */ b) => /** @type {Side} */ (STAIRS[Number(b.states.weirdo_direction ?? 0)] ?? "east");
  const facing = high(block);
  const at = (/** @type {Side} */ side) => {
    const other = near(STEP[side][0], 0, STEP[side][1]);
    return other && isStairs(other) && !!other.states.upside_down_bit === top ? high(other) : undefined;
  };
  const crosses = (/** @type {Side | undefined} */ other) => other && other !== facing && other !== opposite(facing);
  const half = [0, 8, 0, 16, 16, 8];
  const quarter = (/** @type {Side} */ side, back = false) => (side === turned(facing, 3) ? [0, 8, back ? 8 : 0, 8, 16, back ? 16 : 8] : [8, 8, back ? 8 : 0, 16, 16, back ? 16 : 8]);
  const front = at(facing), behind = at(opposite(facing));
  let steps = [half];
  if (front && crosses(front) && at(opposite(front)) !== facing) steps = [quarter(front)];
  else if (behind && crosses(behind) && at(behind) !== facing) steps = [half, quarter(behind, true)];
  const boxes = [[0, 0, 0, 16, 8, 16], ...toward(facing, ...steps)];
  return top ? upsideDown(...boxes) : boxes;
}

/** @param {BlockData} block @param {Near} near */
function doorBoxes(block, near) {
  const isUpper = !!block.states.upper_block_bit;
  const other = near(0, isUpper ? -1 : 1, 0);
  const pair = other?.id === block.id ? other : block;
  // Each half only keeps part of what there is to know about a door.
  const [lower, upper] = isUpper ? [pair, block] : [block, pair];
  const named = lower.states["minecraft:cardinal_direction"];
  let facing = named !== undefined ? turned(/** @type {Side} */ (named), 3) : turned("east", Number(lower.states.direction ?? 0));
  if (lower.states.open_bit) facing = turned(facing, upper.states.door_hinge_bit ? 3 : 1);
  return toward(opposite(facing), [0, 0, 0, 16, 16, 3]);
}

/** The side a block hangs on: the expected one, unless only the other one has a wall. @param {Side} expected @param {Near} near */
function wallSide(expected, near) {
  const solid = (/** @type {Side} */ side) => isSolid(near(STEP[side][0], 0, STEP[side][1]));
  return !solid(expected) && solid(opposite(expected)) ? opposite(expected) : expected;
}

/** Things fixed to a surface: `boxes` are for one on the floor, or for one on a wall to the north. */
function fixed(block, near, floor, wall) {
  const facing = facingOf(block);
  if (facing === "up") return floor;
  if (facing === "down") return upsideDown(...floor);
  return toward(wallSide(opposite(sideOf(block)), near), ...wall);
}

/** @type {Look} */
const RAIL = { isFlat: true }, TORCH = { side: [7, 6, 9, 16], end: [7, 6, 9, 8] }, CHAIN = { texture: "chain1", side: [0, 0, 2, 16], end: [0, 0, 2, 2] };

const POWER = /^(un)?(lit_)?redstone_torch$|^unlit_redstone_torch$|^redstone_block$|comparator$|^lever$|button$|pressure_plate$|^detector_rail$|^daylight_detector|^target$|^trapped_chest$|^tripwire_hook$|^lectern$|sculk_sensor$|lightning_rod$|^jukebox$/;
/** The sides redstone dust runs to. It isn't saved with the block, so it is worked out from what is around it, as the game does. @param {Near} near @returns {{ side: Side, climbs: boolean }[]} */
export function dustSides(near) {
  const isDust = (/** @type {BlockData | undefined} */ b) => b?.id === "minecraft:redstone_wire";
  return SIDES.flatMap((side) => {
    const [dx, dz] = STEP[side], other = near(dx, 0, dz);
    if (isSolid(other) && isDust(near(dx, 1, dz)) && !isSolid(near(0, 1, 0))) return [{ side, climbs: true }];
    const name = other ? nameOf(other.id) : "";
    const faces = other ? facingOf(other) : "";
    const joins = isDust(other) || POWER.test(name) || (!isSolid(other) && isDust(near(dx, -1, dz)))
      || (/repeater$/.test(name) && (faces === side || faces === opposite(side)))
      || (name === "observer" && faces === side); // its signal comes out of the back
    return joins ? [{ side, climbs: false }] : [];
  });
}

/** @param {BlockData} block @param {Near} near */
function dustBoxes(block, near) {
  const tint = [140 + 7 * Number(block.states.redstone_signal ?? 0), 14, 8];
  const found = dustSides(near), sides = found.map(({ side }) => side);
  const line = (/** @type {number} */ turns) => ({ texture: "redstone_dust_line", tint, turns, isFlat: true });
  const cross = { texture: "redstone_dust_cross", tint, isFlat: true };
  const climbing = found.filter(({ climbs }) => climbs).flatMap(({ side }) => toward(side, ...dressed(line(1), [4, 0, 0, 12, 16, 0.5])));
  const [first, second = first] = sides;
  if (sides.length && sides.length < 3 && (second === first || second === opposite(first))) {
    return [...(/east|west/.test(first) ? dressed(line(0), [0, 0, 4, 16, 0.5, 12]) : dressed(line(1), [4, 0, 0, 12, 0.5, 16])), ...climbing];
  }
  const arms = sides.length ? sides : SIDES;
  return [...dressed(cross, [4, 0, 4, 12, 0.5, 12]), ...arms.flatMap((side) => toward(side, ...dressed(cross, [4, 0, 0, 12, 0.5, 4]))), ...climbing];
}

const axisOf = (facing) => (/up|down/.test(facing) ? "y" : /east|west/.test(facing) ? "x" : "z");
const WALL = /_wall$/, PANE = /glass_pane$|bars$/, GATE = /fence_gate$/, FENCE = /fence$/;

/** The first rule that fits a block's name decides its shape. @type {[RegExp, (block: BlockData, near: Near, name: string) => Box[]][]} */
const RULES = [
  [/^(air|cave_air|void_air|structure_void|light_block.*|barrier|moving_?block|.*arm_?collision|end_portal|end_gateway|info_update2?)$/i, () => []],
  [/^(flowing_)?(water|lava)$|^bubble_column$/, () => plate(14)],
  [/double_.*slab\d?$/, () => [FULL]],
  [/slab\d?$/, ({ states }) => (states["minecraft:vertical_half"] === "top" || states.top_slot_bit ? [[0, 8, 0, 16, 16, 16]] : plate(8))],
  [/stairs$/, stairBoxes],
  [/trapdoor$/, ({ states }) => {
    if (states.open_bit) return toward(opposite(STAIRS[Number(states.direction ?? 0)] ?? "east"), [0, 0, 0, 16, 16, 3]);
    return states.upside_down_bit ? upsideDown(...plate(3)) : plate(3);
  }],
  [/door$/, doorBoxes],
  [GATE, (block) => toward(sideOf(block), [0, 5, 7, 2, 16, 9], [14, 5, 7, 16, 16, 9], ...(block.states.open_bit
    ? [[0, 6, 1, 2, 9, 7], [0, 12, 1, 2, 15, 7], [14, 6, 1, 16, 9, 7], [14, 12, 1, 16, 15, 7]]
    : [[2, 6, 7, 14, 9, 9], [2, 12, 7, 14, 15, 9], [6, 9, 7, 10, 12, 9]]))],
  [FENCE, (block, near, name) => joined([[6, 0, 6, 10, 16, 10]], [[7, 6, 0, 9, 9, 6], [7, 12, 0, 9, 15, 6]],
    reach(block, near, (other) => GATE.test(other) || (FENCE.test(other) && /nether_brick/.test(other) === /nether_brick/.test(name))))],
  [WALL, (block, near) => {
    const sides = reach(block, near, (other) => WALL.test(other) || PANE.test(other) || GATE.test(other));
    const hasPost = block.states.wall_post_bit === undefined || !!block.states.wall_post_bit || !sides.length;
    return [
      ...(hasPost ? [[4, 0, 4, 12, 16, 12]] : []),
      ...sides.flatMap((side) => toward(side, [5, 0, 0, 11, block.states[`wall_connection_type_${side}`] === "tall" ? 16 : 14, hasPost ? 4 : 8])),
    ];
  }],
  [PANE, (block, near) => joined([THIN], [[7, 0, 0, 9, 16, 7]], reach(block, near, (other) => WALL.test(other) || PANE.test(other)))],
  [/^snow_layer$/, ({ states }) => plate(2 * (Math.min(Number(states.height ?? 0), 7) + 1))],
  [/rail$/, ({ states }) => {
    const climbs = { 2: "east", 3: "west", 4: "north", 5: "south" }[Number(states.rail_direction ?? 0)];
    if (climbs) return toward(/** @type {Side} */ (climbs), ...dressed({ ...RAIL, turns: /east|west/.test(climbs) ? 1 : 0 }, [0, 0, 12, 16, 1, 16], [0, 4, 8, 16, 5, 12], [0, 8, 4, 16, 9, 8], [0, 12, 0, 16, 13, 4]));
    const bends = { 6: "east", 7: "south", 8: "west", 9: "north" }[Number(states.rail_direction ?? 0)];
    if (bends) return toward(/** @type {Side} */ (bends), ...dressed({ texture: "rail_normal_turned", isFlat: true, turns: (SIDES.indexOf(/** @type {Side} */ (bends)) + 3) % 4 }, [2, 0, 2, 14, 1, 14], [2, 0, 0, 14, 1, 2], [14, 0, 2, 16, 1, 14])); // joins this side and the next one clockwise
    return Number(states.rail_direction ?? 0) === 1 ? dressed({ ...RAIL, turns: 1 }, [0, 0, 1, 16, 1, 15]) : dressed(RAIL, [1, 0, 0, 15, 1, 16]);
  }],
  [/carpet$/, () => plate(1)],
  [/petals$|^wildflowers$|^leaf_litter$|^sculk_vein$|^glow_lichen$|^resin_clump$|^frog_spawn$/, () => dressed({ isFlat: true }, ...plate(1))],
  [/^redstone_wire$/, dustBoxes],
  [/^waterlily$/, () => dressed({ isFlat: true }, ...plate(1))],
  [/pressure_plate$/, () => plate(1, 1)],
  [/repeater$|comparator$/, (block, _, name) => {
    // The two small torches, for one that sends its signal north.
    const look = { texture: `redstone_torch_${/^powered/.test(name) ? "on" : "off"}`, side: [7, 6, 9, 11], end: [7, 6, 9, 8] };
    const far = 6 + 2 * Number(block.states.repeater_delay ?? 0);
    return [...plate(2), ...toward(opposite(sideOf(block)), ...dressed(look, ...(name.endsWith("repeater")
      ? [[7, 2, 2, 9, 7, 4], [7, 2, far, 9, 7, far + 2]]
      : [[7, 2, 2, 9, 4, 4], [4, 2, 11, 6, 7, 13], [10, 2, 11, 12, 7, 13]])))];
  }],
  [/^trip_?wire$/i, () => [[0, 1, 7.5, 16, 2, 8.5], [7.5, 1, 0, 8.5, 2, 16]]],
  [/torch$/, (block, near) => {
    const facing = facingOf(block);
    if (!SIDES.includes(/** @type {any} */ (facing))) return dressed(TORCH, [7, 0, 7, 9, 10, 9]);
    return toward(wallSide(/** @type {Side} */ (facing), near), ...dressed({ ...TORCH, side: [7, 12, 9, 16] }, [7, 3, 0, 9, 7, 2]), ...dressed({ ...TORCH, side: [7, 6, 9, 14] }, [7, 5, 2, 9, 13, 4]));
  }],
  [/lantern$/, ({ states }, _, name) => (/^sea_?lantern$/i.test(name) ? [FULL]
    : [[states.hanging ? 1 : 0, { side: [0, 2, 6, 9], end: [0, 9, 6, 15] }, [5, 0, 5, 11, 7, 11]], [states.hanging ? 1 : 0, { side: [1, 0, 5, 2], end: [1, 10, 5, 14] }, [6, 7, 6, 10, 9, 10]],
      ...(states.hanging ? [[0, CHAIN, [7.5, 10, 7.5, 8.5, 16, 8.5]]] : [])].flatMap(([up, look, [a, b, c, d, e, f]]) => dressed(look, [a, b + up, c, d, e + up, f])))],
  [/chain$/, ({ states }) => dressed(CHAIN, ...along(String(states.pillar_axis ?? "y"), [7, 0, 7, 9, 16, 9]))],
  [/(end|lightning)_rod$/, (block) => dressed({ side: [0, 0, 2, 16], end: [0, 0, 2, 2] }, ...along(axisOf(facingOf(block)), THIN))],
  [/candle_cake$|^cake$/, ({ states }, _, name) => [[1 + 2 * Number(states.bite_counter ?? 0), 0, 1, 15, 8, 15], ...(name === "cake" ? [] : [[7, 8, 7, 9, 14, 9]])]],
  [/candle$/, ({ states }) => [[7, 0, 7, 9, 6, 9], [10, 0, 8, 12, 5, 10], [4, 0, 6, 6, 5, 8], [8, 0, 10, 10, 3, 12]].slice(0, Number(states.candles ?? 0) + 1)],
  [/^(ender_|trapped_|.*copper_)?chest$/, (block) => toward(sideOf(block), [1, 0, 1, 15, 14, 15], [7, 7, 0, 9, 11, 1])],
  [/(^|_)bed$/, ({ states }) => dressed({ texture: `wool_colored_${states.slib_color ?? "red"}` }, [0, 3, 0, 16, 9, 16])],
  [/button$/, (block, near) => fixed(block, near, [[5, 0, 6, 11, 2, 10]], [[5, 6, 0, 11, 10, 2]])],
  [/^lever$/, ({ states }, near) => {
    const way = String(states.lever_direction ?? "up_north_south");
    const [foot, stick] = [{ texture: "cobblestone" }, { side: [7, 6, 9, 14], end: [7, 6, 9, 8] }];
    const floor = [...dressed(foot, [5, 0, 4, 11, 3, 12]), ...dressed(stick, [7, 3, 7, 9, 11, 9])];
    if (/^(up|down)/.test(way)) return toward(/east/.test(way) ? "east" : "north", ...(way.startsWith("up") ? floor : upsideDown(...floor)));
    return toward(wallSide(opposite(/** @type {Side} */ (way)), near), ...dressed(foot, [5, 4, 0, 11, 12, 3]), ...dressed(stick, [7, 7, 3, 9, 9, 11]));
  }],
  [/hanging_sign$/, (block) => toward(axisOf(sideOf(block)) === "x" ? "east" : "north", [1, 0, 7, 15, 10, 9], [3, 10, 7.5, 4, 16, 8.5], [12, 10, 7.5, 13, 16, 8.5])],
  [/wall_sign$/, (block, near) => fixed(block, near, [], [[0, 4, 0, 16, 12, 2]])],
  [/standing_sign$/, ({ states }) => toward(Math.round(Number(states.ground_sign_direction ?? 0) / 4) % 2 ? "east" : "north", [7, 0, 7, 9, 9, 9], [0, 9, 7, 16, 16, 9])],
  [/wall_banner$/, (block, near) => fixed(block, near, [], [[1, 0, 0, 15, 13, 1], [1, 13, 0, 15, 15, 2]])],
  [/standing_banner$/, () => [THIN]],
  [/(^|_)(skull|head)$/, (block, near) => fixed(block, near, plate(8, 4), [[4, 4, 0, 12, 12, 8]])],
  [/frame$/, (block, near, name) => (name === "end_portal_frame" ? plate(13) : fixed(block, near, plate(1, 2), [[2, 2, 0, 14, 14, 1]]))],
  [/^ladder$/, (block, near) => toward(wallSide(opposite(sideOf(block)), near), ...dressed({ isFlat: true }, [0, 0, 0, 16, 16, 1]))],
  [/^vine$/, ({ states }) => {
    const sides = COMPASS.filter((_, i) => Number(states.vine_direction_bits ?? 0) & (1 << i));
    return sides.length ? sides.flatMap((side) => toward(side, ...dressed({ isFlat: true }, [0, 0, 0, 16, 16, 1]))) : upsideDown(...dressed({ isFlat: true }, ...plate(1)));
  }],
  [/_shelf$/, (block) => toward(opposite(sideOf(block)), [0, 0, 0, 16, 16, 5])],
  [/anvil$/, (block) => toward(sideOf(block), [2, 0, 2, 14, 4, 14], [5, 4, 4, 11, 10, 12], [3, 10, 0, 13, 16, 16])],
  [/^hopper$/, (block) => [[0, 10, 0, 16, 16, 16], [4, 4, 4, 12, 10, 12], ...(SIDES.includes(/** @type {any} */ (facingOf(block))) ? toward(sideOf(block), [6, 4, 0, 10, 8, 4]) : [[6, 0, 6, 10, 4, 10]])]],
  [/cauldron$|^composter$/, () => [[0, 0, 0, 16, 3, 16], ...SIDES.flatMap((side) => toward(side, [0, 3, 0, side === "north" || side === "south" ? 16 : 14, 16, 2]))]],
  [/^enchanting_table$/, () => plate(12)],
  [/^daylight_detector/, () => plate(6)],
  [/^stonecutter/, () => [...plate(9), [1, 9, 7.5, 15, 16, 8.5]]],
  [/campfire$/, () => dressed({ texture: "campfire_log", side: [0, 0, 16, 4], end: [0, 0, 16, 4] }, [1, 0, 0, 5, 4, 16], [11, 0, 0, 15, 4, 16], [0, 3, 1, 16, 7, 5], [0, 3, 11, 16, 7, 15])],
  [/^lectern$/, (block) => [...plate(2), [4, 2, 4, 12, 12, 12], ...toward(sideOf(block), [0, 11, 1, 16, 13, 6], [0, 13, 6, 16, 15, 11], [0, 15, 11, 16, 17, 15]).map((b) => b.map((v) => Math.min(v, 16)))]],
  [/^brewing_stand$/, () => [...plate(2, 1), [7, 2, 7, 9, 14, 9]]],
  [/^grindstone$/, (block) => toward(sideOf(block), [4, 4, 2, 12, 16, 14], [2, 0, 6, 4, 13, 10], [12, 0, 6, 14, 13, 10])],
  [/^bell$/, () => [[5, 4, 5, 11, 11, 11], [4, 3, 4, 12, 5, 12], [7, 11, 7, 9, 15, 9]]],
  [/^(farmland|grass_path|dirt_path)$/, () => plate(15)],
  [/sculk_(sensor|shrieker)$/, () => plate(8)],
  [/^cactus$/, () => plate(16, 1)],
  [/^bamboo$/, () => [[6.5, 0, 6.5, 9.5, 16, 9.5]]],
  [/^scaffolding$/, () => [[0, 14, 0, 16, 16, 16], [0, 0, 0, 2, 14, 2], [14, 0, 0, 16, 14, 2], [0, 0, 14, 2, 14, 16], [14, 0, 14, 16, 14, 16]]],
  [/azalea$/, () => [[0, 5, 0, 16, 16, 16], [7, 0, 7, 9, 5, 9]]],
  [/^(pointed_dripstone|sulfur_spike)$/, () => [[5, 0, 5, 11, 16, 11]]],
  [/amethyst_(bud|cluster)$/, (block, near) => fixed(block, near, [[4, 0, 4, 12, 7, 12]], [[4, 4, 0, 12, 12, 7]])],
  [/^big_dripleaf$/, ({ states }) => (states.big_dripleaf_head === 0 ? [] : [[0, 11, 0, 16, 15, 16]]).concat([[7, 0, 7, 9, 11, 9]])],
  [/^flower_pot$/, () => [[5, 0, 5, 11, 6, 11]]],
  [/^decorated_pot$/, () => [[1, 0, 1, 15, 16, 15]]],
  [/^(turtle_egg|sea_pickle)$/, () => [[3, 0, 3, 8, 6, 8], [9, 0, 8, 13, 5, 12]]],
  [/^(heavy_core|conduit)$/, () => plate(8, 4)],
  [/^(dragon_egg|sniffer_egg|chorus_plant|chorus_flower)$/, () => plate(16, 2)],
  [/statue$/, () => [[4, 0, 4, 12, 14, 12]]],
  [/^tripwire_hook$/, ({ states }, near) => toward(wallSide(opposite(COMPASS[Number(states.direction ?? 0)] ?? "south"), near), [6, 1, 0, 10, 9, 1], [7, 5, 1, 9, 7, 6])],
  [/^cocoa$/, ({ states }, near) => toward(wallSide(COMPASS[Number(states.direction ?? 0)] ?? "south", near), [5, 4, 1, 11, 12, 7])],
  [/wall_fan$|fan_hang\d?$/, () => plate(3, 1)],
  [/coral(_fan(_dead)?)?$/, () => cross(12, 14)],
  [/^(portal)$/, ({ states }) => (states.portal_axis === "z" ? [[6, 0, 0, 10, 16, 16]] : [[0, 0, 6, 16, 16, 10]])],
  [/^(short_grass|tallgrass|fern|deadbush|seagrass|kelp|web|reeds|nether_sprouts|.*_dry_grass|hanging_roots|spore_blossom|fire|soul_fire|cave_vines.*|weeping_vines|twisting_vines|pale_hanging_moss|small_dripleaf_block|.*_roots|mangrove_propagule)$/,
    (_, __, name) => (name === "muddy_mangrove_roots" || name === "mangrove_roots" ? [FULL] : cross(14, 14))],
  [/^(double_plant|sunflower|lilac|rose_bush|peony|tall_grass|large_fern|pitcher_plant)$/, () => cross(16, 14)],
  [/^(wheat|carrots|potatoes|beetroot|nether_wart|melon_stem|pumpkin_stem|torchflower_crop|pitcher_crop)$/, ({ states }) => cross(4 + Math.round((Number(states.growth ?? states.age ?? 7) / 7) * 10), 16)],
  [/sapling$|_propagule$|bush$|eyeblossom$|flower$|tulip$|orchid$|dandelion$|^(poppy|allium|azure_bluet|oxeye_daisy|lily_of_the_valley|wither_rose|(red|brown)_mushroom|(crimson|warped)_fungus)$/, () => cross(11)],
];

const CLEAR = /glass|^(frosted_)?ice$|^slime$|^honey_block$|^(flowing_)?water$|^bubble_column$|^portal$|leaves/;
const isFullBox = (b) => b.every((v, i) => v === FULL[i]);
const FACING = ["minecraft:cardinal_direction", "minecraft:facing_direction", "facing_direction", "direction"];
/** Drawn as two flat pictures that cross. */
const PLANTS = new Set(RULES.slice(-4).map(([, rule]) => rule));
const ruleFor = new Map();

/** How to draw a block. Kinds of blocks we don't know are a full box. @param {BlockData} block @param {Near} [near] @returns {Shape} */
export function shapeOf(block, near = () => undefined) {
  const name = nameOf(block.id);
  if (!ruleFor.has(name)) ruleFor.set(name, RULES.find(([pattern]) => pattern.test(name))?.[1]);
  const rule = ruleFor.get(name);
  const boxes = rule ? rule(block, near, name) : [FULL];
  // Pistons save the opposite of the side they point to, unless that is up or down.
  let facing = FACING.some((key) => key in block.states) ? facingOf(block) : "";
  if (/piston$/.test(name) && SIDES.includes(/** @type {any} */ (facing))) facing = opposite(/** @type {Side} */ (facing));
  return { boxes, isClear: CLEAR.test(name), isPlant: !!rule && PLANTS.has(rule) && boxes[0] !== FULL, facing };
}

/** Whether a block fills its whole space and can't be seen through. @param {BlockData | undefined} block */
export function isSolid(block) {
  if (!block) return false;
  const name = nameOf(block.id);
  if (/stairs$|fence|_wall$|glass_pane$|bars$/.test(name)) return false; // these ask about their neighbors, and are never full
  const { boxes, isClear } = shapeOf(block);
  return !isClear && boxes.length === 1 && isFullBox(boxes[0]);
}

/** Blocks whose shape depends on what is around them. The app sends their neighbors along: see Near.swift. @param {string} id */
export const needsNear = (id) => /(fence|_wall|pane|bars|stairs|_door|torch|button|ladder|_sign|banner|skull|head|frame|redstone_wire|lever|tripwire_hook|cocoa|amethyst_cluster|amethyst_bud)$/.test(id);
