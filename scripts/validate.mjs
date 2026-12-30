import { loadLibraryOrExit } from "./lib/project.mjs";

const structures = await loadLibraryOrExit();
for (const s of structures) console.log(`OK ${s.file}: ${s.size.join("x")}, ${s.blockCount} blocks`);
