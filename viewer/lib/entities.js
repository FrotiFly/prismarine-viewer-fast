const THREE = require('three')
const { boltGeometry, boltMaterial, Bolt } = require('./lightning')
const TWEEN = require('@tweenjs/tween.js')

const Entity = require('./entity/Entity')
const { getItemMesh, animateItem } = require('./entity/Item')
const { dispose3 } = require('./dispose')
const { gameEntity, hasGameModel, gameModelFar, gameModelBox, variantNames, gameEntityMesh, poseGameModel, showSkinParts, hangCape, flapCape, rotateGameModelPart, faceGameModel, REST_AGE, withTexture, texturePath, saddle, wearOnBody } = require('./gameModels')
const { flameMesh, faceFlames } = require('./entity/flame')
const { leashMesh, placeLeash, turnedOffset } = require('./entity/leash')
const { wearArmour, holdItems, thrustSpear, kineticOf, swingOf, undress, itemName, glints, lookOf, heldItemKey } = require('./wearing')
const { humanoidPose, armPoses } = require('./humanoid')
const { Living, fallen } = require('./living')
const { NameTag, tagHeight, tagKey } = require('./nameTag')
const { hurtOverlay } = require('./shading')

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
 * A mob that is about to strike or shoot has its arms up, by what it holds (`equipment`: zombie#aggressive,
 * skeleton#aggressive#bow). Undefined when the game's models have none.
 */
function gameModelKey (name, meta = {}, equipment) {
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
  } else if (name === 'pufferfish' && typeof meta.puff_state === 'number') {
    looks.push(`#${meta.puff_state}`)
  } else if (name === 'shulker' && typeof meta.color === 'number' && meta.color < 16) {
    looks.push(`#c${meta.color}`)
  } else if (name === 'tropical_fish' && typeof meta.type_variant === 'number') {
    // TropicalFish.packVariant: the shape in the low byte, the pattern in the next (its colours above them:
    // tropicalFishColours)
    looks.push(`#${meta.type_variant & 255}#${(meta.type_variant >> 8) & 255}`)
  } else if (name === 'armor_stand' && typeof meta.client_flags === 'number') {
    // ArmorStand: 1 small, 4 arms, 8 no base plate
    const flags = meta.client_flags
    looks.push(`${flags & 4 ? '#arms' : ''}${flags & 8 ? '#nobase' : ''}${flags & 1 ? '#small' : ''}`)
  }
  // (a tamed wolf, TamableAnimal's flags bit 4: its variant's tamed picture, and a collar)
  if (name === 'wolf' && typeof meta.flags === 'number' && (meta.flags & 4) !== 0) looks.unshift(looks.length > 0 ? `${looks[0]}#tame` : '#tame')
  const arms = raisedArms(name, meta, itemName(equipment?.[0]), equipment?.[0])
  const keys = [...arms.map(look => name + look + baby), ...arms.map(look => name + look), ...looks.map(look => name + look + baby), ...looks.map(look => name + look), name + baby, name]
  return keys.find(hasGameModel)
}

// The looks of a mob whose arms are posed by its anger and its weapon, most particular first
// (SkeletonModel, AnimationUtils.animateZombieArms, IllagerModel, PiglinModel; the mob flags' bit 4 is
// Mob.isAggressive)
const zombieArmMobs = new Set(['zombie', 'husk', 'drowned', 'zombie_villager', 'zombified_piglin'])

function raisedArms (name, meta, weapon, item) {
  // (AnimationUtils.animateZombieArms: a young one holding something lets its arms hang)
  if (zombieArmMobs.has(name) && meta.baby && weapon) return ['#armed']
  if (name === 'pillager') return weapon === 'crossbow' ? ['#crossbow'] : []
  if (name === 'piglin' && weapon === 'crossbow' && item.charged) return ['#charged']
  if (typeof meta.mob_flags !== 'number' || !(meta.mob_flags & 4)) return []
  if (name === 'piglin' || name === 'piglin_brute') return weapon && /_(sword|axe|spear)$/.test(weapon) ? ['#aggressive#melee'] : []
  if (weapon === 'bow' || weapon === 'trident') return [`#aggressive#${weapon}`, '#aggressive']
  return ['#aggressive']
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

// Dress a game model in what its entity wears and has in its hands. (What an item in use looks like changes
// as it is used: Entities.animate keeps that up.)
function dress (mesh, entity) {
  const meta = entity.meta ?? {}
  const equipment = entity.equipment
  if (equipment || mesh.armour) {
    const changed = wearArmour(mesh, equipment, entity.version, entity.cape)
    const chest = itemName(equipment?.[4])
    if (changed) hangCape(mesh, chest === 'elytra' ? 'wings' : /_chestplate$/.test(chest) ? 'armour' : undefined)
  }
  mesh.holds = { main: equipment?.[0] ?? null, off: equipment?.[1] ?? null, head: equipment?.[5] ?? null }
  // (Avatar: 0 is the left hand; Mob's flags have bit 2 for the left-handed)
  mesh.mainArm = meta.player_main_hand === 0 || (typeof meta.mob_flags === 'number' && (meta.mob_flags & 2)) ? 'left' : 'right'
  if (mesh.gameModel.avatar) showSkinParts(mesh, meta.player_mode_customisation ?? 127)
  holdWhat(mesh)
}

// Put into a mesh's hands what its entity holds at this moment (`use`: { using, useTicks })
function holdWhat (mesh, use = mesh.use ?? {}) {
  mesh.use = use
  if (mesh.holds) holdItems(mesh, mesh.holds, { mainArm: mesh.mainArm, ...use }, mesh.version)
}

// LivingEntity's flags: 1 is using an item, 2 with the off hand
function usedHand (meta = {}) {
  const flags = meta.living_entity_flags
  return typeof flags === 'number' && (flags & 1) ? (flags & 2 ? 'off' : 'main') : null
}

// Entity's flags: 2 is the sneak key held (which a name tag goes by), 32 invisible. The pose (5 is
// crouching) is what the body goes by.
const isSneaking = (meta = {}) => (Number(meta.shared_flags ?? 0) & 2) !== 0
const isInvisible = (meta = {}) => (Number(meta.shared_flags ?? 0) & 32) !== 0
// (1: on fire, which the client shows by its flames: Entity.isOnFire, displayFireAnimation; 64 glowing)
const isOnFire = (meta = {}) => (Number(meta.shared_flags ?? 0) & 1) !== 0
const isGlowing = (meta = {}) => (Number(meta.shared_flags ?? 0) & 64) !== 0
const CROUCHING = 5
const isCrouching = (meta = {}) => meta.pose === undefined ? isSneaking(meta) : meta.pose === CROUCHING || meta.pose === 'crouching'

// What an entity's metadata and equipment do to a game model beyond choosing it
function applyLook (mesh, entity) {
  const meta = entity.meta ?? {}
  dress(mesh, entity)
  if (entity.name === 'wolf') dressWolf(mesh, meta)
  // (a pet told to sit: TamableAnimal's flags bit 1)
  if (mesh.gameModel) mesh.gameModel.sitting = SITTERS.has(entity.name) && typeof meta.flags === 'number' && (meta.flags & 1) !== 0
  // (a saddle, in its slot: EquipmentSlot.SADDLE)
  saddle(mesh, entity.name, !!entity.equipment?.[7], entity.version)
  // (and what it wears on its body: EquipmentSlot.BODY)
  wearOnBody(mesh, entity.name, entity.equipment?.[6] ?? null, entity.version)
  if (entity.name === 'tropical_fish' && typeof meta.type_variant === 'number') {
    // the body takes the variant's base colour, the pattern its pattern's (TropicalFishRenderer, TropicalFishPatternLayer)
    const colours = [(meta.type_variant >> 16) & 255, (meta.type_variant >>> 24) & 255].map(dye => hexRgb(DYE_COLOURS[dye] ?? DYE_COLOURS[0]))
    mesh.traverse(({ material }) => {
      const colour = colours[material?.userData.layer]
      if (colour) material.userData.tint = colour
    })
  }
  // ExperienceOrbRenderer: the orb's picture is one of eleven, by how much it is worth (ExperienceOrb.getIcon); the
  // file's is the first
  if (entity.name === 'experience_orb' && typeof meta.value === 'number' && mesh.orbIcon !== orbIcon(meta.value)) {
    const shift = [(orbIcon(meta.value) % 4 - (mesh.orbIcon ?? 0) % 4) * 0.25, (Math.floor(orbIcon(meta.value) / 4) - Math.floor((mesh.orbIcon ?? 0) / 4)) * 0.25]
    mesh.orbIcon = orbIcon(meta.value)
    mesh.traverse(({ geometry }) => {
      const uv = geometry?.attributes.uv
      if (!uv) return
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + shift[0], uv.getY(i) + shift[1])
      uv.needsUpdate = true
    })
  }
  // PhantomRenderer.scale
  if (entity.name === 'phantom') mesh.children[0].scale.setScalar(1 + 0.15 * (meta.size ?? 0))
  if (entity.name === 'armor_stand') {
    for (const [key, parts] of Object.entries(STAND_POSES)) {
      const pose = meta[key]
      if (!pose) continue
      // (net.minecraft.core.Rotations x, y, z, which minecraft-protocol names pitch, yaw, roll)
      for (const part of parts) rotateGameModelPart(mesh, part, [pose.pitch ?? pose.x ?? 0, pose.yaw ?? pose.y ?? 0, pose.roll ?? pose.z ?? 0])
    }
  }
  const framing = JSON.stringify([entity.frameItem ?? null, meta.rotation ?? 0, entity.frameGlint, entity.frameLook])
  if ((entity.name === 'item_frame' || entity.name === 'glow_item_frame') && mesh.framed !== framing) {
    mesh.framed = framing
    if (mesh.framedItem) {
      mesh.framedItem.parent.remove(mesh.framedItem)
      dispose3(mesh.framedItem)
      mesh.framedItem = null
    }
    if (entity.frameItem) {
      // ItemFrameRenderer.submit, for a frame facing south as the model is: out to the wall's face
      // (0.46875), turned half round, back by 0.4375, turned an eighth for each step of the item's
      // rotation, at half size
      const shown = { name: entity.frameItem, glint: entity.frameGlint, ...entity.frameLook }
      const item = getItemMesh(heldItemKey(shown), entity.version, () => new THREE.Object3D(), 'fixed', { glint: glints(shown), patterned: lookOf(shown) })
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

// The file's model for an entity: a player's by the width of their arms, any other's by its metadata
function modelKey (entity) {
  if (entity.name !== 'player') return entity.name ? gameModelKey(entity.name, entity.meta, entity.equipment) : undefined
  return ['player#slim', 'player'].slice(entity.skinModel === 'slim' ? 0 : 1).find(hasGameModel)
}

function defaultSkinPath (entity, version) {
  if (!entity.defaultSkin) return undefined
  return `textures/${version}/entity/player/${entity.skinModel === 'slim' ? 'slim' : 'wide'}/${entity.defaultSkin}.png`
}

function getEntityMesh (entity, scene, version) {
  // A dropped item is its own item's model, and the stack only arrives after the spawn.
  if (entity.itemName) {
    const shown = { name: entity.itemName, glint: entity.itemGlint, ...entity.itemLook }
    return getItemMesh(heldItemKey(shown), version, () => missingModel(entity), 'ground', { count: entity.itemCount, seed: entity.itemId, glint: glints(shown), patterned: lookOf(shown) })
  }
  if (entity.name === 'item') return null
  if (entity.name === 'lightning_bolt') return boltMesh()
  // The game's own model where the game's models have been loaded
  const key = modelKey(entity)
  if (key) {
    const worn = entity.name === 'player' ? { skin: entity.skin ?? defaultSkinPath(entity, version), cape: entity.cape } : {}
    const mesh = gameEntityMesh(key, version, worn)
    mesh.modelKey = key
    mesh.version = version
    // (the entity's own layers, before anything is put on it: what invisibility hides)
    mesh.traverse(({ material }) => { if (material?.userData.layer !== undefined) material.userData.own = true })
    // (what is alive walks, strikes and is hurt: the file marks what reddens. An armour stand stands as its
    // own metadata has it.)
    if (entity.name !== 'armor_stand' && (mesh.gameModel.avatar || mesh.gameModel.moving.length > 0 || gameEntity(key).layers.some(layer => layer.ov))) mesh.living = new Living()
    return mesh
  }
  if (entity.name) {
    try {
      const textures = {}
      if (entity.skin) textures.default = entity.skin
      // (a player without a skin of their own: the game's default skin for their UUID)
      else if (entity.name === 'player' && entity.defaultSkin) textures.default = defaultSkinPath(entity, version)
      if (entity.cape) textures.cape = entity.cape
      const model = entity.name === 'player' && entity.skinModel === 'slim' ? 'player_slim' : entity.name
      const e = new Entity('1.16.4', model, scene, textures)

      const limbs = {}
      for (const name of ['leftArm', 'rightArm', 'leftLeg', 'rightLeg']) limbs[name] = e.mesh.getObjectByName(name)
      if (Object.values(limbs).every(Boolean)) {
        e.mesh.limbs = limbs
        e.mesh.zombieArms = zombieArmMobs.has(entity.name)
      }
      e.mesh.living = new Living()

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

// A bolt of lightning, as it is drawn from its seed (lightning.js), and its own clock
// (ticks taken at once, at most, after the page was away)
const MOST_FLASH_TICKS = 20
const BOLT_MATERIAL = { material: null }
function boltMesh () {
  if (!BOLT_MATERIAL.material) BOLT_MATERIAL.material = boltMaterial()
  const group = new THREE.Group()
  group.bolt = new Bolt()
  group.boltTicks = 0
  const shape = new THREE.Mesh(boltGeometry(group.bolt.seed), BOLT_MATERIAL.material)
  shape.frustumCulled = false
  group.add(shape)
  group.boltShape = shape
  group.dispose = () => shape.geometry.dispose()
  return group
}

// A bolt's ticks: a new shape for each new flash, nothing once it is over
function tickBolt (mesh) {
  const seed = mesh.bolt.seed
  const there = mesh.bolt.tick()
  mesh.visible = there
  if (there && mesh.bolt.seed !== seed) {
    mesh.boltShape.geometry.dispose()
    mesh.boltShape.geometry = boltGeometry(mesh.bolt.seed)
  }
}

// Pose a mesh as it is at a moment (living.js `moment`, with headYaw and headPitch)
function poseLiving (mesh, moment) {
  if (mesh.gameModel) {
    const { holds = {}, mainArm = 'right' } = mesh
    const hand = moment.attackHand === 'off' ? holds.off : holds.main
    const swing = swingOf(hand)
    const attackArm = (moment.attackHand === 'off') === (mainArm === 'right') ? 'left' : 'right'
    const state = { ...moment, attackArm, swing: swing.type }
    if (mesh.gameModel.avatar) {
      const charged = { main: !!holds.main?.charged, off: !!holds.off?.charged }
      Object.assign(state, armPoses({ main: itemName(holds.main), off: itemName(holds.off), mainArm, usingHand: moment.using, charged, swinging: moment.swinging }))
      // (HumanoidRenderState.isUsingItem and useItemHand; a name of its own for "using")
      Object.assign(state, { using: !!moment.using, useHand: moment.using ?? 'main', mainArm })
      // (the timing of a spear in either hand, for its charge)
      const rightHand = mainArm === 'right' ? holds.main : holds.off
      const leftHand = mainArm === 'right' ? holds.off : holds.main
      Object.assign(state, { rightKinetic: kineticOf(rightHand), leftKinetic: kineticOf(leftHand) })
    }
    poseGameModel(mesh, state)
    if (moment.using || mesh.use?.using) holdWhat(mesh, { using: moment.using, useTicks: moment.useTicks })
    // (HumanoidRenderState.ticksUsingItem(arm): the arm whose hand uses its item, a spear's charge drawn on it)
    const usingArm = moment.using ? ((moment.using === 'main') === (mainArm === 'right') ? 'right' : 'left') : null
    const usingKinetic = usingArm && state[usingArm === 'right' ? 'rightPose' : 'leftPose'] === 'SPEAR' ? state[usingArm === 'right' ? 'rightKinetic' : 'leftKinetic'] : null
    thrustSpear(mesh, attackArm, moment.attackTime, swing.type === 'STAB' ? swing.reach : undefined, usingKinetic ? { arm: usingArm, kinetic: usingKinetic, time: moment.useTicks, attackTime: moment.attackTime } : undefined)
    // LivingEntityRenderer.setupRotations: the dying fall over on their side (within the half turn the
    // model is under, which Z comes after)
    mesh.children[0].rotation.order = 'ZYX'
    mesh.children[0].rotation.z = fallen(moment.deathTime) * (FALLS_OVER.has(mesh.entityName) ? Math.PI : Math.PI / 2)
    return
  }
  if (!mesh.limbs) return
  // The built-in shapes: y runs up in them, so turns about x and z are the other way round
  const pose = humanoidPose({ ...moment, attackArm: moment.attackHand === 'off' ? 'left' : 'right', using: false })
  const { leftArm, rightArm, leftLeg, rightLeg } = mesh.limbs
  for (const [limb, { xRot, yRot, zRot }] of [[leftArm, pose.left_arm], [rightArm, pose.right_arm], [leftLeg, pose.left_leg], [rightLeg, pose.right_leg]]) {
    limb.rotation.set(-xRot, yRot, -zRot, 'ZYX')
  }
  if (mesh.head) mesh.head.rotation.set(-(moment.headPitch ?? 0), moment.headYaw ?? 0, 0, 'ZYX')
  if (mesh.zombieArms) {
    const age = moment.age
    leftArm.rotation.set(Math.PI / 2.25 + Math.sin(age * 0.067) * 0.05, 0.1, Math.cos(age * 0.09) * 0.05 + 0.05)
    rightArm.rotation.set(Math.PI / 2.25 - Math.sin(age * 0.067) * 0.05, -0.1, -(Math.cos(age * 0.09) * 0.05 + 0.05))
  }
}

// The turn of a glider from where it looks to where it moves, flat (AvatarRenderer.extractFlightData), from its
// motion in a tick ([x, y, z]) and its look (the game's yaw and pitch, radians): none for either too short
function flyingYRot (motion, yaw, pitch) {
  if (!motion) return 0
  // (Entity.calculateViewVector)
  const look = [Math.sin(-yaw) * Math.cos(pitch), Math.cos(-yaw) * Math.cos(pitch)]
  const [mx, , mz] = motion
  const movement = Math.hypot(mx, mz)
  const sight = Math.hypot(look[0], look[1])
  if (movement * movement <= 1e-5 || sight * sight <= 1e-5) return 0
  const dot = (mx * look[0] + mz * look[1]) / (movement * sight)
  const sign = mx * look[1] - mz * look[0]
  return Math.sign(sign) * Math.acos(Math.min(1, Math.abs(dot)))
}

// How long a swing takes (LivingEntity.getCurrentSwingDuration): the item's swing, shorter by one and the
// amplifier with haste, else longer by twice one and the amplifier with mining fatigue
function swingTicks (ticks, { swingHaste, swingFatigue } = {}) {
  // (a tick at least, however great the haste)
  if (swingHaste !== undefined) return Math.max(1, ticks - (1 + swingHaste))
  if (swingFatigue !== undefined) return ticks + (1 + swingFatigue) * 2
  return ticks
}

// Pose: FALL_FLYING, SLEEPING, SWIMMING; and the shared flag of gliding (Entity.FLAG_FALL_FLYING)
const FALL_FLYING = 1
const SLEEPING = 2
const SWIMMING = 3
const GLIDING_FLAG = 0x80
const isSleeping = (meta = {}) => meta.pose === SLEEPING || meta.pose === 'sleeping'
const isFallFlying = (meta = {}) => typeof meta.shared_flags === 'number' && (meta.shared_flags & GLIDING_FLAG) !== 0
// (LivingEntity.isVisuallySwimming: the swimming pose, or the gliding one without gliding)
const isVisuallySwimming = (meta = {}) => meta.pose === SWIMMING || meta.pose === 'swimming' || (!isFallFlying(meta) && (meta.pose === FALL_FLYING || meta.pose === 'fall_flying'))

// The beds' facings: the turn one asleep in it lies under (LivingEntityRenderer.sleepDirectionToRotation), and
// the way to its head end
const BED_FACINGS = { south: [90, [0, 1]], west: [0, [-1, 0]], north: [270, [0, -1]], east: [180, [1, 0]] }
const degrees = (value) => value * Math.PI / 180

/**
 * Turn and move a living entity's body as its renderer's setupRotations does where that is more than its yaw:
 * - gliding (AvatarRenderer): tipped forward by up to a quarter turn less its pitch, as it has glided for ten ticks;
 * - swimming (AvatarRenderer): tipped forward by a quarter turn as the swim comes on (less its pitch in
 *   water), and moved down a block and on 0.3 in the swimming pose;
 * - asleep (LivingEntityRenderer): not turned to its yaw but to its bed (or, with none, to its body's yaw), on
 *   its side as it falls when it dies, and moved to the bed's head end by its standing eye height less a tenth.
 * Anything else is left as poseLiving and the yaw put it, and taken back from the above.
 */
function placeBody (mesh, record, moment, body, inWater) {
  const inner = mesh.children[0]
  const meta = record.meta ?? {}
  const avatar = mesh.gameModel?.avatar
  // (the pitch as the game counts it: degrees, positive down)
  const xRot = -(record.pitch ?? 0) * 180 / Math.PI
  const turn = new THREE.Matrix4()
  let moved = new THREE.Vector3()
  let worldYaw
  if (avatar && isFallFlying(meta)) {
    const scale = Math.min(1, Math.max(0, (moment.fallFlyingTicks ?? 0) ** 2 / 100))
    turn.makeRotationX(degrees(scale * (-90 - xRot)))
    // (and turned to where it flies from where it looks: AvatarRenderer.extractFlightData)
    const flying = flyingYRot(moment.motion, Math.PI - (record.headYaw ?? record.yaw ?? 0), xRot * Math.PI / 180)
    if (flying !== 0) turn.multiply(new THREE.Matrix4().makeRotationY(flying))
  } else if (avatar && (moment.swimAmount ?? 0) > 0) {
    const target = inWater?.(mesh.position) ? -90 - xRot : -90
    turn.makeRotationX(degrees(moment.swimAmount * target))
    if (isVisuallySwimming(meta)) moved = new THREE.Vector3(0, -1, 0.3).applyMatrix4(turn)
  } else if (isSleeping(meta)) {
    const bed = BED_FACINGS[record.bedFacing]
    // (to the body's yaw, as the game counts it, where there is no bed: the viewer's is pi less it)
    const angle = bed ? degrees(bed[0]) : Math.PI - (body ?? 0)
    const flip = FALLS_OVER.has(mesh.entityName) ? 180 : 90
    turn.makeRotationY(angle).multiply(new THREE.Matrix4().makeRotationZ(degrees(flip))).multiply(new THREE.Matrix4().makeRotationY(degrees(270)))
    worldYaw = 0
    if (bed) {
      const reach = (gameEntity(mesh.modelKey)?.eye ?? record.height ?? 0) - 0.1
      moved = new THREE.Vector3(-bed[1][0] * reach, 0, -bed[1][1] * reach)
    }
  } else {
    if (mesh.bodyPlaced) {
      mesh.bodyPlaced = false
      inner.position.x = inner.position.z = 0
      inner.rotation.x = 0
      if (body !== undefined) mesh.rotation.y = body
    }
    return
  }
  mesh.bodyPlaced = true
  if (worldYaw !== undefined) mesh.rotation.y = worldYaw
  // (the file's pose has the game's half turn for a yaw of 0 in it, which the inner group takes back as ever;
  // the turn comes before it, the death's fall before both)
  const fall = new THREE.Matrix4().makeRotationZ(inner.rotation.z)
  const matrix = fall.multiply(turn).multiply(new THREE.Matrix4().makeRotationY(Math.PI))
  inner.quaternion.setFromRotationMatrix(matrix)
  inner.position.set(moved.x, inner.position.y + moved.y, moved.z)
}

// Those whose renderer's getFlipDegrees is 180: they die on their backs
const FALLS_OVER = new Set(['spider', 'cave_spider', 'silverfish', 'endermite'])

// Redden what reddens of a mesh while it is hurt (armour and what it holds do not)
function redden (mesh) {
  mesh.traverse(({ material }) => {
    if (material && (mesh.gameModel ? material.userData.reddens : true)) hurtOverlay(THREE, material, !!mesh.hurt, mesh.light)
  })
}

// The moment of its life an entity is held at in a still picture: at rest but for what `hold` names
function heldMoment (moment, { age = REST_AGE, attack = 0, attackArm = 'right', hurt = false, death = 0, walk = [0, 0] }) {
  return { ...moment, age, attackTime: attack, attackHand: attackArm === 'left' ? 'off' : 'main', swinging: false, hurt: hurt || death > 0, deathTime: death, walkPos: walk[0], walkSpeed: walk[1] }
}

// DyeColor's textureDiffuseColor, by the dye's number
const DYE_COLOURS = [16383998, 16351261, 13061821, 3847130, 16701501, 8439583, 15961002, 4673362, 10329495, 1481884, 8991416, 3949738, 8606770, 6192150, 11546150, 1908001]
const hexRgb = (colour) => [(colour >> 16 & 255) / 255, (colour >> 8 & 255) / 255, (colour & 255) / 255]

// LivingEntityRenderer.isShaking, as each renderer has it: who shivers, turning into something else
function shivers (name, meta, piglinsZombify) {
  // (Hoglin.isConverting and AbstractPiglin's: not one without its AI, the mob flags' bit 1)
  if (typeof meta.mob_flags === 'number' && meta.mob_flags & 1) return false
  if (name === 'piglin' || name === 'piglin_brute' || name === 'hoglin') return piglinsZombify && !meta.immune_to_zombification
  return zombieArmMobs.has(name) && !!meta.drowned_conversion
}

// PhantomModel.setupAnim: a phantom's wings beat, and its tail with them, by a time of its own
// (PhantomRenderer: Phantom.getUniqueFlapTickOffset, its id times three, and its age)
function phantomFlapTime (id, age) {
  return (Number(id) || 0) * 3 + age
}

function flapPhantom (mesh, flapTime) {
  const anim = flapTime * 7.448451 * Math.PI / 180
  const wing = Math.cos(anim) * 16 * Math.PI / 180
  const tail = -(5 + Math.cos(anim * 2) * 5) * Math.PI / 180
  for (const [name, axis, angle] of [['left_wing_base', 'z', wing], ['left_wing_tip', 'z', wing], ['right_wing_base', 'z', -wing], ['right_wing_tip', 'z', -wing], ['tail_base', 'x', tail], ['tail_tip', 'x', tail]]) {
    for (const group of mesh.gameModel.parts[name] ?? []) group.rotation[axis] = angle
  }
}

// LivingEntityRenderer: an invisible entity's own body is not drawn, nor its layers that ask whether it is
// invisible (the file marks those that do not: `iv`, such as eyes); what it wears and holds is. To a spectator
// (Entity.isInvisibleTo) the body is drawn see-through instead, at 0x26 of 0xFF.
const SEEN_THROUGH = 0x26 / 0xff
function showInvisible (mesh, invisible, spectator = false) {
  if (!!mesh.invisible === invisible && !!mesh.seenBySpectator === spectator) return
  mesh.invisible = invisible
  mesh.seenBySpectator = spectator
  mesh.traverse((object) => {
    const { material } = object
    if (!material?.userData.own) return
    const data = material.userData
    if (!data.seen) data.seen = { transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite, side: material.side }
    const affected = invisible && !data.shownInvisible
    const faint = affected && spectator && data.layer === 0
    data.hidden = affected && !faint
    // (one whose texture has yet to come is shown when it comes: gameModels.js layerMaterial)
    material.visible = !data.hidden && !!material.map
    // (the see-through body before what is still drawn over it, such as eyes, as the game submits them)
    object.renderOrder = faint ? -1 : 0
    material.transparent = faint || data.seen.transparent
    material.opacity = faint ? SEEN_THROUGH : data.seen.opacity
    material.depthWrite = faint ? false : data.seen.depthWrite
    // (RenderTypes.entityTranslucentCullItemTarget: its back faces culled)
    material.side = faint ? THREE.FrontSide : data.seen.side
    material.needsUpdate = true
  })
}

// The body yaw of one riding a creature (LivingEntityRenderer.solveBodyRot): the creature's, but within 85
// degrees of where its head looks, and a fifth of the difference more past 50. In the viewer's radians (pi less
// the game's), as are `vehicleBody` and `head`.
function seatedBodyYaw (vehicleBody, head) {
  const toGame = (yaw) => (Math.PI - yaw) * 180 / Math.PI
  const headRot = toGame(head)
  const bodyRot = toGame(vehicleBody)
  const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180
  const headDiff = Math.max(-85, Math.min(85, wrap(headRot - bodyRot)))
  let body = headRot - headDiff
  if (Math.abs(headDiff) > 50) body += headDiff * 0.2
  return Math.PI - body * Math.PI / 180
}

// The pets that sit when told to (TamableAnimal), with sitting poses of their own
const SITTERS = new Set(['wolf', 'cat', 'parrot'])

// A wolf's collar in its colour (WolfCollarLayer: the collar_color dye), and its tail held as Wolf.getTailAngle
// has it: high when angry, by its health when tamed (a tamed wolf's most is 40), else a fifth of a half turn
function dressWolf (mesh, meta) {
  const model = mesh.gameModel
  if (!model) return
  const collar = gameEntity(mesh.modelKey)?.layers.findIndex((layer) => /wolf_collar/.test(layer.tex ?? '')) ?? -1
  if (collar >= 0 && typeof meta.collar_color === 'number') {
    const colour = hexRgb(DYE_COLOURS[meta.collar_color] ?? DYE_COLOURS[14])
    mesh.traverse(({ material }) => { if (material?.userData.layer === collar) material.userData.tint = colour })
  }
  const tame = typeof meta.flags === 'number' && (meta.flags & 4) !== 0
  const angry = typeof meta.anger_end_time === 'number' && meta.anger_end_time > 0
  const health = typeof meta.health === 'number' ? meta.health : 40
  const tail = angry ? 1.5393804 : tame ? (0.55 - (40 - health) / 40 * 0.4) * Math.PI : Math.PI / 5
  for (const group of model.parts.tail ?? []) {
    group.rotation.x = tail
    const moving = model.moving.find((part) => part.group === group)
    if (moving) moving.rest[0] = tail
  }
}

// How far a passenger in a boat may turn its head from the boat's way (AbstractBoat.clampRotation)
const BOAT_TURN = 105 * Math.PI / 180

const ORB_STEPS = [2477, 1237, 617, 307, 149, 73, 37, 17, 7, 3]
function orbIcon (value) {
  const step = ORB_STEPS.findIndex(least => value >= least)
  return step < 0 ? 0 : 10 - step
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
    this._lightPos = { x: 0, y: 0, z: 0 }
    this._glowing = []
    // false hides players' name tags (the game hides them with the HUD)
    this.nameTags = true
    // true holds dropped items at the start of their spin and bob, and everything alive at one moment of
    // its life (for comparing pictures): `hold` says which, { age, attack, attackArm, hurt, death, walk:
    // [position, speed] }, what it leaves out being as it is at rest
    this.stillItems = false
    this.hold = null
    // Entity.viewScale: stretches how far off entities are drawn (see drawDistance)
    this.viewScale = 1
    // whether piglins and hoglins turn into zombies here (the dimension's gameplay/piglins_zombify): they shiver
    this.piglinsZombify = true
    // whether the camera is a spectator's, to whom invisible entities show see-through (setSpectatorCamera)
    this.spectatorCamera = false
  }

  // Flames on an entity that is on fire, none on one that is not
  burn (mesh, record) {
    const burning = isOnFire(record?.meta) && record?.width !== undefined
    if (burning && !mesh.flames) {
      mesh.flames = flameMesh(record.width, record.height ?? record.width, this.version, withTexture, texturePath)
      mesh.add(mesh.flames)
    } else if (!burning && mesh.flames) {
      mesh.remove(mesh.flames)
      dispose3(mesh.flames)
      delete mesh.flames
    }
  }

  // The meshes of the entities that glow, each with its outlineColor
  glowing () {
    const out = this._glowing
    out.length = 0
    const entities = this.entities
    for (const id in entities) {
      const mesh = entities[id]
      if (mesh.glowing && mesh.visible) out.push(mesh)
    }
    return out
  }

  setSpectatorCamera (spectator) {
    if (this.spectatorCamera === spectator) return
    this.spectatorCamera = spectator
    for (const [id, mesh] of Object.entries(this.entities)) {
      if (mesh.gameModel) showInvisible(mesh, isInvisible(this.known[id]?.meta), spectator)
    }
  }

  setVersion (version) {
    this.version = version
    this.clear()
  }

  // `camera`: the camera the picture is taken with, for what always faces it
  // Whether the sky is flashing with lightning
  get skyFlashing () {
    return this.skyFlashTime > 0
  }

  animate (camera) {
    const now = performance.now()
    const ticks = (now - this.lastAnimate) / 50
    this.lastAnimate = now
    const entities = this.entities
    if (camera) {
      const viewScale = this.viewScale
      const camPos = camera.position
      for (const id in entities) {
        const mesh = entities[id]
        if (mesh.gameModel) faceGameModel(mesh, camera)
        if (mesh.flames) faceFlames(mesh.flames, camera, mesh.rotation.y)
        // (not drawn beyond its type's distance, as in the game)
        if (mesh.drawFar !== undefined) {
          const far = mesh.drawFar * viewScale
          mesh.visible = mesh.position.distanceToSquared(camPos) < far * far
        }
      }
    }
    this.seatRiders()
    this.placeLeashes()
    if (ticks === 0) return
    for (const id in entities) {
      const mesh = entities[id]
      if (mesh.living) this.animateLiving(mesh, this.known[id], ticks)
      if (mesh.item) animateItem(mesh, ticks, this.stillItems)
    }
    // The sky flashes for two ticks after any bolt flashes (ClientLevel.tick counts skyFlashTime down, then a
    // bolt that flashes sets it to 2 again)
    this.flashClock = Math.min(MOST_FLASH_TICKS, (this.flashClock ?? 0) + ticks)
    while (this.flashClock >= 1) {
      this.flashClock--
      if (this.skyFlashTime > 0) this.skyFlashTime--
      for (const id in entities) {
        const mesh = entities[id]
        if (!mesh.bolt) continue
        tickBolt(mesh)
        if (mesh.bolt.flashing) this.skyFlashTime = 2
      }
    }
    if (camera) this.placeTags(camera)
  }

  // Sit every rider on what it rides, as the client does each tick (Entity.positionRider): the vehicle's place and
  // its seat for a passenger, less where on the rider it sits (both turned with their own entity; the file's)
  seatRiders () {
    const entities = this.entities
    for (const id in entities) {
      const mesh = entities[id]
      const record = this.known[id]
      const vehicle = record?.vehicle !== undefined && record.vehicle !== null ? entities[record.vehicle] : undefined
      if (!vehicle) continue
      const seat = gameEntity(vehicle.modelKey ?? this.known[record.vehicle]?.name)?.seat
      const mount = gameEntity(mesh.modelKey ?? record.name)?.mount ?? [0, 0, 0]
      if (!seat) continue
      // (AbstractBoat.clampRotation: but for those that turn in boats, a passenger's body faces as the boat;
      // on a creature, as LivingEntityRenderer.solveBodyRot has it)
      const vehicleName = this.known[record.vehicle]?.name ?? ''
      delete mesh.boatYaw
      delete mesh.seatedBody
      if (/_(chest_)?(boat|raft)$/.test(vehicleName) && record.name !== 'breeze') mesh.boatYaw = vehicle.rotation.y
      else if (vehicle.living) mesh.seatedBody = seatedBodyYaw(vehicle.rotation.y, record.headYaw ?? record.yaw ?? vehicle.rotation.y)
      const on = turnedOffset(seat, Math.PI - vehicle.rotation.y)
      const at = turnedOffset(mount, Math.PI - mesh.rotation.y)
      mesh.position.set(vehicle.position.x + on[0] - at[0], vehicle.position.y + on[1] - at[1], vehicle.position.z + on[2] - at[2])
    }
  }

  // Lay every lead from its creature to what holds it (LeashFeatureRenderer), lit by `leashLight`'s
  // { levels(pos) -> { block, sky }, color(block, sky) -> [r, g, b] } (Viewer sets it)
  placeLeashes () {
    const entities = this.entities
    for (const id in entities) {
      const mesh = entities[id]
      const record = this.known[id]
      const holder = record?.leashHolder !== undefined && record.leashHolder !== null ? entities[record.leashHolder] : undefined
      if (!holder || !this.leashLight) {
        this.untie(mesh)
        continue
      }
      const own = gameEntity(mesh.modelKey ?? record.name) ?? {}
      const held = gameEntity(holder.modelKey ?? this.known[record.leashHolder]?.name) ?? {}
      // (the viewer's yaw is pi less the game's)
      const offset = turnedOffset(own.leash ?? [0, (own.eye ?? (record.height ?? 1) * 0.85), (record.width ?? 0.6) * 0.4], Math.PI - mesh.rotation.y)
      const start = [mesh.position.x + offset[0], mesh.position.y + offset[1], mesh.position.z + offset[2]]
      const rope = turnedOffset(held.rope ?? [0, (held.eye ?? 0) * 0.7, 0], Math.PI - holder.rotation.y)
      const end = [holder.position.x + rope[0], holder.position.y + rope[1], holder.position.z + rope[2]]
      // (the light at either one's eyes, the levels taken between them)
      const levels = (at, entry, burning) => {
        const light = this.leashLight.levels({ x: Math.floor(at.position.x), y: Math.floor(at.position.y + (entry.eye ?? 0)), z: Math.floor(at.position.z) }) ?? { block: 0, sky: 15 }
        return { block: burning ? 15 : light.block, sky: light.sky }
      }
      const from = levels(mesh, own, !!mesh.flames)
      const to = levels(holder, held, !!holder.flames)
      const lightAt = (progress) => this.leashLight.color(Math.trunc(from.block + (to.block - from.block) * progress), Math.trunc(from.sky + (to.sky - from.sky) * progress))
      if (!mesh.leash) {
        mesh.leash = leashMesh()
        this.scene.add(mesh.leash)
      }
      placeLeash(mesh.leash, start, end, lightAt)
    }
  }

  untie (mesh) {
    if (!mesh.leash) return
    this.scene.remove(mesh.leash)
    dispose3(mesh.leash)
    delete mesh.leash
  }

  // Let a living entity's time go by and pose it as it is now
  animateLiving (mesh, record = {}, ticks) {
    const { living } = mesh
    const player = record.name === 'player'
    // (the viewer's yaw is pi less the game's)
    const look = record.headYaw ?? record.yaw
    living.advance(ticks, { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, yaw: player && look !== undefined ? Math.PI - (record.yaw ?? look) : undefined })
    let moment = living.moment()
    if (this.stillItems) moment = heldMoment(moment, this.hold ?? {})
    // The head's yaw less the body's, as the game counts, and its pitch positive down: both the other way
    // round in the viewer's angles
    let body = record.yaw
    if (player && moment.bodyYaw !== undefined) {
      body = Math.PI - moment.bodyYaw
      mesh.rotation.y = body
    }
    // (one in a boat faces the boat's way, its head turned from it by no more than 105 degrees; one on a
    // creature as its body has it: seatRiders)
    if (mesh.boatYaw !== undefined || mesh.seatedBody !== undefined) {
      body = mesh.boatYaw ?? mesh.seatedBody
      mesh.rotation.y = body
    }
    moment.headYaw = look === undefined || body === undefined ? 0 : Math.atan2(Math.sin(body - look), Math.cos(body - look))
    if (mesh.boatYaw !== undefined) moment.headYaw = Math.max(-BOAT_TURN, Math.min(BOAT_TURN, moment.headYaw))
    moment.headPitch = -(record.pitch ?? 0)
    moment.crouching = isCrouching(record.meta) && (player || record.name === 'mannequin')
    poseLiving(mesh, moment)
    if (player) flapCape(mesh, moment.capeSwing)
    // (held, at its age alone: Hold.java)
    if (record.name === 'phantom' && mesh.gameModel) flapPhantom(mesh, phantomFlapTime(this.stillItems ? 0 : record.id, moment.age))
    if (mesh.gameModel && !mesh.gameModel.facesCamera) {
      // (the game's degrees, to the body's yaw, which the viewer has the other way round)
      const shake = shivers(record.name, record.meta ?? {}, this.piglinsZombify) ? Math.cos(Math.floor(moment.age) * 3.25) * Math.PI * 0.4 * Math.PI / 180 : 0
      mesh.children[0].rotation.y = Math.PI - shake
      placeBody(mesh, record, moment, body, this.inWater)
    }
    if (mesh.hurt !== moment.hurt) {
      mesh.hurt = moment.hurt
      redden(mesh)
    }
  }

  // Where every player stands
  players () {
    const out = []
    const entities = this.entities
    for (const id in entities) {
      if (this.known[id]?.name === 'player') {
        const p = entities[id].position
        out.push({ x: p.x, y: p.y, z: p.z })
      }
    }
    return out
  }

  // The name tags, each over its entity and turned to the camera
  placeTags (camera) {
    const entities = this.entities
    for (const id in entities) {
      const mesh = entities[id]
      const tag = mesh.nameTag
      if (!tag) continue
      const record = this.known[id] ?? {}
      const crouching = isCrouching(record.meta)
      // (someone crouching is 1.5 blocks tall and drawn an eighth lower)
      const top = crouching ? 1.5 - 0.125 : gameEntity(mesh.modelKey)?.tag ?? record.height ?? 1.8
      tag.position.set(mesh.position.x, mesh.position.y + tagHeight(top), mesh.position.z)
      tag.face(camera)
      // (an invisible entity's name is not shown, but to a spectator: Entity.isInvisibleTo)
      if ((!this.nameTags && !tag.content.team) || (isInvisible(record.meta) && !this.spectatorCamera) || mesh.visible === false) tag.visible = false
    }
  }

  // Give an entity the tag its record calls for, or none
  updateTag (mesh, record) {
    const content = record.nameTag ? { ...record.nameTag, sneaking: isSneaking(record.meta) } : null
    if ((mesh.nameTag ? mesh.nameTag.key : null) === tagKey(content)) return
    this.removeTag(mesh)
    if (!content) return
    mesh.nameTag = new NameTag(content, this.version)
    mesh.nameTag.visible = false // (until it has been placed)
    this.scene.add(mesh.nameTag)
  }

  removeTag (mesh) {
    if (!mesh.nameTag) return
    this.scene.remove(mesh.nameTag)
    mesh.nameTag.dispose()
    mesh.nameTag = undefined
  }

  // Do away with an entity's mesh and what goes with it
  discard (id) {
    const mesh = this.entities[id]
    if (!mesh) return
    this.untie(mesh)
    this.removeTag(mesh)
    if (mesh.gameModel) undress(mesh)
    this.scene.remove(mesh)
    dispose3(mesh)
    delete this.entities[id]
  }

  // Tint every entity by the light where it stands. `colorAt(position)` gives the colour its
  // materials are multiplied by: the lightmap for the light at its position (entity.vsh multiplies
  // the two fixed lights' shade, which shading.js gives every Lambert material, by that).
  setLight (colorAt) {
    const lightPos = this._lightPos
    const entities = this.entities
    for (const id in entities) {
      const mesh = entities[id]
      // (lit by the light at its eyes, Entity.getLightProbePosition; something on fire as block light 15 is
      // there, flames and all: EntityRenderer.getBlockLightLevel)
      const eye = (mesh.modelKey && gameEntity(mesh.modelKey)?.eye) ?? 0.5
      const pos = mesh.position
      lightPos.x = pos.x; lightPos.y = pos.y + eye; lightPos.z = pos.z
      const color = colorAt(lightPos, mesh.flames ? 15 : undefined)
      if (!color) continue
      // (a name is never quite dark: LightCoordsUtil.lightCoordsWithEmission(light, 2), but for someone sneaking)
      // (at the same place as the entity's own light: EntityRenderer's lightCoords)
      if (mesh.nameTag) mesh.nameTag.light(mesh.nameTag.content.sneaking ? color : colorAt(lightPos, 2) ?? color)
      mesh.light = color
      if (mesh.hurt) redden(mesh)
      mesh.traverse((part) => {
        if (!part.material || !part.material.color) return
        if (part.material.userData.flame) {
          part.material.color.setRGB(color[0], color[1], color[2])
          return
        }
        // (a game model's layer has a tint of its own under the light, and its glowing layers no light)
        const tint = part.material.userData.tint
        if (part.material.userData.bright) return
        if (tint) part.material.color.setRGB(color[0] * tint[0], color[1] * tint[1], color[2] * tint[2])
        else part.material.color.setRGB(color[0], color[1], color[2])
      })
    }
  }

  clear () {
    for (const id of Object.keys(this.entities)) this.discard(id)
    this.entities = {}
    this.items = {}
    this.known = {}
  }

  update (entity) {
    // (a move says nothing of how it looks: what it wears is gone through only when told of, or anew)
    const looks = entity.meta !== undefined || entity.equipment !== undefined || entity.frameItem !== undefined || !this.entities[entity.id]
    if (entity.name === 'item') this.items[entity.id] = { name: entity.name, width: entity.width, height: entity.height }
    if (this.items[entity.id]) entity = { ...this.items[entity.id], ...entity }
    if (entity.delete) delete this.items[entity.id]
    if (entity.name && entity.name !== 'item') {
      const { name, width, height, username, skin, skinModel, cape, defaultSkin } = entity
      this.known[entity.id] = { id: entity.id, name, width, height, username, skin, skinModel, cape, defaultSkin, meta: {}, nameTag: username === undefined ? null : { text: [{ text: username }] } }
    }
    const record = this.known[entity.id]
    if (record) {
      if (entity.meta) record.meta = { ...record.meta, ...entity.meta }
      // (who holds its lead, by id: null for none; what it rides)
      if (entity.leashHolder !== undefined) record.leashHolder = entity.leashHolder
      if (entity.bedFacing !== undefined) record.bedFacing = entity.bedFacing
      if (entity.vehicle !== undefined) record.vehicle = entity.vehicle
      if (entity.frameItem !== undefined) {
        record.frameItem = entity.frameItem
        record.frameGlint = entity.frameGlint
        record.frameLook = entity.frameLook
      }
      if (entity.equipment) record.equipment = entity.equipment
      if (entity.nameTag !== undefined) record.nameTag = entity.nameTag
      for (const key of ['pos', 'yaw', 'pitch', 'headYaw']) if (entity[key] !== undefined) record[key] = entity[key]
      if (entity.delete) delete this.known[entity.id]
      // A look that calls for another model (a sheep shorn, a villager given a trade, a skeleton drawing its
      // bow): build it anew. What it was in the middle of goes on.
      const shown = this.entities[entity.id]
      if (shown && shown.gameModel && !entity.delete && modelKey(record) !== shown.modelKey) {
        record.living = shown.living
        this.discard(entity.id)
      }
      const { name, width, height, meta, username, skin, skinModel, cape, defaultSkin } = record
      entity = { ...entity, name, width, height, meta, username, skin, skinModel, cape, defaultSkin, frameItem: record.frameItem, frameGlint: record.frameGlint, frameLook: record.frameLook, equipment: record.equipment, version: this.version }
      if (HANGING.has(record.name) && record.pos) {
        const key = gameModelKey(record.name, record.meta)
        if (key) entity.pos = hangingPosition(record.name, record.pos, record.yaw, record.pitch, gameModelBox(key))
      }
      // (the server gives a lead's knot as its fence's block; the client sets it on the post:
      // LeashFenceKnotEntity.recalculateBoundingBox)
      if (record.name === 'leash_knot' && entity.pos) entity.pos = { x: Math.floor(entity.pos.x) + 0.5, y: Math.floor(entity.pos.y) + 0.375, z: Math.floor(entity.pos.z) + 0.5 }
      if (!this.entities[entity.id] && !entity.delete) entity = { ...entity, pos: entity.pos ?? record.pos, yaw: entity.yaw ?? record.yaw, pitch: entity.pitch ?? record.pitch, headYaw: entity.headYaw ?? record.headYaw }
    }

    // A dropped item's stack arrives after its spawn and can change; its mesh is that stack's model.
    const known = this.entities[entity.id]
    if (known && entity.itemName !== undefined && (known.itemName !== entity.itemName || known.itemGlint !== entity.itemGlint || JSON.stringify(known.itemLook) !== JSON.stringify(entity.itemLook))) this.discard(entity.id)
    if (!this.entities[entity.id]) {
      if (!entity.pos) return
      const mesh = getEntityMesh(entity, this.scene, this.version)
      if (!mesh) return
      mesh.itemName = entity.itemName
      mesh.itemGlint = entity.itemGlint
      mesh.itemLook = entity.itemLook
      // (by the model it was given where it has one: a painting's distance goes by its size)
      if (entity.name !== 'player') mesh.drawFar = drawDistance(mesh.modelKey ?? entity.name, entity.width, entity.height)
      // (a bolt, within 64 blocks: LightningBolt.shouldRenderAtSqrDistance)
      if (mesh.bolt) mesh.drawFar = 64
      mesh.head = mesh.getObjectByName ? mesh.getObjectByName('head') : undefined
      // AvatarRenderer.scale: the game draws players at 15/16 of their model (the file's is so already)
      if (entity.name === 'player' && !mesh.gameModel) mesh.scale.setScalar(0.9375)
      mesh.entityName = entity.name
      if (record?.living) {
        mesh.living = record.living
        delete record.living
      }
      this.entities[entity.id] = mesh
      this.scene.add(mesh)
      if (entity.pos) mesh.position.set(entity.pos.x, entity.pos.y, entity.pos.z)
      // (a model that replaces another stands as that one stood)
      if (mesh.gameModel && entity.yaw !== undefined && !mesh.gameModel.facesCamera) mesh.rotation.y = entity.yaw
    }

    const e = this.entities[entity.id]
    if (!entity.delete) {
      this.burn(e, record)
      // (Minecraft.shouldEntityAppearGlowing: outlined, in white but for its team's colour: outline.js)
      e.glowing = isGlowing(record?.meta)
      if (typeof entity.outlineColor === 'number') e.outlineColor = [(entity.outlineColor >> 16 & 255) / 255, (entity.outlineColor >> 8 & 255) / 255, (entity.outlineColor & 255) / 255]
    }
    if (e.gameModel && !entity.delete) {
      if (looks || e.modelKey !== e.dressedAs) applyLook(e, entity)
      if (looks || e.modelKey !== e.dressedAs) showInvisible(e, isInvisible(record?.meta), this.spectatorCamera)
      e.dressedAs = e.modelKey
      if (record && !e.living && record.name !== 'armor_stand' && (entity.pitch !== undefined || entity.headYaw !== undefined || entity.yaw !== undefined)) {
        // The viewer's yaw is pi less the game's and its pitch the game's negated: the head's yaw less
        // the body's, the way the game counts, is the body's less the head's here
        const turn = record.headYaw === undefined || record.yaw === undefined ? 0 : Math.atan2(Math.sin(record.yaw - record.headYaw), Math.cos(record.yaw - record.headYaw))
        poseGameModel(e, { headYaw: turn, headPitch: -(record.pitch ?? 0) })
      }
    }

    if (entity.delete) {
      this.discard(entity.id)
      return
    }
    if (record) this.updateTag(e, record)

    // (a rider sits where its vehicle carries it: seatRiders)
    if (entity.pos && !(record?.vehicle !== undefined && record.vehicle !== null && this.entities[record.vehicle])) {
      new TWEEN.Tween(e.position).to({ x: entity.pos.x, y: entity.pos.y, z: entity.pos.z }, 50).start()
    }
    if (e.living) {
      if (entity.riding !== undefined) e.living.riding = entity.riding
      if (entity.hurt) e.living.hurt()
      if (entity.dead) e.living.die()
      // (`swing`: the hand, 'main' or 'off'; a spear takes longer than a bare hand)
      if (entity.swing) e.living.swing(entity.swing, swingTicks(swingOf(record?.equipment?.[entity.swing === 'off' ? 1 : 0]).ticks, entity))
      e.living.use(usedHand(record?.meta))
      e.living.swimming = isVisuallySwimming(record?.meta)
      e.living.fallFlying = isFallFlying(record?.meta)
      e.living.baby = !!record?.meta?.baby
    }
    if (record && HANGING.has(record.name)) {
      // A frame on a floor or a ceiling: ItemFrameRenderer turns it a quarter about x under its half turn
      const pitch = record.pitch ?? 0
      if (Math.abs(pitch) > 1) e.rotation.set(-Math.sign(pitch) * Math.PI / 2, Math.PI, 0)
      else e.rotation.set(0, record.yaw ?? 0, 0)
    } else if (record?.name === 'armor_stand' && entity.yaw !== undefined) {
      // (its base plate keeps to the world: ArmorStandModel.setupAnim turns it back by the stand's yaw)
      e.rotation.y = entity.yaw
      rotateGameModelPart(e, 'base_plate', [0, -(Math.PI - entity.yaw) * 180 / Math.PI, 0])
    } else if (record?.name === 'shulker') {
      // (a shulker's body never turns: Shulker.recreateFromPacket)
      e.rotation.y = Math.PI
    } else if (e.gameModel && e.gameModel.facesCamera) {
      // (turned to the camera each frame, not by its own yaw)
    } else if (e.item) {
      // (a dropped item is turned by its spin alone: ItemEntityRenderer never reads the entity's yaw,
      // which the game sets at random for a dropped item and mineflayer gives as pi less the game's)
    } else if (e.living && record?.name === 'player') {
      // (a player's body comes round after the head: animateLiving)
    } else if (entity.yaw) {
      const da = (entity.yaw - e.rotation.y) % (Math.PI * 2)
      const dy = 2 * da % (Math.PI * 2) - da
      new TWEEN.Tween(e.rotation).to({ y: e.rotation.y + dy }, 50).start()
    }
  }
}

module.exports = { Entities, gameModelKey, hangingPosition, drawDistance, phantomFlapTime, flapPhantom, showInvisible, swingTicks, flyingYRot }
