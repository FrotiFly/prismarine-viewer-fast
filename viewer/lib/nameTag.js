// Name tags as the game draws them (Minecraft 26.1.2, net.minecraft.client.renderer.feature
// NameTagFeatureRenderer and EntityRenderer.submitNameDisplay): the name in the game's font half a block
// above its entity, always upright to the camera, on a dark panel. It is drawn twice: faint, with the panel,
// through whatever is in front; and full where nothing is, in the light of the place. Someone sneaking is
// drawn once, faint and not through walls.
const THREE = require('three')
const { loadFont, layoutText, LINE_HEIGHT } = require('./gameFont')

const SCALE = 0.025 // EntityRenderer.NAMETAG_SCALE
const PANEL_OPACITY = Math.floor(0.25 * 255) / 255 // Options.getBackgroundOpacity(0.25)
const FAINT = 128 / 255 // the text's colour is 0x80FFFFFF
const FAR = 64 // EntityRenderer.extractRenderState: nearer than 4096 square blocks
const FAR_SNEAKING = 32
const FAR_SCORE = 10
// After everything else see-through: the faint panel and text, then the plain text over them
const ORDER = 1000

// Quads of one texture (or none) and one way of drawing: { corners: [[x, y, z, u, v] x 4], color, alpha }
function quadsMesh (quads, texture, seeThrough, order) {
  const position = []
  const uv = []
  const color = []
  for (const quad of quads) {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, u, v] = quad.corners[corner]
      position.push(x, y, z)
      uv.push(u, v)
      color.push((quad.color >> 16 & 255) / 255, (quad.color >> 8 & 255) / 255, (quad.color & 255) / 255, quad.alpha)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 4))
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    vertexColors: true,
    transparent: true,
    side: THREE.DoubleSide, // (the tag's y runs down, which turns its faces round)
    alphaTest: 0.1,
    depthTest: !seeThrough,
    depthWrite: !seeThrough,
    // (the see-through shaders have neither fog nor light)
    fog: !seeThrough
  })
  material.userData.unlit = seeThrough
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = order
  return mesh
}

// The corners of a glyph (BakedSheetGlyph.render), a bold one a tenth of a pixel fatter, an italic one slanted
function glyphCorners ({ glyph, x, bold, italic }, left, top, z, shift = 0) {
  const fat = bold ? 0.1 : 0
  const y0 = glyph.top
  const y1 = glyph.top + glyph.height
  const slant0 = italic ? 1 - 0.25 * y0 : 0
  const slant1 = italic ? 1 - 0.25 * y1 : 0
  const x0 = left + x + shift
  const x1 = x0 + glyph.width
  const [u0, v0, u1, v1] = glyph.uv
  return [[x0 + slant0 - fat, top + y0 - fat, z, u0, v0], [x0 + slant1 - fat, top + y1 + fat, z, u0, v1], [x1 + slant1 + fat, top + y1 + fat, z, u1, v1], [x1 + slant0 + fat, top + y0 - fat, z, u1, v0]]
}

const flat = (x0, y0, x1, y1, z) => [[x0, y1, z, 0, 0], [x1, y1, z, 0, 0], [x1, y0, z, 0, 0], [x0, y0, z, 0, 0]]

// One line of a tag in one way of drawing, as meshes: a panel (`panel`: its opacity) and the text
function lineMeshes (line, font, { alpha, panel, seeThrough, order }) {
  const left = -line.width / 2
  const meshes = []
  if (panel) meshes.push(quadsMesh([{ corners: flat(left - 1, -1, left + line.width, LINE_HEIGHT, -0.01), color: 0, alpha: panel }], null, seeThrough, order))
  const bySheet = new Map()
  for (const placed of line.glyphs) {
    if (!bySheet.has(placed.glyph.sheet)) bySheet.set(placed.glyph.sheet, [])
    const quads = bySheet.get(placed.glyph.sheet)
    quads.push({ corners: glyphCorners(placed, left, 0, 0), color: placed.color, alpha })
    // (bold is the glyph once more, a pixel on)
    if (placed.bold) quads.push({ corners: glyphCorners(placed, left, 0, 0.001, 1), color: placed.color, alpha })
  }
  for (const [sheet, quads] of bySheet) meshes.push(quadsMesh(quads, font.sheets[sheet], seeThrough, order + 1))
  if (line.effects.length > 0) meshes.push(quadsMesh(line.effects.map(({ x0, y0, x1, y1, color }) => ({ corners: flat(left + x0, y0, left + x1, y1, 0.01), color, alpha })), null, seeThrough, order + 1))
  return meshes
}

/**
 * A name tag. `content`: { text: runs, below?: runs (the score under a name, shown within ten blocks),
 * sneaking }, runs as layoutText takes them. Place it with `position` (see tagHeight), turn it to the
 * camera with face(), light it with light(); dispose() when done. It fills in once the font has loaded.
 */
class NameTag extends THREE.Group {
  constructor (content, version) {
    super()
    this.content = content
    this.key = tagKey(content)
    this.scale.set(SCALE, -SCALE, SCALE)
    this.color = [1, 1, 1]
    this.name = 'nameTag'
    this.lines = []
    loadFont(version, font => {
      if (this.gone) return
      for (const [which, runs] of [['text', content.text], ['below', content.below]]) {
        if (!runs) continue
        const group = new THREE.Group()
        const line = layoutText(runs, font)
        const meshes = content.sneaking
          ? lineMeshes(line, font, { alpha: FAINT, panel: PANEL_OPACITY, seeThrough: false, order: ORDER + 2 })
          : [...lineMeshes(line, font, { alpha: FAINT, panel: PANEL_OPACITY, seeThrough: true, order: ORDER }),
              ...lineMeshes(line, font, { alpha: 1, seeThrough: false, order: ORDER + 2 })]
        group.add(...meshes)
        this.lines.push({ which, group })
        this.add(group)
      }
      this.light(this.color)
    })
  }

  // Turn to the camera, and show what can be read from where it is
  face (camera) {
    this.quaternion.copy(camera.quaternion)
    const away = camera.position.distanceTo(this.position)
    this.visible = away < (this.content.sneaking ? FAR_SNEAKING : FAR)
    const score = !!this.content.below && away < FAR_SCORE
    for (const { which, group } of this.lines) {
      if (which === 'below') group.visible = score
      // (the score takes the name's place and lifts it by its height)
      else group.position.y = score ? -9 * 1.15 : 0
    }
  }

  // `color`: the lightmap where its entity stands
  light (color) {
    this.color = color
    this.traverse(({ material }) => {
      if (material && !material.userData.unlit) material.color.setRGB(color[0], color[1], color[2])
    })
  }

  dispose () {
    this.gone = true
    this.traverse(part => {
      part.geometry?.dispose()
      part.material?.dispose()
    })
  }
}

// What tells one tag's content from another's
function tagKey (content) {
  return content ? JSON.stringify(content) : null
}

// How far above an entity's feet its tag hangs: half a block over the attachment point, which is the top of
// its box unless its type has another (the models file's `tag`)
function tagHeight (attachment) {
  return attachment + 0.5
}

// ChatFormatting's colours, by name
const COLORS = { black: 0x000000, dark_blue: 0x0000aa, dark_green: 0x00aa00, dark_aqua: 0x00aaaa, dark_red: 0xaa0000, dark_purple: 0xaa00aa, gold: 0xffaa00, gray: 0xaaaaaa, dark_gray: 0x555555, blue: 0x5555ff, green: 0x55ff55, aqua: 0x55ffff, red: 0xff5555, light_purple: 0xff55ff, yellow: 0xffff55, white: 0xffffff }
const CODES = '0123456789abcdef'
const FORMATS = { l: 'bold', m: 'strikethrough', n: 'underlined', o: 'italic' }

function textColor (color) {
  if (typeof color === 'number') return color & 0xffffff
  if (typeof color !== 'string') return undefined
  return /^#[0-9a-f]{6}$/i.test(color) ? parseInt(color.slice(1), 16) : COLORS[color.toLowerCase()]
}

// NBT as prismarine-nbt has it ({ type, value }), as plain values
function plain (tag) {
  if (!tag || typeof tag !== 'object' || !('type' in tag && 'value' in tag)) return tag
  if (tag.type === 'compound') return Object.fromEntries(Object.entries(tag.value).map(([key, value]) => [key, plain(value)]))
  if (tag.type === 'list') return tag.value.value.map(value => plain({ type: tag.value.type, value }))
  return tag.value
}

/**
 * A text component (its JSON, parsed or not, or its NBT; a plain string with section signs too) as runs for
 * layoutText. `translate(key)` gives a translatable one's text where that is known.
 */
function componentRuns (component, style = {}, translate = (key) => key) {
  let value = plain(component)
  if (typeof value === 'string' && /^\s*[{["]/.test(value)) {
    try { value = JSON.parse(value) } catch {}
  }
  if (value === null || value === undefined) return []
  if (value instanceof Array) return value.flatMap((part, index) => componentRuns(part, index === 0 ? style : { ...style, ...ownStyle(plain(value[0])) }, translate))
  if (typeof value !== 'object') return formatted(String(value), style)
  const own = { ...style, ...ownStyle(value) }
  const text = value.text ?? value[''] ?? (value.translate !== undefined ? value.fallback ?? translate(value.translate) : '')
  return [...formatted(String(text), own), ...(value.extra ?? []).flatMap(part => componentRuns(part, own, translate))]
}

function ownStyle (value) {
  const style = {}
  if (!value || typeof value !== 'object') return style
  const color = textColor(value.color)
  if (color !== undefined) style.color = color
  for (const name of Object.values(FORMATS)) if (value[name] !== undefined) style[name] = !!value[name] && value[name] !== 'false'
  return style
}

// Section-sign codes within a text (StringDecomposer.iterateFormatted)
function formatted (text, style) {
  const runs = []
  let now = style
  text.split('§').forEach((piece, index) => {
    if (index > 0) {
      const code = piece.charAt(0).toLowerCase()
      piece = piece.slice(1)
      if (CODES.includes(code) && code !== '') now = { color: Object.values(COLORS)[CODES.indexOf(code)] }
      else if (FORMATS[code]) now = { ...now, [FORMATS[code]]: true }
      else if (code === 'r') now = style
    }
    if (piece) runs.push({ text: piece, ...now })
  })
  return runs
}

module.exports = { NameTag, componentRuns, tagKey, tagHeight, textColor }
