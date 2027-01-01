// Prepares app/BuildLibrary/Engine.bundle: the code that makes models and packs, and the bench's files. Run after changing any of these.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { ROOT, config } from "../../scripts/lib/project.mjs";

const out = path.join(ROOT, "app/BuildLibrary/Engine.bundle");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({ bundle: true, format: "esm", target: "safari18", minify: true, absWorkingDir: ROOT, entryPoints: ["app/engine/engine.mjs"], outfile: path.join(out, "engine.js") });
await writeFile(path.join(out, "index.html"), '<!doctype html><meta charset="utf-8"><script type="module" src="engine.js"></script>\n');

async function tree(dir) {
  const files = {};
  for (const entry of await readdir(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith(".")) continue;
    const file = path.join(entry.parentPath, entry.name);
    files[path.relative(path.join(ROOT, dir), file)] = (await readFile(file)).toString("base64");
  }
  return files;
}
await writeFile(path.join(out, "bench.json"), JSON.stringify({
  ids: config.bench,
  behavior: await tree("packs/bench/behavior"),
  resource: await tree("packs/bench/resource"),
}));
console.log(`Wrote ${path.relative(ROOT, out)}`);
