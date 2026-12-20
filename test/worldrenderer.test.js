/* eslint-env jest */
const THREE = require('three')

// worldBounds.json callbacks stay pending until a test invokes them.
const mockBounds = { pending: [] }
jest.mock('../viewer/lib/utils', () => ({
  loadTexture: () => {},
  // (the atlas's pixels, read for its translucent tiles: never arrive here)
  loadPixels: () => {},
  loadJSON: (name, cb) => {
    if (name === 'worldBounds.json') mockBounds.pending.push(cb)
  }
}))

// Every dirty message must be answered with sectionsFinished, as worker.js
// does for sections it holds no chunk for.
const asked = ({ sections }) => Array.from({ length: sections.length / 4 }, (_, i) => sections.slice(i * 4, i * 4 + 4))
const heights = (worker, x, z) => worker.messages.filter(m => m.type === 'dirty').flatMap(asked).filter(s => s[0] === x && s[2] === z).map(s => s[1])
class FakeWorker {
  constructor () {
    this.messages = []
  }

  postMessage (data) {
    this.messages.push(data)
    if (data.type === 'dirty') {
      const finished = []
      for (const [x, y, z, serial] of asked(data)) finished.push(`${x},${y},${z}`, serial)
      setImmediate(() => this.onmessage({ data: { type: 'sectionsFinished', finished } }))
    }
  }
}
global.Worker = FakeWorker

const { WorldRenderer } = require('../viewer/lib/worldrenderer')

const BOUNDS = { '1.16.4': { minY: 0, worldHeight: 256 }, '1.18.2': { minY: -64, worldHeight: 384 }, '1.21.4': { minY: -64, worldHeight: 384 } }
const flush = () => new Promise(resolve => setImmediate(resolve))

function sectionGeometry (sx, sy, sz) {
  return {
    positions: new Float32Array(3),
    colors: new Float32Array(3),
    lights: new Float32Array(2),
    uvs: new Float32Array(2),
    tiles: new Float32Array(1),
    animations: null,
    indices: new Uint16Array(3),
    opaqueCount: 3,
    ways: [0, 0, 0, 3, 0, 0, 0],
    order: [0, 1, 2, 3, 4, 5, 6],
    box: [0, 0, 0, 1, 1, 1],
    bounds: [0, 0, 0, 1],
    sx,
    sy,
    sz
  }
}

describe('WorldRenderer with a delayed world bounds load', () => {
  let renderer
  let worker

  beforeEach(() => {
    mockBounds.pending = []
    renderer = new WorldRenderer(new THREE.Scene(), 1)
    worker = renderer.workers[0]
  })

  test('waitForChunksToRender covers columns added before the bounds land', async () => {
    renderer.setVersion('1.18.2')
    renderer.addColumn(0, 0, {})
    const rendered = jest.fn()
    const wait = renderer.waitForChunksToRender().then(rendered)
    await flush()
    expect(rendered).not.toHaveBeenCalled()

    mockBounds.pending[0](BOUNDS)
    await wait

    const ys = heights(worker, 0, 0)
    expect(Math.min(...ys)).toBe(-64)
    expect(Math.max(...ys)).toBe(304)
    expect(ys).toHaveLength(24)
    expect(renderer.sectionsOutstanding.size).toBe(0)
  })

  test('a removal queued before the bounds land does not touch a replacement world', async () => {
    renderer.setVersion('1.18.2')
    renderer.addColumn(0, 0, {})
    renderer.removeColumn(0, 0)

    renderer.setVersion('1.18.2')
    renderer.addColumn(0, 0, {})
    mockBounds.pending[1](BOUNDS)
    await flush()
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', geometry: sectionGeometry(0, 0, 0) } })
    const mesh = renderer.sectionMeshs['0,0,0']
    expect(mesh).toBeDefined()

    mockBounds.pending[0](BOUNDS)
    await flush()
    expect(renderer.sectionMeshs['0,0,0']).toBe(mesh)
    expect(renderer.scene.children).toContain(mesh)
  })

  test('a section asked for again is outstanding until that request is answered', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.addColumn(0, 0, {})
    await renderer.waitForChunksToRender()
    renderer.setSectionDirty({ x: 0, y: 0, z: 0 })
    const first = renderer.sectionsOutstanding.get('0,0,0')
    renderer.setSectionDirty({ x: 0, y: 0, z: 0 })
    renderer.sectionFinished('0,0,0', first)
    expect(renderer.sectionsOutstanding.size).toBe(1)
    renderer.sectionFinished('0,0,0', first + 1)
    expect(renderer.sectionsOutstanding.size).toBe(0)
  })

  test('faces that point away from the camera are left out, and what is left goes in as few draws as it can', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.addColumn(0, 0, {})
    await renderer.waitForChunksToRender()
    const geometry = { ...sectionGeometry(8, 8, 8), indices: new Uint16Array(24), opaqueCount: 21, ways: [3, 3, 3, 3, 3, 3, 3], box: [-8, -8, -8, 8, 8, 8] }
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', serial: 1, geometry } })
    const drawn = () => renderer.sectionMeshs['0,0,0'].geometry.groups.map(({ start, count, materialIndex }) => [start, count, materialIndex])
    expect(drawn()).toEqual([[0, 21, 0], [21, 3, 1]])
    // from inside it, all of them
    renderer.faceTheCamera({ x: 8, y: 8, z: 8 })
    expect(drawn()).toEqual([[0, 21, 0], [21, 3, 1]])
    // from the east, above and south of it: not those that point west, down or north
    renderer.faceTheCamera({ x: 40, y: 40, z: 40 })
    expect(drawn()).toEqual([[9, 12, 0], [21, 3, 1]])
    // from the west, level with it and to the north
    renderer.faceTheCamera({ x: -40, y: 8, z: -40 })
    expect(drawn()).toEqual([[0, 12, 0], [15, 3, 0], [21, 3, 1]])
  })

  test('after a lost WebGL context all columns are meshed again, and what the GPU held is dropped', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.addColumn(0, 0, {})
    await renderer.waitForChunksToRender()
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', geometry: sectionGeometry(0, 0, 0) } })
    const mesh = renderer.sectionMeshs['0,0,0']
    const asked = heights(worker, 0, 0).length

    renderer.meshAgain()
    expect(renderer.scene.children).not.toContain(mesh)
    expect(renderer.sectionMeshs).toEqual({})
    await flush()
    expect(heights(worker, 0, 0).length).toBe(asked + 16)
  })

  test('a section that comes in after its column is gone does not upset what is in sight', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.setHideUnseen(true)
    renderer.addColumn(0, 0, {})
    renderer.addColumn(160, 160, {})
    await renderer.waitForChunksToRender()
    renderer.removeColumn(160, 160)
    const open = new Uint8Array(6).fill(63)
    for (const key of ['160,240,160', '0,0,0']) worker.onmessage({ data: { type: 'geometry', key, open, geometry: null } })
    expect(() => renderer.updateSight(new THREE.Vector3(8, 70, 8))).not.toThrow()
    expect([...renderer.openSections.keys()]).toEqual(['0,0,0'])
  })

  test('water is drawn after entities however far its section, and before the weather', () => {
    const item = (name, material, z, renderOrder = 0) => ({ name, material, z, renderOrder, groupOrder: 0, id: 0, object: new THREE.Object3D() })
    const items = [item('rain', {}, 1, 1020), item('water', renderer.blendMaterial, 50), item('armour', {}, 5, 7), item('near', {}, 5), item('far', {}, 90)]
    expect(items.sort(renderer.drawOrder()).map(({ name }) => name)).toEqual(['far', 'near', 'armour', 'water', 'rain'])
  })

  test('of two sections as deep into the picture, the one farther from the camera is drawn first', () => {
    renderer.faceTheCamera(new THREE.Vector3(22, 0, 1))
    const item = (name, x, id) => ({ name, id, z: 7, renderOrder: 0, groupOrder: 0, material: renderer.blendMaterial, object: { position: new THREE.Vector3(x, 0, 8) } })
    const pool = item('pool', 8, 2)
    const glass = item('glass', 24, 1)
    expect([glass, pool].sort(renderer.drawOrder()).map(({ name }) => name)).toEqual(['pool', 'glass'])
  })

  test('the blended faces of a section are drawn the farthest first, from wherever the camera is', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.addColumn(0, 0, {})
    // two faces across z, at 0 and 4 from the section's middle
    const face = (z) => [0, 0, z, 1, 0, z, 0, 1, z, 1, 1, z]
    const indices = new Uint16Array([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7])
    const geometry = { ...sectionGeometry(8, 8, 8), positions: new Float32Array([...face(0), ...face(4)]), indices, opaqueCount: 0, ways: [0, 0, 0, 0, 0, 0, 0] }
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', geometry } })
    const first = () => renderer.sectionMeshs['0,0,0'].geometry.index.array[0]
    renderer.faceTheCamera(new THREE.Vector3(8, 8, 0))
    expect(first()).toBe(4)
    renderer.faceTheCamera(new THREE.Vector3(8, 8, 30))
    expect(first()).toBe(0)
  })

  test('a section that shows nothing is not in the scene', async () => {
    renderer.setVersion('1.16.4')
    mockBounds.pending[0](BOUNDS)
    renderer.addColumn(0, 0, {})
    await renderer.waitForChunksToRender()
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', serial: 1, geometry: sectionGeometry(0, 0, 0) } })
    expect(renderer.sectionMeshs['0,0,0']).toBeDefined()
    worker.onmessage({ data: { type: 'geometry', key: '0,0,0', serial: 2, geometry: null } })
    expect(renderer.sectionMeshs['0,0,0']).toBeUndefined()
  })

  test('a superseded bounds load does not overwrite the current world bounds', async () => {
    renderer.setVersion('1.16.4')
    renderer.setVersion('1.21.4')
    mockBounds.pending[1](BOUNDS)
    mockBounds.pending[0](BOUNDS)
    await flush()
    expect(renderer.minY).toBe(-64)
    expect(renderer.worldHeight).toBe(384)

    renderer.addColumn(0, 0, {})
    await renderer.waitForChunksToRender()
    const ys = heights(worker, 0, 0)
    expect(Math.min(...ys)).toBe(-64)
    expect(Math.max(...ys)).toBe(304)
  })
})

describe('how far up and down sections are drawn', () => {
  test('no further above or below the camera\'s section than the render distance, as the game draws them', () => {
    const renderer = new WorldRenderer(new THREE.Scene(), 1)
    for (const y of [-64, 0, 96, 112, 192]) renderer.sectionMeshs[`0,${y},0`] = new THREE.Object3D()
    const shown = () => Object.entries(renderer.sectionMeshs).filter(([, mesh]) => mesh.visible).map(([key]) => Number(key.split(',')[1]))
    // (without a render distance, all)
    renderer.updateSight(new THREE.Vector3(0, 200, 0))
    expect(shown()).toEqual([-64, 0, 96, 112, 192])
    // six sections from the camera's, the 12th (192..207): from the 6th up
    renderer.setVerticalRange(6)
    renderer.updateSight(new THREE.Vector3(0, 200, 0))
    expect(shown()).toEqual([96, 112, 192])
    renderer.updateSight(new THREE.Vector3(0, 10, 0))
    expect(shown()).toEqual([-64, 0, 96])
  })
})
