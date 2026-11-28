const { Vec3 } = require('vec3')
const { tintSource, swampGrassAt } = require('./biomes')
const { chooseVariantsFast, modelOffset } = require('./blockRandom')

const tints = require('minecraft-data')('1.16.2').tints

for (const key of Object.keys(tints)) {
  tints[key] = prepareTints(tints[key])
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

// A block's fluid, as net.minecraft.client.renderer.block.FluidRenderer.tesselate draws it: no face
// towards the same fluid or a full opaque block; the surface sloped by the corner heights; the tint
// (water's biome colour; lava has none) times the face's fixed shade.
function renderLiquid (world, cursor, texture, fluid, biome, attr) {
  const kind = fluid.kind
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
  const full = heights.every((height) => height >= 1)
  const base = kind === 'water' ? (world.biomeColors?.[biome]?.water ?? tints.water[biome]) : [1, 1, 1]

  for (const face in elemFaces) {
    const { dir, corners } = elemFaces[face]
    const neighbor = world.getBlock(cursor.offset(...dir))
    if (!neighbor) continue
    const beyond = fluidOf(neighbor)
    if (beyond && beyond.kind === kind) continue
    // a full opaque block hides the face it touches (the surface only when the fluid reaches it)
    if (neighbor.isCube && !neighbor.transparent && (dir[1] !== 1 || full)) continue
    if (neighbor.position.y < (world.minY ?? 0)) continue

    const shade = cardinalShade(dir)
    const tint = [base[0] * shade, base[1] * shade, base[2] * shade]
    // Towards glass, ice and leaves the game draws a side from outside only (with the water overlay
    // texture, which is not in the atlas: the still one stands in); every other face from both sides
    attr.t_single.push(dir[1] === 0 && isSeeThroughBlock(neighbor.name))
    attr.t_blend.push(kind === 'water')
    const u = texture.u
    const v = texture.v
    const su = texture.su
    const sv = texture.sv

    for (const pos of corners) {
      // the surface is drawn a hair under its height, as the game does, so that it does not fight
      // with a block face at the same level
      const height = heights[pos[2] * 2 + pos[0]] - 0.001
      attr.t_positions.push(
        (pos[0] ? 1 : 0) + (cursor.x & 15) - 8,
        (pos[1] ? height : 0) + (cursor.y & 15) - 8,
        (pos[2] ? 1 : 0) + (cursor.z & 15) - 8)
      attr.t_normals.push(...dir)
      attr.t_uvs.push(pos[3] * su + u, pos[4] * sv * (pos[1] ? 1 : height) + v)
      attr.t_animations.push(texture.frames || 1, texture.frametime || 1, texture.framestep || 0)
      attr.t_colors.push(tint[0], tint[1], tint[2])
    }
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
    const { corners, mask1, mask2 } = elemFaces[face]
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
    const flatLight = lightAt(world, faceCubic ? ahead : cursor)
    // with smooth lighting the middle of the face takes the light ahead of it also when the face is
    // inset, unless a solid block is there
    let faceLight = flatLight
    if (doAO && !faceCubic) {
      const next = world.getBlock(ahead)
      if (!(next && next.isCube && !next.transparent)) faceLight = lightAt(world, ahead)
    }
    const ownShade = faceCubic ? 1 : (occludes(block) ? 0.2 : 1)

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

      localShift = vecsub3(
        element.rotation.origin,
        matmul3(
          localMatrix,
          element.rotation.origin
        )
      )
    }

    const aos = []
    for (const pos of corners) {
      let vertex = [
        (pos[0] ? maxx : minx),
        (pos[1] ? maxy : miny),
        (pos[2] ? maxz : minz)
      ]

      vertex = vecadd3(matmul3(localMatrix, vertex), localShift)
      vertex = vecadd3(matmul3(globalMatrix, vertex), globalShift)
      const lockedUv = tile ? lockedFaceUv(dir, vertex) : null
      vertex = vertex.map(v => v / 16)

      if (offset) vertex = [vertex[0] + offset[0], vertex[1] + offset[1], vertex[2] + offset[2]]

      attr.positions.push(
        vertex[0] + (cursor.x & 15) - 8,
        vertex[1] + (cursor.y & 15) - 8,
        vertex[2] + (cursor.z & 15) - 8
      )

      attr.normals.push(...dir)

      if (lockedUv) {
        attr.uvs.push(tile.u + lockedUv[0] / 16 * tile.su, tile.v + lockedUv[1] / 16 * tile.sv)
      } else {
        const baseu = (pos[3] - 0.5) * uvcs - (pos[4] - 0.5) * uvsn + 0.5
        const basev = (pos[3] - 0.5) * uvsn + (pos[4] - 0.5) * uvcs + 0.5
        attr.uvs.push(baseu * su + u, basev * sv + v)
      }
      attr.animations.push(eFace.texture.frames || 1, eFace.texture.frametime || 1, eFace.texture.framestep || 0)

      let light = 1
      let vertexLight = doAO ? faceLight : flatLight
      if (doAO) {
        const dx = pos[0] * 2 - 1
        const dy = pos[1] * 2 - 1
        const dz = pos[2] * 2 - 1
        let cornerDir = matmul3(globalMatrix, [dx, dy, dz])
        let side1Dir = matmul3(globalMatrix, [dx * mask1[0], dy * mask1[1], dz * mask1[2]])
        let side2Dir = matmul3(globalMatrix, [dx * mask2[0], dy * mask2[1], dz * mask2[2]])
        if (!faceCubic) {
          // around the block itself, not around the space ahead of the face
          cornerDir = vecsub3(cornerDir, dir)
          side1Dir = vecsub3(side1Dir, dir)
          side2Dir = vecsub3(side2Dir, dir)
        }
        const side1Pos = cursor.offset(...side1Dir)
        const side2Pos = cursor.offset(...side2Dir)
        const side1 = world.getBlock(side1Pos)
        const side2 = world.getBlock(side2Pos)

        const side1Block = occludes(side1) ? 1 : 0
        const side2Block = occludes(side2) ? 1 : 0
        // The game does not look round a corner closed on both sides: it stands in the first side for it
        // (ModelBlockRenderer's ambient occlusion)
        const cornerPos = (side1Block && side2Block) ? side1Pos : cursor.offset(...cornerDir)
        const corner = world.getBlock(cornerPos)
        const cornerBlock = occludes(corner) ? 1 : 0

        // Smooth lighting as the game does it. Each vertex of a face averages four spaces: the one the
        // face looks into and the three around the vertex beside it. Brightness: a full cube shades at
        // 0.2 and anything else at 1 (BlockBehaviour.getShadeBrightness). Light: block and sky light are
        // averaged separately, a space with none taking the face's own so that walls do not darken it.
        light = (ownShade + (side1Block ? 0.2 : 1) + (side2Block ? 0.2 : 1) + (cornerBlock ? 0.2 : 1)) / 4
        const l1 = lightAt(world, side1Pos)
        const l2 = lightAt(world, side2Pos)
        const l3 = lightAt(world, cornerPos)
        // LightCoordsUtil.smoothBlend: a space with no light takes the face's own, when the face has more
        // than a glimmer (above level 2 of block or sky light)
        const fill = faceLight[0] > 2 / 15 || faceLight[1] > 2 / 15
        const blend = (i) => (faceLight[i] + ((fill && l1[i] === 0) ? faceLight[i] : l1[i]) + ((fill && l2[i] === 0) ? faceLight[i] : l2[i]) + ((fill && l3[i] === 0) ? faceLight[i] : l3[i])) / 4
        vertexLight = [blend(0), blend(1)]
        // which diagonal the quad is split along still follows how enclosed each corner is
        aos.push((side1Block && side2Block) ? 0 : (3 - (side1Block + side2Block + cornerBlock)))
      }

      attr.colors.push(tint[0] * light * shade, tint[1] * light * shade, tint[2] * light * shade)
      attr.lights.push(vertexLight[0] + translucent, vertexLight[1])
    }

    // blended faces are drawn after everything else (see worldrenderer.js)
    const indices = translucent ? attr.blendIndices : attr.indices
    if (doAO && aos[0] + aos[3] >= aos[1] + aos[2]) {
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

// The texture water is drawn with (its model's particle texture), from the block states
function waterTexture (blocksStates) {
  const state = blocksStates.water
  const variant = state && state.variants && Object.values(state.variants)[0]
  const model = variant && (variant instanceof Array ? variant[0] : variant).model
  return model && model.textures ? model.textures.particle : undefined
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
            renderLiquid(world, cursor, variant.model.textures.particle, fluidOf(block), biome, attr)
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

module.exports = { getSectionGeometry, cardinalShade }
