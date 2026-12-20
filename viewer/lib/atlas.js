const fs = require('fs')
const { Canvas, Image } = require('canvas')
const path = require('path')
const { decodePng, encodePng } = require('./png')
const { mipLevels } = require('./mipmaps')

// How many smaller levels the atlas has besides its own (the game's Mipmap Levels, 4 by default)
const MIP_LEVELS = 4

function nextPowerOfTwo (n) {
  if (n === 0) return 1
  n--
  n |= n >> 1
  n |= n >> 2
  n |= n >> 4
  n |= n >> 8
  n |= n >> 16
  return n + 1
}

function readTexture (basePath, name) {
  if (name === 'missing_texture.png') {
    // grab ./missing_texture.png
    basePath = __dirname
  }
  return fs.readFileSync(path.join(basePath, name), 'base64')
}

// TextureUtil.solidify: every fully transparent pixel takes the colour (not the alpha) of the nearest
// pixel that is not, by steps to the four neighbours. `data`: RGBA bytes, changed in place.
function solidify (data, width, height) {
  const distance = new Int32Array(width * height).fill(0x7fffffff)
  const nearest = new Int32Array(width * height)
  const queue = []
  // (the game scans column by column, which decides ties)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const at = x + y * width
      if (data[at * 4 + 3] !== 0) {
        distance[at] = 0
        nearest[at] = at
        queue.push(at)
      }
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const at = queue[head]
    const x = at % width
    const y = (at - x) / width
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const next = nx + ny * width
      if (distance[next] > distance[at] + 1) {
        distance[next] = distance[at] + 1
        nearest[next] = nearest[at]
        queue.push(next)
      }
    }
  }
  if (queue.length === 0) return
  for (let at = 0; at < width * height; at++) {
    if (data[at * 4 + 3] !== 0) continue
    data[at * 4] = data[nearest[at] * 4]
    data[at * 4 + 1] = data[nearest[at] * 4 + 1]
    data[at * 4 + 2] = data[nearest[at] * 4 + 2]
  }
}

// TextureUtil.fillEmptyAreasWithDarkColor: every fully transparent pixel takes three quarters of the
// darkest colour among those that are not
function fillWithDark (data, width, height) {
  let darkest = -1
  let least = Infinity
  for (let at = 0; at < width * height; at++) {
    if (data[at * 4 + 3] === 0) continue
    const brightness = data[at * 4] + data[at * 4 + 1] + data[at * 4 + 2]
    if (brightness < least) {
      least = brightness
      darkest = at
    }
  }
  // (with nothing to take a colour from, the game's -1 is white)
  const dark = darkest < 0 ? [191, 191, 191] : [0, 1, 2].map(channel => Math.floor(3 * data[darkest * 4 + channel] / 4))
  for (let at = 0; at < width * height; at++) {
    if (data[at * 4 + 3] !== 0) continue
    data[at * 4] = dark[0]
    data[at * 4 + 1] = dark[1]
    data[at * 4 + 2] = dark[2]
  }
}

/**
 * A block texture's pixels as the game puts them in its atlas: { width, height, data: RGBA bytes }.
 * MipmapGenerator.generateMipLevels (which runs with mipmaps off too) gives the fully transparent
 * pixels a colour by the texture's "mipmap_strategy" (its .mcmeta; "auto" is cutout for a texture with
 * such pixels): cutout and strict_cutout the nearest opaque pixel's, dark_cutout a dark one (leaves),
 * mean the one the file has (glass keeps its grey). Linear filtering then reads those colours at the
 * edges of what is cut out. Null when the file cannot be read as it is.
 */
function gameTexturePixels (basePath, name) {
  if (name === 'missing_texture.png') basePath = __dirname
  let picture
  try {
    picture = decodePng(fs.readFileSync(path.join(basePath, name)))
  } catch (err) {
    return null
  }
  let strategy = 'auto'
  let bias = 0
  const mcmetaPath = path.join(basePath, name + '.mcmeta')
  if (fs.existsSync(mcmetaPath)) {
    const mcmeta = JSON.parse(fs.readFileSync(mcmetaPath, 'utf8'))
    strategy = (mcmeta.texture && mcmeta.texture.mipmap_strategy) || 'auto'
    bias = (mcmeta.texture && mcmeta.texture.alpha_cutoff_bias) || 0
  }
  let transparent = false
  for (let at = 3; at < picture.data.length && !transparent; at += 4) transparent = picture.data[at] === 0
  if (strategy === 'auto') strategy = transparent ? 'cutout' : 'mean'
  if (strategy === 'cutout' || strategy === 'strict_cutout') solidify(picture.data, picture.width, picture.height)
  else if (strategy === 'dark_cutout') fillWithDark(picture.data, picture.width, picture.height)
  picture.strategy = strategy
  picture.bias = bias
  return picture
}

function loadImage (basePath, name) {
  const img = new Image()
  img.src = 'data:image/png;base64,' + readTexture(basePath, name)
  return img
}

// An animated texture is a vertical strip of square frames described by a
// .mcmeta next to it. Frame order and per-frame durations are baked into the
// atlas as repeated tiles, so the shader only needs a frame count, one frame
// time (in ticks) and the UV step between frames. "interpolate" is ignored.
function readAnimation (basePath, name, img) {
  const mcmetaPath = path.join(basePath, name + '.mcmeta')
  if (img.height <= img.width || !fs.existsSync(mcmetaPath)) return null
  const { animation } = JSON.parse(fs.readFileSync(mcmetaPath, 'utf8'))
  if (!animation) return null
  const frametime = animation.frametime || 1
  const frameCount = Math.floor(img.height / img.width)
  const frames = animation.frames || [...Array(frameCount).keys()]
  return {
    frametime,
    frameHeight: img.width,
    frames: frames.flatMap(f => typeof f === 'number' ? [f] : Array(Math.max(1, Math.round(f.time / frametime))).fill(f.index))
  }
}

// Tiles keep their native resolution (some are 32x32 since 26.1), so nothing
// here assumes a single atlas-wide tile size. Each entry carries its own
// u/v/su/sv extents, and an animated entry additionally carries its frame
// count, frame time and per-frame UV step, since that step now varies per
// texture rather than being uniform across the atlas.
function makeTextureAtlas (mcAssets) {
  const blocksTexturePath = path.join(mcAssets.directory, '/blocks')
  const textureFiles = fs.readdirSync(blocksTexturePath).filter(file => file.endsWith('.png'))
  textureFiles.unshift('missing_texture.png')

  // An animated texture reserves a vertical run of frames; a plain one that is
  // taller than wide contributes only its first frame, as model UV space maps
  // to a single frame either way.
  const tiles = textureFiles.map(file => {
    const img = loadImage(blocksTexturePath, file)
    const animation = readAnimation(blocksTexturePath, file, img)
    const frames = animation ? animation.frames : [0]
    const frameHeight = animation ? animation.frameHeight : Math.min(img.width, img.height)
    return { name: file.split('.')[0], file, img, animation, frames, frameHeight, w: img.width, h: frameHeight * frames.length }
  })

  // shelf-pack: sort by height, lay out rows, then round the atlas up to a power of two
  const totalArea = tiles.reduce((a, t) => a + t.w * t.h, 0)
  const maxWidth = Math.max(...tiles.map(t => t.w))
  const width = nextPowerOfTwo(Math.max(maxWidth, Math.ceil(Math.sqrt(totalArea))))
  tiles.sort((a, b) => b.h - a.h)

  let shelfX = 0
  let shelfY = 0
  let shelfH = 0
  let packedHeight = 0
  for (const tile of tiles) {
    if (shelfX + tile.w > width) {
      shelfX = 0
      shelfY += shelfH
      shelfH = 0
    }
    tile.x = shelfX
    tile.y = shelfY
    shelfX += tile.w
    shelfH = Math.max(shelfH, tile.h)
    packedHeight = Math.max(packedHeight, shelfY + tile.h)
  }
  const height = nextPowerOfTwo(packedHeight)

  const canvas = new Canvas(width, height, 'png')
  const g = canvas.getContext('2d')

  const texturesIndex = {}

  for (const tile of tiles) {
    const framestep = tile.frameHeight / height
    texturesIndex[tile.name] = { u: tile.x / width, v: tile.y / height, su: tile.w / width, sv: framestep }
    if (tile.animation) {
      texturesIndex[tile.name].frames = tile.frames.length
      texturesIndex[tile.name].frametime = tile.animation.frametime
      texturesIndex[tile.name].framestep = framestep
    }
    tile.frames.forEach((frame, i) => {
      g.drawImage(tile.img, 0, frame * tile.frameHeight, tile.w, tile.frameHeight,
        tile.x, tile.y + i * tile.frameHeight, tile.w, tile.frameHeight)
    })
  }

  // The same atlas from the files' own bytes, with the colours the game gives transparent pixels: the
  // canvas keeps colour multiplied by alpha, which leaves every transparent pixel black
  const data = new Uint8Array(width * height * 4)
  const drawn = g.getImageData(0, 0, width, height).data
  for (const tile of tiles) {
    const picture = gameTexturePixels(blocksTexturePath, tile.file)
    const usable = picture && picture.width === tile.w
    tile.frames.forEach((frame, i) => {
      for (let y = 0; y < tile.frameHeight; y++) {
        const to = ((tile.y + i * tile.frameHeight + y) * width + tile.x) * 4
        if (usable && frame * tile.frameHeight + y < picture.height) {
          const from = ((frame * tile.frameHeight + y) * picture.width) * 4
          data.set(picture.data.subarray(from, from + tile.w * 4), to)
        } else {
          data.set(drawn.subarray(to, to + tile.w * 4), to)
        }
      }
    })
  }
  // The smaller levels (mipmaps.js), each texture's made from its own whole picture (all its frames at once, as
  // the game makes an animated one's) and laid where the texture lies, at that level's scale
  const mips = []
  for (let level = 1; level <= MIP_LEVELS; level++) mips.push({ width: width >> level, height: height >> level, data: new Uint8Array((width >> level) * (height >> level) * 4) })
  for (const tile of tiles) {
    const picture = gameTexturePixels(blocksTexturePath, tile.file)
    if (!picture || picture.width !== tile.w) continue
    const levels = mipLevels(picture, MIP_LEVELS, picture.strategy, picture.bias)
    levels.forEach((source, index) => {
      const level = index + 1
      const mip = mips[index]
      const frameHeight = tile.frameHeight >> level
      const tileWidth = tile.w >> level
      if (frameHeight < 1 || tileWidth < 1) return
      tile.frames.forEach((frame, i) => {
        for (let y = 0; y < frameHeight; y++) {
          const fromRow = frame * frameHeight + y
          if (fromRow >= source.height) continue
          const from = fromRow * source.width * 4
          const to = (((tile.y >> level) + i * frameHeight + y) * mip.width + (tile.x >> level)) * 4
          mip.data.set(source.data.subarray(from, from + tileWidth * 4), to)
        }
      })
    })
  }
  return { image: encodePng({ width, height, data }), mipImages: mips.map(encodePng), canvas, json: { width, height, textures: texturesIndex, mipLevels: MIP_LEVELS } }
}

module.exports = {
  makeTextureAtlas,
  solidify,
  fillWithDark
}
