// Text in the game's own font, laid out as the game lays it out (Minecraft 26.1.2, net.minecraft.client.gui
// Font, font.providers.BitmapProvider, font.glyphs.BakedSheetGlyph). A glyph is a cell of one of the font's
// pictures, as wide as its last column with anything in it. Which character is in which cell comes from the
// models file (gameModels.js: `font`, the game's assets/minecraft/font/include/default.json); without the
// file, plain ASCII, whose cells are the characters' own numbers.
const THREE = require('three')
const { loadTexture, loadPixels } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { gameData } = require('./gameModels')
let createCanvas
try { ({ createCanvas } = require('canvas')) } catch {}

const LINE_HEIGHT = 9
const ASCII = { file: 'minecraft:font/ascii.png', ascent: 7, chars: Array.from({ length: 16 }, (_, row) => Array.from({ length: 16 }, (_, column) => row >= 2 && row < 8 ? String.fromCharCode(row * 16 + column) : '\u0000').join('')) }

const fonts = new Map()

// The glyphs of a picture: { char: { sheet, advance, top, height, width, uv: [u0, v0, u1, v1] } }.
// `pixels` is the picture's RGBA, `provider` its entry of the font file.
function sheetGlyphs (pixels, provider, sheet) {
  const { width, height, data } = pixels
  const rows = provider.chars.map(line => Array.from(line))
  const cellWidth = Math.floor(width / rows[0].length)
  const cellHeight = Math.floor(height / rows.length)
  const scale = (provider.height ?? 8) / cellHeight
  const glyphs = {}
  rows.forEach((line, row) => line.forEach((char, column) => {
    if (char === '\u0000') return
    // BitmapProvider.getActualGlyphWidth: up to the last column with a pixel that is not clear
    let used = cellWidth
    const clear = (x) => {
      for (let y = 0; y < cellHeight; y++) if (data[((row * cellHeight + y) * width + column * cellWidth + x) * 4 + 3] !== 0) return false
      return true
    }
    while (used > 0 && clear(used - 1)) used--
    glyphs[char] = {
      sheet,
      advance: Math.floor(0.5 + used * scale) + 1,
      top: 7 - provider.ascent,
      width: cellWidth * scale,
      height: cellHeight * scale,
      // (the sheet the game stitches is sampled a hundredth of a pixel inside the cell)
      uv: [(column * cellWidth + 0.01) / width, (row * cellHeight + 0.01) / height, ((column + 1) * cellWidth - 0.01) / width, ((row + 1) * cellHeight - 0.01) / height]
    }
  }))
  return glyphs
}

// The font of a version, once its pictures are in: { glyphs, sheets: [THREE.Texture], spaces }
function loadFont (version, cb) {
  const file = gameData()?.font
  const key = `${version}:${file ? 'game' : 'ascii'}`
  if (!fonts.has(key)) {
    const providers = file ? file.default.filter(provider => provider.type === 'bitmap') : [ASCII]
    const spaces = { ' ': 4 }
    for (const provider of file ? file.space : []) Object.assign(spaces, provider.advances)
    fonts.set(key, Promise.all(providers.map((provider, sheet) => new Promise(resolve => {
      const path = `textures/${version}/${provider.file.replace(/^minecraft:/, '')}`
      loadPixels(path, pixels => loadTexture(path, loaded => {
        resolve({ glyphs: sheetGlyphs(pixels, provider, sheet), texture: crisp(new THREE.Texture(loaded.image)) })
      }))
    }))).then(sheets => ({
      // (a character two pictures have is the first one's)
      glyphs: Object.assign({}, ...sheets.map(sheet => sheet.glyphs).reverse()),
      sheets: sheets.map(sheet => sheet.texture),
      spaces
    })))
  }
  fonts.get(key).then(cb)
}

function crisp (texture) {
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.flipY = false
  texture.needsUpdate = true
  return texture
}

// A character the font's pictures lack. The game has GNU Unifont for these, which is not in its JAR: they
// are written here with whatever font the machine has, at Unifont's size (16 pixels to a line of 8).
function strangeGlyph (font, char) {
  if (!createCanvas) return undefined
  const canvas = createCanvas(16, 16)
  const context = canvas.getContext('2d')
  context.font = '14px monospace'
  context.fillStyle = '#ffffff'
  context.textBaseline = 'top'
  context.fillText(char, 0, 1)
  const width = Math.min(16, Math.max(1, Math.ceil(context.measureText(char).width)))
  font.sheets.push(crisp(new THREE.CanvasTexture(canvas)))
  const glyph = { sheet: font.sheets.length - 1, advance: width / 2 + 1, top: 0, width: 8, height: 8, uv: [0, 0, 1, 1] }
  font.glyphs[char] = glyph
  return glyph
}

/**
 * Lay out a line of text: `runs` are [{ text, color (0xrrggbb, default white), bold, italic, underlined,
 * strikethrough }]. Returns { width, glyphs: [{ glyph, x, color, bold, italic }], effects: [{ x0, y0, x1, y1, color }] }
 * in the font's pixels, x from the line's left and y down from its top (Font.PreparedTextBuilder).
 */
// How far a character moves the pen (GlyphInfo.getAdvance), a bold one a pixel further
function charAdvance (font, char, bold) {
  const space = font.spaces[char]
  const glyph = space === undefined ? font.glyphs[char] ?? strangeGlyph(font, char) : undefined
  return (space ?? glyph?.advance ?? 0) + (bold ? 1 : 0)
}

function layoutText (runs, font) {
  const glyphs = []
  const effects = []
  let x = 0
  let first = true
  for (const run of runs) {
    const color = run.color ?? 0xffffff
    for (const char of run.text) {
      const advance = charAdvance(font, char, run.bold)
      const glyph = font.spaces[char] === undefined ? font.glyphs[char] : undefined
      if (glyph) glyphs.push({ glyph, x, color, bold: !!run.bold, italic: !!run.italic })
      const from = first ? x - 1 : x
      if (run.strikethrough) effects.push({ x0: from, y0: 3.5, x1: x + advance, y1: 4.5, color })
      if (run.underlined) effects.push({ x0: from, y0: 8, x1: x + advance, y1: 9, color })
      x += advance
      first = false
    }
  }
  return { width: Math.ceil(x), glyphs, effects }
}

module.exports = { loadFont, layoutText, charAdvance, sheetGlyphs, LINE_HEIGHT }
