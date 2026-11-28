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
const DIRECTIONS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

// access: { info(x, y, z) -> { emit, filter, air } | null where nothing is loaded,
//           get(x, y, z) -> { block, sky } | null, set(x, y, z, block, sky) }
// Returns how many positions changed.
function relight (access, cx, cy, cz, radius = RADIUS) {
  const n = radius * 2 + 1
  const size = n * n * n
  const filter = new Uint8Array(size)
  const air = new Uint8Array(size)
  const fixed = new Uint8Array(size)
  const block = new Uint8Array(size)
  const sky = new Uint8Array(size)
  const oldBlock = new Uint8Array(size)
  const oldSky = new Uint8Array(size)
  const index = (x, y, z) => (y * n + z) * n + x
  const blockQueue = Array.from({ length: 16 }, () => [])
  const skyQueue = Array.from({ length: 16 }, () => [])

  for (let y = 0; y < n; y++) {
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const i = index(x, y, z)
        const wx = cx - radius + x
        const wy = cy - radius + y
        const wz = cz - radius + z
        const info = access.info(wx, wy, wz)
        const stored = info ? access.get(wx, wy, wz) : null
        const onSurface = x === 0 || y === 0 || z === 0 || x === n - 1 || y === n - 1 || z === n - 1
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
  const centre = index(radius, radius, radius)
  for (let y = 1; y < n - 1; y++) {
    for (let z = 1; z < n - 1; z++) {
      for (let x = 1; x < n - 1; x++) {
        const i = index(x, y, z)
        const level = oldBlock[i]
        if (i === centre || fixed[i] || air[i] || level <= block[i]) continue
        const around = Math.max(oldBlock[i + 1], oldBlock[i - 1], oldBlock[i + n], oldBlock[i - n], oldBlock[i + n * n], oldBlock[i - n * n])
        // ...that is, no neighbour is bright enough for this light to have come from it
        if (around < level + Math.max(1, filter[i])) {
          block[i] = level
          blockQueue[level].push(i)
        }
      }
    }
  }

  const spread = (light, queue, keepFullGoingDown) => {
    for (let level = 15; level > 0; level--) {
      const cells = queue[level]
      for (let c = 0; c < cells.length; c++) {
        const i = cells[c]
        if (light[i] !== level) continue // raised since it was queued
        const x = i % n
        const z = Math.floor(i / n) % n
        const y = Math.floor(i / (n * n))
        for (const [dx, dy, dz] of DIRECTIONS) {
          const nx = x + dx
          const ny = y + dy
          const nz = z + dz
          if (nx < 0 || ny < 0 || nz < 0 || nx >= n || ny >= n || nz >= n) continue
          const j = index(nx, ny, nz)
          if (fixed[j]) continue
          const passed = (keepFullGoingDown && dy === -1 && level === 15 && filter[j] === 0) ? 15 : level - Math.max(1, filter[j])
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

  let changed = 0
  for (let i = 0; i < size; i++) {
    if (fixed[i] || (block[i] === oldBlock[i] && sky[i] === oldSky[i])) continue
    const x = i % n
    const z = Math.floor(i / n) % n
    const y = Math.floor(i / (n * n))
    access.set(cx - radius + x, cy - radius + y, cz - radius + z, block[i], sky[i])
    changed++
  }
  return changed
}

module.exports = { relight, RADIUS }
