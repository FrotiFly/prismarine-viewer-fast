// What entities wear and hold, put on their game models (gameModels.js) as the game's render layers put it
// on (Minecraft 26.1.2, net.minecraft.client.renderer.entity.layers: HumanoidArmorLayer with
// EquipmentLayerRenderer, WingsLayer, ItemInHandLayer, CustomHeadLayer, CrossedArmsItemLayer and the like).
// Where things go on whom is in the models file: the armour model of each wearer, young and old, the
// part a held item or a hat hangs on and the pose under it; and so is what each material is drawn with.
//
// An item is { name, dye?, charged?, trim?, glint? } or just its name: `dye` the colour of dyed leather
// (0xrrggbb), `charged` what a crossbow is loaded with ('arrow' or 'rocket'), `trim` { material, pattern } by
// the numbers the server gives them, `glint` whether it glints (ItemStack.hasFoil: enchanted, or so by nature).
const THREE = require('three')
const { gameData, gameEntity, gameItem, buildLayers, trimPicture, wearingSkin } = require('./gameModels')
const { headSkin } = require('./headSkin')
const { getItemMesh } = require('./entity/Item')
const { dispose3 } = require('./dispose')
const { spearThrust, spearHeld } = require('./humanoid')

// mineflayer's equipment slots that are worn, and the game's names for them
const WORN = { 5: 'head', 4: 'chest', 3: 'legs', 2: 'feet' }

const itemName = (item) => typeof item === 'string' ? item : item?.name ?? null

// What an item looks like besides its kind, as gameItemMesh takes it: a banner's or a shield's patterns, as
// patternLayers takes them (a shield with patterns or a base colour is patterned, its base white unless said; a
// banner's base is its own colour, its model's), a player head's profile (headSkin)
function lookOf (item) {
  if (typeof item !== 'object' || !item) return undefined
  if (itemName(item) === 'shield' && (item.base !== undefined || item.patterns?.length > 0)) return { patterns: item.patterns ?? [], base: item.base ?? 'white' }
  if (/banner$/.test(itemName(item)) && item.patterns?.length > 0) return { patterns: item.patterns }
  if (itemName(item) === 'player_head' && item.profile) return { profile: item.profile }
  return undefined
}

// Whether an item glints: as WorldView says, else as its kind does (the models file's `foil`: an enchanted
// book, a nether star)
function glints (item) {
  if (typeof item === 'object' && typeof item?.glint === 'boolean') return item.glint
  return gameData()?.foil?.includes(itemName(item)) ?? false
}

// The entry that says how an entity is dressed: its own, or (a variant, one with its arms up) its type's
function wearerEntry (key, has) {
  const [type, ...looks] = key.split('#')
  const size = looks.find(look => look === 'baby' || look === 'small' || look === 'slim')
  return [key, size && `${type}#${size}`, type].filter(Boolean).map(gameEntity).find(entry => entry && entry[has])
}

/**
 * The layers a worn item adds to a wearer, ready for buildLayers: the wearer's own armour model once for
 * each picture its material has (leather: the dyed one and the stitching), the glint over the first of them
 * where it glints (EquipmentLayerRenderer.renderLayers), and once more for a trim. Empty
 * for something that is not worn in that slot, or that the file knows nothing of.
 * `wings`: the picture a player's cape gives an elytra.
 */
function wornLayers (key, slot, item, version, wings) {
  const data = gameData()
  const worn = data?.equippable?.[itemName(item)]
  if (!worn || worn[0] !== slot) return []
  const asset = worn[1]
  const armour = wearerEntry(key, 'armour')?.armour
  const materials = data.equipment[asset] ?? {}
  const layers = []
  for (const model of [...(armour?.[slot] ?? []), ...(slot === 'chest' ? armour?.wings ?? [] : [])]) {
    // (textures/entity/equipment/<layer type>/<asset>.png; a player's wings were dumped with their cape)
    const type = /equipment\/([a-z_]+)\//.exec(model.tex)?.[1] ?? 'wings'
    let glint = glints(item)
    for (const picture of materials[type] ?? []) {
      let tint
      if (picture.dye !== undefined) {
        tint = item.dye ?? picture.dye
        if (tint === 0) continue // (drawn only when dyed)
      }
      layers.push({ ...model, tex: picture.player && wings ? wings : picture.tex, tint: tint === undefined ? undefined : (0xff000000 | tint) >> 0 })
      if (glint) layers.push({ ...model, rt: 'armor_entity_glint', tint: undefined })
      glint = false
    }
    const trim = item.trim && data.trims && type !== 'humanoid_baby' && materials[type]
      ? { pattern: data.trims.patterns[item.trim.pattern], material: data.trims.materials[item.trim.material] }
      : null
    if (trim?.pattern && trim.material) {
      layers.push({ ...model, tint: undefined, tex: trimPicture(version, type, trim.pattern, trim.material.darker?.[asset] ?? trim.material.palette) })
    }
  }
  return layers
}

// Put layers on a mesh so that they move with it; returns an object that takes them off again
function putOn (mesh, layers, version) {
  const host = mesh.gameModel
  const worn = { parts: {}, moving: [] }
  const owned = []
  const added = buildLayers(layers, version, worn, owned, [])
  // (pictures of one piece lie on each other: in the order they are given)
  let order = 0
  added.traverse(part => { if (part.isMesh) part.renderOrder = order++ })
  for (const [name, groups] of Object.entries(worn.parts)) {
    if (!host.parts[name]) host.parts[name] = []
    host.parts[name].push(...groups)
  }
  host.moving.push(...worn.moving)
  mesh.children[0].add(added)
  return {
    takeOff () {
      added.parent?.remove(added)
      for (const material of owned) material.dispose()
      for (const [name, groups] of Object.entries(worn.parts)) host.parts[name] = host.parts[name].filter(group => !groups.includes(group))
      host.moving = host.moving.filter(part => !worn.moving.includes(part))
    }
  }
}

// Dress a mesh in what its entity wears (`equipment`: items by mineflayer's slots); what it already has on
// stays on. `wings`: see wornLayers.
function wearArmour (mesh, equipment, version, wings) {
  if (!mesh.armour) mesh.armour = {}
  let changed = false
  for (const [index, slot] of Object.entries(WORN)) {
    const item = equipment?.[index] ?? null
    const is = JSON.stringify(item)
    if ((mesh.armour[slot]?.is ?? 'null') === is) continue
    mesh.armour[slot]?.on?.takeOff()
    const layers = item ? wornLayers(mesh.gameModel.key, slot, item, version, wings) : []
    mesh.armour[slot] = { is, on: layers.length > 0 ? putOn(mesh, layers, version) : null }
    changed = true
  }
  return changed
}

// A place on a mesh where something hangs: under a part of it, moving with it, at the pose the file has.
// `at`: { n: the part, m: the pose under it, x?: how far aside the arm is for what it holds }
function hook (mesh, at) {
  const host = mesh.gameModel
  const part = host.parts[at.n]?.[0]
  if (!part) return null
  let under = part
  if (at.x) {
    // (a joint of its own beside the arm's, posed as the arm is)
    under = new THREE.Group()
    under.name = at.n
    under.position.copy(part.position)
    under.position.x += at.x / 16
    under.rotation.copy(part.rotation)
    under.userData.shift = at.x
    part.parent.add(under)
    host.parts[at.n].push(under)
    const moves = host.moving.find(moving => moving.group === part)
    if (moves) host.moving.push({ ...moves, group: under, place: [moves.place[0] + at.x, moves.place[1], moves.place[2]] })
  }
  const pose = new THREE.Group()
  pose.matrixAutoUpdate = false
  pose.matrix.fromArray(at.m)
  under.add(pose)
  return pose
}

// How an item looks in a hand that uses it, or loaded: the entry of the file for that state. The entries of
// an item in use are named by the tick they begin at (bow@0, bow@13, bow@18).
function heldItemKey (item, useTicks) {
  const name = itemName(item)
  if (item.charged && gameItem(`${name}#${item.charged}`)) return `${name}#${item.charged}`
  let key = name
  if (useTicks !== undefined) for (const from of useStates(name)) if (from <= useTicks) key = `${name}@${from}`
  // (a shield with patterns or a base colour is drawn on its patterned base: ShieldSpecialRenderer)
  if (name === 'shield' && (item.base !== undefined || item.patterns?.length > 0) && gameItem(`${key}#patterned`)) key = `${key}#patterned`
  return key
}

function useStates (name) {
  const data = gameData()
  if (!data?.items) return []
  if (!data.useStates) {
    data.useStates = {}
    for (const key of Object.keys(data.items)) {
      const at = key.indexOf('@')
      if (at > 0) (data.useStates[key.slice(0, at)] ??= []).push(Number(key.slice(at + 1)))
    }
    for (const states of Object.values(data.useStates)) states.sort((a, b) => a - b)
  }
  return data.useStates[name] ?? []
}

/**
 * Put what an entity holds into its hands, and what it has on its head that is no helmet on its head.
 * `items`: { main, off, head }; `state`: { mainArm, using ('main' or 'off'), useTicks }. Only what changed
 * is made anew, so this can be called for every picture.
 */
function holdItems (mesh, { main = null, off = null, head = null } = {}, { mainArm = 'right', using = null, useTicks = 0 } = {}, version) {
  const host = mesh.gameModel
  const own = gameEntity(host.key) ?? {}
  if (!mesh.hung) mesh.hung = {}
  const wanted = {}
  // (an entry that shows no hands, such as a vindicator with its arms crossed, holds nothing to be seen;
  // where they are is better told by the type's own entry, whose arms were seen to move)
  if (own.hands) {
    // (the type's at the wearer's size: a young one's hands are where its smaller arms end)
    const [type, ...looks] = host.key.split('#')
    const size = looks.find(look => look === 'baby' || look === 'small' || look === 'slim')
    const hands = wearerEntry(size ? `${type}#${size}` : type, 'hands')?.hands ?? own.hands
    for (const [hand, item] of [['main', main], ['off', off]]) {
      if (!item) continue
      const arm = (hand === 'main') === (mainArm === 'right') ? 'right' : 'left'
      const used = using === hand ? useTicks : undefined
      if (itemName(item) === 'spyglass' && used !== undefined && own.hat) {
        // PlayerItemInHandLayer.renderItemHeldToEye
        wanted[arm] = { at: own.hat, item, key: 'spyglass', display: 'head', shift: [arm === 'right' ? 2.5 / 16 : -2.5 / 16, -0.0625, 0] }
      } else wanted[arm] = { at: hands[arm] ?? own.hands[arm], item, key: heldItemKey(item, used), display: arm === 'right' ? 'hand' : 'lefthand' }
    }
  } else if (own.hold && main) wanted.hold = { at: own.hold, item: main, key: itemName(main), display: 'given' }
  if (head && wearerEntry(host.key, 'hat') && gameData().equippable?.[itemName(head)]?.[0] !== 'head') {
    const entry = wearerEntry(host.key, 'hat')
    const skull = gameData().skulls?.[itemName(head)]
    wanted.hat = skull && entry.skull ? { at: entry.skull, skull, item: head, key: itemName(head) } : { at: entry.hat, item: head, key: itemName(head), display: 'head' }
  }
  let changed = false
  for (const where of ['right', 'left', 'hold', 'hat']) {
    const want = wanted[where]
    const is = want && want.at ? JSON.stringify([want.key, want.display, want.item.dye, glints(want.item), lookOf(want.item)]) : null
    if ((mesh.hung[where]?.is ?? null) === is) continue
    mesh.hung[where]?.takeDown()
    mesh.hung[where] = is ? hang(mesh, want, is, version) : undefined
    changed = true
  }
  return changed
}

function hang (mesh, { at, item, key, display, skull, shift }, is, version) {
  const pose = hook(mesh, at)
  if (!pose) return { is, takeDown () {} }
  const inner = new THREE.Group() // (what a spear's thrust moves: thrustSpear)
  if (shift) inner.position.set(...shift)
  pose.add(inner)
  const owned = []
  const held = skull ? buildLayers(wearingSkin([skull], headSkin(item.profile, version)), version, { parts: {}, moving: [] }, owned, []) : getItemMesh(key, version, () => new THREE.Object3D(), display, { dye: item.dye, glint: glints(item), patterned: lookOf(item) })
  inner.add(held)
  return {
    is,
    inner,
    takeDown () {
      const under = pose.parent
      under.remove(pose)
      if (under.userData.shift !== undefined) {
        const host = mesh.gameModel
        under.parent?.remove(under)
        host.parts[under.name] = host.parts[under.name].filter(group => group !== under)
        host.moving = host.moving.filter(part => part.group !== under)
      }
      dispose3(held)
      for (const material of owned) material.dispose()
    }
  }
}

// SpearAnimations.thirdPersonAttackItem: a spear runs out of the hand while it is thrust (`reach`: the item's
// own, in blocks); and thirdPersonUseItem: one being charged is drawn back, tilted and turned as its charge goes
// (`charging`: { arm, kinetic, time, attackTime } for the arm whose hand uses a spear)
function thrustSpear (mesh, arm, attackTime, reach, charging) {
  for (const side of ['right', 'left']) {
    const inner = mesh.hung?.[side]?.inner
    if (!inner) continue
    const thrust = side === arm && reach !== undefined ? spearThrust(attackTime, reach) : null
    const held = charging?.arm === side && charging.time !== 0 ? spearHeld(charging.kinetic, charging.time, charging.attackTime, side === 'right' ? 1 : -1) : null
    if (!thrust && !held && !inner.userData.thrust) continue
    inner.userData.thrust = !!(thrust || held)
    inner.matrixAutoUpdate = false
    inner.matrix.identity()
    if (thrust) {
      inner.matrix.makeTranslation(0, -0.125, 0.125)
        .multiply(new THREE.Matrix4().makeRotationX(thrust.tilt))
        .multiply(new THREE.Matrix4().makeTranslation(0, 0.125 + thrust.reach, -0.125))
    }
    if (held) {
      inner.matrix
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, held.back))
        .multiply(new THREE.Matrix4().makeTranslation(0, -0.03125, 0.125))
        .multiply(new THREE.Matrix4().makeRotationX(held.tilt))
        .multiply(new THREE.Matrix4().makeTranslation(0, 0.03125, -0.125))
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.125))
        .multiply(new THREE.Matrix4().makeRotationY(held.turn))
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.125))
    }
    inner.matrixWorldNeedsUpdate = true
  }
}

// How a spear times its charge (the models file's: [delay, dismount, knockback, damage, forward]), or null
function kineticOf (item) {
  return gameData()?.kinetic?.[itemName(item)] ?? null
}

// How an item is swung: { type ('WHACK', 'STAB' or 'NONE'), ticks, reach } (the item's SWING_ANIMATION component)
function swingOf (item) {
  const [type, ticks, reach] = gameData()?.swings?.[itemName(item)] ?? ['WHACK', 6, 0]
  return { type, ticks, reach }
}

// Take everything off (a mesh that is being done away with)
function undress (mesh) {
  for (const worn of Object.values(mesh.armour ?? {})) worn.on?.takeOff()
  for (const hung of Object.values(mesh.hung ?? {})) hung?.takeDown()
  mesh.armour = undefined
  mesh.hung = undefined
}

module.exports = { wearArmour, wornLayers, holdItems, heldItemKey, thrustSpear, kineticOf, swingOf, undress, itemName, glints, lookOf }
