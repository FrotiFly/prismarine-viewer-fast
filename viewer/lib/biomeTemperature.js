// How warm a biome is at a place, as the game works it out for its weather (Minecraft 26.1.2,
// net.minecraft.world.level.biome.Biome.getHeightAdjustedTemperature): the biome's own temperature, made
// 0.2 over patches of the frozen oceans (TemperatureModifier.FROZEN), and colder the higher above the snow
// line (the sea level and 17 more), by a twentieth of a degree for every 40 blocks, the line wavering by a
// noise of its own. Below 0.15 what falls is snow (Biome.coldEnoughToSnow).
const { javaRandom } = require('./blockRandom')

const SNOW_TEMPERATURE = 0.15

// net.minecraft.world.level.levelgen.synth.SimplexNoise, two dimensions: the corner gradients, the skew
// factors, and a table of 256 shuffled by the random it is made with
const GRADIENT = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1], [1, 1, 0], [0, -1, 1], [-1, 1, 0], [0, -1, -1]]
const F2 = 0.5 * (Math.sqrt(3) - 1)
const G2 = (3 - Math.sqrt(3)) / 6

function simplexNoise (random) {
  // (xo, yo and zo are drawn first, though the weather's noise never adds them)
  random.nextDouble()
  random.nextDouble()
  random.nextDouble()
  const table = new Int32Array(512)
  for (let i = 0; i < 256; i++) table[i] = i
  for (let i = 0; i < 256; i++) {
    const offset = random.nextInt(256 - i)
    const swap = table[i]
    table[i] = table[offset + i]
    table[offset + i] = swap
  }
  const p = (x) => table[x & 255]
  const corner = (index, x, y) => {
    let t = 0.5 - x * x - y * y
    if (t < 0) return 0
    t *= t
    return t * t * (GRADIENT[index][0] * x + GRADIENT[index][1] * y)
  }
  return (xin, yin) => {
    const s = (xin + yin) * F2
    const i = Math.floor(xin + s)
    const j = Math.floor(yin + s)
    const t = (i + j) * G2
    const x0 = xin - (i - t)
    const y0 = yin - (j - t)
    const [i1, j1] = x0 > y0 ? [1, 0] : [0, 1]
    const x1 = x0 - i1 + G2
    const y1 = y0 - j1 + G2
    const x2 = x0 - 1 + 2 * G2
    const y2 = y0 - 1 + 2 * G2
    const ii = i & 255
    const jj = j & 255
    const gi0 = p(ii + p(jj)) % 12
    const gi1 = p(ii + i1 + p(jj + j1)) % 12
    const gi2 = p(ii + 1 + p(jj + 1)) % 12
    return 70 * (corner(gi0, x0, y0) + corner(gi1, x1, y1) + corner(gi2, x2, y2))
  }
}

// PerlinSimplexNoise over octaves from `lowest` (zero or below) to 0, from a seed (WorldgenRandom over a
// LegacyRandomSource): the octave 0 noise first, then each lower one, each at half the frequency and
// twice the weight of the one above, the weights summing to one
function perlinSimplexNoise (seed, lowest = 0) {
  const random = javaRandom(BigInt(seed))
  const levels = Array.from({ length: 1 - lowest }, () => simplexNoise(random))
  const weight = 1 / (Math.pow(2, levels.length) - 1)
  return (x, y) => levels.reduce((sum, level, index) => sum + level(x / Math.pow(2, index), y / Math.pow(2, index)) * weight * Math.pow(2, index), 0)
}

let noises = null
function noise () {
  if (!noises) noises = { temperature: perlinSimplexNoise(1234), frozen: perlinSimplexNoise(3456, -2), info: perlinSimplexNoise(2345) }
  return noises
}

// The biomes whose temperature the frozen modifier changes (their temperature_modifier in the game's data)
const FROZEN = new Set(['frozen_ocean', 'deep_frozen_ocean'])

/**
 * The temperature of `biome` ({ name, temperature }, as minecraft-data has it) at a block, for a world whose
 * sea level is `seaLevel`.
 */
function temperatureAt (biome, x, y, z, seaLevel = 63) {
  let temperature = biome.temperature
  if (FROZEN.has(biome.name)) {
    const { frozen, info } = noise()
    const patches = frozen(x * 0.05, z * 0.05) * 7 + info(x * 0.2, z * 0.2)
    if (patches < 0.3 && info(x * 0.09, z * 0.09) < 0.8) temperature = 0.2
  }
  const snowLine = seaLevel + 17
  if (y > snowLine) {
    const waver = Math.fround(noise().temperature(Math.fround(x / 8), Math.fround(z / 8)) * 8)
    temperature = Math.fround(temperature - (waver + y - snowLine) * 0.05 / 40)
  }
  return temperature
}

// What falls on a biome at a block: 'none', 'rain' or 'snow' (Biome.getPrecipitationAt)
function precipitationAt (biome, x, y, z, seaLevel) {
  if (!biome || biome.has_precipitation === false) return 'none'
  return temperatureAt(biome, x, y, z, seaLevel) < SNOW_TEMPERATURE ? 'snow' : 'rain'
}

module.exports = { temperatureAt, precipitationAt, perlinSimplexNoise, SNOW_TEMPERATURE }
