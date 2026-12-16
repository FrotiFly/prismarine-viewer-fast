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
