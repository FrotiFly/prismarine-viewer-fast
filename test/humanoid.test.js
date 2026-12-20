/* eslint-env jest */
const { humanoidPose, armPoses, armSway, spearThrust } = require('../viewer/lib/humanoid')

// 500 states and what the real client's HumanoidModel.setupAnim made of each (the last 100 swimming and gliding)
// (test/screenshots: `npm run shots -- models` writes it)
const CASES = require('./fixtures/playerPoses.json')
const FIELDS = ['x', 'y', 'z', 'xRot', 'yRot', 'zRot']
const RADIANS = Math.PI / 180

describe('a player is posed as the game poses one', () => {
  test.each([['one thing at a time', 0, 100], ['everything at once', 100, 400], ['swimming and gliding', 400, 500]])('%s', (name, from, to) => {
    const wrong = []
    for (const [index, { state, parts }] of CASES.slice(from, to).entries()) {
      const pose = humanoidPose({ ...state, headYaw: state.yaw * RADIANS, headPitch: state.pitch * RADIANS })
      for (const part of Object.keys(pose)) {
        FIELDS.forEach((field, at) => {
          // (the game's sines come from a table of 65536: a ten-thousandth of a radian)
          if (Math.abs(pose[part][field] - parts[part][at]) > 2e-3) wrong.push(`${from + index} ${part}.${field}: ${pose[part][field]} not ${parts[part][at]} in ${JSON.stringify(state)}`)
        })
      }
    }
    expect(wrong.slice(0, 5)).toEqual([])
  })

  test('the cases cover swings with either arm, sneaking, riding, swimming, gliding and every arm pose', () => {
    expect(CASES.length).toBe(500)
    expect(CASES.filter(({ state }) => state.swimAmount === 1 && !state.using).length).toBeGreaterThan(10)
    expect(CASES.filter(({ state }) => state.fallFlying).length).toBeGreaterThan(10)
    expect(CASES.filter(({ state }) => state.attackTime > 0 && state.attackArm === 'left').length).toBeGreaterThan(5)
    expect(CASES.some(({ state }) => state.crouching)).toBe(true)
    expect(CASES.some(({ state }) => state.riding)).toBe(true)
    expect(new Set(CASES.map(({ state }) => state.rightPose)).size).toBe(10)
  })
})

describe('what the arms do with what the hands hold', () => {
  test('an item is held out a little; nothing is not', () => {
    expect(armPoses({ main: 'diamond_sword' })).toEqual({ rightPose: 'ITEM', leftPose: 'EMPTY' })
    expect(armPoses({ main: 'diamond_sword', off: 'torch', mainArm: 'left' })).toEqual({ rightPose: 'ITEM', leftPose: 'ITEM' })
  })

  test('a shield blocks only while it is used, in the hand it is in', () => {
    expect(armPoses({ main: 'iron_sword', off: 'shield' }).leftPose).toBe('ITEM')
    expect(armPoses({ main: 'iron_sword', off: 'shield', usingHand: 'off' })).toEqual({ rightPose: 'ITEM', leftPose: 'BLOCK' })
  })

  test('a drawn bow takes both arms; a loaded crossbow is held up, but not through a swing', () => {
    expect(armPoses({ main: 'bow', off: 'shield', usingHand: 'main' })).toEqual({ rightPose: 'BOW_AND_ARROW', leftPose: 'ITEM' })
    expect(armPoses({ main: 'crossbow', charged: { main: true } }).rightPose).toBe('CROSSBOW_HOLD')
    expect(armPoses({ main: 'crossbow', charged: { main: true }, swinging: true }).rightPose).toBe('ITEM')
    expect(armPoses({ main: 'iron_spear' }).rightPose).toBe('SPEAR')
  })

  test('idle arms sway a little and never stop', () => {
    expect(armSway(0)).toEqual([0, 0.1])
    const seen = Array.from({ length: 100 }, (_, tick) => armSway(tick)[1])
    expect(Math.max(...seen)).toBeLessThanOrEqual(0.1)
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0)
    expect(new Set(seen).size).toBe(100)
  })

  test('a spear is thrust out and drawn back', () => {
    expect(spearThrust(0)).toEqual({ tilt: 0, reach: 0 })
    expect(spearThrust(0.3, 0.5).reach).toBeCloseTo(0.5)
    expect(spearThrust(1, 0.5).reach).toBeCloseTo(0)
  })
})
