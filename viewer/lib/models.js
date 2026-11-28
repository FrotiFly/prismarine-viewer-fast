const { Vec3 } = require('vec3')
const { tintSource, swampGrassAt } = require('./biomes')
const { chooseVariantsFast, modelOffset } = require('./blockRandom')

const tints = require('minecraft-data')('1.16.2').tints

for (const key of Object.keys(tints)) {
  tints[key] = prepareTints(tints[key])
}

// A texture coordinate across a face (0 to 1) pulled a hair towards the middle. A face's corners lie
// exactly on the edge of its texture's cell of the atlas, and a fragment drawn exactly there would be
// read from the next cell (a line of another texture along the edge of a block); at most a six
// hundredth of a texel, which shows nowhere else.
const UV_INSET = 1e-4
function insetUv (across) {
  return 0.5 + (across - 0.5) * (1 - 2 * UV_INSET)
}

function prepareTints (tints) {
  const map = new Map()
  const defaultValue = tintToGl(tints.default)
  for (let { keys, color } of tints.data) {
    color = tintToGl(color)
    for (const key of keys) {
      map.set(`${key}`, color)
    }
  }
  return new Proxy(map, {
    get: (target, key) => {
      return target.has(key) ? target.get(key) : defaultValue
    }
  })
}

function tintToGl (tint) {
  const r = (tint >> 16) & 0xff
  const g = (tint >> 8) & 0xff
  const b = tint & 0xff
  return [r / 255, g / 255, b / 255]
}

const elemFaces = {
  up: {
    dir: [0, 1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0]
    ]
  },
  down: {
    dir: [0, -1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    // (the texture's first corner is at low x, high z, as the game's bottom faces have it)
    corners: [
      [1, 0, 1, 1, 0],
      [0, 0, 1, 0, 0],
      [1, 0, 0, 1, 1],
      [0, 0, 0, 0, 1]
    ]
  },
  east: {
    dir: [1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [1, 1, 1, 0, 0],
      [1, 0, 1, 0, 1],
      [1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1]
    ]
  },
  west: {
    dir: [-1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [0, 1, 0, 0, 0],
      [0, 0, 0, 0, 1],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 1, 1]
    ]
  },
  north: {
    dir: [0, 0, -1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [1, 1, 0, 0, 0],
      [0, 1, 0, 1, 0]
    ]
  },
  south: {
    dir: [0, 0, 1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0]
    ]
  }
}

// The fixed brightness of a face by the way it points (net.minecraft.world.level.CardinalLighting.DEFAULT,
// the overworld's): the top is full, the bottom half, north and south 0.8, west and east 0.6. The game
// lights terrain with this alone; there is no light direction.
function cardinalShade (dir) {
  const ax = Math.abs(dir[0])
  const ay = Math.abs(dir[1])
  const az = Math.abs(dir[2])
  if (ay >= ax && ay >= az) return dir[1] > 0 ? 1 : 0.5
  return az >= ax ? 0.8 : 0.6
}

// Blocks that hold water without a waterlogged property
const WATER_BLOCKS = new Set(['kelp', 'kelp_plant', 'seagrass', 'tall_seagrass', 'bubble_column'])

// The fluid in a block: { kind: 'water' | 'lava', level } (level 0 is a source, 1..7 flowing and ever
// shallower, 8 and above falling), or null. A waterlogged block holds a water source.
function fluidOf (block) {
  if (!block) return null
  if (block.name === 'water' || block.name === 'lava') return { kind: block.name, level: block.metadata }
  if (WATER_BLOCKS.has(block.name)) return { kind: 'water', level: 0 }
  if (block.fluidChecked === undefined) {
    const waterlogged = block.getProperties ? block.getProperties().waterlogged : undefined
    block.fluidChecked = waterlogged === true || waterlogged === 'true'
  }
  return block.fluidChecked ? { kind: 'water', level: 0 } : null
}

// FluidRenderer.getHeight: how high a fluid of a kind stands in a block. Full where the same fluid is
// above; where the block holds another fluid or none, 0 for a block that leaves room and -1 for a solid one.
function fluidHeight (world, pos, kind) {
  const block = world.getBlock(pos)
  const fluid = fluidOf(block)
  if (fluid && fluid.kind === kind) {
    const above = fluidOf(world.getBlock(pos.offset(0, 1, 0)))
    if (above && above.kind === kind) return 1
    // FlowingFluid.getOwnHeight: eighths of 8/9
    return (fluid.level === 0 || fluid.level >= 8 ? 8 : 8 - fluid.level) / 9
  }
  return block && block.boundingBox === 'block' ? -1 : 0
}

// FluidRenderer.calculateAverageHeight: the surface at a corner, from the block itself, the two
// neighbours at that corner and the one diagonally across it. Nearly full blocks weigh ten times.
function cornerHeight (world, kind, self, side1, side2, cornerPos) {
  if (side1 >= 1 || side2 >= 1) return 1
  let sum = 0
  let weight = 0
  const add = (height) => {
    if (height >= 0.8) {
      sum += height * 10
      weight += 10
    } else if (height >= 0) {
      sum += height
      weight += 1
    }
  }
  if (side1 > 0 || side2 > 0) {
    const corner = fluidHeight(world, cornerPos, kind)
    if (corner >= 1) return 1
    add(corner)
  }
  add(self)
  add(side1)
  add(side2)
  return sum / weight
}

// HalfTransparentBlock and LeavesBlock: full blocks one sees through
function isSeeThroughBlock (name) {
  return (name.includes('glass') && !name.endsWith('_pane')) || name === 'ice' || name === 'frosted_ice' || name === 'slime_block' || name === 'honey_block' || name.endsWith('_leaves')
}

// FlowingFluid.getOwnHeight: how high a fluid of a level stands by itself, in ninths (a source and a
// falling column eight, a flowing level one less each step)
function ownFluidHeight (fluid) {
  return (fluid.level === 0 || fluid.level >= 8 ? 8 : 8 - fluid.level) / 9
}

const HORIZONTAL = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]

// FlowingFluid.getFlow, as far as the surface's texture needs it: the horizontal direction a fluid
// runs in ([x, z], not normalised; [0, 0] for still), from how much lower it stands in each neighbour.
function fluidFlow (world, cursor, fluid) {
  const own = ownFluidHeight(fluid)
  let flowX = 0
  let flowZ = 0
  for (const [dx, , dz] of HORIZONTAL) {
    const at = cursor.offset(dx, 0, dz)
    const block = world.getBlock(at)
    const there = fluidOf(block)
    if (there && there.kind !== fluid.kind) continue
    let distance = 0
    if (!there) {
      // an empty neighbour that leaves room: the fluid runs down into the same fluid below it
      if (!(block && block.boundingBox === 'block')) {
        const below = fluidOf(world.getBlock(at.offset(0, -1, 0)))
        if (below && below.kind === fluid.kind) distance = own - (ownFluidHeight(below) - 8 / 9)
      }
    } else {
      distance = own - ownFluidHeight(there)
    }
    flowX += dx * distance
    flowZ += dz * distance
  }
  return [flowX, flowZ]
}

// A block's fluid, as net.minecraft.client.renderer.block.FluidRenderer.tesselate draws it: no face
// towards the same fluid or a full opaque block; the surface sloped by the corner heights and drawn a
// thousandth low, with the still texture, or the flowing one turned the way the fluid runs; the sides a
// thousandth in, with the middle of the flowing texture, or towards glass, ice and leaves the water
// overlay and no back; the tint (water's, by biome) under the face's shade. `textures`: the fluid's
// model, { particle (the still texture), flow, overlay } as atlas tiles.
function renderLiquid (world, cursor, textures, fluid, biome, attr) {
  const kind = fluid.kind
  const still = textures.particle
  const flowing = textures.flow ?? still
  const self = fluidHeight(world, cursor, kind)
  let heights // [north-west, north-east, south-west, south-east]
  if (self >= 1) {
    heights = [1, 1, 1, 1]
  } else {
    const north = fluidHeight(world, cursor.offset(0, 0, -1), kind)
    const south = fluidHeight(world, cursor.offset(0, 0, 1), kind)
    const west = fluidHeight(world, cursor.offset(-1, 0, 0), kind)
    const east = fluidHeight(world, cursor.offset(1, 0, 0), kind)
    heights = [
      cornerHeight(world, kind, self, north, west, cursor.offset(-1, 0, -1)),
      cornerHeight(world, kind, self, north, east, cursor.offset(1, 0, -1)),
      cornerHeight(world, kind, self, south, west, cursor.offset(-1, 0, 1)),
      cornerHeight(world, kind, self, south, east, cursor.offset(1, 0, 1))
    ]
  }
  const [heightNorthWest, heightNorthEast, heightSouthWest, heightSouthEast] = heights
  const base = kind === 'water' ? (world.biomeColors?.[biome]?.water ?? tints.water[biome]) : [1, 1, 1]
  const x = (cursor.x & 15) - 8
  const y = (cursor.y & 15) - 8
  const z = (cursor.z & 15) - 8
  const flag = kind === 'water' ? TRANSLUCENT_FLAG : 0
  // FluidRenderer.getLightCoords: the brighter of a space and the one above it
  const lightOf = (at) => {
    const own = lightAt(world, at)
    const above = lightAt(world, at.offset(0, 1, 0))
    return [Math.max(own[0], above[0]), Math.max(own[1], above[1])]
  }
  // whether a face shows: not towards the same fluid, nor against a full opaque block (the surface only
  // when the fluid reaches it); null for a neighbour that is not loaded
  const neighbourOf = (dir, height) => {
    const neighbor = world.getBlock(cursor.offset(...dir))
    if (!neighbor) return null
    const beyond = fluidOf(neighbor)
    if (beyond && beyond.kind === kind) return null
    if (neighbor.isCube && !neighbor.transparent && (dir[1] !== 1 || height >= 1)) return null
    if (neighbor.position.y < (world.minY ?? 0)) return null
    return neighbor
  }
  // One face: four corners [x, y, z, u, v] in the game's order (counter-clockwise seen from its front)
  const addFace = (corners, dir, shade, light, texture, back) => {
    attr.t_single.push(!back)
    attr.t_blend.push(kind === 'water')
    // (the mesh's quads are two triangles over corners 0 1 2 and 2 1 3)
    for (const corner of [corners[0], corners[1], corners[3], corners[2]]) {
      attr.t_positions.push(corner[0], corner[1], corner[2])
      attr.t_normals.push(...dir)
      attr.t_uvs.push(corner[3], corner[4])
      attr.t_animations.push(texture.frames || 1, texture.frametime || 1, texture.framestep || 0)
      attr.t_colors.push(base[0] * shade, base[1] * shade, base[2] * shade)
      attr.t_lights.push(light[0] + flag, light[1])
    }
  }
  // TextureAtlasSprite.getU and getV: a place across a tile, held a hair inside it (see insetUv)
  const uOf = (texture, across) => texture.u + insetUv(across) * texture.su
  const vOf = (texture, across) => texture.v + insetUv(across) * texture.sv

  const up = neighbourOf([0, 1, 0], Math.min(heightNorthWest, heightSouthWest, heightSouthEast, heightNorthEast))
  if (up) {
    const [nw, sw, se, ne] = [heightNorthWest - 0.001, heightSouthWest - 0.001, heightSouthEast - 0.001, heightNorthEast - 0.001]
    const [flowX, flowZ] = fluidFlow(world, cursor, fluid)
    let texture = still
    let uv
    if (flowX === 0 && flowZ === 0) {
      uv = [[uOf(still, 0), vOf(still, 0)], [uOf(still, 0), vOf(still, 1)], [uOf(still, 1), vOf(still, 1)], [uOf(still, 1), vOf(still, 0)]]
    } else {
      texture = flowing
      const angle = Math.atan2(flowZ, flowX) - Math.PI / 2
      const s = Math.sin(angle) * 0.25
      const c = Math.cos(angle) * 0.25
      uv = [
        [uOf(flowing, 0.5 + (-c - s)), vOf(flowing, 0.5 + (-c + s))],
        [uOf(flowing, 0.5 + (-c + s)), vOf(flowing, 0.5 + (c + s))],
        [uOf(flowing, 0.5 + (c + s)), vOf(flowing, 0.5 + (c - s))],
        [uOf(flowing, 0.5 + (c - s)), vOf(flowing, 0.5 + (-c - s))]
      ]
    }
    // FluidState.shouldRenderBackwardUpFace: the surface has an underside where, above it or beside
    // that, there is neither the fluid nor a full opaque block
    let underside = false
    for (let ox = -1; ox <= 1 && !underside; ox++) {
      for (let oz = -1; oz <= 1 && !underside; oz++) {
        const above = world.getBlock(cursor.offset(ox, 1, oz))
        const there = fluidOf(above)
        if (!(there && there.kind === kind) && !(above && above.isCube && !above.transparent)) underside = true
      }
    }
    addFace([[x, y + nw, z, ...uv[0]], [x, y + sw, z + 1, ...uv[1]], [x + 1, y + se, z + 1, ...uv[2]], [x + 1, y + ne, z, ...uv[3]]],
      [0, 1, 0], cardinalShade([0, 1, 0]), lightOf(cursor), texture, underside)
  }

  const down = neighbourOf([0, -1, 0], 8 / 9)
  const bottom = down ? 0.001 : 0
  if (down) {
    addFace([
      [x, y + bottom, z, uOf(still, 0), vOf(still, 0)], [x + 1, y + bottom, z, uOf(still, 1), vOf(still, 0)],
      [x + 1, y + bottom, z + 1, uOf(still, 1), vOf(still, 1)], [x, y + bottom, z + 1, uOf(still, 0), vOf(still, 1)]
    ], [0, -1, 0], cardinalShade([0, -1, 0]), lightOf(cursor.offset(0, -1, 0)), still, false)
  }

  const sides = [
    { dir: [0, 0, -1], h0: heightNorthWest, h1: heightNorthEast, x0: x, x1: x + 1, z0: z + 0.001, z1: z + 0.001 },
    { dir: [0, 0, 1], h0: heightSouthEast, h1: heightSouthWest, x0: x + 1, x1: x, z0: z + 1 - 0.001, z1: z + 1 - 0.001 },
    { dir: [-1, 0, 0], h0: heightSouthWest, h1: heightNorthWest, x0: x + 0.001, x1: x + 0.001, z0: z + 1, z1: z },
    { dir: [1, 0, 0], h0: heightNorthEast, h1: heightSouthEast, x0: x + 1 - 0.001, x1: x + 1 - 0.001, z0: z, z1: z + 1 }
  ]
  const sideLight = lightOf(cursor)
  for (const { dir, h0, h1, x0, x1, z0, z1 } of sides) {
    const neighbor = neighbourOf(dir, Math.max(h0, h1))
    if (!neighbor) continue
    // HalfTransparentBlock and LeavesBlock: the overlay, seen from outside only
    const overlay = textures.overlay && isSeeThroughBlock(neighbor.name)
    const texture = overlay ? textures.overlay : flowing
    const u0 = uOf(texture, 0)
    const u1 = uOf(texture, 0.5)
    const v1 = vOf(texture, 0.5)
    addFace([
      [x0, y + h0, z0, u0, vOf(texture, (1 - h0) * 0.5)], [x1, y + h1, z1, u1, vOf(texture, (1 - h1) * 0.5)],
      [x1, y + bottom, z1, u1, v1], [x0, y + bottom, z0, u0, v1]
    ], dir, cardinalShade(dir), sideLight, texture, !overlay)
  }
}

function vecadd3 (a, b) {
  if (!b) return a
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function vecsub3 (a, b) {
  if (!b) return a
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

function matmul3 (matrix, vector) {
  if (!matrix) return vector
  return [
    matrix[0][0] * vector[0] + matrix[0][1] * vector[1] + matrix[0][2] * vector[2],
    matrix[1][0] * vector[0] + matrix[1][1] * vector[1] + matrix[1][2] * vector[2],
    matrix[2][0] * vector[0] + matrix[2][1] * vector[1] + matrix[2][2] * vector[2]
  ]
}

function matmulmat3 (a, b) {
  const te = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]

  const a11 = a[0][0]; const a12 = a[1][0]; const a13 = a[2][0]
  const a21 = a[0][1]; const a22 = a[1][1]; const a23 = a[2][1]
  const a31 = a[0][2]; const a32 = a[1][2]; const a33 = a[2][2]

  const b11 = b[0][0]; const b12 = b[1][0]; const b13 = b[2][0]
  const b21 = b[0][1]; const b22 = b[1][1]; const b23 = b[2][1]
  const b31 = b[0][2]; const b32 = b[1][2]; const b33 = b[2][2]

  te[0][0] = a11 * b11 + a12 * b21 + a13 * b31
  te[1][0] = a11 * b12 + a12 * b22 + a13 * b32
  te[2][0] = a11 * b13 + a12 * b23 + a13 * b33

  te[0][1] = a21 * b11 + a22 * b21 + a23 * b31
  te[1][1] = a21 * b12 + a22 * b22 + a23 * b32
  te[2][1] = a21 * b13 + a22 * b23 + a23 * b33

  te[0][2] = a31 * b11 + a32 * b21 + a33 * b31
  te[1][2] = a31 * b12 + a32 * b22 + a33 * b32
  te[2][2] = a31 * b13 + a32 * b23 + a33 * b33

  return te
}

function buildRotationMatrix (axis, degree) {
  const radians = degree / 180 * Math.PI
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)

  const axis0 = { x: 0, y: 1, z: 2 }[axis]
  const axis1 = (axis0 + 1) % 3
  const axis2 = (axis0 + 2) % 3

  const matrix = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ]

  matrix[axis0][axis0] = 1
  matrix[axis1][axis1] = cos
  matrix[axis1][axis2] = -sin
  matrix[axis2][axis1] = +sin
  matrix[axis2][axis2] = cos

  return matrix
}

// A rotation with "rescale": true, as CuboidRotation.computeTransform makes it: the element is first
// stretched along each of its own axes by one over the largest component of where the rotation takes
// that axis, so that turned it reaches the block's sides again (a plant's cross, turned 45 degrees,
// spans the block's diagonal: stretched by the square root of two).
function rescaleRotation (matrix) {
  const scale = [0, 1, 2].map(axis => 1 / Math.max(Math.abs(matrix[0][axis]), Math.abs(matrix[1][axis]), Math.abs(matrix[2][axis])))
  return matrix.map(row => row.map((value, axis) => value * scale[axis]))
}

// The light a face shows is the light of the space it faces: [block, sky], each 0..1.
// Outside loaded chunks there is no data: assume open sky, as the game does past the world's edge.
function lightAt (world, pos) {
  const light = world.getLight ? world.getLight(pos) : null
  if (!light) return [0, 1]
  return [light.block / 15, light.sky / 15]
}

// Give every vertex added since the last call the same light (used for liquids and as a safety net).
// `flag`: TRANSLUCENT_FLAG for vertices of a blended texture.
function padLights (lights, positions, light, flag = 0) {
  while (lights.length / 2 < positions.length / 3) lights.push(light[0] + flag, light[1])
}

// How a vertex says that its texture is blended and not cut out: its block light (0..1) plus this
const TRANSLUCENT_FLAG = 2

// Whether a texture has partly transparent pixels, which is what makes the game draw a face blended
// (ChunkSectionLayer.byTransparency: a sprite with translucent pixels goes to the translucent layer, one
// with only fully transparent pixels to the cutout layer). world.textureAlpha is a grid over the atlas,
// one cell per 16x16 pixels, from the renderer; without it nothing is blended but liquids.
function isTranslucentTexture (world, texture) {
  const grid = world.textureAlpha
  if (!grid || !texture) return false
  if (texture.translucent === undefined) {
    const column = Math.min(grid.columns - 1, Math.max(0, Math.floor((texture.bu ?? texture.u) * grid.columns)))
    const row = Math.min(grid.rows - 1, Math.max(0, Math.floor((texture.bv ?? texture.v) * grid.rows)))
    texture.translucent = grid.cells[row * grid.columns + column] === 1
  }
  return texture.translucent
}

// Whether a block darkens the corners around it (BlockBehaviour.getShadeBrightness is 0.2 rather than 1):
// one whose collision shape is the whole block, but for glass and its kind (TransparentBlock, the barrier,
// the light block), and mud and soul sand, which do although theirs is lower.
function occludes (block) {
  if (!block) return false
  if (block.occludes === undefined) {
    const name = block.name
    if ((name.includes('glass') && !name.endsWith('_pane')) || name === 'barrier' || name === 'light' || name === 'structure_void' || name.endsWith('copper_grate')) block.occludes = false
    else block.occludes = block.isCube || name === 'mud' || name === 'soul_sand'
  }
  return block.occludes
}

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]

// Whether every neighbour of a position is a full opaque block (or the position is at the world's floor)
function isEnclosed (world, cursor) {
  for (const side of SIDES) {
    const neighbor = world.getBlock(cursor.offset(side[0], side[1], side[2]))
    if (!neighbor || neighbor.transparent || !neighbor.isCube) return false
  }
  return true
}

// offset: how far the model stands off its place ([x, y, z] in blocks; plants, see blockRandom.js)
const NO_OFFSET = [0, 0, 0]

// The four spaces beside a face that its smooth lighting looks at, by the way the face points
// (BlockModelLighter.AdjacencyInfo.corners): the first two lie opposite each other, as do the last two.
const SMOOTH_SIDES = {
  down: [[-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1]],
  up: [[1, 0, 0], [-1, 0, 0], [0, 0, -1], [0, 0, 1]],
  north: [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0]],
  south: [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0]],
  west: [[0, 1, 0], [0, -1, 0], [0, 0, -1], [0, 0, 1]],
  east: [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]]
}

function worldFace (dir) {
  const ax = Math.abs(dir[0])
  const ay = Math.abs(dir[1])
  const az = Math.abs(dir[2])
  if (ay >= ax && ay >= az) return dir[1] > 0 ? 'up' : 'down'
  if (az >= ax) return dir[2] > 0 ? 'south' : 'north'
  return dir[0] > 0 ? 'east' : 'west'
}

// Smooth lighting of a face, as BlockModelLighter.prepareQuadAmbientOcclusion works it out: for each of
// the face's four corners (towards sides 0 and 2, 0 and 3, 1 and 2, 1 and 3) a brightness and a light
// [shade, block light, sky light], each the mean of four spaces: the two beside the face at that
// corner, the one diagonally between them, and the one in the middle. A space holding a block whose
// collision shape is the whole block has brightness 0.2, any other 1. The diagonal space is not looked
// at when the two beside it are closed further out (the game then takes the first side's values, also
// for the corners the first side is not at). A space without light takes the middle's.
// Returns { sides, corners }.
function smoothCorners (world, cursor, dir, faceCubic, centreLight, centreShade) {
  const sides = SMOOTH_SIDES[worldFace(dir)]
  const base = faceCubic ? cursor.offset(Math.round(dir[0]), Math.round(dir[1]), Math.round(dir[2])) : cursor
  const out = [Math.round(dir[0]), Math.round(dir[1]), Math.round(dir[2])]
  const shade = []
  const light = []
  const open = []
  for (let i = 0; i < 4; i++) {
    const at = base.offset(sides[i][0], sides[i][1], sides[i][2])
    shade.push(occludes(world.getBlock(at)) ? 0.2 : 1)
    light.push(lightAt(world, at))
    // "translucent": the space one further out lets one see or lets light through
    const beyond = world.getBlock(at.offset(out[0], out[1], out[2]))
    open.push(!(beyond && beyond.isCube && !beyond.transparent))
  }
  // LightCoordsUtil.smoothBlend: a space with no light takes the middle's, when the middle has more
  // than a glimmer (above level 2 of block or sky light)
  const fill = centreLight[0] > 2 / 15 || centreLight[1] > 2 / 15
  const corner = (a, b) => {
    let diagonalShade = shade[0]
    let diagonalLight = light[0]
    if (open[b] || open[a]) {
      const at = base.offset(sides[a][0] + sides[b][0], sides[a][1] + sides[b][1], sides[a][2] + sides[b][2])
      diagonalShade = occludes(world.getBlock(at)) ? 0.2 : 1
      diagonalLight = lightAt(world, at)
    }
    const blend = (i) => (centreLight[i] +
      ((fill && light[a][i] === 0) ? centreLight[i] : light[a][i]) +
      ((fill && light[b][i] === 0) ? centreLight[i] : light[b][i]) +
      ((fill && diagonalLight[i] === 0) ? centreLight[i] : diagonalLight[i])) / 4
    return [(shade[b] + shade[a] + diagonalShade + centreShade) / 4, blend(0), blend(1)]
  }
  return { sides, corners: [corner(0, 2), corner(0, 3), corner(1, 2), corner(1, 3)] }
}

// Whether an element's face lies in the outer side of the block it points to (before any turn)
function onBlockSide (element, face) {
  switch (face) {
    case 'up': return element.to[1] >= 16
    case 'down': return element.from[1] <= 0
    case 'north': return element.from[2] <= 0
    case 'south': return element.to[2] >= 16
    case 'west': return element.from[0] <= 0
    default: return element.to[0] >= 16
  }
}

// The whole tile a face's texture is cut from, in atlas coordinates: { u, v, su, sv }. A face's texture
// is the part of the tile its "uv" names (modelsBuilder.js), with the tile's centre kept in bu, bv.
function tileRect (eFace, element, face) {
  const from = element.from
  const to = element.to
  // the uv a face has when the model gives none: its place on the block's side
  const uv = eFace.uv ?? {
    north: [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]],
    east: [from[2], 16 - to[1], to[2], 16 - from[1]],
    south: [from[0], 16 - to[1], to[0], 16 - from[1]],
    west: [from[2], 16 - to[1], to[2], 16 - from[1]],
    up: [from[0], from[2], to[0], to[2]],
    down: [from[0], 16 - to[2], to[0], 16 - from[2]]
  }[face]
  const texture = eFace.texture
  const du = uv[2] - uv[0]
  const dv = uv[3] - uv[1]
  if (du === 0 || dv === 0 || texture.bu === undefined) return null
  const su = Math.abs(texture.su * 16 / du)
  const sv = Math.abs(texture.sv * 16 / dv)
  return { u: texture.bu - su / 2, v: texture.bv - sv / 2, su, sv }
}

// Where a vertex of a turned, uv-locked face is on its texture, in sixteenths: its place on the side of
// the block the face now points to (the game re-derives the texture coordinates of such a face from the
// turn, FaceBakery with BlockModelRotation; for faces textured by their position, as stairs, slabs,
// fences and walls are, that is this). `dir` is the turned normal, `vertex` the turned position.
function lockedFaceUv (dir, vertex) {
  const [x, y, z] = vertex
  if (dir[1] > 0.5) return [x, z]
  if (dir[1] < -0.5) return [x, 16 - z]
  if (dir[2] < -0.5) return [16 - x, 16 - y]
  if (dir[2] > 0.5) return [x, 16 - y]
  if (dir[0] < -0.5) return [z, 16 - y]
  return [16 - z, 16 - y]
}

function renderElement (world, cursor, element, doAO, attr, globalMatrix, globalShift, block, biome, offset, uvlock) {
  const cullIfIdentical = block.name.indexOf('glass') >= 0

  for (const face in element.faces) {
    const eFace = element.faces[face]
    const { corners } = elemFaces[face]
    const dir = matmul3(globalMatrix, elemFaces[face].dir)

    if (eFace.cullface) {
      const neighbor = world.getBlock(cursor.plus(new Vec3(...dir)))
      if (!neighbor) continue
      if (cullIfIdentical && neighbor.type === block.type) continue
      if (!neighbor.transparent && neighbor.isCube) continue
      if (neighbor.position.y < (world.minY ?? 0)) continue
    }

    const minx = element.from[0]
    const miny = element.from[1]
    const minz = element.from[2]
    const maxx = element.to[0]
    const maxy = element.to[1]
    const maxz = element.to[2]

    const u = eFace.texture.u
    const v = eFace.texture.v
    const su = eFace.texture.su
    const sv = eFace.texture.sv

    // 2 for a face whose texture has partly transparent pixels (it is blended), 0 for any other (it is
    // cut out at half alpha); carried on the block light, see worldrenderer.js
    const translucent = isTranslucentTexture(world, eFace.texture) ? TRANSLUCENT_FLAG : 0
    // "uvlock": the texture keeps to the world's axes however the model is turned (stairs, fences, walls)
    const tile = (uvlock && globalMatrix) ? tileRect(eFace, element, face) : null

    const ndx = Math.floor(attr.positions.length / 3)
    // BlockModelLighter: a quad of an element with "shade": false is as bright as a top face
    const shade = element.shade === false ? 1 : cardinalShade(dir)
    // BlockModelLighter.prepareQuadShape: a face is "cubic" when it lies in the block's outer side, or
    // the block's collision shape is the whole block. A cubic face is lit, and shaded at its corners,
    // from the space it looks into; any other (a path's or a slab's top, a fence's sides) from the
    // spaces around the block itself.
    const faceCubic = block.isCube || (!element.rotation && onBlockSide(element, face))
    const ahead = cursor.plus(new Vec3(...dir))
    let flatLight = lightAt(world, faceCubic ? ahead : cursor)
    if (!doAO) {
      // LevelRenderer.getLightCoords, as BlockModelLighter.prepareQuadFlat calls it with the block's own
      // state: a block that renders emissive (magma) is fully lit, and one that gives off light shows
      // at least its own light, whatever the space it faces has
      if (block.name === 'magma_block') flatLight = [1, 1]
      else if (block.emitLight > 0) flatLight = [Math.max(flatLight[0], block.emitLight / 15), flatLight[1]]
    }
    // with smooth lighting the middle of the face takes the light ahead of it also when the face is
    // inset, unless a solid block is there
    let faceLight = flatLight
    if (doAO && !faceCubic) {
      const next = world.getBlock(ahead)
      if (!(next && next.isCube && !next.transparent)) faceLight = lightAt(world, ahead)
    }
    // BlockModelLighter: the middle's shade is that of the space a cubic face looks into (dark when
    // that is a whole block itself: a leaf block's face against the next leaf block), else the block's own
    const ownShade = occludes(faceCubic ? world.getBlock(ahead) : block) ? 0.2 : 1

    let tint = [1, 1, 1]
    if (eFace.tintindex !== undefined) {
      const biomeColors = world.biomeColors?.[biome]
      if (block.name === 'redstone_wire') {
        if (eFace.tintindex === 0) tint = tints.redstone[`${block.getProperties().power}`]
      } else if (biomeColors) {
        // with the game's biome data: what BlockColors registers for the block (most blocks have one
        // tinted layer; petals and wildflowers tint their second), from the biome's own colours
        const layer = (block.name === 'pink_petals' || block.name === 'wildflowers') ? 1 : 0
        const source = eFace.tintindex === layer ? tintSource(block.name, block.getProperties()) : null
        if (Array.isArray(source)) tint = source
        else if (source === 'grass' && biomeColors.swampGrass) tint = swampGrassAt(cursor.x, cursor.z)
        else if (source) tint = biomeColors[source]
      } else if (eFace.tintindex === 0) {
        // without it: the tints of older game data, by biome name
        if (block.name === 'birch_leaves' ||
          block.name === 'spruce_leaves' ||
          block.name === 'lily_pad') {
          tint = tints.constant[block.name]
        } else if (block.name.includes('leaves') || block.name === 'vine') {
          tint = tints.foliage[biome]
        } else {
          tint = tints.grass[biome]
        }
      }
    }

    // UV rotation
    const r = eFace.rotation || 0
    const uvcs = Math.cos(r * Math.PI / 180)
    const uvsn = -Math.sin(r * Math.PI / 180)

    let localMatrix = null
    let localShift = null

    if (element.rotation) {
      localMatrix = buildRotationMatrix(
        element.rotation.axis,
        element.rotation.angle
      )
      if (element.rotation.rescale) localMatrix = rescaleRotation(localMatrix)

      localShift = vecsub3(
        element.rotation.origin,
        matmul3(
          localMatrix,
          element.rotation.origin
        )
      )
    }

    const smooth = doAO ? smoothCorners(world, cursor, dir, faceCubic, faceLight, ownShade) : null
    for (const pos of corners) {
      let vertex = [
        (pos[0] ? maxx : minx),
        (pos[1] ? maxy : miny),
        (pos[2] ? maxz : minz)
      ]

      vertex = vecadd3(matmul3(localMatrix, vertex), localShift)
      vertex = vecadd3(matmul3(globalMatrix, vertex), globalShift)
      const lockedUv = tile ? lockedFaceUv(dir, vertex) : null
      // (in blocks from the block's corner; a plant's offset moves what is drawn, not how it is lit)
      vertex = vertex.map(v => v / 16)
      const shift = offset ?? NO_OFFSET

      attr.positions.push(
        vertex[0] + shift[0] + (cursor.x & 15) - 8,
        vertex[1] + shift[1] + (cursor.y & 15) - 8,
        vertex[2] + shift[2] + (cursor.z & 15) - 8
      )

      attr.normals.push(...dir)

      if (lockedUv) {
        attr.uvs.push(tile.u + insetUv(lockedUv[0] / 16) * tile.su, tile.v + insetUv(lockedUv[1] / 16) * tile.sv)
      } else {
        const baseu = (pos[3] - 0.5) * uvcs - (pos[4] - 0.5) * uvsn + 0.5
        const basev = (pos[3] - 0.5) * uvsn + (pos[4] - 0.5) * uvcs + 0.5
        attr.uvs.push(insetUv(baseu) * su + u, insetUv(basev) * sv + v)
      }
      attr.animations.push(eFace.texture.frames || 1, eFace.texture.frametime || 1, eFace.texture.framestep || 0)

      let light = 1
      let vertexLight = flatLight
      if (smooth) {
        // where the vertex is on the face, 0..1 towards the first and the third side: at a corner of a
        // face that covers the block's side, between corners on a smaller one (the game weighs the four
        // corner values by the vertex's place, BlockModelLighter's "non-cubic weight")
        const wa = Math.min(1, Math.max(0, (vertex[0] - 0.5) * smooth.sides[0][0] + (vertex[1] - 0.5) * smooth.sides[0][1] + (vertex[2] - 0.5) * smooth.sides[0][2] + 0.5))
        const wb = Math.min(1, Math.max(0, (vertex[0] - 0.5) * smooth.sides[2][0] + (vertex[1] - 0.5) * smooth.sides[2][1] + (vertex[2] - 0.5) * smooth.sides[2][2] + 0.5))
        const c = smooth.corners
        const w = [wa * wb, wa * (1 - wb), (1 - wa) * wb, (1 - wa) * (1 - wb)]
        light = c[0][0] * w[0] + c[1][0] * w[1] + c[2][0] * w[2] + c[3][0] * w[3]
        vertexLight = [
          c[0][1] * w[0] + c[1][1] * w[1] + c[2][1] * w[2] + c[3][1] * w[3],
          c[0][2] * w[0] + c[1][2] * w[1] + c[2][2] * w[2] + c[3][2] * w[3]
        ]
      }

      attr.colors.push(tint[0] * light * shade, tint[1] * light * shade, tint[2] * light * shade)
      attr.lights.push(vertexLight[0] + translucent, vertexLight[1])
    }

    // blended faces are drawn after everything else (see worldrenderer.js)
    const indices = translucent ? attr.blendIndices : attr.indices
    // The game splits a quad along the diagonal from its first corner to its third and never the other
    // way (which is what gives its smooth lighting its lopsided look in corners). In the corner order
    // used here that is the 0-3 diagonal on west and east faces and the 1-2 diagonal on the others.
    if (face === 'west' || face === 'east') {
      indices.push(
        ndx, ndx + 3, ndx + 2,
        ndx, ndx + 1, ndx + 3
      )
    } else {
      indices.push(
        ndx, ndx + 1, ndx + 2,
        ndx + 2, ndx + 1, ndx + 3
      )
    }
  }
}

// The textures water is drawn with (its model's: particle is the still one; flow and overlay where the
// prepared states have them), from the block states
function waterTexture (blocksStates) {
  const state = blocksStates.water
  const variant = state && state.variants && Object.values(state.variants)[0]
  const model = variant && (variant instanceof Array ? variant[0] : variant).model
  return model && model.textures && model.textures.particle ? model.textures : undefined
}

function getSectionGeometry (sx, sy, sz, world, blocksStates) {
  const attr = {
    sx: sx + 8,
    sy: sy + 8,
    sz: sz + 8,
    positions: [],
    normals: [],
    colors: [],
    lights: [],
    uvs: [],
    animations: [],
    t_lights: [],
    t_positions: [],
    t_normals: [],
    t_colors: [],
    t_uvs: [],
    t_animations: [],
    t_single: [],
    t_blend: [],
    blendIndices: [],
    indices: []
  }

  const cursor = new Vec3(0, 0, 0)
  for (cursor.y = sy; cursor.y < sy + 16; cursor.y++) {
    for (cursor.z = sz; cursor.z < sz + 16; cursor.z++) {
      for (cursor.x = sx; cursor.x < sx + 16; cursor.x++) {
        const block = world.getBlock(cursor)
        const biome = block.biome.name
        if (block.variant === undefined) {
          block.variant = getModelVariants(block, blocksStates)
        }
        if (block.variant.slots.length === 0) continue
        // A block shut in by full opaque blocks on every side shows nothing
        if (block.isCube && isEnclosed(world, cursor)) continue
        const offset = modelOffset(block.name, cursor.x, cursor.z)

        for (const variant of chooseVariantsFast(block.variant.slots, block.variant.multipart, cursor.x, cursor.y, cursor.z)) {
          if (!variant || !variant.model) continue

          if (block.name === 'water' || block.name === 'lava') {
            renderLiquid(world, cursor, variant.model.textures, fluidOf(block), biome, attr)
          } else {
            let globalMatrix = null
            let globalShift = null

            for (const axis of ['x', 'y', 'z']) {
              if (axis in variant) {
                if (!globalMatrix) globalMatrix = buildRotationMatrix(axis, -variant[axis])
                else globalMatrix = matmulmat3(globalMatrix, buildRotationMatrix(axis, -variant[axis]))
              }
            }

            if (globalMatrix) {
              globalShift = [8, 8, 8]
              globalShift = vecsub3(globalShift, matmul3(globalMatrix, globalShift))
            }

            // ModelBlockRenderer: smooth lighting is for models that ask for it, when the option is on, and
            // never for a block that gives off light
            const smooth = variant.model.ao && world.smoothLighting !== false && !(block.emitLight > 0)
            for (const element of variant.model.elements) {
              renderElement(world, cursor, element, smooth, attr, globalMatrix, globalShift, block, biome, offset, variant.uvlock === true)
            }
          }
        }
        // A waterlogged block, and kelp and the like, hold water as well as themselves
        if (block.name !== 'water' && block.name !== 'lava') {
          const held = fluidOf(block)
          const water = held && waterTexture(blocksStates)
          if (water) renderLiquid(world, cursor, water, held, biome, attr)
        }
        // Liquids (and anything else that did not light its own vertices) take the brighter of the
        // block's own space and the one above it, which is what lights a liquid's surface
        if (attr.lights.length / 2 < attr.positions.length / 3 || attr.t_lights.length / 2 < attr.t_positions.length / 3) {
          const own = lightAt(world, cursor)
          const above = lightAt(world, cursor.offset(0, 1, 0))
          const light = [Math.max(own[0], above[0]), Math.max(own[1], above[1])]
          padLights(attr.lights, attr.positions, light)
          // water is blended; lava is not
          padLights(attr.t_lights, attr.t_positions, light, fluidOf(block)?.kind === 'lava' ? 0 : TRANSLUCENT_FLAG)
        }
      }
    }
  }

  let ndx = attr.positions.length / 3
  for (let i = 0; i < attr.t_positions.length / 12; i++) {
    const indices = attr.t_blend[i] ? attr.blendIndices : attr.indices
    indices.push(
      ndx, ndx + 1, ndx + 2,
      ndx + 2, ndx + 1, ndx + 3
    )
    if (!attr.t_single[i]) {
      // back face
      indices.push(
        ndx, ndx + 2, ndx + 1,
        ndx + 2, ndx + 3, ndx + 1
      )
    }
    ndx += 4
  }
  delete attr.t_single
  delete attr.t_blend
  // the opaque faces first, then the blended ones: opaqueCount says where the second group starts
  attr.opaqueCount = attr.indices.length
  attr.indices = attr.indices.concat(attr.blendIndices)
  delete attr.blendIndices

  attr.positions.push(...attr.t_positions)
  attr.normals.push(...attr.t_normals)
  attr.colors.push(...attr.t_colors)
  attr.lights.push(...attr.t_lights)
  attr.uvs.push(...attr.t_uvs)
  attr.animations.push(...attr.t_animations)

  delete attr.t_positions
  delete attr.t_normals
  delete attr.t_colors
  delete attr.t_lights
  delete attr.t_uvs
  delete attr.t_animations

  attr.positions = new Float32Array(attr.positions)
  attr.normals = new Float32Array(attr.normals)
  attr.colors = new Float32Array(attr.colors)
  attr.lights = new Float32Array(attr.lights)
  attr.uvs = new Float32Array(attr.uvs)
  attr.animations = new Float32Array(attr.animations)

  return attr
}

function parseProperties (properties) {
  if (typeof properties === 'object') { return properties }

  const json = {}
  for (const prop of properties.split(',')) {
    const [key, value] = prop.split('=')
    json[key] = value
  }
  return json
}

function matchProperties (block, properties) {
  if (!properties) { return true }

  properties = parseProperties(properties)
  const blockProps = block.getProperties()
  if (properties.OR) {
    return properties.OR.some((or) => matchProperties(block, or))
  }
  for (const prop in blockProps) {
    if (typeof properties[prop] === 'string' && !properties[prop].split('|').some((value) => value === blockProps[prop] + '')) {
      return false
    }
  }
  return true
}

// The models a block state may be drawn with: { slots, multipart }. A slot is a list of weighted
// options of which the game draws one, chosen by the block's position (blockRandom.js); a state with
// plain variants has one slot, a multipart state one per part that applies.
function getModelVariants (block, blockStates) {
  // the air blocks render nothing. Enumerate them - a substring/suffix test also matches e.g. "*_stairs".
  if (block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air') return { slots: [], multipart: false }
  const state = blockStates[block.name] ?? blockStates.missing_texture
  if (!state) return { slots: [], multipart: false }
  const options = (apply) => (apply instanceof Array ? apply : [apply])
  if (state.variants) {
    for (const [properties, variant] of Object.entries(state.variants)) {
      if (!matchProperties(block, properties)) continue
      return { slots: [options(variant)], multipart: false }
    }
  }
  if (state.multipart) {
    const parts = state.multipart.filter(multipart => matchProperties(block, multipart.when))
    return { slots: parts.map((part) => options(part.apply)), multipart: true }
  }

  return { slots: [], multipart: false }
}

module.exports = { getSectionGeometry, cardinalShade, rescaleRotation, insetUv, fluidFlow, ownFluidHeight, elemFaces }
