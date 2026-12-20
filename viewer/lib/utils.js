function safeRequire (path) {
  try {
    return require(path)
  } catch (e) {
    return {}
  }
}
const { loadImage } = safeRequire('node-canvas-webgl/lib')
const { createCanvas } = safeRequire('canvas')
const THREE = require('three')
const path = require('path')
const fs = safeRequire('fs')

// Newer game versions moved many entity textures (entity/pig/pig.png became entity/pig/pig_temperate.png,
// entity/bat.png became entity/bat/bat.png, entity/steve.png became entity/player/wide/steve.png).
// When the expected file is missing, look for the same picture by name among that version's textures:
// first as given, then the temperate variant, nearest directory first.
const textureIndexes = {}
function textureIndex (root) {
  if (!textureIndexes[root]) {
    const index = {}
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name.endsWith('.png')) (index[entry.name] ??= []).push(full)
      }
    }
    try { walk(root) } catch (err) {}
    textureIndexes[root] = index
  }
  return textureIndexes[root]
}

// The entity definitions name some textures as the Bedrock edition does; these are the Java edition's
// file names for them (assets/minecraft/textures in the client JAR)
const TEXTURE_NAMES = {
  sheep_fur: 'sheep_wool',
  wood: 'armorstand',
  red_mooshroom: 'mooshroom_red',
  brown_mooshroom: 'mooshroom_brown',
  big_sea_turtle: 'turtle',
  spit: 'llama_spit',
  fireworks: 'firework_rocket',
  potion_bottle_splash: 'splash_potion'
}

function resolveTexture (file) {
  if (fs.existsSync(file)) return file
  // .../public/textures/<version>/<kind>/...: search within the same kind (entity, items)
  const match = /^(.*[\\/]textures[\\/][^\\/]+[\\/][^\\/]+)[\\/]/.exec(file)
  if (!match) return file
  const index = textureIndex(match[1])
  const base = path.basename(file, '.png')
  const named = TEXTURE_NAMES[base]
  if (named) {
    if (index[`${named}.png`]) return index[`${named}.png`][0]
    // thrown items are drawn with the item's picture, which lives outside the entity textures
    const everywhere = textureIndex(path.dirname(match[1]))
    if (everywhere[`${named}.png`]) return everywhere[`${named}.png`][0]
  }
  // (the plain player model is the wide-armed one, which the game keeps under player/wide)
  const wide = (candidate) => (candidate.includes(`${path.sep}wide${path.sep}`) ? 0 : 1)
  const near = (candidates) => [...candidates].sort((a, b) => commonPrefix(b, file) - commonPrefix(a, file) || wide(a) - wide(b) || a.length - b.length)[0]
  for (const name of [`${base}.png`, `${base}_temperate.png`]) {
    if (index[name]) return near(index[name])
  }
  return file
}

function commonPrefix (a, b) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return i
}

// How many pictures are being read from disk or fetched
let loading = 0
function picturesLoading () {
  return loading
}

function loadPicture (src) {
  loading++
  return loadImage(src).finally(() => { loading-- })
}

const textureCache = {}
// todo not ideal, export different functions for browser and node
function loadTexture (texture, cb) {
  if (process.platform === 'browser') {
    return require('./utils.web').loadTexture(texture, cb)
  }

  if (textureCache[texture]) {
    cb(textureCache[texture])
  } else {
    // bundled textures are files under public/; player skins are http(s) URLs
    const src = /^https?:\/\//.test(texture) ? texture : resolveTexture(path.resolve(__dirname, '../../public/' + texture))
    loadPicture(src).then(image => {
      textureCache[texture] = new THREE.CanvasTexture(image)
      cb(textureCache[texture])
    }).catch(() => {})
  }
}

// A bundled picture as a texture of the bytes the file holds, not drawn through a canvas first (which
// multiplies colour by alpha and so blacks out every transparent pixel): for the block atlas, whose
// transparent pixels' colours show under linear filtering. Rows from the top, as an unflipped image.
function loadRawTexture (texture, cb) {
  if (process.platform === 'browser') return loadTexture(texture, cb)
  const key = 'raw:' + texture
  if (!textureCache[key]) {
    try {
      const { decodePng } = require('./png')
      const picture = decodePng(fs.readFileSync(path.resolve(__dirname, '../../public/' + texture)))
      textureCache[key] = new THREE.DataTexture(picture.data, picture.width, picture.height, THREE.RGBAFormat)
    } catch (err) {
      return loadTexture(texture, cb)
    }
  }
  cb(textureCache[key])
}

const pixelCache = {}
// RGBA of a texture, for code that needs the picture itself and not just a map
function loadPixels (texture, cb) {
  if (process.platform === 'browser') {
    return require('./utils.web').loadPixels(texture, cb)
  }

  if (pixelCache[texture]) {
    cb(pixelCache[texture])
  } else {
    // (null for a picture there is not)
    loadPicture(path.resolve(__dirname, '../../public/' + texture)).then(image => {
      const canvas = createCanvas(image.width, image.height)
      canvas.getContext('2d').drawImage(image, 0, 0)
      pixelCache[texture] = canvas.getContext('2d').getImageData(0, 0, image.width, image.height)
      cb(pixelCache[texture])
    }, () => cb(null))
  }
}

function loadJSON (json, cb) {
  if (process.platform === 'browser') {
    return require('./utils.web').loadJSON(json, cb)
  }
  cb(require(path.resolve(__dirname, '../../public/' + json)))
}

// A bundled file's bytes, in memory that worker threads can share (Node only)
function readShared (file) {
  const handle = fs.openSync(path.resolve(__dirname, '../../public/' + file))
  try {
    const bytes = new Uint8Array(new SharedArrayBuffer(fs.fstatSync(handle).size))
    for (let at = 0; at < bytes.length;) {
      const read = fs.readSync(handle, bytes, at, bytes.length - at)
      if (read === 0) throw new Error(`${file} ended early`)
      at += read
    }
    return bytes
  } finally {
    fs.closeSync(handle)
  }
}

function releaseRawTexture (texture) {
  delete textureCache['raw:' + texture]
  delete pixelCache[texture]
}

module.exports = { picturesLoading, loadTexture, loadRawTexture, loadPixels, loadJSON, resolveTexture, readShared, releaseRawTexture }
