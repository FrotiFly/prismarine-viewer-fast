/* eslint-env jest */
const { Vec3 } = require('vec3')
const { getSectionGeometry, wholeSixteenths, lightingCorners, elemFaces } = require('../viewer/lib/models')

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

// each has chunks of its own kind: 1.8's take nothing but a Vec3 for a place, and one of 1.18 has a palette
describe('a block of a real chunk, by version', () => {
  const { World } = require('../viewer/lib/world')
  test.each(['1.8.8', '1.12.2', '1.16.4', '1.18.1', '1.21.4'])('%s', (version) => {
    const column = new (require('prismarine-chunk')(version))({ minY: 0, worldHeight: 256 })
    const stone = require('minecraft-data')(version).blocksByName.stone
    column.setBlockStateId(new Vec3(3, 20, 5), stone.minStateId ?? stone.id << 4)
    const world = new World(version)
    world.addColumn(0, 0, column.toJson())
    const states = { stone: { variants: { normal: { model: { ...cubeModel(), ao: true } } } } }
    const { positions } = getSectionGeometry(0, 16, 0, world, states)
    expect(positions.length).toBe(6 * 4 * 3)
    expect(Math.min(...positions.filter((_, i) => i % 3 === 1))).toBe(20 - 16 - 8)
  })
})

describe('the cell of the atlas a vertex carries with its count of frames', () => {
  // an atlas of 4 by 4 cells
  const textureAlpha = { columns: 4, rows: 4, cells: new Uint8Array(16) }
  const statesWith = (texture) => {
    const model = cubeModel()
    model.textures = { particle: texture }
    for (const face of Object.values(model.elements[0].faces)) face.texture = texture
    return { stone: { variants: { normal: { model } } }, water: { variants: { normal: { model } } } }
  }
  const framesOf = (name, texture) => {
    const { tiles } = getSectionGeometry(0, 0, 0, { ...worldWith(name), textureAlpha }, statesWith(texture))
    return [...new Set(tiles)]
  }

  test('a texture in one cell: its number, counted row by row from 1, above the frames', () => {
    const texture = { u: 0.5, v: 0.25, su: 0.25, sv: 0.25, frames: 3 } // the third of the second row
    expect(framesOf('stone', texture)).toEqual([1024 * 7 + 3])
    expect(framesOf('water', texture)).toEqual([1024 * 7 + 3])
  })

  test('a texture over several cells: the frames alone', () => {
    expect(framesOf('stone', { u: 0, v: 0, su: 0.5, sv: 0.5 })).toEqual([1])
  })
})

describe('the parts of a block drawn in parts', () => {
  test('a part with AND is drawn where all of it holds (a chiseled bookshelf has slots on one side, not four)', () => {
    const part = (when) => ({ apply: { model: cubeModel() }, when })
    const states = { shelf: { multipart: [part({ AND: [{ facing: 'north' }, { slot: 'true' }] }), part({ AND: [{ facing: 'east' }, { slot: 'true' }] })] } }
    const world = worldWith('shelf')
    const getBlock = world.getBlock
    world.getBlock = (pos) => ({ ...getBlock(pos), getProperties: () => ({ facing: 'north', slot: true }) })
    expect(getSectionGeometry(0, 0, 0, world, states).positions).toHaveLength(6 * 4 * 3)
  })
})

describe('what the mesher takes from the game for plants and fluids', () => {
  const { rescaleRotation, insetUv, fluidFlow, ownFluidHeight } = require('../viewer/lib/models')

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
    const { SectionView, index } = require('../viewer/lib/sectionView')
    const worldOf = (blocks) => new SectionView().load({ getBlock: (pos) => blocks[`${pos.x},${pos.y},${pos.z}`] ?? stone }, 0, 0, 0, () => 0)
    const origin = index(0, 0, 0)
    // a source with a lower level to its east and stone elsewhere: it runs east
    const east = worldOf({ '0,0,0': water(0), '1,0,0': water(2) })
    const flow = fluidFlow(east, origin, { kind: 'water', level: 0 })
    expect(flow[0]).toBeGreaterThan(0)
    expect(flow[1]).toBe(0)
    // a pool: nothing lower anywhere
    const still = worldOf({ '0,0,0': water(0), '1,0,0': water(0), '-1,0,0': water(0), '0,0,1': water(0), '0,0,-1': water(0) })
    expect(fluidFlow(still, origin, { kind: 'water', level: 0 })).toEqual([0, 0])
    // over an edge: air to the north with the same fluid below it
    const edge = worldOf({ '0,0,0': water(7), '0,0,-1': air, '0,-1,-1': water(8) })
    expect(fluidFlow(edge, origin, { kind: 'water', level: 7 })[1]).toBeLessThan(0)
  })
})

describe('smooth light between corners', () => {
  test('is cut to whole sixteenths of a level, as the game keeps it (LightCoordsUtil.smoothWeightedBlend)', () => {
    // (a corner's light, a whole level or a quarter of one, stays as it is)
    expect(wholeSixteenths(7 / 15)).toBeCloseTo(7 / 15, 9)
    expect(wholeSixteenths((7 + 8 + 8 + 8) / 60)).toBeCloseTo((7 + 8 + 8 + 8) / 60, 9)
    // (three tenths of the way from level 7 to 8: 7.3 levels, 116.8 sixteenths, cut to 116)
    expect(wholeSixteenths((7 * 0.7 + 8 * 0.3) / 15) * 240).toBeCloseTo(116, 9)
    expect(wholeSixteenths(1)).toBe(1)
  })
})

describe('where smooth lighting takes the corners of a face to be', () => {
  const element = { from: [0, 0, 8], to: [16, 16, 8] }
  test('where they are, for a face not turned', () => {
    const corners = lightingCorners(element, elemFaces.north.corners, null, null, null, null)
    expect(corners.map(([x, y]) => [x, y]).sort()).toEqual([[0, 0], [0, 1], [1, 0], [1, 1]])
  })

  test('at the corners of its bounding box, for a face turned (BlockModelLighter.prepareQuadShape)', () => {
    const c = Math.cos(Math.PI / 4)
    const turn = [[c, 0, c], [0, 1, 0], [-c, 0, c]]
    const origin = [8, 8, 8]
    const shift = origin.map((value, axis) => value - turn[axis].reduce((sum, m, k) => sum + m * origin[k], 0))
    const corners = lightingCorners(element, elemFaces.north.corners, turn, shift, null, null)
    // (the face reaches 8 ± 8·cos 45° along x: where its corners at 0 and 16 are taken to be)
    const low = (8 - 8 * c) / 16
    const high = (8 + 8 * c) / 16
    for (const [index, corner] of corners.entries()) {
      const unturned = elemFaces.north.corners[index]
      expect(corner[0]).toBeCloseTo(unturned[0] ? high : low, 6)
      expect(corner[1]).toBeCloseTo(unturned[1] ? 1 : 0, 6)
    }
  })
})
