const { relight, relightAll } = require('./lighting')
const { precipitationKind } = require('./precipitation.core')
const Chunks = require('prismarine-chunk')
const Blocks = require('prismarine-block')
const { lightEmission } = require('./lightEmission')
const { biomeZoom } = require('./biomeZoom')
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

// How many sections' block states are kept unpacked (8 KB each with Uint16Array, 16 KB with Uint32Array)
const UNPACKED_SECTIONS = 64

// The 4096 values of a packed section (prismarine-chunk's BitArrayNoSpan: as many whole values to each 64-bit
// word, kept as two halves, low first, as fit in it), through its palette if it has one, into `out`
function unpackStates (packed, palette, out) {
  const { data, bitsPerValue: bits, valuesPerLong, valueMask: mask } = packed
  let at = 0
  for (let word = 0; at < 4096; word += 2) {
    const low = data[word]
    const high = data[word + 1]
    for (let i = 0, bit = 0; i < valuesPerLong && at < 4096; i++, bit += bits) {
      let value
      if (bit >= 32) value = high >>> (bit - 32)
      else value = bit + bits > 32 ? (low >>> bit) | (high << (32 - bit)) : low >>> bit
      value &= mask
      out[at++] = palette ? palette[value] : value
    }
  }
  return out
}

class World {
  constructor (version) {
    this.unpacked = new Map() // section -> its block states
    this.Chunk = Chunks(version)
    this.Block = Blocks(version)
    this.columns = {}
    this.blockCache = {}
    this.biomeCache = mcData(version).biomes
    // 0 before 1.18, -64 after — used by models.js to cull out-of-world faces
    this.minY = new this.Chunk().minY ?? 0
    this.lightByteOrderSwapped = lightByteOrderSwapped(this.Chunk)
    this.blocksByStateId = mcData(version).blocksByStateId
    let maxStateId = 0
    for (const id in this.blocksByStateId) {
      const n = Number(id)
      if (n > maxStateId) maxStateId = n
    }
    this.StateArray = maxStateId <= 65535 ? Uint16Array : Uint32Array
    this.lightInfoCache = {}
    this.columnTops = {}
    this.lightScratch = new Vec3(0, 0, 0)
    this.posScratch = new Vec3(0, 0, 0)
  }

  deleteColumnTops (x, z) {
    for (let dx = 0; dx < 16; dx++) {
      for (let dz = 0; dz < 16; dz++) delete this.columnTops[`${x + dx},${z + dz}`]
    }
  }

  addColumn (x, z, json) {
    const key = columnKey(x, z)
    const old = this.columns[key]
    if (old && old.sections) {
      for (const section of old.sections) if (section) this.unpacked.delete(section)
      this.deleteColumnTops(x, z)
    }
    const chunk = this.Chunk.fromJson(json)
    this.columns[key] = chunk
    return chunk
  }

  removeColumn (x, z) {
    const key = columnKey(x, z)
    const old = this.columns[key]
    if (old && old.sections) {
      for (const section of old.sections) if (section) this.unpacked.delete(section)
      this.deleteColumnTops(x, z)
    }
    delete this.columns[key]
  }

  // A block entity's data has changed (the server's ClientboundBlockEntityDataPacket): `data` its NBT
  setBlockEntityData (x, y, z, data) {
    const column = this.columnAt(x, z)
    if (column) column.setBlockEntity(new Vec3(x & 15, y, z & 15), data)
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
    this.unpacked.delete(column.sections[(Math.floor(pos.y) - (column.minY ?? 0)) >> 4])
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
    return this.biomeAtBlock(bx, Math.floor(y), bz, column)?.name
  }

  // Whether a point is in water: in a water block below its surface, or in a waterlogged block (the
  // game's Camera.getFluidInCamera, which decides the fog; the surface of still water is 8/9 up)
  inWater (x, y, z) {
    return this.fogTypeAt(x, y, z) === 'water'
  }

  // What the camera at a place is in, as Camera.getFluidInCamera has it: 'water', 'lava', 'powder_snow' or null
  fogTypeAt (x, y, z) {
    const fluid = this.fluidAt(x, y, z)
    return fluid && y - Math.floor(y) < fluid.level ? fluid.kind : null
  }

  // What fills the block at a place, and how far up: { kind: 'water' | 'lava' | 'powder_snow', level (1 to the
  // top) }, or null
  fluidAt (x, y, z) {
    const water = this.waterLevel(x, y, z)
    if (water > 0) return { kind: 'water', level: water }
    const bx = Math.floor(x)
    const by = Math.floor(y)
    const bz = Math.floor(z)
    const column = this.columnAt(bx, bz)
    if (!column) return null
    const at = (yy) => this.blocksByStateId[column.getBlockStateId(this.posScratch.set(bx & 15, yy, bz & 15))]
    const block = at(by)
    if (block?.name === 'powder_snow') return { kind: 'powder_snow', level: 1 }
    if (block?.name !== 'lava') return null
    return { kind: 'lava', level: at(by + 1)?.name === 'lava' ? 1 : 8 / 9 }
  }

  // How far up the block at a place water stands in it: 0 for none, 1 to the top
  waterLevel (x, y, z) {
    const bx = Math.floor(x)
    const by = Math.floor(y)
    const bz = Math.floor(z)
    const column = this.columnAt(bx, bz)
    if (!column) return 0
    const at = (yy) => this.blocksByStateId[column.getBlockStateId(this.posScratch.set(bx & 15, yy, bz & 15))]
    const block = at(by)
    if (!block) return 0
    if (block.name !== 'water') {
      const here = this.getBlock(new Vec3(bx, by, bz))
      const properties = here && here.getProperties ? here.getProperties() : {}
      return properties.waterlogged === true || properties.waterlogged === 'true' || WATER_PLANTS.has(block.name) ? 1 : 0
    }
    const above = at(by + 1)
    return above && above.name === 'water' ? 1 : 8 / 9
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
    return this.lightScratch.set(this.lightByteOrderSwapped ? swappedLightX(lx) : lx, y, z & 15)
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
  // game's MOTION_BLOCKING heightmap) and what falls there ('none', 'rain' or 'snow', by biome; `biome`
  // too, by which it is snow or rain at another height).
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
      const stateId = column.getBlockStateId(this.posScratch.set(lx, y, lz))
      if (stateId === 0) continue
      const block = this.blocksByStateId[stateId]
      if (block && (block.boundingBox === 'block' || block.name === 'water' || block.name === 'lava')) { top = y + 1; break }
    }
    const biome = this.biomeAtBlock(x, Math.max(minY, top - 1), z, column)
    // (and the biome, for what falls where the camera is: biomeTemperature.js)
    const result = { top, kind: precipitationKind(biome), biome: biome && { name: biome.name, temperature: biome.temperature, has_precipitation: biome.has_precipitation } }
    this.columnTops[key] = result
    return result
  }

  // The blocks of a loaded column that are drawn as block entities (chests, shulker boxes):
  // [{ pos, name, properties, data? }] (data: the block entity's NBT where the column has it, as a sign's text).
  // Sections whose palette holds none are skipped without being read.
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
            const one = { pos: { x: x + lx, y: pos.y, z: z + lz }, name: block.name, properties: block.getProperties ? block.getProperties() : {} }
            if (block.entity) one.data = block.entity
            found.push(one)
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
    return this.lightInfoOf(column.getBlockStateId(this.posScratch.set(x & 15, y, z & 15)))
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
    return column.getBlockStateId(this.posScratch.set(x & 15, y, z & 15))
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
      const properties = block ? this.Block.fromStateId(stateId, 0).getProperties() : {}
      info = { emit: block ? lightEmission(name, properties, block.emitLight) : 0, filter: block?.filterLight ?? 0, air: name === undefined || name === 'air' || name === 'cave_air' || name === 'void_air' }
      this.lightInfoCache[stateId] = info
    }
    return info
  }

  // The block states of the section of a column that begins at y, by y * 256 + z * 16 + x; null where the
  // column has no such section (it is air). For the mesher: kept until a block in it changes.
  statesOf (column, y) {
    const section = column.sections[(y - (column.minY ?? 0)) >> 4]
    if (!section) return null
    let states = this.unpacked.get(section)
    if (states) return states
    if (this.unpacked.size >= UNPACKED_SECTIONS) {
      // (the oldest makes room, and lends its array)
      const [oldest, array] = this.unpacked.entries().next().value
      this.unpacked.delete(oldest)
      states = array
    } else states = new this.StateArray(4096)
    const container = section.data
    if (container && container.value !== undefined && container.capacity === 4096) states.fill(container.value)
    else if (container?.data?.valuesPerLong && container.data.capacity === 4096) unpackStates(container.data, container.palette, states)
    else {
      // (the chunk formats before 1.18: asked block by block)
      const pos = new Vec3(0, 0, 0) // (1.8's chunks use its methods)
      for (let i = 0; i < 4096; i++) {
        pos.x = i & 15
        pos.y = y + (i >> 8)
        pos.z = (i >> 4) & 15
        states[i] = column.getBlockStateId(pos)
      }
    }
    this.unpacked.set(section, states)
    return states
  }

  // Whether a section has any block that shows (`shows(block)`), from its palette where it has one: most
  // sections of a column are air
  sectionShows (x, y, z, shows) {
    const column = this.getColumn(x, z)
    const container = column?.sections[(y - (column.minY ?? 0)) >> 4]?.data
    if (!container) return !!column
    const states = container.value !== undefined ? [container.value] : container.palette
    if (!Array.isArray(states)) return true
    return states.some(state => !this.blockCache[state] || shows(this.blockCache[state]))
  }

  // The block of a state, made from the first place it is met at (x and z within the column)
  blockOfState (column, stateId, x, y, z) {
    const known = this.blockCache[stateId]
    if (known) return known
    const block = column.getBlock(new Vec3(x, y, z))
    block.isCube = isCube(block.shapes)
    // (prismarine-block leaves the light a block gives off out of its blocks; the mesher lights by it)
    block.emitLight = lightEmission(block.name, block.getProperties?.() ?? {}, this.blocksByStateId?.[stateId]?.emitLight)
    this.blockCache[stateId] = block
    return block
  }

  // The biome of a place in a column (x and z within it)
  // The hash of the world's seed (the login packet's hashedSeed): borders between biomes then go as the game's
  // client draws them (biomeZoom.js); without it, by the cells of four the chunk keeps
  setBiomeZoomSeed (hashedSeed) {
    this.zoom = hashedSeed === undefined || hashedSeed === null ? null : biomeZoom(hashedSeed)
  }

  // The biome of a block, wherever in the world (`hint`: its column, where it is already at hand)
  biomeAtBlock (x, y, z, hint) {
    let [bx, by, bz] = [x, y, z]
    if (this.zoom) [bx, by, bz] = this.zoom(x, y, z).map(quarter => quarter * 4)
    const column = this.columnAt(bx, bz) ?? hint ?? this.columnAt(x, z)
    if (!column) return this.biomeCache[1]
    const minY = column.minY ?? 0
    by = Math.min(minY + (column.worldHeight ?? 256) - 1, Math.max(minY, by))
    return this.biomeCache[column.getBiome(this.posScratch.set(bx & 15, by, bz & 15))] ?? this.biomeCache[1]
  }

  biomeOf (column, x, y, z) {
    return this.biomeCache[column.getBiome(this.posScratch.set(x, y, z))] ?? this.biomeCache[1]
  }

  // lightAt for a column already at hand, as block light * 16 + sky light
  packedLight (column, x, y, z) {
    const loc = this.lightScratch
    loc.x = this.lightByteOrderSwapped ? swappedLightX(x) : x
    loc.y = y
    loc.z = z
    let sky = column.getSkyLight(loc)
    if (sky === 0 && column.skyLightSections && y >= this.skyTop(column)) sky = 15
    return column.getBlockLight(loc) * 16 + sky
  }

  // A block's collision boxes, [[x0, y0, z0, x1, y1, z1], ...] within it (none for nothing to bump into), or null
  // where the world is not known
  shapesAt (x, y, z) {
    if (!this.columnAt(x, z)) return null
    const block = this.getBlock(new Vec3(x, y, z))
    return block?.shapes ?? []
  }

  getBlock (pos) {
    const key = columnKey(Math.floor(pos.x / 16) * 16, Math.floor(pos.z / 16) * 16)

    const column = this.columns[key]
    // null column means chunk not loaded
    if (!column) return null

    const loc = pos.floored()
    const locInChunk = posInChunk(loc)
    const stateId = column.getBlockStateId(locInChunk)

    const block = this.blockOfState(column, stateId, locInChunk.x, locInChunk.y, locInChunk.z)
    block.position = loc
    block.biome = this.biomeCache[column.getBiome(locInChunk)]
    if (block.biome === undefined) {
      block.biome = this.biomeCache[1]
    }
    return block
  }
}

module.exports = { World, unpackStates, lightByteOrderSwapped, swappedLightX }
