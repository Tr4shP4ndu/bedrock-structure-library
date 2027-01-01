// A test for the game: which free camera is smooth on a phone, and do the joystick and taps work with it? Makes dist/free-camera-test-2.mcaddon.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { ROOT } from "../lib/project.mjs";

const json = (value) => strToU8(JSON.stringify(value, null, 1));
const SCRIPT = `
import { ButtonState, EasingType, EntityAttachPoint, InputButton, InputPermissionCategory, ItemStack, system, world } from "@minecraft/server";

const WAYS = { "slibtest:camera_a": "A", "slibtest:camera_b": "B" };
const CURSOR = "slibtest:cursor";
const REACH = 24;
const GLASS = "minecraft:light_blue_stained_glass";
/** @type {Map<string, any>} */
const sessions = new Map();

const held = (player) => player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId;
/** An entity stands on the floor of its cell. */
const spot = (cell) => ({ x: cell.x + 0.5, y: cell.y, z: cell.z + 0.5 });

function giveBack(player) {
  player.camera.clear();
  player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true);
}

function start(player, way) {
  const d = player.getViewDirection(), p = player.location;
  const cell = { x: Math.floor(p.x + d.x * 5), y: Math.floor(p.y), z: Math.floor(p.z + d.z * 5) };
  const cursor = player.dimension.spawnEntity(CURSOR, spot(cell));
  const session = { way, cursor, cell, at: spot(cell), home: p, last: player.getRotation(), moved: 0, tapped: system.currentTick, n: { look: 0, stick: 0, up: 0, down: 0, use: 0, block: 0, swing: 0 } };
  sessions.set(player.id, session);
  player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false);
  if (way === "A") {
    player.camera.setCamera("minecraft:follow_orbit");
    player.camera.attachToEntity({ entity: cursor, locator: EntityAttachPoint.Feet });
  }
  player.sendMessage("§bCamera " + way + "§r: joystick moves the blue block, jump is up, sneak is down, tap places glass. §ePick another slot to leave.");
}

function finish(player, session) {
  sessions.delete(player.id);
  if (session.cursor.isValid) session.cursor.remove();
  giveBack(player);
  const { n } = session;
  player.sendMessage("§aCamera " + session.way + ":§r look " + Math.round(n.look) + ", stick " + n.stick.toFixed(1) + ", up " + n.up + ", down " + n.down + ", tap " + n.use + "/" + n.block + "/" + n.swing);
}

function move(session, x, y, z) {
  const next = { x: session.cell.x + x, y: session.cell.y + y, z: session.cell.z + z }, { home } = session;
  if (Math.max(Math.abs(next.x - home.x), Math.abs(next.y - home.y), Math.abs(next.z - home.z)) <= REACH) session.cell = next;
}

function update(player, session) {
  if (WAYS[held(player)] !== session.way || !session.cursor.isValid) return finish(player, session);
  const { n } = session, turn = player.getRotation();
  n.look += Math.abs(turn.x - session.last.x) + Math.abs(((turn.y - session.last.y + 540) % 360) - 180);
  session.last = turn;

  // The joystick goes one block at a time, seen from the camera. Its x is positive to the left.
  const stick = player.inputInfo.getMovementVector(), yaw = (turn.y * Math.PI) / 180;
  const push = Math.hypot(stick.x, stick.y);
  n.stick = Math.max(n.stick, push);
  if (push > 0.4 && system.currentTick - session.moved >= 4) {
    session.moved = system.currentTick;
    const x = (stick.x * Math.cos(yaw) - stick.y * Math.sin(yaw)) / push, z = (stick.x * Math.sin(yaw) + stick.y * Math.cos(yaw)) / push;
    if (Math.abs(x) > Math.abs(z)) move(session, Math.sign(x), 0, 0);
    else move(session, 0, 0, Math.sign(z));
  }
  const goal = spot(session.cell), { at } = session;
  for (const k of ["x", "y", "z"]) at[k] += (goal[k] - at[k]) * 0.4;
  session.cursor.teleport(at);

  if (session.way === "B") {
    const pitch = (turn.x * Math.PI) / 180, far = 9;
    const look = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
    player.camera.setCamera("minecraft:free", {
      location: { x: at.x - look.x * far, y: at.y + 0.5 - look.y * far, z: at.z - look.z * far }, rotation: turn, easeOptions: { easeTime: 0.1, easeType: EasingType.Linear },
    });
  }
  const { x, y, z } = session.cell;
  player.onScreenDisplay.setActionBar("§b" + x + ", " + y + ", " + z + "  §7Pick another slot to leave");
}

/** Places glass, or takes it away again. One tap can arrive as several events. */
function tap(player, name) {
  const session = sessions.get(player.id);
  if (!session) return false;
  session.n[name]++;
  if (system.currentTick - session.tapped < 6) return true;
  session.tapped = system.currentTick;
  const block = player.dimension.getBlock(session.cell);
  if (block?.typeId === "minecraft:air") block.setType(GLASS);
  else if (block?.typeId === GLASS) block.setType("minecraft:air");
  return true;
}

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const session = sessions.get(player.id);
    if (!session) continue;
    try {
      update(player, session);
    } catch (e) {
      finish(player, session);
      player.sendMessage("§cThe camera stopped: " + e);
    }
  }
}, 1);
world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  const way = WAYS[itemStack.typeId];
  if (!way || tap(source, "use")) return;
  try {
    start(source, way);
  } catch (e) {
    const session = sessions.get(source.id);
    if (session) finish(source, session);
    source.sendMessage("§cCamera " + way + " can't start: " + e);
  }
});
world.afterEvents.playerSwingStart.subscribe(({ player }) => { tap(player, "swing"); });
world.afterEvents.playerButtonInput.subscribe(({ player, button, newButtonState }) => {
  const session = sessions.get(player.id);
  if (!session || newButtonState !== ButtonState.Pressed) return;
  const isUp = button === InputButton.Jump;
  session.n[isUp ? "up" : "down"]++;
  move(session, 0, isUp ? 1 : -1, 0);
});
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  if (!sessions.has(event.player.id)) return;
  event.cancel = true;
  system.run(() => tap(event.player, "block"));
});
world.beforeEvents.playerBreakBlock.subscribe((event) => {
  if (sessions.has(event.player.id)) event.cancel = true;
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
  const cursor = sessions.get(playerId)?.cursor;
  if (cursor?.isValid) cursor.remove();
  sessions.delete(playerId);
});
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  const session = sessions.get(player.id);
  if (session) finish(player, session);
  if (!initialSpawn) return;
  giveBack(player);
  for (const cursor of player.dimension.getEntities({ type: CURSOR })) cursor.remove(); // left from a closed game
  const bag = player.getComponent("minecraft:inventory")?.container;
  for (const id of Object.keys(WAYS)) {
    let has = false;
    for (let i = 0; i < (bag?.size ?? 0); i++) if (bag?.getItem(i)?.typeId === id) has = true;
    if (!has) bag?.addItem(new ItemStack(id, 1));
  }
  player.sendMessage("Camera test: hold Camera A or Camera B in an open place, and tap.");
});
`;
const id = (n) => `7d0c9a36-2f4b-4e0a-8f57-1c2b6ad3e52${n}`;
const manifest = (kind, modules, dependencies) => json({
  format_version: 2,
  header: { name: "Free Camera Test 2", description: "Only for testing. Use it in a copy of a world.", uuid: id(kind), version: [1, 0, 0], min_engine_version: [1, 26, 30] },
  modules: modules.map((m, i) => ({ ...m, uuid: id(kind + i + 1), version: [1, 0, 0] })), dependencies,
});
const item = (letter, icon) => json({ format_version: "1.21.90", "minecraft:item": {
  description: { identifier: `slibtest:camera_${letter}`, menu_category: { category: "items" } },
  components: { "minecraft:icon": icon, "minecraft:display_name": { value: `Camera ${letter.toUpperCase()}` }, "minecraft:max_stack_size": 1 },
} });
const FACES = ["north", "south", "east", "west", "up", "down"];
const behavior = {
  "manifest.json": manifest(1, [{ type: "data" }, { type: "script", language: "javascript", entry: "scripts/main.js" }], [{ module_name: "@minecraft/server", version: "2.8.0" }, { uuid: id(5), version: [1, 0, 0] }]),
  "items/camera_a.json": item("a", "spyglass"),
  "items/camera_b.json": item("b", "stick"),
  "entities/cursor.json": json({ format_version: "1.21.50", "minecraft:entity": {
    description: { identifier: "slibtest:cursor", is_spawnable: false, is_summonable: true },
    components: {
      "minecraft:health": { value: 1, max: 1 }, "minecraft:damage_sensor": { triggers: [{ cause: "all", deals_damage: "no" }] },
      "minecraft:collision_box": { width: 0.01, height: 0.01 }, "minecraft:physics": { has_gravity: false, has_collision: false },
      "minecraft:pushable": { is_pushable: false, is_pushable_by_piston: false },
    },
  } }),
  "scripts/main.js": strToU8(SCRIPT),
};
const resource = {
  "manifest.json": manifest(5, [{ type: "resources" }], [{ uuid: id(1), version: [1, 0, 0] }]),
  "models/entity/slibtest_cursor.geo.json": json({ format_version: "1.12.0", "minecraft:geometry": [{
    description: { identifier: "geometry.slibtest.cursor", texture_width: 16, texture_height: 16, visible_bounds_width: 3, visible_bounds_height: 3, visible_bounds_offset: [0, 0.5, 0] },
    bones: [{ name: "all", pivot: [0, 0, 0], cubes: [{ origin: [-8.2, -0.2, -8.2], size: [16.4, 16.4, 16.4], uv: Object.fromEntries(FACES.map((f) => [f, { uv: [0, 0], uv_size: [16, 16] }])) }] }],
  }] }),
  "render_controllers/slibtest_cursor.json": json({ format_version: "1.8.0", render_controllers: { "controller.render.slibtest.cursor": {
    geometry: "Geometry.default", materials: [{ "*": "Material.default" }], textures: ["Texture.default"], ignore_lighting: true,
  } } }),
  "entity/slibtest_cursor.entity.json": json({ format_version: "1.10.0", "minecraft:client_entity": { description: {
    identifier: "slibtest:cursor", materials: { default: "entity_alphablend" }, textures: { default: "textures/blocks/glass_light_blue" },
    geometry: { default: "geometry.slibtest.cursor" }, render_controllers: ["controller.render.slibtest.cursor"],
  } } }),
};
const out = path.join(ROOT, "dist/free-camera-test-2.mcaddon");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, zipSync({ camera_test_behavior: behavior, camera_test_resource: resource }));
console.log(`Wrote ${out}`);
