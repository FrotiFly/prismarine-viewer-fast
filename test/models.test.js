/* eslint-env jest */
const { Vec3 } = require('vec3')
const { getSectionGeometry } = require('../viewer/lib/models')

// A minimal resolved cube model (textures already atlas-resolved to {u,v,su,sv}), no cullface so it needs no neighbours.
function cubeModel () {
  const texture = { u: 0, v: 0, su: 1, sv: 1 }
  const faces = {}
  for (const face of ['down', 'up', 'north', 'south', 'west', 'east']) faces[face] = { texture }
  return { ao: false, textures: { particle: texture }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces }] }
}

function fakeBlock (name, pos) {
  return {
    name,
    position: pos,
    biome: { name: 'plains' },
    // (air is neither a cube nor opaque: a block shut in by opaque cubes is not drawn at all)
    isCube: name !== 'air',
    transparent: name === 'air',
    type: 1,
    getProperties: () => ({})
  }
}

// A world with a single block of `name` at the section origin, air everywhere else.
function worldWith (name) {
  return {
    getBlock (pos) {
      const isOrigin = pos.x === 0 && pos.y === 0 && pos.z === 0
      return fakeBlock(isOrigin ? name : 'air', new Vec3(pos.x, pos.y, pos.z))
    }
  }
}

const blocksStates = {
  oak_stairs: { variants: { normal: { model: cubeModel() } } },
  air: { variants: { normal: { model: cubeModel() } } },
  cave_air: { variants: { normal: { model: cubeModel() } } },
  void_air: { variants: { normal: { model: cubeModel() } } }
}

describe('getModelVariants air-name matching', () => {
  // Regression: `block.name.includes('air')` also matched "stairs" (st-air-s), hiding every *_stairs block.
  test('a *_stairs block is rendered (not skipped as air)', () => {
    const geo = getSectionGeometry(0, 0, 0, worldWith('oak_stairs'), blocksStates)
    expect(geo.positions.length).toBeGreaterThan(0)
  })

  test('the air blocks are still skipped', () => {
    for (const name of ['air', 'cave_air', 'void_air']) {
      expect(getSectionGeometry(0, 0, 0, worldWith(name), blocksStates).positions.length).toBe(0)
    }
  })
})

describe('what the mesher takes from the game for plants and fluids', () => {
  const { rescaleRotation, insetUv, fluidFlow, ownFluidHeight } = require('../viewer/lib/models')
  const { Vec3 } = require('vec3')

  test('a rescaled rotation stretches the element to the block\'s sides again (CuboidRotation.computeTransform)', () => {
    const c = Math.SQRT1_2
    // 45 degrees about y: x and z are stretched by the square root of two, y is not
    const turned = rescaleRotation([[c, 0, c], [0, 1, 0], [-c, 0, c]])
    expect(turned[0][0]).toBeCloseTo(1)
    expect(turned[2][0]).toBeCloseTo(-1)
    expect(turned[1][1]).toBe(1)
    // a rotation by nothing is left alone
    expect(rescaleRotation([[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]])
  })

  test('texture coordinates stop a hair short of the tile\'s edge', () => {
    expect(insetUv(0)).toBeGreaterThan(0)
    expect(insetUv(0)).toBeLessThan(0.001)
    expect(insetUv(1)).toBeLessThan(1)
    expect(insetUv(0.5)).toBe(0.5)
  })

  test('a fluid stands by its level and runs towards where it stands lower (FlowingFluid)', () => {
    expect(ownFluidHeight({ level: 0 })).toBeCloseTo(8 / 9)
    expect(ownFluidHeight({ level: 3 })).toBeCloseTo(5 / 9)
    expect(ownFluidHeight({ level: 8 })).toBeCloseTo(8 / 9)
    const water = (level) => ({ name: 'water', metadata: level, boundingBox: 'empty' })
    const stone = { name: 'stone', boundingBox: 'block' }
    const air = { name: 'air', boundingBox: 'empty' }
    const worldOf = (blocks) => ({ getBlock: (pos) => blocks[`${pos.x},${pos.y},${pos.z}`] ?? stone })
    // a source with a lower level to its east and stone elsewhere: it runs east
    const east = worldOf({ '0,0,0': water(0), '1,0,0': water(2) })
    const flow = fluidFlow(east, new Vec3(0, 0, 0), { kind: 'water', level: 0 })
    expect(flow[0]).toBeGreaterThan(0)
    expect(flow[1]).toBe(0)
    // a pool: nothing lower anywhere
    const still = worldOf({ '0,0,0': water(0), '1,0,0': water(0), '-1,0,0': water(0), '0,0,1': water(0), '0,0,-1': water(0) })
    expect(fluidFlow(still, new Vec3(0, 0, 0), { kind: 'water', level: 0 })).toEqual([0, 0])
    // over an edge: air to the north with the same fluid below it
    const edge = worldOf({ '0,0,0': water(7), '0,0,-1': air, '0,-1,-1': water(8) })
    expect(fluidFlow(edge, new Vec3(0, 0, 0), { kind: 'water', level: 7 })[1]).toBeLessThan(0)
  })
})
