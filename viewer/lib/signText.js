// The text on signs as the game writes it (Minecraft 26.1.2, AbstractSignRenderer.submitSignText): on each
// side, four lines, each the first line of what Font.split makes of its message at the sign's width, centred
// about the sign's middle, in its dye's text colour (DyeColor.getTextColor) brought down to two fifths unless
// it glows. Text that glows is fully lit and outlined in the dark colour (Font.drawInBatch8xOutline) when it is
// black or the camera is within 16 blocks; other text takes the light where the sign is. Where each side's text
// goes (the pose, a line's height, the widest a line may be) is the game's own, from the models file's signs.
const THREE = require('three')
const { loadFont, layoutText, charAdvance } = require('./gameFont')
const { componentRuns } = require('./nameTag')
const { plain } = require('./plainNbt')
const { gameData, blockStateKey } = require('./gameModels')

const OUTLINE_DISTANCE = 16 // AbstractSignRenderer.OUTLINE_RENDER_DISTANCE, squared there
const GLOWING_BLACK_OUTLINE = 0xf0ebcc // AbstractSignRenderer.BLACK_TEXT_OUTLINE_COLOR (-988212)
const DARKENING = 0.4 // AbstractSignRenderer.getDarkColor: ARGB.scaleRGB(color, 0.4F)
// (Font.DisplayMode.POLYGON_OFFSET: RenderPipelines' text with polygon offset -1, -10)
const OFFSET_FACTOR = -1
const OFFSET_UNITS = -10

// What a sign says on each side, from its block entity's data (NBT, plain or as prismarine-nbt has it):
// [{ side: 'front' | 'back', messages: [4 components], color: dye name, glowing }]. Before 1.20 a sign had one
// side (Text1 to Text4, Color, GlowingText).
function signSides (data) {
  const value = plain(data)
  if (!value || typeof value !== 'object') return []
  const sides = []
  for (const side of ['front', 'back']) {
    const text = value[`${side}_text`]
    if (text && typeof text === 'object') sides.push({ side, messages: text.messages ?? [], color: text.color ?? 'black', glowing: !!text.has_glowing_text })
  }
  if (sides.length === 0 && 'Text1' in value) {
    sides.push({ side: 'front', messages: [value.Text1, value.Text2, value.Text3, value.Text4], color: value.Color ?? 'black', glowing: !!value.GlowingText })
  }
  return sides
}

// The first line Font.split makes of `runs` at `maxWidth` (StringSplitter.LineBreakFinder): it ends at a line
// break, or once a character takes it past the width, at the last space before (the space dropped) or else
// before that character
function firstLine (runs, font, maxWidth) {
  const chars = runs.flatMap((run, index) => Array.from(run.text, (char) => ({ char, index })))
  const cut = (end) => {
    const out = []
    for (const { char, index } of chars.slice(0, end)) {
      if (out.length > 0 && out[out.length - 1].index === index) out[out.length - 1].text += char
      else out.push({ ...runs[index], text: char, index })
    }
    return out.map(({ index, ...run }) => run)
  }
  let width = 0
  let seen = false
  let lastSpace = -1
  for (let at = 0; at < chars.length; at++) {
    const { char, index } = chars[at]
    if (char === '\n') return cut(at)
    if (char === ' ') lastSpace = at
    const advance = charAdvance(font, char, runs[index].bold)
    width += advance
    if (seen && width > maxWidth) return cut(lastSpace !== -1 ? lastSpace : at)
    seen = seen || advance !== 0
  }
  return runs
}

const textColorOf = (dye) => gameData()?.textColours?.[dye] ?? gameData()?.textColours?.black ?? 0
const darkened = (color) => [16, 8, 0].reduce((out, shift) => out | (Math.floor(((color >> shift) & 255) * DARKENING) << shift), 0)

// The corners of a glyph (BakedSheetGlyph.render), a bold one a tenth of a pixel fatter, an italic one slanted,
// as [x, y, u, v]
function glyphCorners ({ glyph, x, bold, italic }, left, top) {
  const fat = bold ? 0.1 : 0
  const y0 = top + glyph.top
  const y1 = y0 + glyph.height
  const slant0 = italic ? 1 - 0.25 * glyph.top : 0
  const slant1 = italic ? 1 - 0.25 * (glyph.top + glyph.height) : 0
  const x0 = left + x
  const x1 = x0 + glyph.width
  const [u0, v0, u1, v1] = glyph.uv
  return [[x0 + slant0 - fat, y0 - fat, u0, v0], [x0 + slant1 - fat, y1 + fat, u0, v1], [x1 + slant1 + fat, y1 + fat, u1, v1], [x1 + slant0 + fat, y0 - fat, u1, v0]]
}

// Quads of one texture (or none) in one colour each: { corners: [[x, y, u, v] x 4], color }
function quadsMesh (quads, texture, offset) {
  const position = []
  const uv = []
  const color = []
  for (const quad of quads) {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [x, y, u, v] = quad.corners[corner]
      position.push(x, y, 0)
      uv.push(u, v)
      color.push((quad.color >> 16 & 255) / 255, (quad.color >> 8 & 255) / 255, (quad.color & 255) / 255)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    vertexColors: true,
    alphaTest: 0.1, // (text.fsh discards below a tenth)
    side: THREE.DoubleSide, // (the text's y runs down, which turns its faces round)
    polygonOffset: offset,
    polygonOffsetFactor: offset ? OFFSET_FACTOR : 0,
    polygonOffsetUnits: offset ? OFFSET_UNITS : 0
  })
  return new THREE.Mesh(geometry, material)
}

// One side's lines as meshes: glyphs by sheet, underlines and strikethroughs, each moved by (dx, dy) in one colour
// where `color` is given (an outline), else in their own
function linesMeshes (lines, font, { dx = 0, dy = 0, color, offset }) {
  const bySheet = new Map()
  const effects = []
  for (const { line, left, top } of lines) {
    for (const placed of line.glyphs) {
      if (!bySheet.has(placed.glyph.sheet)) bySheet.set(placed.glyph.sheet, [])
      const quads = bySheet.get(placed.glyph.sheet)
      const corners = glyphCorners(placed, left + dx, top + dy)
      quads.push({ corners, color: color ?? placed.color })
      // (bold is the glyph once more, a pixel on)
      if (placed.bold) quads.push({ corners: corners.map(([x, y, u, v]) => [x + 1, y, u, v]), color: color ?? placed.color })
    }
    for (const effect of line.effects) {
      const x0 = left + dx + effect.x0
      const x1 = left + dx + effect.x1
      const y0 = top + dy + effect.y0
      const y1 = top + dy + effect.y1
      effects.push({ corners: [[x0, y1, 0, 0], [x1, y1, 0, 0], [x1, y0, 0, 0], [x0, y0, 0, 0]], color: color ?? effect.color })
    }
  }
  const meshes = [...bySheet].map(([sheet, quads]) => quadsMesh(quads, font.sheets[sheet], offset))
  if (effects.length > 0) meshes.push(quadsMesh(effects, null, offset))
  return meshes
}

/**
 * The text of a sign of block `name` in state `properties` saying what `data` (its block entity's NBT) says,
 * as a group in the block's own space (its corner at the origin), or null where the models file has no place
 * for a sign's text in that state or there is nothing to write. Its materials are marked `emission` 15 where
 * the text glows; `nearOutlines` are the outlines shown only within 16 blocks (see showOutlines). It fills in
 * once the font has loaded.
 */
function signTextGroup (name, properties, data, version) {
  const file = gameData()
  const index = file?.signs?.[blockStateKey(name, properties)]
  const place = index === undefined ? undefined : file.signTexts?.[index]
  const sides = signSides(data).filter(({ messages }) => messages.some((message) => componentRuns(message).some((run) => run.text !== '')))
  if (!place || sides.length === 0) return null
  const [front, back, lineHeight, maxWidth] = place
  const group = new THREE.Group()
  group.name = 'signText'
  group.nearOutlines = []
  loadFont(version, (font) => {
    if (group.gone) return
    for (const { side, messages, color: dye, glowing } of sides) {
      const textColor = textColorOf(dye)
      const black = textColor === textColorOf('black')
      const dark = black && glowing ? GLOWING_BLACK_OUTLINE : darkened(textColor)
      const lines = []
      for (let i = 0; i < 4; i++) {
        const line = layoutText(firstLine(componentRuns(messages[i] ?? '', { color: glowing ? textColor : dark }), font, maxWidth), font)
        // (x: -font.width(line) / 2 in whole pixels, towards nought; y: from the sign's middle, 4 lines up by half)
        lines.push({ line, left: Math.trunc(-line.width / 2), top: i * lineHeight - 4 * lineHeight / 2 })
      }
      const posed = new THREE.Group()
      posed.matrixAutoUpdate = false
      posed.matrix.fromArray(side === 'front' ? front : back)
      for (const mesh of linesMeshes(lines, font, { offset: true })) posed.add(mesh)
      if (glowing) {
        const outline = new THREE.Group()
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            if (dx !== 0 || dy !== 0) for (const mesh of linesMeshes(lines, font, { dx, dy, color: dark, offset: false })) outline.add(mesh)
          }
        }
        posed.add(outline)
        if (!black) group.nearOutlines.push(outline)
      }
      posed.traverse(({ material }) => { if (material && glowing) material.userData.emission = 15 })
      group.add(posed)
    }
  })
  return group
}

// Let go of a sign's text: its geometries and materials (the font's pictures are shared, and stay)
function disposeSignText (group) {
  group.gone = true
  group.traverse(({ geometry, material }) => {
    geometry?.dispose()
    material?.dispose()
  })
}

// Show the outlines of glowing text in colour only within 16 blocks of the camera (AbstractSignRenderer.isOutlineVisible:
// the camera entity within 16 blocks of the sign's middle). `center`: the sign's middle; `camera`: a position.
function showOutlines (group, center, camera) {
  if (group.nearOutlines.length === 0) return
  const dx = camera.x - center.x
  const dy = camera.y - center.y
  const dz = camera.z - center.z
  const near = dx * dx + dy * dy + dz * dz < OUTLINE_DISTANCE * OUTLINE_DISTANCE
  for (const outline of group.nearOutlines) outline.visible = near
}

module.exports = { signTextGroup, signSides, firstLine, showOutlines, disposeSignText, isSign: (name) => /sign$/.test(name) }
