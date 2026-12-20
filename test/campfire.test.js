/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { campfireItems, holdsData, isBlockEntity } = require('../viewer/lib/blockEntities')

// Where a slot's item has its own origin, and where its +x points, in the block (CampfireRenderer.submit)
function placed (group, index) {
  group.updateMatrixWorld(true)
  const item = group.children[index].children[0].children[0]
  const origin = new THREE.Vector3().setFromMatrixPosition(item.matrixWorld)
  const along = new THREE.Vector3(1, 0, 0).applyMatrix4(item.matrixWorld).sub(origin)
  return { origin: origin.toArray().map((v) => Math.round(v * 1e4) / 1e4), along: along.toArray().map((v) => Math.round(v * 1e4) / 1e4 + 0) }
}

describe('what cooks on a campfire', () => {
  test('a campfire is told of with its data, and drawn as a block entity besides its block', () => {
    expect(holdsData('soul_campfire')).toBe(true)
    expect(isBlockEntity('campfire')).toBe(true)
  })

  test('each slot lies flat, a quarter turn on from the last, starting from the way the campfire faces', () => {
    const items = { Items: [{ Slot: 0, id: 'minecraft:beef', count: 1 }, { Slot: 1, id: 'minecraft:porkchop', count: 1 }] }
    const south = campfireItems(items, 'south', '26.1')
    expect(south.children.length).toBe(2)
    // (facing south, slot 0: turned by 0, laid down, out by -0.3125 on x and down by -0.3125 on y, which the
    // laying down takes to -z, at 0.375 of the size)
    expect(placed(south, 0)).toEqual({ origin: [0.1875, 0.4492, 0.1875], along: [0.375, 0, 0] })
    // (slot 1 from south is west: Direction.toYRot 90, turned by -90)
    expect(placed(south, 1)).toEqual({ origin: [0.8125, 0.4492, 0.1875], along: [0, 0, 0.375] })
    // (facing north, slot 0 is the north one: half round)
    expect(placed(campfireItems(items, 'north', '26.1'), 0)).toEqual({ origin: [0.8125, 0.4492, 0.8125], along: [-0.375, 0, 0] })
  })

  test('nothing to draw for no items, or items in no slot of the four', () => {
    expect(campfireItems(undefined, 'north', '26.1')).toBe(null)
    expect(campfireItems({ Items: [] }, 'north', '26.1')).toBe(null)
    expect(campfireItems({ Items: [{ Slot: 4, id: 'minecraft:beef' }] }, 'north', '26.1')).toBe(null)
  })
})
