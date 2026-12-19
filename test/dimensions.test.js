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

describe('what the camera player is under', () => {
  const { lightmapColor, effectsLight, nightVisionScale } = require('../viewer/lib/environment')
  const { cameraEffects } = require('../lib/webGameData')
  const dark = { skyLightFactor: 1, skyLightColor: [1, 1, 1], ambientColor: [0.04, 0.04, 0.04] }
  test('night vision lights the dark as the game\'s lightmap does (#999999 at least), flickering at its end', () => {
    expect(lightmapColor(0, 0, dark)[0]).toBeLessThan(0.2)
    expect(lightmapColor(0, 0, { ...dark, ...effectsLight({ nightVision: { infinite: true } }) })[0]).toBeGreaterThan(0.6)
    expect(nightVisionScale({ duration: 1000 })).toBe(1)
    expect(nightVisionScale({ duration: 101 })).not.toBe(1)
  })
  test('blindness draws the fog in to five blocks, darkens it and hides the sky', () => {
    const env = computeEnvironment({ dimension: OVERWORLD, ticks: 6000 })
    const fog = computeFog(env, { renderDistance: 8, effects: { blindness: { infinite: true } } })
    expect([fog.environmentalStart, fog.environmentalEnd, fog.skyHidden]).toEqual([1.25, 5, true])
    expect(fog.color).toEqual([0, 0, 0])
  })
  test('darkness draws it in to fifteen, and night vision brightens it when there is no darkness', () => {
    const env = computeEnvironment({ dimension: OVERWORLD, ticks: 6000 })
    const fog = computeFog(env, { renderDistance: 8, effects: { darkness: { blend: 1 } } })
    expect([fog.environmentalStart, fog.environmentalEnd]).toEqual([11.25, 15])
    const dim = { ...env, fogColor: [0.1, 0.1, 0.2], skyColor: [0.1, 0.1, 0.2] }
    const plain = computeFog(dim, { renderDistance: 8 })
    const seeing = computeFog(dim, { renderDistance: 8, effects: { nightVision: 1 } })
    expect(Math.max(...seeing.color)).toBeCloseTo(1)
    expect(Math.max(...plain.color)).toBeLessThan(1)
  })
  test('are read from the bot by the effects\' names', () => {
    const bot = { registry: { effectsByName: { NightVision: { id: 15 }, Blindness: { id: 14 } } }, entity: { effects: { 15: { id: 15, duration: -1 } } } }
    expect(cameraEffects(bot)).toEqual({ nightVision: { duration: -1, infinite: true } })
  })
})

describe('an invisible entity (LivingEntityRenderer)', () => {
  const THREE = require('three')
  const { showInvisible } = require('../viewer/lib/entities')
  const made = () => {
    const mesh = new THREE.Group()
    const material = (layer, shownInvisible) => Object.assign(new THREE.MeshLambertMaterial({ map: new THREE.Texture() }), { userData: { own: true, layer, shownInvisible } })
    const body = material(0, false)
    const eyes = material(1, true)
    const armour = Object.assign(new THREE.MeshLambertMaterial(), { userData: { layer: 0 } })
    for (const m of [body, eyes, armour]) mesh.add(new THREE.Mesh(new THREE.BufferGeometry(), m))
    return { mesh, body, eyes, armour }
  }
  test('shows what it wears and its eyes, not its body', () => {
    const { mesh, body, eyes, armour } = made()
    showInvisible(mesh, true)
    expect([body.visible, eyes.visible, armour.visible]).toEqual([false, true, true])
    showInvisible(mesh, false)
    expect(body.visible).toBe(true)
  })
  test('keeps hidden what it hides when a texture comes later', () => {
    const { mesh, body } = made()
    body.map = null
    showInvisible(mesh, true)
    expect(body.visible).toBe(false)
    expect(body.userData.hidden).toBe(true)
  })
  test('shows a spectator its body, see-through', () => {
    const { mesh, body } = made()
    showInvisible(mesh, true, true)
    expect([body.visible, body.transparent]).toEqual([true, true])
    expect(body.opacity).toBeCloseTo(38 / 255)
    showInvisible(mesh, false, true)
    expect([body.transparent, body.opacity]).toEqual([false, 1])
  })
})

describe('the flames on something burning (FlameFeatureRenderer)', () => {
  const { flameQuads } = require('../viewer/lib/entity/flame')
  test('stand one over another, each narrower and further back, as many as its height takes', () => {
    // a zombie's box: 0.6 by 1.95
    const quads = flameQuads(0.6, 1.95)
    expect(quads.length).toBe(Math.ceil((1.95 / 0.84) / 0.45))
    expect(quads[0]).toMatchObject({ picture: 0, mirrored: false })
    expect(quads[1].x1).toBeCloseTo(quads[0].x1 * 0.9)
    expect(quads[1].y0).toBeCloseTo(0.45 * 0.84)
    expect(quads[1].z).toBeLessThan(quads[0].z)
    expect(quads[2]).toMatchObject({ picture: 0, mirrored: true })
  })
})

describe('the camera in lava or powder snow', () => {
  test('sees their colour, near or (a spectator) half its distance, and no sky', () => {
    const env = computeEnvironment({ dimension: OVERWORLD, ticks: 6000 })
    const lava = computeFog(env, { renderDistance: 6, inFluid: 'lava' })
    expect(lava.color.map(c => Math.round(c * 255))).toEqual([0x99, 0x1a, 0])
    expect([lava.environmentalStart, lava.environmentalEnd, lava.skyHidden]).toEqual([0.25, 1, true])
    expect(computeFog(env, { renderDistance: 6, inFluid: 'lava', spectator: true }).environmentalEnd).toBe(48)
    const snow = computeFog(env, { renderDistance: 6, inFluid: 'powder_snow' })
    expect([snow.environmentalStart, snow.environmentalEnd]).toEqual([0, 2])
  })
})

describe('a lead (LeashFeatureRenderer)', () => {
  const { leashVertices, turnedOffset, STEPS } = require('../viewer/lib/entity/leash')
  test('runs from one end to the other in two crossed strips, sagging, browns by turns', () => {
    const { positions, colors } = leashVertices([0, 0, 0], [4, 2, 0], () => [1, 1, 1])
    expect(positions.length).toBe(4 * (STEPS + 1) * 3)
    // (its first vertex at the start, lifted by the strip's 0.05; the last pair of the first strip at the end)
    expect(positions.slice(0, 3).map(v => +v.toFixed(3))).toEqual([0, 0.05, 0.025])
    expect(positions[2 * STEPS * 3]).toBeCloseTo(4)
    // (half way it hangs below the straight line: up a slope, y = dy * progress²)
    expect(positions[2 * (STEPS / 2) * 3 + 1]).toBeCloseTo(2 * 0.25 + 0.05)
    expect([colors[0], colors[6]]).toEqual([0.5 * 0.7, 0.5])
  })
  test('is tied in front of a creature, turned with its body', () => {
    // a creature facing east (the game's yaw -90): its offset 0.36 ahead lies 0.36 east
    expect(turnedOffset([0, 1, 0.36], -Math.PI / 2).map(v => +v.toFixed(3))).toEqual([0.36, 1, 0])
  })
})
