/* eslint-env jest */
// What the web viewer's server gives the browser page of the game's data (lib/webGameData.js), the page's
// side of it (lib/pageGameData.js), and the camera's biome that setEnvironment takes from it
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const express = require('express')
const compression = require('compression')
const { pageSetup, botEnvironment, biomeAt, serveModels, MODELS_URL } = require('../lib/webGameData')
const { fetchGameModels, environmentArgs } = require('../lib/pageGameData')

// A stand-in for the parts of a mineflayer bot botEnvironment reads
function fakeBot ({ timeOfDay = 13000, age = 50000n, rainState = 0.5, thunderState = 0, levelType = 'flat', biome = 'minecraft:plains' } = {}) {
  return {
    time: { timeOfDay, bigAge: age },
    rainState,
    thunderState,
    game: { levelType },
    entity: { position: { floored: () => ({ x: 0, y: 64, z: 0 }) } },
    blockAt: () => (biome === null ? null : { biome: { name: biome } })
  }
}

describe('pageSetup', () => {
  test('carries the timeline and the dimension, and the fog distance in blocks', () => {
    const setup = pageSetup({ timeline: { period_ticks: 24000 }, dimension: { has_skylight: true }, viewDistance: 4 }, '26.1.2')
    expect(setup).toEqual({ timeline: { period_ticks: 24000 }, dimension: { has_skylight: true }, fogDistance: 64 })
  })

  test('turns the biome files into the table of colours', () => {
    const setup = pageSetup({ biomes: { plains: { temperature: 0.8, downfall: 0.4, effects: { water_color: '#3f76e4' } } }, viewDistance: 2 }, '26.1.2')
    expect(Object.keys(setup.biomes)).toEqual(['plains'])
    expect(setup.biomes.plains.water).toEqual([0x3f / 255, 0x76 / 255, 0xe4 / 255])
    expect(setup.biomes.plains.grass).toHaveLength(3)
  })

  test('leaves out what it was not given, and biomes for a version without assets', () => {
    expect(pageSetup({ viewDistance: 6 }, '26.1.2')).toEqual({ fogDistance: 96 })
    expect(pageSetup({ biomes: { plains: {} }, viewDistance: 6 }, null)).toEqual({ fogDistance: 96 })
  })
})

describe('botEnvironment', () => {
  test('is the time, weather, world age, flatness and biome where the bot is', () => {
    expect(botEnvironment(fakeBot())).toEqual({ ticks: 13000, rain: 0.5, thunder: 0, gameTime: 50000, flat: true, biome: 'plains', effects: {}, spectator: false })
  })

  test('picks the moon phase from the moon timeline by the world age', () => {
    const moon = { period_ticks: 48000, tracks: { 'minecraft:visual/moon_phase': { keyframes: [{ ticks: 0, value: 'full_moon' }, { ticks: 24000, value: 'waning_gibbous' }] } } }
    expect(botEnvironment(fakeBot({ age: 30000n }), moon).moonPhase).toBe('waning_gibbous')
    expect(botEnvironment(fakeBot({ age: 1000n }), moon).moonPhase).toBe('full_moon')
  })

  test('a normal world is not flat; no biome where the world does not say', () => {
    const environment = botEnvironment(fakeBot({ levelType: 'default', biome: null }))
    expect(environment.flat).toBe(false)
    expect(environment).not.toHaveProperty('biome')
  })

  test('names the biome by its number where mineflayer does not', () => {
    const id = Object.values(require('minecraft-data')('26.1.2').biomes).find(({ name }) => name === 'warm_ocean').id
    const bot = { ...fakeBot(), version: '26.1.2', blockAt: () => ({ biome: { id, name: '' } }) }
    expect(botEnvironment(bot).biome).toBe('warm_ocean')
    expect(botEnvironment({ ...bot, registry: { biomes: { [id]: { name: 'of_the_server' } } } }).biome).toBe('of_the_server')
  })

  test('a bot before its first time packet is at noon-ish daylight with no rain', () => {
    expect(botEnvironment({ game: {}, entity: { position: { floored: () => ({}) } } })).toEqual({ ticks: 6000, rain: 0, thunder: 0, gameTime: 0, flat: false, effects: {}, spectator: false })
  })
})

describe('biomeAt', () => {
  test('drops the namespace, and is undefined when asking fails', () => {
    expect(biomeAt(fakeBot({ biome: 'minecraft:desert' }))).toBe('desert')
    expect(biomeAt({ entity: { position: { floored: () => { throw new Error('no position') } } }, blockAt: () => null })).toBeUndefined()
    expect(biomeAt(fakeBot({ biome: '' }))).toBeUndefined()
  })
})

describe('serveModels', () => {
  let dir
  let servers = []
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-')) })
  afterEach(async () => {
    for (const server of servers) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    servers = []
    fs.rmSync(dir, { recursive: true, force: true })
  })

  // Serve with a models file (or none) under a prefix; resolves to the base URL
  async function start (file, prefix = '/cam') {
    const app = express()
    app.use(compression())
    const present = serveModels(app, prefix, file)
    const server = http.createServer(app)
    servers.push(server)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { present, base: `http://127.0.0.1:${server.address().port}${prefix}/` }
  }

  test('serves the file compressed under the prefix, where the page asks for it', async () => {
    const file = path.join(dir, 'models.json')
    const models = { entities: { pig: { layers: [{ quads: [] }] } }, padding: 'x'.repeat(20000) }
    fs.writeFileSync(file, JSON.stringify(models))
    const { present, base } = await start(file)
    expect(present).toBe(true)
    const response = await fetch(base + MODELS_URL, { headers: { 'accept-encoding': 'gzip' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-encoding')).toBe('gzip')
    expect(response.headers.get('content-type')).toMatch(/application\/json/)
    expect(await response.json()).toEqual(models)
  })

  test('answers 404 without a file', async () => {
    const { present, base } = await start(path.join(dir, 'missing.json'))
    expect(present).toBe(false)
    expect((await fetch(base + MODELS_URL)).status).toBe(404)
    const none = await start(undefined, '/other')
    expect(none.present).toBe(false)
  })
})

describe('fetchGameModels', () => {
  const answer = (status, body) => async () => ({ ok: status === 200, status, json: async () => body })

  test('gives the parsed file', async () => {
    const models = { entities: {} }
    expect(await fetchGameModels('models.json', answer(200, models))).toBe(models)
  })

  test('gives null for a missing file, a failed request, bad JSON or something that is not a models file', async () => {
    expect(await fetchGameModels('models.json', answer(404))).toBeNull()
    expect(await fetchGameModels('models.json', async () => { throw new Error('offline') })).toBeNull()
    expect(await fetchGameModels('models.json', async () => ({ ok: true, json: async () => { throw new SyntaxError('bad') } }))).toBeNull()
    expect(await fetchGameModels('models.json', answer(200, { something: 'else' }))).toBeNull()
  })
})

describe('environmentArgs', () => {
  test('is the moment\'s environment with the setup\'s timeline, dimension and fog distance', () => {
    const setup = { timeline: 't', dimension: 'd', fogDistance: 64, biomes: {} }
    expect(environmentArgs(setup, { ticks: 1, flat: true })).toEqual({ ticks: 1, flat: true, timeline: 't', dimension: 'd', fogDistance: 64 })
  })
})

describe('the camera biome setEnvironment is told', () => {
  const { Viewer } = require('../viewer/lib/viewer')

  // The parts of a viewer setEnvironment and followBiome touch, with or without a world to ask
  function stubViewer (biomeAt) {
    return {
      biomeColors: { plains: { skyColor: [0, 0, 1] }, desert: { skyColor: [1, 0, 0] } },
      lightSource: biomeAt ? { biomeAt } : null,
      camera: { position: { x: 0, y: 0, z: 0 } },
      entities: {},
      world: { setEnvironment () {}, setSmoothLighting () {}, minY: -64 },
      precipitation: { setLevel () {} },
      updateFog () {},
      biomeAtCamera: Viewer.prototype.biomeAtCamera,
      environmentNow: Viewer.prototype.environmentNow,
      followFlash: Viewer.prototype.followFlash
    }
  }
  const timeline = { period_ticks: 24000, tracks: {} }
  const dimension = { attributes: { 'minecraft:visual/sky_color': '#ffffff' } }

  test('without a world of its own, the viewer keeps the biome it was told', () => {
    const viewer = stubViewer(null)
    Viewer.prototype.setEnvironment.call(viewer, { timeline, dimension, ticks: 6000, biome: 'desert' })
    expect(viewer.cameraBiome).toBe('desert')
    const before = viewer.environment
    Viewer.prototype.followBiome.call(viewer)
    expect(viewer.cameraBiome).toBe('desert')
    expect(viewer.environment).toBe(before)
  })

  test('with a world, the biome is the world\'s where none is given, and follows the camera', () => {
    let biome = 'plains'
    const viewer = stubViewer(() => biome)
    Viewer.prototype.setEnvironment.call(viewer, { timeline, dimension, ticks: 6000 })
    expect(viewer.cameraBiome).toBe('plains')
    biome = 'desert'
    Viewer.prototype.followBiome.call(viewer)
    expect(viewer.cameraBiome).toBe('desert')
  })

  test('the camera player\'s effects stay on the light from one biome to the next', () => {
    let biome = 'plains'
    const viewer = stubViewer(() => biome)
    Viewer.prototype.setEnvironment.call(viewer, { timeline, dimension, ticks: 6000, effects: { nightVision: { duration: 1000 } } })
    const nightVision = viewer.environment.nightVision
    expect(nightVision).toBeGreaterThan(0)
    biome = 'desert'
    Viewer.prototype.followBiome.call(viewer)
    expect(viewer.environment.nightVision).toBe(nightVision)
  })

  test('lightning flashes the sky a little way to pale blue, and lights it fully, while it lasts', () => {
    const viewer = stubViewer(null)
    Viewer.prototype.setEnvironment.call(viewer, { timeline, dimension, ticks: 6000, biome: 'plains' })
    const before = viewer.environment
    viewer.entities.skyFlashing = true
    Viewer.prototype.followFlash.call(viewer)
    // (from the plains' blue, 0, 0, 255: 22% of the way to 204, 204, 255 as 8-bit values)
    expect(viewer.environment.skyColor.map((v) => Math.round(v * 255))).toEqual([44, 44, 255])
    expect(viewer.environment.skyLightFactor).toBe(1)
    viewer.entities.skyFlashing = false
    Viewer.prototype.followFlash.call(viewer)
    expect(viewer.environment.skyColor).toEqual(before.skyColor)
  })
})
