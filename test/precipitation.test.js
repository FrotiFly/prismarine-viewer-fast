/* eslint-env jest */
const { precipitationKind, columnExtent, columnQuad, columnSeed, rainColumn, snowColumn, snowLight, RADIUS } = require('../viewer/lib/precipitation.core')

describe('precipitation', () => {
  test('biomes decide what falls', () => {
    expect(precipitationKind({ temperature: 0.8, has_precipitation: true })).toBe('rain')
    expect(precipitationKind({ temperature: 0, has_precipitation: true })).toBe('snow')
    expect(precipitationKind({ temperature: 2, has_precipitation: false })).toBe('none')
    expect(precipitationKind(undefined)).toBe('none')
  })

  test('a column is drawn from the terrain up, within the radius of the camera', () => {
    expect(columnExtent(64, 70)).toEqual({ bottom: 64, top: 70 + RADIUS })
    expect(columnExtent(40, 70)).toEqual({ bottom: 70 - RADIUS, top: 70 + RADIUS })
    // under a roof higher than the camera can see up to: nothing
    expect(columnExtent(90, 70)).toBeNull()
  })

  test('the quad of a column is one block wide and faces the camera', () => {
    const quad = columnQuad(5, 0, 0.5, 0.5) // straight along +x from the camera
    expect(Math.hypot(quad.x1 - quad.x0, quad.z1 - quad.z0)).toBeCloseTo(1)
    expect(quad.x0).toBeCloseTo(5.5)
    expect(quad.x1).toBeCloseTo(5.5)
    expect(quad.distanceSquared).toBeCloseTo(25)
  })

  test('the camera\'s own column has no quad, and the turn goes by whole blocks', () => {
    expect(columnQuad(3, -2, 3.9, -1.2)).toBeNull()
    // one block east of the camera's block, wherever in its block the camera is
    const quad = columnQuad(4, -2, 3.9, -1.2)
    expect(quad.x0).toBeCloseTo(4.5)
    expect(quad.z1 - quad.z0).toBeCloseTo(1)
    expect(quad.distanceSquared).toBeCloseTo(0.6 * 0.6 + 0.3 * 0.3)
  })

  test('each column\'s strip stands where the game puts it', () => {
    // WeatherEffectRenderer.createRainColumnInstance and createSnowColumnInstance at tick 0, computed with the JDK
    expect(rainColumn(1024, 1408, 0).v).toBeCloseTo(-15.537622, 5)
    expect(rainColumn(-7, 33, 0).v).toBeCloseTo(-14.577379, 5)
    expect(rainColumn(0, 1, 0).u).toBe(0)
    expect(snowColumn(1024, 1408, 0).u).toBeCloseTo(0.88440555, 6)
    expect(snowColumn(1024, 1408, 0).v).toBeCloseTo(0.44064403, 6)
    expect(snowColumn(2560, 1216, 0).v).toBeCloseTo(0.9289738, 6)
  })

  test('rain falls with the ticks: the strip moves down the texture', () => {
    expect(rainColumn(5, 5, 32).v).not.toBe(rainColumn(5, 5, 0).v)
  })

  test('snow is lit three parts by its place and one part fully', () => {
    expect(snowLight(15)).toBe(15)
    expect(snowLight(0)).toBe(3)
    expect(snowLight(8)).toBe(9)
  })

  test('the column seed follows Java int arithmetic', () => {
    expect(columnSeed(0, 0)).toBe(0)
    expect(columnSeed(1, 0)).toBe(3121 + 45238971)
    expect(columnSeed(100000, 3)).toBe(((Math.imul(Math.imul(100000, 100000), 3121) + Math.imul(100000, 45238971)) | 0) ^ (9 * 418711 + 3 * 13761))
  })
})
