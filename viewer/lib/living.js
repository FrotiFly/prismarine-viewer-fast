// The clocks of a living entity, as the game client keeps them between the server's packets (Minecraft
// 26.1.2, net.minecraft.world.entity.LivingEntity and WalkAnimationState): its age, its walk, the swing of
// its arm, the red of being hurt, its death, how long it has been using an item, how far into swimming it
// is and how long it has glided, and for a player the turn of the body after the head. They move in ticks of 50 ms; what is drawn lies between two of them.
const HURT_TICKS = 10 // LivingEntity.handleDamageEvent: hurtDuration
const DEATH_TICKS = 20
const SWING_TICKS = 6 // SwingAnimation.DEFAULT
const MAX_HEAD_TURN = 50 * Math.PI / 180 // getMaxHeadRotationRelativeToBody
const MOST_TICKS = 200 // (a picture taken after a long pause does not live through all of it)

const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle))
const lerp = (by, from, to) => from + by * (to - from)

class Living {
  constructor () {
    this.baby = false // (its legs take three steps for one: updateWalkAnimation)
    this.partial = 0
    this.age = 0
    this.riding = false
    this.walk = { speed: 0, speedOld: 0, pos: 0 }
    this.swingTicks = SWING_TICKS
    this.swinging = false
    this.swingTime = 0
    this.swingHand = 'main'
    this.attack = 0
    this.attackOld = 0
    this.hurtTime = 0
    this.deathTime = 0
    this.dead = false
    this.using = null // 'main' or 'off'
    this.useTicks = 0
    this.swimming = false // (isVisuallySwimming: the swimming pose; set from outside)
    this.swimAmount = 0
    this.swimAmountOld = 0
    this.fallFlying = false // (isFallFlying: the shared flag; set from outside)
    this.fallFlyTicks = 0
    this.motion = [0, 0, 0] // how far it went in its last tick (getDeltaMovement)
    // Where it was at its last two ticks, and where its cape is dragged to (ClientAvatarState's cloak, which
    // starts at the world's origin as the game's does)
    this.at = null
    this.atOld = null
    this.cloak = [0, 0, 0]
    this.cloakOld = [0, 0, 0]
    this.body = undefined // the body's yaw, as the game counts (radians), once turnBody has been told one
    this.bodyOld = undefined
    this.last = null
  }

  // LivingEntity.swing: a new swing starts unless the last one is in its first half
  swing (hand = 'main', ticks = SWING_TICKS) {
    if (this.swinging && this.swingTime >= 0 && this.swingTime < Math.floor(this.swingTicks / 2)) return
    this.swingTicks = ticks
    this.swingTime = -1
    this.swinging = true
    this.swingHand = hand
  }

  hurt () {
    this.hurtTime = HURT_TICKS
    this.walk.speed = 1.5
  }

  die () {
    this.dead = true
  }

  use (hand) {
    if (hand !== this.using) this.useTicks = 0
    this.using = hand
  }

  // Let `ticks` (a fraction counts) go by, for an entity that now stands at x, z and looks at `yaw` (the
  // game's, radians; only a player's body is turned by it)
  advance (ticks, { x, y = 0, z, yaw } = {}) {
    this.partial += ticks
    const whole = Math.min(MOST_TICKS, Math.floor(this.partial))
    if (whole === 0 && this.last) return
    this.partial -= Math.floor(this.partial)
    const dx = this.last ? x - this.last.x : 0
    const dy = this.last ? y - this.last.y : 0
    const dz = this.last ? z - this.last.z : 0
    this.last = { x, y, z }
    if (whole > 0) this.motion = [dx / whole, dy / whole, dz / whole]
    const from = this.at ?? [x, y, z]
    for (let i = 0; i < whole; i++) {
      const along = (i + 1) / whole
      this.tick(dx / whole, dz / whole, yaw, [from[0] + (x - from[0]) * along, from[1] + (y - from[1]) * along, from[2] + (z - from[2]) * along])
    }
  }

  // ClientAvatarState.moveCloak: the cape is dragged a quarter of the way to where it is each tick, and
  // jumps there from more than ten blocks off
  moveCloak (at) {
    this.atOld = this.at ?? at
    this.at = at
    const cloak = this.cloak.slice()
    const cloakOld = this.cloak.slice()
    for (let axis = 0; axis < 3; axis++) {
      const off = at[axis] - cloak[axis]
      if (off > 10 || off < -10) cloak[axis] = cloakOld[axis] = at[axis]
      else cloak[axis] += off * 0.25
    }
    this.cloak = cloak
    this.cloakOld = cloakOld
  }

  // AvatarRenderer.extractCapeState: how the cape flaps up (by how far it is below), leans out behind (by how far
  // it is behind, less the more it glides) and to the side, in degrees. The walk's part of the flap is the
  // local player's alone, which the viewer does not draw.
  capeState (partial, bodyYaw, fallFlyingTicks) {
    if (!this.at) return { flap: 0, lean: 0, lean2: 0 }
    const delta = [0, 1, 2].map((axis) => lerp(partial, this.cloakOld[axis], this.cloak[axis]) - lerp(partial, this.atOld[axis], this.at[axis]))
    const forwardX = Math.sin(bodyYaw ?? 0)
    const forwardZ = -Math.cos(bodyYaw ?? 0)
    const flyingScale = Math.min(1, Math.max(0, fallFlyingTicks * fallFlyingTicks / 100))
    return {
      flap: Math.min(32, Math.max(-6, delta[1] * 10)),
      lean: Math.min(150, Math.max(0, (delta[0] * forwardX + delta[2] * forwardZ) * 100 * (1 - flyingScale))),
      lean2: Math.min(20, Math.max(-20, (delta[0] * forwardZ - delta[2] * forwardX) * 100))
    }
  }

  tick (dx, dz, yaw, at) {
    this.age++
    if (at) this.moveCloak(at)
    if (this.hurtTime > 0) this.hurtTime--
    if (this.dead && this.deathTime < DEATH_TICKS) this.deathTime++
    if (this.using) this.useTicks++
    // updateSwimAmount, and the count of ticks gliding (LivingEntity.tick)
    this.swimAmountOld = this.swimAmount
    this.swimAmount = this.swimming ? Math.min(1, this.swimAmount + 0.09) : Math.max(0, this.swimAmount - 0.09)
    this.fallFlyTicks = this.fallFlying ? this.fallFlyTicks + 1 : 0

    // updateSwingTime
    this.attackOld = this.attack
    if (this.swinging) {
      this.swingTime++
      if (this.swingTime >= this.swingTicks) {
        this.swingTime = 0
        this.swinging = false
      }
    } else this.swingTime = 0
    this.attack = this.swingTime / this.swingTicks

    // calculateEntityAnimation
    const walk = this.walk
    if (this.riding || this.dead) {
      walk.speed = walk.speedOld = walk.pos = 0
    } else {
      walk.speedOld = walk.speed
      walk.speed += (Math.min(1, Math.hypot(dx, dz) * 4) - walk.speed) * 0.4
      walk.pos += walk.speed
    }
    if (yaw !== undefined) this.turnBody(dx, dz, yaw)
  }

  // LivingEntity.tick and tickHeadTurn: the body comes round to where the feet go (backwards when they go
  // back), to where the player looks while the arm swings, and never more than 50 degrees behind the look
  turnBody (dx, dz, yaw) {
    if (this.body === undefined) this.body = yaw
    this.bodyOld = this.body
    let towards = this.body
    if (dx * dx + dz * dz > 0.0025) {
      const heading = Math.atan2(dz, dx) - Math.PI / 2
      const off = Math.abs(wrap(yaw) - heading) * 180 / Math.PI
      towards = off > 95 && off < 265 ? heading - Math.PI : heading
    }
    if (this.attack > 0) towards = yaw
    this.body += wrap(towards - this.body) * 0.3
    const behind = wrap(yaw - this.body)
    if (Math.abs(behind) > MAX_HEAD_TURN) this.body += behind - Math.sign(behind) * MAX_HEAD_TURN
  }

  // What gliding takes from how it moves: speedValue (HumanoidMobRenderer: the square of its speed over 0.2,
  // cubed, at least 1), and how far its wings spread (ElytraAnimationState.tick: all the way unless it comes
  // down, less the steeper it does)
  gliding () {
    if (!this.fallFlying) return { speedValue: 1, glideRatio: 1 }
    const [dx, dy, dz] = this.motion
    const square = dx * dx + dy * dy + dz * dz
    const speed = square / 0.2
    const length = Math.sqrt(square)
    return { speedValue: Math.max(1, speed * speed * speed), glideRatio: dy < 0 && length > 0 ? 1 - Math.pow(-dy / length, 1.5) : 1 }
  }

  /** What there is to draw now (HumanoidRenderState's names): between the last tick and the next. */
  moment () {
    const { walk, partial } = this
    // getAttackAnim: from the last part of a swing on to its end, not back to its start
    let step = this.attack - this.attackOld
    if (step < 0) step++
    return {
      age: this.age + partial,
      walkPos: (walk.pos - walk.speed * (1 - partial)) * (this.baby ? 3 : 1),
      walkSpeed: Math.min(1, lerp(partial, walk.speedOld, walk.speed)),
      attackTime: this.attackOld + step * partial,
      attackHand: this.swingHand,
      swinging: this.swinging,
      hurt: this.hurtTime > 0 || this.dead,
      deathTime: this.deathTime > 0 ? this.deathTime + (this.deathTime < DEATH_TICKS ? partial : 0) : 0,
      using: this.using,
      useTicks: this.using ? this.useTicks + partial : 0,
      riding: this.riding,
      swimAmount: lerp(partial, this.swimAmountOld, this.swimAmount),
      fallFlying: this.fallFlying,
      motion: this.motion,
      fallFlyingTicks: this.fallFlying ? this.fallFlyTicks + partial : 0,
      ...this.gliding(),
      bodyYaw: this.body === undefined ? undefined : this.bodyOld + wrap(this.body - this.bodyOld) * partial,
      // (not `cape`: the pose's state is copied onto the model, whose cape is its own)
      capeSwing: this.capeState(partial, this.body === undefined ? undefined : this.bodyOld + wrap(this.body - this.bodyOld) * partial, this.fallFlying ? this.fallFlyTicks + partial : 0)
    }
  }
}

// LivingEntityRenderer.setupRotations: how far a dying entity has fallen over, 0..1 of its quarter (or, a
// spider, half) turn
function fallen (deathTime) {
  return deathTime > 0 ? Math.min(1, Math.sqrt(Math.max(0, (deathTime - 1) / 20 * 1.6))) : 0
}

module.exports = { Living, fallen, SWING_TICKS }
