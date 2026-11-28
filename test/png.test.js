/* eslint-env jest */
const zlib = require('zlib')
const { decodePng, encodePng } = require('../viewer/lib/png')
const { solidify, fillWithDark } = require('../viewer/lib/atlas')

// A PNG file from its parts, to decode: each line already filtered (first byte the filter)
function pngFile (width, height, depth, colorType, lines, extra = []) {
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length)
    out.writeUInt32BE(body.length, 0)
    out.write(type, 4, 'latin1')
    body.copy(out, 8)
    return out // (the decoder does not check the checksum)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = depth
  header[9] = colorType
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    ...extra.map(([type, body]) => chunk(type, Buffer.from(body))),
    chunk('IDAT', zlib.deflateSync(Buffer.from(lines.flat()))), chunk('IEND', Buffer.alloc(0))
  ])
}

describe('PNG bytes as they are', () => {
  test('what is encoded decodes to the same pixels, the colour under a transparent pixel too', () => {
    const data = new Uint8Array([255, 0, 0, 255, 128, 128, 128, 0, 1, 2, 3, 4, 250, 251, 252, 253])
    const decoded = decodePng(encodePng({ width: 2, height: 2, data }))
    expect(decoded.width).toBe(2)
    expect(decoded.height).toBe(2)
    expect(Array.from(decoded.data)).toEqual(Array.from(data))
  })

  test('a palette picture with a transparent entry keeps that entry\'s colour', () => {
    // two pixels at 8 bits: index 0 (opaque red), index 1 (green, alpha 0)
    const file = pngFile(2, 1, 8, 3, [[0, 0, 1]], [['PLTE', [200, 0, 0, 0, 90, 0]], ['tRNS', [255, 0]]])
    expect(Array.from(decodePng(file).data)).toEqual([200, 0, 0, 255, 0, 90, 0, 0])
  })

  test('palette indexes packed four bits each, and the line filters', () => {
    // 3 pixels at 4 bits: indexes 2, 0, 1 packed as 0x20 0x10
    const packed = pngFile(3, 1, 4, 3, [[0, 0x20, 0x10]], [['PLTE', [1, 1, 1, 2, 2, 2, 3, 3, 3]]])
    expect(Array.from(decodePng(packed).data)).toEqual([3, 3, 3, 255, 1, 1, 1, 255, 2, 2, 2, 255])
    // RGB, two lines: the first "sub" (each pixel adds the one to its left), the second "up"
    const filtered = pngFile(2, 2, 8, 2, [[1, 10, 20, 30, 5, 5, 5], [2, 1, 1, 1, 1, 1, 1]])
    expect(Array.from(decodePng(filtered).data)).toEqual([10, 20, 30, 255, 15, 25, 35, 255, 11, 21, 31, 255, 16, 26, 36, 255])
  })

  test('grey with alpha, and what is not a PNG', () => {
    const grey = pngFile(1, 1, 8, 4, [[0, 77, 9]])
    expect(Array.from(decodePng(grey).data)).toEqual([77, 77, 77, 9])
    expect(() => decodePng(Buffer.from('not a picture'))).toThrow()
  })
})

describe('the colour the game gives transparent pixels of block textures', () => {
  test('solidify: the nearest opaque pixel\'s colour, the alpha left at 0 (TextureUtil.solidify)', () => {
    // a row of four: red, transparent, transparent, blue
    const data = new Uint8Array([255, 0, 0, 255, 9, 9, 9, 0, 9, 9, 9, 0, 0, 0, 255, 255])
    solidify(data, 4, 1)
    expect(Array.from(data)).toEqual([255, 0, 0, 255, 255, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255])
  })

  test('solidify leaves a picture with nothing opaque as it is', () => {
    const data = new Uint8Array([9, 9, 9, 0, 7, 7, 7, 0])
    solidify(data, 2, 1)
    expect(Array.from(data)).toEqual([9, 9, 9, 0, 7, 7, 7, 0])
  })

  test('dark fill: three quarters of the darkest opaque colour (TextureUtil.fillEmptyAreasWithDarkColor)', () => {
    const data = new Uint8Array([200, 200, 200, 255, 40, 80, 20, 255, 1, 1, 1, 0])
    fillWithDark(data, 3, 1)
    expect(Array.from(data.slice(8))).toEqual([30, 60, 15, 0])
  })
})
