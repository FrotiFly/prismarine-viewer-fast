/* eslint-env jest */
const { lightEmission } = require('../viewer/lib/lightEmission')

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
