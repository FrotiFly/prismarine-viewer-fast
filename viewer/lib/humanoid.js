// How the game poses a player's model (Minecraft 26.1.2, net.minecraft.client.model.HumanoidModel.setupAnim
// with AnimationUtils, SpearAnimations and PlayerModel): the look, the walk, a swing of the arm, what the
// hands do with what they hold, sneaking, riding, swimming, gliding, and the sway of idle arms. Mobs do not come through here:
// the models file says how their parts move (gameModels.js).
//
// Plain numbers in, plain numbers out: angles in radians, places in the model's sixteenths, all in the
// game's own model space (y down), which the models file's parts are in too.
// test/humanoid.test.js holds it against poses the real client worked out (test/fixtures/playerPoses.json).
const PI = Math.PI
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const lerp = (by, from, to) => from + by * (to - from)
// Mth.rotLerpRad: the short way round
function rotLerpRad (by, from, to) {
  let diff = to - from
  while (diff < -PI) diff += PI * 2
  while (diff >= PI) diff -= PI * 2
  return from + by * diff
}
// HumanoidModel.quadraticArmUpdate
const quadratic = (x) => -65 * x + x * x

// HumanoidModel.ArmPose: whether the pose takes both arms, and whether it sets the other arm as well
const TWO_HANDED = new Set(['BOW_AND_ARROW', 'CROSSBOW_CHARGE', 'CROSSBOW_HOLD'])
const POSES_OTHER_ARM = new Set(['BOW_AND_ARROW', 'THROW_TRIDENT', 'CROSSBOW_CHARGE', 'CROSSBOW_HOLD', 'SPEAR'])

// Where the parts are before anything moves them (HumanoidModel.createMesh's PartPoses)
const REST = { head: [0, 0, 0], body: [0, 0, 0], right_arm: [-5, 2, 0], left_arm: [5, 2, 0], right_leg: [-1.9, 12, 0], left_leg: [1.9, 12, 0] }

// The part of `time` that lies between `start` and `end`, 0..1 (SpearAnimations.progress)
const progress = (time, start, end) => clamp((time - start) / (end - start), 0, 1)
// net.minecraft.util.Ease
const outQuart = (x) => 1 - Math.pow(1 - x, 4)
const inQuad = (x) => x * x
const inOutSine = (x) => -(Math.cos(PI * x) - 1) / 2
const inOutExpo = (x) => x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2
const outCubic = (x) => 1 - Math.pow(1 - x, 3)
const outCirc = (x) => Math.sqrt(1 - (x - 1) * (x - 1))
const inCirc = (x) => 1 - Math.sqrt(1 - x * x)
const outBack = (x) => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2)
const inOutElastic = (x) => {
  if (x === 0 || x === 1) return x
  const sin = Math.sin((20 * x - 11.125) * PI * 4 / 9)
  return x < 0.5 ? -(Math.pow(2, 20 * x - 10) * sin) / 2 : Math.pow(2, -20 * x + 10) * sin / 2 + 1
}

/**
 * Where a spear's charge is after `time` ticks of use (SpearAnimations.UseParams.fromKineticWeapon), from its
 * timing (`kinetic`: [delay ticks, the most ticks its dismount, knockback and damage last, forward movement], as
 * the models file has it): it is raised, sways, is lowered and is raised back.
 */
function spearCharge (kinetic, time) {
  const [delay, dismount, knockback, damage] = kinetic
  const finishSwaying = dismount + delay
  const startSwaying = finishSwaying - 20
  const finishLowering = knockback + delay
  const startLowering = finishLowering - 40
  const finishRaisingBack = damage + delay
  const raise = progress(time, 0, delay)
  const sway = progress(time, startSwaying, finishSwaying)
  const raiseBack = progress(time, finishRaisingBack - 5, finishRaisingBack)
  const swayIntensity = 2 * outCirc(sway) - 2 * inCirc(raiseBack)
  return {
    raise,
    raiseStart: progress(raise, 0, 0.5),
    raiseMiddle: progress(raise, 0.5, 0.8),
    raiseEnd: progress(raise, 0.8, 1),
    sway,
    lower: outCubic(inOutElastic(progress(time - 20, startLowering, finishLowering))),
    raiseBack,
    swayIntensity,
    swaySlow: Math.sin(time * 19 * PI / 180) * swayIntensity,
    swayFast: Math.sin(time * 30 * PI / 180) * swayIntensity
  }
}

/**
 * The pose of each part: { head, body, right_arm, left_arm, right_leg, left_leg }, each
 * [x, y, z, xRot, yRot, zRot]. `state` (HumanoidRenderState, all optional):
 *   headYaw, headPitch     the head's yaw less the body's, and its pitch (positive down)
 *   walkPos, walkSpeed     walkAnimationPos, walkAnimationSpeed
 *   age                    ageInTicks
 *   attackTime, attackArm  0..1 through a swing, and 'right' or 'left'; swing 'STAB' for a spear's
 *   rightPose, leftPose    HumanoidModel.ArmPose by name
 *   using, useHand, mainArm, useTicks, chargeTicks   an item in use: in the 'main' or 'off' hand, for how
 *                          long, and how long a crossbow takes to load
 *   crouching, riding
 *   swimAmount             0..1, how far into swimming (LivingEntity.getSwimAmount)
 *   fallFlying, speedValue gliding on wings, and how fast (HumanoidRenderState.speedValue: the walk is slowed by it)
 *   rightKinetic, leftKinetic  the timing of a spear in the right or left hand, as the models file has it
 */
function humanoidPose (state = {}) {
  const {
    headYaw = 0, headPitch = 0, walkPos = 0, walkSpeed = 0, age = 0, attackTime = 0, attackArm = 'right', swing = 'WHACK',
    rightPose = 'EMPTY', leftPose = 'EMPTY', using = false, useHand = 'main', mainArm = 'right', useTicks = 0, chargeTicks = 25,
    crouching = false, riding = false, swimAmount = 0, fallFlying = false, speedValue = 1, rightKinetic = null, leftKinetic = null
  } = state
  const pose = {}
  for (const [name, [x, y, z]] of Object.entries(REST)) pose[name] = { x, y, z, xRot: 0, yRot: 0, zRot: 0 }
  const { head, body, right_arm: rightArm, left_arm: leftArm, right_leg: rightLeg, left_leg: leftLeg } = pose

  head.xRot = headPitch
  head.yRot = headYaw
  // (gliding, the head looks ahead; swimming, it turns that way as the swim comes on)
  if (fallFlying) head.xRot = -PI / 4
  else if (swimAmount > 0) head.xRot = rotLerpRad(swimAmount, head.xRot, -PI / 4)
  const stride = walkPos * 0.6662
  rightArm.xRot = Math.cos(stride + PI) * 2 * walkSpeed * 0.5 / speedValue
  leftArm.xRot = Math.cos(stride) * 2 * walkSpeed * 0.5 / speedValue
  rightLeg.xRot = Math.cos(stride) * 1.4 * walkSpeed / speedValue
  leftLeg.xRot = Math.cos(stride + PI) * 1.4 * walkSpeed / speedValue
  rightLeg.yRot = 0.005
  leftLeg.yRot = -0.005
  rightLeg.zRot = 0.005
  leftLeg.zRot = -0.005
  if (riding) {
    rightArm.xRot -= PI / 5
    leftArm.xRot -= PI / 5
    Object.assign(rightLeg, { xRot: -1.4137167, yRot: PI / 10, zRot: 0.07853982 })
    Object.assign(leftLeg, { xRot: -1.4137167, yRot: -PI / 10, zRot: -0.07853982 })
  }

  // poseRightArm and poseLeftArm: `side` is 1 for the right arm, -1 for the left
  const poseArm = (side) => {
    const arm = side > 0 ? rightArm : leftArm
    const other = side > 0 ? leftArm : rightArm
    switch (side > 0 ? rightPose : leftPose) {
      case 'EMPTY':
        arm.yRot = 0
        break
      case 'ITEM':
        arm.xRot = arm.xRot * 0.5 - PI / 10
        arm.yRot = 0
        break
      case 'BLOCK':
        arm.xRot = arm.xRot * 0.5 - 0.9424779 + clamp(head.xRot, -PI * 4 / 9, 0.43633232)
        arm.yRot = -side * PI / 6 + clamp(head.yRot, -PI / 6, PI / 6)
        break
      case 'BOW_AND_ARROW':
        arm.yRot = -side * 0.1 + head.yRot
        other.yRot = side * 0.5 + head.yRot
        arm.xRot = other.xRot = -PI / 2 + head.xRot
        break
      case 'THROW_TRIDENT':
        arm.xRot = arm.xRot * 0.5 - PI
        arm.yRot = 0
        break
      case 'CROSSBOW_CHARGE': {
        const loaded = clamp(useTicks, 0, chargeTicks) / chargeTicks
        arm.yRot = -side * 0.8
        arm.xRot = -0.97079635
        other.yRot = side * lerp(loaded, 0.4, 0.85)
        other.xRot = lerp(loaded, arm.xRot, -PI / 2)
        break
      }
      case 'CROSSBOW_HOLD':
        arm.yRot = -side * 0.3 + head.yRot
        other.yRot = side * 0.6 + head.yRot
        arm.xRot = -PI / 2 + head.xRot + 0.1
        other.xRot = -1.5 + head.xRot
        break
      case 'SPYGLASS':
        arm.xRot = clamp(head.xRot - 1.9198622 - (crouching ? PI / 12 : 0), -2.4, 3.3)
        arm.yRot = head.yRot - side * PI / 12
        break
      case 'TOOT_HORN':
        arm.xRot = clamp(head.xRot, -1.2, 1.2) - 1.4835298
        arm.yRot = head.yRot - side * PI / 6
        break
      case 'BRUSH':
        arm.xRot = arm.xRot * 0.5 - PI / 5
        arm.yRot = 0
        break
      case 'SPEAR': {
        // (SpearAnimations.thirdPersonHandUse: a spear held ready, lower gliding or swimming, and as it is
        // charged raised, swayed, lowered and raised back with the spear's own timing, when this arm's hand is
        // the one using it, the right taken for the main hand whichever is the main arm, as the game has it)
        arm.yRot = clamp(-0.1 * side + head.yRot, -PI / 3, PI / 3)
        arm.xRot = -PI / 2 + head.xRot + 0.8
        if (fallFlying || swimAmount > 0) arm.xRot -= 0.9599311
        arm.xRot = clamp(arm.xRot, -PI * 2 / 3, PI / 6)
        const kinetic = side > 0 ? rightKinetic : leftKinetic
        if (useTicks > 0 && (!using || useHand === (side > 0 ? 'main' : 'off')) && kinetic) {
          const charge = spearCharge(kinetic, useTicks)
          arm.yRot += -side * charge.swayFast * PI / 180 * charge.swayIntensity
          arm.zRot += -side * charge.swaySlow * PI / 180 * charge.swayIntensity * 0.5
          arm.xRot += PI / 180 * (-40 * charge.raiseStart + 30 * charge.raiseMiddle - 20 * charge.raiseEnd + 20 * charge.lower + 10 * charge.raiseBack + 0.6 * charge.swaySlow * charge.swayIntensity)
        }
      }
    }
  }
  const rightHanded = mainArm === 'right'
  // The arm that is posed first may pose the other one too: the one using an item, else (as the game has
  // it) the left unless the off hand's pose needs two hands, the other way round for the left-handed
  const rightFirst = using ? (useHand === 'main') === rightHanded : rightHanded === TWO_HANDED.has(rightHanded ? leftPose : rightPose)
  if (rightFirst) {
    poseArm(1)
    if (!POSES_OTHER_ARM.has(rightPose)) poseArm(-1)
  } else {
    poseArm(-1)
    if (!POSES_OTHER_ARM.has(leftPose)) poseArm(1)
  }

  if (attackTime > 0) {
    // setupAttackAnimation
    body.yRot = Math.sin(Math.sqrt(attackTime) * PI * 2) * 0.2 * (attackArm === 'left' ? -1 : 1)
    rightArm.z = Math.sin(body.yRot) * 5
    rightArm.x = -Math.cos(body.yRot) * 5
    leftArm.z = -Math.sin(body.yRot) * 5
    leftArm.x = Math.cos(body.yRot) * 5
    const arm = attackArm === 'left' ? leftArm : rightArm
    if (swing === 'STAB') {
      // (SpearAnimations.thirdPersonAttackHand takes the body's turn off the arms again)
      const thrust = 90 * inOutSine(progress(attackTime, 0, 0.05)) - 120 * inQuad(progress(attackTime, 0.05, 0.2)) + 30 * inOutExpo(progress(attackTime, 0.4, 1))
      arm.xRot += thrust * PI / 180
    } else {
      rightArm.yRot += body.yRot
      leftArm.yRot += body.yRot
      leftArm.xRot += body.yRot
      if (swing === 'WHACK') {
        const reach = Math.sin(attackTime * PI)
        arm.xRot -= Math.sin(outQuart(attackTime) * PI) * 1.2 + reach * -(head.xRot - 0.7) * 0.75
        arm.yRot += body.yRot * 2
        arm.zRot += reach * -0.4
      }
    }
  }

  if (crouching) {
    body.xRot = 0.5
    rightArm.xRot += 0.4
    leftArm.xRot += 0.4
    rightLeg.z += 4
    leftLeg.z += 4
    head.y += 4.2
    body.y += 3.2
    leftArm.y += 3.2
    rightArm.y += 3.2
  }

  if (rightPose !== 'SPYGLASS') sway(rightArm, age, 1)
  if (leftPose !== 'SPYGLASS') sway(leftArm, age, -1)

  if (swimAmount > 0) {
    // The stroke, through 26 steps of the walk: arms forward and round (the right arm by lerp, the left by
    // rotLerpRad, as the game has them), an arm that strikes or holds a spear left out; the legs kick
    const at = walkPos % 26
    const rightSwim = rightPose !== 'SPEAR' && (attackArm !== 'right' || !(attackTime > 0)) ? swimAmount : 0
    const leftSwim = leftPose !== 'SPEAR' && (attackArm !== 'left' || !(attackTime > 0)) ? swimAmount : 0
    if (!using) {
      let left, right
      if (at < 14) {
        const reach = 1.8707964 * quadratic(at) / quadratic(14)
        left = [0, PI, PI + reach]
        right = [0, PI, PI - reach]
      } else if (at >= 14 && at < 22) {
        const along = (at - 14) / 8
        left = [PI / 2 * along, PI, 5.012389 - 1.8707964 * along]
        right = [PI / 2 * along, PI, 1.2707963 + 1.8707964 * along]
      } else if (at >= 22 && at < 26) {
        const along = (at - 22) / 4
        left = [PI / 2 - PI / 2 * along, PI, PI]
        right = [PI / 2 - PI / 2 * along, PI, PI]
      }
      if (left) {
        leftArm.xRot = rotLerpRad(leftSwim, leftArm.xRot, left[0])
        rightArm.xRot = lerp(rightSwim, rightArm.xRot, right[0])
        leftArm.yRot = rotLerpRad(leftSwim, leftArm.yRot, left[1])
        rightArm.yRot = lerp(rightSwim, rightArm.yRot, right[1])
        leftArm.zRot = rotLerpRad(leftSwim, leftArm.zRot, left[2])
        rightArm.zRot = lerp(rightSwim, rightArm.zRot, right[2])
      }
    }
    leftLeg.xRot = lerp(swimAmount, leftLeg.xRot, 0.3 * Math.cos(walkPos * 0.33333334 + PI))
    rightLeg.xRot = lerp(swimAmount, rightLeg.xRot, 0.3 * Math.cos(walkPos * 0.33333334))
  }
  return pose
}

// AnimationUtils.bobModelPart: what keeps the arms of someone standing about from standing still
function sway (arm, age, side) {
  const [xRot, zRot] = armSway(age)
  arm.xRot += side * xRot
  arm.zRot += side * zRot
}

// The rotation about x and z that a right arm's sway adds at an age in ticks (a left arm's is the negative)
function armSway (age) {
  return [Math.sin(age * 0.067) * 0.05, Math.cos(age * 0.09) * 0.05 + 0.05]
}

// How an item in a hand stands out from where the hand holds it while a spear is thrust
// (SpearAnimations.thirdPersonAttackItem): { tilt (radians about x, around [0, -0.125, 0.125]), reach (blocks along y) }
function spearThrust (attackTime, forward = 0) {
  if (!(attackTime > 0)) return { tilt: 0, reach: 0 }
  const out = inQuad(progress(attackTime, 0.05, 0.2)) - inOutExpo(progress(attackTime, 0.4, 1))
  return { tilt: -70 * out * PI / 180, reach: forward * out }
}

// How a spear being charged stands out from where the hand holds it (SpearAnimations.thirdPersonUseItem, but for
// the jolt of a hit, which the viewer does not see): { back (blocks along z), tilt (radians about x, around
// [0, -0.03125, 0.125]), turn (radians about y, around [0, 0, 0.125]) }. `side` 1 for the right arm, -1 the left.
function spearHeld (kinetic, time, attackTime, side) {
  const attack = inQuad(progress(attackTime, 0.05, 0.2))
  const retract = inOutExpo(progress(attackTime, 0.4, 1))
  const charge = spearCharge(kinetic, time)
  const raised = 1 - outBack(1 - charge.raise)
  return {
    back: -kinetic[4] * (raised - charge.raiseBack),
    tilt: -(70 * (charge.raise - charge.raiseBack) - 40 * (attack - retract)) * PI / 180,
    turn: side * 90 * (charge.raise - charge.sway + 3 * retract + attack) * PI / 180
  }
}

/**
 * What an arm does with what its hand holds (AvatarRenderer.getArmPose): an ArmPose by name.
 * `item`: the item's name or null; `using`: whether this hand is using it; `charged`: a loaded crossbow;
 * `swinging`: whether the player is in the middle of a swing.
 */
function armPose (item, { using = false, charged = false, swinging = false } = {}) {
  if (!item) return 'EMPTY'
  if (!swinging && item === 'crossbow' && charged) return 'CROSSBOW_HOLD'
  if (using && USE_POSES[item]) return USE_POSES[item]
  return /_spear$/.test(item) ? 'SPEAR' : 'ITEM'
}

// ItemStack.getUseAnimation of the items whose use has an arm pose (the sword blocks in versions before 1.9)
const USE_POSES = { shield: 'BLOCK', bow: 'BOW_AND_ARROW', trident: 'THROW_TRIDENT', crossbow: 'CROSSBOW_CHARGE', spyglass: 'SPYGLASS', goat_horn: 'TOOT_HORN', brush: 'BRUSH' }

// The arm poses of both arms (AvatarRenderer.getArmPose for the two hands: a two-handed pose of the main
// hand leaves the other one merely holding what it holds)
function armPoses ({ main = null, off = null, mainArm = 'right', usingHand, charged = {}, swinging = false } = {}) {
  const mainPose = armPose(main, { using: usingHand === 'main', charged: charged.main, swinging })
  let offPose = armPose(off, { using: usingHand === 'off', charged: charged.off, swinging })
  if (TWO_HANDED.has(mainPose)) offPose = off ? 'ITEM' : 'EMPTY'
  return mainArm === 'right' ? { rightPose: mainPose, leftPose: offPose } : { rightPose: offPose, leftPose: mainPose }
}

module.exports = { humanoidPose, armPoses, armSway, spearThrust, spearCharge, spearHeld, REST }
