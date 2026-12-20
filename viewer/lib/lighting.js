// Relighting after a block change. The server only sends light updates for chunks on the edge of a
// player's view (ChunkHolder.broadcastChanges asks for players "onlyOnWatchDistanceEdge"); everywhere
// else the game client recomputes light itself, so a viewer that wants a placed torch to glow has to
// as well. This recomputes block light and sky light in a cube around the change from the light on the
// cube's surface (left as it is) and the blocks inside, by the game's propagation rule
// (BlockLightEngine / SkyLightEngine): light entering a block drops by max(1, the block's light
// dampening), except that full sky light going straight down through a block that dampens nothing
// stays full. Approximation: a block dampens the same in every direction (the game also lets the
// shapes of slabs, stairs and the like block light by face).

// Light reaches at most 15 blocks, so a change cannot alter anything further away than that
const RADIUS = 16

// access: { info(x, y, z) -> { emit, filter, air } | null where nothing is loaded,
//           get(x, y, z) -> { block, sky } | null, set(x, y, z, block, sky) }
// Returns how many positions changed.
function relight (access, cx, cy, cz, radius = RADIUS) {
  return relightAll(access, [[cx, cy, cz]], radius)
}

// The same for several changed positions at once: one pass over the box that holds them all, grown by
// the reach of light. Meant for changes that lie close together (a wall going up, a fire spreading
// through one tree); the cost is that of the box, not of the number of changes.
function relightAll (access, positions, radius = RADIUS) {
  if (positions.length === 0) return 0
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const position of positions) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], position[axis])
      max[axis] = Math.max(max[axis], position[axis])
    }
  }
  const ox = min[0] - radius
  const oy = min[1] - radius
  const oz = min[2] - radius
  const nx = max[0] - min[0] + radius * 2 + 1
  const ny = max[1] - min[1] + radius * 2 + 1
  const nz = max[2] - min[2] + radius * 2 + 1
  const size = nx * ny * nz
  const filter = new Uint8Array(size)
  const air = new Uint8Array(size)
  const fixed = new Uint8Array(size)
  const block = new Uint8Array(size)
  const sky = new Uint8Array(size)
  const oldBlock = new Uint8Array(size)
  const oldSky = new Uint8Array(size)
  const index = (x, y, z) => (y * nz + z) * nx + x
  const blockQueue = Array.from({ length: 16 }, () => [])
  const skyQueue = Array.from({ length: 16 }, () => [])

  for (let y = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const i = index(x, y, z)
        const wx = ox + x
        const wy = oy + y
        const wz = oz + z
        const info = access.info(wx, wy, wz)
        const stored = info ? access.get(wx, wy, wz) : null
        const onSurface = x === 0 || y === 0 || z === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1
        if (!info || !stored) {
          // nothing loaded here: it neither holds nor passes light
          fixed[i] = 1
          filter[i] = 15
          continue
        }
        filter[i] = info.filter
        air[i] = info.air ? 1 : 0
        oldBlock[i] = stored.block
        oldSky[i] = stored.sky
        if (onSurface) {
          fixed[i] = 1
          block[i] = stored.block
          sky[i] = stored.sky
        } else {
          block[i] = info.emit
        }
        if (block[i] > 0) blockQueue[block[i]].push(i)
        if (sky[i] > 0) skyQueue[sky[i]].push(i)
      }
    }
  }

  // Some blocks glow only in certain states (glow lichen, lit furnaces and lamps, cave vines with
  // berries) and the block data gives one emission per block. The light the server computed shows
  // them: a position whose light no neighbour could have passed on is a source of that strength. The changed block
  // itself is left out, since its stored light belongs to the block that was there before; and air never
  // glows, so light left over in it (from a change that was not relit) is not taken for a source.
  const changed = new Uint8Array(size)
  for (const position of positions) changed[index(position[0] - ox, position[1] - oy, position[2] - oz)] = 1
  const stepZ = nx
  const stepY = nx * nz
  for (let y = 1; y < ny - 1; y++) {
    for (let z = 1; z < nz - 1; z++) {
      for (let x = 1; x < nx - 1; x++) {
        const i = index(x, y, z)
        const level = oldBlock[i]
        if (changed[i] || fixed[i] || air[i] || level <= block[i]) continue
        const around = Math.max(oldBlock[i + 1], oldBlock[i - 1], oldBlock[i + stepZ], oldBlock[i - stepZ], oldBlock[i + stepY], oldBlock[i - stepY])
        // ...that is, no neighbour is bright enough for this light to have come from it
        if (around < level + Math.max(1, filter[i])) {
          block[i] = level
          blockQueue[level].push(i)
        }
      }
    }
  }

  const dirSteps = [1, -1, stepY, -stepY, stepZ, -stepZ]
  const spread = (light, queue, keepFullGoingDown) => {
    for (let level = 15; level > 0; level--) {
      const cells = queue[level]
      for (let c = 0; c < cells.length; c++) {
        const i = cells[c]
        if (light[i] !== level) continue // raised since it was queued
        const y = (i / stepY) | 0
        const rem = i - y * stepY
        const z = (rem / nx) | 0
        const x = rem - z * nx
        for (let d = 0; d < 6; d++) {
          if (d === 0 && x === nx - 1) continue
          if (d === 1 && x === 0) continue
          if (d === 2 && y === ny - 1) continue
          if (d === 3 && y === 0) continue
          if (d === 4 && z === nz - 1) continue
          if (d === 5 && z === 0) continue
          const j = i + dirSteps[d]
          if (fixed[j]) continue
          const fj = filter[j]
          const passed = (keepFullGoingDown && d === 3 && level === 15 && fj === 0) ? 15 : level - (fj > 1 ? fj : 1)
          if (passed > light[j]) {
            light[j] = passed
            queue[passed].push(j)
          }
        }
      }
    }
  }
  spread(block, blockQueue, false)
  spread(sky, skyQueue, true)

  let count = 0
  for (let i = 0; i < size; i++) {
    if (fixed[i] || (block[i] === oldBlock[i] && sky[i] === oldSky[i])) continue
    const y = (i / stepY) | 0
    const rem = i - y * stepY
    const z = (rem / nx) | 0
    const x = rem - z * nx
    access.set(ox + x, oy + y, oz + z, block[i], sky[i])
    count++
  }
  return count
}

module.exports = { relight, relightAll, RADIUS }
