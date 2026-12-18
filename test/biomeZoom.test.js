/* eslint-env jest */
const { biomeZoom, hashedSeedOf } = require('../viewer/lib/biomeZoom')

describe('the cell a block takes its biome from (BiomeManager.getBiome)', () => {
  test('is one of the eight around it, and the same for the same seed', () => {
    const zoom = biomeZoom(-4172144997902289642n)
    for (const [x, y, z] of [[0, 64, 0], [17, -3, 129], [-200, 70, 41]]) {
      const [qx, qy, qz] = zoom(x, y, z)
      expect(Math.abs(qx - ((x - 2) >> 2)) <= 1 && Math.abs(qy - ((y - 2) >> 2)) <= 1 && Math.abs(qz - ((z - 2) >> 2)) <= 1).toBe(true)
      expect(biomeZoom(-4172144997902289642n)(x, y, z)).toEqual([qx, qy, qz])
    }
  })
  test('makes borders ragged: blocks of one cell of four go to different cells', () => {
    const zoom = biomeZoom(123456789n)
    const cells = new Set()
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) cells.add(zoom(x, 64, z).join())
    expect(cells.size).toBeGreaterThan(16)
  })
  test('reads the seed however the protocol gives it', () => {
    expect(hashedSeedOf([-1, -2])).toBe(-2n)
    expect(hashedSeedOf('5')).toBe(5n)
    expect(hashedSeedOf(undefined)).toBe(undefined)
  })
})
