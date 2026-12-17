// The parts of precipitation.js that need no renderer (also used by WorldView)
const { javaRandom } = require('./blockRandom')
const RADIUS = 10 // the game's radius with fancy graphics (5 with fast)
// Biome.coldEnoughToSnow: below this temperature precipitation is snow (the game also lowers the
// temperature with altitude, which is not modelled here)
const SNOW_TEMPERATURE = 0.15

// Java int arithmetic, for the per-column random seed
// (x * x * 3121 + x * 45238971) ^ (z * z * 418711 + z * 13761)
function columnSeed (x, z) {
  const a = (Math.imul(Math.imul(x, x), 3121) + Math.imul(x, 45238971)) | 0
  const b = (Math.imul(Math.imul(z, z), 418711) + Math.imul(z, 13761)) | 0
  return a ^ b
}

// Where a column's strip of the rain texture stands at a tick
// (WeatherEffectRenderer.createRainColumnInstance): each column falls at its own speed, 3 to 4 texture
// lengths in 32 ticks, from its own start. Returns { u, v }: the texture offsets of the column.
function rainColumn (x, z, ticks) {
  const random = javaRandom(BigInt(columnSeed(x, z)))
  const tickOffset = ((Math.imul(Math.imul(x, x), 3121) + Math.imul(x, 45238971) + Math.imul(Math.imul(z, z), 418711) + Math.imul(z, 13761)) | 0) & 0xff
  const speed = 3 + Math.fround(random.nextFloat())
  const offset = -((ticks & 131071) + tickOffset + ticks % 1) / 32 * speed
  // (Java's remainder keeps the sign of the dividend, as JavaScript's does)
  return { u: 0, v: offset % 32 }
}

// The same for snow (createSnowColumnInstance): each column starts somewhere on the texture and drifts
// sideways and down a little with time. Returns { u, v }.
function snowColumn (x, z, ticks) {
  const random = javaRandom(BigInt(columnSeed(x, z)))
  const u = random.nextDouble() + ticks * 0.01 * Math.fround(random.nextGaussian())
  const v = random.nextDouble() + ticks * Math.fround(random.nextGaussian()) * 0.001
  return { u, v: -((ticks & 511) + ticks % 1) / 512 + v }
}

// The light snow is drawn in: brighter than the light where it falls (three parts that, one part full)
function snowLight (level) {
  return Math.trunc((level * 3 + 15) / 4)
}

// What falls in a biome: 'none', 'rain' or 'snow'
function precipitationKind (biome) {
  if (!biome || biome.has_precipitation === false) return 'none'
  return biome.temperature < SNOW_TEMPERATURE ? 'snow' : 'rain'
}

// The vertical extent of one column's quad, or null when the terrain there is above the camera's
// reach: from max(terrain top, camera - radius) to max(terrain top, camera + radius)
function columnExtent (top, cameraY, radius = RADIUS) {
  const bottom = Math.max(top, Math.floor(cameraY) - radius)
  const upper = Math.max(top, Math.floor(cameraY) + radius)
  return upper > bottom ? { bottom, top: upper } : null
}

// The quad of a column, turned across the line of sight: half a block either side of the column's
// centre. The game takes the turn from a table by the column's whole-block offset from the camera's
// block (WeatherEffectRenderer's columnSizeX and columnSizeZ), which has no direction for the camera's
// own column: null there (the game draws nothing in it).
function columnQuad (x, z, cameraX, cameraZ) {
  const dx = x - Math.floor(cameraX)
  const dz = z - Math.floor(cameraZ)
  const length = Math.hypot(dx, dz)
  if (length === 0) return null
  const rx = -dz / length * 0.5
  const rz = dx / length * 0.5
  const relativeX = x + 0.5 - cameraX
  const relativeZ = z + 0.5 - cameraZ
  return { x0: x + 0.5 - rx, z0: z + 0.5 - rz, x1: x + 0.5 + rx, z1: z + 0.5 + rz, distanceSquared: relativeX * relativeX + relativeZ * relativeZ }
}

module.exports = { precipitationKind, columnExtent, columnQuad, columnSeed, rainColumn, snowColumn, snowLight, RADIUS, SNOW_TEMPERATURE }
