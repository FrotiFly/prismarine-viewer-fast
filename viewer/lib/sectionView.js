// What the mesher looks at while it meshes a section: the section's blocks with the two layers around
// them, and their light, in flat arrays. It asks for a block or a light some tens of times per block drawn,
// and each question to the world itself is a column looked up by name and several objects made.
//
// A place is a number: index(x, y, z) for x, y, z counted from the section's corner (-2..17); a neighbour
// is a fixed step away (STEP_X, STEP_Y, STEP_Z).
const { Vec3 } = require('vec3')

const PAD = 2
const SIZE = 16 + 2 * PAD
const STEP_X = 1
const STEP_Z = SIZE
const STEP_Y = SIZE * SIZE
const CELLS = SIZE * SIZE * SIZE

const index = (x, y, z) => (y + PAD) * STEP_Y + (z + PAD) * STEP_Z + x + PAD

// What a cell holds, for the questions asked most
const SOLID = 1 // a full opaque block
const OCCLUDES = 2 // darkens the corners around it (see occludes in models.js)
const UNKNOWN_LIGHT = -1
// Outside loaded chunks there is no light: open sky, as the game has it past the world's edge
const OPEN_SKY = 15

class SectionView {
  constructor () {
    this.blocks = new Array(CELLS).fill(null) // null where nothing is loaded
    this.flags = new Uint8Array(CELLS)
    this.light = new Int16Array(CELLS) // block light * 16 + sky light, worked out when first asked for
    this.columns = new Array(9).fill(null)
    this.world = null
    this.sx = this.sy = this.sz = 0
    this.position = { x: 0, y: 0, z: 0 }
  }

  // Look at the section at sx, sy, sz of a world (world.js, or anything with a getBlock). `flagsOf(block)`
  // gives a block's flags.
  load (world, sx, sy, sz, flagsOf) {
    this.world = world
    this.sx = sx
    this.sy = sy
    this.sz = sz
    this.light.fill(UNKNOWN_LIGHT)
    if (!world.statesOf) return this.loadSlowly(flagsOf)
    const { blocks, flags } = this
    const blockCache = world.blockCache
    for (let cz = -1; cz <= 1; cz++) {
      const z0 = cz < 0 ? -PAD : cz * 16
      const z1 = cz > 0 ? 16 + PAD : cz * 16 + 16
      for (let cx = -1; cx <= 1; cx++) {
        const x0 = cx < 0 ? -PAD : cx * 16
        const x1 = cx > 0 ? 16 + PAD : cx * 16 + 16
        const column = world.getColumn(sx + cx * 16, sz + cz * 16) ?? null
        this.columns[(cz + 1) * 3 + cx + 1] = column
        for (let cy = -1; cy <= 1; cy++) {
          const y0 = cy < 0 ? -PAD : cy * 16
          const y1 = cy > 0 ? 16 + PAD : cy * 16 + 16
          const states = column && world.statesOf(column, sy + cy * 16)
          if (!column) {
            for (let y = y0; y < y1; y++) {
              const yBase = (y + PAD) * STEP_Y + PAD
              for (let z = z0; z < z1; z++) {
                const start = yBase + (z + PAD) * STEP_Z + x0
                const end = start + (x1 - x0)
                blocks.fill(null, start, end)
                flags.fill(0, start, end)
              }
            }
            continue
          }
          if (states === null) {
            const air = blockCache[0] ?? world.blockOfState(column, 0, x0 & 15, sy + y0, z0 & 15)
            const airFlag = air.viewFlags ?? (air.viewFlags = flagsOf(air))
            for (let y = y0; y < y1; y++) {
              const yBase = (y + PAD) * STEP_Y + PAD
              for (let z = z0; z < z1; z++) {
                const start = yBase + (z + PAD) * STEP_Z + x0
                const end = start + (x1 - x0)
                blocks.fill(air, start, end)
                flags.fill(airFlag, start, end)
              }
            }
            continue
          }
          let lastState = -1
          let block = null
          let flag = 0
          for (let y = y0; y < y1; y++) {
            const yBase = (y + PAD) * STEP_Y + PAD
            const yOff = (y & 15) << 8
            for (let z = z0; z < z1; z++) {
              let at = yBase + (z + PAD) * STEP_Z + x0
              let from = yOff | ((z & 15) << 4) | (x0 & 15)
              for (let x = x0; x < x1; x++, at++, from++) {
                const state = states[from]
                if (state !== lastState) {
                  lastState = state
                  block = blockCache[state] ?? world.blockOfState(column, state, x & 15, sy + y, z & 15)
                  flag = block.viewFlags ?? (block.viewFlags = flagsOf(block))
                }
                blocks[at] = block
                flags[at] = flag
              }
            }
          }
        }
      }
    }
    return this
  }

  loadSlowly (flagsOf) {
    const { world, sx, sy, sz } = this
    for (let y = -PAD; y < 16 + PAD; y++) {
      for (let z = -PAD; z < 16 + PAD; z++) {
        for (let x = -PAD; x < 16 + PAD; x++) {
          const block = world.getBlock(new Vec3(sx + x, sy + y, sz + z)) ?? null
          this.blocks[index(x, y, z)] = block
          this.flags[index(x, y, z)] = block ? flagsOf(block) : 0
        }
      }
    }
    return this
  }

  // The light of a cell: block light * 16 + sky light
  lightAt (at) {
    const known = this.light[at]
    if (known !== UNKNOWN_LIGHT) return known
    const yIdx = (at / STEP_Y) | 0
    const rem = at - yIdx * STEP_Y
    const zIdx = (rem / STEP_Z) | 0
    const x = rem - zIdx * STEP_Z - PAD
    const z = zIdx - PAD
    const y = yIdx - PAD
    let light = OPEN_SKY
    const world = this.world
    if (world.packedLight) {
      const column = this.columns[((z >> 4) + 1) * 3 + (x >> 4) + 1]
      if (column) light = world.packedLight(column, x & 15, this.sy + y, z & 15)
    } else if (world.getLight) {
      const given = world.getLight(new Vec3(this.sx + x, this.sy + y, this.sz + z))
      if (given) light = given.block * 16 + given.sky
    }
    this.light[at] = light
    return light
  }

  // The name of the biome of a block of the section itself
  biomeAt (x, y, z) {
    if (this.world.biomeAtBlock) return this.world.biomeAtBlock(this.sx + x, this.sy + y, this.sz + z, this.columns[4]).name
    return this.blocks[index(x, y, z)].biome.name
  }
}

module.exports = { SectionView, index, STEP_X, STEP_Y, STEP_Z, PAD, SOLID, OCCLUDES }
