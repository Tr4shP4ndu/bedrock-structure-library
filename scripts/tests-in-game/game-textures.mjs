// A test for the game: can a hologram use the player's own textures? Makes dist/game-textures-test.mcaddon, which holds no pictures at all.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { ROOT } from "../lib/project.mjs";
import { minecraftFile } from "../lib/samples.mjs";
import { decodePicture } from "../lib/pictures.mjs";

const json = (value) => strToU8(JSON.stringify(value, null, 1));
const FACES = ["north", "south", "east", "west", "up", "down"];
const model = (name, origin, { rotation, height = 16 } = {}) => ({
  description: { identifier: `geometry.slibtest.${name}`, texture_width: 16, texture_height: height, visible_bounds_width: 16, visible_bounds_height: 10, visible_bounds_offset: [0, 3, 0] },
  bones: [{ name: "all", pivot: [0, 0, 0], cubes: [{ origin, size: [14, 14, 14], uv: Object.fromEntries(FACES.map((f) => [f, { uv: [0, 0], uv_size: [16, 16], ...(rotation ? { uv_rotation: rotation } : {}) }])) }] }],
});
const WALL = ("planks_oak planks_spruce planks_birch planks_jungle cobblestone stonebrick brick sand gravel gold_block iron_block emerald_block lapis_block redstone_block coal_block " +
  "obsidian netherrack soul_sand end_stone bookshelf glass ice snow clay wool_colored_white wool_colored_red wool_colored_blue wool_colored_yellow wool_colored_lime wool_colored_black " +
  "log_spruce log_birch iron_ore gold_ore diamond_ore coal_ore purpur_block quartz_block_top nether_brick dirt").split(" ");

const show = [
  { name: "stone", texture: "stone", at: [-40, 0, -7] },
  { name: "diamond", texture: "diamond_block", at: [-20, 0, -7], color: { r: 1, g: 1, b: 1, a: 0.5 } },
  { name: "grass", texture: "grass_top", at: [0, 0, -7], color: { r: 0.49, g: 0.7, b: 0.31, a: 1 } },
  { name: "magma", texture: "magma", at: [20, 0, -7] },
  ...WALL.map((texture, i) => ({ name: `wall_${i}`, texture, at: [-64 + (i % 8) * 16, 24 + Math.floor(i / 8) * 16, 20] })),
];
const turned = [{ name: "log", texture: "log_oak", at: [-16, 0, -7] }, { name: "turned_log", texture: "log_oak", at: [2, 0, -7], rotation: 90 }];

const files = { behavior: {}, resource: {} };
const lang = [];
for (const [id, title, parts] of [["textures", "Texture Test", show], ["turned", "Turned Log Test", turned]]) {
  const models = [], controllers = {}, textures = {}, geometry = {};
  for (const { name, texture, at, color, rotation } of parts) {
    const picture = await minecraftFile(`textures/blocks/${texture}.png`);
    if (!picture) throw new Error(`Minecraft has no ${texture}`);
    const { width, height } = decodePicture(picture);
    models.push(model(name, at, { rotation, height: (16 * height) / width }));
    textures[name] = `textures/blocks/${texture}`;
    geometry[name] = `geometry.slibtest.${name}`;
    controllers[`controller.render.slibtest.${name}`] = {
      geometry: `Geometry.${name}`, materials: [{ "*": "Material.default" }], textures: [`Texture.${name}`], ignore_lighting: true, ...(color ? { color } : {}),
    };
  }
  files.resource[`models/entity/slibtest_${id}.geo.json`] = json({ format_version: id === "turned" ? "1.21.0" : "1.12.0", "minecraft:geometry": models });
  files.resource[`render_controllers/slibtest_${id}.json`] = json({ format_version: "1.8.0", render_controllers: controllers });
  files.resource[`entity/slibtest_${id}.entity.json`] = json({ format_version: "1.10.0", "minecraft:client_entity": { description: {
    identifier: `slibtest:${id}`, materials: { default: "entity_alphablend" }, textures, geometry, render_controllers: Object.keys(controllers), spawn_egg: { base_color: "#5fc9f8", overlay_color: "#ffffff" },
  } } });
  files.behavior[`entities/${id}.json`] = json({ format_version: "1.21.0", "minecraft:entity": {
    description: { identifier: `slibtest:${id}`, is_spawnable: true, is_summonable: true },
    components: { "minecraft:health": { value: 1, max: 1 }, "minecraft:collision_box": { width: 1, height: 1 }, "minecraft:physics": {}, "minecraft:pushable": { is_pushable: false, is_pushable_by_piston: false } },
  } });
  lang.push(`entity.slibtest:${id}.name=${title}`, `item.spawn_egg.entity.slibtest:${id}.name=${title}`);
}
files.resource["texts/en_US.lang"] = strToU8(`${lang.join("\n")}\n`);

const ids = { behavior: ["4b1f0a52-5a1c-4f0e-9d0e-6b9f5d1c7a01", "4b1f0a52-5a1c-4f0e-9d0e-6b9f5d1c7a02"], resource: ["4b1f0a52-5a1c-4f0e-9d0e-6b9f5d1c7a03", "4b1f0a52-5a1c-4f0e-9d0e-6b9f5d1c7a04"] };
for (const [kind, other, type] of [["behavior", "resource", "data"], ["resource", "behavior", "resources"]]) {
  files[kind]["manifest.json"] = json({
    format_version: 2,
    header: { name: "Game Textures Test", description: "Only for testing. Use it in a copy of a world.", uuid: ids[kind][0], version: [1, 0, 0], min_engine_version: [1, 26, 30] },
    modules: [{ type, uuid: ids[kind][1], version: [1, 0, 0] }],
    dependencies: [{ uuid: ids[other][0], version: [1, 0, 0] }],
  });
}
const out = path.join(ROOT, "dist/game-textures-test.mcaddon");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, zipSync({ test_behavior: files.behavior, test_resource: files.resource }));
console.log(`Wrote ${out}`);
