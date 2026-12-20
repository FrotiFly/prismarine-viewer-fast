/* eslint-env jest */
const { Living, fallen } = require('../viewer/lib/living')

const at = { x: 0, z: 0 }
const started = () => { const living = new Living(); living.advance(0, at); return living }

describe('a swing of the arm', () => {
  // LivingEntity.swing and updateSwingTime: the swing starts at the next tick and takes six
  test('runs once through in seven ticks and stops', () => {
    const living = started()
    living.swing('main')
    const seen = []
    for (let tick = 0; tick < 9; tick++) {
      living.advance(1, at)
      seen.push(living.attack)
    }
    expect(seen.map(value => Math.round(value * 6))).toEqual([0, 1, 2, 3, 4, 5, 0, 0, 0])
    expect(living.swinging).toBe(false)
  })

  test('between ticks it is in between, and goes on to its end rather than back to its start', () => {
    const living = started()
    living.swing('main')
    living.advance(6, at)
    living.advance(1.5, at)
    expect(living.moment().attackTime).toBeCloseTo((5 + 0.5) / 6)
    living.advance(1, at)
    expect(living.moment().attackTime).toBe(0)
  })

  test('a new one is taken up in the second half of the last, not in the first', () => {
    const living = started()
    living.swing('main')
    living.advance(3, at)
    living.swing('off')
    expect(living.moment().attackHand).toBe('main')
    living.advance(1, at)
    living.swing('off')
    expect(living.moment().attackHand).toBe('off')
    expect(living.swingTime).toBe(-1)
  })
})

describe('being hurt, and dying', () => {
  test('the red lasts ten ticks, and starts again when hurt again', () => {
    const living = started()
    expect(living.moment().hurt).toBe(false)
    living.hurt()
    expect(living.moment().hurt).toBe(true)
    living.advance(9, at)
    expect(living.moment().hurt).toBe(true)
    living.hurt()
    living.advance(9, at)
    expect(living.moment().hurt).toBe(true)
    living.advance(1, at)
    expect(living.moment().hurt).toBe(false)
  })

  test('the dying stay red and fall over within the second', () => {
    const living = started()
    living.die()
    living.advance(5, at)
    const early = fallen(living.moment().deathTime)
    expect(early).toBeGreaterThan(0)
    expect(early).toBeLessThan(1)
    living.advance(15, at)
    expect(living.moment().hurt).toBe(true)
    expect(fallen(living.moment().deathTime)).toBe(1)
    expect(fallen(0)).toBe(0)
  })
})

describe('the walk and the turn of the body', () => {
  test('the legs take up the pace of the feet and stop with them', () => {
    const living = started()
    for (let tick = 1; tick <= 20; tick++) living.advance(1, { x: tick * 0.2, z: 0 })
    expect(living.moment().walkSpeed).toBeCloseTo(0.8, 1)
    for (let tick = 0; tick < 20; tick++) living.advance(1, { x: 4, z: 0 })
    expect(living.moment().walkSpeed).toBeCloseTo(0, 2)
    living.riding = true
    living.advance(1, { x: 9, z: 0 })
    expect(living.moment().walkPos).toBe(0)
  })

  test('a frame a long time later counts the ticks between, not one step', () => {
    const smooth = started()
    for (let tick = 1; tick <= 10; tick++) smooth.advance(1, { x: tick * 0.1, z: 0 })
    const rough = started()
    rough.advance(10, { x: 1, z: 0 })
    expect(rough.moment().walkPos).toBeCloseTo(smooth.moment().walkPos)
  })

  test('the body follows the head only once it is more than 50 degrees behind', () => {
    const living = started()
    living.advance(1, { ...at, yaw: 0 })
    living.advance(5, { ...at, yaw: 40 * Math.PI / 180 })
    expect(living.moment().bodyYaw).toBeCloseTo(0)
    living.advance(2, { ...at, yaw: Math.PI / 2 })
    expect(living.moment().bodyYaw).toBeCloseTo(40 * Math.PI / 180)
  })

  test('it comes round to where they look while they strike, and to where they walk', () => {
    const living = started()
    living.advance(1, { ...at, yaw: 0 })
    living.swing('main')
    living.advance(5, { ...at, yaw: 0.5 })
    expect(living.moment().bodyYaw).toBeGreaterThan(0.2)
    const walker = started()
    walker.advance(1, { ...at, yaw: 0 })
    // (towards +x is a yaw of -90 degrees; looking half way there)
    for (let tick = 1; tick <= 20; tick++) walker.advance(1, { x: tick * 0.2, z: 0, yaw: -Math.PI / 4 })
    expect(walker.moment().bodyYaw).toBeCloseTo(-Math.PI / 2, 1)
  })
})

describe('a glider turned to where it flies', () => {
  const { flyingYRot } = require('../viewer/lib/entities')
  test('by the angle between its flight and its look, flat, the way the cross of the two goes; none standing still', () => {
    // looking south (the game's yaw 0: +z), flying south-east (+x, +z): an eighth of a turn
    expect(flyingYRot([1, -0.5, 1], 0, 0.3)).toBeCloseTo(Math.PI / 4)
    expect(flyingYRot([-1, 0, 1], 0, 0)).toBeCloseTo(-Math.PI / 4)
    // (flying backwards: the angle to the line, not round past it)
    expect(Math.abs(flyingYRot([0, 0, -1], 0, 0))).toBeCloseTo(0)
    expect(flyingYRot([0, -1, 0], 0, 0)).toBe(0)
    expect(flyingYRot(undefined, 0, 0)).toBe(0)
  })
})

describe('swimming and gliding', () => {
  test('the swim comes on by 0.09 a tick and goes again as fast (drawn between the last two ticks)', () => {
    const living = new Living()
    living.advance(0, { x: 0, z: 0 })
    living.swimming = true
    living.advance(5, { x: 0, z: 0 })
    expect(living.moment().swimAmount).toBeCloseTo(0.36)
    living.advance(0.5, { x: 0, z: 0 })
    expect(living.moment().swimAmount).toBeCloseTo(0.405)
    living.advance(10, { x: 0, z: 0 })
    expect(living.moment().swimAmount).toBe(1)
    living.swimming = false
    living.advance(3, { x: 0, z: 0 })
    expect(living.moment().swimAmount).toBeCloseTo(0.775)
  })

  test('gliding counts its ticks; standing still the wings spread wide, coming down steeply less so, fast the walk slows', () => {
    const living = new Living()
    living.advance(0, { x: 0, y: 10, z: 0 })
    living.fallFlying = true
    living.advance(4, { x: 0, y: 10, z: 0 })
    expect(living.moment()).toMatchObject({ fallFlying: true, fallFlyingTicks: 4, glideRatio: 1, speedValue: 1 })
    // (straight down: no spread left; a tick of a block and a half: (2.25 / 0.2) cubed)
    living.advance(1, { x: 0, y: 8.5, z: 0 })
    expect(living.moment().glideRatio).toBeCloseTo(0)
    expect(living.moment().speedValue).toBeCloseTo(Math.pow(2.25 / 0.2, 3))
    living.fallFlying = false
    living.advance(1, { x: 0, y: 8.5, z: 0 })
    expect(living.moment()).toMatchObject({ fallFlying: false, fallFlyingTicks: 0, speedValue: 1 })
  })
})

describe('a cape dragged behind (ClientAvatarState.moveCloak, AvatarRenderer.extractCapeState)', () => {
  test('hangs still for one standing still, jumped to where it is from far off', () => {
    const living = new Living()
    living.advance(0, { x: 1000, y: 64, z: 1000, yaw: 0 })
    for (let i = 0; i < 5; i++) living.advance(1, { x: 1000, y: 64, z: 1000, yaw: 0 })
    const { flap, lean, lean2 } = living.moment().capeSwing
    expect([flap, lean, lean2].map(Math.abs)).toEqual([0, 0, 0])
  })

  test('leans out behind one walking: a quarter of the way each tick leaves it three steps behind', () => {
    const living = new Living()
    let z = 1000
    living.advance(0, { x: 1000, y: 64, z, yaw: 0 })
    for (let i = 0; i < 60; i++) {
      z += 0.2
      living.advance(1, { x: 1000, y: 64, z, yaw: 0 })
    }
    const { flap, lean, lean2 } = living.moment().capeSwing
    expect(lean).toBeCloseTo(60, 3)
    expect(flap).toBeCloseTo(0, 6)
    expect(lean2).toBeCloseTo(0, 6)
  })

  test('flaps up for one falling (it is left above), and down, no further than six degrees, for one rising', () => {
    const moving = (step) => {
      const living = new Living()
      let y = 100
      living.advance(0, { x: 1000, y, z: 1000, yaw: 0 })
      for (let i = 0; i < 40; i++) {
        y += step
        living.advance(1, { x: 1000, y, z: 1000, yaw: 0 })
      }
      return living.moment().capeSwing.flap
    }
    // (half a block a tick leaves it a block and a half above: 15 degrees)
    expect(moving(-0.5)).toBeCloseTo(15, 3)
    expect(moving(0.5)).toBe(-6)
  })
})

describe('a moment, copied onto the model it poses (poseGameModel)', () => {
  test('has none of the model\'s own fields, which it would overwrite', () => {
    // (gameEntityMesh's model, and what is set on it afterwards: a moment with `cape` once took the cape away)
    const own = ['key', 'parts', 'moving', 'posed', 'avatar', 'cape', 'facesCamera', 'facing']
    const living = new Living()
    living.advance(0, { x: 0, y: 0, z: 0, yaw: 0 })
    living.advance(1, { x: 0, y: 0, z: 1, yaw: 0 })
    expect(Object.keys(living.moment()).filter((key) => own.includes(key))).toEqual([])
  })
})
