// Block rules with no Minecraft imports, so they can be tested outside the game.

/** @typedef {Record<string, string | number | boolean>} States */
/** @typedef {{ x: number, y: number, z: number }} Vec */
/** @typedef {{ id: string, states: States }} BlockData */
/** @typedef {BlockData & { pos: Vec }} Cell */
/** @typedef {{ cells: Cell[], count: number, attached: boolean }} Unit One thing the player places: usually one block, two for doors and tall plants. */

export const EMPTY = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air", "minecraft:structure_void"]);

// Blocks that change type by themselves, mapped to the type a player places.
/** @type {Record<string, string>} */
const PLACED_AS = {
  "minecraft:lit_furnace": "minecraft:furnace",
  "minecraft:lit_blast_furnace": "minecraft:blast_furnace",
  "minecraft:lit_smoker": "minecraft:smoker",
  "minecraft:lit_redstone_lamp": "minecraft:redstone_lamp",
  "minecraft:lit_redstone_ore": "minecraft:redstone_ore",
  "minecraft:lit_deepslate_redstone_ore": "minecraft:deepslate_redstone_ore",
  "minecraft:powered_repeater": "minecraft:unpowered_repeater",
  "minecraft:powered_comparator": "minecraft:unpowered_comparator",
  "minecraft:unlit_redstone_torch": "minecraft:redstone_torch",
  "minecraft:daylight_detector_inverted": "minecraft:daylight_detector",
};

/** @type {Record<string, string>} */
const ITEMS = {
  "minecraft:redstone_wire": "minecraft:redstone",
  "minecraft:unpowered_repeater": "minecraft:repeater",
  "minecraft:unpowered_comparator": "minecraft:comparator",
  "minecraft:trip_wire": "minecraft:string",
  "minecraft:wheat": "minecraft:wheat_seeds",
  "minecraft:beetroot": "minecraft:beetroot_seeds",
  "minecraft:carrots": "minecraft:carrot",
  "minecraft:potatoes": "minecraft:potato",
  "minecraft:melon_stem": "minecraft:melon_seeds",
  "minecraft:pumpkin_stem": "minecraft:pumpkin_seeds",
  "minecraft:torchflower_crop": "minecraft:torchflower_seeds",
  "minecraft:sweet_berry_bush": "minecraft:sweet_berries",
  "minecraft:cocoa": "minecraft:cocoa_beans",
  "minecraft:bamboo_sapling": "minecraft:bamboo",
  "minecraft:standing_sign": "minecraft:oak_sign",
  "minecraft:wall_sign": "minecraft:oak_sign",
  "minecraft:darkoak_standing_sign": "minecraft:dark_oak_sign",
  "minecraft:darkoak_wall_sign": "minecraft:dark_oak_sign",
};

// Left to the player: placing these would lose their color or contents, or give something away for free.
const BY_HAND =
  /water$|lava$|:fire$|soul_fire$|portal|gateway|moving_block|piston_arm|bubble_column|[:_]bed$|banner|shulker_box|farmland|grass_path|dirt_path|flower_pot|decorated_pot|candle_cake|turtle_egg|frog_spawn|:kelp$|cave_vines|weeping_vines|hanging_moss|pointed_dripstone|powder_snow|mob_spawner|trial_spawner|vault|structure_block|jigsaw|command_block|barrier|light_block|:bedrock$|infested|:frame$|glow_frame|sculk_vein|glow_lichen|resin_clump|coral_wall_fan|pitcher_crop|chorus_plant|bamboo$/;

const CROPS = /:(wheat|beetroot|carrots|potatoes|melon_stem|pumpkin_stem|torchflower_crop|sweet_berry_bush|cocoa)$/;

// Progress that would be free if copied, so these are always placed empty.
const RESET = ["composter_fill_level", "respawn_anchor_charge", "honey_level", "books_stored", "bite_counter"];

// States the game or the player changes after placing. They never count as mistakes.
export const CHANGES_ALONE =
  /^(open_bit|powered_bit|redstone_signal|button_pressed_bit|output_lit_bit|output_subtract_bit|repeater_delay|toggle_bit|triggered_bit|occupied_bit|in_wall_bit|attached_bit|disarmed_bit|suspended_bit|age|age_bit|update_bit|persistent_bit|extinguished|lit|crafting|rail_data_bit|moisturized_amount|kelp_age|covered_bit|fill_level|wall_post_bit|minecraft:corner|no_drop_bit|brewing_stand_slot_\w_bit|rehydration_level)$|connection/;

// Fragile blocks go last, once what they hang on or stand on exists.
const ATTACHED =
  /torch|lantern|button|lever|rail|carpet|ladder|vine|sign$|_door$|repeater|comparator|redstone_wire|trip_?wire|pressure_plate|sapling|flower|tulip|dandelion|poppy|orchid|allium|bluet|daisy|lily|rose|peony|lilac|fern|grass$|bush|mushroom$|roots|sprouts|fungus|petals|litter|wheat|carrots|potatoes|beetroot|stem$|cocoa|wart$|candle|bell$|chain$|coral|pickle|dripleaf|azalea|snow_layer|cactus|reeds|propagule|_head$|_skull$|amethyst_(bud|cluster)|dripstone|scaffolding/;
const NOT_ATTACHED = /block$|(crimson|warped|mushroom)_stem$|redstone_lamp|grass_block/;

/**
 * The game lists some states twice: under their name of today and under an old one, like `facing_direction` for a furnace.
 * When both are given and they differ, the old one wins, so only the new one is kept.
 * @param {States} states @returns {States}
 */
export function withoutOldNames(states) {
  const next = { ...states };
  if (["minecraft:cardinal_direction", "minecraft:facing_direction", "minecraft:block_face"].some((name) => name in next)) {
    delete next.facing_direction;
    delete next.direction;
  }
  if ("minecraft:vertical_half" in next) delete next.top_slot_bit;
  return next;
}

/** @param {string} id */
export const placedAs = (id) => PLACED_AS[id] ?? id;

/** What a player would place to get this block. @param {string} rawId @param {States} rawStates @returns {BlockData} */
export function normalize(rawId, rawStates) {
  const id = placedAs(rawId);
  const states = withoutOldNames(rawStates);
  for (const key of RESET) if (key in states) states[key] = 0;
  if (CROPS.test(id)) {
    if ("growth" in states) states.growth = 0;
    if ("age" in states) states.age = 0;
  }
  return { id, states };
}

/** @param {BlockData} block */
export const mustPlaceByHand = ({ id, states }) =>
  BY_HAND.test(id) || (id === "minecraft:cauldron" && Number(states.fill_level) > 0);

/** How many items one block costs. @param {BlockData} block */
export function itemCount({ id, states }) {
  if (/double_.*slab$/.test(id)) return 2;
  if ("candles" in states) return Number(states.candles) + 1;
  if ("cluster_count" in states) return Number(states.cluster_count) + 1;
  if (id === "minecraft:snow_layer") return Number(states.height) + 1;
  if (/petals$|wildflowers$|leaf_litter$/.test(id)) return Number(states.growth) + 1;
  return 1;
}

/** The item a block costs. `gameItem` is what Minecraft itself suggests. @param {string} id @param {string} [gameItem] */
export function itemFor(id, gameItem) {
  if (ITEMS[id]) return ITEMS[id];
  if (/double_.*slab$/.test(id)) return id.replace("double_", "");
  if (/_(standing|wall)_sign$/.test(id)) return id.replace(/_(standing|wall)_sign$/, "_sign");
  return gameItem ?? id;
}

/** @type {Record<string, string>} */
const TURN = { north: "east", east: "south", south: "west", west: "north" };
const OPPOSITE_PAIRS = [2, 3, 1, 0]; // east, west, south, north
/** @type {Record<string, (value: any, id: string) => any>} */
const TURN_STATE = {
  "minecraft:cardinal_direction": (v) => TURN[v] ?? v,
  "minecraft:facing_direction": (v) => TURN[v] ?? v,
  "minecraft:block_face": (v) => TURN[v] ?? v,
  torch_facing_direction: (v) => TURN[v] ?? v,
  facing_direction: (v) => [0, 1, 5, 4, 2, 3][v],
  pillar_axis: (v) => ({ x: "z", z: "x" })[/** @type {string} */ (v)] ?? v,
  weirdo_direction: (v) => OPPOSITE_PAIRS[v],
  direction: (v, id) => (id.endsWith("trapdoor") ? OPPOSITE_PAIRS[v] : (v + 1) % 4),
  ground_sign_direction: (v) => (v + 4) % 16,
  rail_direction: (v) => [1, 0, 5, 4, 2, 3, 7, 8, 9, 6][v],
  vine_direction_bits: (v) => ((v << 1) & 15) | (v >> 3),
  orientation: (v) => v.replace(/north|east|south|west/, (/** @type {string} */ d) => TURN[d]),
  lever_direction: (v) =>
    TURN[v] ??
    /** @type {Record<string, string>} */ ({
      down_east_west: "down_north_south",
      down_north_south: "down_east_west",
      up_east_west: "up_north_south",
      up_north_south: "up_east_west",
    })[v],
};
const SIDE = /(north|east|south|west)$/;

/** Turns a block clockwise. Returns undefined if this kind of block can't be turned. @param {BlockData} block @param {number} turns @returns {BlockData | undefined} */
export function turnBlock({ id, states }, turns) {
  let current = states;
  for (let i = 0; i < turns; i++) {
    /** @type {States} */
    const next = {};
    for (const [key, value] of Object.entries(current)) {
      const turn = TURN_STATE[key];
      if (turn) next[key] = turn(value, id);
      else if (/connection/.test(key)) next[key.replace(SIDE, (d) => TURN[d])] = value;
      else if (/direction|facing|axis|orientation|huge_mushroom_bits/.test(key)) return undefined;
      else next[key] = value;
    }
    current = next;
  }
  return { id, states: current };
}

/** @type {Record<string, string>} */
const FLIP = { east: "west", west: "east" };
const flipName = (/** @type {any} */ v) => FLIP[v] ?? v;
/** @type {Record<string, (value: any, id: string) => any>} */
const MIRROR_STATE = {
  // Doors store their direction a quarter turn away from where they face.
  "minecraft:cardinal_direction": (v, id) =>
    /_door$/.test(id) ? (/** @type {Record<string, string>} */ ({ north: "south", south: "north" })[v] ?? v) : flipName(v),
  "minecraft:facing_direction": flipName,
  "minecraft:block_face": flipName,
  torch_facing_direction: flipName,
  lever_direction: flipName,
  facing_direction: (v) => [0, 1, 2, 3, 5, 4][v],
  pillar_axis: (v) => v,
  weirdo_direction: (v) => [1, 0, 2, 3][v],
  direction: (v, id) => (id.endsWith("trapdoor") ? [1, 0, 2, 3] : [0, 3, 2, 1])[v],
  ground_sign_direction: (v) => (16 - v) % 16,
  rail_direction: (v) => [0, 1, 3, 2, 4, 5, 7, 6, 9, 8][v],
  vine_direction_bits: (v) => (v & 5) | ((v & 2) << 2) | ((v & 8) >> 2),
  orientation: (v) => v.replace(/east|west/, flipName),
  door_hinge_bit: (v) => (typeof v === "boolean" ? !v : 1 - v),
  "minecraft:corner": (v) =>
    v.replace(/left|right/, (/** @type {string} */ side) => (side === "left" ? "right" : "left")),
};

/** Mirrors a block, swapping east and west. Returns undefined if this kind of block can't be mirrored. @param {BlockData} block @returns {BlockData | undefined} */
export function mirrorBlock({ id, states }) {
  /** @type {States} */
  const next = {};
  for (const [key, value] of Object.entries(states)) {
    const mirror = MIRROR_STATE[key];
    if (mirror) next[key] = mirror(value, id);
    else if (/connection/.test(key)) next[key.replace(SIDE, flipName)] = value;
    else if (/direction|facing|axis|orientation|huge_mushroom_bits/.test(key)) return undefined;
    else next[key] = value;
  }
  return { id, states: next };
}

/** Compares a block in the world with the plan. @param {BlockData} want @param {BlockData} have @returns {"ok" | "missing" | "wrong" | "turned"} */
export function compare(want, have) {
  if (EMPTY.has(have.id)) return "missing";
  if (placedAs(have.id) !== want.id) return "wrong";
  for (const [key, value] of Object.entries(want.states)) {
    if (CHANGES_ALONE.test(key) || RESET.includes(key)) continue;
    if (key === "growth" && CROPS.test(want.id)) continue;
    if (have.states[key] !== value) return "turned";
  }
  return "ok";
}

/** @param {Vec} p */
const key = (p) => `${p.x},${p.y},${p.z}`;

/**
 * Groups cells into things a player places, in build order.
 * @param {Cell[]} cells
 * @returns {{ units: Unit[], byHand: Cell[] }}
 */
export function makeUnits(cells) {
  const at = new Map(cells.map((c) => [key(c.pos), c]));
  /** @param {Cell} c @param {number} dy @param {boolean} upper */
  const half = (c, dy, upper) => {
    const other = at.get(key({ ...c.pos, y: c.pos.y + dy }));
    return other?.id === c.id && !!other.states.upper_block_bit === upper ? other : undefined;
  };
  /** @type {Unit[]} */
  const units = [];
  /** @type {Cell[]} */
  const byHand = [];
  for (const cell of cells) {
    if (mustPlaceByHand(cell)) {
      byHand.push(cell);
      continue;
    }
    const attached = ATTACHED.test(cell.id) && !NOT_ATTACHED.test(cell.id);
    if ("upper_block_bit" in cell.states && !cell.id.endsWith("carpet")) {
      const isUpper = !!cell.states.upper_block_bit;
      const other = isUpper ? half(cell, -1, false) : half(cell, 1, true);
      if (!other) byHand.push(cell); // half a door
      else if (!isUpper) units.push({ cells: [cell, other], count: 1, attached });
      continue;
    }
    units.push({ cells: [cell], count: itemCount(cell), attached });
  }
  units.sort((a, b) => Number(a.attached) - Number(b.attached) || a.cells[0].pos.y - b.cells[0].pos.y);
  return { units, byHand };
}
