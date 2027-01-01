// The little fella: one of the workers from crew.mjs, as a creature of its own.
import { strToU8 } from "fflate";
import { LEGS, worker } from "./crew.mjs";

const json = (value) => strToU8(JSON.stringify(value));
const KINDS = /** @type {const} */ (["body", "glow"]);
const SCALE = 0.9;
const DUST = 3;

/** Minecraft's own cushion, in the game's colors, so it follows the player's texture packs. This is its size compared with the one players sit on. */
const CUSHION_SCALE = 0.6;
const CUSHION_COLORS = "white light_gray gray black brown red orange yellow lime green cyan light_blue blue purple magenta pink".split(" ");
const LANDS = 0.95; // seconds after a tap: the cushion pops up, the little fella does a trick, and then it lands
/** How it turns in the air, chosen anew every time it sits down or gets up. Only the last one isn't for sitting down. */
const TRICKS = { spin: 0, doubleSpin: 1, somersault: 2, cartwheel: 3, wiggle: 4 };

const sin = (speed, phase = 0) => `math.sin(q.life_time * ${speed} + ${phase})`;
const follow = (name, goal, speed = 5) => `v.${name} = v.${name} + (${goal} - v.${name}) * math.min(1, q.delta_time * ${speed});`;

/** Worked out once a frame, so that nothing starts or stops suddenly. */
const THINKING = [
  follow("size", "(q.property('slib:away') ? 0 : 1)", 5), // grows when it appears, and shrinks when it goes to build
  // Notices when it sits down or gets up, and picks a trick.
  "v.sits = q.is_sitting ? 1 : 0;",
  "v.changed = v.sits != v.sat;",
  "v.sat = v.sits;",
  `v.trick = v.changed ? math.random_integer(0, v.sits ? ${TRICKS.cartwheel} : ${TRICKS.wiggle}) : v.trick;`,
  `v.color = v.changed && v.sits ? math.random_integer(0, ${CUSHION_COLORS.length - 1}) : v.color;`,
  "v.since = v.changed ? 0 : v.since + q.delta_time;",
  `v.part = math.clamp((v.since - 0.1) / ${LANDS - 0.1}, 0, 1);`,
  "v.turned = v.part * v.part * (3 - 2 * v.part) * 360;", // starts and ends gently, and a full turn looks like none
  "v.joy = v.sits ? 0 : math.sin(180 * v.part);",
  // Pops up a little too large, and sinks in when it is sat on.
  `v.pop = v.sits ? 1 - math.exp(-7 * v.since) * math.cos(600 * v.since) : math.max(0, 1 - v.since * 6) * (v.since < 1 ? 1 : 0);`,
  `v.squash = v.sits && v.since > ${LANDS} ? math.exp(-5 * (v.since - ${LANDS})) * math.sin(700 * (v.since - ${LANDS})) : 0;`,
  follow("go", "math.clamp(q.modified_move_speed, 0, 1)"),
  follow("sit", "(v.sits && v.since > 0.65 ? 1 : 0)", 9),
  follow("cheer", "math.max(q.property('slib:cheer') ? 1 : 0, v.joy)"),
  "v.turn = math.mod(v.turn + q.delta_time * math.lerp(800, 90, v.sit), 360);", // the blades slow down when it sits
  // Twirls while it cheers, then turns back the short way.
  "v.party = q.property('slib:cheer') ? math.mod(v.party + q.delta_time * 300, 360) : (v.party + ((v.party > 180 ? 360 : 0) - v.party) * math.min(1, q.delta_time * 5));",
];

/** Looks north, which is forward for a creature. */
const MOVES = {
  helper_trick: {
    position: [0, `math.sin(180 * v.part) * 7 + (v.trick == ${TRICKS.wiggle} ? math.abs(math.sin(540 * v.part)) * 3 : 0)`, 0],
    rotation: [`v.trick == ${TRICKS.somersault} ? v.turned : 0`, 0, `v.trick == ${TRICKS.cartwheel} ? v.turned : (v.trick == ${TRICKS.wiggle} ? 24 * math.sin(1080 * v.part) * (1 - v.part) : 0)`],
  },
  helper_cushion: {
    position: [0, `2.1 + ${sin(150)} * 0.4`, 0],
    scale: [0, 1, 2].map((k) => `${CUSHION_SCALE} * v.size * v.pop * (1 ${k === 1 ? "- 0.45" : "+ 0.15"} * v.squash)`),
  },
  helper: {
    position: [0, `1 + ${sin(150)} * math.lerp(1.3, 0.4, v.sit) + v.cheer * (1 - math.cos(q.life_time * 280)) * 3`, 0],
    rotation: [`v.go * 20 + ${sin(150, 60)} * 3 * (1 - v.sit)`, `v.party + (v.trick == ${TRICKS.spin} ? v.turned : (v.trick == ${TRICKS.doubleSpin} ? v.turned * 2 : 0))`, `${sin(95)} * 5 * (1 - v.sit)`],
    scale: [0, 1, 2].map((k) => `v.size * ${SCALE} * (1 ${k === 1 ? "+" : "-"} 0.03 * ${sin(300)})`),
  },
  helper_head: { rotation: [`math.clamp(q.target_x_rotation, -40, 40) - v.go * 14 + ${sin(110)} * 3`, "math.clamp(q.target_y_rotation, -60, 60)", `${sin(85, 40)} * 6`] },
  helper_spin: { rotation: [0, "v.turn", 0] },
  ...Object.fromEntries(LEGS.map(([leg, side]) => [`helper_${leg}`, {
    rotation: [`math.lerp(8 + v.go * 26 + ${sin(190, side * 90)} * 16, -78 + ${sin(60, side * 90)} * 6, v.sit)`, 0, `${side} * math.lerp(-4, -14, v.sit)`],
  }])),
  helper_left: { rotation: [`v.go * 26 + ${sin(120)} * 9 - v.cheer * 20 - v.sit * 30`, 0, `34 + ${sin(150, -40)} * 10 - v.sit * 18 + v.cheer * (85 + 15 * ${sin(560)})`] },
  helper_right: { rotation: [`-15 + v.go * 10 - v.sit * 25 - v.cheer * (130 + 15 * ${sin(320)})`, 0, `-26 + ${sin(150, -40)} * 8 + v.sit * 12`] },
  ...Object.fromEntries(Array.from({ length: DUST }, (_, k) => {
    const age = `math.mod(q.life_time * 0.7 + ${Math.round((k / DUST) * 100) / 100}, 1)`;
    return [`helper_dust${k}`, { position: [`${sin(160, k * 120)} * 2.5`, `-7 * ${age}`, `(2 + v.go * 8) * ${age}`], scale: `1.2 * math.sin(180 * ${age}) * (1 - v.sit)` }];
  })),
};

/** Everything the game needs to show it. */
export function helperResourceFiles() {
  const about = (/** @type {string} */ kind, /** @type {number} */ height) => ({
    identifier: `geometry.slib.helper_${kind}`, texture_width: 64, texture_height: height, visible_bounds_width: 3, visible_bounds_height: 4, visible_bounds_offset: [0, 1, 0],
  });
  const model = worker("helper", "helper_trick", [0, 0, 0]);
  const look = {
    materials: { body: "entity", glow: "slib_glow" },
    textures: { default: "textures/slib/worker", ...Object.fromEntries(CUSHION_COLORS.map((color) => [color, `textures/entity/cushion/${color}_cushion`])) },
    geometry: Object.fromEntries([...KINDS, "cushion"].map((kind) => [kind, `geometry.slib.helper_${kind}`])),
    animations: { moves: "animation.slib.helper", states: "controller.animation.slib.helper" },
    sound_effects: { place: "entity.cushion.place", sit: "entity.cushion.sit", get_up: "entity.cushion.get_up", happy: "mob.slib_helper.happy" },
    particle_effects: { cushion: "slib:cushion", poof: "slib:poof" },
    scripts: { initialize: [...["size", "go", "sit", "cheer", "turn", "party", "sits", "sat", "trick", "color", "pop", "squash", "joy", "part", "turned"].map((name) => `v.${name} = 0;`), "v.since = 9;"], pre_animation: THINKING, animate: ["moves", "states"] },
    render_controllers: ["cushion", ...KINDS].map((kind) => `controller.render.slib.helper_${kind}`),
  };
  return {
    "models/entity/slib_helper.geo.json": json({ format_version: "1.12.0", "minecraft:geometry": [
      ...KINDS.map((kind) => ({
        description: about(kind, 32),
        // Tricks turn around its middle.
        bones: [{ name: "root", pivot: [0, 0, 0], locators: { cushion: [0, 2, -0.9] } }, { name: "helper_trick", parent: "root", pivot: [0, 8, 0] }, ...model[kind]],
      })),
      { description: about("cushion", 64), bones: [
        { name: "root", pivot: [0, 0, 0] },
        { name: "helper_cushion", parent: "root", pivot: [0, 0, -0.9], cubes: [{ origin: [-8, 0, -8.9], size: [16, 4, 16], uv: [0, 0] }] },
      ] },
    ] }),
    "animations/slib_helper.animation.json": json({ format_version: "1.8.0", animations: { "animation.slib.helper": { loop: true, bones: MOVES } } }),
    // Sounds and sparks that go with sitting down and getting up.
    "animation_controllers/slib_helper.animation_controllers.json": json({ format_version: "1.10.0", animation_controllers: { "controller.animation.slib.helper": {
      initial_state: "calm",
      states: {
        calm: { transitions: [{ sitting: "q.is_sitting" }] },
        sitting: { sound_effects: [{ effect: "place" }], particle_effects: [{ effect: "poof", locator: "cushion" }], transitions: [{ up: "!q.is_sitting" }, { landed: `v.since > ${LANDS}` }] },
        landed: { sound_effects: [{ effect: "sit" }], particle_effects: [{ effect: "cushion", locator: "cushion" }], transitions: [{ up: "!q.is_sitting" }] },
        up: { sound_effects: [{ effect: "get_up" }, { effect: "happy" }], particle_effects: [{ effect: "poof", locator: "cushion" }], transitions: [{ sitting: "q.is_sitting" }] },
      },
    } } }),
    "render_controllers/slib_helper.json": json({ format_version: "1.8.0", render_controllers: {
      ...Object.fromEntries(KINDS.map((kind) => [`controller.render.slib.helper_${kind}`, {
        geometry: `Geometry.${kind}`, materials: [{ "*": `Material.${kind}` }], textures: ["Texture.default"], part_visibility: [{ "*": "v.size > 0.05" }], ignore_lighting: true,
      }])),
      "controller.render.slib.helper_cushion": {
        arrays: { textures: { "Array.cushions": CUSHION_COLORS.map((color) => `Texture.${color}`) } },
        geometry: "Geometry.cushion", materials: [{ "*": "Material.body" }], textures: ["Array.cushions[v.color]"], part_visibility: [{ "*": "v.size > 0.05" }],
      },
    } }),
    "entity/slib_helper.entity.json": json({ format_version: "1.10.0", "minecraft:client_entity": { description: {
      identifier: "slib:helper",
      ...look,
      spawn_egg: { texture: "slib_helper_egg", texture_index: 0 },
    } } }),
    // The same one, while it builds with the Free Camera.
    "entity/slib_builder.entity.json": json({ format_version: "1.10.0", "minecraft:client_entity": { description: { identifier: "slib:builder", ...look } } }),
    "sounds.json": json({ entity_sounds: { entities: { "slib:helper": { volume: 1, pitch: [0.92, 1.12], events: { ambient: "mob.slib_helper.idle" } } } } }),
  };
}
