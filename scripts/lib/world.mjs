import { readMcworld } from "mcbe-leveldb-reader";

const PREFIX = "structuretemplate_";
const NAMESPACES = ["slib_saved:", "mystructure:"]; // Blueprint Scanner, and structure blocks

/** Finds structures saved in an exported world. Those from other add-ons are listed in `ignored`. */
export async function structuresInWorld(bytes) {
  // The reader logs its progress with console.debug.
  const { debug } = console;
  console.debug = () => {};
  let entries;
  try {
    entries = await readMcworld(new Blob([bytes]));
  } finally {
    console.debug = debug;
  }
  const found = [];
  const ignored = [];
  for (const [key, entry] of Object.entries(entries)) {
    // Deleted entries are false or empty.
    if (!key.startsWith(PREFIX) || !entry?.value?.length) continue;
    const id = key.slice(PREFIX.length);
    const namespace = NAMESPACES.find((n) => id.startsWith(n));
    if (!namespace) {
      ignored.push(id);
      continue;
    }
    const name = id.slice(namespace.length).toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^[_-]+/, "").slice(0, 64);
    found.push({ id, name, bytes: Buffer.from(entry.value) });
  }
  return { found, ignored };
}
