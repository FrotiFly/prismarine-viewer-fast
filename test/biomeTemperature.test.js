/* eslint-env jest */
const { temperatureAt, precipitationAt } = require('../viewer/lib/biomeTemperature')

const taiga = { name: 'taiga', temperature: 0.25, has_precipitation: true }
const plains = { name: 'plains', temperature: 0.8, has_precipitation: true }
const desert = { name: 'desert', temperature: 2, has_precipitation: false }

describe('how warm a biome is up high, and what falls there', () => {
  test('at or below the snow line (the sea level and 17) a biome is as warm as it is', () => {
    expect(temperatureAt(taiga, 10, 80, 10, 63)).toBe(0.25)
    expect(temperatureAt(taiga, 10, 0, 10, 63)).toBe(0.25)
  })

  test('above it, colder by a twentieth for every 40 blocks, the line wavering by up to 8 blocks', () => {
    const at = (y) => temperatureAt(taiga, 100, y, -40, 63)
    expect(at(120)).toBeLessThan(at(100))
    expect(at(140) - at(100)).toBeCloseTo(-40 * 0.05 / 40, 5)
    for (const [x, z] of [[0, 0], [123, -456], [-7000, 31]]) {
      const drop = 0.25 - temperatureAt(taiga, x, 81, z, 63)
      expect(drop).toBeGreaterThanOrEqual((1 - 8) * 0.05 / 40 - 1e-6)
      expect(drop).toBeLessThanOrEqual((1 + 8) * 0.05 / 40 + 1e-6)
    }
  })

  test('rain turns to snow below 0.15; none falls where the biome has none', () => {
    expect(precipitationAt(taiga, 0, 64, 0, 63)).toBe('rain')
    expect(precipitationAt(taiga, 0, 200, 0, 63)).toBe('snow')
    // (a superflat world's sea level is -63: its snow line is low)
    expect(precipitationAt(taiga, 0, 60, 0, -63)).toBe('snow')
    expect(precipitationAt(plains, 0, 300, 0, 63)).toBe('rain')
    expect(precipitationAt(desert, 0, 300, 0, 63)).toBe('none')
  })

  test('a frozen ocean is warmer in patches (TemperatureModifier.FROZEN), as it is or 0.2', () => {
    const ocean = { name: 'frozen_ocean', temperature: 0, has_precipitation: true }
    const seen = new Set()
    for (let x = 0; x < 2000; x += 37) seen.add(temperatureAt(ocean, x, 60, x * 3, 63))
    expect([...seen].sort()).toEqual([0, 0.2])
  })
})
