import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { ROOT } from "../scripts/lib/project.mjs";
import { parseStructure } from "../scripts/lib/structure.mjs";
import { structuresInWorld } from "../scripts/lib/world.mjs";

const varint = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >> 7)]);

/** Builds a world whose database is one LevelDB log. A value of null deletes the key. */
function makeWorld(entries) {
  const batch = Buffer.concat([
    Buffer.alloc(12),
    ...entries.map(([key, value]) => Buffer.concat([
      Buffer.from([value ? 1 : 0, ...varint(key.length)]), Buffer.from(key),
      ...(value ? [Buffer.from(varint(value.length)), value] : []),
    ])),
  ]);
  batch.writeUInt32LE(entries.length, 8);
  const record = Buffer.concat([Buffer.alloc(7), batch]);
  record.writeUInt16LE(batch.length, 4);
  record[6] = 1;
  return zipSync({ "db/CURRENT": strToU8("MANIFEST-000001\n"), "db/000003.log": new Uint8Array(record), "levelname.txt": strToU8("Test") });
}

test("finds saved structures in an exported world, but not deleted ones or other add-ons'", async () => {
  const hut = await readFile(path.join(ROOT, "structures/starter-hut.mcstructure"));
  const { found, ignored } = await structuresInWorld(makeWorld([
    ["structuretemplate_slib_saved:big_barn", hut],
    ["structuretemplate_mystructure:My House", hut],
    ["structuretemplate_slib_saved:gone", hut],
    ["structuretemplate_slib_saved:gone", null],
    ["structuretemplate_other:thing", hut],
    ["~local_player", Buffer.from("x")],
  ]));
  assert.deepEqual(found.map((s) => s.name), ["big_barn", "my_house"]);
  assert.deepEqual(ignored, ["other:thing"]);
  assert.equal((await parseStructure(found[0].bytes)).blockCount, 190);
});
