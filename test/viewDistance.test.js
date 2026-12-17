/* eslint-env jest */
const { Vec3 } = require('vec3')
const { WorldView } = require('../viewer/lib/worldView')

test('the columns in view are the game\'s: as many chunks off as the distance along an axis, the corners round', async () => {
  const seen = new Set()
  const world = { getColumnAt: (at) => { seen.add(`${at.x / 16},${at.z / 16}`); return null } }
  await new WorldView(world, 6, new Vec3(0, 0, 0)).init(new Vec3(0, 0, 0))
  for (const place of ['6,0', '-6,0', '0,6', '0,-6', '5,5', '-5,-5']) expect(seen).toContain(place)
  for (const place of ['7,0', '0,-7', '6,6', '-6,-6']) expect(seen).not.toContain(place)
})

describe('the render distance', () => {
  const column = { toJson: () => '{}' }
  const viewOf = (distance) => {
    const shown = new Set()
    const view = new WorldView({ getColumnAt: () => column }, distance, new Vec3(0, 0, 0), null, { blockEntities: false })
    view.on('loadChunk', ({ x, z }) => shown.add(`${x / 16},${z / 16}`))
    view.on('unloadChunk', ({ x, z }) => shown.delete(`${x / 16},${z / 16}`))
    return { view, shown }
  }

  test('can be changed while running: what is wanted is loaded, what is not is let go', async () => {
    const { view, shown } = viewOf(3)
    await view.init(new Vec3(8, 64, 8))
    const few = shown.size
    expect(shown).not.toContain('5,0')
    await view.setViewDistance(5)
    expect(shown).toContain('5,0')
    expect(shown).not.toContain('6,0')
    await view.setViewDistance(3)
    expect(shown.size).toBe(few)
  })

  test('is a whole number of chunks', async () => {
    const { view } = viewOf(3)
    for (const wrong of [0, -1, 2.5, '6', NaN]) {
      expect(() => viewOf(wrong)).toThrow(RangeError)
      await expect(view.setViewDistance(wrong)).rejects.toThrow(RangeError)
    }
    expect(view.viewDistance).toBe(3)
  })
})
