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
const { getSectionGeometry, particleOf } = require('./models')
const { lazyJson } = require('./lazyJson')
const { answer } = require('./askedWorld')
const { animateAround } = require('./ambient')

// What ambient.js needs of a block, by state: { name, props, full (a whole-block collision box), air }
const blocksAround = new Map()
function ambientBlockAt (x, y, z) {
  const state = world.stateAt(x, y, z)
  if (state === undefined) return null
  let found = blocksAround.get(state)
  if (!found) {
    const block = world.blockCache[state] ?? world.columnAt(x, z)?.getBlock(new Vec3(x & 15, y, z & 15))
    if (!block) return null
    const box = block.shapes?.length === 1 ? block.shapes[0] : null
    found = {
      name: block.name,
      props: block.getProperties?.() ?? {},
      full: !!box && box[0] === 0 && box[1] === 0 && box[2] === 0 && box[3] === 1 && box[4] === 1 && box[5] === 1,
      air: block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air',
      shapes: block.shapes ?? [],
      state,
      fluid: block.name === 'water' || block.name === 'lava' || block.name === 'bubble_column' || block.getProperties?.().waterlogged === true
    }
    blocksAround.set(state, found)
  }
  return found
}

let blocksStates = null
let world = null
let smoothLighting = true
let biomeColors = null
let biomeSeed
let cardinalLight = 'default'
let textureAlpha = null
let hideUnseen = false

// Sections to mesh again: key -> [x, y, z, serial]. The serial is the last request's, sent back with the
// result, so that the renderer knows whether what it got is what it last asked for.
const dirtySections = new Map()
// What the sections nearest to are meshed first (the camera), once the renderer has said
let near = null
// When a column last came: while they are still coming, a section at the rim of what is loaded waits for the
// columns beside it, which would have it meshed again
let lastColumn = -Infinity
const RIM_WAIT_MS = 40
// How long to go on before letting messages in (a block change should not wait for a whole view)
const SLICE_MS = 12

function setDirty (sections) {
  const finished = []
  for (let i = 0; i < sections.length; i += 4) {
    const [x, y, z, serial] = [sections[i], sections[i + 1], sections[i + 2], sections[i + 3]]
    const key = `${x},${y},${z}`
    const chunk = world.getColumn(x, z)
    if (chunk && chunk.sections[(y - (chunk.minY ?? 0)) / 16]) dirtySections.set(key, [x, y, z, serial])
    else {
      dirtySections.delete(key)
      finished.push(key, serial)
    }
  }
  if (finished.length > 0) postMessage({ type: 'sectionsFinished', finished })
  schedule()
}

// Whether the eight columns around a section's are there
function isSurrounded (x, z) {
  for (let dx = -16; dx <= 16; dx += 16) {
    for (let dz = -16; dz <= 16; dz += 16) if (!world.getColumn(x + dx, z + dz)) return false
  }
  return true
}

const soon = typeof setImmediate === 'function' ? setImmediate : (fn) => setTimeout(fn, 0)
let scheduled = false
function schedule () {
  if (scheduled || world === null || blocksStates === null || dirtySections.size === 0) return
  scheduled = true
  soon(run)
}

function run () {
  scheduled = false
  if (world === null || blocksStates === null || dirtySections.size === 0) return
  const started = performance.now()
  const settled = started - lastColumn >= RIM_WAIT_MS
  const ready = []
  const surrounded = new Map()
  for (const entry of dirtySections) {
    if (!settled) {
      const [x, , z] = entry[1]
      const column = `${x},${z}`
      if (!surrounded.has(column)) surrounded.set(column, isSurrounded(x, z))
      if (!surrounded.get(column)) continue
    }
    ready.push(entry)
  }
  if (near && ready.length > 1) {
    const nx = near.x
    const ny = near.y
    const nz = near.z
    ready.sort((a, b) => {
      const ap = a[1]
      const bp = b[1]
      const adx = ap[0] - nx; const ady = ap[1] - ny; const adz = ap[2] - nz
      const bdx = bp[0] - nx; const bdy = bp[1] - ny; const bdz = bp[2] - nz
      return (adx * adx + ady * ady + adz * adz) - (bdx * bdx + bdy * bdy + bdz * bdz)
    })
  }
  for (const [key, [x, y, z, serial]] of ready) {
    dirtySections.delete(key)
    const geometry = getSectionGeometry(x, y, z, world, blocksStates, near, true)
    if (geometry.indices.length === 0) postMessage({ type: 'geometry', key, serial, open: geometry.open, geometry: null })
    else {
      const transfers = [geometry.positions.buffer, geometry.colors.buffer, geometry.lights.buffer, geometry.uvs.buffer, geometry.tiles.buffer, geometry.indices.buffer]
      if (geometry.animations) transfers.push(geometry.animations.buffer)
      postMessage({ type: 'geometry', key, serial, open: geometry.open, geometry }, transfers)
    }
    if (performance.now() - started > SLICE_MS) break
  }
  if (ready.length > 0) schedule()
  else if (dirtySections.size > 0) {
    // only the rim is left: until the columns have stopped coming
    scheduled = true
    setTimeout(run, RIM_WAIT_MS - (started - lastColumn) + 1)
  }
}

self.onmessage = ({ data }) => {
  if (data.type === 'version') {
    world = new World(data.version)
    blocksAround.clear()
    world.smoothLighting = smoothLighting
    world.biomeColors = biomeColors
    world.setBiomeZoomSeed(biomeSeed)
    world.cardinalLight = cardinalLight
    world.textureAlpha = textureAlpha
    world.hideUnseen = hideUnseen
  } else if (data.type === 'textureAlpha') {
    // which cells of the atlas hold partly transparent pixels (their faces are blended, not cut out)
    textureAlpha = data.grid
    if (world) world.textureAlpha = textureAlpha
  } else if (data.type === 'biomeSeed') {
    biomeSeed = data.hashedSeed
    if (world) world.setBiomeZoomSeed(biomeSeed)
  } else if (data.type === 'biomeColors') {
    // the colours each biome gives grass, leaves and water (biomes.js), from the game's biome files
    biomeColors = data.table
    if (world) world.biomeColors = biomeColors
  } else if (data.type === 'cardinalLight') {
    // the dimension's shades of faces (models.js CARDINAL)
    cardinalLight = data.value
    if (world) world.cardinalLight = cardinalLight
  } else if (data.type === 'smoothLighting') {
    // the game's Smooth Lighting option: off gives every face one light and no ambient occlusion
    smoothLighting = data.value
    if (world) world.smoothLighting = smoothLighting
  } else if (data.type === 'hideUnseen') {
    // whether the renderer wants to know what can be seen through a section
    hideUnseen = data.value
    if (world) world.hideUnseen = hideUnseen
  } else if (data.type === 'blockStates') {
    blocksStates = data.json ?? lazyJson(data.bytes)
    schedule()
  } else if (data.type === 'dirty') {
    setDirty(data.sections)
  } else if (data.type === 'ambient') {
    // the particles blocks give off around the player (ambient.js), for the viewer's particles
    if (world) {
      // (leaves fall in their own colour there: models.js particleOf)
      const tintAt = (x, y, z) => particleOf(world, blocksStates, world.stateAt(x, y, z), x, y, z)?.tint ?? null
      // (the biomes' own particles, where any has some)
      const withParticles = world.biomeColors && Object.values(world.biomeColors).some((biome) => biome.particles)
      const biomeParticlesAt = withParticles ? (x, y, z) => world.biomeColors[world.biomeNameAt(x, y, z)]?.particles : undefined
      // (the brightest of a place's block light and its sky light less how dark the sky is)
      const brightnessAt = (x, y, z) => {
        const light = world.lightAt(x, y, z)
        return light ? Math.max(light.block, light.sky - (data.skyDarken ?? 0)) : 15
      }
      // (and where the topmost block of a column is, for lightning rods)
      const topAt = (x, z) => world.precipitationAt(x, z)?.top ?? null
      postMessage({ type: 'ambient', spawns: animateAround(ambientBlockAt, [data.x, data.y, data.z], data.ticks, { tintAt, biomeParticlesAt, brightnessAt, thundering: data.thundering, gameTime: data.gameTime ?? 0, topAt }) })
    }
  } else if (data.type === 'question') {
    // from a viewer with no world of its own (askedWorld.js)
    if (world) postMessage({ type: 'answer', ...answer(world, data.question, (stateId, x, y, z) => particleOf(world, blocksStates, stateId, x, y, z)) })
  } else if (data.type === 'near') {
    near = data
  } else if (data.type === 'chunk') {
    world.addColumn(data.x, data.z, data.chunk)
    lastColumn = performance.now()
  } else if (data.type === 'unloadChunk') {
    world.removeColumn(data.x, data.z)
    for (const [key, [x, , z]] of dirtySections) if (x === data.x && z === data.z) dirtySections.delete(key)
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
    dirtySections.clear()
  }
}
