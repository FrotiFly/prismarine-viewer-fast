// The blocks that move: chests and shulker boxes open and close, bells swing, pots wobble, the enchanting
// table's book opens to whoever comes near. The server says only that something happened (the block event
// packet: an action and a number); the rest is the client's, tick by tick, as here.
// Derived from Minecraft 26.1.2: the block entities named below (net.minecraft.world.level.block.entity)
// for the clocks, their renderers and models (net.minecraft.client.renderer.blockentity,
// net.minecraft.client.model.object) for the shapes. The parts moved are those of the models file, by name.
const THREE = require('three')

const PI = Math.PI
const lerp = (by, from, to) => from + by * (to - from)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle))

// Direction.from3DDataValue
const DIRECTIONS = ['down', 'up', 'north', 'south', 'west', 'east']

// ChestLidController, which chests, trapped chests, copper chests and ender chests share. Action 1: how many
// have it open.
class Lid {
  constructor () {
    this.open = this.old = 0
    this.wanted = false
  }

  act (action, param) {
    if (action === 1) this.wanted = param > 0
  }

  tick () {
    this.old = this.open
    this.open = this.wanted ? Math.min(1, this.open + 0.1) : Math.max(0, this.open - 0.1)
    return this.open !== this.old || this.open !== (this.wanted ? 1 : 0)
  }

  at (partial) {
    return lerp(partial, this.old, this.open)
  }
}

// ShulkerBoxBlockEntity: the first to open it and the last to close it count, nobody in between
class ShulkerLid extends Lid {
  act (action, param) {
    if (action === 1 && param <= 1) this.wanted = param === 1
  }
}

// BellBlockEntity: rung from a side, it swings for 50 ticks
class Bell {
  act (action, param) {
    if (action !== 1) return
    this.from = DIRECTIONS[param]
    this.ticks = 0
  }

  tick () {
    if (this.from && ++this.ticks >= 50) {
      this.from = undefined
      this.ticks = 0
    }
    return !!this.from
  }

  at (partial) {
    return this.from ? [this.ticks + partial, this.from] : [0, undefined]
  }
}

// DecoratedPotBlockEntity.WobbleStyle: something went in (0, for 7 ticks) or would not go in (1, for 10)
class Pot {
  act (action, param) {
    if (action !== 1 || param > 1) return
    this.lasts = param === 0 ? 7 : 10
    this.ticks = 0
  }

  tick () {
    if (this.lasts && ++this.ticks > this.lasts) this.lasts = undefined
    return !!this.lasts
  }

  at (partial) {
    return this.lasts ? (this.ticks + partial) / this.lasts : 0
  }
}

// EnchantingTableBlockEntity.bookAnimationTick: opens to the nearest player within three blocks and turns
// to them, its pages flipping now and then; with nobody there it shuts and turns slowly
class Book {
  constructor () {
    Object.assign(this, { time: 0, flip: 0, flipOld: 0, flipTo: 0, flipBy: 0, open: 0, openOld: 0, turn: 0, turnOld: 0, turnTo: 0 })
  }

  act () {}

  // `player`: where the nearest one stands from the table's middle ([x, z]), or null
  tick (player, random = Math.random) {
    this.openOld = this.open
    this.turnOld = this.turn
    this.flipOld = this.flip
    if (player) {
      this.turnTo = Math.atan2(player[1], player[0])
      this.open += 0.1
      if (this.open < 0.5 || Math.floor(random() * 40) === 0) {
        const before = this.flipTo
        // (as likely as two throws of a four-sided die differ)
        for (let tries = 0; tries < 20 && before === this.flipTo; tries++) this.flipTo += Math.floor(random() * 4) - Math.floor(random() * 4)
      }
    } else {
      this.turnTo += 0.02
      this.open -= 0.1
    }
    this.turn = wrap(this.turn)
    this.turnTo = wrap(this.turnTo)
    this.turn += wrap(this.turnTo - this.turn) * 0.4
    this.open = clamp(this.open, 0, 1)
    this.time++
    this.flipBy += (clamp((this.flipTo - this.flip) * 0.4, -0.2, 0.2) - this.flipBy) * 0.9
    this.flip += this.flipBy
    return true
  }

  at (partial) {
    return [this.time + partial, lerp(partial, this.flipOld, this.flip), lerp(partial, this.openOld, this.open), this.turnOld + wrap(this.turn - this.turnOld) * partial]
  }
}

// ChestModel.setupAnim, under ChestRenderer.submit's easing
function poseChest (model, open) {
  const turn = -(1 - Math.pow(1 - open, 3)) * PI / 2
  for (const name of ['lid', 'lock']) for (const part of model.parts[name] ?? []) part.rotation.x = turn
}

// ShulkerBoxRenderer.ShulkerBoxModel.setupAnim
function poseShulker (model, open) {
  for (const part of model.parts.lid ?? []) {
    part.position.y = (24 - open * 8) / 16
    part.rotation.y = open * PI * 3 / 2
  }
}

// BellModel.setupAnim
function poseBell (model, [ticks, from]) {
  const swing = from ? Math.sin(ticks / PI) / (4 + ticks / 3) : 0
  for (const part of model.parts.bell_body ?? []) {
    part.rotation.x = from === 'north' ? -swing : from === 'south' ? swing : 0
    part.rotation.z = from === 'east' ? -swing : from === 'west' ? swing : 0
  }
}

// DecoratedPotRenderer.submit. (It has two ways to wobble and picks by the state's wobbleStyle, which
// extractRenderState never fills in: the game only ever draws this one, a turn to and fro.)
function posePot (model, progress) {
  const turn = progress >= 0 && progress <= 1 ? Math.sin(-progress * 3 * PI) * 0.125 * (1 - progress) : 0
  const about = new THREE.Matrix4().makeTranslation(0.5, 0, 0.5)
    .multiply(new THREE.Matrix4().makeRotationY(turn))
    .multiply(new THREE.Matrix4().makeTranslation(-0.5, 0, -0.5))
  for (const posed of model.posed) {
    if (!posed.userData.rest) posed.userData.rest = posed.matrix.clone()
    posed.matrix.copy(posed.userData.rest).multiply(about)
    posed.matrixWorldNeedsUpdate = true
  }
}

// EnchantTableRenderer.submit and BookModel.setupAnim
function poseBook (model, [time, flip, open, turn]) {
  for (const posed of model.posed) {
    posed.matrix.makeTranslation(0.5, 0.85 + Math.sin(time * 0.1) * 0.01, 0.5)
      .multiply(new THREE.Matrix4().makeRotationY(-turn))
      .multiply(new THREE.Matrix4().makeRotationZ(80 * PI / 180))
    posed.matrixWorldNeedsUpdate = true
  }
  const page = (at) => { const x = flip + at; return clamp((x - Math.floor(x)) * 1.6 - 0.3, 0, 1) }
  const spread = (Math.sin(time * 0.02) * 0.1 + 1.25) * open
  const turns = {
    left_lid: PI + spread,
    right_lid: -spread,
    left_pages: spread,
    right_pages: -spread,
    flip_page1: spread - spread * 2 * page(0.25),
    flip_page2: spread - spread * 2 * page(0.75)
  }
  for (const [name, yRot] of Object.entries(turns)) {
    for (const part of model.parts[name] ?? []) {
      part.rotation.y = yRot
      if (!name.endsWith('_lid')) part.position.x = Math.sin(spread) / 16
    }
  }
}

// What moves and how, by the block's name; `hold` names what a still picture is held at (Entities.hold)
const CHEST = { Clock: Lid, pose: poseChest, hold: 'lid' }
const SHULKER = { Clock: ShulkerLid, pose: poseShulker, hold: 'lid' }
const OTHERS = {
  bell: { Clock: Bell, pose: poseBell, hold: 'bell' },
  decorated_pot: { Clock: Pot, pose: posePot, hold: 'pot' },
  enchanting_table: { Clock: Book, pose: poseBook, hold: 'book' }
}

function blockAnimation (name) {
  if (/(^|_)chest$/.test(name)) return CHEST
  if (/(^|_)shulker_box$/.test(name)) return SHULKER
  return OTHERS[name]
}

// ChestBlock.getConnectedDirection: from one half of a double chest to the other, [x, z]; null for a single
const CLOCKWISE = { north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1] }
function otherHalf ({ type, facing } = {}) {
  const right = CLOCKWISE[facing]
  if (!right || (type !== 'left' && type !== 'right')) return null
  return type === 'left' ? right : [-right[0] + 0, -right[1] + 0]
}

module.exports = { blockAnimation, otherHalf, Lid, ShulkerLid, Bell, Pot, Book }
