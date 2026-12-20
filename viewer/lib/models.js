const { tintSource, swampGrassAt } = require('./biomes')
const { chooseVariantsFast, modelOffset } = require('./blockRandom')

// (the file itself: minecraft-data('1.16.2') would read and index everything else of that version)
const tints = Object.fromEntries(Object.entries(require('minecraft-data/minecraft-data/data/pc/1.16.2/tints.json'))
  .map(([key, value]) => [key, prepareTints(value)]))

const { elemFaces, insetUv } = require('./faces')
const { openSides } = require('./visibility')
const { SectionView, index, STEP_X, STEP_Y, STEP_Z, SOLID, OCCLUDES } = require('./sectionView')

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

// The fixed brightness of a face by the way it points (net.minecraft.world.level.CardinalLighting), by the
// dimension's `cardinal_light`: in the overworld and the end the top is full, the bottom half, north and
// south 0.8, west and east 0.6; in the nether top and bottom are 0.9. The game lights terrain with this
// alone; there is no light direction.
const CARDINAL = {
  default: { down: 0.5, up: 1, z: 0.8, x: 0.6 },
  nether: { down: 0.9, up: 0.9, z: 0.8, x: 0.6 }
}

function cardinalShade (dir, lighting = CARDINAL.default) {
  const ax = Math.abs(dir[0])
  const ay = Math.abs(dir[1])
  const az = Math.abs(dir[2])
  if (ay >= ax && ay >= az) return dir[1] > 0 ? lighting.up : lighting.down
  return az >= ax ? lighting.z : lighting.x
}

// The shades of the world's dimension (World.cardinalLight, the dimension type's cardinal_light)
function cardinalLightingOf (world) {
  return CARDINAL[world?.cardinalLight] ?? CARDINAL.default
}

// Blocks that hold water without a waterlogged property
const WATER_BLOCKS = new Set(['kelp', 'kelp_plant', 'seagrass', 'tall_seagrass', 'bubble_column'])

// The fluid in a block: { kind: 'water' | 'lava', level } (level 0 is a source, 1..7 flowing and ever
// shallower, 8 and above falling), or null. A waterlogged block holds a water source.
function fluidOf (block) {
  if (!block) return null
  if (block.fluid === undefined) block.fluid = findFluid(block)
  return block.fluid
}

function findFluid (block) {
  if (block.name === 'water' || block.name === 'lava') return { kind: block.name, level: block.metadata }
  if (WATER_BLOCKS.has(block.name)) return { kind: 'water', level: 0 }
  const properties = block.getProperties ? block.getProperties() : {}
  return properties.waterlogged === true || properties.waterlogged === 'true' ? { kind: 'water', level: 0 } : null
}

const isKind = (block, kind) => {
  const fluid = fluidOf(block)
  return fluid !== null && fluid.kind === kind
}

// FluidRenderer.getHeight: how high a fluid of a kind stands in a block. Full where the same fluid is
// above; where the block holds another fluid or none, 0 for a block that leaves room and -1 for a solid one.
function fluidHeight (view, at, kind) {
  const block = view.blocks[at]
  if (isKind(block, kind)) return isKind(view.blocks[at + STEP_Y], kind) ? 1 : ownFluidHeight(fluidOf(block))
  return block && block.boundingBox === 'block' ? -1 : 0
}

// FluidRenderer.calculateAverageHeight: the surface at a corner, from the block itself, the two
// neighbours at that corner and the one diagonally across it. Nearly full blocks weigh ten times.
function cornerHeight (view, kind, self, side1, side2, cornerAt) {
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
    const corner = fluidHeight(view, cornerAt, kind)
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

const HORIZONTAL = [[0, -1], [0, 1], [-1, 0], [1, 0]]

// FlowingFluid.getFlow, as far as the surface's texture needs it: the horizontal direction a fluid
// runs in ([x, z], not normalised; [0, 0] for still), from how much lower it stands in each neighbour.
// `at`: the block's place in the view (sectionView.js).
function fluidFlow (view, at, fluid) {
  const own = ownFluidHeight(fluid)
  let flowX = 0
  let flowZ = 0
  for (const [dx, dz] of HORIZONTAL) {
    const beside = at + dx * STEP_X + dz * STEP_Z
    const block = view.blocks[beside]
    const there = fluidOf(block)
    if (there && there.kind !== fluid.kind) continue
    let distance = 0
    if (!there) {
      // an empty neighbour that leaves room: the fluid runs down into the same fluid below it
      if (!(block && block.boundingBox === 'block')) {
        const below = fluidOf(view.blocks[beside - STEP_Y])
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
function renderLiquid (world, view, at, bx, by, bz, textures, fluid, waterTint, out) {
  const lighting = cardinalLightingOf(world)
  const kind = fluid.kind
  const { blocks, flags } = view
  const still = textures.particle
  const flowing = textures.flow ?? still
  const self = fluidHeight(view, at, kind)
  let heightNorthWest = 1
  let heightNorthEast = 1
  let heightSouthWest = 1
  let heightSouthEast = 1
  if (self < 1) {
    const north = fluidHeight(view, at - STEP_Z, kind)
    const south = fluidHeight(view, at + STEP_Z, kind)
    const west = fluidHeight(view, at - STEP_X, kind)
    const east = fluidHeight(view, at + STEP_X, kind)
    heightNorthWest = cornerHeight(view, kind, self, north, west, at - STEP_X - STEP_Z)
    heightNorthEast = cornerHeight(view, kind, self, north, east, at + STEP_X - STEP_Z)
    heightSouthWest = cornerHeight(view, kind, self, south, west, at - STEP_X + STEP_Z)
    heightSouthEast = cornerHeight(view, kind, self, south, east, at + STEP_X + STEP_Z)
  }
  const base = kind === 'water' ? waterTint : WHITE
  const x = bx - 8
  const y = by - 8
  const z = bz - 8
  const flag = kind === 'water' ? TRANSLUCENT_FLAG : 0
  const minY = view.world.minY ?? 0
  // FluidRenderer.getLightCoords: the brighter of a space and the one above it
  const lightOf = (place) => {
    const own = view.lightAt(place)
    const above = view.lightAt(place + STEP_Y)
    return [LEVELS[Math.max(own >> 4, above >> 4)], LEVELS[Math.max(own & 15, above & 15)]]
  }
  // whether a face shows: not towards the same fluid, nor against a full opaque block (the surface only
  // when the fluid reaches it); null for a neighbour that is not loaded
  const neighbourOf = (step, dy, height) => {
    const neighbor = blocks[at + step]
    if (!neighbor || isKind(neighbor, kind)) return null
    if ((flags[at + step] & SOLID) && (dy !== 1 || height >= 1)) return null
    if (view.sy + by + dy < minY) return null
    return neighbor
  }
  // One face: four corners [x, y, z, u, v] in the game's order (counter-clockwise seen from its front)
  const uvScratch = new Array(8)
  const addFace = (corners, shade, light, texture, back) => {
    out.single.push(!back)
    out.blend.push(kind === 'water')
    for (let i = 0; i < 4; i++) {
      uvScratch[i * 2] = corners[i][3]
      uvScratch[i * 2 + 1] = corners[i][4]
    }
    const frames = framesInTile(world, texture.frames || 1, uvScratch)
    // (the mesh's quads are two triangles over corners 0 1 2 and 2 1 3)
    const c0 = corners[0]; const c1 = corners[1]; const c2 = corners[2]; const c3 = corners[3]
    out.vertex(c0[0], c0[1], c0[2], base[0] * shade, base[1] * shade, base[2] * shade, light[0] + flag, light[1], c0[3], c0[4], frames, texture.frametime || 1, texture.framestep || 0)
    out.vertex(c1[0], c1[1], c1[2], base[0] * shade, base[1] * shade, base[2] * shade, light[0] + flag, light[1], c1[3], c1[4], frames, texture.frametime || 1, texture.framestep || 0)
    out.vertex(c3[0], c3[1], c3[2], base[0] * shade, base[1] * shade, base[2] * shade, light[0] + flag, light[1], c3[3], c3[4], frames, texture.frametime || 1, texture.framestep || 0)
    out.vertex(c2[0], c2[1], c2[2], base[0] * shade, base[1] * shade, base[2] * shade, light[0] + flag, light[1], c2[3], c2[4], frames, texture.frametime || 1, texture.framestep || 0)
  }
  // TextureAtlasSprite.getU and getV: a place across a tile, held a hair inside it (see insetUv)
  const uOf = (texture, across) => texture.u + insetUv(across) * texture.su
  const vOf = (texture, across) => texture.v + insetUv(across) * texture.sv

  if (neighbourOf(STEP_Y, 1, Math.min(heightNorthWest, heightSouthWest, heightSouthEast, heightNorthEast))) {
    const [nw, sw, se, ne] = [heightNorthWest - 0.001, heightSouthWest - 0.001, heightSouthEast - 0.001, heightNorthEast - 0.001]
    const [flowX, flowZ] = fluidFlow(view, at, fluid)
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
        const above = at + STEP_Y + ox * STEP_X + oz * STEP_Z
        if (!isKind(blocks[above], kind) && !(flags[above] & SOLID)) underside = true
      }
    }
    addFace([[x, y + nw, z, ...uv[0]], [x, y + sw, z + 1, ...uv[1]], [x + 1, y + se, z + 1, ...uv[2]], [x + 1, y + ne, z, ...uv[3]]],
      lighting.up, lightOf(at), texture, underside)
  }

  const down = neighbourOf(-STEP_Y, -1, 8 / 9)
  const bottom = down ? 0.001 : 0
  if (down) {
    addFace([
      [x, y + bottom, z, uOf(still, 0), vOf(still, 0)], [x + 1, y + bottom, z, uOf(still, 1), vOf(still, 0)],
      [x + 1, y + bottom, z + 1, uOf(still, 1), vOf(still, 1)], [x, y + bottom, z + 1, uOf(still, 0), vOf(still, 1)]
    ], lighting.down, lightOf(at - STEP_Y), still, false)
  }

  const side = (step, shade, h0, h1, x0, x1, z0, z1) => {
    const neighbor = neighbourOf(step, 0, Math.max(h0, h1))
    if (!neighbor) return
    // HalfTransparentBlock and LeavesBlock: the overlay, seen from outside only
    const overlay = textures.overlay && isSeeThroughBlock(neighbor.name)
    const texture = overlay ? textures.overlay : flowing
    const u0 = uOf(texture, 0)
    const u1 = uOf(texture, 0.5)
    const v1 = vOf(texture, 0.5)
    addFace([
      [x0, y + h0, z0, u0, vOf(texture, (1 - h0) * 0.5)], [x1, y + h1, z1, u1, vOf(texture, (1 - h1) * 0.5)],
      [x1, y + bottom, z1, u1, v1], [x0, y + bottom, z0, u0, v1]
    ], shade, lightOf(at), texture, !overlay)
  }
  // (a side is shaded as the top is, and then as a side: FluidRenderer)
  side(-STEP_Z, lighting.up * lighting.z, heightNorthWest, heightNorthEast, x, x + 1, z + 0.001, z + 0.001)
  side(STEP_Z, lighting.up * lighting.z, heightSouthEast, heightSouthWest, x + 1, x, z + 1 - 0.001, z + 1 - 0.001)
  side(-STEP_X, lighting.up * lighting.x, heightSouthWest, heightNorthWest, x + 0.001, x + 0.001, z + 1, z)
  side(STEP_X, lighting.up * lighting.x, heightNorthEast, heightSouthEast, x + 1 - 0.001, x + 1 - 0.001, z, z + 1)
}

// The frame count a vertex carries, with the 16-pixel cell of the atlas its face's texture is in on top:
// frames + TILE * (1 + the cell's number, row by row), or the frames alone where a face reaches over more than
// one cell. The shader cannot tell the cell from the texture coordinates alone: at the edge of a face seen
// nearly edge-on they come out a hair past the cell's side, and the pixel was the next texture's - or, where
// that one is clear there, a hole. `uvs`: u, v, u, v...
const TILE = 1024
function framesInTile (world, frames, uvs) {
  const grid = world.textureAlpha
  // (whole numbers up to 2^24 are exact in the vertex)
  if (!grid || frames >= TILE || (grid.columns * grid.rows + 1) * TILE > 1 << 24) return frames
  const column = Math.floor(uvs[0] * grid.columns)
  const row = Math.floor(uvs[1] * grid.rows)
  for (let i = 2; i < uvs.length; i += 2) {
    if (Math.floor(uvs[i] * grid.columns) !== column || Math.floor(uvs[i + 1] * grid.rows) !== row) return frames
  }
  return frames + TILE * (1 + row * grid.columns + column)
}

const WHITE = [1, 1, 1]
// The sixteen light levels as 0..1
const LEVELS = Array.from({ length: 16 }, (_, level) => level / 15)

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

// How a vertex says that its texture is blended and not cut out: its block light (0..1) plus this
const TRANSLUCENT_FLAG = 2

// Whether a texture has partly transparent pixels, which is what makes the game draw a face blended
// (ChunkSectionLayer.byTransparency: a sprite with translucent pixels goes to the translucent layer, one
// with only fully transparent pixels to the cutout layer). world.textureAlpha is a grid over the atlas,
// one cell per 16x16 pixels, from the renderer; without it nothing is blended but liquids.
function isTranslucentTexture (world, texture) {
  // (a face whose model marks its texture force_translucent is blended whatever its pixels: glass)
  if (texture?.forceTranslucent) return true
  const grid = world.textureAlpha
  if (!grid || !texture) return false
  if (texture.translucent === undefined) {
    const column = Math.min(grid.columns - 1, Math.max(0, Math.floor((texture.bu ?? texture.u) * grid.columns)))
    const row = Math.min(grid.rows - 1, Math.max(0, Math.floor((texture.bv ?? texture.v) * grid.rows)))
    texture.alpha = grid.cells[row * grid.columns + column]
    texture.translucent = (texture.alpha & 1) !== 0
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

// A block's flags in a SectionView
function flagsOf (block) {
  return (block.isCube && !block.transparent ? SOLID : 0) | (occludes(block) ? OCCLUDES : 0)
}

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
// Written into `corners`, three numbers each. `base`: the place the sides are beside; `out`, `sides`: the
// steps (sectionView.js) the way the face points and to the four sides.
const corners = new Float64Array(12)
const sideShade = new Float64Array(4)
const sideLight = new Int32Array(4)
const sideOpen = [false, false, false, false]

function smoothCorners (view, base, out, sides, centreLight, centreShade) {
  const { flags } = view
  for (let i = 0; i < 4; i++) {
    const at = base + sides[i]
    sideShade[i] = flags[at] & OCCLUDES ? 0.2 : 1
    sideLight[i] = view.lightAt(at)
    // "translucent": the space one further out lets one see or lets light through
    sideOpen[i] = !(flags[at + out] & SOLID)
  }
  const centreBlock = LEVELS[centreLight >> 4]
  const centreSky = LEVELS[centreLight & 15]
  // LightCoordsUtil.smoothBlend: a space with no light takes the middle's, when the middle has more
  // than a glimmer (above level 2 of block or sky light)
  const fill = centreLight >> 4 > 2 || (centreLight & 15) > 2
  for (let corner = 0; corner < 4; corner++) {
    const a = corner >> 1
    const b = 2 + (corner & 1)
    let diagonalShade = sideShade[0]
    let diagonalLight = sideLight[0]
    if (sideOpen[b] || sideOpen[a]) {
      const at = base + sides[a] + sides[b]
      diagonalShade = flags[at] & OCCLUDES ? 0.2 : 1
      diagonalLight = view.lightAt(at)
    }
    const lightA = sideLight[a]
    const lightB = sideLight[b]
    corners[corner * 3] = (sideShade[b] + sideShade[a] + diagonalShade + centreShade) / 4
    corners[corner * 3 + 1] = (centreBlock +
      (fill && lightA >> 4 === 0 ? centreBlock : LEVELS[lightA >> 4]) +
      (fill && lightB >> 4 === 0 ? centreBlock : LEVELS[lightB >> 4]) +
      (fill && diagonalLight >> 4 === 0 ? centreBlock : LEVELS[diagonalLight >> 4])) / 4
    corners[corner * 3 + 2] = (centreSky +
      (fill && (lightA & 15) === 0 ? centreSky : LEVELS[lightA & 15]) +
      (fill && (lightB & 15) === 0 ? centreSky : LEVELS[lightB & 15]) +
      (fill && (diagonalLight & 15) === 0 ? centreSky : LEVELS[diagonalLight & 15])) / 4
  }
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

// Faces are kept in seven lists by the way they point, so that those that point away from the camera need not
// be drawn (worldrenderer.js faceTheCamera): in this order, the last for those that point askew or both ways
const WAYS = ['-x', '-y', '-z', 'askew', '+x', '+y', '+z']
const ASKEW = 3

// The way a face points by how its corners go round, which is what the GPU goes by
function wayOf (positions, [a, b, c]) {
  const edge = (to) => [0, 1, 2].map(axis => positions[to * 3 + axis] - positions[a * 3 + axis])
  const [p, q] = [edge(b), edge(c)]
  const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
  const length = Math.hypot(...normal)
  const axis = normal.findIndex(v => Math.abs(v) > length * 0.999999)
  if (axis < 0 || length < 1e-9) return ASKEW
  return normal[axis] < 0 ? axis : axis + 4
}

const stepOf = (dir) => Math.round(dir[0]) * STEP_X + Math.round(dir[1]) * STEP_Y + Math.round(dir[2]) * STEP_Z

// The faces of a model as a block state shows it, with everything about them that is the same wherever the
// block stands: worked out once per state and variant, since a section asks for the same few thousands of times.
function prepareFaces (world, block, variant) {
  let globalMatrix = null
  for (const axis of ['x', 'y', 'z']) {
    if (axis in variant) {
      const turn = buildRotationMatrix(axis, -variant[axis])
      globalMatrix = globalMatrix ? matmulmat3(globalMatrix, turn) : turn
    }
  }
  const globalShift = globalMatrix ? vecsub3([8, 8, 8], matmul3(globalMatrix, [8, 8, 8])) : null
  const faces = []
  for (const element of variant.model.elements) prepareElement(faces, world, block, element, globalMatrix, globalShift, variant.uvlock === true)
  return faces
}

// Where the game's smooth lighting takes each corner of a face to be (in blocks): BlockModelLighter.prepareQuadShape
// knows the quad only by its bounding box, and weighs each corner as at the corner of that box where the same
// corner of the face unturned by its element's rotation is. The same as where it is, for any face not turned.
function lightingCorners (element, corners, localMatrix, localShift, globalMatrix, globalShift) {
  const place = (pos, turned) => {
    let vertex = [element[pos[0] ? 'to' : 'from'][0], element[pos[1] ? 'to' : 'from'][1], element[pos[2] ? 'to' : 'from'][2]]
    if (turned) vertex = vecadd3(matmul3(localMatrix, vertex), localShift)
    return vecadd3(matmul3(globalMatrix, vertex), globalShift).map(v => v / 16)
  }
  const turned = corners.map((pos) => place(pos, true))
  if (!localMatrix) return turned
  const plain = corners.map((pos) => place(pos, false))
  const box = [0, 1, 2].map((axis) => [Math.min(...turned.map(v => v[axis])), Math.max(...turned.map(v => v[axis]))])
  const plainLow = [0, 1, 2].map((axis) => Math.min(...plain.map(v => v[axis])))
  return plain.map((vertex) => vertex.map((value, axis) => box[axis][value > plainLow[axis] + 1e-6 ? 1 : 0]))
}

function prepareElement (faces, world, block, element, globalMatrix, globalShift, uvlock) {
  let localMatrix = null
  let localShift = null
  if (element.rotation) {
    localMatrix = buildRotationMatrix(element.rotation.axis, element.rotation.angle)
    if (element.rotation.rescale) localMatrix = rescaleRotation(localMatrix)
    localShift = vecsub3(element.rotation.origin, matmul3(localMatrix, element.rotation.origin))
  }
  for (const face in element.faces) {
    const eFace = element.faces[face]
    const dir = matmul3(globalMatrix, elemFaces[face].dir)
    const cullName = eFace.cullface === 'bottom' ? 'down' : eFace.cullface
    const cullDir = cullName && elemFaces[cullName] ? matmul3(globalMatrix, elemFaces[cullName].dir) : dir
    const { u, v, su, sv } = eFace.texture
    // "uvlock": the texture keeps to the world's axes however the model is turned (stairs, fences, walls)
    const tile = (uvlock && globalMatrix) ? tileRect(eFace, element, face) : null
    const r = eFace.rotation || 0
    const uvcs = Math.cos(r * Math.PI / 180)
    const uvsn = -Math.sin(r * Math.PI / 180)
    const sides = SMOOTH_SIDES[worldFace(dir)]
    const positions = []
    const uvs = []
    const weights = []
    const shaped = lightingCorners(element, elemFaces[face].corners, localMatrix, localShift, globalMatrix, globalShift)
    for (const [index, pos] of elemFaces[face].corners.entries()) {
      let vertex = [element[pos[0] ? 'to' : 'from'][0], element[pos[1] ? 'to' : 'from'][1], element[pos[2] ? 'to' : 'from'][2]]
      vertex = vecadd3(matmul3(localMatrix, vertex), localShift)
      vertex = vecadd3(matmul3(globalMatrix, vertex), globalShift)
      if (tile) {
        const locked = lockedFaceUv(dir, vertex)
        uvs.push(tile.u + insetUv(locked[0] / 16) * tile.su, tile.v + insetUv(locked[1] / 16) * tile.sv)
      } else {
        const baseu = (pos[3] - 0.5) * uvcs - (pos[4] - 0.5) * uvsn + 0.5
        const basev = (pos[3] - 0.5) * uvsn + (pos[4] - 0.5) * uvcs + 0.5
        uvs.push(insetUv(baseu) * su + u, insetUv(basev) * sv + v)
      }
      // (in blocks from the block's corner)
      vertex = vertex.map(v => v / 16)
      positions.push(...vertex)
      // where the vertex is on the face, 0..1 towards the first and the third side: at a corner of a
      // face that covers the block's side, between corners on a smaller one (the game weighs the four
      // corner values by the vertex's place, BlockModelLighter's "non-cubic weight")
      // (where the game takes it to be: BlockModelLighter.prepareQuadShape, a corner of the quad's bounding box)
      const at = shaped[index]
      const towards = (side) => Math.min(1, Math.max(0, (at[0] - 0.5) * side[0] + (at[1] - 0.5) * side[1] + (at[2] - 0.5) * side[2] + 0.5))
      const wa = towards(sides[0])
      const wb = towards(sides[2])
      weights.push(wa * wb, wa * (1 - wb), (1 - wa) * wb, (1 - wa) * (1 - wb))
    }
    const otherDiagonal = face === 'west' || face === 'east'
    faces.push({
      cull: !!eFace.cullface,
      // (the side whose neighbour hides it, turned as the block is: most often the way the face looks, but not
      // always, as with powder snow's inward faces)
      cullStep: eFace.cullface ? stepOf(cullDir) : undefined,
      cullDy: eFace.cullface ? Math.round(cullDir[1]) : undefined,
      way: wayOf(positions, otherDiagonal ? [0, 3, 2] : [0, 1, 2]),
      step: stepOf(dir),
      dy: Math.round(dir[1]),
      sides: sides.map(stepOf),
      tintindex: eFace.tintindex,
      // BlockModelLighter: a quad of an element with "shade": false is as bright as a top face (and the
      // nether's own shades beside the others, for a world there)
      shade: element.shade === false ? CARDINAL.default.up : cardinalShade(dir),
      netherShade: element.shade === false ? CARDINAL.nether.up : cardinalShade(dir, CARDINAL.nether),
      // BlockModelLighter.prepareQuadShape: a face is "cubic" when it lies in the block's outer side, or
      // the block's collision shape is the whole block. A cubic face is lit, and shaded at its corners,
      // from the space it looks into; any other (a path's or a slab's top, a fence's sides) from the
      // spaces around the block itself.
      cubic: !!(block.isCube || (!element.rotation && onBlockSide(element, face))),
      // TRANSLUCENT_FLAG for a face whose texture has partly transparent pixels (it is blended), 0 for any
      // other (it is cut out at half alpha); carried on the block light, see worldrenderer.js
      translucent: isTranslucentTexture(world, eFace.texture) ? TRANSLUCENT_FLAG : 0,
      // The game splits a quad along the diagonal from its first corner to its third and never the other
      // way (which is what gives its smooth lighting its lopsided look in corners). In the corner order
      // used here that is the 0-3 diagonal on west and east faces and the 1-2 diagonal on the others.
      otherDiagonal,
      positions,
      uvs,
      weights,
      frames: framesInTile(world, eFace.texture.frames || 1, uvs),
      frametime: eFace.texture.frametime || 1,
      framestep: eFace.texture.framestep || 0
    })
  }
}

// The colour a tinted face is multiplied by, at x, z in the world
function tintOf (world, block, tintindex, biome, x, z) {
  const biomeColors = world.biomeColors?.[biome]
  if (block.name === 'redstone_wire') {
    if (tintindex === 0) return tints.redstone[`${block.getProperties().power}`]
  } else if (biomeColors) {
    // with the game's biome data: what BlockColors registers for the block (most blocks have one
    // tinted layer; petals and wildflowers tint their second), from the biome's own colours
    const layer = (block.name === 'pink_petals' || block.name === 'wildflowers') ? 1 : 0
    if (tintindex !== layer) return WHITE
    if (block.tintSource === undefined) block.tintSource = tintSource(block.name, block.getProperties()) ?? null
    const source = block.tintSource
    if (Array.isArray(source)) return source
    if (source === 'grass' && biomeColors.swampGrass) return swampGrassAt(x, z)
    if (source) return biomeColors[source]
  } else if (tintindex === 0) {
    // without it: the tints of older game data, by biome name
    if (block.name === 'birch_leaves' || block.name === 'spruce_leaves' || block.name === 'lily_pad') return tints.constant[block.name]
    if (block.name.includes('leaves') || block.name === 'vine') return tints.foliage[biome]
    return tints.grass[biome]
  }
  return WHITE
}

// One face of a block at a place. `doAO`: with smooth lighting; `tint`: its colour; `offset`: how far the
// model stands off its place ([x, y, z] in blocks; plants, see blockRandom.js).
function renderFace (view, at, bx, by, bz, block, face, doAO, tint, offset, out) {
  const { flags } = view
  const ahead = at + face.step
  let flat = view.lightAt(face.cubic ? ahead : at)
  if (!doAO) {
    // LevelRenderer.getLightCoords, as BlockModelLighter.prepareQuadFlat calls it with the block's own
    // state: a block that renders emissive (magma) is fully lit, and one that gives off light shows
    // at least its own light, whatever the space it faces has
    if (block.name === 'magma_block') flat = 255
    else if (block.emitLight > 0) flat = Math.max(flat >> 4, block.emitLight) * 16 + (flat & 15)
  } else {
    // with smooth lighting the middle of the face takes the light ahead of it also when the face is
    // inset, unless a solid block is there
    const middle = !face.cubic && !(flags[ahead] & SOLID) ? view.lightAt(ahead) : flat
    // BlockModelLighter: the middle's shade is that of the space a cubic face looks into (dark when
    // that is a whole block itself: a leaf block's face against the next leaf block), else the block's own
    smoothCorners(view, face.cubic ? ahead : at, face.step, face.sides, middle, flags[face.cubic ? ahead : at] & OCCLUDES ? 0.2 : 1)
  }
  const { positions, uvs, weights, translucent } = face
  const shade = view.world.cardinalLight === 'nether' ? face.netherShade ?? face.shade : face.shade
  const first = out.count
  for (let i = 0; i < 4; i++) {
    let light = 1
    let blockLight = LEVELS[flat >> 4]
    let skyLight = LEVELS[flat & 15]
    if (doAO) {
      const w0 = weights[i * 4]
      const w1 = weights[i * 4 + 1]
      const w2 = weights[i * 4 + 2]
      const w3 = weights[i * 4 + 3]
      light = corners[0] * w0 + corners[3] * w1 + corners[6] * w2 + corners[9] * w3
      // (LightCoordsUtil.smoothWeightedBlend: the light in sixteenths of a level, cut to a whole one; exact at
      // a corner, between them on a face that covers part of the side)
      blockLight = wholeSixteenths(corners[1] * w0 + corners[4] * w1 + corners[7] * w2 + corners[10] * w3)
      skyLight = wholeSixteenths(corners[2] * w0 + corners[5] * w1 + corners[8] * w2 + corners[11] * w3)
    }
    out.vertex(
      positions[i * 3] + offset[0] + bx - 8, positions[i * 3 + 1] + offset[1] + by - 8, positions[i * 3 + 2] + offset[2] + bz - 8,
      tint[0] * light * shade, tint[1] * light * shade, tint[2] * light * shade,
      blockLight + translucent, skyLight, uvs[i * 2], uvs[i * 2 + 1], face.frames, face.frametime, face.framestep)
  }
  // blended faces are drawn after everything else (see worldrenderer.js)
  const indices = translucent ? out.blendIndices : out.indices[face.way]
  if (face.otherDiagonal) indices.push(first, first + 3, first + 2, first, first + 1, first + 3)
  else indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3)
}

const NO_OFFSET = [0, 0, 0]

// A light (0..1 of level 15) cut down to whole sixteenths of a level, as the game keeps light coordinates
// (level * 16)
function wholeSixteenths (light) {
  return Math.floor(light * 240 + 1e-4) / 240
}

// The textures water is drawn with (its model's: particle is the still one; flow and overlay where the
// prepared states have them), from the block states
const waterTextureCache = new WeakMap()
function waterTexture (blocksStates) {
  if (waterTextureCache.has(blocksStates)) return waterTextureCache.get(blocksStates)
  const state = blocksStates.water
  const variant = state && state.variants && Object.values(state.variants)[0]
  const model = variant && (variant instanceof Array ? variant[0] : variant).model
  const result = model && model.textures && model.textures.particle ? model.textures : undefined
  waterTextureCache.set(blocksStates, result)
  return result
}

// Vertices as they are made, in arrays that grow and are used again for the next section
class Vertices {
  constructor () {
    this.room = 0
    this.indices = WAYS.map(() => [])
    this.blendIndices = []
    this.single = []
    this.blend = []
    this.grow(4096)
    this.clear()
  }

  clear () {
    if (this.room > 16384) this.resetSize(4096)
    this.count = 0
    for (let i = 0; i < this.indices.length; i++) this.indices[i].length = 0
    this.blendIndices.length = 0
    this.single.length = 0
    this.blend.length = 0
    this.animated = false
  }

  resetSize (room) {
    for (const [name, size] of Object.entries(ATTRIBUTES)) {
      this[name] = new ATTR_TYPES[name](room * size)
    }
    this.room = room
  }

  grow (room) {
    for (const [name, size] of Object.entries(ATTRIBUTES)) {
      const bigger = new ATTR_TYPES[name](room * size)
      if (this[name]) bigger.set(this[name])
      this[name] = bigger
    }
    this.room = room
  }

  vertex (x, y, z, r, g, b, blockLight, skyLight, u, v, frames, frametime, framestep) {
    const at = this.count++
    if (at === this.room) this.grow(this.room * 2)
    const at3 = at * 3
    const at2 = at * 2
    this.positions[at3] = x
    this.positions[at3 + 1] = y
    this.positions[at3 + 2] = z
    this.colors[at3] = r >= 1 ? 255 : r <= 0 ? 0 : (r * 255 + 0.5) | 0
    this.colors[at3 + 1] = g >= 1 ? 255 : g <= 0 ? 0 : (g * 255 + 0.5) | 0
    this.colors[at3 + 2] = b >= 1 ? 255 : b <= 0 ? 0 : (b * 255 + 0.5) | 0
    const translucentBit = blockLight >= 1.5 ? 128 : 0
    const bl = translucentBit ? blockLight - 2 : blockLight
    this.lights[at2] = translucentBit | (bl >= 1 ? 120 : bl <= 0 ? 0 : (bl * 120 + 0.5) | 0)
    this.lights[at2 + 1] = skyLight >= 1 ? 120 : skyLight <= 0 ? 0 : (skyLight * 120 + 0.5) | 0
    this.uvs[at2] = u
    this.uvs[at2 + 1] = v
    this.tiles[at] = frames
    this.animations[at2] = frametime
    this.animations[at2 + 1] = framestep
    if (framestep !== 0 || frametime !== 1) this.animated = true
  }
}

const ATTRIBUTES = { positions: 3, colors: 3, lights: 2, uvs: 2, tiles: 1, animations: 2 }
const ATTR_TYPES = { positions: Float32Array, colors: Uint8Array, lights: Uint8Array, uvs: Float32Array, tiles: Float32Array, animations: Float32Array }
const solids = new Vertices()
const liquids = new Vertices()
const sectionView = new SectionView()

// What a state shows, kept with its block: { slots, multipart } (getModelVariants) and the prepared faces
function drawn (block, blocksStates) {
  if (block.variant === undefined) {
    block.variant = getModelVariants(block, blocksStates)
    block.faces = new Map()
    const { slots } = block.variant
    // (where there is nothing to choose between, the choice)
    block.variant.only = slots.every(options => options.length === 1) ? slots.map(options => options[0]) : null
  }
  return block.variant
}

// Whether a block shuts out the view: a full opaque cube by the game's data, and by its model too, whatever
// variant is drawn (a side that is there on each face of the cube, with no clear texel in its picture)
function shutsOutView (world, block, blocksStates) {
  if (block.shutsOut === undefined) {
    const { slots } = drawn(block, blocksStates)
    block.shutsOut = (flagsOf(block) & SOLID) !== 0 && !!world.textureAlpha && slots.length > 0 && slots[0].every(({ model }) =>
      !!model && model.elements.some(element => !element.rotation && element.from.every(v => v <= 0) && element.to.every(v => v >= 16) &&
        Object.keys(element.faces).length === 6 && Object.values(element.faces).every(({ texture }) => !isTranslucentTexture(world, texture) && texture.alpha === 0)))
  }
  return block.shutsOut
}

/**
 * The geometry of the 16-block section at sx, sy, sz: { sx, sy, sz: its middle, positions, colors, lights,
 * uvs, tiles, animations (null where nothing is animated): Float32Arrays, indices, opaqueCount: where its blended faces start among them, bounds:
 * [x, y, z, radius] of a sphere around it, box: the corners of its box, order: the ways faces
 * point (WAYS) in the order they are in, ways: how many opaque indices are of each, open: between which of its sides one can see through it
 * (visibility.js openSides; only where world.hideUnseen asks for it) }.
 */
function getSectionGeometry (sx, sy, sz, world, blocksStates, near, packPositions = false) {
  solids.clear()
  liquids.clear()
  if (!world.sectionShows || world.sectionShows(sx, sy, sz, block => drawn(block, blocksStates).slots.length > 0)) {
    meshSection(sx, sy, sz, world, blocksStates)
    const geometry = finish(sx, sy, sz, near, packPositions)
    if (world.hideUnseen) {
      const { blocks } = sectionView
      geometry.open = openSides(i => shutsOutView(world, blocks[index(i & 15, i >> 8, (i >> 4) & 15)], blocksStates))
    }
    return geometry
  }
  return finish(sx, sy, sz, near, packPositions)
}

// HalfTransparentBlock.skipRendering (and PowderSnowBlock's): no face is drawn between two blocks of the kind
const HIDES_ITS_LIKE = new Set(['ice', 'frosted_ice', 'slime_block', 'slime', 'honey_block', 'powder_snow'])
function hidesItsLike (name) {
  return (name.includes('glass') && !name.endsWith('_pane')) || name.endsWith('copper_grate') || HIDES_ITS_LIKE.has(name)
}

// A face's direction by the step to its neighbour
const DIRECTION_OF_STEP = new Map([[STEP_X, 'east'], [-STEP_X, 'west'], [STEP_Y, 'up'], [-STEP_Y, 'down'], [STEP_Z, 'south'], [-STEP_Z, 'north']])
const OPPOSITE = { east: 'west', west: 'east', up: 'down', down: 'up', south: 'north', north: 'south' }
// BlockTags.BARS: iron bars and the copper ones
const isBars = (name) => name === 'iron_bars' || name.endsWith('copper_bars')

// IronBarsBlock.skipRendering (bars and panes): against the same block, or bars against bars, no face up or
// down, nor one to a side where both reach across; MangroveRootsBlock's: none up or down against its like
function hidesAgainst (block, neighbor, step) {
  const direction = DIRECTION_OF_STEP.get(step)
  if (!direction) return false
  const vertical = direction === 'up' || direction === 'down'
  if (block.name === 'mangrove_roots') return vertical && neighbor.name === 'mangrove_roots'
  if (!(block.name.endsWith('_pane') || isBars(block.name))) return false
  if (!(neighbor.name === block.name || (isBars(block.name) && isBars(neighbor.name)))) return false
  if (vertical) return true
  const reaches = (of, side) => String(of.getProperties?.()[side]) === 'true'
  return reaches(block, direction) && reaches(neighbor, OPPOSITE[direction])
}

function meshSection (sx, sy, sz, world, blocksStates) {
  const view = sectionView.load(world, sx, sy, sz, flagsOf)
  const { blocks, flags } = view
  const smoothOption = world.smoothLighting !== false
  const minY = world.minY ?? 0
  for (let y = 0; y < 16; y++) {
    for (let z = 0; z < 16; z++) {
      let at = index(0, y, z)
      for (let x = 0; x < 16; x++, at++) {
        const block = blocks[at]
        const variant = drawn(block, blocksStates)
        if (variant.slots.length === 0) continue
        // A block shut in by full opaque blocks on every side shows nothing
        if (block.isCube && (flags[at + STEP_X] & flags[at - STEP_X] & flags[at + STEP_Y] & flags[at - STEP_Y] & flags[at + STEP_Z] & flags[at - STEP_Z] & SOLID)) continue
        const liquid = block.name === 'water' || block.name === 'lava'
        let biome
        let offset
        for (const chosen of variant.only ?? chooseVariantsFast(variant.slots, variant.multipart, sx + x, sy + y, sz + z)) {
          if (!chosen || !chosen.model) continue
          if (liquid) {
            const fluid = fluidOf(block)
            renderLiquid(world, view, at, x, y, z, chosen.model.textures, fluid, fluid.kind === 'water' ? waterTint(world, biome ??= view.biomeAt(x, y, z)) : null, liquids)
            continue
          }
          let faces = block.faces.get(chosen)
          if (!faces) {
            faces = prepareFaces(world, block, chosen)
            block.faces.set(chosen, faces)
          }
          // ModelBlockRenderer: smooth lighting is for models that ask for it, when the option is on, and
          // never for a block that gives off light
          const smooth = chosen.model.ao && smoothOption && !(block.emitLight > 0)
          for (let i = 0; i < faces.length; i++) {
            const face = faces[i]
            if (face.cull) {
              const step = face.cullStep ?? face.step
              const neighbor = blocks[at + step]
              if (!neighbor || (flags[at + step] & SOLID)) continue
              if (neighbor.type === block.type && hidesItsLike(block.name)) continue
              if (hidesAgainst(block, neighbor, step)) continue
              if (sy + y + (face.cullDy ?? face.dy) < minY) continue
            }
            if (offset === undefined) offset = modelOffset(block.name, sx + x, sz + z) ?? NO_OFFSET
            const tint = face.tintindex === undefined ? WHITE : tintOf(world, block, face.tintindex, biome ??= view.biomeAt(x, y, z), sx + x, sz + z)
            renderFace(view, at, x, y, z, block, face, smooth, tint, offset, solids)
          }
        }
        // A waterlogged block, and kelp and the like, hold water as well as themselves
        if (!liquid) {
          const held = fluidOf(block)
          const water = held && waterTexture(blocksStates)
          if (water) renderLiquid(world, view, at, x, y, z, water, held, waterTint(world, biome ??= view.biomeAt(x, y, z)), liquids)
        }
      }
    }
  }
}

const waterTint = (world, biome) => world.biomeColors?.[biome]?.water ?? tints.water[biome]

// The order the lists of a section are put in: first those whose faces are turned to the camera from where it
// is now, so that they can be drawn in one go
function wayOrder (towards) {
  const turned = towards.map((v, axis) => v > 0 ? axis + 4 : axis)
  return [...turned, ASKEW, ...turned.map(way => way > ASKEW ? way - 4 : way + 4)]
}

// The vertices made for a section as the arrays it is drawn from: solids, then liquids
function finish (sx, sy, sz, near, packPositions = false) {
  const { indices, blendIndices } = solids
  for (let i = 0; i < liquids.count / 4; i++) {
    const first = solids.count + i * 4
    const into = liquids.blend[i] ? blendIndices : indices[ASKEW]
    into.push(first, first + 1, first + 2, first + 2, first + 1, first + 3)
    // (and the back of it)
    if (!liquids.single[i]) into.push(first, first + 2, first + 1, first + 2, first + 3, first + 1)
  }
  const count = solids.count + liquids.count
  // the opaque faces first, then the blended ones: opaqueCount says where the second group starts
  const order = wayOrder(near ? [near.x - sx, near.y - sy, near.z - sz] : [0, 0, 0])
  const ways = order.map(way => indices[way].length)
  const opaqueCount = ways.reduce((a, b) => a + b)
  const all = new (count > 65535 ? Uint32Array : Uint16Array)(opaqueCount + blendIndices.length)
  let at = 0
  for (const list of [...order.map(way => indices[way]), blendIndices]) {
    all.set(list, at)
    at += list.length
  }
  const geometry = { sx: sx + 8, sy: sy + 8, sz: sz + 8, indices: all, opaqueCount, ways, order, open: null }
  geometry.animations = null // (nothing in the section moves)
  for (const [name, size] of Object.entries(ATTRIBUTES)) {
    if (name === 'animations' && !solids.animated && !liquids.animated) continue
    const array = new ATTR_TYPES[name](count * size)
    array.set(solids[name].subarray(0, solids.count * size))
    array.set(liquids[name].subarray(0, liquids.count * size), solids.count * size)
    geometry[name] = array
  }
  Object.assign(geometry, boundsOf(geometry.positions))
  if (packPositions && count > 0) {
    const src = geometry.positions
    const packed = new Int16Array(src.length)
    for (let i = 0; i < src.length; i++) {
      const q = Math.round(src[i] * 1024)
      packed[i] = q > 32767 ? 32767 : q < -32767 ? -32767 : q
    }
    geometry.positions = packed
    const srcUv = geometry.uvs
    const packedUv = new Uint16Array(srcUv.length)
    for (let i = 0; i < srcUv.length; i++) {
      const v = srcUv[i]
      packedUv[i] = v >= 1 ? 65535 : v <= 0 ? 0 : (v * 65535 + 0.5) | 0
    }
    geometry.uvs = packedUv
  }
  return geometry
}

// The box some positions lie in ([x0, y0, z0, x1, y1, z1]) and a sphere around it
function boundsOf (positions) {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[i + axis]
      if (value < low[axis]) low[axis] = value
      if (value > high[axis]) high[axis] = value
    }
  }
  if (positions.length === 0) return { box: [0, 0, 0, 0, 0, 0], bounds: [0, 0, 0, 0] }
  const bounds = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2, Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2]
  return { box: [...low, ...high], bounds }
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
  if (properties.AND) {
    return properties.AND.every((and) => matchProperties(block, and))
  }
  for (const prop in blockProps) {
    if (typeof properties[prop] === 'string' && !properties[prop].split('|').some((value) => value === blockProps[prop] + '')) {
      return false
    }
  }
  return true
}

/**
 * What a block state's bits look like where it breaks or is struck (TerrainParticle): the picture of its model's
 * particle texture in the atlas ([u0, u1, v0, v1]), whether it is blended (SingleQuadParticle.Layer.bySprite),
 * and the tint of its first layer there (BlockTintSource.colorAsTerrainParticle: none for a grass block, the
 * water's for water). Null where the block states are not loaded yet, false for a state with no bits.
 */
function particleOf (world, blocksStates, stateId, x, y, z) {
  if (!blocksStates) return null
  const block = world.blockCache?.[stateId] ?? world.blocksByStateId?.[stateId]
  if (!block || block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air' || block.name === 'moving_piston') return false
  if (!block.getProperties) block.getProperties = () => ({})
  const texture = getModelVariants(block, blocksStates).slots[0]?.[0]?.model?.textures?.particle
  if (!texture) return false
  const biome = world.biomeNameAt?.(x, y, z)
  let tint = WHITE
  if (block.name === 'water' || block.name === 'bubble_column') tint = waterTint(world, biome)
  else if (block.name !== 'grass_block') tint = tintOf(world, block, 0, biome, x, z)
  // (and its boxes, which it breaks over: its collision boxes, the whole block for one with none)
  const shapes = block.shapes?.length > 0 ? block.shapes : [[0, 0, 0, 1, 1, 1]]
  return { name: block.name, sprite: [texture.u, texture.u + texture.su, texture.v, texture.v + texture.sv], tint: [...tint], translucent: isTranslucentTexture(world, texture), shapes }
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

module.exports = { getSectionGeometry, particleOf, cardinalShade, CARDINAL, rescaleRotation, insetUv, fluidFlow, ownFluidHeight, elemFaces, wholeSixteenths, lightingCorners }
