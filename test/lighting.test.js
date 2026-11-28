/* eslint-env jest */
const { relight, relightAll } = require('../viewer/lib/lighting')

// A small world held in maps: everything is air unless set, with the light given
function makeWorld ({ sky = 0 } = {}) {
  const blocks = new Map()
  const light = new Map()
  const key = (x, y, z) => `${x},${y},${z}`
  return {
    setBlock: (x, y, z, emit, filter) => blocks.set(key(x, y, z), { emit, filter }),
    info: (x, y, z) => blocks.get(key(x, y, z)) ?? { emit: 0, filter: 0, air: true },
    get: (x, y, z) => light.get(key(x, y, z)) ?? { block: 0, sky },
    set: (x, y, z, block, skyLight) => light.set(key(x, y, z), { block, sky: skyLight })
  }
}

describe('relight', () => {
  test('a torch lights the air around it, one less per block', () => {
    const world = makeWorld()
    world.setBlock(0, 0, 0, 14, 0)
    relight(world, 0, 0, 0)
    expect(world.get(0, 0, 0).block).toBe(14)
    expect(world.get(1, 0, 0).block).toBe(13)
    expect(world.get(3, 0, 0).block).toBe(11)
    expect(world.get(2, 2, 0).block).toBe(10) // four steps away
    expect(world.get(14, 0, 0).block).toBe(0)
  })

  test('an opaque block stops light, which goes round it', () => {
    const world = makeWorld()
    world.setBlock(0, 0, 0, 14, 0)
    world.setBlock(1, 0, 0, 0, 15)
    relight(world, 0, 0, 0)
    expect(world.get(1, 0, 0).block).toBe(0)
    expect(world.get(2, 0, 0).block).toBe(10) // round the corner: four steps
  })

  test('removing the source takes its light away', () => {
    const world = makeWorld()
    world.setBlock(0, 0, 0, 14, 0)
    relight(world, 0, 0, 0)
    world.setBlock(0, 0, 0, 0, 0)
    relight(world, 0, 0, 0)
    expect(world.get(1, 0, 0).block).toBe(0)
    expect(world.get(0, 0, 0).block).toBe(0)
  })

  test('full sky light falls straight down undimmed and spreads sideways one less per block', () => {
    const world = makeWorld({ sky: 15 })
    // a roof over the centre, three wide
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) world.setBlock(x, 2, z, 0, 15)
    relight(world, 0, 0, 0)
    expect(world.get(5, -3, 0).sky).toBe(15) // open column
    expect(world.get(1, 1, 0).sky).toBe(14) // under the edge of the roof, beside an open column
    expect(world.get(0, 1, 0).sky).toBe(13) // under the middle
    expect(world.get(0, 2, 0).sky).toBe(0) // the roof itself
  })

  test('leaves and water dim light passing through them', () => {
    const world = makeWorld({ sky: 15 })
    for (let x = -16; x <= 16; x++) for (let z = -16; z <= 16; z++) world.setBlock(x, 3, z, 0, 1)
    relight(world, 0, 0, 0)
    expect(world.get(0, 3, 0).sky).toBe(14)
    expect(world.get(0, 2, 0).sky).toBe(13) // no longer full, so it drops going down too
  })

  test('a block that glows without the data saying so is taken from the light already there', () => {
    const world = makeWorld()
    world.setBlock(3, 0, 0, 0, 0) // a lichen-like block: no emission in the data
    // light as the server left it around it, at strength 7
    world.set(3, 0, 0, 7, 0)
    world.set(4, 0, 0, 6, 0)
    world.set(2, 0, 0, 6, 0)
    relight(world, 0, 0, 0)
    expect(world.get(3, 0, 0).block).toBe(7)
    expect(world.get(0, 0, 0).block).toBe(4)
  })

  test('light left over in air is not taken for a source', () => {
    const world = makeWorld()
    world.set(3, 0, 0, 13, 0) // stale light where a torch once stood
    world.set(4, 0, 0, 12, 0)
    relight(world, 0, 0, 0)
    expect(world.get(3, 0, 0).block).toBe(0)
    expect(world.get(4, 0, 0).block).toBe(0)
  })

  test('the changed block itself is never taken for such a source', () => {
    const world = makeWorld()
    world.set(0, 0, 0, 14, 0) // light left behind by a torch that has just been removed
    world.set(1, 0, 0, 13, 0)
    relight(world, 0, 0, 0)
    expect(world.get(0, 0, 0).block).toBe(0)
    expect(world.get(1, 0, 0).block).toBe(0)
  })

  test('recomputing an already lit world changes nothing', () => {
    const world = makeWorld({ sky: 15 })
    world.setBlock(2, 0, 1, 14, 0)
    relight(world, 0, 0, 0)
    expect(relight(world, 0, 0, 0)).toBe(0)
  })
})

describe('relightAll', () => {
  test('several changes in one pass give the same light as one after another', () => {
    const build = () => {
      const world = makeWorld({ sky: 15 })
      for (let x = -3; x <= 6; x++) for (let z = -3; z <= 3; z++) world.setBlock(x, 3, z, 0, 15) // a roof
      return world
    }
    const places = [[0, 0, 0], [5, 1, 2], [9, 0, -4]]
    const together = build()
    const apart = build()
    for (const [x, y, z] of places) {
      together.setBlock(x, y, z, 14, 0)
    }
    relightAll(together, places)
    for (const [x, y, z] of places) {
      apart.setBlock(x, y, z, 14, 0)
      relight(apart, x, y, z)
    }
    for (let x = -8; x <= 16; x++) for (let y = -4; y <= 6; y++) for (let z = -8; z <= 8; z++) expect(together.get(x, y, z)).toEqual(apart.get(x, y, z))
    expect(together.get(5, 1, 2).block).toBe(14)
  })

  test('no positions, no work', () => {
    expect(relightAll(makeWorld(), [])).toBe(0)
  })
})
