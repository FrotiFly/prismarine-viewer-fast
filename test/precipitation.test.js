/* eslint-env jest */
const { precipitationKind, columnExtent, columnQuad, columnSeed, RADIUS } = require('../viewer/lib/precipitation.core')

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

  test('the column seed follows Java int arithmetic', () => {
    expect(columnSeed(0, 0)).toBe(0)
    expect(columnSeed(1, 0)).toBe(3121 + 45238971)
    expect(columnSeed(100000, 3)).toBe(((Math.imul(Math.imul(100000, 100000), 3121) + Math.imul(100000, 45238971)) | 0) ^ (9 * 418711 + 3 * 13761))
  })
})
