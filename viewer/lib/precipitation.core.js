// The parts of precipitation.js that need no renderer (also used by WorldView)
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

// A cheap stand-in for seeding Java's Random per column: a fraction in [0, 1) from the seed
function seedFraction (seed) {
  let h = seed | 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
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

// The quad of a column, turned to face the camera: half a block either side of the column's centre,
// across the line of sight (WeatherEffectRenderer's per-offset table of -dz / length, dx / length)
function columnQuad (x, z, cameraX, cameraZ) {
  const dx = x + 0.5 - cameraX
  const dz = z + 0.5 - cameraZ
  const length = Math.hypot(dx, dz) || 1
  const rx = -dz / length * 0.5
  const rz = dx / length * 0.5
  return { x0: x + 0.5 - rx, z0: z + 0.5 - rz, x1: x + 0.5 + rx, z1: z + 0.5 + rz, distanceSquared: dx * dx + dz * dz }
}

module.exports = { precipitationKind, columnExtent, columnQuad, columnSeed, seedFraction, RADIUS, SNOW_TEMPERATURE }
