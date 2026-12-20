// What the game decides per block position by a seed of the position: which of a block state's
// weighted model variants is drawn (grass, dirt, stone and many more have several, turned or mirrored,
// so that a field of them does not show a repeating pattern), and how far a plant stands off the middle
// of its block. Derived from Minecraft 26.1.2: net.minecraft.util.Mth.getSeed,
// net.minecraft.client.renderer.block.ModelBlockRenderer (the random source is seeded with the
// position's seed), net.minecraft.client.renderer.block.dispatch.WeightedVariants and MultiPartModel,
// net.minecraft.util.random.WeightedList, and BlockBehaviour.Properties.offsetType.

const MASK_48 = (1n << 48n) - 1n
const MULTIPLIER = 0x5DEECE66Dn

// Mth.getSeed(x, y, z), as a BigInt in the range of a signed 64-bit integer
function positionSeed (x, y, z) {
  // (x * 3129871 is an int multiplication in the game: it wraps at 32 bits before it is widened)
  let seed = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y)
  seed = BigInt.asIntN(64, seed)
  seed = BigInt.asIntN(64, seed * seed * 42317861n + seed * 11n)
  return seed >> 16n
}

// java.util.Random's generator (the game's LegacyRandomSource and SingleThreadedRandomSource)
function javaRandom (seed) {
  let state = (BigInt.asUintN(64, seed) ^ MULTIPLIER) & MASK_48
  let spare = null
  const next = (bits) => {
    state = (state * MULTIPLIER + 0xBn) & MASK_48
    return Number(BigInt.asIntN(32, state >> BigInt(48 - bits)))
  }
  return {
    setSeed (value) { state = (BigInt.asUintN(64, value) ^ MULTIPLIER) & MASK_48 },
    // BitRandomSource.nextInt(bound)
    nextInt (bound) {
      if ((bound & (bound - 1)) === 0) return Number((BigInt(bound) * BigInt(next(31))) >> 31n)
      let sample, modulo
      do {
        sample = next(31)
        modulo = sample % bound
      } while (sample - modulo + (bound - 1) > 0x7fffffff)
      return modulo
    },
    nextLong () { return BigInt.asIntN(64, (BigInt(next(32)) << 32n) + BigInt(next(32))) },
    nextDouble () { return (next(26) * 134217728 + next(27)) / 9007199254740992 },
    nextFloat () { return next(24) / 16777216 },
    // MarsagliaPolarGaussian (the second of each pair is kept for the next call; setSeed does not clear
    // it here, so take a new generator per seed)
    nextGaussian () {
      if (spare !== null) {
        const value = spare
        spare = null
        return value
      }
      let x, y, radius
      do {
        x = 2 * this.nextDouble() - 1
        y = 2 * this.nextDouble() - 1
        radius = x * x + y * y
      } while (radius >= 1 || radius === 0)
      const scale = Math.sqrt(-2 * Math.log(radius) / radius)
      spare = y * scale
      return x * scale
    }
  }
}

// The same seed and generator without BigInt, for the mesher, which asks once per block: 64-bit
// numbers as four 16-bit limbs (least significant first) in plain numbers.

// The product of two 64-bit numbers, modulo 2^64, into `out`
function multiply64 (a, b, out) {
  let c0 = a[0] * b[0]
  let c1 = a[0] * b[1] + a[1] * b[0]
  let c2 = a[0] * b[2] + a[1] * b[1] + a[2] * b[0]
  let c3 = a[0] * b[3] + a[1] * b[2] + a[2] * b[1] + a[3] * b[0]
  c1 += c0 >>> 16
  c0 &= 0xffff
  c2 += Math.floor(c1 / 65536)
  c1 &= 0xffff
  c3 += Math.floor(c2 / 65536)
  c2 &= 0xffff
  out[0] = c0
  out[1] = c1
  out[2] = c2
  out[3] = c3 & 0xffff
  return out
}

// A signed 32-bit integer as a 64-bit two's complement number in limbs
function limbs64 (value, out) {
  const low = value >>> 0
  const high = value < 0 ? 0xffff : 0
  out[0] = low & 0xffff
  out[1] = low >>> 16
  out[2] = high
  out[3] = high
  return out
}

const LIMBS_116129781 = [116129781 & 0xffff, 116129781 >>> 16, 0, 0]
const LIMBS_42317861 = [42317861 & 0xffff, 42317861 >>> 16, 0, 0]
const scratchA = [0, 0, 0, 0]
const scratchB = [0, 0, 0, 0]
const scratchC = [0, 0, 0, 0]
const scratchD = [0, 0, 0, 0]

// Compute Mth.getSeed(x, y, z) limbs (before >> 16) into `scratchC`
function seedProduct (x, y, z) {
  const first = limbs64(Math.imul(x, 3129871), scratchA)
  const second = multiply64(limbs64(z, scratchB), LIMBS_116129781, scratchC)
  const third = limbs64(y, scratchB)
  const seed = scratchD
  seed[0] = first[0] ^ second[0] ^ third[0]
  seed[1] = first[1] ^ second[1] ^ third[1]
  seed[2] = first[2] ^ second[2] ^ third[2]
  seed[3] = first[3] ^ second[3] ^ third[3]
  const factor = multiply64(seed, LIMBS_42317861, scratchA)
  let carry = 11
  for (let i = 0; i < 4; i++) {
    const sum = factor[i] + carry
    factor[i] = sum & 0xffff
    carry = sum >>> 16
  }
  return multiply64(seed, factor, scratchC)
}

// The generator state a block position seeds: the low 48 bits of (Mth.getSeed(x, y, z) ^ 0x5DEECE66D),
// as three 16-bit limbs written into `state`
function seedState (x, y, z, state) {
  const product = seedProduct(x, y, z)
  // >> 16, then ^ 0x5DEECE66D, keeping 48 bits
  state[0] = product[1] ^ 0xe66d
  state[1] = product[2] ^ 0xdeec
  state[2] = product[3] ^ 0x0005
  return state
}

// One step of the generator on a three-limb state; returns its top 32 bits as an unsigned number
function stepState (state) {
  let c0 = state[0] * 0xe66d + 0xb
  let c1 = state[0] * 0xdeec + state[1] * 0xe66d
  let c2 = state[0] * 0x0005 + state[1] * 0xdeec + state[2] * 0xe66d
  c1 += c0 >>> 16
  c0 &= 0xffff
  c2 += Math.floor(c1 / 65536)
  c1 &= 0xffff
  c2 &= 0xffff
  state[0] = c0
  state[1] = c1
  state[2] = c2
  return c2 * 65536 + c1
}

// BitRandomSource.nextInt(bound) on a three-limb state
function nextIntState (state, bound) {
  if ((bound & (bound - 1)) === 0) return Math.floor(bound * ((stepState(state) / 2) | 0) / 2147483648)
  let sample, modulo
  do {
    sample = Math.floor(stepState(state) / 2)
    modulo = sample % bound
  } while (sample - modulo + (bound - 1) > 0x7fffffff)
  return modulo
}

const stateScratch = [0, 0, 0]
const reseedScratch = [0, 0, 0]

function pickFromState (options, from) {
  const len = options.length
  if (len === 1) return options[0]
  let total = 0
  for (let i = 0; i < len; i++) total += options[i].weight ?? 1
  let selection = nextIntState(from, total)
  for (let i = 0; i < len; i++) {
    const option = options[i]
    selection -= option.weight ?? 1
    if (selection < 0) return option
  }
  return options[len - 1]
}

// Allocation-free variant selector writing into caller-provided `out` array (returns count written)
function chooseVariantsInto (slots, multipart, x, y, z, out) {
  const count = slots.length
  let single = true
  for (let i = 0; i < count; i++) {
    if (slots[i].length !== 1) {
      single = false
      break
    }
  }
  if (single) {
    for (let i = 0; i < count; i++) out[i] = slots[i][0]
    return count
  }
  const state = seedState(x, y, z, stateScratch)
  if (!multipart) {
    for (let i = 0; i < count; i++) out[i] = pickFromState(slots[i], state)
    return count
  }
  // nextLong() = ((long)next(32) << 32) + next(32); as a seed only its low 48 bits count
  const high = stepState(state)
  const low = stepState(state) | 0
  const upper = high + (low < 0 ? -1 : 0)
  const seed0 = (low >>> 0) & 0xffff
  const seed1 = (low >>> 0) >>> 16
  const seed2 = upper & 0xffff
  for (let i = 0; i < count; i++) {
    reseedScratch[0] = seed0 ^ 0xe66d
    reseedScratch[1] = seed1 ^ 0xdeec
    reseedScratch[2] = seed2 ^ 0x0005
    out[i] = pickFromState(slots[i], reseedScratch)
  }
  return count
}

// chooseVariants without BigInt (the mesher's)
function chooseVariantsFast (slots, multipart, x, y, z) {
  const out = new Array(slots.length)
  chooseVariantsInto(slots, multipart, x, y, z, out)
  return out
}

// WeightedList.getRandomOrThrow: the option the draw falls in, by cumulative weight (a weight of 1
// where an option names none)
function pickWeighted (options, random) {
  if (options.length === 1) return options[0]
  let total = 0
  for (const option of options) total += option.weight ?? 1
  let selection = random.nextInt(total)
  for (const option of options) {
    selection -= option.weight ?? 1
    if (selection < 0) return option
  }
  return options[options.length - 1]
}

// The variants drawn for a block at a position. `slots` is a list of lists of options: one slot for a
// block state with plain variants, one per matching part for a multipart one (`multipart`: true).
function chooseVariants (slots, multipart, x, y, z) {
  if (slots.every((options) => options.length === 1)) return slots.map((options) => options[0])
  const random = javaRandom(positionSeed(x, y, z))
  if (!multipart) return slots.map((options) => pickWeighted(options, random))
  // MultiPartModel.collectParts: every part draws from the same re-seeded source
  const seed = random.nextLong()
  return slots.map((options) => {
    random.setSeed(seed)
    return pickWeighted(options, random)
  })
}

// Blocks whose model stands off the middle of the block (Blocks.java, offsetType): 'XZ' sideways only,
// 'XYZ' also sunk a little
const OFFSET_XZ = [
  'mangrove_propagule', 'tall_seagrass', 'dandelion', 'golden_dandelion', 'torchflower', 'poppy', 'blue_orchid', 'allium',
  'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy', 'cornflower', 'wither_rose',
  'lily_of_the_valley', 'sunflower', 'lilac', 'rose_bush', 'peony', 'tall_grass', 'large_fern', 'pitcher_plant',
  'bamboo_sapling', 'bamboo', 'warped_roots', 'nether_sprouts', 'crimson_roots', 'pointed_dripstone', 'hanging_roots',
  'open_eyeblossom', 'closed_eyeblossom'
]
const OFFSET_XYZ = ['short_grass', 'fern', 'short_dry_grass', 'tall_dry_grass', 'small_dripleaf']
const OFFSET_TYPES = Object.fromEntries([...OFFSET_XZ.map((name) => [name, 'XZ']), ...OFFSET_XYZ.map((name) => [name, 'XYZ'])])
// Block.getMaxHorizontalOffset and getMaxVerticalOffset where a block overrides the 0.25 and 0.2
const MAX_HORIZONTAL = { pointed_dripstone: 0.125 }
const MAX_VERTICAL = { small_dripleaf: 0.1 }

// How far a block's model is moved from its place, in blocks: [x, y, z], or null for a block that is
// not. The seed is the column's (y is left out), so a tall plant's halves move together.
function modelOffset (blockName, x, z) {
  const type = OFFSET_TYPES[blockName]
  if (!type) return null
  const low16 = seedProduct(x, 0, z)[1]
  const horizontal = MAX_HORIZONTAL[blockName] ?? 0.25
  const rawX = ((low16 & 15) / 15 - 0.5) * 0.5
  const rawZ = (((low16 >> 8) & 15) / 15 - 0.5) * 0.5
  const dx = rawX > horizontal ? horizontal : rawX < -horizontal ? -horizontal : rawX
  const dz = rawZ > horizontal ? horizontal : rawZ < -horizontal ? -horizontal : rawZ
  const dy = type === 'XYZ' ? (((low16 >> 4) & 15) / 15 - 1) * (MAX_VERTICAL[blockName] ?? 0.2) : 0
  return [dx, dy, dz]
}

module.exports = { positionSeed, javaRandom, pickWeighted, chooseVariants, chooseVariantsFast, chooseVariantsInto, modelOffset, OFFSET_TYPES }
