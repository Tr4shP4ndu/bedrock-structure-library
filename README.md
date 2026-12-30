# Bedrock Structure Library

Turns `.mcstructure` files into a Minecraft Bedrock pack that shows them as holograms to build from in survival.

## Add a structure
1. Put the file in `structures/`, named like `stone-bridge.mcstructure` (lowercase letters, numbers, `-`, `_`).
2. Optional: add `stone-bridge.json` with `title`, `author` and `description`.
3. Push to `main`. GitHub checks the files and publishes a release containing both packs.

## Use it on iPhone
1. Download `structure-guide.mcpack` from the latest release and open it in Minecraft.
2. Turn it on under the world's **Resource Packs**, then place an armor stand.

| Hold this item | Action |
|---|---|
| Arrow | Change structure |
| Stick | Move hologram |
| Copper ingot | Rotate hologram |
| Leather / feather | Next / previous layer |
| Flint | Change layer mode |
| Iron ingot | Check for mistakes |
| Amethyst shard | Change transparency |
| Brick | Show or hide |

The Guide pack contains no behavior pack and needs no experiments.

## Structure Bench
`structure-bench.mcaddon` adds a craftable bench (paper, lapis lazuli, paper above any planks, chest, planks) that shows a hologram, lists materials, checks for mistakes and builds for you. It needs Minecraft 26.30 or newer and no experiments. It contains a behavior pack, so **it turns off achievements** in worlds that use it. Don't use it together with the Guide pack.

- The bench stores materials itself. Tap it with a needed material in your hand, or use **Feed from my inventory**. It only takes what the build still needs, and never takes named items.
- **Blueprint Wand** (lapis lazuli above a stick): tap a bench to select it, then aim at the gizmo on its hologram. Tap an arrow to grab it, look around to drag, and tap to drop. The yellow handle rotates, the purple one mirrors left to right as you see it, and the white cube carries the hologram to where you look. Sneak and tap while dragging to undo.
- **Take items out** returns everything. Breaking the bench drops what is inside.
- Items are taken one block at a time, so you can stop and carry on later.
- Existing blocks are never replaced.
- Place these yourself: liquids, waterlogging, beds, banners, shulker boxes, flower pots and a few others. Sign text and chest contents are not copied.

## Build locally
Needs Node.js 22 or newer.

```sh
npm install
npx playwright install --only-shell chromium
npm test
npm run build:guide -- --preview
npm run build:bench
```

## Credits and license
Holograms are made with [HoloPrint](https://github.com/SuperLlama88888/holoprint) by SuperLlama88888. Generated packs are licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): share them freely with credit, but never sell them or put them behind ads. The Guide pack changes only the pack's IDs and version. The Structure Bench reuses HoloPrint's generated models and textures on its own entity.
