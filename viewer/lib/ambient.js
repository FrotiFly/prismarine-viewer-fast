// The particles blocks give off on their own (ClientLevel.animateTick: each tick, 667 blocks at random within 16
// of the player and 667 within 32 have Block.animateTick and FluidState.animateTick called): torches' flames and
// smoke, fire's smoke, lit furnaces and candles, lava's sparks, end rods, nether portals. Worked out where the
// world is (the mesher's workers), as [kind, x, y, z, xd, yd, zd, data?] for ParticleEngine.addParticle.

const { modelOffset } = require('./blockRandom')

const random = {
  nextInt: (bound) => Math.floor(Math.random() * bound),
  nextFloat: () => Math.random(),
  nextDouble: () => Math.random(),
  nextGaussian () {
    let u = 0
    while (u === 0) u = Math.random()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random())
  }
}

// Direction steps by name
const STEP = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] }
const OPPOSITE = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' }

// The flame a torch burns with (TorchBlock's flameParticle)
const FLAMES = { torch: 'flame', soul_torch: 'soul_fire_flame', copper_torch: 'copper_fire_flame' }

// DustParticleOptions.REDSTONE: red, at full size
const REDSTONE = { color: 0xff0000, scale: 1 }

// CandleBlock.PARTICLE_OFFSETS by the number of candles, in sixteenths
const CANDLE_OFFSETS = {
  1: [[8, 8, 8]],
  2: [[6, 7, 8], [10, 8, 7]],
  3: [[8, 5, 10], [6, 7, 8], [9, 8, 7]],
  4: [[7, 5, 9], [10, 7, 9], [6, 7, 6], [9, 8, 6]]
}

// What fire burns (FireBlock.canBurn: what has a chance to catch), roughly by name
const BURNS = /(planks|_log|_wood|_stem|_hyphae|leaves|wool|carpet|bookshelf|hay_block|_fence|_stairs|_slab|scaffolding|vine|tnt|target|beehive|bee_nest|lectern|composter|dried_kelp_block|coal_block|short_grass|tall_grass|fern|dead_bush|bamboo)/
const burns = (block) => !!block && BURNS.test(block.name) && !/^(crimson|warped)_/.test(block.name)

const lit = (props) => props.lit === true || props.lit === 'true'

// The blocks that fall and dust off their bottoms (FallingBlock's, and BrushableBlock's, the suspicious ones)
const FALLS = /^(sand|red_sand|gravel|suspicious_sand|suspicious_gravel|.*_concrete_powder|anvil|chipped_anvil|damaged_anvil|dragon_egg)$/

// How often leaves let one fall (the chance a tick each is picked) and which (LeavesBlock's leafParticleChance,
// TintedParticleLeavesBlock or UntintedParticleLeavesBlock): tinted by the leaves' own colour where none is given
const LEAF_FALLS = {
  cherry_leaves: [0.1, 'cherry_leaves'],
  pale_oak_leaves: [0.02, 'pale_oak_leaves'],
  azalea_leaves: [0.01, 'tinted_leaves', [0x70 / 255, 0x92 / 255, 0x2d / 255]],
  flowering_azalea_leaves: [0.01, 'tinted_leaves', [0x70 / 255, 0x92 / 255, 0x2d / 255]]
}

/**
 * The particles one block gives off this tick (its animateTick, and its fluid's). `blockAt(x, y, z)`: { name,
 * props, full (a whole-block collision box), air } or null; `add(kind, x, y, z, xd, yd, zd, data)`.
 */
function animateBlock (blockAt, x, y, z, add, { tintAt = () => null, known, brightnessAt = () => 0, thundering = false, gameTime = 0, topAt = () => null } = {}) {
  const block = known ?? blockAt(x, y, z)
  if (!block) return
  const { name, props } = block
  if (/_leaves$/.test(name)) {
    // LeavesBlock.makeFallingLeavesParticles: a leaf now and then, where nothing whole is under
    const [chance, kind, colour] = LEAF_FALLS[name] ?? [0.01, 'tinted_leaves']
    if (!(random.nextFloat() < chance) || blockAt(x, y - 1, z)?.full) return
    const data = kind === 'tinted_leaves' ? colour ?? tintAt(x, y, z) ?? [1, 1, 1] : undefined
    add(kind, x + random.nextDouble(), y - 0.05, z + random.nextDouble(), 0, 0, 0, data)
  } else if (FLAMES[name]) {
    // TorchBlock
    add('smoke', x + 0.5, y + 0.7, z + 0.5, 0, 0, 0)
    add(FLAMES[name], x + 0.5, y + 0.7, z + 0.5, 0, 0, 0)
  } else if (/^(|soul_|copper_)wall_torch$/.test(name)) {
    // WallTorchBlock: out from the wall it is on
    const out = STEP[OPPOSITE[props.facing]] ?? [0, 0, 0]
    const flame = FLAMES[name.replace('wall_', '')]
    add('smoke', x + 0.5 + 0.27 * out[0], y + 0.7 + 0.22, z + 0.5 + 0.27 * out[2], 0, 0, 0)
    add(flame, x + 0.5 + 0.27 * out[0], y + 0.7 + 0.22, z + 0.5 + 0.27 * out[2], 0, 0, 0)
  } else if (name === 'redstone_torch' || name === 'redstone_wall_torch') {
    if (!lit(props)) return
    const out = name === 'redstone_wall_torch' ? STEP[OPPOSITE[props.facing]] ?? [0, 0, 0] : [0, 0, 0]
    const up = name === 'redstone_wall_torch' ? 0.22 : 0
    add('dust',
      x + 0.5 + (random.nextDouble() - 0.5) * 0.2 + 0.27 * out[0],
      y + 0.7 + (random.nextDouble() - 0.5) * 0.2 + up,
      z + 0.5 + (random.nextDouble() - 0.5) * 0.2 + 0.27 * out[2], 0, 0, 0, REDSTONE)
  } else if (name === 'fire' || name === 'soul_fire') {
    animateFire(blockAt, x, y, z, add)
  } else if (name === 'campfire') {
    // CampfireBlock: a spark now and then from a lit one (not from a soul campfire)
    if (lit(props) && random.nextInt(5) === 0) add('lava', x + 0.5, y + 0.5, z + 0.5, random.nextFloat() / 2, 5e-5, random.nextFloat() / 2)
  } else if (name === 'furnace' || name === 'blast_furnace') {
    if (!lit(props)) return
    // FurnaceBlock, BlastFurnaceBlock: from the front, low down
    const step = STEP[props.facing] ?? [0, 0, 1]
    const ss = random.nextDouble() * 0.6 - 0.3
    const dx = step[0] !== 0 ? step[0] * 0.52 : ss
    const dy = random.nextDouble() * (name === 'furnace' ? 6 : 9) / 16
    const dz = step[2] !== 0 ? step[2] * 0.52 : ss
    add('smoke', x + 0.5 + dx, y + dy, z + 0.5 + dz, 0, 0, 0)
    if (name === 'furnace') add('flame', x + 0.5 + dx, y + dy, z + 0.5 + dz, 0, 0, 0)
  } else if (name === 'smoker') {
    if (lit(props)) add('smoke', x + 0.5, y + 1.1, z + 0.5, 0, 0, 0)
  } else if (/candle$/.test(name) || /candle_cake$/.test(name)) {
    if (!lit(props)) return
    // AbstractCandleBlock: a small flame at each wick, now and then smoke
    const offsets = /cake$/.test(name) ? [[8, 16, 8]] : CANDLE_OFFSETS[props.candles] ?? CANDLE_OFFSETS[1]
    for (const [ox, oy, oz] of offsets) {
      const at = [x + ox / 16, y + oy / 16, z + oz / 16]
      if (random.nextFloat() < 0.3) add('smoke', ...at, 0, 0, 0)
      add('small_flame', ...at, 0, 0, 0)
    }
  } else if (FALLS.test(name)) {
    // FallingBlock.animateTick: dust now and then off the bottom of one with nothing under it to hold it
    if (random.nextInt(16) === 0) {
      const below = blockAt(x, y - 1, z)
      if (below && (below.air || below.fluid || /^(fire|soul_fire)$/.test(below.name))) add('falling_dust', x + random.nextDouble(), y - 0.05, z + random.nextDouble(), 0, 0, 0, block.state)
    }
  } else if (name === 'firefly_bush') {
    // FireflyBushBlock: fireflies about it where it is dark enough (LevelReader.getMaxLocalRawBrightness)
    if (brightnessAt(x, y, z) <= 13 && random.nextDouble() <= 0.7) add('firefly', x + random.nextDouble() * 10 - 5, y + random.nextDouble() * 5, z + random.nextDouble() * 10 - 5, 0, 0, 0)
  } else if (name === 'lightning_rod' || /^(|exposed_|weathered_|oxidized_|waxed_|waxed_exposed_|waxed_weathered_|waxed_oxidized_)lightning_rod$/.test(name)) {
    // LightningRodBlock: in a storm, the topmost of its column sparks along its length now and then, more as the
    // world's age comes round to 200 (ParticleUtils.spawnParticlesAlongAxis)
    if (!thundering || !(random.nextInt(200) <= gameTime % 200) || topAt(x, z) !== y + 1) return
    const axis = props.facing === 'east' || props.facing === 'west' ? 0 : props.facing === 'north' || props.facing === 'south' ? 2 : 1
    const between = () => random.nextDouble() * 2 - 1
    for (let i = 0; i < 1 + random.nextInt(2); i++) {
      const at = [0, 1, 2].map((a) => (a === 1 ? y : a === 0 ? x : z) + 0.5 + between() * (a === axis ? 0.5 : 0.125))
      const speed = [0, 1, 2].map((a) => a === axis ? between() : 0)
      add('electric_spark', ...at, ...speed)
    }
  } else if (name === 'end_gateway') {
    // EndGatewayBlock: a mote for each face open (TheEndGatewayBlockEntity.getParticleAmount: not against a whole
    // block nor another gateway), drawn in across it
    const open = Object.values(STEP).filter((step) => {
      const next = blockAt(x + step[0], y + step[1], z + step[2])
      return !(next?.full || next?.name === 'end_gateway')
    }).length
    for (let i = 0; i < open; i++) {
      let [px, py, pz] = [x + random.nextDouble(), y + random.nextDouble(), z + random.nextDouble()]
      let [xa, ya, za] = [(random.nextDouble() - 0.5) * 0.5, (random.nextDouble() - 0.5) * 0.5, (random.nextDouble() - 0.5) * 0.5]
      const flip = random.nextInt(2) * 2 - 1
      if (random.nextInt(2) === 1) {
        pz = z + 0.5 + 0.25 * flip
        za = random.nextFloat() * 2 * flip
      } else {
        px = x + 0.5 + 0.25 * flip
        xa = random.nextFloat() * 2 * flip
      }
      add('portal', px, py, pz, xa, ya, za)
    }
  } else if (name === 'end_portal') {
    add('smoke', x + random.nextDouble(), y + 0.8, z + random.nextDouble(), 0, 0, 0)
  } else if (name === 'bubble_column') {
    // BubbleColumnBlock: always shown
    const always = { overrideLimiter: true, alwaysShow: true }
    if (props.drag === true || props.drag === 'true') add('current_down', x + 0.5, y + 0.8, z, 0, 0, 0, always)
    else {
      add('bubble_column_up', x + 0.5, y, z + 0.5, 0, 0.04, 0, always)
      add('bubble_column_up', x + random.nextFloat(), y + random.nextFloat(), z + random.nextFloat(), 0, 0.04, 0, always)
    }
  } else if (name === 'repeater') {
    if (!(props.powered === true || props.powered === 'true')) return
    const step = STEP[props.facing] ?? [0, 0, 0]
    const offset = (random.nextInt(2) === 1 ? Number(props.delay ?? 1) * 2 - 1 : -5) / 16
    add('dust', x + 0.5 + (random.nextDouble() - 0.5) * 0.2 + offset * step[0], y + 0.4 + (random.nextDouble() - 0.5) * 0.2, z + 0.5 + (random.nextDouble() - 0.5) * 0.2 + offset * step[2], 0, 0, 0, REDSTONE)
  } else if (name === 'sculk_sensor' || name === 'calibrated_sculk_sensor') {
    // SculkSensorBlock: active, dust off its sides turning from sculk's cyan to red
    if (props.sculk_sensor_phase !== 'active') return
    const side = ['north', 'south', 'west', 'east', 'up', 'down'][random.nextInt(6)]
    if (side === 'up' || side === 'down') return
    const step = STEP[side]
    const along = (axis) => step[axis] === 0 ? 0.5 - random.nextDouble() : step[axis] * 0.6
    add('dust_color_transition', x + 0.5 + along(0), y + 0.25, z + 0.5 + along(2), 0, random.nextFloat() * 0.04, 0, { fromColor: 0x39d6e0, toColor: 0xff0000, scale: 1 })
  } else if (name === 'dried_ghast') {
    // DriedGhastBlock: steam off it dry, happiness wet
    if (random.nextInt(6) !== 0) return
    if (props.waterlogged === true || props.waterlogged === 'true') add('happy_villager', x + 0.5 + (random.nextFloat() * 2 - 1) / 3, y + 0.9, z + 0.5 + (random.nextFloat() * 2 - 1) / 3, 0, random.nextFloat(), 0)
    else add('white_smoke', x + 0.5, y + 0.5, z + 0.5, 0, 0.02, 0)
  } else if (name === 'lever') {
    // LeverBlock: on, now and then a small red mote by its handle
    if (!(props.powered === true || props.powered === 'true') || !(random.nextFloat() < 0.25)) return
    const back = STEP[OPPOSITE[props.facing]] ?? [0, 0, 0]
    const connected = props.face === 'ceiling' ? STEP.down : props.face === 'floor' ? STEP.up : STEP[props.facing] ?? [0, 0, 0]
    const away = connected.map((v) => -v)
    add('dust', x + 0.5 + 0.1 * back[0] + 0.2 * away[0], y + 0.5 + 0.1 * back[1] + 0.2 * away[1], z + 0.5 + 0.1 * back[2] + 0.2 * away[2], 0, 0, 0, { color: 0xff0000, scale: 0.5 })
  } else if (name === 'wither_rose') {
    // (WitherRoseBlock: from the middle of its shape, which is set off as its model is)
    const [ox, , oz] = modelOffset(name, x, z) ?? [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      if (random.nextInt(2) === 1) add('smoke', x + 0.5 + ox + random.nextDouble() / 5, y + (0.5 - random.nextDouble()), z + 0.5 + oz + random.nextDouble() / 5, 0, 0, 0)
    }
  } else if (name === 'beehive' || name === 'bee_nest') {
    // BeehiveBlock: full of honey, now and then a drip under it where there is room
    if (Number(props.honey_level ?? 0) < 5 || random.nextFloat() < 0.3) return
    const below = blockAt(x, y - 1, z)
    if (!below || below.fluid || (below.full && (below.shapes ?? []).length > 0)) return
    add('dripping_honey', x + random.nextDouble(), y - 0.05, z + random.nextDouble(), 0, 0, 0)
  } else if (name === 'pointed_dripstone') {
    animateDripstone(blockAt, x, y, z, props, add)
  } else if (name === 'brewing_stand') {
    add('smoke', x + 0.4 + random.nextFloat() * 0.2, y + 0.7 + random.nextFloat() * 0.3, z + 0.4 + random.nextFloat() * 0.2, 0, 0, 0)
  } else if (name === 'ender_chest') {
    // EnderChestBlock: three motes drawn into it from the sides
    for (let i = 0; i < 3; i++) {
      const flipX = random.nextInt(2) * 2 - 1
      const flipZ = random.nextInt(2) * 2 - 1
      add('portal', x + 0.5 + 0.25 * flipX, y + random.nextFloat(), z + 0.5 + 0.25 * flipZ, random.nextFloat() * flipX, (random.nextFloat() - 0.5) * 0.125, random.nextFloat() * flipZ)
    }
  } else if (name === 'enchanting_table') {
    // EnchantingTableBlock: glyphs from each bookshelf two away with nothing between, one time in sixteen
    for (const [ox, oy, oz] of BOOKSHELF_OFFSETS) {
      if (random.nextInt(16) !== 0) continue
      if (blockAt(x + ox, y + oy, z + oz)?.name !== 'bookshelf') continue
      const between = blockAt(x + Math.trunc(ox / 2), y + oy, z + Math.trunc(oz / 2))
      if (!between || !(between.air || (!between.full && (between.shapes ?? []).length === 0))) continue
      add('enchant', x + 0.5, y + 2, z + 0.5, ox + random.nextFloat() - 0.5, oy - random.nextFloat() - 1, oz + random.nextFloat() - 0.5)
    }
  } else if (name === 'spore_blossom') {
    // SporeBlossomBlock: a spore falling from it, and fourteen in the air about it, down to ten blocks below
    add('falling_spore_blossom', x + random.nextDouble(), y + 0.7, z + random.nextDouble(), 0, 0, 0)
    for (let i = 0; i < 14; i++) {
      const px = x + random.nextInt(21) - 10
      const py = y - random.nextInt(10)
      const pz = z + random.nextInt(21) - 10
      if (!blockAt(px, py, pz)?.full) add('spore_blossom_air', px + random.nextDouble(), py + random.nextDouble(), pz + random.nextDouble(), 0, 0, 0)
    }
  } else if (name === 'crying_obsidian' || name === 'wet_sponge') {
    animateWeeping(blockAt, x, y, z, add, name === 'crying_obsidian')
  } else if (name === 'respawn_anchor') {
    if (Number(props.charges ?? 0) !== 0) add('reverse_portal', x + 0.5 + (0.5 - random.nextDouble()), y + 1, z + 0.5 + (0.5 - random.nextDouble()), 0, random.nextFloat() * 0.04, 0)
  } else if (name === 'redstone_ore' || name === 'deepslate_redstone_ore') {
    // RedStoneOreBlock: lit, red dust on every face open to the air
    if (!lit(props)) return
    for (const step of Object.values(STEP)) {
      if (blockAt(x + step[0], y + step[1], z + step[2])?.full) continue
      const at = (axis) => step[axis] !== 0 ? 0.5 + 0.5625 * step[axis] : random.nextFloat()
      add('dust', x + at(0), y + at(1), z + at(2), 0, 0, 0, REDSTONE)
    }
  } else if (name === 'redstone_wire') {
    animateWire(props, x, y, z, add)
  } else if (name === 'mycelium') {
    if (random.nextInt(10) === 0) add('mycelium', x + random.nextDouble(), y + 1.1, z + random.nextDouble(), 0, 0, 0)
  } else if (name === 'end_rod') {
    // EndRodBlock: one time in five, along the rod
    const step = STEP[props.facing] ?? [0, 1, 0]
    const px = x + 0.55 - random.nextFloat() * 0.1
    const py = y + 0.55 - random.nextFloat() * 0.1
    const pz = z + 0.55 - random.nextFloat() * 0.1
    const r = 0.4 - (random.nextFloat() + random.nextFloat()) * 0.4
    if (random.nextInt(5) === 0) add('end_rod', px + step[0] * r, py + step[1] * r, pz + step[2] * r, random.nextGaussian() * 0.005, random.nextGaussian() * 0.005, random.nextGaussian() * 0.005)
  } else if (name === 'nether_portal') {
    // NetherPortalBlock: four motes drawn in towards its middle
    const alongX = blockAt(x - 1, y, z)?.name === 'nether_portal' || blockAt(x + 1, y, z)?.name === 'nether_portal'
    for (let i = 0; i < 4; i++) {
      let px = x + random.nextDouble()
      const py = y + random.nextDouble()
      let pz = z + random.nextDouble()
      let xa = (random.nextFloat() - 0.5) * 0.5
      const ya = (random.nextFloat() - 0.5) * 0.5
      let za = (random.nextFloat() - 0.5) * 0.5
      const flip = random.nextInt(2) * 2 - 1
      if (!alongX) {
        px = x + 0.5 + 0.25 * flip
        xa = random.nextFloat() * 2 * flip
      } else {
        pz = z + 0.5 + 0.25 * flip
        za = random.nextFloat() * 2 * flip
      }
      add('portal', px, py, pz, xa, ya, za)
    }
  }
}

// What the fluid in a block does (FluidState.animateTick, and ClientLevel.doAnimateTick's drips): lava throws
// sparks under open air, and either drips through the block under it where that lets it
function animateFluid (blockAt, x, y, z, block, add) {
  const fluid = block.name === 'water' || block.name === 'bubble_column' || block.props.waterlogged === true || block.props.waterlogged === 'true' ? 'water' : block.name === 'lava' ? 'lava' : null
  if (!fluid) return
  if (fluid === 'lava') {
    // LavaFluid: a spark one time in a hundred
    const above = blockAt(x, y + 1, z)
    if (above?.air && random.nextInt(100) === 0) add('lava', x + random.nextDouble(), y + 1, z + random.nextDouble(), 0, 0, 0)
  }
  // (WaterFluid: specks in still or falling water, one time in ten)
  if (fluid === 'water') {
    const level = Number(block.name === 'water' ? block.props.level ?? 0 : 0)
    if ((level === 0 || level >= 8) && random.nextInt(10) === 0) add('underwater', x + random.nextDouble(), y + random.nextDouble(), z + random.nextDouble(), 0, 0, 0)
  }
  if (random.nextInt(10) !== 0) return
  // (ClientLevel.trySpawnDripParticles: a whole-height block that lets it through, not glass, with room under it)
  const kind = fluid === 'water' ? 'dripping_water' : 'dripping_lava'
  const below = blockAt(x, y - 1, z)
  if (!below || below.fluid || below.air) return
  const shapes = below.shapes ?? []
  const top = Math.max(0, ...shapes.map((box) => box[4]))
  if (top < 1 || /glass$/.test(below.name) || below.name === 'barrier') return
  const bottom = Math.min(...shapes.map((box) => box[1]))
  const across = (axis) => [Math.min(...shapes.map((box) => box[axis])), Math.max(...shapes.map((box) => box[axis + 3]))]
  const [x1, x2] = across(0)
  const [z1, z2] = across(2)
  const place = (height) => add(kind, x + x1 + (x2 - x1) * random.nextDouble(), height, z + z1 + (z2 - z1) * random.nextDouble(), 0, 0, 0)
  if (bottom > 0) {
    place(y - 1 + bottom - 0.05)
    return
  }
  const under = blockAt(x, y - 2, z)
  const underTop = Math.max(0, ...(under?.shapes ?? []).map((box) => box[4]))
  if (under && underTop < 1 && !under.fluid) place(y - 1 - 0.05)
}

// PointedDripstoneBlock.animateTick: the tip of a stalactite drips now and then what is above the block it hangs
// from (mud: water): water or lava often, nothing (the dimension's default, water here) seldom
function animateDripstone (blockAt, x, y, z, props, add) {
  const waterlogged = props.waterlogged === true || props.waterlogged === 'true'
  if (props.vertical_direction !== 'down' || props.thickness !== 'tip' || waterlogged) return
  const chance = random.nextFloat()
  if (chance > 0.12) return
  let root = y + 1
  for (let i = 0; i < 11 && blockAt(x, root, z)?.name === 'pointed_dripstone'; i++) root++
  if (blockAt(x, root, z)?.name === 'pointed_dripstone') return
  const above = blockAt(x, root + 1, z)
  const fluid = above?.name === 'mud' ? 'water' : above?.name === 'lava' ? 'lava' : above?.fluid ? 'water' : null
  if (!(chance < 0.02 || fluid)) return
  const [ox, , oz] = modelOffset('pointed_dripstone', x, z) ?? [0, 0, 0]
  add(fluid === 'lava' ? 'dripping_dripstone_lava' : 'dripping_dripstone_water', x + 0.5 + ox, y + 5 / 16 - 1 / 16, z + 0.5 + oz, 0, 0, 0)
}

// EnchantingTableBlock.BOOKSHELF_OFFSETS: the ring two away, on its level and the one above
const BOOKSHELF_OFFSETS = []
for (let oy = 0; oy <= 1; oy++) for (let ox = -2; ox <= 2; ox++) for (let oz = -2; oz <= 2; oz++) if (Math.abs(ox) === 2 || Math.abs(oz) === 2) BOOKSHELF_OFFSETS.push([ox, oy, oz])

// CryingObsidianBlock and WetSpongeBlock: a drop now and then out of a side not covered (a tear, one time in five;
// water, every time)
function animateWeeping (blockAt, x, y, z, add, tears) {
  if (tears && random.nextInt(5) !== 0) return
  const name = ['down', 'up', 'north', 'south', 'west', 'east'][random.nextInt(6)]
  if (name === 'up') return
  const step = STEP[name]
  if (blockAt(x + step[0], y + step[1], z + step[2])?.full) return
  if (tears) {
    const at = (axis) => step[axis] === 0 ? random.nextDouble() : 0.5 + step[axis] * 0.6
    add('dripping_obsidian_tear', x + at(0), y + at(1), z + at(2), 0, 0, 0)
    return
  }
  let [px, py, pz] = [x, y, z]
  if (name === 'down') {
    py -= 0.05
    px += random.nextDouble()
    pz += random.nextDouble()
  } else {
    py += random.nextDouble() * 0.8
    if (step[0] !== 0) {
      pz += random.nextDouble()
      px += name === 'east' ? 1 : 0.05
    } else {
      px += random.nextDouble()
      pz += name === 'south' ? 1 : 0.05
    }
  }
  add('dripping_water', px, py, pz, 0, 0, 0)
}

// RedStoneWireBlock.COLORS: its colour by its power
const WIRE_COLOURS = Array.from({ length: 16 }, (_, i) => {
  const power = i / 15
  const r = power * 0.6 + (power > 0 ? 0.4 : 0.3)
  const g = Math.min(1, Math.max(0, power * power * 0.7 - 0.5))
  const b = Math.min(1, Math.max(0, power * power * 0.6 - 0.7))
  // (ARGB.colorFromFloat: each channel's 255ths, cut)
  return (Math.floor(r * 255) << 16) | (Math.floor(g * 255) << 8) | Math.floor(b * 255)
})

// RedStoneWireBlock.animateTick: powered, dust along each side it runs to, of its colour
function animateWire (props, x, y, z, add) {
  const power = Number(props.power ?? 0)
  if (power === 0) return
  const line = (side, along, from, to) => {
    const span = to - from
    if (random.nextFloat() >= 0.2 * span) return
    const at = from + span * random.nextFloat()
    add('dust', x + 0.5 + 0.4375 * side[0] + at * along[0], y + 0.5 + 0.4375 * side[1] + at * along[1], z + 0.5 + 0.4375 * side[2] + at * along[2], 0, 0, 0, { color: WIRE_COLOURS[power], scale: 1 })
  }
  for (const horizontal of ['north', 'south', 'west', 'east']) {
    const connection = props[horizontal]
    if (connection === 'up') {
      line(STEP[horizontal], STEP.up, -0.5, 0.5)
      line(STEP.down, STEP[horizontal], 0, 0.5)
    } else if (connection === 'side') {
      line(STEP.down, STEP[horizontal], 0, 0.5)
    } else {
      line(STEP.down, STEP[horizontal], 0, 0.3)
    }
  }
}

// BaseFireBlock.animateTick: on what holds it up or burns, smoke over its upper half; on a wall, smoke on the
// sides where something burns
function animateFire (blockAt, x, y, z, add) {
  const below = blockAt(x, y - 1, z)
  if (!burns(below) && !below?.full) {
    const sides = [
      [blockAt(x - 1, y, z), () => [x + random.nextDouble() * 0.1, y + random.nextDouble(), z + random.nextDouble()]],
      [blockAt(x + 1, y, z), () => [x + 1 - random.nextDouble() * 0.1, y + random.nextDouble(), z + random.nextDouble()]],
      [blockAt(x, y, z - 1), () => [x + random.nextDouble(), y + random.nextDouble(), z + random.nextDouble() * 0.1]],
      [blockAt(x, y, z + 1), () => [x + random.nextDouble(), y + random.nextDouble(), z + 1 - random.nextDouble() * 0.1]],
      [blockAt(x, y + 1, z), () => [x + random.nextDouble(), y + 1 - random.nextDouble() * 0.1, z + random.nextDouble()]]
    ]
    for (const [side, place] of sides) {
      if (!burns(side)) continue
      for (let i = 0; i < 2; i++) add('large_smoke', ...place(), 0, 0, 0)
    }
    return
  }
  for (let i = 0; i < 3; i++) add('large_smoke', x + random.nextDouble(), y + random.nextDouble() * 0.5 + 0.5, z + random.nextDouble(), 0, 0, 0)
}

/**
 * A tick's particles around a place (ClientLevel.animateTick, for the player's block: `at`), for `ticks` ticks:
 * [[kind, x, y, z, xd, yd, zd, data?], ...]. `blockAt` as for animateBlock.
 */
function animateAround (blockAt, at, ticks = 1, { tintAt, biomeParticlesAt = () => null, brightnessAt, thundering, gameTime = 0, topAt } = {}) {
  const found = []
  const add = (kind, x, y, z, xd, yd, zd, data) => found.push(data === undefined ? [kind, x, y, z, xd, yd, zd] : [kind, x, y, z, xd, yd, zd, data])
  const [cx, cy, cz] = at.map(Math.floor)
  for (let tick = 0; tick < ticks; tick++) {
    for (let i = 0; i < 667; i++) {
      for (const r of [16, 32]) {
        const [x, y, z] = [cx + random.nextInt(r) - random.nextInt(r), cy + random.nextInt(r) - random.nextInt(r), cz + random.nextInt(r) - random.nextInt(r)]
        const block = blockAt(x, y, z)
        if (!block) continue
        animateBlock(blockAt, x, y, z, add, { tintAt, known: block, brightnessAt, thundering, gameTime: gameTime + tick, topAt })
        animateFluid(blockAt, x, y, z, block, add)
        // (the biome's own, where the block is not a whole one: ash, spores)
        if (!block.full) {
          for (const [kind, chance] of biomeParticlesAt(x, y, z) ?? []) {
            if (random.nextFloat() <= chance) add(kind, x + random.nextDouble(), y + random.nextDouble(), z + random.nextDouble(), 0, 0, 0)
          }
        }
      }
    }
  }
  return found
}

/**
 * A lit campfire's smoke and the smoke off what cooks on it, each tick (CampfireBlockEntity.particleTick,
 * CampfireBlock.makeParticles): its smoke is shown however far off and whatever the Particles option.
 * `cooking`: which of its four slots hold something; `facing`: the way it faces.
 */
function campfireTick ({ x, y, z }, { signal = false, facing = 'north', cooking = [] } = {}, add) {
  if (random.nextFloat() < 0.11) {
    for (let i = 0; i < random.nextInt(2) + 2; i++) {
      const side = () => random.nextDouble() / 3 * (random.nextInt(2) === 1 ? 1 : -1)
      add(signal ? 'campfire_signal_smoke' : 'campfire_cosy_smoke', x + 0.5 + side(), y + random.nextDouble() + random.nextDouble(), z + 0.5 + side(), 0, 0.07, 0, { overrideLimiter: true, alwaysShow: true })
    }
  }
  const HORIZONTAL = ['south', 'west', 'north', 'east']
  const first = Math.max(0, HORIZONTAL.indexOf(facing))
  cooking.forEach((holds, slot) => {
    if (!holds || !(random.nextFloat() < 0.2)) return
    const direction = HORIZONTAL[(slot + first) % 4]
    const clockwise = HORIZONTAL[(slot + first + 1) % 4]
    const step = STEP[direction]
    const turn = STEP[clockwise]
    const px = x + 0.5 - step[0] * 0.3125 + turn[0] * 0.3125
    const pz = z + 0.5 - step[2] * 0.3125 + turn[2] * 0.3125
    for (let i = 0; i < 4; i++) add('smoke', px, y + 0.5, pz, 0, 5e-4, 0, {})
  })
}

module.exports = { animateBlock, animateFluid, animateAround, campfireTick, CANDLE_OFFSETS }
