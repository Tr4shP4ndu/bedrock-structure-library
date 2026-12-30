import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import { ROOT, config } from "./project.mjs";

const TYPES = { ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css" };

/** Downloads HoloPrint at the pinned commit (once) and returns its source folder. */
async function fetchHoloPrint() {
  const { repo, commit } = config.holoprint;
  const dir = path.join(ROOT, ".cache", `holoprint-${commit}`);
  const src = path.join(dir, "src");
  if (existsSync(path.join(src, "HoloPrint.js"))) return src;
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: ["ignore", "ignore", "inherit"] });
  git("init", "-q");
  git("fetch", "-q", "--depth", "1", repo, commit);
  git("checkout", "-q", "FETCH_HEAD");
  return src;
}

/** Serves HoloPrint's source on a random local port, with a blank page that keeps only its import map. */
async function serve(src) {
  const index = await readFile(path.join(src, "index.html"), "utf8");
  const importMap = index.match(/<script type="importmap">[^]+?<\/script>/)?.[0];
  if (!importMap) throw new Error("HoloPrint's import map was not found");
  const blank = `<!doctype html><head><meta charset="utf-8">${importMap}</head><body><main><div class="preview" style="width:800px;height:600px"></div></main></body>`;
  const server = http.createServer(async (req, res) => {
    const url = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end(blank);
    const file = path.join(src, url);
    try {
      if (!file.startsWith(src + path.sep)) throw new Error("outside the source folder");
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "text/plain" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

/**
 * Runs HoloPrint in headless Chromium.
 * It calls makePack directly, so HoloPrint's website analytics are never loaded.
 */
export async function makeHologramPack(structures, options, { screenshot } = {}) {
  const server = await serve(await fetchHoloPrint());
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    const problems = [];
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const input = structures.map((s) => ({ file: s.file, data: s.bytes.toString("base64") }));
    const base64 = await page.evaluate(
      async ({ input, options, preview }) => {
        const { makePack } = await import("/HoloPrint.js");
        const files = input.map(({ file, data }) => new File([Uint8Array.fromBase64(data)], file));
        const cont = preview ? document.querySelector(".preview") : undefined;
        const result = await makePack(files, options, undefined, cont);
        await result.previews;
        return new Uint8Array(await result.pack.arrayBuffer()).toBase64();
      },
      { input, options, preview: !!screenshot },
    );
    if (screenshot) {
      await page.waitForTimeout(1000);
      await page.screenshot({ path: screenshot, fullPage: true });
    }
    return { bytes: Buffer.from(base64, "base64"), problems };
  } finally {
    await browser?.close();
    server.close();
  }
}
