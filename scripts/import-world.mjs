// Copies structures out of an exported world: npm run import -- "My World.mcworld" [--replace]
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, config } from "./lib/project.mjs";
import { structureId } from "./lib/bench.mjs";
import { NAME_PATTERN, parseStructure } from "./lib/structure.mjs";
import { structuresInWorld } from "./lib/world.mjs";

const args = process.argv.slice(2);
const replace = args.includes("--replace");
const [file] = args.filter((a) => !a.startsWith("--"));
if (!file) {
  console.error('Usage: npm run import -- "My World.mcworld" [--replace]');
  process.exit(1);
}

const { found, ignored } = await structuresInWorld(await readFile(file));
if (ignored.length) console.log(`Ignored structures from other add-ons: ${ignored.join(", ")}`);
if (!found.length) {
  console.error("No saved structures were found in this world.");
  process.exit(1);
}

const written = new Set();
let failed = false;
for (const { id, name, bytes } of found) {
  try {
    if (!NAME_PATTERN.test(name)) throw new Error("its name has no usable letters or numbers");
    if (written.has(structureId(name))) throw new Error(`another structure in this world is also called ${name}`);
    const { size, blockCount } = await parseStructure(bytes);
    if (size.some((n, i) => n > config.limits.maxSize[i])) throw new Error(`${size.join("x")} is too big`);
    const out = path.join(ROOT, "structures", `${name}.mcstructure`);
    if (existsSync(out) && !replace) throw new Error("already in the library (add --replace to overwrite it)");
    await writeFile(out, bytes);
    written.add(structureId(name));
    console.log(`Added ${name}: ${size.join("x")}, ${blockCount} blocks`);
  } catch (e) {
    failed = true;
    console.error(`Skipped ${id}: ${e.message}`);
  }
}
console.log(`${written.size} of ${found.length} imported. Run "npm run validate" next.`);
if (failed) process.exitCode = 1;
