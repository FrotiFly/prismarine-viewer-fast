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

describe('what an entity looks like, by its metadata', () => {
  const { gameModelKey } = require('../viewer/lib/entities')
  const { setGameModels } = require('../viewer/lib/gameModels')
  beforeAll(() => {
    const entities = {}
    for (const key of ['pufferfish', 'pufferfish#2', 'shulker', 'shulker#c3', 'tropical_fish', 'tropical_fish#1#4', 'zombie', 'zombie#baby', 'zombie#aggressive', 'zombie#aggressive#baby', 'zombie#armed#baby']) entities[key] = { layers: [{ rt: 'entity_cutout' }] }
    setGameModels({ format: 2, entities })
  })
  test("the game's own model for a puffed up pufferfish, a shulker's colour, a tropical fish's pattern", () => {
    expect(gameModelKey('pufferfish', { puff_state: 2 })).toBe('pufferfish#2')
    expect(gameModelKey('shulker', { color: 3 })).toBe('shulker#c3')
    expect(gameModelKey('shulker', { color: 16 })).toBe('shulker')
    expect(gameModelKey('tropical_fish', { type_variant: 1 | 4 << 8 | 7 << 16 | 2 << 24 })).toBe('tropical_fish#1#4')
  })
  test('a young zombie holding something lets its arms hang, angry or not', () => {
    const shovel = [{ name: 'iron_shovel' }]
    expect(gameModelKey('zombie', { baby: true, mob_flags: 4 }, shovel)).toBe('zombie#armed#baby')
    expect(gameModelKey('zombie', { baby: true, mob_flags: 4 }, [])).toBe('zombie#aggressive#baby')
    expect(gameModelKey('zombie', { mob_flags: 4 }, shovel)).toBe('zombie#aggressive')
  })
})

describe('what lies about', () => {
  const { clusterOffsets } = require('../viewer/lib/entity/Item')
  test('a stack shows as a few copies, scattered or stacked by its depth (ItemEntityRenderer)', () => {
    expect(clusterOffsets(1, 35, 1)).toHaveLength(1)
    expect(clusterOffsets(16, 35, 1)).toHaveLength(2)
    expect(clusterOffsets(32, 35, 1)).toHaveLength(3)
    expect(clusterOffsets(64, 35, 1)).toHaveLength(5)
    const scattered = clusterOffsets(32, 35, 1)
    expect(scattered[0]).toEqual([0, 0, 0])
    for (const offset of scattered.slice(1)) for (const axis of offset) expect(Math.abs(axis)).toBeLessThanOrEqual(0.15)
    expect(clusterOffsets(32, 35, 1)).toEqual(scattered) // the same for the same item
    const flat = clusterOffsets(32, 35, 1 / 16)
    expect(flat.map(([, , z]) => z)).toEqual([-3 / 32, 0, 3 / 32])
  })
})

describe('a phantom\'s wings (PhantomModel.setupAnim)', () => {
  const { phantomFlapTime, flapPhantom } = require('../viewer/lib/entities')
  const THREE = require('three')
  test('beat by its id times three and its age, the tail with them', () => {
    expect(phantomFlapTime(7, 1.5)).toBe(22.5)
    const parts = {}
    for (const name of ['left_wing_base', 'left_wing_tip', 'right_wing_base', 'right_wing_tip', 'tail_base', 'tail_tip']) parts[name] = [new THREE.Group()]
    flapPhantom({ gameModel: { parts } }, 0)
    expect(parts.left_wing_base[0].rotation.z).toBeCloseTo(16 * Math.PI / 180)
    expect(parts.right_wing_tip[0].rotation.z).toBeCloseTo(-16 * Math.PI / 180)
    expect(parts.tail_base[0].rotation.x).toBeCloseTo(-10 * Math.PI / 180)
  })
})
