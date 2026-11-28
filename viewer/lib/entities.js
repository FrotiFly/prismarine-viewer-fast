const THREE = require('three')
const TWEEN = require('@tweenjs/tween.js')

const Entity = require('./entity/Entity')
const { getItemMesh, animateItem } = require('./entity/Item')
const { dispose3 } = require('./dispose')
const { hasGameModel, gameModelFar, gameModelBox, variantNames, gameEntityMesh, poseGameModel, rotateGameModelPart, addArmour, faceGameModel } = require('./gameModels')

const { createCanvas } = require('canvas')

const unknownTypes = new Set()

// The built-in registries the wire numbers villagers by (net.minecraft.world.entity.npc.villager
// VillagerType and VillagerProfession, in the order they are registered)
const VILLAGER_TYPES = ['desert', 'jungle', 'plains', 'savanna', 'snow', 'swamp', 'taiga']
const VILLAGER_PROFESSIONS = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith']
// Types whose `variant` metadata is a member of a data pack registry
const REGISTRY_VARIANTS = new Set(['cat', 'wolf', 'cow', 'pig', 'chicken', 'frog'])
const NUMBERED_VARIANTS = new Set(['llama', 'trader_llama', 'parrot', 'axolotl'])

// A registry member's number as entity metadata carries it (a bare number, or { variantId })
function registryIndex (value) {
  if (typeof value === 'number') return value
  if (value && typeof value === 'object') return value.variantId ?? value.id
  return undefined
}

/**
 * The game model (gameModels.js) for an entity of a type with this look-deciding metadata
 * (worldView.js's `meta`), most particular first: `sheep#c14#baby`, else `sheep#baby`, else `sheep`.
 * Undefined when the game's models have none.
 */
function gameModelKey (name, meta = {}) {
  const baby = meta.baby ? '#baby' : ''
  const looks = []
  if (name === 'sheep' && typeof meta.wool === 'number') {
    // Sheep: the low four bits are the wool's colour, 16 is shorn
    looks.push((meta.wool & 16) ? '#sheared' : `#c${meta.wool & 15}`)
  } else if ((name === 'villager' || name === 'zombie_villager') && meta.villager_data) {
    const data = meta.villager_data
    looks.push(`#${VILLAGER_TYPES[data.villagerType ?? data.type]}#${VILLAGER_PROFESSIONS[data.villagerProfession ?? data.profession]}`)
  } else if (name === 'horse' && typeof meta.type_variant === 'number') {
    // Horse.getTypeVariant: the low byte is the coat
    looks.push(`#${meta.type_variant & 255}`)
  } else if (REGISTRY_VARIANTS.has(name) && registryIndex(meta.variant) !== undefined) {
    looks.push(`#${variantNames(name)[registryIndex(meta.variant)]}`)
  } else if (NUMBERED_VARIANTS.has(name) && typeof meta.variant === 'number') {
    looks.push(`#${meta.variant}`)
  } else if (name === 'painting' && registryIndex(meta.painting_variant) !== undefined) {
    looks.push(`#${variantNames(name)[registryIndex(meta.painting_variant)]}`)
  } else if (name === 'rabbit' && typeof meta.type === 'number') {
    looks.push(`#${meta.type}`)
  } else if ((name === 'slime' || name === 'magma_cube') && typeof meta.size === 'number') {
    looks.push(`#${meta.size - 1}`)
  } else if (name === 'armor_stand' && typeof meta.client_flags === 'number') {
    // ArmorStand: 1 small, 4 arms, 8 no base plate
    const flags = meta.client_flags
    looks.push(`${flags & 4 ? '#arms' : ''}${flags & 8 ? '#nobase' : ''}${flags & 1 ? '#small' : ''}`)
  }
  const keys = [...looks.map(look => name + look + baby), ...looks.map(look => name + look), name + baby, name]
  return keys.find(hasGameModel)
}

/**
 * How far off an entity is still drawn, in blocks, as the game decides it (Entity.shouldRenderAtSqrDistance):
 * what the game's models file says for its type where there is one, else the rule most types have, 64
 * times the mean side of its box. Times `viewScale` (Options: the render distance over 8 chunks, held
 * between 1 and 2.5, times the Entity Distance setting). A dropped item, a quarter of a block across,
 * is gone at 16 blocks.
 */
function drawDistance (name, width, height, viewScale = 1) {
  const far = (name && gameModelFar(name)) ?? ((2 * (width ?? 1) + (height ?? 1)) / 3) * 64
  return far * viewScale
}

// Entities that hang on a block: the server sends the block they are in, not where they are
const HANGING = new Set(['item_frame', 'glow_item_frame', 'painting'])

/**
 * Where a hanging entity is, from the block the server names for it, as the game works it out
 * (BlockAttachedEntity.recalculateBoundingBox with ItemFrame.createBoundingBox and
 * Painting.calculateBoundingBox): the block's middle moved 0.46875 back against the wall, and a painting
 * of even width or height half a block to its left or up. `yaw` and `pitch` are the viewer's (a frame on
 * a floor or a ceiling looks straight up or down); `box` is the entity's size facing south.
 */
function hangingPosition (name, block, yaw = 0, pitch = 0, box) {
  const vertical = Math.abs(pitch) > 1
  const facing = vertical ? [0, Math.sign(pitch), 0] : [Math.round(-Math.sin(yaw)), 0, Math.round(-Math.cos(yaw))]
  const at = [Math.floor(block.x) + 0.5 - facing[0] * 0.46875, Math.floor(block.y) + 0.5 - facing[1] * 0.46875, Math.floor(block.z) + 0.5 - facing[2] * 0.46875]
  if (name === 'painting' && box && !vertical) {
    // (Direction.getCounterClockWise of the way it faces)
    const left = [facing[2], 0, -facing[0]]
    const across = Math.round(box[0]) % 2 === 0 ? 0.5 : 0
    at[0] += left[0] * across
    at[2] += left[2] * across
    if (Math.round(box[1]) % 2 === 0) at[1] += 0.5
  }
  return { x: at[0], y: at[1], z: at[2] }
}

// An armour stand's pose metadata and the model parts each turns (ArmorStandModel.setupAnim: the sticks
// turn with the body)
const STAND_POSES = {
  head_pose: ['head'],
  body_pose: ['body', 'left_body_stick', 'right_body_stick', 'shoulder_stick'],
  left_arm_pose: ['left_arm'],
  right_arm_pose: ['right_arm'],
  left_leg_pose: ['left_leg'],
  right_leg_pose: ['right_leg']
}

// mineflayer's equipment slots that are armour, and the piece of each
const ARMOUR_SLOTS = { 5: ['head', /^(.*)_helmet$/], 4: ['chest', /^(.*)_chestplate$/], 3: ['legs', /^(.*)_leggings$/], 2: ['feet', /^(.*)_boots$/] }

// Dress a game model in the armour its entity wears (`equipment`: item names by mineflayer's slots)
function wearArmour (mesh, equipment = [], version) {
  if (!mesh.armour) mesh.armour = {}
  for (const [index, [slot, pattern]] of Object.entries(ARMOUR_SLOTS)) {
    const item = equipment[index] ?? null
    const worn = mesh.armour[slot]
    if ((worn ? worn.item : null) === item) continue
    if (worn && worn.added) {
      worn.added.parent.remove(worn.added)
      worn.added.dispose()
    }
    const match = item ? pattern.exec(item) : null
    mesh.armour[slot] = { item, added: match ? addArmour(mesh, `armor#${match[1]}`, slot, version) : null }
  }
}

// What an entity's metadata and equipment do to a game model beyond choosing it
function applyLook (mesh, entity) {
  const meta = entity.meta ?? {}
  if (entity.equipment || mesh.armour) wearArmour(mesh, entity.equipment, entity.version)
  if (entity.name === 'armor_stand') {
    for (const [key, parts] of Object.entries(STAND_POSES)) {
      const pose = meta[key]
      if (!pose) continue
      // (net.minecraft.core.Rotations x, y, z, which minecraft-protocol names pitch, yaw, roll)
      for (const part of parts) rotateGameModelPart(mesh, part, [pose.pitch ?? pose.x ?? 0, pose.yaw ?? pose.y ?? 0, pose.roll ?? pose.z ?? 0])
    }
  }
  if ((entity.name === 'item_frame' || entity.name === 'glow_item_frame') && mesh.framed !== (entity.frameItem ?? null) + ':' + (meta.rotation ?? 0)) {
    mesh.framed = (entity.frameItem ?? null) + ':' + (meta.rotation ?? 0)
    if (mesh.framedItem) {
      mesh.framedItem.parent.remove(mesh.framedItem)
      dispose3(mesh.framedItem)
      mesh.framedItem = null
    }
    if (entity.frameItem) {
      // ItemFrameRenderer.submit, for a frame facing south as the model is: out to the wall's face
      // (0.46875), turned half round, back by 0.4375, turned an eighth for each step of the item's
      // rotation, at half size
      const item = getItemMesh(entity.frameItem, entity.version, () => new THREE.Object3D(), 'fixed')
      const holder = new THREE.Group()
      holder.position.set(0, 0, 0.46875)
      holder.rotation.set(0, Math.PI, 0)
      const inner = new THREE.Group()
      inner.position.set(0, 0, 0.4375)
      inner.rotation.set(0, 0, (meta.rotation ?? 0) * Math.PI / 4)
      inner.scale.setScalar(0.5)
      inner.add(item)
      holder.add(inner)
      holder.dispose = () => dispose3(item)
      mesh.children[0].add(holder)
      mesh.framedItem = holder
    }
  }
}

function getEntityMesh (entity, scene, version) {
  // A dropped item is its own item's model, and the stack only arrives after the spawn.
  if (entity.itemName) return getItemMesh(entity.itemName, version, () => missingModel(entity))
  if (entity.name === 'item') return null
  // The game's own model where the game's models have been loaded
  const key = entity.name && entity.name !== 'player' ? gameModelKey(entity.name, entity.meta) : undefined
  if (key) {
    const mesh = gameEntityMesh(key, version)
    mesh.modelKey = key
    if (mesh.gameModel.moving.some(part => part.walk)) mesh.walk = { lastPos: null, speed: 0, pos: 0, age: 0, riding: false }
    return mesh
  }
  if (entity.name) {
    try {
      const textures = {}
      if (entity.skin) textures.default = entity.skin
      // (a player without a skin of their own: the game's default skin for their UUID)
      else if (entity.name === 'player' && entity.defaultSkin) textures.default = `textures/${version}/entity/player/${entity.skinModel === 'slim' ? 'slim' : 'wide'}/${entity.defaultSkin}.png`
      if (entity.cape) textures.cape = entity.cape
      const model = entity.name === 'player' && entity.skinModel === 'slim' ? 'player_slim' : entity.name
      const e = new Entity('1.16.4', model, scene, textures)

      if (entity.username !== undefined) {
        const canvas = createCanvas(500, 100)

        const ctx = canvas.getContext('2d')
        ctx.font = '50pt Arial'
        ctx.fillStyle = '#000000'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'top'

        const txt = entity.username
        ctx.fillText(txt, 100, 0)

        const tex = new THREE.Texture(canvas)
        tex.needsUpdate = true
        const spriteMat = new THREE.SpriteMaterial({ map: tex })
        const sprite = new THREE.Sprite(spriteMat)
        sprite.position.y += entity.height + 0.6

        e.mesh.add(sprite)
        e.mesh.nameTag = sprite
      }
      const limbs = {}
      for (const name of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) limbs[name] = e.mesh.getObjectByName(name)
      if (Object.values(limbs).every(Boolean)) {
        e.mesh.walk = { limbs, lastPos: null, speed: 0, pos: 0, age: 0, riding: false, zombieArms: zombieArmMobs.has(entity.name) }
      }

      return e.mesh
    } catch (err) {
      // An entity type with no model here is drawn as a plain box: say so once per type, not with a
      // stack trace every time one comes into view
      if (!unknownTypes.has(entity.name)) {
        unknownTypes.add(entity.name)
        console.log(`prismarine-viewer: no model for entity "${entity.name}" (${err.message}); drawing a box`)
      }
    }
  }

  return missingModel(entity)
}

function missingModel (entity) {
  const geometry = new THREE.BoxGeometry(entity.width, entity.height, entity.width)
  geometry.translate(0, entity.height / 2, 0)
  const material = new THREE.MeshBasicMaterial({ color: 0xff00ff })
  const cube = new THREE.Mesh(geometry, material)
  return cube
}

const zombieArmMobs = new Set(['zombie', 'husk', 'drowned', 'zombie_villager', 'zombified_piglin'])

// Vanilla rotations are in a y-down model space; this model is y-up, so x and z angles are negated
function animateWalk (mesh, ticks) {
  const w = mesh.walk
  const lastPos = w.lastPos
  w.lastPos = mesh.position.clone()
  w.age += ticks
  if (!lastPos) return

  if (w.riding) {
    w.speed = 0
    w.pos = 0
  } else {
    const moved = Math.hypot(mesh.position.x - lastPos.x, mesh.position.z - lastPos.z)
    const target = Math.min(1, moved / ticks * 4)
    w.speed += (target - w.speed) * (1 - Math.pow(0.6, ticks))
    w.pos += w.speed * ticks
  }

  if (mesh.gameModel) {
    // (the game's own swing, as the model file has it at each phase of the cycle)
    poseGameModel(mesh, { walkPos: w.pos, walkSpeed: w.speed })
    return
  }
  const { leftArm, rightArm, leftLeg, rightLeg } = w.limbs
  const { speed, pos } = w
  const t = pos * 0.6662
  leftArm.rotation.set(-Math.cos(t) * speed, 0, 0)
  rightArm.rotation.set(-Math.cos(t + Math.PI) * speed, 0, 0)
  leftLeg.rotation.set(-Math.cos(t + Math.PI) * 1.4 * speed, -0.005, 0.005)
  rightLeg.rotation.set(-Math.cos(t) * 1.4 * speed, 0.005, -0.005)
  if (w.riding) {
    leftArm.rotation.x += Math.PI / 5
    rightArm.rotation.x += Math.PI / 5
    leftLeg.rotation.set(1.4137167, -Math.PI / 10, 0.07853982)
    rightLeg.rotation.set(1.4137167, Math.PI / 10, -0.07853982)
  }

  if (w.zombieArms) {
    const age = w.age
    leftArm.rotation.set(Math.PI / 2.25 + Math.sin(age * 0.067) * 0.05, 0.1, Math.cos(age * 0.09) * 0.05 + 0.05)
    rightArm.rotation.set(Math.PI / 2.25 - Math.sin(age * 0.067) * 0.05, -0.1, -(Math.cos(age * 0.09) * 0.05 + 0.05))
  }
}

class Entities {
  constructor (scene) {
    this.scene = scene
    this.entities = {}
    // What the spawn said about each dropped item, since later partial updates carry only the id
    this.items = {}
    // What is known of each entity that has a game model: later updates carry only what changed
    this.known = {}
    this.lastAnimate = performance.now()
    // false hides players' name tags (the game hides them with the HUD)
    this.nameTags = true
    // true holds dropped items at the start of their spin and bob (for comparing pictures)
    this.stillItems = false
    // Entity.viewScale: stretches how far off entities are drawn (see drawDistance)
    this.viewScale = 1
  }

  setVersion (version) {
    this.version = version
    this.clear()
  }

  // `camera`: the camera the picture is taken with, for what always faces it
  animate (camera) {
    const now = performance.now()
    const ticks = (now - this.lastAnimate) / 50
    this.lastAnimate = now
    if (camera) {
      for (const mesh of Object.values(this.entities)) {
        if (mesh.gameModel) faceGameModel(mesh, camera)
        // (not drawn beyond its type's distance, as in the game)
        if (mesh.drawFar !== undefined) mesh.visible = mesh.position.distanceTo(camera.position) < mesh.drawFar * this.viewScale
      }
    }
    if (ticks === 0) return
    for (const mesh of Object.values(this.entities)) {
      if (mesh.walk) animateWalk(mesh, ticks)
      if (mesh.item) animateItem(mesh, ticks, this.stillItems)
    }
  }

  // Tint every entity by the light where it stands. `colorAt(position)` gives the colour its
  // materials are multiplied by: the lightmap for the light at its position (entity.vsh multiplies
  // the two fixed lights' shade, which shading.js gives every Lambert material, by that).
  setLight (colorAt) {
    for (const mesh of Object.values(this.entities)) {
      if (mesh.nameTag) mesh.nameTag.visible = this.nameTags
      const color = colorAt({ x: mesh.position.x, y: mesh.position.y + 0.5, z: mesh.position.z })
      if (!color) continue
      mesh.traverse((part) => {
        // (a name tag is a sprite hung on the entity and keeps its own brightness, as in the game)
        if (!part.material || !part.material.color || (part.isSprite && part.parent === mesh && mesh.walk)) return
        // (a game model's layer has a tint of its own under the light, and its glowing layers no light)
        const tint = part.material.userData.tint
        if (part.material.userData.bright) return
        if (tint) part.material.color.setRGB(color[0] * tint[0], color[1] * tint[1], color[2] * tint[2])
        else part.material.color.setRGB(color[0], color[1], color[2])
      })
    }
  }

  clear () {
    for (const mesh of Object.values(this.entities)) {
      this.scene.remove(mesh)
      dispose3(mesh)
    }
    this.entities = {}
    this.items = {}
    this.known = {}
  }

  update (entity) {
    if (entity.name === 'item') this.items[entity.id] = { name: entity.name, width: entity.width, height: entity.height }
    if (this.items[entity.id]) entity = { ...this.items[entity.id], ...entity }
    if (entity.delete) delete this.items[entity.id]
    if (entity.name && entity.name !== 'item' && entity.name !== 'player') this.known[entity.id] = { name: entity.name, width: entity.width, height: entity.height, meta: {} }
    const record = this.known[entity.id]
    if (record) {
      if (entity.meta) record.meta = { ...record.meta, ...entity.meta }
      if (entity.frameItem !== undefined) record.frameItem = entity.frameItem
      if (entity.equipment) record.equipment = entity.equipment
      for (const key of ['pos', 'yaw', 'pitch', 'headYaw']) if (entity[key] !== undefined) record[key] = entity[key]
      if (entity.delete) delete this.known[entity.id]
      // A look that calls for another model (a sheep shorn, a villager given a trade): build it anew
      const shown = this.entities[entity.id]
      if (shown && shown.gameModel && !entity.delete && gameModelKey(record.name, record.meta) !== shown.modelKey) {
        this.scene.remove(shown)
        dispose3(shown)
        delete this.entities[entity.id]
      }
      entity = { ...entity, name: record.name, width: record.width, height: record.height, meta: record.meta, frameItem: record.frameItem, equipment: record.equipment, version: this.version }
      if (HANGING.has(record.name) && record.pos) {
        const key = gameModelKey(record.name, record.meta)
        if (key) entity.pos = hangingPosition(record.name, record.pos, record.yaw, record.pitch, gameModelBox(key))
      }
      if (!this.entities[entity.id] && !entity.delete) entity = { ...entity, pos: entity.pos ?? record.pos, yaw: entity.yaw ?? record.yaw, pitch: entity.pitch ?? record.pitch, headYaw: entity.headYaw ?? record.headYaw }
    }

    // A dropped item's stack arrives after its spawn and can change; its mesh is that stack's model.
    const known = this.entities[entity.id]
    if (known && entity.itemName !== undefined && known.itemName !== entity.itemName) {
      this.scene.remove(known)
      dispose3(known)
      delete this.entities[entity.id]
    }
    if (!this.entities[entity.id]) {
      if (!entity.pos) return
      const mesh = getEntityMesh(entity, this.scene, this.version)
      if (!mesh) return
      mesh.itemName = entity.itemName
      // (by the model it was given where it has one: a painting's distance goes by its size)
      if (entity.name !== 'player') mesh.drawFar = drawDistance(mesh.modelKey ?? entity.name, entity.width, entity.height)
      mesh.head = mesh.getObjectByName ? mesh.getObjectByName('head') : undefined
      // AvatarRenderer.scale: the game draws players at 15/16 of their model
      if (entity.name === 'player' && mesh.scale) mesh.scale.setScalar(0.9375)
      this.entities[entity.id] = mesh
      this.scene.add(mesh)
      if (entity.pos) mesh.position.set(entity.pos.x, entity.pos.y, entity.pos.z)
      // (a model that replaces another stands as that one stood)
      if (mesh.gameModel && entity.yaw !== undefined && !mesh.gameModel.facesCamera) mesh.rotation.y = entity.yaw
    }

    const e = this.entities[entity.id]
    if (e.gameModel && !entity.delete) {
      applyLook(e, entity)
      if (record && (entity.pitch !== undefined || entity.headYaw !== undefined || entity.yaw !== undefined)) {
        // The viewer's yaw is pi less the game's and its pitch the game's negated: the head's yaw less
        // the body's, the way the game counts, is the body's less the head's here
        const turn = record.headYaw === undefined || record.yaw === undefined ? 0 : Math.atan2(Math.sin(record.yaw - record.headYaw), Math.cos(record.yaw - record.headYaw))
        poseGameModel(e, { headYaw: turn, headPitch: -(record.pitch ?? 0) })
      }
    }

    if (entity.delete) {
      this.scene.remove(e)
      dispose3(e)
      delete this.entities[entity.id]
    }

    if (entity.pos) {
      new TWEEN.Tween(e.position).to({ x: entity.pos.x, y: entity.pos.y, z: entity.pos.z }, 50).start()
    }
    if (e.walk) {
      if (entity.riding !== undefined) e.walk.riding = entity.riding
      if (entity.hurt) e.walk.speed = 1.5
    }
    if (entity.pitch !== undefined && e.head) {
      // The head nods with where the entity looks (the game's models turn the head part by the head's
      // pitch). `pitch` is positive looking up, which in this model is a positive turn about x.
      e.head.rotation.x = entity.pitch
    }
    if (record && HANGING.has(record.name)) {
      // A frame on a floor or a ceiling: ItemFrameRenderer turns it a quarter about x under its half turn
      const pitch = record.pitch ?? 0
      if (Math.abs(pitch) > 1) e.rotation.set(-Math.sign(pitch) * Math.PI / 2, Math.PI, 0)
      else e.rotation.set(0, record.yaw ?? 0, 0)
    } else if (e.gameModel && e.gameModel.facesCamera) {
      // (turned to the camera each frame, not by its own yaw)
    } else if (e.item) {
      // (a dropped item is turned by its spin alone: ItemEntityRenderer never reads the entity's yaw,
      // which the game sets at random for a dropped item and mineflayer gives as pi less the game's)
    } else if (entity.yaw) {
      const da = (entity.yaw - e.rotation.y) % (Math.PI * 2)
      const dy = 2 * da % (Math.PI * 2) - da
      new TWEEN.Tween(e.rotation).to({ y: e.rotation.y + dy }, 50).start()
    }
  }
}

module.exports = { Entities, gameModelKey, hangingPosition, drawDistance }
