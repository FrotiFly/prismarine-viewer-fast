/* eslint-env jest */
const { computeEnvironment, computeFog } = require('../viewer/lib/environment')
const { cardinalShade, CARDINAL } = require('../viewer/lib/models')
const { entityLight } = require('../viewer/lib/shading')

// as the game's dimension_type files have them, cut down to what is seen
const NETHER = {
  cardinal_light: 'nether',
  skybox: 'none',
  timelines: '#minecraft:in_nether',
  attributes: {
    'minecraft:visual/ambient_light_color': '#302821',
    'minecraft:visual/fog_start_distance': 10.0,
    'minecraft:visual/fog_end_distance': 96.0,
    'minecraft:visual/sky_light_color': '#7a7aff',
    'minecraft:visual/sky_light_factor': 0.0
  }
}
const END = { skybox: 'end', timelines: '#minecraft:in_end', attributes: { 'minecraft:visual/sky_light_factor': 0.0, 'minecraft:visual/fog_color': '#181318', 'minecraft:visual/sky_color': '#000000' } }
const OVERWORLD = { timelines: '#minecraft:in_overworld', attributes: { 'minecraft:visual/cloud_color': '#ccffffff', 'minecraft:visual/fog_color': '#c0d8ff', 'minecraft:visual/sky_color': '#78a7ff' } }
// a day timeline that would darken the sky light at night
const DAY = { period_ticks: 24000, tracks: { 'minecraft:visual/sky_light_factor': { keyframes: [{ ticks: 0, value: 1 }, { ticks: 12000, value: 0.2 }] } } }

describe('a dimension as the game draws it', () => {
  test('the nether: no sky light, no day, near fog, no sky and no clouds', () => {
    const env = computeEnvironment({ timeline: DAY, dimension: NETHER, ticks: 12000 })
    expect(env.skyLightFactor).toBe(0)
    expect(env.skyLightColor.map(c => Math.round(c * 255))).toEqual([0x7a, 0x7a, 0xff])
    expect([env.skybox, env.cardinalLight]).toEqual(['none', 'nether'])
    expect(env.cloudAlpha).toBe(0)
    const fog = computeFog(env, { renderDistance: 8 })
    expect([fog.environmentalStart, fog.environmentalEnd]).toEqual([10, 96])
  })
  test('the end: its own sky, and the day is not its', () => {
    const env = computeEnvironment({ timeline: DAY, dimension: END, ticks: 12000 })
    expect([env.skybox, env.cardinalLight, env.skyLightFactor, env.cloudAlpha]).toEqual(['end', 'default', 0, 0])
  })
  test('the overworld keeps its day, clouds and far fog', () => {
    const env = computeEnvironment({ timeline: DAY, dimension: OVERWORLD, ticks: 12000 })
    expect(env.skyLightFactor).toBeCloseTo(0.2)
    expect(env.skybox).toBe('overworld')
    expect(env.cloudAlpha).toBeCloseTo(0.8)
    expect(computeFog(env, { renderDistance: 8 }).environmentalEnd).toBe(1024)
  })
  test('the nether shades tops and bottoms alike (CardinalLighting.NETHER)', () => {
    expect([cardinalShade([0, 1, 0]), cardinalShade([0, -1, 0])]).toEqual([1, 0.5])
    expect([cardinalShade([0, 1, 0], CARDINAL.nether), cardinalShade([0, -1, 0], CARDINAL.nether), cardinalShade([1, 0, 0], CARDINAL.nether)]).toEqual([0.9, 0.9, 0.6])
  })
  test('in the nether entities are lit from below too (Lighting.updateLevel)', () => {
    expect(entityLight([0, -1, 0])).toBeCloseTo(0.4)
    expect(entityLight([0, -1, 0], 'nether')).toBeGreaterThan(0.8)
  })
})

describe('the dimension the bot is in', () => {
  const { dimensionOf } = require('../lib/pageGameData')
  const { botEnvironment } = require('../lib/webGameData')
  const setup = { dimension: OVERWORLD, dimensions: { overworld: OVERWORLD, the_nether: NETHER, the_end: END } }
  test('is drawn by its own type, with or without its namespace', () => {
    expect(dimensionOf(setup, 'the_nether')).toBe(NETHER)
    expect(dimensionOf(setup, 'minecraft:the_end')).toBe(END)
  })
  test('else by the one the page was given', () => {
    expect(dimensionOf(setup, 'mods:elsewhere')).toBe(OVERWORLD)
    expect(dimensionOf({ dimension: OVERWORLD }, 'the_nether')).toBe(OVERWORLD)
  })
  test('is named with the time and weather', () => {
    expect(botEnvironment({ game: { dimension: 'the_nether' }, time: {} }).dimensionName).toBe('the_nether')
  })
})

describe('colours a dimension leaves to its biomes', () => {
  test('are the attributes\' own (black) where the biome gives none: the nether\'s fog is its biome\'s red, not the overworld\'s blue', () => {
    const env = computeEnvironment({ dimension: NETHER, ticks: 0, biome: { fogColor: '#330808' } })
    expect(env.skyColor).toEqual([0, 0, 0])
    expect(env.fogColor.map(c => Math.round(c * 255))).toEqual([0x33, 0x08, 0x08])
  })
})
