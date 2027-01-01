// Taking a block away in Survival: it needs the right tool, which wears down like it does by hand.

/** @import { BlockPermutation, ItemStack, Player } from "@minecraft/server" */
/** @typedef {{ slot: number, item: ItemStack, tier: number, left: number }} Tool `left` is how many more blocks it can take, and Infinity if it never wears down */

const KINDS = ["pickaxe", "axe", "shovel", "hoe", "shears", "sword"];
/** @type {Record<string, number>} */
const TIERS = { wooden: 0, golden: 0, stone: 1, copper: 1, iron: 2, diamond: 3, netherite: 4 };
const TIER_NAMES = ["", "stone", "iron", "diamond", "netherite"];

/** What a block needs, or undefined if a hand is enough. @param {BlockPermutation} block */
export function toolFor(block) {
  const kinds = KINDS.filter((kind) => block.hasTag(`minecraft:is_${kind}_item_destructible`));
  if (!kinds.length) return undefined;
  const tier = ["diamond", "iron", "stone"].find((name) => block.hasTag(`minecraft:${name}_tier_destructible`));
  return { kinds, tier: tier ? TIERS[tier] : 0 };
}

/** With "a" or "an". @param {{ kinds: string[], tier: number }} need */
export function toolName({ kinds, tier }) {
  const name = [TIER_NAMES[tier], kinds[0]].filter(Boolean).join(" ");
  return name === "shears" ? name : `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

/** @param {ItemStack} item */
function kindOf(item) {
  const [, material, kind] = /(?:^|[:_])(?:([a-z]+)_)?(pickaxe|axe|shovel|hoe|shears|sword)$/.exec(item.typeId) ?? [];
  return kind ? { kind, tier: kind === "shears" ? 4 : TIERS[material] ?? 0 } : undefined;
}

/** The simplest tool the player carries that can do it. One that would break is left alone. @param {Player} player @param {{ kinds: string[], tier: number }} need @returns {Tool | undefined} */
export function findTool(player, need) {
  const container = player.getComponent("minecraft:inventory")?.container;
  /** @type {Tool | undefined} */
  let best;
  for (let slot = 0; slot < (container?.size ?? 0); slot++) {
    const item = container?.getItem(slot), tool = item && kindOf(item);
    if (!item || !tool || !need.kinds.includes(tool.kind) || tool.tier < need.tier) continue;
    const wear = item.getComponent("minecraft:durability");
    const left = !wear || wear.unbreakable ? Infinity : wear.maxDurability - wear.damage - 1;
    if (left > 0 && (!best || tool.tier < best.tier || (tool.tier === best.tier && left < best.left))) best = { slot, item, tier: tool.tier, left };
  }
  return best;
}

/** Wears a tool down by one block. Unbreaking helps as usual. @param {Player} player @param {Tool} tool */
export function wearTool(player, { slot, item, left }) {
  const wear = item.getComponent("minecraft:durability");
  if (!wear || left === Infinity) return;
  const unbreaking = Math.min(3, item.getComponent("minecraft:enchantable")?.getEnchantment("unbreaking")?.level ?? 0);
  if (Math.random() * 100 >= wear.getDamageChance(unbreaking)) return;
  wear.damage += 1;
  player.getComponent("minecraft:inventory")?.container?.setItem(slot, item);
}
