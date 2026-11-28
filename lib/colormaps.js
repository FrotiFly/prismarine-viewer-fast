// Reads the game's colour maps (textures/colormap/grass.png, foliage.png, dry_foliage.png: what a biome's
// temperature and downfall pick its grass and leaf colours from) as pixels, for biomes.js. Node only.
const fs = require('fs')
const path = require('path')

// { grass, foliage, dryFoliage }: RGBA bytes of each 256x256 map, or undefined where the file is missing
function loadColorMaps (assetsVersion) {
  const { createCanvas, Image } = require('canvas')
  const dir = path.join(__dirname, '..', 'public', 'textures', assetsVersion, 'colormap')
  const read = (name) => {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) return undefined
    // (a buffer given to an Image is decoded at once)
    const image = new Image()
    image.src = fs.readFileSync(file)
    const canvas = createCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height).data
  }
  return { grass: read('grass.png'), foliage: read('foliage.png'), dryFoliage: read('dry_foliage.png') }
}

module.exports = { loadColorMaps }
