const THREE = require('three')
const { loadTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { dispose3 } = require('./dispose')
const { modelGeometry, FACING_YAW } = require('./javaModel')
const { gameBlockMesh, gameBlockNames } = require('./gameModels')
const { blockAnimation, otherHalf } = require('./blockAnimations')
const { signTextGroup, showOutlines, disposeSignText, isSign } = require('./signText')
const { plain } = require('./plainNbt')
const { getItemMesh } = require('./entity/Item')

// The blocks whose look depends on what their block entity holds: signs (their text), banners (their patterns),
// campfires (what cooks on them), players' heads (whose skin)
const holdsData = (name) => /(sign|banner|campfire|^player_head|^player_wall_head)$/.test(name)

// Direction.from2DDataValue's order, and each one's Direction.toYRot (degrees)
const HORIZONTAL = ['south', 'west', 'north', 'east']

/**
 * What cooks on a campfire, as CampfireRenderer.submit draws it: each of the four slots' item (its NBT `Items`:
 * [{ Slot, id }]) in its FIXED display, lying flat 0.44921875 up, turned a quarter more for each slot from the
 * way the campfire faces, out from the middle, at 0.375 of its size. Null for none. The group's origin is the
 * block's corner; `dispose` frees the items.
 */
function campfireItems (data, facing, version) {
  const items = plain(data)?.Items
  if (!Array.isArray(items)) return null
  const group = new THREE.Group()
  const made = []
  const first = Math.max(0, HORIZONTAL.indexOf(facing ?? 'north'))
  for (const { Slot: slot, id } of items) {
    const name = /^(minecraft:)?([a-z0-9_]+)$/.exec(id ?? '')?.[2]
    if (!name || !(slot >= 0 && slot < 4)) continue
    const holder = new THREE.Group()
    holder.position.set(0.5, 0.44921875, 0.5)
    holder.rotation.set(Math.PI / 2, -((slot + first) % 4) * Math.PI / 2, 0, 'YXZ')
    const inner = new THREE.Group()
    inner.position.set(-0.3125, -0.3125, 0)
    inner.scale.setScalar(0.375)
    const item = getItemMesh(name, version, () => new THREE.Object3D(), 'fixed')
    made.push(item)
    inner.add(item)
    holder.add(inner)
    group.add(holder)
  }
  if (made.length === 0) return null
  group.dispose = () => { for (const item of made) item.dispose?.() }
  return group
}

const BLOCK_ENTITY_NAMES = new Set([
  'chest', 'trapped_chest', 'ender_chest',
  'shulker_box', 'white_shulker_box', 'orange_shulker_box', 'magenta_shulker_box',
  'light_blue_shulker_box', 'yellow_shulker_box', 'lime_shulker_box', 'pink_shulker_box',
  'gray_shulker_box', 'light_gray_shulker_box', 'cyan_shulker_box', 'purple_shulker_box',
  'blue_shulker_box', 'brown_shulker_box', 'green_shulker_box', 'red_shulker_box', 'black_shulker_box',
  'campfire', 'soul_campfire'
])

const COLOURS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
for (const colour of COLOURS) BLOCK_ENTITY_NAMES.add(`${colour}_bed`)

const SIGN_WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'bamboo', 'crimson', 'warped']
for (const wood of SIGN_WOODS) {
  BLOCK_ENTITY_NAMES.add(`${wood}_sign`)
  BLOCK_ENTITY_NAMES.add(`${wood}_wall_sign`)
}

// Whether a block is drawn (wholly or in part) as a block entity: one of the shapes written out below,
// or any block the game's own models (gameModels.js) have a block entity renderer's drawing of
function isBlockEntity (name) {
  return BLOCK_ENTITY_NAMES.has(name) || gameBlockNames().has(name)
}

// A bed half, as net.minecraft.client.renderer.blockentity.BedRenderer draws it: the head or the foot
// piece (createHeadLayer, createFootLayer: a mattress slab and two legs, on a 64x64 texture), stood up
// by createModelTransform for the way the bed faces. The mesh's origin is the block's corner.
const BED_PARTS = {
  head: [
    { texOffs: [0, 0], box: [0, 0, 0, 16, 16, 6], except: ['up'] },
    { texOffs: [50, 6], box: [0, 6, 0, 3, 3, 3], except: ['down'], pose: { rotation: [Math.PI / 2, 0, Math.PI / 2] } },
    { texOffs: [50, 18], box: [-16, 6, 0, 3, 3, 3], except: ['down'], pose: { rotation: [Math.PI / 2, 0, Math.PI] } }
  ],
  foot: [
    { texOffs: [0, 22], box: [0, 0, 0, 16, 16, 6], except: ['up'] },
    { texOffs: [50, 0], box: [0, 6, -16, 3, 3, 3], except: ['down'], pose: { rotation: [Math.PI / 2, 0, 0] } },
    { texOffs: [50, 12], box: [-16, 6, -16, 3, 3, 3], except: ['down'], pose: { rotation: [Math.PI / 2, 0, Math.PI * 3 / 2] } }
  ]
}

function makeBedGroup (material, properties = {}) {
  const part = properties.part === 'head' ? 'head' : 'foot'
  const yaw = FACING_YAW[properties.facing] ?? 180
  // translation(0, 0.5625, 0), rotate 90 degrees about x, then about z by 180 + the facing's yaw
  // around the block's middle
  const about = new THREE.Matrix4().makeTranslation(0.5, 0.5, 0.5)
    .multiply(new THREE.Matrix4().makeRotationZ((180 + yaw) * Math.PI / 180))
    .multiply(new THREE.Matrix4().makeTranslation(-0.5, -0.5, -0.5))
  const transform = new THREE.Matrix4().makeTranslation(0, 0.5625, 0)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
    .multiply(about)
  const group = new THREE.Group()
  group.add(new THREE.Mesh(modelGeometry(BED_PARTS[part], [64, 64], transform), material))
  return group
}

// UV rotation by Y-axis facing direction: default orientation has front face at +Z (south)
const FACING_ROTATION = { south: 0, north: Math.PI, east: -Math.PI / 2, west: Math.PI / 2 }

// A sign, as net.minecraft.client.renderer.blockentity.StandingSignRenderer draws it: a board, on a
// stick when it stands (createSignLayer, on a 64x32 texture), scaled by two thirds and turned to its
// rotation, or hung low on the wall it is on. (Without the game's models: its text needs their placing, signText.js.)
const SIGN_BOARD = { texOffs: [0, 0], box: [-12, -14, -1, 24, 12, 2] }
const SIGN_STICK = { texOffs: [0, 14], box: [-1, -2, -1, 2, 14, 2] }

function makeSignGroup (wall) {
  return (material, properties = {}) => {
    // a standing sign has sixteen rotations of 22.5 degrees; a wall sign its facing's yaw
    const angle = wall ? (FACING_YAW[properties.facing] ?? 180) : Number(properties.rotation ?? 0) * 22.5
    const transform = new THREE.Matrix4().makeTranslation(0.5, 0.5, 0.5)
      .multiply(new THREE.Matrix4().makeRotationY(-angle * Math.PI / 180))
    if (wall) transform.multiply(new THREE.Matrix4().makeTranslation(0, -0.3125, -0.4375))
    transform.multiply(new THREE.Matrix4().makeScale(2 / 3, -2 / 3, -2 / 3))
    const group = new THREE.Group()
    group.add(new THREE.Mesh(modelGeometry(wall ? [SIGN_BOARD] : [SIGN_BOARD, SIGN_STICK], [64, 32], transform), material))
    return group
  }
}

// A chest, as net.minecraft.client.model.object.chest.ChestModel defines it (createSingleBodyLayer and
// the two halves of a double chest: a body, a lid and a lock, on a 64x64 texture), turned by
// ChestRenderer.createModelTransformation for the way it faces. The mesh's origin is the block's corner.
const LID = { offset: [0, 9, 1] }
const CHEST_PARTS = {
  single: [
    { texOffs: [0, 19], box: [1, 0, 1, 14, 10, 14] },
    { texOffs: [0, 0], box: [1, 0, 0, 14, 5, 14], pose: LID },
    { texOffs: [0, 0], box: [7, -2, 14, 2, 4, 1], pose: LID }
  ],
  right: [
    { texOffs: [0, 19], box: [1, 0, 1, 15, 10, 14], except: ['east'] },
    { texOffs: [0, 0], box: [1, 0, 0, 15, 5, 14], except: ['east'], pose: LID },
    { texOffs: [0, 0], box: [15, -2, 14, 1, 4, 1], except: ['east'], pose: LID }
  ],
  left: [
    { texOffs: [0, 19], box: [0, 0, 1, 15, 10, 14], except: ['west'] },
    { texOffs: [0, 0], box: [0, 0, 0, 15, 5, 14], except: ['west'], pose: LID },
    { texOffs: [0, 0], box: [0, -2, 14, 1, 4, 1], except: ['west'], pose: LID }
  ]
}

function makeChestGroup (material, properties = {}) {
  const type = CHEST_PARTS[properties.type] ? properties.type : 'single'
  const yaw = FACING_YAW[properties.facing] ?? 180
  // a turn of minus the facing's yaw about the upright through the block's middle
  const transform = new THREE.Matrix4().makeTranslation(0.5, 0, 0.5)
    .multiply(new THREE.Matrix4().makeRotationY(-yaw * Math.PI / 180))
    .multiply(new THREE.Matrix4().makeTranslation(-0.5, 0, -0.5))
  return hingedGroup(CHEST_PARTS[type], ['bottom', 'lid', 'lock'], transform, material)
}

// A model whose parts can move (blockAnimations.js): each stands in a group of its own at its pose's
// offset. `gameModel` holds them by name, as a model of the models file does.
function hingedGroup (parts, names, transform, material) {
  const group = new THREE.Group()
  const posed = new THREE.Group()
  posed.matrixAutoUpdate = false
  posed.matrix.copy(transform)
  group.add(posed)
  group.gameModel = { parts: {}, moving: [], posed: [posed] }
  parts.forEach((part, index) => {
    const hinge = new THREE.Group()
    const [x, y, z] = part.pose?.offset ?? [0, 0, 0]
    hinge.position.set(x / 16, y / 16, z / 16)
    hinge.add(new THREE.Mesh(modelGeometry([{ ...part, pose: undefined }], [64, 64]), material))
    posed.add(hinge)
    group.gameModel.parts[names[index]] = [hinge]
  })
  return group
}

// A shulker box, as net.minecraft.client.renderer.blockentity.ShulkerBoxRenderer draws it: the lid
// and the base of ShulkerModel (on a 64x64 texture), turned to the way the box faces
// (Direction.getRotation) and flipped into the game's model space.
const SHULKER_PARTS = [
  { texOffs: [0, 0], box: [-8, -16, -8, 16, 12, 16], pose: { offset: [0, 24, 0] } },
  { texOffs: [0, 28], box: [-8, -8, -8, 16, 8, 16], pose: { offset: [0, 24, 0] } }
]
// Direction.getRotation as Euler angles [x, y, z] applied x, then y, then z
const DIRECTION_ROTATION = {
  up: [0, 0, 0],
  down: [Math.PI, 0, 0],
  north: [Math.PI / 2, 0, Math.PI],
  south: [Math.PI / 2, 0, 0],
  west: [Math.PI / 2, 0, Math.PI / 2],
  east: [Math.PI / 2, 0, -Math.PI / 2]
}

function makeShulkerGroup (material, properties = {}) {
  const turn = DIRECTION_ROTATION[properties.facing] ?? DIRECTION_ROTATION.up
  const transform = new THREE.Matrix4().makeTranslation(0.5, 0.5, 0.5)
    .multiply(new THREE.Matrix4().makeScale(0.9995, 0.9995, 0.9995))
    // Quaternionf.rotationXYZ: the rotation about x is applied to a vector first
    .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(turn[0], turn[1], turn[2], 'ZYX')))
    .multiply(new THREE.Matrix4().makeScale(1, -1, -1))
    .multiply(new THREE.Matrix4().makeTranslation(0, -1, 0))
  return hingedGroup(SHULKER_PARTS, ['lid', 'base'], transform, material)
}

// Maps block name → { texPath, makeGroup }
function getEntityConfig (blockName, version, properties = {}) {
  // the halves of a double chest have textures of their own
  const half = properties.type === 'left' || properties.type === 'right' ? `_${properties.type}` : ''
  if (blockName === 'chest') {
    return { texPath: `textures/${version}/entity/chest/normal${half}.png`, makeGroup: makeChestGroup, placed: true }
  }
  if (blockName === 'trapped_chest') {
    return { texPath: `textures/${version}/entity/chest/trapped${half}.png`, makeGroup: makeChestGroup, placed: true }
  }
  if (blockName === 'ender_chest') {
    return { texPath: `textures/${version}/entity/chest/ender.png`, makeGroup: makeChestGroup, placed: true }
  }
  if (blockName.endsWith('_wall_sign') && !blockName.includes('hanging')) {
    return { texPath: `textures/${version}/entity/signs/${blockName.slice(0, -'_wall_sign'.length)}.png`, makeGroup: makeSignGroup(true), placed: true }
  }
  if (blockName.endsWith('_sign') && !blockName.includes('hanging')) {
    return { texPath: `textures/${version}/entity/signs/${blockName.slice(0, -'_sign'.length)}.png`, makeGroup: makeSignGroup(false), placed: true }
  }
  if (blockName.endsWith('_bed')) {
    // placed: the model carries its own position within the block and its own turn
    return { texPath: `textures/${version}/entity/bed/${blockName.slice(0, -'_bed'.length)}.png`, makeGroup: makeBedGroup, placed: true }
  }
  // Shulker boxes — colour suffix maps to texture file name
  const SHULKER_TEX = {
    shulker_box: 'shulker',
    white_shulker_box: 'shulker_white',
    orange_shulker_box: 'shulker_orange',
    magenta_shulker_box: 'shulker_magenta',
    light_blue_shulker_box: 'shulker_light_blue',
    yellow_shulker_box: 'shulker_yellow',
    lime_shulker_box: 'shulker_lime',
    pink_shulker_box: 'shulker_pink',
    gray_shulker_box: 'shulker_gray',
    light_gray_shulker_box: 'shulker_light_gray',
    cyan_shulker_box: 'shulker_cyan',
    purple_shulker_box: 'shulker_purple',
    blue_shulker_box: 'shulker_blue',
    brown_shulker_box: 'shulker_brown',
    green_shulker_box: 'shulker_green',
    red_shulker_box: 'shulker_red',
    black_shulker_box: 'shulker_black'
  }
  if (SHULKER_TEX[blockName]) {
    return {
      texPath: `textures/${version}/entity/shulker/${SHULKER_TEX[blockName]}.png`,
      makeGroup: makeShulkerGroup,
      placed: true
    }
  }
  return null
}

// The enchanting table's book in a still picture that says nothing of it: shut, as it is when the server's
// ticks are frozen (its time at 1, as everything's is)
const BOOK_AT_REST = [1, 0, 0, 0]

class BlockEntities {
  constructor (scene, version) {
    this.scene = scene
    this.version = version
    this.meshes = {} // posKey → THREE.Group
    this.colKeys = {} // chunkKey → Set<posKey>
    this.materials = {} // texPath → THREE.MeshLambertMaterial
    // What moves: posKey → { animation, clock, pos, properties, partial, moving }
    this.clocks = new Map()
    this.lastAnimate = performance.now()
    // A still picture's moment (Entities.hold): { lid: 0..1, bell: [ticks, side], pot: 0..1, book: [time, flip, open, turn] }
    this.still = false
    this.hold = null
    // The world's age in ticks, as last told (`gameTime`), and when (`toldAt`): banners sway by it
    this.gameTime = 0
    this.toldAt = performance.now()
    // What signs say and banners show (their block entities' data), by posKey, kept for when their block comes
    // or changes
    this.blockData = new Map()
  }

  setVersion (version) {
    this.version = version
    this.clear()
  }

  // `data`: the block entity's NBT, where it is known (what a sign says)
  setBlock (pos, blockName, properties, data) {
    const posKey = `${pos.x},${pos.y},${pos.z}`
    this._remove(posKey)
    if (data !== undefined && holdsData(blockName)) this.blockData.set(posKey, data)
    const animation = blockAnimation(blockName)
    // (a block that is only told of again, its chunk sent anew, goes on with what it was doing)
    const before = this.clocks.get(posKey)
    if (!animation) this.clocks.delete(posKey)
    else this.clocks.set(posKey, { animation, clock: before?.animation === animation ? before.clock : new animation.Clock(), pos: { x: pos.x, y: pos.y, z: pos.z }, half: otherHalf(properties), partial: 0, moving: true })

    // What the game's own renderer draws for this state, where the game's models are loaded (banners,
    // heads, bells, pots, hanging signs, books, and the shapes below as the game has them)
    const states = {}
    for (const [key, value] of Object.entries(properties ?? {})) states[key] = String(value)
    // (a campfire itself is a block the mesher draws: here only what cooks on it, an empty group for nothing)
    if (blockName.endsWith('campfire')) {
      const items = campfireItems(this.blockData.get(posKey), states.facing, this.version) ?? new THREE.Group()
      // (which of its four slots hold something: they smoke as they cook)
      const held = plain(this.blockData.get(posKey))?.Items
      items.cooking = [0, 1, 2, 3].map((slot) => Array.isArray(held) && held.some((item) => item?.Slot === slot && item.id))
      items.lightAt = { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 }
      items.position.set(pos.x, pos.y, pos.z)
      items.blockName = blockName
      items.properties = properties
      this._add(pos, posKey, items)
      return
    }
    const game = gameBlockMesh(blockName, states, this.version, this.blockData.get(posKey))
    if (game) {
      game.lightAt = { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 }
      game.position.set(pos.x, pos.y, pos.z)
      game.blockName = blockName
      game.properties = properties
      game.states = states
      this._add(pos, posKey, game)
      this._write(posKey)
      return
    }
    const config = getEntityConfig(blockName, this.version, properties ?? {})
    if (!config) return

    this._getMaterial(config.texPath, (shared) => {
      // a material of its own, so that it can take the light where the block stands (setLight)
      const material = shared.clone()
      const group = config.makeGroup(material, properties)
      group.lightMaterial = material
      group.lightAt = { x: pos.x + 0.5, y: pos.y + 0.5, z: pos.z + 0.5 }
      if (config.placed) {
        group.position.set(pos.x, pos.y, pos.z)
      } else {
        group.position.set(pos.x + 0.5, pos.y, pos.z + 0.5)
        const facing = properties && properties.facing
        if (facing && FACING_ROTATION[facing] !== undefined) {
          group.rotation.y = FACING_ROTATION[facing]
        }
      }

      this._add(pos, posKey, group)
    })
  }

  // What a block entity holds has come or changed (a sign's text, a banner's patterns): `data` its NBT
  setData (pos, data) {
    const at = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) }
    const posKey = `${at.x},${at.y},${at.z}`
    const group = this.meshes[posKey]
    if (group && !holdsData(group.blockName ?? '')) return
    this.blockData.set(posKey, data)
    if (!group) return
    // (a banner is built anew with its patterns, a sign has its text written again)
    if (isSign(group.blockName)) this._write(posKey)
    else this.setBlock(at, group.blockName, group.properties)
  }

  // Write a sign's text on it, anew
  _write (posKey) {
    const group = this.meshes[posKey]
    if (!group || !isSign(group.blockName ?? '')) return
    if (group.signText) {
      group.remove(group.signText)
      disposeSignText(group.signText)
      delete group.signText
    }
    const data = this.blockData.get(posKey)
    if (data === undefined) return
    const text = signTextGroup(group.blockName, group.states, data, this.version)
    if (!text) return
    group.signText = text
    group.add(text)
  }

  // Show what depends on how far the camera is (the outlines of glowing sign text)
  nearCamera (position) {
    const meshes = this.meshes
    for (const key in meshes) {
      const group = meshes[key]
      if (group.signText) showOutlines(group.signText, group.lightAt, position)
    }
  }

  _add (pos, posKey, group) {
    this.meshes[posKey] = group
    this.scene.add(group)
    const chunkKey = `${Math.floor(pos.x / 16) * 16},${Math.floor(pos.z / 16) * 16}`
    if (!this.colKeys[chunkKey]) this.colKeys[chunkKey] = new Set()
    this.colKeys[chunkKey].add(posKey)
  }

  removeBlock (pos) {
    this._remove(`${pos.x},${pos.y},${pos.z}`)
    this.clocks.delete(`${pos.x},${pos.y},${pos.z}`)
    this.blockData.delete(`${pos.x},${pos.y},${pos.z}`)
  }

  // Something happened to a block (the server's block event: an action and its number): a chest is opened,
  // a bell is rung
  act (pos, action, param) {
    const moved = this.clocks.get(`${pos.x},${pos.y},${pos.z}`)
    if (!moved) return
    moved.clock.act(action, param)
    moved.moving = true
    // (the other half of a double chest opens with this one)
    const other = this._otherHalf(moved)
    if (other) other.moving = true
  }

  _otherHalf ({ half, pos }) {
    return half ? this.clocks.get(`${pos.x + half[0]},${pos.y},${pos.z + half[1]}`) : undefined
  }

  // The world's age in ticks (the server's time packets), which banners sway by
  setGameTime (gameTime) {
    this.gameTime = Number(gameTime) || 0
    this.toldAt = performance.now()
  }

  // Let time go by for what moves. `nearest(x, y, z)`: the nearest player within three blocks of a place,
  // from it ([x, z]), or null.
  animate (nearest = () => null) {
    const now = performance.now()
    this._sway(now)
    const ticks = Math.min(200, (now - this.lastAnimate) / 50)
    this.lastAnimate = now
    // Every clock first, then every pose: the halves of a double chest look at each other's
    for (const moved of this.clocks.values()) {
      if (!moved.moving) continue
      moved.partial += ticks
      while (moved.partial >= 1) {
        moved.partial--
        const { x, y, z } = moved.pos
        moved.running = moved.animation.hold === 'book' ? moved.clock.tick(nearest(x + 0.5, y + 0.5, z + 0.5)) : moved.clock.tick()
      }
    }
    for (const [posKey, moved] of this.clocks) {
      const model = this.meshes[posKey]?.gameModel
      if (!model) continue
      const held = this.still ? this.hold?.[moved.animation.hold] ?? (moved.animation.hold === 'book' ? BOOK_AT_REST : undefined) : undefined
      if (held !== undefined) {
        moved.animation.pose(model, held)
        moved.moving = true
        continue
      }
      if (!moved.moving) continue
      let at = moved.clock.at(moved.partial)
      const other = this._otherHalf(moved)
      // (ChestBlock.opennessCombiner: a double chest is as open as the half that is open further)
      if (other) at = Math.max(at, other.clock.at(other.partial))
      moved.animation.pose(model, at)
      if (moved.running === false) {
        moved.moving = !!other && other.running !== false && other.moving
        moved.partial = 0
      }
    }
  }

  // Sway every banner's flag (BannerRenderer.extractRenderState's phase, from where it is and the world's age;
  // BannerFlagModel.setupAnim). A still picture holds the age it was given.
  _sway (now) {
    const age = this.still ? this.gameTime : this.gameTime + (now - this.toldAt) / 50
    const whole = Math.floor(age)
    const partial = age - whole
    const meshes = this.meshes
    for (const key in meshes) {
      const group = meshes[key]
      const blockName = group.blockName
      const flags = blockName && blockName.endsWith('banner') ? group.gameModel?.parts.flag : undefined
      if (!flags) continue
      const at = group.position
      const phase = ((((at.x * 7 + at.y * 9 + at.z * 13 + whole) % 100) + 100) % 100 + partial) / 100
      const xRot = (-0.0125 + 0.01 * Math.cos(Math.PI * 2 * phase)) * Math.PI
      for (let i = 0; i < flags.length; i++) flags[i].rotation.x = xRot
    }
  }

  // Tint every block entity by the light of the block it is in. The game draws them as it draws
  // entities (BlockEntityRenderDispatcher: the lightmap for LevelRenderer.getLightCoords at the block's
  // own position, under the two fixed lights that shading.js gives every Lambert material).
  // `colorAt(pos, emission)`: the light's colour at a place, `emission` the least block and sky light (text
  // that glows is drawn at full light, 15)
  setLight (colorAt) {
    const meshes = this.meshes
    for (const key in meshes) {
      const group = meshes[key]
      const color = colorAt(group.lightAt)
      if (!color) continue
      if (group.lightMaterial) group.lightMaterial.color.setRGB(color[0], color[1], color[2])
      else {
        // (a game model: each layer has its own material, some with a tint of their own, some that glow)
        let full
        group.traverse((part) => {
          const material = part.material
          if (!material || material.userData.bright) return
          const tint = material.userData.tint
          const light = material.userData.emission ? (full = full ?? colorAt(group.lightAt, material.userData.emission) ?? color) : color
          if (tint) material.color.setRGB(light[0] * tint[0], light[1] * tint[1], light[2] * tint[2])
          else material.color.setRGB(light[0], light[1], light[2])
        })
      }
    }
  }

  removeColumn (x, z) {
    const chunkKey = `${x},${z}`
    const keys = this.colKeys[chunkKey]
    if (keys) {
      for (const key of keys) {
        this._remove(key)
        this.clocks.delete(key)
        this.blockData.delete(key)
      }
      delete this.colKeys[chunkKey]
    }
  }

  clear () {
    for (const key of Object.keys(this.meshes)) this._remove(key)
    this.colKeys = {}
    this.clocks.clear()
    this.blockData.clear()
  }

  _remove (posKey) {
    const group = this.meshes[posKey]
    if (!group) return
    this.scene.remove(group)
    if (group.signText) disposeSignText(group.signText)
    dispose3(group)
    delete this.meshes[posKey]
  }

  _getMaterial (texPath, cb) {
    if (this.materials[texPath]) {
      cb(this.materials[texPath])
      return
    }
    loadTexture(texPath, (texture) => {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.flipY = false
      const mat = new THREE.MeshLambertMaterial({ map: texture })
      this.materials[texPath] = mat
      cb(mat)
    })
  }
}

module.exports = { BlockEntities, isBlockEntity, holdsData, BLOCK_ENTITY_NAMES, campfireItems }
