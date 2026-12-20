/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { boltGeometry, Bolt, flashedEnvironment } = require('../viewer/lib/lightning')

describe('a bolt of lightning', () => {
  test('is four sheaths of a trunk in eight steps of 16 blocks and two branches of three (LightningBoltRenderer)', () => {
    const geometry = boltGeometry(12345n)
    const positions = geometry.getAttribute('position')
    // (4 sheaths, 8 + 3 + 3 steps, 4 sides of each)
    expect(positions.count).toBe(4 * 14 * 4 * 4)
    const heights = new Set()
    for (let i = 0; i < positions.count; i++) heights.add(positions.getY(i))
    expect(Math.min(...heights)).toBe(0)
    expect(Math.max(...heights)).toBe(128)
    // (the branches start from where the trunk is, and are drawn no lower than 48 blocks)
    expect(boltGeometry(12345n).getAttribute('position').array).toEqual(positions.array)
    expect(boltGeometry(54321n).getAttribute('position').array).not.toEqual(positions.array)
  })

  test('flashes for its first ticks, again with a new shape for each more flash, then is gone (LightningBolt.tick)', () => {
    // (one flash more, coming the tick after the first is over: life 1, 0, then -1 is under -0, so 1 and 0 again)
    const bolt = new Bolt(() => 0)
    expect(bolt.flashes).toBe(1)
    const seed = bolt.seed
    const flashing = []
    for (let i = 0; i < 6; i++) {
      bolt.tick()
      flashing.push(bolt.flashing)
    }
    expect(flashing).toEqual([true, true, true, true, false, false])
    expect(bolt.seed).not.toBe(seed)
    expect(bolt.gone).toBe(true)
  })

  test('the sky it flashes goes 22% of the way to pale blue as 8-bit values, at full sky light', () => {
    const flashed = flashedEnvironment({ skyColor: [120 / 255, 167 / 255, 1], skyLightFactor: 0.24 })
    expect(flashed.skyColor.map((v) => Math.round(v * 255))).toEqual([138, 175, 255])
    expect(flashed.skyLightFactor).toBe(1)
  })
})
