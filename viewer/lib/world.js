const Chunks = require('prismarine-chunk')
const mcData = require('minecraft-data')

function columnKey (x, z) {
  return `${x},${z}`
}

function posInChunk (pos) {
  pos = pos.floored()
  pos.x &= 15
  pos.z &= 15
  return pos
}

function isCube (shapes) {
  if (!shapes || shapes.length !== 1) return false
  const shape = shapes[0]
  return shape[0] === 0 && shape[1] === 0 && shape[2] === 0 && shape[3] === 1 && shape[4] === 1 && shape[5] === 1
}

// The light arrays the server sends are nibbles in byte order (value i is the low or high half of byte
// i >> 1). prismarine-chunk (seen in 1.41.0) loads them as big-endian 64-bit words instead, which
// reverses the bytes of every 8-byte group: within a row of 16 values along x, value x lands where
// value (7 - (x >> 1)) * 2 + (x & 1) belongs, so light is mirrored across x inside each chunk.
// Detect that by loading a known array, so the correction stops by itself once the library is fixed.
function lightByteOrderSwapped (Chunk) {
  try {
    const column = new Chunk()
    if (typeof column.loadParsedLight !== 'function') return false
    const data = Buffer.alloc(2048)
    data[0] = 0x05 // sky light 5 at x=0, y=0, z=0 of the section, in the server's order
    column.loadParsedLight([data], [], [[0, 2]], [[0, 0]], [[0, 0]], [[0, 0]]) // masks are [high, low] halves of a 64-bit word
    const y = column.minY ?? 0
    if (column.getSkyLight({ x: 0, y, z: 0 }) === 5) return false
    return column.getSkyLight({ x: swappedLightX(0), y, z: 0 }) === 5
  } catch (err) {
    return false
  }
}

function swappedLightX (x) {
  return (7 - (x >> 1)) * 2 + (x & 1)
}

class World {
  constructor (version) {
    this.Chunk = Chunks(version)
    this.columns = {}
    this.blockCache = {}
    this.biomeCache = mcData(version).biomes
    // 0 before 1.18, -64 after — used by models.js to cull out-of-world faces
    this.minY = new this.Chunk().minY ?? 0
    this.lightByteOrderSwapped = lightByteOrderSwapped(this.Chunk)
  }

  addColumn (x, z, json) {
    const chunk = this.Chunk.fromJson(json)
    this.columns[columnKey(x, z)] = chunk
    return chunk
  }

  removeColumn (x, z) {
    delete this.columns[columnKey(x, z)]
  }

  getColumn (x, z) {
    return this.columns[columnKey(x, z)]
  }

  setBlockStateId (pos, stateId) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return false

    column.setBlockStateId(posInChunk(pos.floored()), stateId)

    return true
  }

  // Block light and sky light (0-15 each) at a position; null where the chunk is not loaded
  getLight (pos) {
    const column = this.columns[columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)]
    if (!column) return null
    const loc = posInChunk(pos.floored())
    if (this.lightByteOrderSwapped) loc.x = swappedLightX(loc.x)
    return { block: column.getBlockLight(loc), sky: column.getSkyLight(loc) }
  }

  getBlock (pos) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return null

    const loc = pos.floored()
    const locInChunk = posInChunk(loc)
    const stateId = column.getBlockStateId(locInChunk)

    if (!this.blockCache[stateId]) {
      const b = column.getBlock(locInChunk)
      b.isCube = isCube(b.shapes)
      this.blockCache[stateId] = b
    }

    const block = this.blockCache[stateId]
    block.position = loc
    block.biome = this.biomeCache[column.getBiome(locInChunk)]
    if (block.biome === undefined) {
      block.biome = this.biomeCache[1]
    }
    return block
  }
}

module.exports = { World, lightByteOrderSwapped, swappedLightX }
