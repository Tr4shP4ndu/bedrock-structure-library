import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import * as NBT from "nbtify";
import { packVersion, stampPack } from "../scripts/lib/pack.mjs";
import { ROOT, config } from "../scripts/lib/project.mjs";
import { loadLibrary, parseStructure } from "../scripts/lib/structure.mjs";

const SAMPLE = path.join(ROOT, "structures/starter-hut.mcstructure");

async function library(t, setup, limits = config.limits) {
  const dir = await mkdtemp(path.join(tmpdir(), "structures-"));
  t.after(() => rm(dir, { recursive: true }));
  await setup(dir);
  return loadLibrary(dir, limits);
}

test("reads size and block count", async () => {
  assert.deepEqual(await parseStructure(await readFile(SAMPLE)), { size: [7, 6, 7], blockCount: 190 });
});

test("reads the compressed format used since 26.50", async () => {
  const options = { endian: "little", compression: null, rootName: "", bedrockLevel: false };
  const { data } = await NBT.read(await readFile(SAMPLE), options);
  const inner = deflateSync(await NBT.write(data.structure, options));
  const bytes = await NBT.write(
    { ...data, format_version: new NBT.Int32(2), compression: new NBT.Int32(1), structure: new Int8Array(inner) },
    options,
  );
  assert.deepEqual(await parseStructure(bytes), { size: [7, 6, 7], blockCount: 190 });
});

test("rejects a truncated file", async () => {
  const bytes = await readFile(SAMPLE);
  for (let part = 1; part < 20; part++) {
    await assert.rejects(parseStructure(bytes.subarray(0, (bytes.length * part) / 20)), Error, `cut at ${part}/20`);
  }
});

test("reports a corrupt file by name and keeps the good ones", async (t) => {
  const r = await library(t, async (dir) => {
    await copyFile(SAMPLE, path.join(dir, "good.mcstructure"));
    await writeFile(path.join(dir, "bad.mcstructure"), "nope");
  });
  assert.deepEqual(r.structures.map((s) => s.name), ["good"]);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^bad\.mcstructure: not a readable/);
});

test("rejects bad names, stray files and unmatched details files", async (t) => {
  const r = await library(t, async (dir) => {
    await copyFile(SAMPLE, path.join(dir, "My House.mcstructure"));
    await writeFile(path.join(dir, "castle.litematic"), "");
    await writeFile(path.join(dir, "ghost.json"), "{}");
  });
  assert.equal(r.structures.length, 0);
  assert.equal(r.errors.length, 3);
});

test("enforces the size limit", async (t) => {
  const r = await library(t, (dir) => copyFile(SAMPLE, path.join(dir, "a.mcstructure")), {
    ...config.limits,
    maxSize: [5, 5, 5],
  });
  assert.match(r.errors[0], /over the 5x5x5 limit/);
});

test("enforces the structure count limit", async (t) => {
  const add = async (dir) => {
    for (const n of ["a", "b"]) await copyFile(SAMPLE, path.join(dir, `${n}.mcstructure`));
  };
  assert.match((await library(t, add, { ...config.limits, maxStructures: 1 })).errors[0], /limit of 1/);
  assert.deepEqual((await library(t, add, { ...config.limits, maxStructures: 2 })).errors, []);
});

test("uses the title from the details file, or the file name", async (t) => {
  const r = await library(t, async (dir) => {
    await copyFile(SAMPLE, path.join(dir, "big-barn.mcstructure"));
    await copyFile(SAMPLE, path.join(dir, "hut.mcstructure"));
    await writeFile(path.join(dir, "hut.json"), '{"title":"My Hut"}');
  });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.structures.map((s) => s.title), ["Big Barn", "My Hut"]);
});

const fakePack = (...types) =>
  zipSync({
    "manifest.json": strToU8(JSON.stringify({ header: { uuid: "x" }, modules: types.map((type) => ({ type })) })),
    "a.txt": strToU8("kept"),
  });

test("stamps fixed IDs and the version, keeping other files", () => {
  const files = unzipSync(stampPack(fakePack("resources"), config.guide, packVersion("12")));
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  assert.equal(manifest.header.uuid, config.guide.headerUuid);
  assert.equal(manifest.modules[0].uuid, config.guide.moduleUuid);
  assert.deepEqual(manifest.header.version, [1, 0, 12]);
  assert.equal(strFromU8(files["a.txt"]), "kept");
});

test("refuses a Guide pack that contains behavior", () => {
  assert.throws(() => stampPack(fakePack("data"), config.guide, [1, 0, 0]), /resources only/);
  assert.throws(() => packVersion("1.2"), /whole number/);
});
