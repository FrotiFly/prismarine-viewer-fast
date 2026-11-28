/* global postMessage self */

if (!global.self) {
  // If we are in a node environement, we need to fake some env variables
  /* eslint-disable no-eval */
  const r = eval('require') // yeah I know bad spooky eval, booouh
  const { parentPort } = r('worker_threads')
  global.self = parentPort
  global.postMessage = (value, transferList) => { parentPort.postMessage(value, transferList) }
  global.performance = r('perf_hooks').performance
}

const { Vec3 } = require('vec3')
const { World } = require('./world')
const { getSectionGeometry } = require('./models')

let blocksStates = null
let world = null
let smoothLighting = true
let biomeColors = null
let textureAlpha = null

function sectionKey (x, y, z) {
  return `${x},${y},${z}`
}

const dirtySections = {}

function setSectionDirty (pos, value = true) {
  const x = Math.floor(pos.x / 16) * 16
  const y = Math.floor(pos.y / 16) * 16
  const z = Math.floor(pos.z / 16) * 16
  const chunk = world.getColumn(x, z)
  const key = sectionKey(x, y, z)
  if (!value) {
    delete dirtySections[key]
    postMessage({ type: 'sectionFinished', key })
  } else if (chunk && chunk.sections[(y - (chunk.minY ?? 0)) / 16]) {
    dirtySections[key] = value
  } else {
    postMessage({ type: 'sectionFinished', key })
  }
}

self.onmessage = ({ data }) => {
  if (data.type === 'version') {
    world = new World(data.version)
    world.smoothLighting = smoothLighting
    world.biomeColors = biomeColors
    world.textureAlpha = textureAlpha
  } else if (data.type === 'textureAlpha') {
    // which cells of the atlas hold partly transparent pixels (their faces are blended, not cut out)
    textureAlpha = data.grid
    if (world) world.textureAlpha = textureAlpha
  } else if (data.type === 'biomeColors') {
    // the colours each biome gives grass, leaves and water (biomes.js), from the game's biome files
    biomeColors = data.table
    if (world) world.biomeColors = biomeColors
  } else if (data.type === 'smoothLighting') {
    // the game's Smooth Lighting option: off gives every face one light and no ambient occlusion
    smoothLighting = data.value
    if (world) world.smoothLighting = smoothLighting
  } else if (data.type === 'blockStates') {
    blocksStates = data.json
  } else if (data.type === 'dirty') {
    const loc = new Vec3(data.x, data.y, data.z)
    setSectionDirty(loc, data.value)
  } else if (data.type === 'chunk') {
    world.addColumn(data.x, data.z, data.chunk)
  } else if (data.type === 'unloadChunk') {
    world.removeColumn(data.x, data.z)
  } else if (data.type === 'blockUpdate') {
    const loc = new Vec3(data.pos.x, data.pos.y, data.pos.z).floored()
    world.setBlockStateId(loc, data.stateId)
  } else if (data.type === 'blockUpdates') {
    // A batch of changes whose light was worked out once, by the sender: set the states and the light
    // it found, without relighting here
    if (!world) return
    for (const update of data.updates) {
      world.setBlockStateId(new Vec3(update.pos.x, update.pos.y, update.pos.z).floored(), update.stateId, false)
    }
    const light = data.light
    for (let i = 0; i < light.length; i += 5) world.setLight(light[i], light[i + 1], light[i + 2], light[i + 3], light[i + 4])
  } else if (data.type === 'reset') {
    world = null
    blocksStates = null
  }
}

setInterval(() => {
  if (world === null || blocksStates === null) return
  const sections = Object.keys(dirtySections)

  if (sections.length === 0) return
  // console.log(sections.length + ' dirty sections')

  // const start = performance.now()
  for (const key of sections) {
    let [x, y, z] = key.split(',')
    x = parseInt(x, 10)
    y = parseInt(y, 10)
    z = parseInt(z, 10)
    const chunk = world.getColumn(x, z)
    if (chunk && chunk.sections[(y - (chunk.minY ?? 0)) / 16]) {
      delete dirtySections[key]
      const geometry = getSectionGeometry(x, y, z, world, blocksStates)
      const transferable = [geometry.positions.buffer, geometry.normals.buffer, geometry.colors.buffer, geometry.lights.buffer, geometry.uvs.buffer, geometry.animations.buffer]
      postMessage({ type: 'geometry', key, geometry }, transferable)
    }
    postMessage({ type: 'sectionFinished', key })
  }
  // const time = performance.now() - start
  // console.log(`Processed ${sections.length} sections in ${time} ms (${time / sections.length} ms/section)`)
}, 50)
