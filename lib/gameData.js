// Read a folder of the game's own data, as `npm run game-data` writes it (game-data/<version>), into the
// options lib/mineflayer.js and lib/renderProcess.js take: { timeline, moon, dimension, dimensions, biomes,
// models } (`dimensions`: every dimension type by name, for a bot that goes from one to another).
// Each is left out when the folder does not have it, and the viewer then keeps its defaults for it
// (constant daylight, the older biome tints, the built-in entity shapes).
const fs = require('fs')
const path = require('path')

function readJson (file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined
}

// `dir`: game-data/<version>; `dimension`: the dimension type to read (overworld by default)
function readGameData (dir, { dimension = 'overworld' } = {}) {
  const data = path.join(dir, 'data', 'minecraft')
  const out = {}
  const timeline = readJson(path.join(data, 'timeline', 'day.json'))
  if (timeline) out.timeline = timeline
  const moon = readJson(path.join(data, 'timeline', 'moon.json'))
  if (moon) out.moon = moon
  const dimensionType = readJson(path.join(data, 'dimension_type', `${dimension}.json`))
  if (dimensionType) out.dimension = dimensionType
  const dimensionDir = path.join(data, 'dimension_type')
  if (fs.existsSync(dimensionDir)) {
    out.dimensions = Object.fromEntries(fs.readdirSync(dimensionDir).filter((file) => file.endsWith('.json'))
      .map((file) => [file.slice(0, -'.json'.length), readJson(path.join(dimensionDir, file))]))
  }
  const biomeDir = path.join(data, 'worldgen', 'biome')
  if (fs.existsSync(biomeDir)) {
    out.biomes = Object.fromEntries(fs.readdirSync(biomeDir).filter((file) => file.endsWith('.json'))
      .map((file) => [file.slice(0, -'.json'.length), readJson(path.join(biomeDir, file))]))
  }
  // (the path, not the contents: both take the file's path and read it themselves)
  const models = path.join(dir, 'models.json')
  if (fs.existsSync(models)) out.models = models
  return out
}

module.exports = { readGameData }
