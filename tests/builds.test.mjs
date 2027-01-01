import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import * as mc from "./fake-minecraft.mjs";
import config from "../config.json" with { type: "json" };
import { assembleBench, assembleBuilds, messagesFor } from "../scripts/lib/bench.mjs";

mc.STRUCTURE_LIST.push({ name: "hut", title: "Hut", size: [7, 6, 7], needs: [["minecraft:stone", 1]] });
const { ASK, BUILDS, boardOf, hologramOf, indexOf, pictureOf, pictured, sheetFor, startBuilds, structureOf } = await import("../packs/bench/behavior/scripts/builds.js");
const { findHologram, isHologram, showHologram, syncStructure } = await import("../packs/bench/behavior/scripts/hologram.js");
const { isBoard } = await import("../packs/bench/behavior/scripts/stage.js");
startBuilds();

const ROOT = new URL("../", import.meta.url).pathname;
async function tree(dir) {
  const files = {};
  for (const entry of await readdir(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && !entry.name.startsWith(".")) files[path.relative(path.join(ROOT, dir), path.join(entry.parentPath, entry.name))] = new Uint8Array(await readFile(path.join(entry.parentPath, entry.name)));
  }
  return files;
}
const source = { behavior: await tree("packs/bench/behavior"), resource: await tree("packs/bench/resource") };
const bytes = new Uint8Array(await readFile(path.join(ROOT, "structures/starter-hut.mcstructure")));
const A = "a1b2c3d4-1111-4222-8333-444455556660", B = "b1b2c3d4-1111-4222-8333-444455556660";
const make = async (uuid, names, version = [1, 2, 3]) => {
  const files = unzipSync(await assembleBuilds(names.map((name) => ({ name, title: `Casa ${name} é`, folder: "Houses", size: [7, 6, 7], bytes, stock: Array.from({ length: 60 }, (_, x) => [x, 0, 0, [[0, "minecraft:bread", 3]]]) })), source, { uuid, title: "My Builds" }, version));
  return { files, messages: JSON.parse(strFromU8(Object.entries(files).find(([name]) => name.endsWith("scripts/messages.js"))[1]).replace(/^export const MESSAGES = |;\n$/g, "")) };
};
const send = (messages) => messages.forEach((message) => mc.events.scripts.forEach((f) => f({ id: "slib:builds", message })));
const a = await make(A, ["first", "big-wall"]), b = await make(B, ["first"]);
const named = (name) => BUILDS.find((build) => build.name === name);

const bench = { dimension: mc.dimension, location: { x: 0, y: 64, z: 0 } };
beforeEach(() => mc.entities.forEach((e) => (e.isValid = false)));

test("the bench asks for builds when the world opens", () => {
  mc.events.worldLoad.forEach((f) => f({}));
  assert.equal(mc.sent[0][0], ASK);
});

test("builds arrive in pieces, in any order, from several packs", () => {
  assert.ok(a.messages.length > 1 && a.messages.every((m) => m.length < 2048 && /^[\x20-\x7e]*$/.test(m)));
  send(a.messages.slice(0, 1));
  assert.equal(BUILDS.length, 1, "half a list isn't used");
  send([...b.messages, ...a.messages.toReversed()]);
  assert.deepEqual(BUILDS.map((x) => x.name).sort(), ["hut", "slib_a1b2c3d4:big_wall", "slib_a1b2c3d4:first", "slib_b1b2c3d4:first"]);
  send(a.messages);
  assert.equal(BUILDS.length, 4, "sending it again changes nothing");
  const wall = named("slib_a1b2c3d4:big_wall");
  assert.equal(wall.title, "Casa big-wall é");
  assert.deepEqual([structureOf(wall), hologramOf(wall), boardOf(wall), pictureOf(wall), indexOf(wall), sheetFor(wall, 0)],
    ["slib_a1b2c3d4:big_wall", "slib_a1b2c3d4:hologram", "slib_a1b2c3d4:board", "textures/slib_a1b2c3d4/build/big_wall", 1, 2].map((v, i) => (i === 5 ? sheetFor(named("slib_a1b2c3d4:first"), 0) + Math.ceil(wall.needs.length / 8) : v)));
  assert.deepEqual([structureOf(BUILDS[0]), hologramOf(BUILDS[0]), indexOf(BUILDS[0])], ["slib:hut", "slib:hologram", 0]);
  assert.ok(pictured.has("oak_planks"));
});

test("damaged and foreign messages change nothing", () => {
  const before = BUILDS.map((x) => x.name), space = "slib_a1b2c3d4";
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (const list of ["nonsense", { format: 1 }, { format: 1, builds: [{ name: "../x", title: "x", size: [1, 1, 1] }] }, { format: 1, builds: [{ name: "x", title: "x", size: [1, 0, 1] }] }, { format: 9, builds: [] }]) send(messagesFor(space, list, String(Math.random())));
    send(["", "a|b", `${space}|s|5|2|x`, `${space}|s|0|99999999|x`, `slib|s|0|1|{"format":1,"builds":[]}`, `${space}|s|0|1|{`]);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(BUILDS.map((x) => x.name), before);
  assert.match(mc.messages.at(-1), /another version/);
});

test("a hologram changes to the entity of another pack, and keeps what the player chose", () => {
  showHologram(bench, BUILDS[0]);
  const own = findHologram(bench);
  own.setProperty("slib:rotation", 2);
  own.setDynamicProperty("noCrew", true);
  own.teleport({ x: 9.5, y: 70, z: 3.5 });
  const wall = named("slib_a1b2c3d4:big_wall");
  showHologram(bench, wall);
  const next = findHologram(bench);
  assert.ok(!own.isValid && isHologram(next) && !isBoard(next));
  assert.equal(next.typeId, "slib_a1b2c3d4:hologram");
  assert.deepEqual([next.getProperty("slib:structure"), next.getProperty("slib:rotation"), next.getDynamicProperty("noCrew"), next.location], [1, 2, true, { x: 9.5, y: 70, z: 3.5 }]);
  assert.equal(syncStructure(next), wall);
  showHologram(bench, named("slib_a1b2c3d4:first"));
  assert.equal(findHologram(bench), next, "the same pack keeps its entity");
});

test("a hologram waits for a pack that didn't answer yet, and goes when its build is gone", async () => {
  const late = mc.dimension.spawnEntity("slib_c1b2c3d4:hologram", { x: 0, y: 0, z: 0 });
  late.setDynamicProperty("structure", "slib_c1b2c3d4:tower");
  assert.equal(syncStructure(late), undefined);
  assert.ok(late.isValid);
  const gone = mc.dimension.spawnEntity("slib_a1b2c3d4:hologram", { x: 0, y: 0, z: 0 });
  gone.setDynamicProperty("structure", "slib_a1b2c3d4:first");
  send((await make(A, ["big-wall"], [1, 2, 4])).messages);
  assert.equal(syncStructure(gone), undefined);
  assert.ok(!gone.isValid);
  assert.equal(indexOf(named("slib_a1b2c3d4:big_wall")), 0);
  assert.ok(named("slib_b1b2c3d4:first"), "other packs stay");
});

test("packs don't share files, names or IDs, and everything they point to is there", async () => {
  const benchFiles = unzipSync(await assembleBench([{ name: "hut", title: "Hut", size: [7, 6, 7], bytes }], source, config.bench, [1, 2, 3]));
  const inside = (files) => new Map(Object.entries(files).map(([name, data]) => [name.replace(/^[^/]*_(behavior|resource)\//, "$1/"), strFromU8(data)]));
  const packs = [inside(benchFiles), inside(a.files), inside(b.files)];
  const own = (pack) => [...pack.keys()].filter((name) => !/\/$|manifest|pack_icon|^behavior\/scripts|textures\/slib\/item\//.test(name));
  for (const [i, one] of packs.entries()) for (const two of packs.slice(i + 1)) assert.deepEqual(own(one).filter((name) => two.has(name)), []);

  const ids = (pack) => [...pack].filter(([name]) => name.endsWith("manifest.json")).flatMap(([, text]) => { const m = JSON.parse(text); return [m.header.uuid, ...m.modules.map((x) => x.uuid)]; });
  const all = packs.flatMap(ids);
  assert.equal(new Set(all).size, 15);

  const [main, pack] = packs;
  const text = [...pack].filter(([name]) => name.endsWith(".json")).map(([, t]) => t).join("\n");
  assert.doesNotMatch(text, /(geometry|animation|controller\.render)\.slib\.|"slib:(hologram|board)"/);
  const models = new Set([...pack].filter(([name]) => name.endsWith(".geo.json")).flatMap(([, t]) => JSON.parse(t)["minecraft:geometry"].map((g) => g.description.identifier)));
  for (const kind of ["hologram", "board"]) {
    const look = JSON.parse(pack.get(`resource/entity/slib_a1b2c3d4_${kind}.entity.json`))["minecraft:client_entity"].description;
    assert.equal(look.identifier, `slib_a1b2c3d4:${kind}`);
    assert.equal(JSON.parse(pack.get(`behavior/entities/slib_a1b2c3d4_${kind}.json`))["minecraft:entity"].description.identifier, look.identifier);
    for (const id of Object.values(look.geometry)) assert.ok(models.has(id), id);
    for (const file of Object.values(look.textures)) assert.ok(pack.has(`resource/${file}.png`) || main.has(`resource/${file}.png`), file);
    for (const c of look.render_controllers) assert.ok(text.includes(`"${typeof c === "string" ? c : Object.keys(c)[0]}"`));
    for (const id of Object.values(look.animations)) assert.ok(text.includes(`"${id}"`), id);
  }
  assert.ok(pack.has("behavior/structures/slib_a1b2c3d4/big_wall.mcstructure"));
  await assert.rejects(assembleBuilds([], source, { uuid: "x", title: "x" }, [1, 0, 0]), /proper ID/);
});
