// A tiny stand-in for the Minecraft script API, just big enough to run the bench outside the game.
import { registerHooks } from "node:module";

const jobs = new Set();
const intervals = new Map();
let nextId = 1;
export const startup = [];
export const forms = [];
export const messages = [];
export const structures = new Map();
export const particles = [];
export const worldStructures = new Map();
export const blocks = new Map();
export const inventories = new Map();
export const entities = [];
export let failPlacing = { id: undefined };
/** Tests put the tags of blocks here. */
export const tags = {};
const key = (p) => `${p.x},${p.y},${p.z}`;

class Permutation {
  constructor(id, states = {}) { this.type = { id }; this.states = states; }
  static resolve(id, states) { return new Permutation(id, { ...states }); }
  getAllStates() { return { ...this.states }; }
  getState(n) { return this.states[n]; }
  withState(n, v) { return new Permutation(this.type.id, { ...this.states, [n]: v }); }
  hasTag(t) { return (tags[this.type.id] ?? []).includes(t); }
  getItemStack() { return new ItemStack(this.type.id, 1); }
}
class ItemStack {
  constructor(typeId, amount, nameTag) { Object.assign(this, { typeId, amount, nameTag, maxAmount: 64 }); }
}
export class Container {
  constructor(items) { this.items = items.map((i) => i && new ItemStack(...i)); this.size = this.items.length; }
  getItem(i) { const x = this.items[i]; return x && new ItemStack(x.typeId, x.amount, x.nameTag); }
  setItem(i, item) { this.items[i] = item; }
  addItem(item) {
    const i = this.items.findIndex((x) => !x);
    if (i < 0) return item;
    this.items[i] = item;
  }
  total(id) { return this.items.reduce((n, x) => n + (x?.typeId === id ? x.amount : 0), 0); }
}

class Block {
  constructor(location) { this.location = location; this.dimension = dimension; this.isValid = true; }
  get permutation() { return blocks.get(key(this.location)) ?? new Permutation("minecraft:air"); }
  get typeId() { return this.permutation.type.id; }
  setPermutation(p) {
    if (p.type.id === failPlacing.id) throw new Error("fake failure");
    blocks.set(key(this.location), p);
  }
  /** Tests put what is inside a block into `inventories`. */
  getComponent(name) {
    const container = name === "minecraft:inventory" && /chest|hopper|barrel/.test(this.typeId) ? (inventories.get(key(this.location)) ?? inventories.set(key(this.location), new Container(Array(this.typeId.endsWith("hopper") ? 5 : 27).fill(undefined))).get(key(this.location))) : undefined;
    return container && { container };
  }
  setType(id) { blocks.set(key(this.location), new Permutation(id)); }
}
export const setBlock = (p, id, states) => blocks.set(key(p), new Permutation(id, states));
export const getBlock = (x, y, z) => new Block({ x, y, z });

export const saved = new Map();
export const dropped = [];
export const dimension = {
  id: "overworld",
  loaded: () => true,
  getBlock: (p) => (dimension.loaded(p) ? new Block(p) : undefined),
  getEntities: ({ type, families }) => entities.filter((e) => e.isValid && (families ? families.every((f) => f === `slib_${e.typeId.split(":")[1]}`) : e.typeId === type)),
  spawnParticle(id, at, vars) { particles.push({ id, at, vars }); },
  playSound() {},
  getPlayers: () => players,
  spawnItem: (item) => dropped.push(item),
  spawnEntity(typeId, location) {
    const props = { "slib:layer": -1, "slib:rotation": 0, "slib:structure": 0, "slib:hover": 0, "slib:mirrored": false };
    const dynamic = {};
    const e = {
      id: String(nextId++), typeId, location, dimension, isValid: true,
      getProperty: (n) => props[n], setProperty: (n, v) => { props[n] = v; },
      getDynamicProperty: (n) => dynamic[n], setDynamicProperty: (n, v) => { dynamic[n] = v; },
      teleport(l) { e.location = { ...l }; }, triggerEvent() {}, getComponent: (n) => (n === "minecraft:is_tamed" && e.isTamed ? {} : undefined), remove() { e.isValid = false; },
    };
    entities.push(e);
    return e;
  },
};

export function addStructure(id, size, cells) {
  const map = new Map(cells.map(([x, y, z, type, states]) => [key({ x, y, z }), new Permutation(type, states)]));
  structures.set(id, { size: { x: size[0], y: size[1], z: size[2] }, getBlockPermutation: (p) => map.get(key(p)) });
}

export const players = [];
/** Script events that were sent, as [id, message]. */
export const sent = [];
export const events = { itemUse: [], playerInteractWithBlock: [], playerInteractWithEntity: [], entityHitEntity: [], beforeTouch: [], entityHurt: [], playerSpawn: [], buttons: [], swings: [], scripts: [], worldLoad: [] };
const system = {
  currentTick: 0,
  run: (f) => void f(),
  sendScriptEvent(id, message) { sent.push([id, message]); for (const f of events.scripts) f({ id, message }); },
  afterEvents: { scriptEventReceive: { subscribe: (f) => events.scripts.push(f) } },
  beforeEvents: { startup: { subscribe: (f) => startup.push(f) } },
  runJob(g) { jobs.add(g); return nextId++; },
  runInterval(f, ticks) { intervals.set(nextId, { f, ticks, left: ticks }); return nextId++; },
  clearRun(id) { intervals.delete(id); },
  waitTicks: async () => {},
  runTimeout(f, ticks) {
    const id = nextId++;
    intervals.set(id, { f: () => { intervals.delete(id); f(); }, ticks, left: ticks });
  },
};
/** Runs the game for a while. */
export async function tick(count = 1) {
  for (let i = 0; i < count; i++) {
    system.currentTick++;
    for (const g of [...jobs]) for (let n = 0; n < 500; n++) if (g.next().done) { jobs.delete(g); break; }
    for (const r of [...intervals.values()]) if (--r.left <= 0) { r.left = r.ticks; r.f(); }
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const server = {
  system, ItemStack, InputMode: { Touch: "Touch", Gamepad: "Gamepad", KeyboardAndMouse: "KeyboardAndMouse" }, ItemLockMode: { slot: "slot" }, InputButton: { Jump: "Jump", Sneak: "Sneak" }, ButtonState: { Pressed: "Pressed", Released: "Released" }, EasingType: { Linear: "Linear" }, EntitySwingSource: { Attack: "Attack", Mine: "Mine" }, InputPermissionCategory: { LateralMovement: 4, Jump: 6, Mount: 7 }, MolangVariableMap: class { setVector3(name, v) { this[name] = v; } setFloat(name, v) { this[name] = v; } }, BlockPermutation: Permutation, BlockTypes: { getAll: () => [] }, StructureSaveMode: { World: "World" }, GameMode: { Creative: "Creative", Survival: "Survival" },
  world: {
    getDynamicProperty: (k) => saved.get(k),
    setDynamicProperty: (k, v) => (v === undefined ? saved.delete(k) : saved.set(k, v)),
    structureManager: {
      get: (id) => structures.get(id),
      getWorldStructureIds: () => [...worldStructures.keys()],
      delete: (id) => worldStructures.delete(id),
      createFromWorld(id, _dimension, from, to, options) {
        if (worldStructures.has(id)) throw new Error("already exists");
        worldStructures.set(id, { from, to, options });
      },
    }, afterEvents: { playerInteractWithEntity: { subscribe: (f) => events.playerInteractWithEntity.push(f) }, entityHitEntity: { subscribe: (f) => events.entityHitEntity.push(f) }, worldLoad: { subscribe: (f) => events.worldLoad.push(f) }, entityLoad: { subscribe() {} }, entityHurt: { subscribe: (f) => events.entityHurt.push(f) }, playerSpawn: { subscribe: (f) => events.playerSpawn.push(f) }, playerSwingStart: { subscribe: (f) => events.swings.push(f) }, playerButtonInput: { subscribe: (f) => events.buttons.push(f) }, playerLeave: { subscribe() {} }, itemUse: { subscribe: (f) => events.itemUse.push(f) } },
    beforeEvents: { playerInteractWithBlock: { subscribe: (f) => events.playerInteractWithBlock.push(f) }, playerInteractWithEntity: { subscribe: (f) => events.beforeTouch.push(f) }, playerBreakBlock: { subscribe() {} } },
    sendMessage: (t) => messages.push(t),
    getAllPlayers: () => players },
};
class ActionFormData {
  buttons = [];
  title(t) { this.titleText = t; return this; }
  body(b) { this.bodyText = b; return this; }
  icons = [];
  button(b, icon) { this.buttons.push(b); this.icons.push(icon); return this; }
  show() { return new Promise((resolve) => forms.push({ ...this, resolve })); }
}
class ModalFormData {
  title(t) { this.titleText = t; return this; }
  textField(label) { this.label = label; return this; }
  show() { return new Promise((resolve) => forms.push({ ...this, resolve })); }
}
globalThis.__fake = { "@minecraft/server": server, "@minecraft/server-ui": { ActionFormData, ModalFormData, FormCancelationReason: { UserBusy: "UserBusy" } } };
export const STRUCTURE_LIST = (globalThis.__structures = []);

registerHooks({
  resolve(specifier, context, next) {
    if (globalThis.__fake[specifier]) return { url: `fake:${specifier}`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith("fake:")) {
      const name = url.slice(5);
      const source = Object.keys(globalThis.__fake[name]).map((k) => `export const ${k} = globalThis.__fake["${name}"].${k};`).join("\n");
      return { format: "module", source, shortCircuit: true };
    }
    if (url.endsWith("/scripts/structures.js")) {
      return { format: "module", source: "export const STRUCTURES = globalThis.__structures; export const ICONS = ['stone'];", shortCircuit: true };
    }
    return next(url, context);
  },
});
