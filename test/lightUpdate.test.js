/* eslint-env jest */
const { lightSections } = require('../viewer/lib/worldView')

describe('lightSections', () => {
  test('bit i of a light mask is section i - 1 (one section of light lies below the world)', () => {
    expect(lightSections([[0, 0b110]])).toEqual([0, 1])
    expect(lightSections([[0, 1]])).toEqual([-1])
  })

  test('merges several masks, reads the high half and BigInt words', () => {
    expect(lightSections([[0, 3840]], [[0, 2]])).toEqual([0, 7, 8, 9, 10])
    expect(lightSections([[1, 0]])).toEqual([31])
    expect(lightSections([4n])).toEqual([1])
    expect(lightSections(undefined, [])).toEqual([])
  })
})
