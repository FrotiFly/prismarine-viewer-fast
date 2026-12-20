/* eslint-env jest */
const { animateBlock, animateFluid, animateAround, campfireTick } = require('../viewer/lib/ambient')

const world = (blocks) => (x, y, z) => blocks[`${x},${y},${z}`] ?? { name: 'air', props: {}, air: true, full: false }

describe('what blocks give off (Block.animateTick)', () => {
  test('a torch smokes and burns at its tip; on a wall, out from the wall and higher', () => {
    const spawns = []
    const add = (...spawn) => spawns.push(spawn)
    animateBlock(world({ '1,64,1': { name: 'soul_torch', props: {} } }), 1, 64, 1, add)
    expect(spawns).toEqual([['smoke', 1.5, 64.7, 1.5, 0, 0, 0], ['soul_fire_flame', 1.5, 64.7, 1.5, 0, 0, 0]])
    spawns.length = 0
    animateBlock(world({ '1,64,1': { name: 'wall_torch', props: { facing: 'north' } } }), 1, 64, 1, add)
    // (facing north, it hangs on the wall to the south of it: out towards the south)
    expect(spawns[0][0]).toBe('smoke')
    expect(spawns[0].slice(1, 4).map((v) => Math.round(v * 100) / 100)).toEqual([1.5, 64.92, 1.77])
    expect(spawns[1][0]).toBe('flame')
  })

  test('an unlit furnace, candle or redstone torch gives off nothing; a lit one does', () => {
    const spawns = []
    const add = (...spawn) => spawns.push(spawn)
    for (const name of ['furnace', 'candle', 'redstone_torch']) animateBlock(world({ '0,0,0': { name, props: { lit: 'false', facing: 'south', candles: 1 } } }), 0, 0, 0, add)
    expect(spawns).toEqual([])
    animateBlock(world({ '0,0,0': { name: 'redstone_torch', props: { lit: 'true' } } }), 0, 0, 0, add)
    expect(spawns[0][0]).toBe('dust')
    expect(spawns[0][7]).toEqual({ color: 0xff0000, scale: 1 })
  })

  test('fire on solid ground smokes over its upper half', () => {
    const spawns = []
    animateBlock(world({ '0,64,0': { name: 'fire', props: {} }, '0,63,0': { name: 'stone', props: {}, full: true } }), 0, 64, 0, (...spawn) => spawns.push(spawn))
    expect(spawns.length).toBe(3)
    for (const [kind, , y] of spawns) {
      expect(kind).toBe('large_smoke')
      expect(y).toBeGreaterThanOrEqual(64.5)
    }
  })

  test('around the player, blocks within 16 and 32 blocks are picked at random, 1334 of them a tick', () => {
    let asked = 0
    animateAround(() => { asked++; return null }, [0, 64, 0], 2)
    expect(asked).toBe(2 * 1334)
  })

  test('water drips through the ceiling under it, out of its bottom, where there is room below', () => {
    const stone = { name: 'stone', props: {}, full: true, shapes: [[0, 0, 0, 1, 1, 1]] }
    const air = { name: 'air', props: {}, air: true, shapes: [] }
    const blocks = { '0,65,0': { name: 'water', props: {}, fluid: true, shapes: [] }, '0,64,0': stone, '0,63,0': air }
    const spawns = []
    // (and specks in the water: WaterFluid.animateTick)
    const drips = (...spawn) => spawn[0] === 'underwater' ? null : spawns.push(spawn)
    for (let i = 0; i < 500; i++) animateFluid(world(blocks), 0, 65, 0, blocks['0,65,0'], drips)
    // (one time in ten)
    expect(spawns.length).toBeGreaterThan(20)
    expect(spawns.length).toBeLessThan(90)
    for (const [kind, x, y, z] of spawns) {
      expect(kind).toBe('dripping_water')
      expect(y).toBeCloseTo(63.95, 9)
      expect(x >= 0 && x <= 1 && z >= 0 && z <= 1).toBe(true)
    }
    // (none through glass, nor where there is no room)
    spawns.length = 0
    for (let i = 0; i < 200; i++) animateFluid(world({ ...blocks, '0,64,0': { ...stone, name: 'glass' } }), 0, 65, 0, blocks['0,65,0'], drips)
    for (let i = 0; i < 200; i++) animateFluid(world({ ...blocks, '0,63,0': stone }), 0, 65, 0, blocks['0,65,0'], drips)
    expect(spawns).toEqual([])
  })
})

describe("a lit campfire's smoke (CampfireBlockEntity.particleTick)", () => {
  test('two or three puffs one tick in nine or so, shown whatever the option and however far', () => {
    const spawns = []
    for (let i = 0; i < 2000; i++) campfireTick({ x: 0, y: 64, z: 0 }, { signal: true }, (...spawn) => spawns.push(spawn))
    expect(spawns.length / 2000).toBeGreaterThan(0.2)
    expect(spawns.length / 2000).toBeLessThan(0.36)
    for (const [kind, x, y, , , yd, , options] of spawns) {
      expect(kind).toBe('campfire_signal_smoke')
      expect(Math.abs(x - 0.5)).toBeLessThanOrEqual(1 / 3)
      expect(y).toBeGreaterThanOrEqual(64)
      expect(yd).toBe(0.07)
      expect(options).toEqual({ overrideLimiter: true, alwaysShow: true })
    }
  })
})

describe('what a biome fills the air with (visual/ambient_particles)', () => {
  test('its kinds, each with a chance for every block picked that is not a whole one', () => {
    const { biomeColors } = require('../viewer/lib/biomes')
    const colours = biomeColors({ attributes: { 'minecraft:visual/ambient_particles': [{ particle: { type: 'minecraft:white_ash' }, probability: 0.118093334 }] } })
    expect(colours.particles).toEqual([['white_ash', 0.118093334]])
    const spawns = []
    const air = { name: 'air', props: {}, air: true, full: false, shapes: [] }
    const stone = { name: 'stone', props: {}, full: true, shapes: [[0, 0, 0, 1, 1, 1]] }
    animateAround(() => air, [0, 64, 0], 1, undefined, () => [['white_ash', 0.5]]).forEach((spawn) => spawns.push(spawn))
    expect(spawns.length / 1334).toBeCloseTo(0.5, 1)
    expect(animateAround(() => stone, [0, 64, 0], 1, undefined, () => [['white_ash', 1]])).toEqual([])
  })
})
