/* eslint-env jest */
// A viewer with no copy of the world, as the web viewer's page has it: what it draws that is not terrain takes
// its light from the mesher's worker, and so does the rain its place. With the worker itself, and no GPU.
const { EventEmitter } = require('events')
const { Vec3 } = require('vec3')
global.THREE = require('three')
global.Worker = require('worker_threads').Worker
const { Viewer } = require('../viewer')

const VERSION = '1.16.4'
const Chunk = require('prismarine-chunk')(VERSION)
const data = require('minecraft-data')(VERSION)

// Ground up to 63, with a room from 50 to 53 lit by 3 of block light
function column () {
  const chunk = new Chunk()
  const at = new Vec3(0, 0, 0)
  for (at.x = 0; at.x < 16; at.x++) {
    for (at.z = 0; at.z < 16; at.z++) {
      for (at.y = 0; at.y < 80; at.y++) {
        const room = at.y >= 50 && at.y < 54
        if (at.y < 64 && !room) chunk.setBlockStateId(at, data.blocksByName.stone.defaultState)
        chunk.setSkyLight(at, at.y >= 64 ? 15 : 0)
        chunk.setBlockLight(at, room ? 3 : 0)
        chunk.setBiome(at, data.biomesByName.plains.id)
      }
    }
  }
  return chunk.toJson()
}

describe('a viewer with no world of its own', () => {
  let viewer
  const sorted = { by: null }

  beforeAll(() => {
    const renderer = { domElement: { addEventListener () {} }, getSize: (size) => size.set(640, 360), setTransparentSort: (by) => { sorted.by = by } }
    viewer = new Viewer(renderer, { workers: 1 })
    viewer.setVersion(VERSION)
    viewer.listen(new EventEmitter())
    const chunk = column()
    for (const x of [-16, 0]) for (const z of [-16, 0]) viewer.addColumn(x, z, chunk)
  })
  afterAll(() => Promise.all(viewer.world.workers.map(worker => worker.terminate())))

  // Frames until the worker has told what they ask
  async function frames (until) {
    for (let i = 0; i < 200; i++) {
      viewer.update()
      if (until()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error('it never came to that')
  }
  const brightness = (mesh) => {
    let most = -1
    mesh.traverse(part => { if (part.material?.color) most = Math.max(most, part.material.color.r) })
    return most
  }

  test('lights an entity by where it stands', async () => {
    const zombie = (id, y) => viewer.updateEntity({ id, name: 'zombie', pos: new Vec3(4, y, 4), width: 0.6, height: 1.95, yaw: 0, pitch: 0 })
    zombie(1, 50)
    zombie(2, 64)
    await frames(() => viewer.entities.entities[1]?.light && viewer.entities.entities[2]?.light)
    expect(brightness(viewer.entities.entities[2])).toBeGreaterThan(0.9)
    expect(brightness(viewer.entities.entities[1])).toBeLessThan(0.4)
  })

  test('rains where the sky is open and not in a cave', async () => {
    const { precipitation } = viewer
    precipitation.loaded.rain = true // (its picture is not needed)
    viewer.setEnvironment({ rain: 1 })
    const known = () => [...viewer.world.asked.columns.values()].filter(({ answer }) => answer).length > 400
    viewer.camera.position.set(0, 65.6, 0)
    await frames(() => known() && precipitation.rain.visible)
    const heights = precipitation.rain.geometry.attributes.position.array.filter((_, i) => i % 3 === 1)
    expect(Math.min(...heights)).toBe(64)

    viewer.camera.position.set(0, 51.6, 0)
    await frames(known)
    viewer.update()
    expect(precipitation.rain.visible).toBe(false)
  })

  test('has the renderer draw water after entities', () => {
    const item = (material) => ({ material, z: 1, id: 1, groupOrder: 0, renderOrder: 0 })
    expect(sorted.by(item(viewer.world.blendMaterial), item({}))).toBeGreaterThan(0)
  })
})
