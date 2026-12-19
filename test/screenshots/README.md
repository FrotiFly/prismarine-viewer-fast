# Screenshot tests against the real client

These tests hold the viewer against the real Minecraft 26.1.2 client: both draw the same views of the
same world, and each of the viewer's pictures is compared with the game's screenshot of that view. The
game's screenshots (the references) are taken on your machine by the real client and kept under `work/`;
they contain Mojang's textures and are never committed. (The few in the
repository's README, `docs/comparison/`, are small copies for illustration.)

```bash
cd test/screenshots && npm install
npm run game-data --prefix ../..            # the game's timeline, dimension and biome files (from the server JAR)
npm run shots -- models                     # have the real client write down the game's own models for the viewer
npm run shots -- references                 # take the references with the real client, recompute the thresholds
npm run shots -- test                       # the viewer against the references; pass/fail per view and tag
npm run shots -- test --only leaves --only village/street --label try1
npm run shots -- test --page                # the same with the web viewer: its page, in a browser
npm run shots -- accept --label try1        # write down what a run's views differ by as known
npm run shots -- bench --label after --against before    # the viewer's speed on fixed views
npm run shots -- bench-mesh                 # the mesher alone, and a hash of all it makes
npm run shots -- bench-render --label after # the renderer process alone: loading, frames, a block change, memory
npm run check                               # tsc, eslint, vitest for the harness itself
```

`references`, `test`, `models` and `bench` build what they need first: the scene world when the scenes
changed since it was built (`world`, a few minutes), the natural world when it was never generated
(`natural-world`, about half an hour). `test` needs no game client: it draws every view of
`manifest.json` with the viewer (about 12 minutes; `--page` takes 20) and writes `work/runs/<label>/` (`index.html`: the
views ranked by error, each with the game's picture, the viewer's and a difference map; `results.json`;
`summary.txt`). It exits 1 when a view fails. `SHOTS_NATURAL_WORLD=<dir>` uses a survival world on the
same seed and version prepared some other way instead of generating one. `--only` takes scenes, tags, view ids or `weather=rain`
(also for `references`, to retake a part).

**Needs:** Node 22+, a JDK 25 (`SHOTS_JAVA_HOME`, or one Gradle provisioned under `~/.gradle/jdks`: the
client's Gradle wrapper fetches one), `xvfb-run` and Mesa (the client draws with software OpenGL on a
virtual screen), about 4 GB of free memory for a server and the client, and network access to Mojang's
and Fabric's servers on first use. Linux; elsewhere the X and memory parts need adapting. Running the game
means accepting the [Minecraft EULA](https://aka.ms/MinecraftEULA): the test servers write `eula=true`.

## What is where

| | |
|---|---|
| `shots.sh` | What `npm run shots` runs: `src/cli.ts`, with `test`, `bench` and `bench-render` under `xvfb-run` when there is no display, and `snapshot <name>` (a copy of the viewer for a long run to draw with: `VIEWER_DIR=<copy>`). |
| `src/scenes/` | The scenes: fixed lists of commands (`setblock`, `fill`, `summon`, `place template`) and the views of each. |
| `manifest.json` | Every view (scene, eye position, yaw, pitch, field of view, size, time, weather, smooth lighting, clouds, tags), the client's options and the viewer's settings. Written by `manifest`; both capture paths read only this. |
| `thresholds.json` | The pass limits and the calibration figures they come from. Written by `calibrate` (run by `references`). |
| `client/` | The dev client: a Fabric Loom project whose `runClient` is the real game with a small mod that saves screenshots on request and writes down the game's models. |
| `src/session.ts`, `src/rcon.ts` | The test servers: the game's own server for the version, downloaded from Mojang's version manifest and run with Java in a directory of its own under `work/servers/`, driven over RCON. |
| `src/capture-client.ts`, `src/capture-viewer.ts` | The two capture paths. `src/stage.ts` is what they share: it sets the time, the weather and the camera for a view. `src/renderer.ts` feeds the viewer's renderer process. |
| `src/capture-page.ts` | `test --page`: the web viewer itself, served by `lib/mineflayer.js` for a bot on the server and opened in Chromium (`SHOTS_BROWSER`, or Playwright's or the system's). |
| `known-bugs.json` | The views the viewer is known to draw wrong, the renderer's and the page's, and how wrong: bugs to be fixed, until the list is empty. Written by `accept`. |
| `src/metrics.ts`, `src/compare.ts`, `src/calibrate.ts` | The comparison, the report and the thresholds. |
| `src/bench.ts` | The speed benchmark, with a server and a bot. |
| `src/bench-mesh.ts`, `src/bench-render.ts` | The mesher alone and the renderer process alone, on columns recorded once (`work/bench/`). Both hash what comes out: a change for speed alone leaves the hashes alone. `VIEWER_DIR=<copy>` times another state of the viewer, `BENCH_ROUNDS` sets how often. |
| `src/models.ts`, `client/.../ModelDumper.java` | The game's own models: what is asked of the client, and the collector that records what the game's renderers submit. |
| `src/natural.ts`, `src/natural-world.ts`, `src/scout.ts`, `natural-views.json` | Views of generated terrain: how a place becomes views, the world they are of, the scout that found the places, and what it found (coordinates only). |
| `work/` (gitignored) | Everything generated: `world/` (the scene world), `natural-world/`, `references/` (the game's screenshots), `runs/`, `bench/`, `servers/`, `client-run/` (the client's game directory). `SHOTS_WORK` puts it elsewhere. |

## The real client

`client/` is a Fabric Loom project (`net.fabricmc.fabric-loom`, the plugin for the unobfuscated 26.x
game). `./gradlew runClient` launches the real 26.1.2 client in Loom's development environment: Loom
fetches the game and its libraries from Mojang's servers as any mod project does. It runs offline (the
development login: no account, no token), joins the tests' own offline-mode server with
`--quickPlayMultiplayer`, and has every Mojang service host pointed at a closed local port.

The client runs under `xvfb-run` and draws with Mesa's software OpenGL (llvmpipe,
`LIBGL_ALWAYS_SOFTWARE=1`), so that it needs no display and draws the same picture on every machine; a
view takes about a second. On ARM Linux, for which Mojang publishes no natives, Loom substitutes LWJGL's
own from Maven Central, and `build.gradle` does the same for the one library Loom misses
(lwjgl-freetype). `SHOTS_HEAP` sets the client's heap (2G by default).

**On a GPU (experimental).** `SHOTS_GPU=1` starts the client on GLFW's "null" platform with an EGL
context (`GlxMixin`, `WindowMixin`), which reaches an NVIDIA GPU with no X server, and switches the game's
mapped buffers off (a driver short of memory refused them). On the machine it was tried on, the game
loaded and joined the world and then stopped drawing frames, so the references are llvmpipe's.
`SHOTS_REFERENCES=<dir>` writes and reads another reference set: take the same views both ways and
`compare` one set as a run against the other.

The mod (`client/src`): after every frame it looks for `request.json`; given one, it waits until the camera
is where the request says, the chunks around it have arrived and are compiled, as many entities are present
as the server counted nearby, and nothing has changed for 12 frames and 700 ms; then it saves the main
render target as a PNG and answers with what the game had (camera, field of view, size, rain level, clouds).
It also holds everything alive, and every lid, at the moment the view's `hold` names (`Hold.java`; at rest
where it names nothing), keeps animated textures on their first frame, the rain and the snow at tick 0 of their fall,
dropped items at the start of their spin (each client draws an item's turn at random: `ItemEntity.bobOffs`),
and the eyes fully adapted under water: each would otherwise make a screenshot depend on when or by which
client it was taken (the viewer is given the same conditions).

The client's settings are `CLIENT_OPTIONS` in `src/manifest.ts` (copied into the manifest): the Fast
preset, with clouds off (on, Fast, for the `clouds` views only: the request sets it and the answer
records it with the cloud range), mipmaps off, biome blend off, leaves with holes, render distance 6, and
everything that moves the camera or the brightness fixed. Each difference from Fast is explained there.
The options the client actually had are saved with the references (`references/meta.json`).

## Same world, nothing moving

`world` starts a server on a new superflat world, freezes its ticks, runs every scene's commands and
saves the world under `work/world`; every server for the scenes then starts from a copy of that, so the
client and the viewer see the same bytes. Scenes stand 192 blocks apart, out of sight of each other.
A scene may stand in the nether or the end (`Scene.dimension`, `src/scenes/dimensions.ts`): its commands
run there, at y 64, inside walls of its own, and the camera is sent there for its views.

A capture freezes the ticks before anyone joins (`tick freeze`, with `advance_time`, `advance_weather`,
`random_tick_speed 0` and `spawn_mobs false` saved in the world). Mobs are summoned without AI. For a
change of weather the camera is sent to a lobby far from every scene, the ticks run for eight seconds (the
rain level only moves with ticks) and are frozen again.

**Moments of an animation.** The scenes `wardrobe`, `armed-mobs`, `moving-blocks` and `name-tags`
(`src/scenes/moving.ts`) are about what entities wear, hold and do and about blocks that move. Nothing moves
in them: a view's `hold` says how far through a swing, a lid's opening, a bell's ring or the red of being hurt
everything is. The client's mod writes it over the render states the game's renderers have just filled
(`EntityRendererMixin`, `BlockEntityRenderDispatcherMixin`), so the picture is the game's own drawing of that
moment, and the viewer is given the same (`setEnvironment`'s `hold`). How the moments follow each other is in
unit tests instead (`test/living.test.js`, `test/blockAnimations.test.js`). `hold.names` draws name tags,
which the other views are without. The players of a scene are joined bots; they are dressed by command, and
start sneaking or using what they hold once the camera is there to see it (the game's client takes no notice
of an item in use since before it knew what was in the hand).

## The comparison

Per view (`src/metrics.ts`): the mean CIELAB colour difference where each pixel is compared with the
best-matching pixel within one pixel of the same place (an offset of an edge by a pixel costs nothing, a
wrong colour costs in full); the fraction of pixels differing plainly (more than 12 delta E); the same
fraction in the worst patch, a square of a twelfth of the picture's height; and the
structural similarity of the luma at half resolution. A view passes when all are within
`thresholds.json`.

The worst patch is for what is small: someone's legs missing under water are one pixel in fifty of a close-up, and
a whole patch. `known-bugs.json` lists the views that were already beyond a limit when it was made. They do not
pass: a run counts them apart, as work to do, and fails only for a view that is not listed or has got worse. When one has been put right, `accept` a new run to take it off
the list. Do not `accept` a difference without having looked at it in the run's `index.html`.

**Both faces of the viewer.** The renderer process and the web page share the drawing but not what feeds it: the
page has no copy of the world, and once lit every entity fully and let it rain in caves while every view of the
renderer passed. A change to what is drawn wants `test` and `test --page`. The page is given the moment of the
animations to hold (`window.viewer`); the light, the weather, the time and the world come to it from the server.

The thresholds are measured, not chosen: every ninth view has a calibration copy with the camera turned
by half a pixel, and the game's screenshot of the copy is compared with the game's screenshot of the
original. That is the difference sub-pixel sampling alone makes; the limits are the worst such pair times
1.5 (`src/calibrate.ts`).

## The game's own models

The viewer draws entities, block entities and items from a file the real client writes about itself
(`game-data/<version>/models.json` at the repository root, gitignored: it is the game's geometry).
`npm run shots -- models` starts a server and the client and has the mod (`ModelDumper`) do this for
every entity type and its young, the variants `src/models.ts` lists, every block state with a block
entity renderer and every item: make the thing, let the game's renderer make its render state and
`submit` it into a collector, and write down what was submitted (each model's tree of parts as `setupAnim`
left it, cube polygons, pose matrix, texture, tint, render type; loose quads of block and item models and
custom geometry; how far off the game still draws each entity type). Living entities are submitted again
with the head turned, at eight phases of a walk and twelve of a swing, and at another age, and each part's
difference is written with it. Players of either arm width are dumped the same way. Whoever can wear armour is
dressed a piece at a time, for the layers each adds; where a held item, a hat or a head hangs is found by
drawing a marker there in two poses and seeing which part it kept its place under. With them go what the
viewer needs to dress them: the pictures of each equipment asset, which item is which, trims, how each item is
swung, items in use, and the font's table of characters. `test/fixtures/playerPoses.json` is written by the
same run: 400 states and the pose the game gives a player's model in each, which a unit test holds
`viewer/lib/humanoid.js` against. It is committed (rotations, no geometry).
Nothing about any model is written by hand on either side, so a new game version needs the command run
again and nothing else. `test` hands the file to the renderer when it exists (`VIEWER_MODELS=0` tests
without it).

Why this way and not by correcting the viewer's built-in models one by one: those are an older set made
for the Bedrock edition (the ghast a ninth of its size, sheep without wool, no frames, paintings or boats),
63 mob types appear in the scenes alone, and the game's definitions are code (`LayerDefinitions`, each
model's `setupAnim`, each renderer's layers and scale), not data that could be read from the jar. Asking
the running game costs one generic collector and gets scale, layers, babies, resting poses and block
entities with it.

**Without the file.** The viewer then draws its built-in shapes, and a block item from the block's own
model. The suite always runs with the file, so that path is checked apart:
`VIEWER_MODELS=0 npm run shots -- test --only fallback --label fallback` (close-ups of single dropped
block items, which need nothing else).

**Items.** The scene `item-blocks` holds block items whose faces differ (logs, a stem, pillars, hay, a
furnace, a crafting table, a carved pumpkin, TNT, a grass block, a bookshelf), dropped and in frames. A
dropped item is a quarter of a block: from a block away it is two pixels in a hundred, fewer than a view
may have wrong, so the `close-*` views are taken from half a block, from the side, from above, from in
front of and behind a carved pumpkin (a dropped item is turned by its spin alone, never by the entity's
yaw), and of the framed ones. `far` is beyond the 16 blocks at which the game stops drawing a dropped item
(`Entity.shouldRenderAtSqrDistance`; the file has each type's distance, asked of the game), but the items
there are too small for any view to fail on them.

## Generated terrain

The scenes are built on a superflat world. The `natural/*` views are of a survival world instead: the
game's own terrain on seed 20261127 (`natural-world`: generated around every place the views look at and
left to settle, since a world just generated is still busy with leaves and flowing water). 16 places on a
grid around its middle, each seen on the surface two ways and from above (over and under water where the
place is water, at dusk and at night at every fourth), and from inside the nearest cave below, looking
both ways along it. `scout` found them (a spectator bot reading the land) and wrote `natural-views.json`;
the terrain is the seed's on any machine, so it need not run again unless the version changes. The
world's own animals are in these views: the server is asked how many entities are near once a view is
shown, and both renderers wait for that many.

## Not covered

The Nether and the End, mipmaps and the Fancy and Fabulous presets (the comparison is at Fast with
mipmaps off), Fancy clouds (the `clouds` views of `sky` have Fast clouds through the day and in steps
through dusk and dawn), particles, lightning, the enchantment glint, mobs that are angry (no NBT makes one so
without its AI), the score under a name, what an entity's or a block entity's own data adds (sign text,
banner patterns).

## Adding views

Add a scene to `src/scenes/` (append it to `SCENES`: a scene's index is its place in the world), or views
to an existing one; then `npm run shots -- references`, which rebuilds the world if the commands changed,
retakes the screenshots and recalibrates. Views alone do not change the world. Views added after the
references were taken are tagged `late`, which keeps them out of the choice of calibration copies (so
`references --only` the new views is enough).

Building the world again gives the same scenes except those marked `unrepeatable` (the forest: `place
feature` grows each tree from the server's random). Each reference records the build of the world it was
taken of, and `references` also retakes every view of such a scene whose reference is of another build
(`test` warns about them).
