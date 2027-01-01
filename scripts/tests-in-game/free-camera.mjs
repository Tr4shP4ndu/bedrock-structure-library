// A test for the game: what still works on a phone while the camera is away from the player? Makes dist/free-camera-test.mcaddon.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { ROOT } from "../lib/project.mjs";

const json = (value) => strToU8(JSON.stringify(value, null, 1));
const SCRIPT = `
import { ButtonState, InputButton, InputPermissionCategory, system, world } from "@minecraft/server";

const ITEM = "slibtest:camera";
const PART = 400; // ticks
/** @type {Map<string, any>} */
const tests = new Map();
const fresh = () => ({ look: 0, stick: 0, jump: 0, sneak: 0, use: 0, block: 0, swing: 0 });

function giveBack(player) {
  player.camera.clear();
  player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true);
}
const text = (r) => \`look \${Math.round(r.look)}, stick \${r.stick.toFixed(1)}, jump \${r.jump}, sneak \${r.sneak}, tap \${r.use}/\${r.block}/\${r.swing}\`;

function start(player) {
  const eye = player.getHeadLocation(), d = player.getViewDirection();
  tests.set(player.id, {
    began: system.currentTick, home: { ...player.location }, last: player.getRotation(), results: [fresh(), fresh()],
    cursor: { x: eye.x + d.x * 6, y: eye.y + 1, z: eye.z + d.z * 6 },
  });
  player.sendMessage("§bPart 1 of 2, 20 seconds.§r Look around, push the joystick, jump, sneak, and tap the screen.");
}

function finish(player, test) {
  tests.delete(player.id);
  giveBack(player);
  player.sendMessage(\`§aDone! Please send a picture of this.§r\\n1: \${text(test.results[0])}\\n2: \${text(test.results[1])}\\nInput: \${player.inputInfo.lastInputModeUsed}\`);
}

function update(player, test) {
  const passed = system.currentTick - test.began;
  if (passed >= PART * 2) return finish(player, test);
  const part = passed < PART ? 0 : 1;
  const result = test.results[part];
  if (passed === 0 || passed === 1) player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, false);
  if (test.part !== part) {
    test.part = part;
    if (part === 1) {
      player.inputPermissions.setPermissionCategory(InputPermissionCategory.Movement, true);
      player.sendMessage("§bPart 2 of 2, 20 seconds.§r The same again, please.");
    }
  }
  const turn = player.getRotation();
  result.look += Math.abs(turn.x - test.last.x) + Math.abs(((turn.y - test.last.y + 540) % 360) - 180);
  test.last = turn;
  const stick = player.inputInfo.getMovementVector();
  result.stick = Math.max(result.stick, Math.hypot(stick.x, stick.y));

  // The cursor follows the joystick, and the camera circles around the cursor.
  const yaw = (turn.y * Math.PI) / 180, pitch = (turn.x * Math.PI) / 180;
  test.cursor.x += (stick.x * Math.cos(yaw) - stick.y * Math.sin(yaw)) * 0.2;
  test.cursor.z += (stick.x * Math.sin(yaw) + stick.y * Math.cos(yaw)) * 0.2;
  const look = { x: -Math.sin(yaw) * Math.cos(pitch), y: -Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
  const { x, y, z } = test.cursor;
  player.camera.setCamera("minecraft:free", { location: { x: x - look.x * 8, y: y - look.y * 8, z: z - look.z * 8 }, rotation: turn });
  if (passed % 4 === 0) player.spawnParticle("minecraft:endrod", test.cursor);
  if (part === 1) {
    const { location: p } = player, { home } = test;
    if (Math.hypot(p.x - home.x, p.z - home.z) > 0.5) player.teleport(home);
  }
  player.onScreenDisplay.setActionBar(\`\${part + 1}: \${text(result)}  §7\${Math.ceil((PART * 2 - passed) / 20)}s\`);
}

const count = (player, name) => {
  const test = tests.get(player.id);
  if (test) test.results[test.part ?? 0][name]++;
  return !!test;
};
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const test = tests.get(player.id);
    if (!test) continue;
    try {
      update(player, test);
    } catch (e) {
      tests.delete(player.id);
      giveBack(player);
      player.sendMessage("§cThe test stopped: " + e);
    }
  }
}, 1);
world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
  if (!count(source, "use") && itemStack.typeId === ITEM) start(source);
});
world.afterEvents.playerSwingStart.subscribe(({ player }) => count(player, "swing"));
world.afterEvents.playerButtonInput.subscribe(({ player, button, newButtonState }) => {
  if (newButtonState === ButtonState.Pressed) count(player, button === InputButton.Jump ? "jump" : "sneak");
});
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  if (count(event.player, "block")) event.cancel = true;
});
world.beforeEvents.playerBreakBlock.subscribe((event) => {
  if (tests.has(event.player.id)) event.cancel = true;
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => tests.delete(playerId));
world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
  tests.delete(player.id);
  giveBack(player);
  if (initialSpawn) player.sendMessage("Camera Test: type §b/give @s slibtest:camera§r, hold it in an open place, and tap.");
});
`;
const id = (n) => `7d0c9a36-2f4b-4e0a-8f57-1c2b6ad3e50${n}`;
const files = {
  "manifest.json": json({
    format_version: 2,
    header: { name: "Free Camera Test", description: "Only for testing. Use it in a copy of a world.", uuid: id(1), version: [1, 0, 0], min_engine_version: [1, 26, 30] },
    modules: [{ type: "data", uuid: id(2), version: [1, 0, 0] }, { type: "script", language: "javascript", entry: "scripts/main.js", uuid: id(3), version: [1, 0, 0] }],
    dependencies: [{ module_name: "@minecraft/server", version: "2.8.0" }],
  }),
  "items/camera.json": json({ format_version: "1.21.90", "minecraft:item": {
    description: { identifier: "slibtest:camera", menu_category: { category: "items" } },
    components: { "minecraft:icon": "spyglass", "minecraft:display_name": { value: "Camera Test" }, "minecraft:max_stack_size": 1 },
  } }),
  "scripts/main.js": strToU8(SCRIPT),
};
const out = path.join(ROOT, "dist/free-camera-test.mcaddon");
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, zipSync({ camera_test: files }));
console.log(`Wrote ${out}`);
