/* eslint-env jest */
const { lightEmission } = require('../viewer/lib/lightEmission')
const { WorldView } = require('../viewer/lib/worldView')

describe('the light a state gives off', () => {
  test('goes by the state where the game does', () => {
    expect(lightEmission('redstone_lamp', { lit: true }, 0)).toBe(15)
    expect(lightEmission('redstone_lamp', { lit: false }, 15)).toBe(0)
    expect(lightEmission('furnace', { lit: 'true' }, 0)).toBe(13)
    expect(lightEmission('waxed_weathered_copper_bulb', { lit: true }, 0)).toBe(8)
    expect(lightEmission('red_candle', { lit: true, candles: 3 }, 0)).toBe(9)
    expect(lightEmission('sea_pickle', { waterlogged: true, pickles: 4 }, 6)).toBe(15)
  })
  test('is what the data says of any other block, and of blocks of before states', () => {
    expect(lightEmission('glowstone', {}, 15)).toBe(15)
    expect(lightEmission('furnace', {}, 13)).toBe(13)
  })
})

test('the columns in view are the game\'s: as many chunks off as the distance along an axis, the corners round', async () => {
  const seen = new Set()
  const world = { getColumnAt: (at) => { seen.add(`${at.x / 16},${at.z / 16}`); return null } }
  const { Vec3 } = require('vec3')
  await new WorldView(world, 6, new Vec3(0, 0, 0)).init(new Vec3(0, 0, 0))
  for (const place of ['6,0', '-6,0', '0,6', '0,-6', '5,5', '-5,-5']) expect(seen).toContain(place)
  for (const place of ['7,0', '0,-7', '6,6', '-6,-6']) expect(seen).not.toContain(place)
})
