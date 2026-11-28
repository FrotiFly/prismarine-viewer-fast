/* eslint-env jest */
const { Vec3 } = require('vec3')
const { World } = require('../viewer/lib/world')
const { isBlockEntity } = require('../viewer/lib/blockEntities')

const version = '1.21.4'
const mcData = require('minecraft-data')(version)
const Chunk = require('prismarine-chunk')(version)

function worldWith (place) {
  const column = new Chunk()
  place(column)
  const world = new World(version)
  world.addColumn(0, 0, column.toJson())
  return world
}

describe('the viewer\'s own world copy', () => {
  test('finds the block entities of a column and nothing else', () => {
    const world = worldWith((column) => {
      column.setBlockStateId(new Vec3(3, 70, 5), mcData.blocksByName.chest.defaultState)
      column.setBlockStateId(new Vec3(4, 70, 5), mcData.blocksByName.stone.defaultState)
      column.setBlockStateId(new Vec3(9, -20, 1), mcData.blocksByName.chest.defaultState)
    })
    const found = world.blockEntitiesIn(0, 0, isBlockEntity)
    expect(found.map((f) => `${f.name}@${f.pos.x},${f.pos.y},${f.pos.z}`).sort()).toEqual(['chest@3,70,5', 'chest@9,-20,1'])
    expect(found[0].properties).toHaveProperty('facing')
    expect(world.blockEntitiesIn(16, 0, isBlockEntity)).toEqual([])
  })

  test('gives the terrain top of a column, and follows a block placed on it', () => {
    const world = worldWith((column) => {
      for (let y = -64; y <= 63; y++) column.setBlockStateId(new Vec3(2, y, 2), mcData.blocksByName.stone.defaultState)
      column.setBlockStateId(new Vec3(2, 64, 2), mcData.blocksByName.torch.defaultState) // does not stop rain
    })
    expect(world.precipitationAt(2, 2).top).toBe(64)
    expect(world.precipitationAt(40, 2)).toBeNull()
    world.setBlockStateId(new Vec3(2, 80, 2), mcData.blocksByName.glass.defaultState)
    expect(world.precipitationAt(2, 2).top).toBe(81)
  })
})
