# Build Library

An iPhone app that copies builds out of your Minecraft Bedrock worlds and turns them into packs, right on the phone. You can then see a build as a hologram in survival, and even have it built for you.

1. Export a world from Minecraft and open it in the app.
2. Choose a build on the map, trim it in 3D and save it. The map can also show the world in 3D, at the same place. **Places** lists everything you built, however far apart.
3. Tap **Add to Minecraft**. Get the **Structure Bench** once, and make a small **builds pack** whenever you have something new. Turn on both in your world. The bench shows holograms, keeps materials, checks for mistakes and can build for you. It contains a behavior pack, so it **turns off achievements** in worlds that use it.

Making a builds pack again replaces that pack in Minecraft. You can have several, such as Farms and Castle, and use them together.

The bench can also be made on a computer or by GitHub, without the app. Then the builds in `structures/` are inside it.

## Put the app on your iPhone
You need a Mac with Xcode and Node.js 22 or newer. The app needs iOS 18 or newer, and its source is in `app/`.

1. Run `npm install`, then `npm run build:app-engine`. Run the second one again after changing `packs/bench`, `scripts/lib` or `app/engine`.
2. Put `DEVELOPMENT_TEAM = <your team ID>` in `app/Local.xcconfig`.
3. Open `app/BuildLibrary.xcodeproj` and run it on your iPhone.

After that, `npm run phone` is enough: it updates the app and the add-on inside it on the iPhone connected to your Mac. This version also has **Everything in one** under **Add to Minecraft**, which puts your builds inside the bench for quick testing.

Minecraft's textures are downloaded from Mojang's [bedrock-samples](https://github.com/Mojang/bedrock-samples) when first needed, and kept. They are not part of this repository. Without internet the first time, everything still works, in plain colors.

## Without the app: add a structure to this repository
1. Put the file in `structures/`, named like `stone-bridge.mcstructure` (lowercase letters, numbers, `-`, `_`).
2. Optional: add `stone-bridge.json` with `title`, `author` and `description`.
3. Push to `main`. GitHub checks the files and publishes a release containing the add-on.

### Bring builds over from a world
This works from iPhone, which can no longer export `.mcstructure` files.

1. **Copy the world first**, and use the copy: the Structure Bench turns off achievements in worlds that use it.
2. Turn on the Structure Bench in the copy and get a **Blueprint Scanner** (paper above lapis lazuli above a stick, or the creative menu).
3. Tap two opposite corners of a build, adjust the height, then choose **Save this region** and name it.
4. In the world's settings, export the world, and send the `.mcworld` file to a computer.
5. Run `npm run import -- "My World.mcworld"`, then push the new files in `structures/`.

Structures saved with Structure Blocks are imported too. Only the structures are copied, not the rest of the world, but they include sign text and chest contents, so check before publishing. Never upload the `.mcworld` file itself to a public repository.

## Structure Bench
`structure-bench.mcaddon` adds a craftable bench that shows a hologram, lists materials, checks for mistakes and builds for you. It needs Minecraft 26.30 or newer and no experiments. It contains a behavior pack, so **it turns off achievements** in worlds that use it.

- **Crafting:** the bench is powerful, so it is expensive. In a crafting table, from top to bottom:

  | | | |
  |---|---|---|
  | Diamond | Paper | Diamond |
  | Block of Redstone | Chest | Block of Redstone |
  | Any planks | Netherite Ingot | Any planks |
- Tap a part of the bench to use it. Its name shows above the hotbar when you aim at it:
  - **Blueprint:** choose a build. **Move, turn and more** opens the full menu, where you can also switch to simple menus if a game update breaks the book and chest screens.
  - **Drawer, or anywhere below the table top:** see what is in storage and what is still needed, and put items in. The drawer looks fuller as it fills, so everyone nearby can see it.
  - **Torch lever:** start building, or stop.
  - **Wand and scanner:** take them, or put them back.
- The **materials board** beside the bench shows what the build needs, 8 items at a time, most needed first. Each has a live count, such as 12/64, and a green tick once there is enough. Aim at the **arrows at its sides** and tap to turn the page (up to 8 pages). Tap anywhere else on it to put in the item you hold, or to open the storage. It needs two free blocks next to the bench and can be hidden in the full menu.
- Little glowing **workers** in construction helmets fly around the hologram with tiny wands, gather where blocks are being placed, and cheer when the build is finished. **Hide workers** in the full menu sends them away.
- **Little fellas:** when a build of 30 blocks or more is finished, a worker may come and hover by the bench for five minutes. The first one always comes, later ones 1 in 4 times. Give it an **Amethyst Shard** and it stays with you: it follows you, and tapping it lets it sit on its cushion and wait. Nothing can hurt it. There is a spawn egg in Creative, where you can also let your own go by sneaking and hitting it. **Stop little fellas visiting** in the full menu turns the visits off for the whole world.
- **Free Camera:** sneak and tap your little fella to build together. It starts where it is, or select an area with the Blueprint Scanner and choose **Build here with the free camera**. You stay where you are while your little fella flies around with a glowing box and places your blocks. Afterwards it sits or follows you as before. Soft dots show where the camera can't go further, when that is near. To fly: the joystick moves it, hold jump to go up, and sneak to go down. Pick a block in your hotbar and tap to place it, from your own items. The attack button turns the block, and the yellow arrow shows where its front will point. Picking the same block again turns it too. Every kind of block stays the way you turned it until you turn it again. Tap a block you placed to take it away again: it goes back to your inventory, but in Survival you need the right tool, which wears down as usual. A tool that is about to break is left alone. In Survival, blocks that were not placed with the camera stay, and so do yours once you leave it. In Creative you can turn and take away any block, except a bench or something with items inside. Beds, cushions, doors and signs have to be placed by hand. To leave, pick the red door that is in your hotbar while the camera is on. If your hotbar is full, up to two items move to the rest of your inventory until then. With a controller, the shoulder buttons go through your blocks and the red door, and the buttons for placing and attacking place and turn. In Survival your little fella has to be within 24 blocks.
- When blocks are in the way, the box around the hologram gets **red** edges, the blocks get white crosses, and players nearby see how many are left to clear. Blocks that only need turning get a **yellow arrow**. The box is **light blue** for a moment when the build is finished.
- Holograms use the textures from your own game, so they follow your texture packs, with a light blue tint. **Show block colors** in the full menu removes the tint. Pictures in the menus and on the board always have Minecraft's default look.
- **Containers:** auto-build also fills chests, barrels, hoppers, furnaces and the like with what they held when the build was saved. It uses your items, or none in Creative. Blocks come first, so missing contents never stop a build: add them later and pull the lever again. Potions, enchanted gear and other special items are left for you, and **Leave containers empty** in the full menu turns this off.
- Sneak and tap the bench to put in everything you carry that the build needs. Named items are never taken.
- **Blueprint Wand** (lapis lazuli above a stick): tap a bench to select it, then aim at the gizmo on its hologram. Tap an arrow to grab it, look around to drag, and tap to drop. The yellow handle rotates, the purple one mirrors left to right as you see it, and the white cube carries the hologram to where you look. Sneak and tap while dragging to undo.
- **Take items out** returns everything. Breaking the bench drops what is inside.
- Items are taken one block at a time, so you can stop and carry on later.
- Existing blocks are never replaced.
- Place these yourself: liquids, waterlogging, beds, banners, shulker boxes, flower pots and a few others. Sign text is not copied.

## Build the packs on a computer
Needs Node.js 22 or newer.

```sh
npm install
npm test
npm run build:bench
```

## Credits
Minecraft's textures belong to Mojang. The pictures of builds and items in packs made here are drawn with them, and a few blocks' textures are copied, so check Mojang's rules before you sell or publish a pack. This project is not made or approved by Mojang or Microsoft.
