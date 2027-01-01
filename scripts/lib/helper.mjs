// The little fella: one of the workers from crew.mjs, as a creature of its own.
import { strToU8 } from "fflate";
import { LEGS, worker } from "./crew.mjs";

const json = (value) => strToU8(JSON.stringify(value));
const KINDS = /** @type {const} */ (["body", "glow"]);
const SCALE = 0.9;
const DUST = 3;

const sin = (speed, phase = 0) => `math.sin(q.life_time * ${speed} + ${phase})`;
const follow = (name, goal, speed = 5) => `v.${name} = v.${name} + (${goal} - v.${name}) * math.min(1, q.delta_time * ${speed});`;

/** What it sits on. It hangs in the air with a stream of sparks below it. */
const CUSHION = (() => {
  const box = (origin, size, top, side) => ({ origin, size, uv: Object.fromEntries(["north", "south", "east", "west", "up", "down"].map((face) => {
    const [x, y, w, h] = face === "up" || face === "down" ? top : side;
    return [face, { uv: [x, y], uv_size: [w, h] }];
  })) });
  const TOP = [0, 16, 16, 16], SIDE = [16, 16, 16, 4], GOLD = [48, 16, 4, 4];
  return [
    box([-4.6, 1, -5.5], [9.2, 1.5, 9.2], TOP, SIDE),
    box([-3.9, 0.6, -4.8], [7.8, 2.4, 7.8], TOP, SIDE),
    ...[-5, 4.1].flatMap((x) => [-5.9, 3.2].flatMap((z) => [box([x, 1.3, z], [0.9, 0.9, 0.9], GOLD, GOLD), box([x + 0.2, 0.1, z + 0.2], [0.5, 1.2, 0.5], GOLD, GOLD)])),
  ];
})();

/** Worked out once a frame, so that nothing starts or stops suddenly. */
const THINKING = [
  follow("size", "1", 3), // grows when it appears
  follow("go", "math.clamp(q.modified_move_speed, 0, 1)"),
  follow("sit", "(q.is_sitting ? 1 : 0)", 4),
  follow("cheer", "(q.property('slib:cheer') ? 1 : 0)"),
  follow("work", "(q.property('slib:work') ? 1 : 0)", 8),
  "v.turn = math.mod(v.turn + q.delta_time * math.lerp(800, 90, v.sit), 360);", // the blades slow down when it sits
  // Twirls while it cheers, then turns back the short way.
  "v.party = q.property('slib:cheer') ? math.mod(v.party + q.delta_time * 300, 360) : (v.party + ((v.party > 180 ? 360 : 0) - v.party) * math.min(1, q.delta_time * 5));",
];

/** Looks north, which is forward for a creature. */
const MOVES = {
  helper: {
    position: [0, `1 + ${sin(150)} * math.lerp(1.3, 0.4, v.sit) + v.cheer * (1 - math.cos(q.life_time * 280)) * 3`, 0],
    rotation: [`v.go * 20 + ${sin(150, 60)} * 3 * (1 - v.sit)`, "v.party", `${sin(95)} * 5 * (1 - v.sit)`],
    scale: [0, 1, 2].map((k) => `v.size * ${SCALE} * (1 ${k === 1 ? "+" : "-"} 0.03 * ${sin(300)})`),
  },
  helper_head: { rotation: [`math.clamp(q.target_x_rotation, -40, 40) - v.go * 14 + ${sin(110)} * 3`, "math.clamp(q.target_y_rotation, -60, 60)", `${sin(85, 40)} * 6`] },
  helper_cushion: { scale: ["v.sit", "v.sit * (1 + 0.05 * math.sin(q.life_time * 150))", "v.sit"] },
  helper_spin: { rotation: [0, "v.turn", 0] },
  ...Object.fromEntries(LEGS.map(([leg, side]) => [`helper_${leg}`, {
    rotation: [`math.lerp(8 + v.go * 26 + ${sin(190, side * 90)} * 16, -78 + ${sin(60, side * 90)} * 6, v.sit)`, 0, `${side} * math.lerp(-4, -14, v.sit)`],
  }])),
  helper_left: { rotation: [`v.go * 26 + ${sin(120)} * 9 - v.cheer * 20 - v.sit * 30`, 0, `34 + ${sin(150, -40)} * 10 - v.sit * 18 + v.cheer * (85 + 15 * ${sin(560)})`] },
  helper_right: { rotation: [`-15 + v.go * 10 - v.sit * 25 - v.work * (45 + 30 * ${sin(540)}) - v.cheer * (130 + 15 * ${sin(320)})`, `v.work * 30 * math.cos(q.life_time * 540)`, `-26 + ${sin(150, -40)} * 8 + v.sit * 12`] },
  ...Object.fromEntries(Array.from({ length: DUST }, (_, k) => {
    const age = `math.mod(q.life_time * 0.7 + ${Math.round((k / DUST) * 100) / 100}, 1)`;
    return [`helper_dust${k}`, { position: [`${sin(160, k * 120)} * 2.5`, `-7 * ${age}`, `(2 + v.go * 8) * ${age}`], scale: `1.2 * math.sin(180 * ${age}) * (1 - v.sit)` }];
  })),
};

/** Everything the game needs to show it. */
export function helperResourceFiles() {
  const model = worker("helper", "root", [0, 0, 0]);
  return {
    "models/entity/slib_helper.geo.json": json({ format_version: "1.12.0", "minecraft:geometry": KINDS.map((kind) => ({
      description: { identifier: `geometry.slib.helper_${kind}`, texture_width: 64, texture_height: 32, visible_bounds_width: 3, visible_bounds_height: 3, visible_bounds_offset: [0, 0.75, 0] },
      bones: [
        { name: "root", pivot: [0, 0, 0], locators: { cushion: [0, 0.5, -0.9] } }, ...model[kind],
        { name: "helper_cushion", parent: "helper", pivot: [0, 1.8, -0.9], ...(kind === "body" ? { cubes: CUSHION } : {}) },
      ],
    })) }),
    "animations/slib_helper.animation.json": json({ format_version: "1.8.0", animations: { "animation.slib.helper": { loop: true, bones: MOVES } } }),
    // Sounds and sparks that go with sitting down and getting up.
    "animation_controllers/slib_helper.animation_controllers.json": json({ format_version: "1.10.0", animation_controllers: { "controller.animation.slib.helper": {
      initial_state: "calm",
      states: {
        calm: { transitions: [{ sitting: "q.is_sitting" }] },
        sitting: { sound_effects: [{ effect: "sit" }], particle_effects: [{ effect: "cushion", locator: "cushion" }], transitions: [{ up: "!q.is_sitting" }] },
        up: { sound_effects: [{ effect: "stand" }], transitions: [{ sitting: "q.is_sitting" }] },
      },
    } } }),
    "render_controllers/slib_helper.json": json({ format_version: "1.8.0", render_controllers: Object.fromEntries(KINDS.map((kind) => [`controller.render.slib.helper_${kind}`, {
      geometry: `Geometry.${kind}`, materials: [{ "*": `Material.${kind}` }], textures: ["Texture.default"], ignore_lighting: true,
    }])) }),
    "entity/slib_helper.entity.json": json({ format_version: "1.10.0", "minecraft:client_entity": { description: {
      identifier: "slib:helper",
      materials: { body: "entity", glow: "slib_glow" },
      textures: { default: "textures/slib/worker" },
      geometry: Object.fromEntries(KINDS.map((kind) => [kind, `geometry.slib.helper_${kind}`])),
      animations: { moves: "animation.slib.helper", states: "controller.animation.slib.helper" },
      sound_effects: { sit: "mob.slib_helper.sit", stand: "mob.slib_helper.stand" },
      particle_effects: { cushion: "slib:cushion" },
      scripts: { initialize: ["size", "go", "sit", "cheer", "work", "turn", "party"].map((name) => `v.${name} = 0;`), pre_animation: THINKING, animate: ["moves", "states"] },
      render_controllers: KINDS.map((kind) => `controller.render.slib.helper_${kind}`),
      spawn_egg: { texture: "slib_helper_egg", texture_index: 0 },
    } } }),
    "sounds.json": json({ entity_sounds: { entities: { "slib:helper": { volume: 1, pitch: [0.92, 1.12], events: { ambient: "mob.slib_helper.idle" } } } } }),
  };
}
