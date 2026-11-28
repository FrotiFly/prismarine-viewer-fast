// PNG pictures as the bytes they hold: red, green, blue and alpha of every pixel, not multiplied
// together. A canvas keeps a picture with its colour multiplied by its alpha, which loses the colour of
// every fully transparent pixel; the game samples its block textures with a linear filter, so the
// colour under a transparent texel shows at the edge of every cut-out texture (see atlas.js).
const zlib = require('zlib')

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
// channels per pixel of each PNG colour type
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

function paeth (a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

// Undo the per-line filters of the inflated image data: returns the lines' bytes, `stride` a line
function unfilter (raw, stride, bytesPerPixel, height) {
  const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = y * (stride + 1) + 1
    if (filter === 0) {
      // (unfiltered, as encodePng writes every line: the atlas is read at every start)
      raw.copy(out, y * stride, line, line + stride)
      continue
    }
    for (let x = 0; x < stride; x++) {
      const left = x >= bytesPerPixel ? out[y * stride + x - bytesPerPixel] : 0
      const up = y > 0 ? out[(y - 1) * stride + x] : 0
      const upLeft = y > 0 && x >= bytesPerPixel ? out[(y - 1) * stride + x - bytesPerPixel] : 0
      let value = raw[line + x]
      if (filter === 1) value += left
      else if (filter === 2) value += up
      else if (filter === 3) value += (left + up) >> 1
      else if (filter === 4) value += paeth(left, up, upLeft)
      else if (filter !== 0) throw new Error(`PNG: unknown filter ${filter}`)
      out[y * stride + x] = value & 255
    }
  }
  return out
}

/**
 * Decode a PNG file's bytes: { width, height, data } with data the pixels as RGBA bytes, row by row from
 * the top, colour and alpha as the file has them. All colour types and bit depths; not interlaced files.
 */
function decodePng (buffer) {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file')
  let header = null
  let palette = null
  let transparency = null
  const chunks = []
  for (let at = 8; at + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(at)
    const type = buffer.toString('latin1', at + 4, at + 8)
    const body = buffer.subarray(at + 8, at + 8 + length)
    if (type === 'IHDR') {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9], interlace: body[12] }
    } else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') transparency = body
    else if (type === 'IDAT') chunks.push(body)
    else if (type === 'IEND') break
    at += 12 + length
  }
  if (!header) throw new Error('PNG: no header')
  if (header.interlace !== 0) throw new Error('PNG: interlaced pictures are not read')
  const { width, height, depth, colorType } = header
  const channels = CHANNELS[colorType]
  if (channels === undefined) throw new Error(`PNG: unknown colour type ${colorType}`)
  const bitsPerPixel = channels * depth
  const stride = Math.ceil(width * bitsPerPixel / 8)
  const lines = unfilter(zlib.inflateSync(Buffer.concat(chunks)), stride, Math.max(1, bitsPerPixel >> 3), height)

  // one sample of a line, as 0..255 (palette indexes are left as they are)
  const scale = colorType === 3 ? 1 : (depth === 16 ? 1 / 257 : 255 / ((1 << depth) - 1))
  const sample = (y, index) => {
    if (depth === 8) return lines[y * stride + index]
    if (depth === 16) return Math.round(lines.readUInt16BE(y * stride + index * 2) * scale)
    const bit = index * depth
    const value = (lines[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1)
    return Math.round(value * scale)
  }
  // a sample as the file has it, for comparing with the tRNS chunk's colour
  const rawSample = (y, index) => {
    if (depth === 16) return lines.readUInt16BE(y * stride + index * 2)
    if (depth === 8) return lines[y * stride + index]
    const bit = index * depth
    return (lines[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1)
  }
  if (colorType === 6 && depth === 8) return { width, height, data: new Uint8Array(lines.buffer, lines.byteOffset, lines.length) }
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4
      if (colorType === 3) {
        const index = sample(y, x)
        data[out] = palette[index * 3]
        data[out + 1] = palette[index * 3 + 1]
        data[out + 2] = palette[index * 3 + 2]
        data[out + 3] = transparency && index < transparency.length ? transparency[index] : 255
      } else if (colorType === 0 || colorType === 4) {
        const gray = sample(y, x * channels)
        data[out] = data[out + 1] = data[out + 2] = gray
        if (colorType === 4) data[out + 3] = sample(y, x * 2 + 1)
        else data[out + 3] = transparency && rawSample(y, x) === transparency.readUInt16BE(0) ? 0 : 255
      } else {
        data[out] = sample(y, x * channels)
        data[out + 1] = sample(y, x * channels + 1)
        data[out + 2] = sample(y, x * channels + 2)
        if (colorType === 6) data[out + 3] = sample(y, x * 4 + 3)
        else {
          const keyed = transparency && rawSample(y, x * 3) === transparency.readUInt16BE(0) && rawSample(y, x * 3 + 1) === transparency.readUInt16BE(2) && rawSample(y, x * 3 + 2) === transparency.readUInt16BE(4)
          data[out + 3] = keyed ? 0 : 255
        }
      }
    }
  }
  return { width, height, data }
}

let crcTable = null
function crc32 (buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) crc = crcTable[(crc ^ buffer[i]) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk (type, body) {
  const out = Buffer.alloc(12 + body.length)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

// Encode { width, height, data: RGBA bytes } as a PNG file (8 bits a channel, with alpha, unfiltered)
function encodePng ({ width, height, data }) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1)
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

module.exports = { decodePng, encodePng }
