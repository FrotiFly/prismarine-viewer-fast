const fs = require('fs')
const path = require('path')
const standaloneViewer = require('prismarine-viewer').standalone
const { Vec3 } = require('vec3')
const { Schematic } = require('prismarine-schematic')
const { lightByteOrderSwapped, swappedLightX } = require('../viewer/lib/world')

const version = '26.1'
const mcData = require('minecraft-data')(version)
const World = require('prismarine-world')(version)
const Chunk = require('prismarine-chunk')(version)
const swapLight = lightByteOrderSwapped(Chunk)

const MIN_Y = -64
const WORLD_HEIGHT = 384

const idOf = (name) => mcData.blocksByName[name].defaultState
const AIR = 0
const BEDROCK = idOf('bedrock')
const STONE = idOf('stone')
const DIRT = idOf('dirt')
const GRASS_BLOCK = idOf('grass_block')
const SAND = idOf('sand')
const WATER = idOf('water')
const COBBLESTONE = idOf('cobblestone')
const STONE_BRICKS = idOf('stone_bricks')
const GRAVEL = idOf('gravel')
const OAK_LOG = idOf('oak_log')
const OAK_PLANKS = idOf('oak_planks')
const OAK_LEAVES = idOf('oak_leaves')
const OAK_FENCE = idOf('oak_fence')
const BIRCH_LOG = idOf('birch_log')
const BIRCH_LEAVES = idOf('birch_leaves')
const SPRUCE_PLANKS = idOf('spruce_planks')
const SPRUCE_LOG = idOf('spruce_log')
const DARK_OAK_PLANKS = idOf('dark_oak_planks')
const GLASS = idOf('glass')
const LANTERN = idOf('lantern')
const POPPY = idOf('poppy')
const DANDELION = idOf('dandelion')
const TALL_GRASS = (mcData.blocksByName.short_grass ?? mcData.blocksByName.grass).defaultState
const PLAINS = mcData.biomesByName.plains.id

const WATER_LEVEL = 58
const HOUSE_Y = 60

// Larger rolling terrain with a level village clearing, winding river, twin ponds, and northern ridge
function terrainHeight (x, z) {
  const hills = Math.sin(x * 0.055) * Math.cos(z * 0.055) * 4.5 + Math.sin((x - z) * 0.032) * 2.5
  let h = Math.round(60 + hills)
  // Higher scenic ridge in the north (-z)
  if (z < -42) {
    h += Math.round(Math.min(10, (-42 - z) * 0.22))
  }
  // Winding river running west-to-east south of the village
  const riverZ = 28 + Math.sin(x * 0.05) * 10
  const distRiver = Math.abs(z - riverZ)
  if (distRiver < 9) {
    h = Math.min(h, Math.round(53 + (distRiver / 9) * 6))
  }
  // Pond basin east of the plaza
  const distPond = Math.hypot(x - 22, z - 2)
  if (distPond < 11) {
    h = Math.min(h, Math.round(54 + (distPond / 11) * 5))
  }
  // Pond basin west of the plaza
  const distWestPond = Math.hypot(x + 28, z + 2)
  if (distWestPond < 9) {
    h = Math.min(h, Math.round(55 + (distWestPond / 9) * 4))
  }
  // Level clearings for village cottages & lookout tower
  const spots = [
    [0, -11, 14, 19, HOUSE_Y],
    [-40, -18, 8, 12, HOUSE_Y + 1],
    [38, -22, 8, 12, HOUSE_Y + 1],
    [0, -56, 7, 11, 66]
  ]
  for (let i = 0; i < spots.length; i++) {
    const [sx, sz, rIn, rOut, targetY] = spots[i]
    const d = Math.hypot(x - sx, z - sz)
    if (d < rOut) {
      const t = Math.max(0, Math.min(1, (d - rIn) / (rOut - rIn)))
      h = Math.round(targetY * (1 - t) + h * t)
    }
  }
  return Math.max(50, Math.min(78, h))
}

function hash2 (x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123
  return n - Math.floor(n)
}

// Fast 3D BFS sky light and emissive block light using flat Int32Array queues (no dynamic array churn)
function computeLighting (world, cx0, cz0, viewDistance) {
  const minX = (cx0 - viewDistance) * 16
  const maxX = (cx0 + viewDistance + 1) * 16 - 1
  const minZ = (cz0 - viewDistance) * 16
  const maxZ = (cz0 + viewDistance + 1) * 16 - 1
  const minY = 48
  const maxY = 104
  const sizeX = maxX - minX + 1
  const sizeY = maxY - minY + 1
  const sizeZ = maxZ - minZ + 1
  const strideZ = sizeX
  const strideY = sizeX * sizeZ
  const total = sizeX * sizeY * sizeZ

  const opaque = new Uint8Array(total)
  const sky = new Uint8Array(total)
  const block = new Uint8Array(total)
  const skyQueue = new Int32Array(total)
  const blockQueue = new Int32Array(total)
  let skyTail = 0
  let blockTail = 0
  const pos = new Vec3(0, 0, 0)

  const columns = new Map()
  for (let cx = cx0 - viewDistance; cx <= cx0 + viewDistance; cx++) {
    for (let cz = cz0 - viewDistance; cz <= cz0 + viewDistance; cz++) {
      columns.set(`${cx},${cz}`, world.sync.getColumn(cx, cz))
    }
  }

  for (let x = minX; x <= maxX; x++) {
    const cx = x >> 4
    const lx = x & 15
    for (let z = minZ; z <= maxZ; z++) {
      const cz = z >> 4
      const lz = z & 15
      const chunk = columns.get(`${cx},${cz}`)
      if (!chunk) continue
      let openSky = true
      for (let y = 127; y >= minY; y--) {
        pos.set(lx, y, lz)
        const state = chunk.getBlockStateId(pos)
        const info = state === AIR ? null : mcData.blocksByStateId[state]
        const isTransparent = !info || info.transparent || info.boundingBox === 'empty' || info.filterLight < 15 || state === WATER || state === OAK_LEAVES || state === BIRCH_LEAVES
        if (y > maxY) {
          chunk.setSkyLight(pos, 15)
          if (!isTransparent) openSky = false
          continue
        }
        const idx = (y - minY) * strideY + (z - minZ) * strideZ + (x - minX)
        if (state === OAK_LEAVES || state === BIRCH_LEAVES || state === WATER) {
          opaque[idx] = 2
        } else if (!isTransparent) {
          opaque[idx] = 1
          openSky = false
        }
        if (openSky) {
          sky[idx] = 15
          skyQueue[skyTail++] = idx
        }
        if (info && info.emitLight > 0) {
          block[idx] = info.emitLight
          blockQueue[blockTail++] = idx
        }
      }
    }
  }

  const dirs = [1, -1, strideZ, -strideZ, strideY, -strideY]
  const flood = (arr, queue, tail) => {
    let head = 0
    while (head < tail) {
      const idx = queue[head++]
      const lvl = arr[idx]
      if (lvl <= 1) continue
      const y = (idx / strideY) | 0
      const rem = idx - y * strideY
      const z = (rem / strideZ) | 0
      const x = rem - z * strideZ
      for (let d = 0; d < 6; d++) {
        if (d === 0 && x === sizeX - 1) continue
        if (d === 1 && x === 0) continue
        if (d === 2 && z === sizeZ - 1) continue
        if (d === 3 && z === 0) continue
        if (d === 4 && y === sizeY - 1) continue
        if (d === 5 && y === 0) continue
        const nIdx = idx + dirs[d]
        const op = opaque[nIdx]
        if (op === 1) continue
        const nextLvl = lvl - (op === 2 ? 2 : 1)
        if (nextLvl > arr[nIdx]) {
          arr[nIdx] = nextLvl
          queue[tail++] = nIdx
        }
      }
    }
  }

  flood(sky, skyQueue, skyTail)
  flood(block, blockQueue, blockTail)

  for (let x = minX; x <= maxX; x++) {
    const cx = x >> 4
    const lx = x & 15
    for (let z = minZ; z <= maxZ; z++) {
      const cz = z >> 4
      const lz = z & 15
      const chunk = columns.get(`${cx},${cz}`)
      if (!chunk) continue
      const lightX = swapLight ? swappedLightX(lx) : lx
      for (let y = minY; y <= maxY; y++) {
        const idx = (y - minY) * strideY + (z - minZ) * strideZ + (x - minX)
        const s = sky[idx]
        const b = block[idx]
        if (s > 0 || b > 0) {
          pos.set(lightX, y, lz)
          if (s > 0) chunk.setSkyLight(pos, s)
          if (b > 0) chunk.setBlockLight(pos, b)
        }
      }
    }
  }
}

const directPos = new Vec3(0, 0, 0)
function setBlockDirect (world, x, y, z, stateId) {
  const chunk = world.sync.getColumn(x >> 4, z >> 4)
  if (!chunk) return
  directPos.set(x & 15, y, z & 15)
  chunk.setBlockStateId(directPos, stateId)
}

function placeTree (world, baseX, baseY, baseZ, isBirch = false) {
  const log = isBirch ? BIRCH_LOG : OAK_LOG
  const leaves = isBirch ? BIRCH_LEAVES : OAK_LEAVES
  const trunk = 4 + (Math.abs(baseX * 7 + baseZ * 13) % 2) + (isBirch ? 1 : 0)
  for (let dy = -2; dy <= 1; dy++) {
    const r = dy >= 0 ? 1 : 2
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.abs(dx) === r && Math.abs(dz) === r && (dy === 1 || (dy === 0 && hash2(baseX + dx, baseZ + dz) > 0.4))) continue
        setBlockDirect(world, baseX + dx, baseY + trunk + dy, baseZ + dz, leaves)
      }
    }
  }
  for (let y = 0; y < trunk; y++) {
    setBlockDirect(world, baseX, baseY + y, baseZ, log)
  }
}

function placeLamp (world, x, z) {
  const h = terrainHeight(x, z)
  if (h <= WATER_LEVEL) return
  setBlockDirect(world, x, h, z, STONE_BRICKS)
  setBlockDirect(world, x, h + 1, z, OAK_FENCE)
  setBlockDirect(world, x, h + 2, z, OAK_FENCE)
  setBlockDirect(world, x, h + 3, z, OAK_FENCE)
  setBlockDirect(world, x, h + 4, z, LANTERN)
}

function placeCottage (world, cx, baseY, cz, logBlock = SPRUCE_LOG, wallBlock = OAK_PLANKS) {
  const rx = 4
  const rz = 3
  // Foundation & floor
  for (let dx = -rx; dx <= rx; dx++) {
    for (let dz = -rz; dz <= rz; dz++) {
      setBlockDirect(world, cx + dx, baseY, cz + dz, COBBLESTONE)
    }
  }
  // Walls & windows
  for (let dy = 1; dy <= 4; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      for (let dz = -rz; dz <= rz; dz++) {
        const edgeX = Math.abs(dx) === rx
        const edgeZ = Math.abs(dz) === rz
        if (!edgeX && !edgeZ) {
          setBlockDirect(world, cx + dx, baseY + dy, cz + dz, AIR)
          continue
        }
        if (edgeX && edgeZ) {
          setBlockDirect(world, cx + dx, baseY + dy, cz + dz, logBlock)
        } else if (dy === 2 && ((edgeX && dz === 0) || (edgeZ && Math.abs(dx) === 2))) {
          setBlockDirect(world, cx + dx, baseY + dy, cz + dz, GLASS)
        } else if (dz === rz && dx === 0 && dy <= 2) {
          setBlockDirect(world, cx + dx, baseY + dy, cz + dz, AIR)
        } else {
          setBlockDirect(world, cx + dx, baseY + dy, cz + dz, wallBlock)
        }
      }
    }
  }
  // Pitched dark oak roof
  for (let step = 0; step <= rz + 1; step++) {
    for (let dx = -rx - 1; dx <= rx + 1; dx++) {
      const y = baseY + 4 + step
      setBlockDirect(world, cx + dx, y, cz - rz - 1 + step, DARK_OAK_PLANKS)
      setBlockDirect(world, cx + dx, y, cz + rz + 1 - step, DARK_OAK_PLANKS)
      if (Math.abs(dx) === rx && step < rz + 1) {
        for (let zf = -rz + step; zf <= rz - step; zf++) {
          setBlockDirect(world, cx + dx, y, cz + zf, wallBlock)
        }
      }
    }
  }
  // Door lantern & interior lantern
  setBlockDirect(world, cx, baseY + 3, cz + rz + 1, LANTERN)
  setBlockDirect(world, cx, baseY + 4, cz, LANTERN)
}

function placeLookoutTower (world, cx, baseY, cz) {
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      setBlockDirect(world, cx + dx, baseY, cz + dz, STONE_BRICKS)
    }
  }
  for (let dy = 1; dy <= 11; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const edgeX = Math.abs(dx) === 2
        const edgeZ = Math.abs(dz) === 2
        if (!edgeX && !edgeZ) continue
        if (edgeX && edgeZ) setBlockDirect(world, cx + dx, baseY + dy, cz + dz, SPRUCE_LOG)
        else if (dy === 5 && (dx === 0 || dz === 0)) setBlockDirect(world, cx + dx, baseY + dy, cz + dz, GLASS)
        else if (dy <= 10) setBlockDirect(world, cx + dx, baseY + dy, cz + dz, dy < 4 ? STONE_BRICKS : SPRUCE_PLANKS)
      }
    }
  }
  // Top battlements & corner lanterns
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      setBlockDirect(world, cx + dx, baseY + 11, cz + dz, STONE_BRICKS)
      if ((Math.abs(dx) === 3 || Math.abs(dz) === 3) && (dx + dz) % 2 === 0) {
        setBlockDirect(world, cx + dx, baseY + 12, cz + dz, STONE_BRICKS)
      }
    }
  }
  setBlockDirect(world, cx - 3, baseY + 13, cz - 3, LANTERN)
  setBlockDirect(world, cx + 3, baseY + 13, cz - 3, LANTERN)
  setBlockDirect(world, cx - 3, baseY + 13, cz + 3, LANTERN)
  setBlockDirect(world, cx + 3, baseY + 13, cz + 3, LANTERN)
}

function drawPath (world, x0, z0, x1, z1) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0))
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps
    const px = Math.round(x0 + (x1 - x0) * t)
    const pz = Math.round(z0 + (z1 - z0) * t)
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const wx = px + ox
        const wz = pz + oz
        const h = terrainHeight(wx, wz)
        if (h <= WATER_LEVEL) continue
        const mat = hash2(wx, wz) > 0.45 ? COBBLESTONE : GRAVEL
        setBlockDirect(world, wx, h, wz, mat)
        setBlockDirect(world, wx, h + 1, wz, AIR)
      }
    }
  }
}

const world = new World((chunkX, chunkZ) => {
  const chunk = new Chunk({ minY: MIN_Y, worldHeight: WORLD_HEIGHT })
  const pos = new Vec3(0, 0, 0)
  const baseX = chunkX * 16
  const baseZ = chunkZ * 16
  for (let y = 44; y <= 116; y += 4) {
    for (let x = 0; x < 16; x += 4) {
      for (let z = 0; z < 16; z += 4) {
        pos.set(x, y, z)
        chunk.setBiome(pos, PLAINS)
      }
    }
  }
  for (let x = 0; x < 16; x++) {
    for (let z = 0; z < 16; z++) {
      const wx = baseX + x
      const wz = baseZ + z
      const h = terrainHeight(wx, wz)
      pos.set(x, MIN_Y, z)
      chunk.setBlockStateId(pos, BEDROCK)
      for (let y = MIN_Y + 1; y <= h; y++) {
        pos.set(x, y, z)
        if (y === h) {
          chunk.setBlockStateId(pos, h <= WATER_LEVEL ? SAND : GRASS_BLOCK)
        } else if (y >= h - 3) {
          chunk.setBlockStateId(pos, DIRT)
        } else {
          chunk.setBlockStateId(pos, STONE)
        }
      }
      if (h < WATER_LEVEL) {
        for (let y = h + 1; y <= WATER_LEVEL; y++) {
          pos.set(x, y, z)
          chunk.setBlockStateId(pos, WATER)
        }
      } else if (h > WATER_LEVEL && Math.hypot(wx, wz + 11) > 14 && Math.hypot(wx + 40, wz + 18) > 8 && Math.hypot(wx - 38, wz + 22) > 8 && Math.hypot(wx, wz + 56) > 7) {
        const r = hash2(wx, wz)
        if (r > 0.945) {
          pos.set(x, h + 1, z)
          chunk.setBlockStateId(pos, POPPY)
        } else if (r > 0.89) {
          pos.set(x, h + 1, z)
          chunk.setBlockStateId(pos, DANDELION)
        } else if (r > 0.72) {
          pos.set(x, h + 1, z)
          chunk.setBlockStateId(pos, TALL_GRASS)
        }
      }
    }
  }
  return chunk
})

// Expanded 13x13 testing world (169 chunks — over 2x larger than the previous 81-chunk world)
const viewDistance = 6
const center = new Vec3(0, 70, -10)
const cx0 = Math.floor(center.x / 16)
const cz0 = Math.floor(center.z / 16)

async function buildWorld () {
  for (let cx = cx0 - viewDistance; cx <= cx0 + viewDistance; cx++) {
    for (let cz = cz0 - viewDistance; cz <= cz0 + viewDistance; cz++) {
      await world.getColumn(cx, cz)
    }
  }
  // Connect village structures with cobblestone/gravel roads first so buildings sit cleanly over them
  drawPath(world, 0, -2, -40, -14)
  drawPath(world, 0, -2, 38, -18)
  drawPath(world, 0, -22, 0, -52)
  drawPath(world, 0, -2, 0, 14)

  // Main repository cottage schematic
  const schemPath = path.join(__dirname, 'standalone/public/smallhouse1.schem')
  if (fs.existsSync(schemPath)) {
    const schem = await Schematic.read(fs.readFileSync(schemPath), version)
    await schem.paste(world, new Vec3(0, HOUSE_Y, -2))
  }

  // Two side cottages + northern ridge lookout tower
  placeCottage(world, -40, HOUSE_Y + 1, -18, SPRUCE_LOG, OAK_PLANKS)
  placeCottage(world, 38, HOUSE_Y + 1, -22, OAK_LOG, SPRUCE_PLANKS)
  placeLookoutTower(world, 0, 66, -56)

  // Lantern streetlamps along paths
  const lamps = [
    [-12, -2], [12, -2], [-26, -9], [26, -11], [-4, -36], [4, -44], [-4, 10], [4, 10]
  ]
  for (const [lx, lz] of lamps) placeLamp(world, lx, lz)

  // Scatter oak and birch trees across the expanded meadow & northern forest ridge
  const treeSpots = [
    [-20, -14, 0], [-18, 8, 1], [19, -18, 0], [22, -10, 1], [-10, 16, 0],
    [10, -30, 0], [-24, -26, 1], [28, 14, 0], [-14, -34, 0], [20, 22, 1],
    [-48, -32, 0], [-56, -12, 1], [-46, 6, 0], [-36, 12, 1], [-58, -46, 0],
    [-34, -48, 0], [-22, -56, 1], [-14, -64, 0], [16, -60, 0], [28, -50, 1],
    [42, -46, 0], [54, -34, 1], [58, -12, 0], [50, 6, 1], [44, 18, 0],
    [60, -56, 0], [-66, -28, 0], [-60, 18, 1], [-32, 46, 0], [-10, 50, 1],
    [14, 48, 0], [36, 44, 1], [58, 38, 0], [-52, 44, 0], [68, -28, 1],
    [68, -6, 0], [-72, -52, 1], [32, -68, 0], [-38, -68, 1], [8, -72, 0]
  ]
  for (const [tx, tz, kind] of treeSpots) {
    const h = terrainHeight(tx, tz)
    if (h > WATER_LEVEL) placeTree(world, tx, h + 1, tz, kind === 1)
  }

  computeLighting(world, cx0, cz0, viewDistance)
}

const ready = buildWorld()

standaloneViewer({
  version,
  world,
  center,
  viewDistance,
  port: Number(process.env.PORT) || 3000,
  host: '0.0.0.0',
  ready
})
