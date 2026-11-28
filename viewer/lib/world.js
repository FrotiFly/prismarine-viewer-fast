const { relight, relightAll } = require('./lighting')
const { precipitationKind } = require('./precipitation.core')
const Chunks = require('prismarine-chunk')
const mcData = require('minecraft-data')
const { Vec3 } = require('vec3')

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

// Blocks that are water as well as themselves without a waterlogged property
const WATER_PLANTS = new Set(['kelp', 'kelp_plant', 'seagrass', 'tall_seagrass', 'bubble_column'])

class World {
  constructor (version) {
    this.Chunk = Chunks(version)
    this.columns = {}
    this.blockCache = {}
    this.biomeCache = mcData(version).biomes
    // 0 before 1.18, -64 after — used by models.js to cull out-of-world faces
    this.minY = new this.Chunk().minY ?? 0
    this.lightByteOrderSwapped = lightByteOrderSwapped(this.Chunk)
    this.blocksByStateId = mcData(version).blocksByStateId
    this.lightInfoCache = {}
    this.columnTops = {}
  }

  addColumn (x, z, json) {
    const chunk = this.Chunk.fromJson(json)
    this.columns[columnKey(x, z)] = chunk
    this.columnTops = {}
    return chunk
  }

  removeColumn (x, z) {
    delete this.columns[columnKey(x, z)]
  }

  getColumn (x, z) {
    return this.columns[columnKey(x, z)]
  }

  // relight: false leaves the light as it is (the caller relights, or applies light it was sent)
  setBlockStateId (pos, stateId, relight = true) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return false

    column.setBlockStateId(posInChunk(pos.floored()), stateId)
    delete this.columnTops[`${Math.floor(pos.x)},${Math.floor(pos.z)}`]
    // The game client relights around a change itself; the server does not send it
    if (relight && column.skyLightSections) this.relightAround(pos)

    return true
  }

  // Block light and sky light (0-15 each) at a position; null where the chunk is not loaded
  getLight (pos) {
    return this.lightAt(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))
  }

  // The name of the biome at a block position; undefined where nothing is loaded
  biomeNameAt (x, y, z) {
    const bx = Math.floor(x)
    const bz = Math.floor(z)
    const column = this.columnAt(bx, bz)
    if (!column) return undefined
    const minY = column.minY ?? 0
    const by = Math.min(minY + (column.worldHeight ?? 256) - 1, Math.max(minY, Math.floor(y)))
    return this.biomeCache[column.getBiome(new Vec3(bx & 15, by, bz & 15))]?.name
  }

  // Whether a point is in water: in a water block below its surface, or in a waterlogged block (the
  // game's Camera.getFluidInCamera, which decides the fog; the surface of still water is 8/9 up)
  inWater (x, y, z) {
    const bx = Math.floor(x)
    const by = Math.floor(y)
    const bz = Math.floor(z)
    const column = this.columnAt(bx, bz)
    if (!column) return false
    const at = (yy) => this.blocksByStateId[column.getBlockStateId(new Vec3(bx & 15, yy, bz & 15))]
    const block = at(by)
    if (!block) return false
    if (block.name !== 'water') {
      const here = this.getBlock(new Vec3(bx, by, bz))
      const properties = here && here.getProperties ? here.getProperties() : {}
      return properties.waterlogged === true || properties.waterlogged === 'true' || WATER_PLANTS.has(block.name)
    }
    const above = at(by + 1)
    return (above && above.name === 'water') || (y - by) < 8 / 9
  }

  // The loaded column holding a block position (overridden to read another world's columns)
  columnAt (x, z) {
    return this.columns[columnKey(Math.floor(x / 16) * 16, Math.floor(z / 16) * 16)]
  }

  lightAt (x, y, z) {
    const column = this.columnAt(x, z)
    if (!column) return null
    const loc = this.lightPos(x, y, z)
    let sky = column.getSkyLight(loc)
    // The server stores no sky light for the empty sections above the terrain: there it is full
    // (LevelLightEngine treats sections above the topmost stored one as lit by the sky)
    if (sky === 0 && column.skyLightSections && y >= this.skyTop(column)) sky = 15
    return { block: column.getBlockLight(loc), sky }
  }

  lightPos (x, y, z) {
    const lx = x & 15
    return new Vec3(this.lightByteOrderSwapped ? swappedLightX(lx) : lx, y, z & 15)
  }

  // The first y above every section of a column that has sky light stored
  skyTop (column) {
    if (column._skyTop === undefined) {
      let top = -1
      column.skyLightSections.forEach((section, index) => { if (section) top = index })
      column._skyTop = top === -1 ? Infinity : (column.minY ?? 0) + top * 16 // light section i covers world section i - 1
    }
    return column._skyTop
  }

  // The terrain top of a column (the first y above every block that stops motion or holds fluid: the
  // game's MOTION_BLOCKING heightmap) and what falls there ('none', 'rain' or 'snow', by biome).
  // Cached per column until a block in it changes. null where nothing is loaded.
  precipitationAt (x, z) {
    const key = `${x},${z}`
    if (this.columnTops[key] !== undefined) return this.columnTops[key]
    const column = this.columnAt(x, z)
    if (!column) return null
    const minY = column.minY ?? 0
    const lx = x & 15
    const lz = z & 15
    let top = minY
    for (let y = minY + (column.worldHeight ?? 256) - 1; y >= minY; y--) {
      // an empty section holds nothing to stop the rain
      if ((y & 15) === 15 && !column.sections[(y - minY) >> 4]) { y -= 15; continue }
      const stateId = column.getBlockStateId(new Vec3(lx, y, lz))
      if (stateId === 0) continue
      const block = this.blocksByStateId[stateId]
      if (block && (block.boundingBox === 'block' || block.name === 'water' || block.name === 'lava')) { top = y + 1; break }
    }
    const biome = this.biomeCache[column.getBiome(new Vec3(lx, Math.max(minY, top - 1), lz))]
    const result = { top, kind: precipitationKind(biome) }
    this.columnTops[key] = result
    return result
  }

  // The blocks of a loaded column that are drawn as block entities (chests, shulker boxes):
  // [{ pos, name, properties }]. Sections whose palette holds none are skipped without being read.
  blockEntitiesIn (x, z, isBlockEntity) {
    const column = this.columnAt(x, z)
    if (!column) return []
    if (!this.blockEntityStates) {
      this.blockEntityStates = new Set()
      for (const [stateId, block] of Object.entries(this.blocksByStateId)) {
        if (isBlockEntity(block.name)) this.blockEntityStates.add(Number(stateId))
      }
    }
    const wanted = this.blockEntityStates
    const minY = column.minY ?? 0
    const found = []
    const pos = new Vec3(0, 0, 0)
    column.sections.forEach((section, index) => {
      if (!section) return
      const palette = section.data?.palette ?? section.palette
      if (Array.isArray(palette) && !palette.some((stateId) => wanted.has(stateId))) return
      if (section.data?.value !== undefined && !wanted.has(section.data.value)) return // one block fills it
      for (let y = 0; y < 16; y++) {
        for (let lz = 0; lz < 16; lz++) {
          for (let lx = 0; lx < 16; lx++) {
            pos.set(lx, minY + index * 16 + y, lz)
            if (!wanted.has(column.getBlockStateId(pos))) continue
            const block = column.getBlock(pos)
            found.push({ pos: { x: x + lx, y: pos.y, z: z + lz }, name: block.name, properties: block.getProperties ? block.getProperties() : {} })
          }
        }
      }
    })
    return found
  }

  // What a block does to light: { emit, filter }, or null where the chunk is not loaded
  lightInfo (x, y, z) {
    const column = this.columnAt(x, z)
    const minY = column?.minY ?? 0
    if (!column || y < minY || y >= minY + (column.worldHeight ?? 256)) return null
    return this.lightInfoOf(column.getBlockStateId(new Vec3(x & 15, y, z & 15)))
  }

  // Recompute the light around a changed block (see lighting.js). Returns how many positions changed.
  // `changes`, when given, collects what was changed as x, y, z, block light, sky light per position
  relightAround (pos, changes) {
    const world = this
    return relight({
      info: (x, y, z) => world.lightInfo(x, y, z),
      get: (x, y, z) => world.lightAt(x, y, z),
      set (x, y, z, block, sky) {
        world.setLight(x, y, z, block, sky)
        if (changes) changes.push(x, y, z, block, sky)
      }
    }, Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))
  }

  // Recompute the light around several changed positions ([x, y, z] each) that lie close together, in
  // one pass (see relightAll). `changes` collects what changed, as in relightAround.
  relightPositions (positions, changes) {
    const world = this
    return relightAll({
      info: (x, y, z) => world.lightInfo(x, y, z),
      get: (x, y, z) => world.lightAt(x, y, z),
      set (x, y, z, block, sky) {
        world.setLight(x, y, z, block, sky)
        if (changes) changes.push(x, y, z, block, sky)
      }
    }, positions)
  }

  // Store the light of one position (a no-op where the chunk is not loaded)
  setLight (x, y, z, block, sky) {
    const column = this.columnAt(x, z)
    if (!column || !column.skyLightSections) return
    const loc = this.lightPos(x, y, z)
    column.setBlockLight(loc, block)
    column.setSkyLight(loc, sky)
  }

  // The block state at a position; undefined where the chunk is not loaded
  stateAt (x, y, z) {
    const column = this.columnAt(x, z)
    const minY = column?.minY ?? 0
    if (!column || y < minY || y >= minY + (column.worldHeight ?? 256)) return undefined
    return column.getBlockStateId(new Vec3(x & 15, y, z & 15))
  }

  // Whether replacing one block state by another can change the light around it: only when what the
  // block emits or how much it dampens differs. Most changes do not (a fire ageing, leaves updating
  // their distance, crops growing, water levels), and those need no relighting at all.
  changesLight (before, after) {
    if (before === undefined || before === after) return before !== after
    const a = this.lightInfoOf(before)
    const b = this.lightInfoOf(after)
    return a.emit !== b.emit || a.filter !== b.filter
  }

  lightInfoOf (stateId) {
    let info = this.lightInfoCache[stateId]
    if (!info) {
      const block = this.blocksByStateId[stateId]
      const name = block?.name
      info = { emit: block?.emitLight ?? 0, filter: block?.filterLight ?? 0, air: name === undefined || name === 'air' || name === 'cave_air' || name === 'void_air' }
      this.lightInfoCache[stateId] = info
    }
    return info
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
      // (prismarine-block leaves the light a block gives off out of its blocks; the mesher lights by it)
      b.emitLight = this.blocksByStateId?.[stateId]?.emitLight ?? 0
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
