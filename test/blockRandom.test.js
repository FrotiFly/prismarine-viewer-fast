/* eslint-env jest */
const { positionSeed, javaRandom, pickWeighted, chooseVariants, chooseVariantsFast, modelOffset } = require('../viewer/lib/blockRandom')
const { biomeColors, colorMapAt, modifyGrass, tintSource, hexColor, biomeInfoNoise, swampGrassAt } = require('../viewer/lib/biomes')

describe('the seed of a block position (Mth.getSeed)', () => {
  test('matches the game for positions computed with the JDK', () => {
    // long seed = x * 3129871 ^ z * 116129781L ^ y; seed = seed * seed * 42317861L + seed * 11L; seed >> 16
    expect(positionSeed(0, 0, 0)).toBe(0n)
    expect(positionSeed(1, 2, 3)).toBe(-33674130277896n)
    expect(positionSeed(-5, 64, 1000)).toBe(-59984160654651n)
  })
})

describe('the random source (java.util.Random)', () => {
  test('gives the JDK\'s numbers for a seed', () => {
    const random = javaRandom(42n)
    expect([random.nextInt(10), random.nextInt(10), random.nextInt(4)]).toEqual([0, 3, 2])
    expect(random.nextLong()).toBe(884324181205335268n)
  })

  test('setSeed starts the sequence again', () => {
    const random = javaRandom(1n)
    const first = random.nextInt(1000)
    random.setSeed(1n)
    expect(random.nextInt(1000)).toBe(first)
  })
})

describe('choosing among weighted variants', () => {
  const fixed = (value) => ({ nextInt: () => value })

  test('the draw falls in an option by cumulative weight, 1 where none is named', () => {
    const options = [{ name: 'a', weight: 3 }, { name: 'b' }, { name: 'c', weight: 2 }]
    expect(pickWeighted(options, fixed(0)).name).toBe('a')
    expect(pickWeighted(options, fixed(2)).name).toBe('a')
    expect(pickWeighted(options, fixed(3)).name).toBe('b')
    expect(pickWeighted(options, fixed(5)).name).toBe('c')
  })

  test('a single option needs no draw', () => {
    expect(chooseVariants([[{ name: 'only' }]], false, 5, 6, 7)).toEqual([{ name: 'only' }])
  })

  test('the choice depends on the position alone and uses every option somewhere', () => {
    const slots = [[{ y: 0 }, { y: 90 }, { y: 180 }, { y: 270 }]]
    const seen = new Set()
    for (let x = 0; x < 40; x++) seen.add(chooseVariants(slots, false, x, -61, 3)[0].y)
    expect(seen.size).toBe(4)
    expect(chooseVariants(slots, false, 12, -61, 3)).toEqual(chooseVariants(slots, false, 12, -61, 3))
  })

  test('the parts of a multipart state draw from the same re-seeded source', () => {
    const options = [{ y: 0 }, { y: 90 }, { y: 180 }, { y: 270 }]
    for (let x = 0; x < 10; x++) {
      const [first, second] = chooseVariants([options, options], true, x, 0, 0)
      expect(first).toBe(second)
    }
  })
})

describe('the mesher\'s version without BigInt', () => {
  test('makes the same choices as the reference for thousands of positions, weights and slot counts', () => {
    const options = (count, weighted) => Array.from({ length: count }, (_, i) => ({ id: i, ...(weighted ? { weight: 1 + (i * 7) % 5 } : {}) }))
    let lcg = 12345
    const random = (span) => {
      lcg = (Math.imul(lcg, 1103515245) + 12345) | 0
      return ((lcg >>> 8) % (2 * span)) - span
    }
    for (let i = 0; i < 4000; i++) {
      const x = random(30000000)
      const y = random(320)
      const z = random(30000000)
      for (const slots of [[options(4, false)], [options(3, false)], [options(5, true)], [options(2, false), options(1, false), options(6, true)]]) {
        for (const multipart of [false, true]) {
          expect(chooseVariantsFast(slots, multipart, x, y, z)).toEqual(chooseVariants(slots, multipart, x, y, z))
        }
      }
    }
  })
})

describe('plants standing off the middle of their block', () => {
  test('flowers move sideways by at most a quarter block, grass also sinks', () => {
    const flower = modelOffset('poppy', 10, 20)
    expect(flower[1]).toBe(0)
    expect(Math.abs(flower[0])).toBeLessThanOrEqual(0.25)
    expect(Math.abs(flower[2])).toBeLessThanOrEqual(0.25)
    const grass = modelOffset('short_grass', -3, 7)
    expect(grass[1]).toBeLessThanOrEqual(0)
    expect(grass[1]).toBeGreaterThanOrEqual(-0.2)
  })

  test('other blocks do not move, and dripstone moves less', () => {
    expect(modelOffset('stone', 1, 1)).toBeNull()
    for (let x = 0; x < 30; x++) expect(Math.abs(modelOffset('pointed_dripstone', x, 5)[0])).toBeLessThanOrEqual(0.125)
  })
})

describe('biome colours', () => {
  const map = new Uint8ClampedArray(256 * 256 * 4)
  // a recognisable pixel at temperature 0.8, downfall 0.4: x = trunc(0.2 * 255) = 50 (0.2 is a little
  // under a fifth in binary), y = trunc((1 - 0.32) * 255) = 173
  map.set([10, 200, 30, 255], (173 * 256 + 50) * 4)

  test('grass comes from the colour map at the biome\'s temperature and downfall', () => {
    expect(colorMapAt(map, 0.8, 0.4, [1, 0, 1])).toEqual([10 / 255, 200 / 255, 30 / 255])
    expect(biomeColors({ temperature: 0.8, downfall: 0.4 }, { grass: map }).grass).toEqual([10 / 255, 200 / 255, 30 / 255])
  })

  test('a biome\'s own colours override the map; water has the default blue', () => {
    const colors = biomeColors({ temperature: 0.5, downfall: 0.8, effects: { grass_color: '#b6db61', foliage_color: '#b6db61', water_color: '#5db7ef' } }, { grass: map })
    expect(colors.grass).toEqual(hexColor('#b6db61'))
    expect(colors.water).toEqual(hexColor('#5db7ef'))
    expect(biomeColors({}, {}).water).toEqual(hexColor(0x3f76e4))
  })

  test('the dark forest darkens its grass, the swamp has its own', () => {
    expect(modifyGrass(hexColor(0x79c05a), 'dark_forest')).toEqual(hexColor(((0x79c05a & 0xfefefe) + 0x28340a) >> 1))
    expect(modifyGrass([1, 1, 1], 'swamp')).toEqual(hexColor(0x6a7039))
    expect(modifyGrass([0.5, 0.5, 0.5], undefined)).toEqual([0.5, 0.5, 0.5])
  })

  test('the swamp\'s grass follows the game\'s noise over the ground', () => {
    // values of Biome.BIOME_INFO_NOISE.getValue(x * 0.0225, z * 0.0225, false) computed with the JDK
    expect(biomeInfoNoise(1 * 0.0225, 2 * 0.0225)).toBeCloseTo(0.09645922667479113, 12)
    expect(biomeInfoNoise(1216 * 0.0225, 1408 * 0.0225)).toBeCloseTo(0.850466453063636, 12)
    expect(biomeInfoNoise(5000 * 0.0225, 5000 * 0.0225)).toBeCloseTo(-0.32563858643180776, 12)
    expect(swampGrassAt(1216, 1408)).toEqual(hexColor(0x6a7039))
    expect(swampGrassAt(5000, 5000)).toEqual(hexColor(0x4c763c))
    expect(biomeColors({ effects: { grass_color_modifier: 'swamp' } }).swampGrass).toBe(true)
  })

  test('the sky and water fog colours of a biome are carried along', () => {
    const colors = biomeColors({ attributes: { 'minecraft:visual/sky_color': '#7ba4ff', 'minecraft:visual/water_fog_color': '#232317', 'minecraft:visual/water_fog_end_distance': { argument: 0.85, modifier: 'multiply' } } })
    expect(colors.skyColor).toEqual(hexColor('#7ba4ff'))
    expect(colors.waterFogColor).toEqual(hexColor('#232317'))
    expect(colors.waterFogEndScale).toBe(0.85)
    expect(biomeColors({}).skyColor).toBeUndefined()
  })

  test('which block takes which tint (BlockColors)', () => {
    expect(tintSource('grass_block')).toBe('grass')
    expect(tintSource('sugar_cane')).toBe('grass')
    expect(tintSource('oak_leaves')).toBe('foliage')
    expect(tintSource('mangrove_leaves')).toBe('foliage')
    expect(tintSource('birch_leaves')).toEqual(hexColor(0x80a755))
    expect(tintSource('spruce_leaves')).toEqual(hexColor(0x619961))
    expect(tintSource('lily_pad')).toEqual(hexColor(0x208030))
    expect(tintSource('melon_stem', { age: 7 })).toEqual([224 / 255, 199 / 255, 28 / 255])
    expect(tintSource('water')).toBe('water')
    expect(tintSource('cherry_leaves')).toBeNull()
  })
})
