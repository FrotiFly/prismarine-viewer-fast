// Which biome a block is in, as the game's client has it (BiomeManager.getBiome): not simply that of the 4x4x4
// cell it lies in, but of one of the eight cells around it, picked by a jitter from the world's hashed seed (the
// login packet's hashedSeed), so that the borders between biomes are ragged rather than in steps of four.

const MASK = (1n << 64n) - 1n
const MULTIPLIER = 6364136223846793005n
const INCREMENT = 1442695040888963407n
const signed = (value) => BigInt.asIntN(64, value & MASK)

// LinearCongruentialGenerator.next, in Java's 64-bit arithmetic
function next (rval, c) {
  return signed(rval * signed(rval * MULTIPLIER + INCREMENT) + BigInt(c))
}

// BiomeManager.getFiddle
function fiddle (rval) {
  const uniform = Number(((rval >> 24n) % 1024n + 1024n) % 1024n) / 1024
  return (uniform - 0.5) * 0.9
}

// The jitter of a cell's corner ([x, y, z] in blocks), which goes with it wherever it is asked from
function cornerFiddle (seed, x, y, z) {
  let rval = seed
  for (const c of [x, y, z, x, y, z]) rval = next(rval, c)
  const fx = fiddle(rval)
  rval = next(rval, seed)
  const fy = fiddle(rval)
  rval = next(rval, seed)
  return [fx, fy, fiddle(rval)]
}

/**
 * A zoomer for a hashed seed (a BigInt, or a number): zoom(x, y, z) gives the cell [qx, qy, qz] (in fours of
 * blocks) whose biome the block at x, y, z takes.
 */
function biomeZoom (hashedSeed) {
  const seed = signed(BigInt(hashedSeed))
  const fiddles = new Map()
  const fiddleOf = (x, y, z) => {
    const key = `${x},${y},${z}`
    let found = fiddles.get(key)
    if (!found) {
      if (fiddles.size > 100000) fiddles.clear()
      fiddles.set(key, found = cornerFiddle(seed, x, y, z))
    }
    return found
  }
  return (x, y, z) => {
    const [absX, absY, absZ] = [x - 2, y - 2, z - 2]
    const [parentX, parentY, parentZ] = [absX >> 2, absY >> 2, absZ >> 2]
    const [fractX, fractY, fractZ] = [(absX & 3) / 4, (absY & 3) / 4, (absZ & 3) / 4]
    let best = 0
    let least = Infinity
    for (let i = 0; i < 8; i++) {
      const [cx, cy, cz] = [parentX + (i & 4 ? 1 : 0), parentY + (i & 2 ? 1 : 0), parentZ + (i & 1 ? 1 : 0)]
      const [fx, fy, fz] = fiddleOf(cx, cy, cz)
      const dx = (i & 4 ? fractX - 1 : fractX) + fx
      const dy = (i & 2 ? fractY - 1 : fractY) + fy
      const dz = (i & 1 ? fractZ - 1 : fractZ) + fz
      const distance = dz * dz + dy * dy + dx * dx
      if (least > distance) {
        best = i
        least = distance
      }
    }
    return [parentX + (best & 4 ? 1 : 0), parentY + (best & 2 ? 1 : 0), parentZ + (best & 1 ? 1 : 0)]
  }
}

// A hashed seed as the protocol gives an i64: a BigInt, a number, or [high, low] 32-bit halves
function hashedSeedOf (value) {
  if (Array.isArray(value)) return BigInt.asIntN(64, (BigInt(value[0] >>> 0) << 32n) | BigInt(value[1] >>> 0))
  return value === undefined || value === null ? undefined : BigInt(value)
}

module.exports = { biomeZoom, hashedSeedOf }
