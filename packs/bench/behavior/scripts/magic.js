import { MolangVariableMap } from "@minecraft/server";

/** @import { Block, Dimension, Vector3 } from "@minecraft/server" */

const ORBS_PER_STEP = 3;
const SPARKS_PER_STEP = 6;

/** Particles and sounds are only for show, so problems such as unloaded areas are ignored. @param {() => void} show */
function attempt(show) {
  try {
    show();
  } catch {
    // Nothing to do.
  }
}

/** @param {Dimension} dimension @param {string} id @param {Vector3} at @param {Record<string, Vector3>} [vectors] */
function particle(dimension, id, at, vectors = {}) {
  attempt(() => {
    const variables = new MolangVariableMap();
    for (const [name, v] of Object.entries(vectors)) variables.setVector3(`variable.${name}`, v);
    dimension.spawnParticle(id, at, variables);
  });
}

/** An orb of light that flies from one place to another, and a spark where it lands. @param {Dimension} dimension @param {Vector3} from @param {Vector3} to */
export function sendOrb(dimension, from, to) {
  particle(dimension, "slib:orb", from, { to: { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z } });
  particle(dimension, "slib:spark", to);
}

/** Picks up to `n` items, spread evenly. @template T @param {T[]} items @param {number} n */
const some = (items, n) => (items.length <= n ? items : Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]));

/**
 * The show for one step of a build: orbs fly out of the bench, new blocks sparkle, and two lights circle the build as it rises.
 * @param {Block} bench @param {Vector3[]} placed centers of the blocks placed in this step @param {{ min: Vector3, max: Vector3 }} area
 * @param {number} step @param {number} progress 0 to 1
 */
export function showStep(bench, placed, area, step, progress) {
  const { dimension, location: b } = bench;
  const from = { x: b.x + 0.5, y: b.y + 1.2, z: b.z + 0.5 };
  for (const p of some(placed, ORBS_PER_STEP)) {
    particle(dimension, "slib:orb", from, { to: { x: p.x - from.x, y: p.y - from.y, z: p.z - from.z } });
  }
  for (const p of some(placed, SPARKS_PER_STEP)) particle(dimension, "slib:spark", p);

  const last = placed.at(-1);
  if (last) {
    const middle = { x: (area.min.x + area.max.x) / 2, z: (area.min.z + area.max.z) / 2 };
    for (const angle of [step * 0.25, step * 0.25 + Math.PI]) {
      particle(dimension, "slib:spark", {
        x: middle.x + Math.cos(angle) * ((area.max.x - area.min.x) / 2 + 1),
        y: last.y,
        z: middle.z + Math.sin(angle) * ((area.max.z - area.min.z) / 2 + 1),
      });
    }
    if (step % 4 === 0) attempt(() => dimension.playSound("random.orb", from, { pitch: 0.7 + progress, volume: 0.4 }));
  }
}

/** Sparks burst from the top corners when a build is finished. @param {Dimension} dimension @param {{ min: Vector3, max: Vector3 }} area */
export function showFinish(dimension, { min, max }) {
  for (const x of [min.x, max.x]) for (const z of [min.z, max.z]) particle(dimension, "slib:burst", { x, y: max.y, z });
  const middle = { x: (min.x + max.x) / 2, y: max.y, z: (min.z + max.z) / 2 };
  particle(dimension, "slib:burst", middle);
  attempt(() => dimension.playSound("random.levelup", middle, { volume: 1 }));
}

/** Redstone dust around the bench's lever. @param {Dimension} dimension @param {Vector3} at @param {number} amount */
export function showLever(dimension, at, amount) {
  for (let i = 0; i < amount; i++) {
    const spread = () => (Math.random() - 0.5) * 0.3;
    attempt(() => dimension.spawnParticle("minecraft:redstone_torch_dust_particle", { x: at.x + spread(), y: at.y + spread(), z: at.z + spread() }));
  }
}

/** A small blue light that rises slowly. @param {Dimension} dimension @param {Vector3} at */
export const showBlueLight = (dimension, at) => particle(dimension, "slib:mote", at);

const MAX_MARKS = 100;
const MARK_RANGE = 64;
/** @param {number} x @param {number} y @param {number} z */
const cellKey = (x, y, z) => `${x},${y},${z}`;
/** Where the blocks of each list are, so this is worked out once per check. @type {WeakMap<Vector3[], Set<string>>} */
const placesOf = new WeakMap();

/**
 * Marks the blocks closest to each player, on the side the player sees. Marks far away are larger, so they can still be seen.
 * @param {Dimension} dimension @param {string} id @param {Vector3[]} blocks
 */
export function showMarks(dimension, id, blocks) {
  if (!blocks.length) return;
  const places = placesOf.get(blocks) ?? new Set(blocks.map((b) => cellKey(b.x, b.y, b.z)));
  placesOf.set(blocks, places);
  for (const player of dimension.getPlayers()) {
    const eye = player.getHeadLocation();
    const near = blocks
      .map((b) => {
        const [x, y, z] = [eye.x - b.x - 0.5, eye.y - b.y - 0.5, eye.z - b.z - 0.5];
        return { b, x, y, z, far: Math.hypot(x, y, z) };
      })
      .filter(({ far }) => far < MARK_RANGE)
      .sort((a, b) => a.far - b.far);
    let shown = 0;
    for (const { b, x, y, z, far } of near) {
      if (shown >= MAX_MARKS) break;
      const most = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
      const [sx, sy, sz] = [x, y, z].map((v) => (Math.abs(v) === most ? Math.sign(v) : 0));
      if (far > 1 && places.has(cellKey(b.x + sx, b.y + sy, b.z + sz))) continue; // behind another marked block
      shown++;
      const out = 0.6 / Math.max(most, 0.6); // just outside the block, toward the eye
      attempt(() => {
        const variables = new MolangVariableMap();
        variables.setFloat("variable.size", Math.min(0.5, 0.3 + far * 0.008));
        player.spawnParticle(id, { x: b.x + 0.5 + x * out, y: b.y + 0.5 + y * out, z: b.z + 0.5 + z * out }, variables);
      });
    }
  }
}
