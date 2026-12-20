# prismarine-viewer

Web based viewer for servers and bots

[![NPM version](https://img.shields.io/npm/v/prismarine-viewer.svg)](http://npmjs.com/package/prismarine-viewer)
[![Build Status](https://img.shields.io/github/actions/workflow/status/PrismarineJS/prismarine-viewer/ci.yml.svg?label=CI&logo=github&logoColor=lightgrey)](https://github.com/PrismarineJS/prismarine-viewer/actions?query=workflow%3A%22CI%22)
[![Discord](https://img.shields.io/badge/chat-on%20discord-brightgreen.svg)](https://discord.gg/GsEFRM8)
[![Gitter](https://img.shields.io/badge/chat-on%20gitter-brightgreen.svg)](https://gitter.im/PrismarineJS/general)
[![Irc](https://img.shields.io/badge/chat-on%20irc-brightgreen.svg)](https://irc.gitter.im/)
[![Issue Hunt](https://github.com/BoostIO/issuehunt-materials/blob/master/v1/issuehunt-shield-v1.svg)](https://issuehunt.io/r/PrismarineJS/prismarine-viewer)

[![Try it on gitpod](https://img.shields.io/badge/try-on%20gitpod-brightgreen.svg)](https://gitpod.io/#https://github.com/PrismarineJS/prismarine-viewer)

## The real game, this fork and the original, side by side

| Minecraft 26.1.2 | This fork | Original prismarine-viewer |
|:---:|:---:|:---:|
| <img src="docs/comparison/armour-game.jpg" width="280" alt="Players: skins, armour, trims, held items, sneaking, blocking (Minecraft)"> | <img src="docs/comparison/armour-fork.jpg" width="280" alt="Players: skins, armour, trims, held items, sneaking, blocking (this fork)"> | <img src="docs/comparison/armour-original.jpg" width="280" alt="Players: skins, armour, trims, held items, sneaking, blocking (original prismarine-viewer)"> |
| **Players**: skins, armour, trims, held items, sneaking, blocking | | |
| <img src="docs/comparison/mobs-game.jpg" width="280" alt="Mobs in armour, mid-swing (Minecraft)"> | <img src="docs/comparison/mobs-fork.jpg" width="280" alt="Mobs in armour, mid-swing (this fork)"> | <img src="docs/comparison/mobs-original.jpg" width="280" alt="Mobs in armour, mid-swing (original prismarine-viewer)"> |
| **Mobs** in armour, mid-swing | | |
| <img src="docs/comparison/chests-game.jpg" width="280" alt="Chests opening (and pots behind them) (Minecraft)"> | <img src="docs/comparison/chests-fork.jpg" width="280" alt="Chests opening (and pots behind them) (this fork)"> | <img src="docs/comparison/chests-original.jpg" width="280" alt="Chests opening (and pots behind them) (original prismarine-viewer)"> |
| **Chests** opening (and pots behind them) | | |
| <img src="docs/comparison/underwater-game.jpg" width="280" alt="Water, sea plants and fog (Minecraft)"> | <img src="docs/comparison/underwater-fork.jpg" width="280" alt="Water, sea plants and fog (this fork)"> | <img src="docs/comparison/underwater-original.jpg" width="280" alt="Water, sea plants and fog (original prismarine-viewer)"> |
| **Water**, sea plants and fog | | |
| <img src="docs/comparison/torchlight-game.jpg" width="280" alt="Light from a torch, smooth shading, a bed and a chest (Minecraft)"> | <img src="docs/comparison/torchlight-fork.jpg" width="280" alt="Light from a torch, smooth shading, a bed and a chest (this fork)"> | <img src="docs/comparison/torchlight-original.jpg" width="280" alt="Light from a torch, smooth shading, a bed and a chest (original prismarine-viewer)"> |
| **Light** from a torch, smooth shading, a bed and a chest | | |
| <img src="docs/comparison/dusk-game.jpg" width="280" alt="Dusk in a village (Minecraft)"> | <img src="docs/comparison/dusk-fork.jpg" width="280" alt="Dusk in a village (this fork)"> | <img src="docs/comparison/dusk-original.jpg" width="280" alt="Dusk in a village (original prismarine-viewer)"> |
| **Dusk** in a village | | |
| <img src="docs/comparison/rain-game.jpg" width="280" alt="Rain at the edge of a forest (Minecraft)"> | <img src="docs/comparison/rain-fork.jpg" width="280" alt="Rain at the edge of a forest (this fork)"> | <img src="docs/comparison/rain-original.jpg" width="280" alt="Rain at the edge of a forest (original prismarine-viewer)"> |
| **Rain** at the edge of a forest | | |
| <img src="docs/comparison/names-game.jpg" width="280" alt="Name tags, default skins, sneaking (Minecraft)"> | <img src="docs/comparison/names-fork.jpg" width="280" alt="Name tags, default skins, sneaking (this fork)"> | <img src="docs/comparison/names-original.jpg" width="280" alt="Name tags, default skins, sneaking (original prismarine-viewer)"> |
| **Name tags**, default skins, sneaking | | |

The same views of the same world: the first column is the real Minecraft client, the last is upstream's
master (`8a3ce60`) with the same 26.1 textures. What moves is held at one moment in the first two (upstream
has no such setting, nor the animations). `test/screenshots` takes such pictures of some 920 views and
measures the difference.

Supports versions 1.8.8, 1.9.4, 1.10.2, 1.11.2, 1.12.2, 1.13.2, 1.14.4, 1.15.2, 1.16.1, 1.16.4, 1.17.1, 1.18.1, 1.19, 1.20.1, 1.21.1, 1.21.4. Other versions of the same major (e.g. 1.21.8) render with the textures and models of the closest supported one.

## This fork

This fork draws Minecraft 26.1.x the way the game's own client draws it, checked view by view against
screenshots of the real client (`test/screenshots`). Beside upstream's features it adds:

- **The game's own data.** Day and night, the sky, sun, moon, stars, clouds, fog, rain and snow follow
  the game's timeline and dimension files, and each biome its own colours, read from the server JAR
  (`npm run game-data`, below). Entities, block entities and items are drawn from the game's own models,
  which the real client writes down about itself (`test/screenshots`, `models`).
- **Light and terrain as the game draws them.** Per-face block and sky light through the game's lightmap,
  smooth lighting as its ambient occlusion works it out, relighting around block changes, fluids, block
  model details, atlas sampling, cut-out and blended layers (the list under "Drawn as the game draws it").
- **What entities do, wear and hold.** Armour (dyed, trimmed, on young and old), items in the hands and on
  the head, the swing of an arm, the red of being hurt, idle arms, name tags in the game's font, and blocks
  that move: chests, shulker boxes, bells, pots, the enchanting table's book.
- **A headless renderer process.** `lib/renderProcess.js` renders beside a bot without holding up its
  event loop, and answers frames as PNG or JPEG ("Rendering beside a bot without slowing it").
- **Speed.** Terrain meshed some fifteen times as fast, nearest first, and only what can be seen drawn ("Speed",
  below).
- **The web viewer gets the same data.** `mineflayer(bot, { ...readGameData(dir) })` serves the models file
  to the page and sends it the timeline, dimension, biome colours, time and weather.
- **Tests.** Unit tests for each of these (`npm run unitTest`), and the screenshot tests against the real
  client, of the headless renderer and of the web viewer's page.

## Install

```bash
npm install prismarine-viewer
```

This fork from GitHub: `npm install github:builderpepc/prismarine-viewer`.

## The game's data

The viewer draws with defaults where it is not given the game's own data (constant daylight, older biome
tints, built-in entity shapes). The data is Mojang's and is generated on your machine, never shipped:

```bash
npm run game-data -- 26.1.2        # the day and moon timelines, dimension types and biomes, from the
                                   # official server JAR, into game-data/26.1.2/data/minecraft/
cd test/screenshots && npm install && npm run shots -- models
                                   # the game's own models, written by the real client: game-data/26.1.2/models.json
```

Run the second again after an update of the viewer that says so: it warns of a models file of an older format
(players' models, armour and held items need the current one).

The second needs what the screenshot tests need (a JDK 25, `xvfb-run`; `test/screenshots/README.md`).
`readGameData(dir)` reads such a folder into the options `mineflayer(bot, options)` and the renderer
process take (`{ timeline, moon, dimension, dimensions, biomes, models }`; whatever is missing is left out):

```js
const { mineflayer: mineflayerViewer, readGameData } = require('prismarine-viewer')
mineflayerViewer(bot, { port: 3007, ...readGameData('game-data/26.1.2') })
```

## Example

```js
const mineflayer = require('mineflayer')
const mineflayerViewer = require('prismarine-viewer').mineflayer

const bot = mineflayer.createBot({
  username: 'Bot'
})

bot.once('spawn', () => {
  mineflayerViewer(bot, { port: 3000 }) // Start the viewing server on port 3000

  // Draw the path followed by the bot
  const path = [bot.entity.position.clone()]
  bot.on('move', () => {
    if (path[path.length - 1].distanceTo(bot.entity.position) > 1) {
      path.push(bot.entity.position.clone())
      bot.viewer.drawLine('path', path)
    }
  })
})
```

More examples:

* First person bot [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/firstperson_bot.js)
* Record view as video file [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/headless.js)
* Streaming video to a python script [example](https://github.com/PrismarineJS/prismarine-viewer/tree/master/examples/python)
* Visualize a world, without a bot [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/standalone.js)
* Visualize the world coming from a proxy [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/proxy.js)
* Click to move [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/clickmove.js)
* Use the core api for viewing worlds [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/core)
* Create an electron app with viewer [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/electron)
* Create a fully front end viewer with an in memory world [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/standalone)
* A minecraft web client example, using mineflayer and a websocket proxy [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/web_client)
* Export parts of worlds as screenshot or 3d models [example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/exporter)

## Projects using prismarine-viewer

* [prismarine-web-client](https://gitlab.com/PrismarineJS/prismarine-web-client) A minecraft client in your browser


## API

### prismarine-viewer

#### viewer

The core rendering library. It provides Viewer and WorldView which together make it possible to render a minecraft world.
Check its [API](viewer/README.md)

#### mineflayer

Serve a webserver allowing to visualize the bot surrounding, in first or third person. Comes with drawing functionnalities.

```js
const { mineflayer } = require('prismarine-viewer')
```

Options:
* `viewDistance` the render distance, in chunks, default: `6`. The same number as the game's: that many chunks
  along each axis, with round corners, and fog at the edge. More takes longer to load and draw and more memory
  (about with its square). It cannot show more than the bot has been sent: see the server's `view-distance` and
  mineflayer's own `viewDistance`. `bot.viewer.setViewDistance(chunks)` changes it while the viewer runs
* `firstPerson` is the view first person ? default: `false`
* `port` the port for the webserver, default: `3000`
* `prefix` a path the server's routes sit under; `host` the interface it listens on (all by default)
* `lookUpProfiles` look up the skins of players' heads that name a player without their skin, from Mojang's
  API and session server, as the game does online; default: `false` (the default skin for the id or name)
* the game's own data, as the headless renderer (`lib/renderProcess.js`) takes it, all optional: `models`
  (the models file's path: the page fetches it from `models.json` beside itself, compressed, before it
  connects), `timeline` and `moon` (the day and moon timelines), `dimension` (the dimension type),
  `dimensions` (every dimension type by name: the page then draws the one the bot is in, with the nether's
  and the end's own sky, fog and light), `biomes` (the biome files by name). With them the page draws
  entities, block entities and items with the game's models, and the time of day, weather, sky, fog and
  biome colours the bot is in; without them, the built-in shapes in constant daylight (`lib/webGameData.js`,
  `lib/pageGameData.js`)

Players are rendered with their skin, wide or slim, and cape when the server sends skin data (online-mode servers).

[example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/bot.js)

#### standalone

Serve a webserver allowing to visualize a world.

```js
const { standalone } = require('prismarine-viewer')
```

Options:
* `version` the version to use, default: `1.13.2`
* `generator` a world generator function, default: `(x, y, z) => 0`
* `center` a vec3 to center the view on, default: `new Vec3(0, 0, 0)`
* `viewDistance` view radius, in chunks, default: `4`
* `port` the port for the webserver, default: `3000`
* `prefix` a path the server's routes sit under; `host` the interface it listens on (all by default)
* the game's own data, as the headless renderer (`lib/renderProcess.js`) takes it, all optional: `models`
  (the models file's path: the page fetches it from `models.json` beside itself, compressed, before it
  connects), `timeline` and `moon` (the day and moon timelines), `dimension` (the dimension type),
  `dimensions` (every dimension type by name: the page then draws the one the bot is in, with the nether's
  and the end's own sky, fog and light), `biomes` (the biome files by name). With them the page draws
  entities, block entities and items with the game's models, and the time of day, weather, sky, fog and
  biome colours the bot is in; without them, the built-in shapes in constant daylight (`lib/webGameData.js`,
  `lib/pageGameData.js`)

[example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/standalone.js)

#### headless

Render the bot view and stream it to a file or over TCP.

```js
const { headless } = require('prismarine-viewer')
```

Options:
* `viewDistance` the render distance, in chunks, default: `6`. The same number as the game's: that many chunks
  along each axis, with round corners, and fog at the edge. More takes longer to load and draw and more memory
  (about with its square). It cannot show more than the bot has been sent: see the server's `view-distance` and
  mineflayer's own `viewDistance`
* `output` the output file or a `host:port` address to stream to, default: `output.mp4`
* `frames` number of frames to record, `-1` for infinite, default: `200`
* `width` the width of a frame, default: `512`
* `height` the height of a frame, default: `512`

[example](https://github.com/PrismarineJS/prismarine-viewer/blob/master/examples/headless.js)

### Drawing (mineflayer mode)

All drawing function have a unique id that can be used to replace or erase the primitive.

#### bot.viewer.drawLine (id, points, color=0xff0000)

Draw a line passing through all the `points`.

#### bot.viewer.erase (id)

Remove the primitive with the given id from the display.

#### bot.viewer.setViewDistance (chunks)

See farther or less far from now on, on every page that is open. Resolves when the columns are there.

#### bot.viewer.close ()

Stop the server and disconnect users.

## Tests

```bash
npm run unitTest                   # the unit tests, in Node (no browser)
npm run jestTest -- -t "1.9.4"     # upstream's tests that drive a page in a browser (puppeteer)
cd test/screenshots && npm install && npm run shots -- test    # the viewer against the real client
```

The screenshot tests (`test/screenshots/README.md`) draw some 790 views of a built scene world and of
generated terrain with both the viewer and the real Minecraft 26.1.2 client, and compare them: the
references are taken by the real client on your machine (`npm run shots -- references`), and the pass
limits are measured from the game's own variation between two screenshots half a pixel apart.

## Day/night, weather and light

`viewer.setEnvironment({ timeline, dimension, ticks, rain, thunder, fogDistance, moonPhase, gameTime })`
sets the sky, the light and the weather for a moment. `timeline` and `dimension` are the game's own data
files (`data/minecraft/timeline/day.json` and `data/minecraft/dimension_type/<name>.json`, Minecraft 1.21.11
and later); they are not shipped here. The dimension type decides the sky (the overworld's, none in the
nether, the end's), the fog's distances, the sky light, the shades of faces and the light on entities, and
whether the day's timeline applies at all (only in the overworld). `moonPhase` is a phase name (`moonPhaseAt(moonTimeline, worldAge)` from
`viewer/lib/environment.js` gives it from `timeline/moon.json`) and `gameTime` the world's age in ticks, which
moves the clouds and the rain. Without a timeline the scene stays at constant daylight. `fogDistance` is the
render distance in blocks. More options, for matching a particular client: `flat` (a superflat world),
`waterVision` (0..1, how far the eyes have adapted under water), `smoothLighting: false`, `clouds` (`'fast'`, the
default, `'fancy'` or `false`), `mipmaps` (0 to 4, the game's Mipmap Levels; 4 unless given),
`nameTags: false`, `hold` (with `animationTicks`: the moment of their animations everything is held at, such as
`{ attack: 0.4, hurt: true, age: 20, walk: [2, 1], lid: 0.5 }`; `test/screenshots/src/manifest.ts` lists them), `animationTicks` and `weatherTicks` (hold animated textures, and the rain, at a tick).
`effects` are what the camera's player is under, as the game draws them: `{ nightVision, blindness, darkness }`,
each `{ duration, infinite }` (night vision lights the dark and brightens the fog; blindness and darkness draw
the fog in and hide the sky; darkness also dims the light in pulses). The mineflayer page passes the bot's
own in the first person. `spectator`: the camera is a spectator's, who sees invisible creatures see-through
(to anyone else their bodies are not drawn, but what they wear, hold and their eyes are).

`viewer.render(renderer)` draws a frame: the scene, and over it the outlines of glowing creatures, as the
game draws them (through walls; `viewer/lib/outline.js`). Calling `renderer.render(viewer.scene, viewer.camera)`
yourself draws all but those.

`viewer.setBiomes(table)` gives each biome its own colours: `biomeTable(biomes, colorMaps)` from
`viewer/lib/biomes.js` makes the table from the game's biome files (`data/minecraft/worldgen/biome/*.json`)
and its colour maps; `lib/renderProcess.js` does so when its `init` message carries `biomes`.

## Drawn as the game draws it

The picture is checked against screenshots of the real Minecraft 26.1.2 client, view by view
(`test/screenshots`). What is drawn, each derived from
Minecraft 26.1.2 (the class, shader or data file is named in the code):

- **Terrain light.** No light direction: a face has a fixed shade by the way it points (`CardinalLighting`),
  the block and sky light of the space it faces, smoothed per vertex with the game's ambient occlusion
  (`BlockModelLighter`: a face that covers part of a side weighed between the corners by where its bounding
  box reaches, the light kept in sixteenths of a level), or one light per face with Smooth Lighting off; the
  lightmap is the game's 16x16 texture (`lightmap.fsh`), sampled as the game samples it.
- **Textures.** The atlas is sampled as `terrain.fsh` samples it (flat texels with soft edges up close,
  blended when small); cut-out textures are cut at half alpha and blended ones blended, in passes of their
  own (`ChunkSectionLayer`; blended too where the model marks a texture `force_translucent`: glass, its panes,
  redstone dust); far off, the game's mipmaps (`viewer/lib/mipmaps.js`: each level made as `MipmapGenerator`
  makes it, in linear light, leaves dark, cut-out textures kept as thick; 4 levels by default, as the game's
  Mipmap Levels, the `mipmaps` option); a block state's weighted variants and a plant's offset come from the
  position's seed (`Mth.getSeed`), so a field of grass has the game's pattern; `uvlock`; animated textures;
  no face between bars or panes that reach across to each other (`IronBarsBlock.skipRendering`).
- **Fog and sky.** The game's two fog ramps (`fog.glsl`) with the fog colour of `FogRenderer`, under
  water too; the sky as `SkyRenderer` draws it (the sky colour overhead fading into the fog colour, the
  sunrise glow, the dark half below the horizon), sun, moon (eight phases), the 1500 stars, the cloud
  layer as `CloudRenderer` draws it, Fast (a square for each cell of clouds.png out to the cloud range) or
  Fancy (a box for each, shaded by the way each face points, with faces inside around the camera), placed
  and drifting as the game's, its colour from the timeline interpolated channel by channel as every colour
  track is, fading out with distance).
- **Biomes.** Grass, leaves, water and sky in each biome's colours, the swamp's grass by its noise.
- **Fluids** as `FluidRenderer` draws them: no face against the same fluid or a solid block, corners
  sloped by their neighbours, the still texture on a resting surface and the flowing one turned the way
  the fluid runs (`FlowingFluid.getFlow`), the flowing texture's middle on the sides, the overlay towards
  glass, ice and leaves; waterlogged blocks and sea plants in water.
- **Block models.** Elements turned with `rescale` reach the block's sides again (`CuboidRotation`: a
  plant's cross spans the diagonal); blocks that give off light are lit flat by their own light and magma
  fully (`ModelBlockRenderer`, `LevelRenderer.getLightCoords`); the transparent texels of cut-out
  textures have the colours the game gives them (`MipmapGenerator`: the nearest opaque colour, a dark one
  for leaves, the file's own for glass), which is why the atlas is built and loaded as bytes
  (`viewer/lib/png.js`) and not through a canvas.
- **Entities, block entities and items from the game's own models.** Nothing of their shapes is written
  here. The real client writes a file about itself (`npm run shots -- models` in `test/screenshots`, which
  asks every `EntityRenderer`, `BlockEntityRenderer` and the item
  renderer what it submits: part trees, cubes, pose matrices, textures, tints, render types), and
  `viewer/lib/gameModels.js` builds it part by part. Give the renderer the file (`init`'s `models`, the web
  server's `models` option, or `loadGameModels(file)`). An entity's metadata picks its model (young, a
  sheep's colour and whether it
  is shorn, a villager's type and trade, cats, wolves, cows and the other registry variants, horses,
  armour stand parts and pose); heads turn and nod and limbs swing by what the file says of each part;
  item frames, paintings, boats, minecarts with their loads, experience orbs; banners, heads, bells,
  pots, hanging signs, lecterns' and enchanting tables' books, beds, chests, signs, shulker boxes;
  dropped items and items in frames under the game's pose for that display (a dropped item turned by
  its spin alone, never by the entity's yaw, as `ItemEntityRenderer` has it).
  All under the game's two fixed lights (`light.glsl`) and the lightmap where they stand.
  Without the file: an older built-in set of entity shapes (which walk, strike and redden, but wear and hold
  nothing); beds, chests, signs and shulker boxes
  written out from the game's model definitions (`viewer/lib/javaModel.js`); a block item drawn from
  the block's own model, each face with its texture and turn, at the scale of `models/block/block.json`
  (tinted faces, a grass block's top and side overlay, stay untinted: the item's tint is in the file).
  Entities are not drawn beyond the distance the game draws them to (`Entity.shouldRenderAtSqrDistance`:
  a dropped item is gone at 16 blocks), which the file gives per type.
- **Players**, from the same file: the model of either arm width in the player's own skin and cape, showing
  the second layers they show, posed as `HumanoidModel.setupAnim` poses them (`viewer/lib/humanoid.js`, held
  against 600 poses the real client worked out: `test/fixtures/playerPoses.json`): the look, the walk,
  sneaking, riding, swimming, gliding, idle arms that sway, and what the arms do with a bow, a crossbow, a
  shield, a trident, a spyglass, a horn, a brush or a spear, a spear's charge with each spear's own timing
  (raised, swayed, lowered and raised back, the spear drawn back and turned in the hand: `SpearAnimations`).
  The body comes round after the head as it does in the game, and lies down to swim (along the look in water)
  and to glide as `AvatarRenderer` lays it, the wings spread, a glider turned to where it flies. A cape is
  dragged behind as the game drags it, flapping and leaning out as one moves, falls and turns.
- **Armour and held items** (`viewer/lib/wearing.js`): each wearer's own armour model as its renderer has it,
  in its material's pictures, dyed leather, trims, elytra; heads and blocks on the head; items in either hand
  in the game's pose for it, at the stage of being used they are at (a bow drawn, a crossbow loaded). A mob
  about to strike has its arms up. The web viewer shows the bot itself that way too.
- **The glint of enchanted things** on worn armour and wings, and on items held, dropped and framed (sprites,
  blocks, shields, tridents): the game's glint picture added over them (`RenderTypes` `armorEntityGlint`,
  `glint` and `entityGlint`), moved as `TextureTransform` moves it (over a picture's place in the game's
  atlas where it is drawn from one, which the models file gives), held still in a still picture. Enchanted items glint, and so do those the server says glint and those that do by
  nature (an enchanted book).
- **Strikes, hurt and death** (`viewer/lib/living.js`, the client's own clocks): the arm swings for six ticks
  (a spear's thrust for its own time; quicker with haste, slower with mining fatigue), what is hurt is red for
  ten (`OverlayTexture`; its armour is not), and the dead fall over.
- **Blocks that move** (`viewer/lib/blockAnimations.js`), from the server's block events: the lids of chests
  (both halves of a double one) and shulker boxes, bells, decorated pots, and the enchanting table's book,
  which opens to whoever is near.
- **Sign text** (`viewer/lib/signText.js`): what each side of a standing, wall or hanging sign says, in the
  game's font, placed where the game writes it (the models file gives each sign state's place), each line cut
  where `Font.split` cuts it; in its dye, darkened unless it glows; glowing text at full light, outlined as
  the game outlines it (always round black text, round other colours within 16 blocks).
- **What becomes of entities**: the invisible are not drawn (but what they wear and hold is, and a spectator
  sees them faintly), what burns is in the game's two flames and lit as fire lights it, the glowing are
  outlined in their team's colour as the game's outline effect draws it (`viewer/lib/outline.js`), a lead hangs
  from its creature to its holder or a fence knot (`LeashFeatureRenderer`), riders sit where their vehicle
  seats them, in the pose for it, and sleepers lie in their beds (`LivingEntityRenderer`: turned to the bed,
  their heads at its head end).
- **Banners** with their patterns (up to 16, each its own picture in its dye's colour, as `BannerRenderer`
  draws them; the patterns as a banner's data has had them since 1.20.5), the flag swaying by the world's age
  and where the banner stands; and the patterns on shields and banners held, framed and dropped, a shield on
  its patterned base in its base colour (`ShieldSpecialRenderer`). Patterns as worlds kept them from 1.13 to
  1.20.4 (by code, `BannerPatternFormatFix`) are read too.
- **What cooks on a campfire**, each of the four items flat where `CampfireRenderer` lays it.
- **Players' heads** in the skins of their profiles, standing, on walls, worn, held, framed and dropped: the
  texture a profile names, else the skin its textures point to, else the default skin for its id or its name's
  offline UUID (the game's until it has looked the profile up, which the viewer does not).
- **Animals' gear**: saddles, horse and wolf armour (dyed leather too), llamas' carpets, happy ghasts'
  harnesses, as their own layers (`SimpleEquipmentLayer`), the wearer shrunk where its model shrinks it; tamed
  wolves' collars in their colour and their tails as the game holds them; pets told to sit, sitting.
- **Name tags** (`viewer/lib/nameTag.js`, `gameFont.js`): the game's font and styles on its dark panel, faint
  through walls and full in front of them, in the team's colour, prefix and suffix and by its visibility,
  the score under the name within ten blocks; fainter and not through walls for someone sneaking; none
  beyond 64 blocks. Mobs with a name that always shows have one too.
- **Light follows the world.** The server sends light only for chunks on the edge of view; elsewhere the
  game client relights around a block change itself, and so does the viewer (`viewer/lib/lighting.js`).
- **Weather.** Rain and thunder grey the sky and dim the light (`WeatherAttributes`); rain and snow are
  the game's columns (`WeatherEffectRenderer`): one strip of the rain or snow texture per block column
  around the camera, at the column's own offset and speed, from the terrain top, in the light of its
  place, fogged and cut out as the game does; snow or rain by the biome's temperature at the camera's
  height, colder above the snow line (the world's sea level and 17, wavering by the game's noise:
  `viewer/lib/biomeTemperature.js`) and in patches warmer over frozen oceans. Lightning strikes as
  `LightningBoltRenderer` draws a bolt, flashing once or more as `LightningBolt` does, and the sky flashes
  with it (pale and fully lit for its flashes and two ticks after); the shape of each flash is the client's
  own random pick in the game too, so no two clients draw a bolt alike.
- **Particles** (`viewer/lib/particles.js`, `viewer/lib/ambient.js`): quads turned to the camera in the light
  where they are, that move, fall and bump into blocks as `Particle.tick` has them, with the pictures of the
  game's sprite sets, shown as the game's Particles option says (`particles`: `'all'`, `'decreased'` or
  `'minimal'`). Drawn: those the server sends of the commoner kinds (flames, smoke, sparks of lava, glows,
  souls, snowflakes, ink, bubbles, sculk's charges, gusts, sonic booms, dragon's breath, spit, trails,
  fireflies, fishing wakes, a trial spawner's flames, a vault's connection, a shrieker's rings and vibrations
  as quads of their own, crits, hearts, villagers' moods, puffs, explosions, notes, portals, effects' swirls,
  rain, splashes, bubbles, dust, end rods, campfire smoke, drips of water, lava, honey and tears, falling
  leaves, a totem's sparks, a sword's sweep, bits of blocks and of items); a broken block's bits; what
  entities throw out (sparks of a critical hit, a death's puffs, hearts of love and taming, villagers' moods,
  a totem's sparks, the swirls of the effects one is under, bits of what is eaten or breaks, an elder
  guardian's face before the camera of one it curses, a snowball's or an egg's burst, fireworks as their
  rockets' explosions have them, and the sparks a rocket leaves); what blocks give off on their own about the
  player (torches, fire, lit furnaces and candles, campfires, lava, end rods, nether portals, falling leaves,
  water and lava dripping through ceilings, specks in water, redstone dust and lit ore, enchanting tables'
  glyphs, brewing stands, ender chests, spore blossoms, crying obsidian, wet sponges, respawn anchors,
  mycelium, dust off blocks about to fall, firefly bushes in the dark, bubble columns, end portals and
  gateways, powered repeaters and levers, active sculk sensors, dried ghasts, wither roses, stalactites and
  full beehives dripping, lightning rods sparking in a storm) and the nether's biomes fill the air with (ash,
  spores); and rain splashing where it lands. They tick at the world's tick rate, and not at all while it is
  frozen (`/tick`), as the client's do.

Players without skin data wear the game's default skin for their UUID (`DefaultPlayerSkin`), at the game's
15/16 scale, their heads nodding with their pitch.

Known to differ from the game: characters the game takes from GNU Unifont (written in a font of the
machine's), and the skin a player's head has once the game has looked its profile up online, unless the viewer
is told to as well (`lookUpProfiles`). Particles go where the game's own random puts them, so unit tests hold
them, not the screenshot tests (whose world is frozen, where the client makes and moves none).
prismarine-chunk (seen in 1.41.0) loads light arrays in the wrong byte order; the viewer detects and corrects
that.

## Rendering beside a bot without slowing it

Rendering in the bot's own process holds up its event loop (scanning columns, relighting, meshing
results, texture loads). `lib/renderProcess.js` is a headless renderer to start as a process of its own, with `forkRenderer()`
(its header documents the messages): the bot's side keeps only a `WorldView` made with
`{ blockEntities: false, relight: false, lightPackets: true }` and an emitter that forwards its events
over IPC, and asks for frames; the viewer there keeps its own copy of the world (`viewer.useLocalWorld()`).

## Speed

The renderer process on five plain (2.8 GHz) ARM cores, drawing 640x360 with Mesa's software OpenGL, 103 to 121
columns of Minecraft 26.1.2 around the camera; the best of three runs taken in turn with the code before
this work (with its `waitForChunks` made to wait for all it was sent, as it does now):

| | before | now |
|---|---|---|
| columns sent to the first whole picture, village / terrain | 2.4 s / 5.7-6.4 s | 0.5 s / 1.1-1.2 s |
| a frame while the camera turns (median), village / terrain | 18 ms / 42-68 ms | 14 ms / 30-44 ms |
| a lamp placed or removed, until it and its light show | 105-243 ms | 56-109 ms |
| peak memory | 1800 MB | 670 MB |
| the web viewer's `worker.js` | 165 MB | 1.1 MB |

The web viewer's page with 121 columns takes some 530 MB in Chrome beyond what an empty one does.

- The render distance (`viewDistance`) is what costs most. On hilly terrain, on the same cores:

  | chunks | columns | to the first whole picture | a frame | peak memory |
  |---|---|---|---|---|
  | 2 | 25 | 0.6 s | 29 ms | 465 MB |
  | 4 | 77 | 1.0 s | 39 ms | 530 MB |
  | 6 (default) | 157 | 1.4 s | 57 ms | 650 MB |
  | 7 | 195 | 1.6 s | 83 ms | 720 MB |
- `WorldRenderer.setHideUnseen(true)` leaves out the sections of terrain that cannot be seen from where the
  camera is. `lib/renderProcess.js` (`hideUnseen` in its `init` message) and `headless` have it on, as they look
  through the bot's eyes, and the web viewer with `firstPerson`. Seen from outside it does not: a camera inside the ground, or within 0.1 blocks of a wall,
  looks through the rock at what was left out.
- Start the renderer process with `forkRenderer()`: it sets what keeps its memory small (and can only be set as
  a process starts).
- `new Viewer(renderer, { workers })`, and `workers` in the renderer process's `init` message, is how many threads
  mesh the terrain, 2 unless given; each has a copy of the world. Four were no faster for a view of 121 columns.
- `viewer.world.keepGeometry = false` leaves the terrain to the GPU alone. A page that sets it, as the web viewer
  does, has to call `viewer.world.meshAgain()` when its canvas says `webglcontextrestored`.
- The web viewer's worker fetches the block data of the version it draws from `public/gameData`, which
  `npx webpack` writes. Serve that directory along with `worker.js`.

### Recent performance & memory optimizations

Building on the fork's core fast-path work (no git metadata is present in this snapshot, so this summarizes the current codebase state):

- **Low-memory runtime defaults (`package.json`, `lib/index.js`).** `dev` and `start` launch Node with `MALLOC_ARENA_MAX=2 --max-semi-space-size=8 --optimize-for-size`. The web viewer defaults to `workers: 1`, `powerPreference: 'low-power'`, capped pixel ratio (`Math.min(dpr, 2)`), and a dirty-driven render loop with throttled 100 ms terrain animation updates.
- **Expanded standalone demo world (`examples/standalone.js`).** A 13×13 chunk scene (169 chunks) with rolling terrain, ridge, river, ponds, cottages (`smallhouse1.schem`), lookout tower, lantern streetlamps, and trees, lit with flat `Int32Array` 3D BFS sky/block lighting.
- **Compact GPU vertex attributes (`viewer/lib/models.js`, `viewer/lib/worldrenderer.js`).** Vertex `colors` and `lights` are packed into `Uint8Array`s (`mcLightPacked` uniform), with optional `packPositions` storing `Int16Array` positions (`* 1024`) and `Uint16Array` UVs (`* 65535`). `worldrenderer.js` reuses `sortAway`/`sortIndexList` buffers in `sortBlended`, skips `faceTheCamera` work when the camera stays in the same block, and transfers/drops CPU buffers when `keepGeometry = false`.
- **Faster lazy block-state indexing (`viewer/lib/lazyJson.js`).** A nested-skip scanner jumps directly over values at `depth >= 2` instead of running the full state machine on every byte, indexing the 13.06 MB `public/blocksStates/26.1.json` in **68.4 ms** average (5 runs) vs **129.7 ms** before and **301.7–418.4 ms** for `JSON.parse`.
- **Zero-allocation mesher & worker hot paths (`viewer/lib/models.js`, `viewer/lib/blockRandom.js`, `viewer/lib/sectionView.js`, `viewer/lib/world.js`, `viewer/lib/lighting.js`, `viewer/lib/worker.js`, `viewer/lib/worldrenderer.js`).**
  - `Uint32Array` index buffers replace JS arrays in `Vertices` (with smaller initial buffers for `solids` and `liquids`), `animations` allocation is deferred until a section actually contains animated faces, and per-block flags (`isLiquid`, `hidesLike`, `hidesMode`, `hasOffset`, `isSeeThrough`, `onlyFaces`) are cached once per block state.
  - Static single-frame sections pack `tiles` into `Uint16Array` (`2 bytes/vertex` instead of `4 bytes/vertex`; `defaultAttributeValues.animation = [1, -1]` selects packed decoding in the vertex shader), cutting vertex attribute memory by ~10.5% on non-animated sections.
  - Fused bounding-box computation and `Int16Array`/`Uint16Array` packing avoid throwaway `Float32Array` copies; `!doAO` faces take an unrolled fast path; `renderLiquid` reuses module-level scratch buffers; `smoothCorners`/`renderFace`/`renderLiquid` inline cached `view.light` reads; `wholeSixteenths` and `copyPackedPositions` avoid `Math.floor`/`Math.round` overhead.
  - `modelOffset` removes `BigInt` via `seedProduct`, and `chooseVariantsInto` writes into caller-supplied scratch storage (with 64-bit carry math verified against `test/blockRandom.test.js`).
  - `SectionView.load` fast-paths empty air sections (`states === null`) and unloaded columns with typed fills, hoists `lastState` across rows, and replaces `Math.floor`/`%` in `lightAt` with integer math. `World` picks `Uint16Array` for `unpacked` sections whenever `maxStateId <= 65535` (26.1 max is `29872`), caps `UNPACKED_SECTIONS` at `64` (`0.50 MB` vs `4.00 MB`), and reuses `posScratch` across hot lookups.
  - `lighting.js` `relightAll` uses integer division/subtraction and flat `dirSteps`; `worker.js` sorts ready sections by squared distance and builds transfer lists without intermediate `.map()`/`.filter()` arrays; `worldrenderer.js` unrolls `blendedFaces`/`sortBlended` loops, caches `faceTheCamera` section keys, parses `data.key` with `indexOf(',')`, lowers worker `maxYoungGenerationSizeMb` from `16` to `8`, and drops duplicate cached raw atlas/mipmap RGBA buffers via `releaseRawTexture` when `keepGeometry = false`.
  - `viewer/lib/entity/Item.js` lazy-loads `blocksStates` with `lazyJson` (cached per version) instead of eagerly running `JSON.parse` on 13 MB; `lib/renderProcess.js` defaults `workers = 1` (matching `lib/index.js`) to avoid duplicating the world, `minecraft-data`, and V8 isolate.
- **Standalone chunk streaming & HTTP caching (`lib/standalone.js`, `lib/common.js`).** Radial closest-first chunk coordinates are precomputed once, `column.toJson()` payloads are cached in a `Map` (invalidated on `viewer.update()`) and shared across sockets, and `express.static` serves assets with `maxAge: '1h'` and `etag: true` (`Cache-Control: no-cache` for `.html`).

Latest local Node 22 memory microbenchmark (121 generated full 26.1 columns, 1,210 meshed sections, `298,036` vertices; `1,125/1,210` sections using packed `Uint16Array` `tiles`):

| Metric | Before | After |
|---|---|---|
| `world.unpacked` cache | `256` × `Uint32Array` (`4.00 MB`) | `64` × `Uint16Array` (`0.50 MB`) |
| Packed geometry (all 1,210 sections) | `7.34 MB` | `7.02 MB` |
| `arrayBuffers` after meshing | `20.3 MB` | `16.6 MB` |
| `external` after meshing | `22.9 MB` | `19.6 MB` |
| Process `heapUsed` (121 cols + 1,210 secs) | `20.7 MB` | `20.7 MB` (`14.1 MB` `minecraft-data`) |
| `blocksStates/26.1.json` (13.06 MB) `lazyJson` (5-run avg) | `129.7 ms` (`301.7–418.4 ms` `JSON.parse`) | `68.4 ms` |
| `rss` after meshing (Node 22) | `215.2 MB` | `207.0 MB` |

Note: total process RSS cannot drop below ~10 MB because Node/V8 itself, `minecraft-data` (`~14 MB`), the uncompressed `26.1.png` RGBA atlas (`8 MB` + `2.66 MB` mips), and WebGL/Chrome exceed 10 MB before loading world data.


