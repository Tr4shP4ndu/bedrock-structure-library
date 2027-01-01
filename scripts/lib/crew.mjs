// The little fairies that work around a hologram. They are part of the hologram's own model and only move on the player's side,
// so they cost the game nothing and turn with the hologram.
// Each has two models that move together: a solid body, and a see-through glow with the outlines, which is drawn last.
import { strToU8 } from "fflate";

const json = (value) => strToU8(JSON.stringify(value));
/** Where things are in textures/slib/worker.png: x, y, width, height. */
const PARTS = {
  skin: [0, 0, 8, 8], face: [8, 0, 8, 8], suit: [24, 8, 4, 4], limb: [28, 8, 2, 4], inner: [25, 1, 1, 1], outer: [29, 1, 1, 1], shine: [25, 5, 1, 1], dust: [29, 5, 1, 1],
  hat: [32, 0, 8, 8], steel: [41, 1, 1, 1], blade: [40, 4, 4, 4], wood: [45, 1, 1, 1], core: [48, 0, 16, 16],
  disc: [16, 8, 8, 8], glow: [32, 8, 16, 16], boot: [29, 13, 1, 1],
};
const MAX_WORKERS = 4;
const DUST = 3; // specks behind each worker
export const LEGS = /** @type {[string, number][]} */ ([["leg_left", -1], ["leg_right", 1]]); // model x runs west, so this is the left one seen from the front

export const workersFor = ([w, h, d]) => (w * h * d < 60 ? 2 : w * h * d < 1000 ? 3 : MAX_WORKERS);
/** Large builds are looked at from further away, so their workers are larger. */
const scaleFor = (size) => Math.min(2, 1 + Math.max(...size) / 40);
const round = (n) => Math.round(n * 1000) / 1000;
const uvOf = (part) => ({ uv: PARTS[part].slice(0, 2), uv_size: PARTS[part].slice(2) });

/** One worker, 17 high with its helmet and looking north, standing at `c`. Its joints start with `name` and hang on `root`. */
export function worker(name, root, c) {
  const at = ([x, y, z]) => [round(c[0] + x), round(c[1] + y), round(c[2] + z)];
  const cube = (from, size, part, front = part) => ({
    origin: at(from), size,
    uv: Object.fromEntries(["north", "south", "east", "west", "up", "down"].map((f) => [f, uvOf(f === "north" ? front : part)])),
  });
  /** A glow like the one around the tools on the bench: a box whose sides only show from the inside, so it never hides what is in it. */
  const shell = ([x, y, z], [w, h, d], part) => [
    [[x, y, z], [w, h, 0], "south"], [[x, y, z + d], [w, h, 0], "north"], [[x, y, z], [0, h, d], "west"],
    [[x + w, y, z], [0, h, d], "east"], [[x, y, z], [w, 0, d], "up"], [[x, y + h, z], [w, 0, d], "down"],
  ].map(([from, size, face]) => ({ origin: at(from), size, uv: { [face]: uvOf(part) } }));
  /** The same, this much larger than a part of the body. */
  const around = (from, size, by, part) => shell(from.map((v) => v - by), size.map((v) => v + 2 * by), part);
  const joint = (part, pivot, parent = name) => ({ name: part ? `${name}_${part}` : name, parent: part ? parent : root, pivot: at(pivot) });
  const joints = [
    joint("", [0, 7, 0]), joint("head", [0, 7, 0]), joint("spin", [0, 16, 0], `${name}_head`),
    joint("left", [-1.6, 6.6, 0]), joint("right", [1.6, 6.6, 0]), ...LEGS.map(([leg, side]) => joint(leg, [1.1 * side, 3.6, 0])),
    ...Array.from({ length: DUST }, (_, k) => joint(`dust${k}`, [0, 3, 2])),
  ];
  const withCubes = (cubes) => joints.map((j) => ({ ...j, cubes: cubes[j.name.slice(name.length + 1)] })).map(({ cubes, ...j }) => (cubes ? { ...j, cubes } : j));
  const body = [[-1.6, 3.4, -1], [3.2, 3.8, 2]];
  const head = [[-3, 7, -3], [6, 5.4, 6]];
  const arm = (side) => [[side > 0 ? 1.5 : -2.9, 2.9, -0.7], [1.4, 3.9, 1.4]];
  const leg = (side) => [[side > 0 ? 0.55 : -1.65, 0.6, -0.6], [1.1, 3, 1.2]]; // far enough apart that their outlines never meet
  const boot = (side) => [[side > 0 ? 0.45 : -1.75, 0.3, -0.9], [1.3, 0.9, 1.6]];
  return {
    body: withCubes({
      "": [cube(...body, "suit")],
      head: [
        cube(...head, "skin", "face"),
        cube([-3.7, 11.9, -3.7], [7.4, 1.5, 7.4], "hat"), cube([-3, 13.4, -3], [6, 1.1, 6], "hat"), // a construction helmet
        cube([-3.7, 11.9, -5.2], [7.4, 0.5, 1.5], "hat"), cube([-0.7, 13.3, -3.4], [1.4, 1.7, 6.8], "hat"),
        cube([-1, 12.3, -4.3], [2, 1.5, 0.7], "core"), // its lamp
        cube([-0.3, 15, -0.3], [0.6, 1.1, 0.6], "steel"),
      ],
      spin: [cube([-4.2, 16, -0.5], [8.4, 0.3, 1], "blade"), cube([-0.5, 15.9, -4.2], [1, 0.3, 8.4], "blade"), cube([-0.6, 15.8, -0.6], [1.2, 0.9, 1.2], "hat")],
      left: [cube(...arm(-1), "limb")],
      right: [cube(...arm(1), "limb"), cube([2, 3.1, -4.2], [0.4, 0.4, 3.9], "wood"), cube([1.7, 2.8, -5.2], [1, 1, 1], "core")],
      ...Object.fromEntries(LEGS.map(([name, side]) => [name, [cube(...leg(side), "limb"), cube(...boot(side), "boot")]])),
    }),
    glow: withCubes({
      "": around(...body, 0.4, "inner"),
      head: [
        ...shell([-4.2, 5.8, -4.2], [8.4, 6.6, 8.4], "outer"), ...shell([-3.6, 6.4, -3.6], [7.2, 6, 7.2], "inner"),
        ...shell([-4.1, 11.6, -4.1], [8.2, 2.1, 8.2], "shine"),
      ],
      spin: [cube([-4.2, 16.15, -4.2], [8.4, 0, 8.4], "disc")], // the blur of the blades
      left: around(...arm(-1), 0.4, "inner"),
      right: [...around(...arm(1), 0.4, "inner"), ...shell([1.1, 2.2, -5.8], [2.2, 2.2, 2.2], "glow")],
      ...Object.fromEntries(LEGS.map(([name, side]) => [name, around(...leg(side), 0.2, "inner")])),
      ...Object.fromEntries(Array.from({ length: DUST }, (_, k) => [`dust${k}`, [cube([-0.3, 2.7, 1.7], [0.6, 0.6, 0.6], "dust")]])),
    }),
  };
}

const model = (kind) => (size, i) => ({
  description: {
    identifier: `geometry.slib.crew_${kind}_${i}`, texture_width: 64, texture_height: 32,
    visible_bounds_width: 2 * Math.max(size[0], size[2]) + 6, visible_bounds_height: size[1] + 4, visible_bounds_offset: [0, size[1] / 2, 0],
  },
  bones: [
    { name: "hologram_alignment_wrapper" },
    ...Array.from({ length: workersFor(size) }, (_, n) => worker(`worker_${n}`, "hologram_alignment_wrapper", [8 - 8 * size[0], 0, 8 * size[2] - 8])[kind]).flat(), // in the middle of the build's floor
  ],
});

/** How many degrees a second workers go around a build, so that they fly about as fast around every size. */
const paceFor = ([w, , d]) => round(Math.max(2, Math.min(16, 900 / (8 * Math.max(w, d)))));

/** Slows climbing down around tall builds. */
const liftFor = ([, h]) => round(Math.min(1, 10 / h));

/** What every worker is doing, worked out once a frame. Everything is made of slow waves, so nothing starts or stops suddenly. */
function thinking(sizes) {
  const follow = (/** @type {string} */ name, /** @type {string} */ goal) => `v.crew_${name} = v.crew_${name} + (${goal} - v.crew_${name}) * v.crew_rate;`;
  const lines = [
    "v.crew_rate = math.min(1, q.delta_time * 4);",
    follow("size", "(q.property('slib:crew') > 0)"),
    follow("busy", "(q.property('slib:crew') == 2)"),
    follow("cheer", "(q.property('slib:crew') == 3)"),
    ...["x", "y", "z"].map((a) => follow(a, `q.property('slib:at_${a}')`)),
    ...Object.entries({ pace: paceFor, lift: liftFor }).map(([name, from]) => `v.crew_${name} = ${sizes.map((size, i) => `(q.property('slib:structure') == ${i}) * ${from(size)}`).join(" + ") || 0};`),
  ];
  for (let n = 0; n < MAX_WORKERS; n++) {
    const wave = round(360 / (7 + n * 1.3)); // degrees a second
    const phase = n * 80;
    const way = n % 2 ? -1 : 1;
    const w = `v.w${n}`;
    lines.push(
      // Glides along, then slows down to work, over and over. `go` is its speed, from 0 to 2.
      `${w}_go = (1 - math.cos(q.life_time * ${wave} + ${phase})) * (1 - v.crew_busy);`,
      `${w}_a = ${n * 137.5} + ${way} * v.crew_pace * (q.life_time - math.sin(q.life_time * ${wave} + ${phase}) * ${round(180 / Math.PI / wave)});`,
      // A rounded square around the build, from -1 to 1.
      `${w}_r = math.pow(math.pow(math.abs(math.cos(${w}_a)), 8) + math.pow(math.abs(math.sin(${w}_a)), 8), 0.125);`,
      `${w}_x = math.cos(${w}_a) / ${w}_r;`,
      `${w}_z = math.sin(${w}_a) / ${w}_r;`,
      `${w}_y = 0.5 + 0.32 * math.sin(q.life_time * v.crew_lift * ${round(wave * 0.6)} + ${n * 130}) + 0.18 * math.sin(q.life_time * v.crew_lift * ${round(wave * 1.3)} + ${n * 47});`,
      // Where it circles around the block being placed.
      `${w}_o = ${n * 90} + ${way * 75} * q.life_time;`,
      `${w}_work = math.max(math.pow(1 - ${w}_go / 2, 2), v.crew_busy) * (1 - v.crew_cheer);`,
      // Looks at the wall while working, and partly ahead while flying. Turns the short way round.
      `${w}_look = (v.crew_cheer > 0.5) ? (q.life_time * ${way * 260}) : ((v.crew_busy > 0.5) ? math.atan2(math.cos(${w}_o), math.sin(${w}_o)) : (math.atan2(math.pow(math.abs(${w}_x), 3) * (${w}_x < 0 ? -1 : 1), math.pow(math.abs(${w}_z), 3) * (${w}_z < 0 ? -1 : 1)) + ${way * 32} * ${w}_go));`,
      `${w}_yaw = ${w}_yaw + math.min_angle(${w}_look - ${w}_yaw) * v.crew_rate;`,
    );
  }
  return lines;
}

/** The moves for a build of this size. Model x runs west, like the blocks in the hologram. */
function moves(size) {
  const [w, h, d] = size;
  const s = round(scaleFor(size));
  const [halfX, halfZ] = [w, d].map((n) => round(8 * n * 1.09 + 11 * s)); // the rounded corners stay outside, too
  const mix = (idle, busy) => `math.lerp(${idle}, ${busy}, v.crew_busy)`;
  const time = (speed, phase = 0) => `q.life_time * ${speed} + ${phase}`;
  const sin = (speed, phase) => `math.sin(${time(speed, phase)})`;
  const bones = {};
  for (let n = 0; n < workersFor(size); n++) {
    const v = `v.w${n}`;
    const p = n * 73; // keeps them out of step
    const name = `worker_${n}`;
    bones[name] = {
      position: [
        mix(`${v}_x * ${halfX}`, `${8 * w - 8} - 16 * v.crew_x + math.cos(${v}_o) * ${round(15 * s)}`),
        `${mix(`2 + ${v}_y * ${Math.max(0, 16 * h - 8)}`, `16 * v.crew_y + 14 + ${sin(140, p)} * 3`)} + ${sin(150, p)} * 1.6 + v.crew_cheer * (1 - math.cos(${time(280, p)})) * 6`,
        mix(`${v}_z * ${halfZ}`, `${8 - 8 * d} + 16 * v.crew_z + math.sin(${v}_o) * ${round(15 * s)}`),
      ],
      rotation: [`${v}_go * 11 + ${sin(150, p + 60)} * 4`, `${v}_yaw`, `${sin(95, p)} * 7`], // leans into its flight
      scale: [0, 1, 2].map((k) => `v.crew_size * ${s} * (1 ${k === 1 ? "+" : "-"} 0.035 * ${sin(300, p)})`), // breathes
    };
    bones[`${name}_head`] = { rotation: [`${sin(110, p)} * 5 - ${v}_go * 6`, `${sin(70, p)} * 12`, `${sin(85, p + 40)} * 8`] };
    bones[`${name}_spin`] = { rotation: [0, `q.life_time * ${700 + n * 90}`, 0] };
    // The legs dangle, and follow a moment later than the body.
    for (const [leg, side] of LEGS) {
      bones[`${name}_${leg}`] = { rotation: [`8 + ${v}_go * 16 + ${sin(190, p - 50 + side * 90)} * 20`, 0, `${side * -4} + ${sin(130, p - 50)} * 4`] };
    }
    bones[`${name}_left`] = { rotation: [`${v}_go * 22 + ${sin(120, p)} * 9 - v.crew_cheer * 20`, 0, `34 + ${sin(150, p - 40)} * 12 + v.crew_cheer * (85 + 15 * ${sin(560, p)})`] };
    // Draws loops in the air with the wand.
    bones[`${name}_right`] = {
      rotation: [
        `-15 + ${v}_go * 8 - ${v}_work * (38 + 24 * ${sin(320, p)}) - v.crew_cheer * (130 + 15 * ${sin(320, p)})`,
        `${v}_work * 24 * math.cos(${time(320, p)})`,
        `-26 + ${sin(150, p - 40)} * 8 + ${v}_work * 14`,
      ],
    };
    for (let k = 0; k < DUST; k++) {
      const age = `math.mod(q.life_time * 0.7 + ${round(k / DUST + n * 0.21)}, 1)`;
      bones[`${name}_dust${k}`] = {
        position: [`${sin(160, p + k * 120)} * 2.5`, `-7 * ${age}`, `(2 + ${v}_go * 5) * ${age}`],
        scale: `1.2 * math.sin(180 * ${age})`,
      };
    }
  }
  return { loop: true, bones };
}

/** Everything the hologram entity needs to show its workers, by structure size. */
export function crewResources(sizes) {
  const kinds = /** @type {const} */ (["body", "glow"]);
  return {
    files: {
      "models/entity/slib_crew.geo.json": json({ format_version: "1.12.0", "minecraft:geometry": kinds.flatMap((kind) => sizes.map(model(kind))) }),
      "animations/slib_crew.animation.json": json({
        format_version: "1.8.0",
        animations: Object.fromEntries(sizes.map((size, i) => [`animation.slib.crew_${i}`, moves(size)])),
      }),
      "render_controllers/slib_crew.json": json({
        format_version: "1.8.0",
        render_controllers: Object.fromEntries(kinds.map((kind) => [`controller.render.slib.crew_${kind}`, {
          arrays: { geometries: { "Array.crews": sizes.map((_, i) => `Geometry.crew_${kind}_${i}`) } },
          geometry: "Array.crews[q.property('slib:structure')]",
          materials: [{ "*": `Material.crew_${kind}` }],
          textures: ["Texture.crew"],
          ignore_lighting: true,
        }])),
      }),
    },
    materials: { crew_body: "entity", crew_glow: "slib_glow" },
    textures: { crew: "textures/slib/worker" },
    geometry: Object.fromEntries(kinds.flatMap((kind) => sizes.map((_, i) => [`crew_${kind}_${i}`, `geometry.slib.crew_${kind}_${i}`]))),
    animations: Object.fromEntries(sizes.map((_, i) => [`crew_${i}`, `animation.slib.crew_${i}`])),
    initialize: [
      ...["size", "busy", "cheer", "x", "y", "z"].map((name) => `v.crew_${name} = 0;`),
      ...Array.from({ length: MAX_WORKERS }, (_, n) => `v.w${n}_yaw = 0;`),
    ],
    pre_animation: thinking(sizes),
    animate: sizes.map((_, i) => ({ [`crew_${i}`]: `v.crew_size > 0.01 && q.property('slib:structure') == ${i}` })),
    controllers: Object.fromEntries(kinds.map((kind) => [kind, { [`controller.render.slib.crew_${kind}`]: "v.crew_size > 0.01" }])),
  };
}
