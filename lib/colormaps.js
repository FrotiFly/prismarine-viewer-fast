// Reads the game's colour maps (textures/colormap/grass.png, foliage.png, dry_foliage.png: what a biome's
// temperature and downfall pick its grass and leaf colours from) as pixels, for biomes.js. Node only.
const fs = require('fs')
const path = require('path')

// { grass, foliage, dryFoliage }: RGBA bytes of each 256x256 map, or undefined where the file is missing
async function loadColorMaps (assetsVersion) {
  const { createCanvas, loadImage } = require('canvas')
  const dir = path.join(__dirname, '..', 'public', 'textures', assetsVersion, 'colormap')
  const read = async (name) => {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) return undefined
    const image = await loadImage(file)
    const canvas = createCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height).data
  }
  return { grass: await read('grass.png'), foliage: await read('foliage.png'), dryFoliage: await read('dry_foliage.png') }
}

module.exports = { loadColorMaps }
