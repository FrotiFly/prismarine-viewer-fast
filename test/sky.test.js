/* eslint-env jest */
const { starPositions, celestialDirection, javaRandom } = require('../viewer/lib/sky')
const { sampleTrack, cubicBezier, moonPhaseAt, computeEnvironment } = require('../viewer/lib/environment')

describe('javaRandom', () => {
  test('matches java.util.Random for a known seed', () => {
    // new java.util.Random(42): nextFloat() then nextDouble(), as printed by Java itself
    const random = javaRandom(42n)
    expect(random.nextFloat()).toBeCloseTo(0.7275636, 6)
    expect(random.nextDouble()).toBeCloseTo(0.05466526274716077, 12)
  })
})

describe('stars', () => {
  const stars = starPositions()

  test('about half of the 1500 tries land inside the sphere, all on the sky at radius 100', () => {
    const count = stars.length / 4
    expect(count).toBeGreaterThan(700)
    expect(count).toBeLessThan(860)
    for (let i = 0; i < count; i++) {
      expect(Math.hypot(stars[i * 4], stars[i * 4 + 1], stars[i * 4 + 2])).toBeCloseTo(100, 3)
      expect(stars[i * 4 + 3]).toBeGreaterThanOrEqual(0.15)
      expect(stars[i * 4 + 3]).toBeLessThan(0.25)
    }
  })
})

describe('celestial angles', () => {
  // the shape of the game's sun track: a jump from 360 back to 0 at noon
  const sun = { keyframes: [{ ticks: 6000, value: 360 }, { ticks: 6000, value: 0 }] }

  test('the sun is overhead at noon, in the west at dusk, underfoot at midnight, in the east at dawn', () => {
    const close = (a, b) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5))
    close(celestialDirection(sampleTrack(sun, 6000)), [0, 1, 0])
    close(celestialDirection(sampleTrack(sun, 12000)), [-1, 0, 0])
    close(celestialDirection(sampleTrack(sun, 18000)), [0, -1, 0])
    close(celestialDirection(sampleTrack(sun, 0)), [1, 0, 0])
  })

  test('an eased track bends between its keyframes but meets them', () => {
    const eased = { ...sun, ease: { cubic_bezier: [0.362, 0.241, 0.638, 0.759] } }
    expect(sampleTrack(eased, 6000)).toBeCloseTo(0, 3)
    expect(sampleTrack(eased, 18000)).toBeCloseTo(180, 1) // the curve is symmetric
    expect(sampleTrack(eased, 9000)).not.toBeCloseTo(45, 0)
    expect(cubicBezier([0, 0, 1, 1], 0.3)).toBeCloseTo(0.3, 3)
  })
})

describe('moon and weather', () => {
  const moon = { period_ticks: 192000, tracks: { 'minecraft:visual/moon_phase': { keyframes: [{ ticks: 0, value: 'full_moon' }, { ticks: 24000, value: 'waning_gibbous' }, { ticks: 96000, value: 'new_moon' }] } } }

  test('the phase holds for a day and repeats every eight', () => {
    expect(moonPhaseAt(moon, 100)).toBe('full_moon')
    expect(moonPhaseAt(moon, 30000)).toBe('waning_gibbous')
    expect(moonPhaseAt(moon, 192000 + 96000)).toBe('new_moon')
    expect(moonPhaseAt(undefined, 5)).toBe('full_moon')
  })

  test('rain puts the stars out and greys the clouds', () => {
    const timeline = { tracks: { 'minecraft:visual/star_brightness': { keyframes: [{ ticks: 0, value: 0.5 }] } } }
    expect(computeEnvironment({ timeline, ticks: 18000 }).starBrightness).toBe(0.5)
    const rain = computeEnvironment({ timeline, ticks: 18000, rain: 1 })
    expect(rain.starBrightness).toBe(0)
    expect(rain.cloudColor[0]).toBeLessThan(1)
  })
})
