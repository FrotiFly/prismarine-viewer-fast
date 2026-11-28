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

describe('block changes in batches', () => {
  const state = (name) => mcData.blocksByName[name].defaultState

  test('only changes to what a block emits or dampens can change the light', () => {
    const world = new World(version)
    const fire = mcData.blocksByName.fire
    expect(world.changesLight(fire.minStateId, fire.minStateId + 1)).toBe(false) // a fire ageing
    expect(world.changesLight(state('air'), state('torch'))).toBe(true)
    expect(world.changesLight(state('air'), state('stone'))).toBe(true)
    expect(world.changesLight(state('stone'), state('dirt'))).toBe(false)
    expect(world.changesLight(undefined, state('stone'))).toBe(true)
    expect(world.changesLight(state('stone'), state('stone'))).toBe(false)
  })

  test('a relight reports what it changed, and that light can be set on another copy', () => {
    const build = () => worldWith((column) => {
      for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) column.setBlockStateId(new Vec3(x, 60, z), state('stone'))
      // give the column light sections to work with
      column.setBlockLight(new Vec3(8, 61, 8), 0)
      column.setSkyLight(new Vec3(8, 61, 8), 0)
    })
    const world = build()
    const copy = build()
    const at = new Vec3(8, 61, 8)
    world.setBlockStateId(at, state('torch'), false)
    expect(world.lightAt(9, 61, 8).block).toBe(0) // not relit yet
    const changes = []
    world.relightAround(at, changes)
    expect(world.lightAt(8, 61, 8).block).toBe(14)
    expect(world.lightAt(9, 61, 8).block).toBe(13)
    expect(changes.length % 5).toBe(0)
    expect(changes.length).toBeGreaterThan(5)
    copy.setBlockStateId(at, state('torch'), false)
    for (let i = 0; i < changes.length; i += 5) copy.setLight(changes[i], changes[i + 1], changes[i + 2], changes[i + 3], changes[i + 4])
    expect(copy.lightAt(9, 61, 8).block).toBe(13)
    expect(copy.lightAt(8, 64, 8).block).toBe(world.lightAt(8, 64, 8).block)
    expect(world.stateAt(8, 61, 8)).toBe(state('torch'))
    expect(world.stateAt(100, 61, 8)).toBeUndefined()
  })
})
