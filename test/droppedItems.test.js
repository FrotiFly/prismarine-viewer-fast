/**
 * @jest-environment node
 */
/* eslint-env jest */
const THREE = require('three')

// Texture loads are held until a test releases them; the index and pixels answer at once.
const mockTextureLoads = []
jest.mock('../viewer/lib/utils', () => ({
  loadJSON: (url, onLoad) => onLoad([
    { name: 'diamond', texture: 'minecraft:items/diamond' },
    { name: 'decorated_pot', texture: 'minecraft:entity/decorated_pot/decorated_pot_side' }
  ]),
  loadPixels: (path, onLoad) => onLoad({ width: 1, height: 1, data: [255, 255, 255, 255] }),
  loadTexture: (path, onLoad) => mockTextureLoads.push(onLoad)
}))
jest.mock('canvas', () => ({ createCanvas: () => ({}) }))
jest.mock('../viewer/lib/entity/Entity', () => function () { throw new Error('no entity models here') })

const { Entities } = require('../viewer/lib/entities')

const flush = () => new Promise(resolve => setImmediate(resolve))
const pos = { x: 0, y: 64, z: 0 }
const spawn = extra => ({ id: 1, name: 'item', pos, width: 0.25, height: 0.25, ...extra })

function setup () {
  mockTextureLoads.length = 0
  const scene = new THREE.Scene()
  const entities = new Entities(scene)
  entities.setVersion('1.21.4')
  return { scene, entities }
}

const isMissingModel = o => o.isMesh && o.material.color?.getHex() === 0xff00ff

describe('dropped items', () => {
  it('has no mesh until the stack is known, even after moving', async () => {
    const { scene, entities } = setup()
    entities.update(spawn())
    entities.update({ id: 1, pos, pitch: 0, yaw: 1 })
    expect(entities.entities[1]).toBeUndefined()
    expect(scene.children).toHaveLength(0)

    entities.update({ id: 1, pos, itemName: 'diamond' })
    const mesh = entities.entities[1]
    expect(mesh.item).toBeDefined()
    await flush()
    mockTextureLoads.shift()(new THREE.Texture())
    expect(mesh.item.pivot.children).toHaveLength(1)
    let missing = 0
    scene.traverse(o => { if (isMissingModel(o)) missing++ })
    expect(missing).toBe(0)
  })

  it.each(['pale_oak_planks', 'decorated_pot'])('falls back to the missing model for %s', async itemName => {
    const { entities } = setup()
    entities.update(spawn())
    entities.update({ id: 1, pos, itemName })
    await flush()
    const group = entities.entities[1]
    expect(group.children.filter(isMissingModel)).toHaveLength(1)
    expect(group.children.find(isMissingModel).geometry.parameters.width).toBe(0.25)
    expect(mockTextureLoads).toHaveLength(0)
  })

  it('frees its geometry and material but not the shared map', async () => {
    const { entities } = setup()
    entities.update(spawn({ itemName: 'diamond' }))
    await flush()
    const map = new THREE.Texture()
    mockTextureLoads.shift()(map)
    const [mesh] = entities.entities[1].item.pivot.children
    const geometry = jest.spyOn(mesh.geometry, 'dispose')
    const material = jest.spyOn(mesh.material, 'dispose')
    const mapDispose = jest.spyOn(map, 'dispose')

    entities.update({ id: 1, delete: true })
    expect(geometry).toHaveBeenCalled()
    expect(material).toHaveBeenCalled()
    expect(mapDispose).not.toHaveBeenCalled()
  })

  it('builds nothing when a texture arrives after removal', async () => {
    const { entities } = setup()
    entities.update(spawn({ itemName: 'diamond' }))
    await flush()
    const group = entities.entities[1]
    entities.update({ id: 1, delete: true })
    mockTextureLoads.shift()(new THREE.Texture())
    expect(group.item.pivot.children).toHaveLength(0)
  })

  it('is not turned by the entity\'s yaw (ItemEntityRenderer turns it by its spin alone)', async () => {
    const TWEEN = require('@tweenjs/tween.js')
    const { entities } = setup()
    // (mineflayer's yaw for the game's 0 is pi: a furnace summoned facing nowhere would show its front to the south)
    entities.update(spawn({ itemName: 'diamond', yaw: Math.PI }))
    entities.update({ id: 1, pos, yaw: 2 })
    TWEEN.update(performance.now() + 10000)
    expect(entities.entities[1].rotation.y).toBe(0)
  })

  it('forgets a pending item once it is deleted', () => {
    const { entities } = setup()
    entities.update(spawn())
    entities.update({ id: 1, delete: true })
    expect(entities.items[1]).toBeUndefined()
  })
})

describe('a block as an item, without the game\'s own item models', () => {
  const { blockItemModel, blockItemGeometry } = require('../viewer/lib/entity/Item')
  const tile = (u) => ({ u, v: 0, su: 0.1, sv: 0.1 })
  const cube = (textures) => ({ elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: Object.fromEntries(Object.entries(textures).map(([face, u]) => [face, { texture: tile(u) }])) }] })
  const log = cube({ up: 0.5, down: 0.5, north: 0.2, south: 0.2, west: 0.2, east: 0.2 })

  test('the block\'s model as it stands by default: a log upright, a furnace not turned', () => {
    const states = {
      oak_log: { variants: { 'axis=x': { model: cube({ up: 0.2 }), x: 90, y: 90 }, 'axis=y': { model: log }, 'axis=z': { model: cube({ up: 0.2 }), x: 90 } } },
      furnace: { variants: { 'facing=east,lit=false': { model: log, y: 90 }, 'facing=north,lit=false': { model: log } } },
      fence: { multipart: [] },
      air: { variants: { '': { model: { elements: [] } } } }
    }
    expect(blockItemModel(states, 'oak_log')).toBe(log)
    expect(blockItemModel(states, 'furnace')).toBe(states.furnace.variants['facing=north,lit=false'].model)
    expect(blockItemModel(states, 'fence')).toBe(null)
    expect(blockItemModel(states, 'air')).toBe(null)
    expect(blockItemModel(states, 'nothing')).toBe(null)
  })

  test('every face has its own texture: a log\'s ends are not its sides', () => {
    const geometry = blockItemGeometry(log)
    const normal = geometry.getAttribute('normal')
    const uv = geometry.getAttribute('uv')
    expect(normal.count).toBe(24)
    for (let i = 0; i < normal.count; i++) {
      const end = normal.getY(i) !== 0
      // (the end's tile starts at u 0.5, the bark's at 0.2; each is 0.1 wide)
      expect(uv.getX(i)).toBeGreaterThanOrEqual(end ? 0.4999 : 0.1999)
      expect(uv.getX(i)).toBeLessThanOrEqual(end ? 0.6001 : 0.3001)
    }
    // one block across around its middle
    geometry.computeBoundingBox()
    expect(geometry.boundingBox.min.toArray()).toEqual([-0.5, -0.5, -0.5])
    expect(geometry.boundingBox.max.toArray()).toEqual([0.5, 0.5, 0.5])
    expect(geometry.getIndex().count).toBe(36)
  })

  test('a face\'s texture is turned by its own rotation, as the terrain turns it', () => {
    const turned = { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: { u: 0, v: 0, su: 1, sv: 1 }, rotation: 90 } } }] }
    const plain = { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: { texture: { u: 0, v: 0, su: 1, sv: 1 } } } }] }
    const a = blockItemGeometry(turned).getAttribute('uv')
    const b = blockItemGeometry(plain).getAttribute('uv')
    // (a quarter turn: each corner takes the texture coordinates of another corner)
    const corner = (uv, i) => [Math.round(uv.getX(i)), Math.round(uv.getY(i))]
    const plainCorners = [0, 1, 2, 3].map(i => corner(b, i))
    const turnedCorners = [0, 1, 2, 3].map(i => corner(a, i))
    expect(turnedCorners).not.toEqual(plainCorners)
    expect([...turnedCorners].sort()).toEqual([...plainCorners].sort())
    // a turn of 0 is no turn
    expect(blockItemGeometry({ elements: [{ ...turned.elements[0], faces: { up: { ...turned.elements[0].faces.up, rotation: 0 } } }] }).getAttribute('uv').array).toEqual(b.array)
  })
})

describe('a block as an item, from the game\'s own item models', () => {
  const gameModels = require('../viewer/lib/gameModels')
  afterAll(() => gameModels.setGameModels(null))
  // A quad of the file: x y z u v nx ny nz r g b a for each of four corners, on the face facing `normal`
  const quad = (normal) => [0, 1, 2, 3].flatMap(corner => [corner & 1, corner >> 1, 0, corner & 1, corner >> 1, ...normal, 1, 1, 1, 1])

  test('each face is drawn with the texture the game submitted it with: a log\'s bark on its sides, its end grain on top and bottom', () => {
    const bark = 'minecraft:textures/block/oak_log.png'
    const end = 'minecraft:textures/block/oak_log_top.png'
    gameModels.setGameModels({
      cubes: [],
      entities: {},
      blocks: {},
      blockModels: [],
      items: {
        oak_log: {
          layers: [{ rt: 'item_cutout', cull: true, quads: { [bark]: [...quad([0, 0, -1]), ...quad([0, 0, 1]), ...quad([1, 0, 0]), ...quad([-1, 0, 0])], [end]: [...quad([0, 1, 0]), ...quad([0, -1, 0])] } }],
          fixed: [new THREE.Matrix4().toArray()]
        }
      }
    })
    for (const display of ['ground', 'fixed']) {
      const mesh = gameModels.gameItemMesh('oak_log', display, '26.1')
      const byTexture = {}
      mesh.traverse(o => {
        if (!o.isMesh) return
        const normals = o.geometry.getAttribute('normal')
        for (let i = 0; i < normals.count; i++) {
          const key = normals.getY(i) !== 0 ? 'ends' : 'sides'
          ;(byTexture[key] = byTexture[key] ?? new Set()).add(o.material)
        }
      })
      expect(byTexture.sides.size).toBe(1)
      expect(byTexture.ends.size).toBe(1)
      expect([...byTexture.sides][0]).not.toBe([...byTexture.ends][0])
      mesh.dispose()
    }
  })
})

describe('how far off an entity is drawn (Entity.shouldRenderAtSqrDistance)', () => {
  const { drawDistance } = require('../viewer/lib/entities')
  const gameModels = require('../viewer/lib/gameModels')
  afterAll(() => gameModels.setGameModels(null))

  test('64 times the mean side of its box, stretched by the view scale', () => {
    expect(drawDistance('item', 0.25, 0.25)).toBe(16)
    expect(drawDistance('cow', 0.9, 1.4)).toBeCloseTo((0.9 + 0.9 + 1.4) / 3 * 64)
    expect(drawDistance('item', 0.25, 0.25, 2.5)).toBe(40)
  })

  test('what the game itself answered for the type, where its models file says', () => {
    gameModels.setGameModels({ cubes: [], entities: { item_frame: { far: 4096, layers: [] }, item: { far: 16, layers: [] } }, blocks: {}, blockModels: [] })
    expect(drawDistance('item_frame', 0.5, 0.5)).toBe(4096)
    expect(drawDistance('item', 0.25, 0.25)).toBe(16)
    expect(drawDistance('unknown', 1, 1)).toBe(64)
  })
})
