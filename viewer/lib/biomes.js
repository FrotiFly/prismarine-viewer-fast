// The colours a biome gives the world, from the game's own biome files
// (data/minecraft/worldgen/biome/<name>.json, Minecraft 1.21.11 and later; not shipped here - pass them
// in). Derived from Minecraft 26.1.2: net.minecraft.world.level.biome.Biome (getGrassColor,
// getFoliageColor, getDryFoliageColor, getWaterColor), BiomeSpecialEffects.GrassColorModifier and
// ColorMapColorUtil, and net.minecraft.client.color.block.BlockColors for which block takes which.

const { javaRandom } = require('./blockRandom')

function hexColor (value) {
  const rgb = typeof value === 'string' ? parseInt(value.replace('#', '').slice(-6), 16) : value & 0xffffff
  return [((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255]
}

// ColorMapColorUtil.get: the pixel of a 256x256 colour map for a temperature and a downfall (each
// clamped to 0..1 by the caller). `pixels` is RGBA bytes, rows from the top; `fallback` is [r, g, b].
function colorMapAt (pixels, temperature, downfall, fallback) {
  const x = Math.trunc((1 - temperature) * 255)
  const y = Math.trunc((1 - downfall * temperature) * 255)
  const index = (y << 8 | x) * 4
  if (!pixels || index + 2 >= pixels.length) return fallback
  return [pixels[index] / 255, pixels[index + 1] / 255, pixels[index + 2] / 255]
}

// Biome.BIOME_INFO_NOISE: one octave of simplex noise seeded with 2345
// (net.minecraft.world.level.levelgen.synth.SimplexNoise, through PerlinSimplexNoise with octave 0).
// The swamp's grass is one of two greens by its value over the ground.
const SIMPLEX_GRADIENT = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0, 1], [0, -1]]
const F2 = 0.5 * (Math.sqrt(3) - 1)
const G2 = (3 - Math.sqrt(3)) / 6
let permutation = null
function biomeInfoNoise (x, y) {
  if (!permutation) {
    const random = javaRandom(2345n)
    // the noise's three offsets, drawn first and not used in two dimensions
    random.nextDouble()
    random.nextDouble()
    random.nextDouble()
    permutation = Array.from({ length: 256 }, (_, i) => i)
    for (let i = 0; i < 256; i++) {
      const offset = random.nextInt(256 - i)
      const swap = permutation[i]
      permutation[i] = permutation[offset + i]
      permutation[offset + i] = swap
    }
  }
  const p = (i) => permutation[i & 255]
  const corner = (gradient, cx, cy) => {
    let t = 0.5 - cx * cx - cy * cy
    if (t < 0) return 0
    t *= t
    return t * t * (SIMPLEX_GRADIENT[gradient][0] * cx + SIMPLEX_GRADIENT[gradient][1] * cy)
  }
  const s = (x + y) * F2
  const i = Math.floor(x + s)
  const j = Math.floor(y + s)
  const t = (i + j) * G2
  const x0 = x - (i - t)
  const y0 = y - (j - t)
  const i1 = x0 > y0 ? 1 : 0
  const j1 = x0 > y0 ? 0 : 1
  const ii = i & 255
  const jj = j & 255
  return 70 * (
    corner(p(ii + p(jj)) % 12, x0, y0) +
    corner(p(ii + i1 + p(jj + j1)) % 12, x0 - i1 + G2, y0 - j1 + G2) +
    corner(p(ii + 1 + p(jj + 1)) % 12, x0 - 1 + 2 * G2, y0 - 1 + 2 * G2))
}

// GrassColorModifier.SWAMP: the grass colour of a swamp at a block column
const SWAMP_GRASS_LOW = hexColor(0x4c763c)
const SWAMP_GRASS = hexColor(0x6a7039)
function swampGrassAt (x, z) {
  return biomeInfoNoise(x * 0.0225, z * 0.0225) < -0.1 ? SWAMP_GRASS_LOW : SWAMP_GRASS
}

const clamp01 = (value) => Math.min(1, Math.max(0, value))

// GrassColorModifier. The swamp's two greens alternate over the ground (swampGrassAt, which the mesher
// asks per block where a biome's `swampGrass` is set); the commoner one is what the table carries.
function modifyGrass (color, modifier) {
  if (modifier === 'dark_forest') {
    const rgb = (Math.round(color[0] * 255) << 16) | (Math.round(color[1] * 255) << 8) | Math.round(color[2] * 255)
    return hexColor(((rgb & 0xfefefe) + 0x28340a) >> 1)
  }
  if (modifier === 'swamp') return SWAMP_GRASS
  return color
}

// One biome's colours: { grass, foliage, dryFoliage, water } as [r, g, b], and the environment
// attributes it sets ({ skyColor, fogColor, waterFogColor } where present; waterFogEndScale).
// `maps`: { grass, foliage, dryFoliage } RGBA pixel arrays of the game's colour maps (textures/colormap).
function biomeColors (biome, maps = {}) {
  const effects = biome.effects ?? {}
  const attributes = biome.attributes ?? {}
  const temperature = clamp01(biome.temperature ?? 0.5)
  const downfall = clamp01(biome.downfall ?? 0.5)
  const fromMap = (pixels, fallback) => colorMapAt(pixels, temperature, downfall, hexColor(fallback))
  const colors = {
    grass: modifyGrass(effects.grass_color !== undefined ? hexColor(effects.grass_color) : fromMap(maps.grass, 0xff00ff), effects.grass_color_modifier),
    foliage: effects.foliage_color !== undefined ? hexColor(effects.foliage_color) : fromMap(maps.foliage, 0x48b518),
    dryFoliage: effects.dry_foliage_color !== undefined ? hexColor(effects.dry_foliage_color) : fromMap(maps.dryFoliage, 0x5c3c32),
    water: hexColor(effects.water_color ?? 0x3f76e4)
  }
  if (effects.grass_color_modifier === 'swamp') colors.swampGrass = true
  const colorAttribute = (name) => typeof attributes[`minecraft:visual/${name}`] === 'string' ? hexColor(attributes[`minecraft:visual/${name}`]) : undefined
  const sky = colorAttribute('sky_color')
  const fog = colorAttribute('fog_color')
  const waterFog = colorAttribute('water_fog_color')
  if (sky) colors.skyColor = sky
  if (fog) colors.fogColor = fog
  if (waterFog) colors.waterFogColor = waterFog
  // (and the particles it fills the air with: [[kind, chance per block picked]], visual/ambient_particles)
  const particles = attributes['minecraft:visual/ambient_particles']
  if (Array.isArray(particles) && particles.length > 0) {
    colors.particles = particles.map(({ particle, probability }) => [String(particle?.type ?? '').replace(/^minecraft:/, ''), probability ?? 0]).filter(([kind]) => kind)
  }
  const fogEnd = attributes['minecraft:visual/water_fog_end_distance']
  if (fogEnd && typeof fogEnd === 'object' && fogEnd.modifier === 'multiply') colors.waterFogEndScale = fogEnd.argument
  return colors
}

// The table for every biome: { <name without minecraft:>: biomeColors(...) }
function biomeTable (biomes, maps) {
  const table = {}
  for (const [name, biome] of Object.entries(biomes)) table[name.replace(/^minecraft:/, '')] = biomeColors(biome, maps)
  return table
}

// BlockColors: what tints a block's tinted faces. Returns 'grass', 'foliage', 'dryFoliage', 'water', a
// constant [r, g, b], or null for a block the game does not tint (its tinted faces stay white).
const SPRUCE = hexColor(0x619961)
const BIRCH = hexColor(0x80a755)
const ATTACHED_STEM = hexColor(0xe0c71c)
const LILY_PAD = hexColor(0x208030)
const GRASS_TINTED = new Set(['grass_block', 'short_grass', 'grass', 'fern', 'potted_fern', 'bush', 'tall_grass', 'large_fern', 'sugar_cane', 'pink_petals', 'wildflowers'])
const FOLIAGE_TINTED = new Set(['oak_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'vine', 'mangrove_leaves'])
function tintSource (blockName, properties = {}) {
  if (GRASS_TINTED.has(blockName)) return 'grass'
  if (FOLIAGE_TINTED.has(blockName)) return 'foliage'
  if (blockName === 'spruce_leaves') return SPRUCE
  if (blockName === 'birch_leaves') return BIRCH
  if (blockName === 'leaf_litter') return 'dryFoliage'
  if (blockName === 'water' || blockName === 'bubble_column' || blockName === 'water_cauldron') return 'water'
  if (blockName === 'attached_melon_stem' || blockName === 'attached_pumpkin_stem') return ATTACHED_STEM
  if (blockName === 'melon_stem' || blockName === 'pumpkin_stem') {
    // BlockTintSources.stem: from green to yellow as it grows
    const age = Number(properties.age ?? 0)
    return [age * 32 / 255, (255 - age * 8) / 255, age * 4 / 255]
  }
  if (blockName === 'lily_pad') return LILY_PAD
  return null
}

module.exports = { biomeColors, biomeTable, colorMapAt, modifyGrass, tintSource, hexColor, biomeInfoNoise, swampGrassAt }
