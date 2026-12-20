/* eslint-env jest */
const { mipLevels, alphaTestCoverage, SRGB_TO_LINEAR, LINEAR_TO_SRGB } = require('../viewer/lib/mipmaps')

const picture = (width, height, pixel) => {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4)
  return { width, height, data }
}

describe('mipmap levels as the game makes them (MipmapGenerator)', () => {
  test('each level half the last, down to the number asked for', () => {
    const levels = mipLevels(picture(16, 16, () => [10, 20, 30, 255]), 4)
    expect(levels.map(({ width, height }) => [width, height])).toEqual([[8, 8], [4, 4], [2, 2], [1, 1]])
    // (a flat colour stays as it is)
    expect(Array.from(levels[3].data)).toEqual([10, 20, 30, 255])
  })

  test('four pixels are averaged in linear light, as ARGB.meanLinear does', () => {
    const [level] = mipLevels(picture(2, 2, (x) => x === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255]), 1)
    const expected = LINEAR_TO_SRGB[((SRGB_TO_LINEAR[0] * 2 + SRGB_TO_LINEAR[255] * 2) / 4) | 0]
    expect(Array.from(level.data)).toEqual([expected, expected, expected, 255])
    // (brighter than the mean of the bytes: light adds up linearly)
    expect(expected).toBeGreaterThan(128)
  })

  test('dark_cutout (leaves) averages only what is not clear, over four', () => {
    const [level] = mipLevels(picture(2, 2, (x, y) => x === 0 && y === 0 ? [200, 100, 50, 255] : [0, 0, 0, 0]), 1, 'dark_cutout')
    const quarter = (c) => LINEAR_TO_SRGB[Math.floor(Math.fround(Math.fround(SRGB_TO_LINEAR[c] / 1023 / 4) * 1023))]
    expect(Array.from(level.data.slice(0, 3))).toEqual([quarter(200), quarter(100), quarter(50)])
  })

  test('a cut-out texture keeps about as much of itself through the alpha test (scaleAlphaToCoverage)', () => {
    // lines a pixel wide, three apart: averaged, every other column is half clear, which the alpha test at
    // 0.5 would leave out but for the scaling (a quarter passes before, and a quarter after)
    const lines = picture(16, 16, (x) => [100, 100, 100, x % 4 === 0 ? 255 : 0])
    const [level] = mipLevels(lines, 1, 'cutout')
    expect(alphaTestCoverage(lines, 0.5, 1)).toBeCloseTo(0.233, 2)
    expect(alphaTestCoverage(level, 0.5, 1)).toBeCloseTo(0.25, 2)
  })
})
