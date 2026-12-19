// What the web viewer's server (lib/mineflayer.js) gives the browser page of the game's own data, so that
// the page draws what the headless renderer (lib/renderProcess.js) draws: the game's entity and block
// entity models, the day timeline, the dimension's sky and fog, and each biome's colours. Node only: the
// page bundle never requires this file (lib/pageGameData.js is the page's side).
const fs = require('fs')

// The URL, relative to the page, the models file is served at
const MODELS_URL = 'models.json'

// The data the page sets up once, before the world arrives: { timeline, dimension, biomes, fogDistance }.
// `biomes` is the game's biome files by name ({ plains: {...} }); it becomes the table of colours
// (viewer/lib/biomes.js biomeTable) here, since the colour maps are read from disk. Missing inputs are
// left out, and the page keeps its defaults for them.
function pageSetup ({ timeline, dimension, dimensions, biomes, viewDistance }, assetsVersion) {
  const setup = { fogDistance: viewDistance * 16 }
  if (timeline) setup.timeline = timeline
  if (dimension) setup.dimension = dimension
  if (dimensions) setup.dimensions = dimensions
  if (biomes && assetsVersion) {
    const { loadColorMaps } = require('./colormaps')
    const { biomeTable } = require('../viewer/lib/biomes')
    setup.biomes = biomeTable(biomes, loadColorMaps(assetsVersion))
  }
  return setup
}

// The effects on the bot that change what it sees, as Viewer.setEnvironment takes them: { nightVision,
// blindness, darkness: { duration (ticks), infinite } } for those it is under. (mineflayer keeps each effect's
// duration as it was sent, not counting down.)
const SEEN_EFFECTS = [['NightVision', 'nightVision'], ['Blindness', 'blindness'], ['Darkness', 'darkness']]
function cameraEffects (bot) {
  const effects = {}
  for (const [name, key] of SEEN_EFFECTS) {
    const id = bot.registry?.effectsByName?.[name]?.id
    const effect = id === undefined ? undefined : bot.entity?.effects?.[id]
    if (effect) effects[key] = { duration: effect.duration, infinite: effect.duration === -1 }
  }
  return effects
}

// The time and weather where the bot is, as Viewer.setEnvironment takes them (but timeline, dimension and
// fogDistance, which the page has from pageSetup): what renderProcess's caller sends with each frame.
// `moon` is the game's moon timeline (data/minecraft/timeline/moon.json), optional.
function botEnvironment (bot, moon) {
  const { moonPhaseAt } = require('../viewer/lib/environment')
  const age = Number(bot.time?.bigAge ?? bot.time?.age ?? 0)
  const environment = {
    ticks: bot.time?.timeOfDay ?? 6000,
    // mineflayer keeps the rain level the server sends as rainState
    rain: bot.rainState ?? (bot.isRaining ? 1 : 0),
    thunder: bot.thunderState ?? 0,
    gameTime: age,
    // which dimension's sky, fog and light (pageGameData.js dimensionOf)
    dimensionName: bot.game?.dimension,
    // what the bot is under that changes what its eyes see (applied when they are the camera)
    effects: cameraEffects(bot),
    // (and whether its eyes are a spectator's, who sees what is invisible)
    spectator: bot.game?.gameMode === 'spectator',
    // a superflat world has its horizon at the bottom of the world (see Viewer.update)
    flat: bot.game?.levelType === 'flat'
  }
  if (moon) environment.moonPhase = moonPhaseAt(moon, age)
  const biome = biomeAt(bot)
  if (biome) environment.biome = biome
  return environment
}

// The name of the biome the bot is in (without minecraft:), or undefined where its world does not say
function biomeAt (bot) {
  try {
    const biome = bot.blockAt?.(bot.entity.position.floored())?.biome
    // (of late versions mineflayer knows a biome's number and not its name)
    const name = biome?.name || bot.registry?.biomes?.[biome?.id]?.name || require('minecraft-data')(bot.version)?.biomes?.[biome?.id]?.name
    return typeof name === 'string' && name !== '' ? name.replace(/^minecraft:/, '') : undefined
  } catch (err) {
    return undefined
  }
}

// Serve the models file under the prefix (compressed by the app's compression middleware, which must be
// installed first). Returns whether there is a file to serve; without one the URL answers 404 and the
// page draws its built-in shapes.
function serveModels (app, prefix, file) {
  const present = !!file && fs.existsSync(file)
  app.get(`${prefix}/${MODELS_URL}`, (req, res) => {
    if (!present) return res.sendStatus(404)
    // (revalidated by its ETag each load: the file is rewritten when the models are dumped again)
    res.sendFile(file, { maxAge: 0, headers: { 'Content-Type': 'application/json' } })
  })
  return present
}

module.exports = { MODELS_URL, pageSetup, botEnvironment, biomeAt, serveModels, cameraEffects }
