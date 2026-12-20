// Entities and block entities drawn from the game's own models.
//
// The geometry is not written here: it is read from a file that the real client wrote about itself
// (test/screenshots/client, ModelDumper: each of the game's EntityRenderers and
// BlockEntityRenderers is asked to `submit` what it draws into a collector that records it). A file entry
// is a list of layers as the renderer submitted them:
//   - a model: the pose matrix (PoseStack) it was submitted under, its texture, tint and render type, and
//     its tree of parts as Model.setupAnim left them, each part with its cubes' polygons
//     (net.minecraft.client.model.geom.ModelPart: translate by x, y, z over 16, rotate Z then Y then X,
//     scale; a cube's vertices are over 16 too);
//   - loose quads (block models, item models, custom geometry such as paintings), already in the
//     entity's space.
// Parts of living entities carry how they follow the head (`ly`, `lp`: radians per radian of head yaw
// and pitch), the rotation a walk adds at eight phases of its cycle (`w`), what a swing of the arm adds at
// moments through it (`a`: place and rotation; the file has twenty-four) and whether they sway as idle
// arms do (`b`). A player's model is posed by humanoid.js instead. What an entity wears and holds is put on it by wearing.js, from the same file.
//
// Without the file (loadGameModels never called) nothing here is used and the viewer draws its older
// built-in shapes.
const THREE = require('three')
const { loadTexture, loadPixels } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { humanoidPose, armSway } = require('./humanoid')
const { prepareSkin } = require('./skin')
const { headSkin } = require('./headSkin')
const { plain } = require('./plainNbt')
const { bannerPatterns } = require('./bannerPatterns')

// A walk cycle in units of walk position: the limbs swing with cos(position * 0.6662)
// (HumanoidModel.setupAnim, QuadrupedModel.setupAnim)
const WALK_CYCLE = 2 * Math.PI / 0.6662

// Render types that are not surfaces of the entity: the boat's mask that keeps water out of it, effects
// drawn with shaders of their own
// The render types whose pipelines light the back of a face by its normal turned round (RenderPipelines:
// PER_FACE_LIGHTING)
const PER_FACE_LIGHTING = /^(armor_cutout_no_cull|armor_decal_cutout_no_cull|armor_translucent|entity_cutout|entity_cutout_z_offset|entity_cutout_dissolve|entity_translucent|entity_translucent_emissive)$/
const SKIPPED_RENDER_TYPES = /^(water_mask|breeze_wind|beacon_beam|end_portal|end_gateway|energy_swirl)/

// What this reads of the file (ModelDumper's FORMAT): an older file still gives the models themselves, but
// not what entities wear and hold
const FORMAT = 2

let data = null
let geometries = new Map()
const textures = new Map()

// Read the game's models from the file the client wrote; false when there is no such file
function loadGameModels (file) {
  const fs = require('fs')
  if (!file || !fs.existsSync(file)) return false
  setGameModels(JSON.parse(fs.readFileSync(file, 'utf8')))
  return true
}

// Use these models (the parsed file); null goes back to the built-in shapes
function setGameModels (models) {
  data = models
  geometries = new Map()
  if (models && models.entities && Object.keys(models.entities).length > 100 && (models.format ?? 1) < FORMAT) {
    console.warn('prismarine-viewer: the models file is of an older format: write it again (npm run shots -- models) for players\' models, armour and held items')
  }
}

// The whole file as it is used now, or null
function gameData () {
  return data
}

// The entry of the file for a key, or undefined
function gameEntity (key) {
  return data ? data.entities[key] : undefined
}

function hasGameModel (key) {
  return !!(data && data.entities[key] && data.entities[key].layers.length > 0)
}

// The size of the box of the entity under a key ([x, y, z] in blocks, as it faces south), or undefined
function gameModelBox (key) {
  return data && data.entities[key] ? data.entities[key].box : undefined
}

// How far off, in blocks, the game still draws the entity under a key at a view scale of 1
// (Entity.shouldRenderAtSqrDistance as the game itself answered it); undefined when the file does not say
function gameModelFar (key) {
  return data && data.entities[key] ? data.entities[key].far : undefined
}

// The names of a type's variants in the file (`type#name`), in the registry's order (alphabetical, which
// is the order the server numbers a data pack registry's members in)
// The file's entries for a type that are looks of all its variants, not variants of their own
const NOT_VARIANTS = new Set(['baby', 'body', 'saddled', 'tame'])

function variantNames (type) {
  if (!data) return []
  if (!data.variantNames) data.variantNames = {}
  if (!data.variantNames[type]) {
    data.variantNames[type] = Object.keys(data.entities).filter(key => key.startsWith(type + '#') && key.indexOf('#', type.length + 1) === -1)
      .map(key => key.slice(type.length + 1)).filter(name => !NOT_VARIANTS.has(name)).sort()
  }
  return data.variantNames[type]
}

// 'minecraft:textures/block/stone.png' -> 'textures/<version>/blocks/stone.png' (the asset folders of
// the viewer name blocks and items in the plural)
// (a player's skin is a path or an address already)
function texturePath (version, texture) {
  if (/^(https?:|data:|textures\/)/.test(texture)) return texture
  const path = texture.replace(/^minecraft:textures\//, '').replace(/^block\//, 'blocks/').replace(/^item\//, 'items/')
  return `textures/${version}/${path}`
}

// The picture for a texture, the same object for every material that uses it. (A copy of the shared
// cache's texture: that one is flipped or not by whoever loaded it first.)
let pending = 0

// How many pictures are still loading (a frame taken meanwhile would miss what they cover)
function texturesPending () {
  return pending
}

// `made`, if given, is { key, from: (done) => void }: a picture that is worked out rather than loaded.
function withTexture (path, cb, made) {
  if (made) path = made.key
  if (textures.has(path)) {
    const entry = textures.get(path)
    if (entry.texture) cb(entry.texture)
    else entry.waiting.push(cb)
    return
  }
  const entry = { texture: null, waiting: [cb] }
  textures.set(path, entry)
  pending++
  // (a picture that cannot be found never arrives: stop waiting for it after a second)
  const giveUp = setTimeout(() => { if (!entry.texture && !entry.gaveUp) { entry.gaveUp = true; pending-- } }, 1000)
  const load = made ? made.from : (done) => loadTexture(path, done)
  load(loaded => {
    clearTimeout(giveUp)
    if (!entry.gaveUp) pending--
    const texture = loaded.isDataTexture ? loaded : new THREE.Texture(loaded.image)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.flipY = false
    texture.wrapS = THREE.ClampToEdgeWrapping
    texture.wrapT = THREE.ClampToEdgeWrapping
    // An animated block's or item's picture is its frames one under the other: the first of them
    const { width, height } = texture.image
    if (/\/(blocks?|items?)\//.test(path) && height > width && height % width === 0) texture.repeat.y = width / height
    texture.needsUpdate = true
    entry.texture = texture
    for (const waiting of entry.waiting) waiting(texture)
    entry.waiting = null
  })
}

// The glint of enchanted things (RenderTypes armorEntityGlint, entityGlint, glint, glintTranslucent): the glint
// picture added over what it lies on (BlendFunction.GLINT: source colour, one), where that already is (depth
// equal, not written), both sides, unlit, at the glint's strength (glintStrength, 0.75 by default: GlintAlpha),
// its picture moved by TextureTransform.setupGlintTexturing at the render type's scale. The pictures of one
// scale share a texture, whose matrix animateGlint turns.
const GLINTS = {
  armor_entity_glint: { picture: 'misc/enchanted_glint_armor.png', scale: 0.16 },
  entity_glint: { picture: 'misc/enchanted_glint_item.png', scale: 0.5 },
  glint: { picture: 'misc/enchanted_glint_item.png', scale: 8 },
  glint_translucent: { picture: 'misc/enchanted_glint_item.png', scale: 8 }
}
const GLINT_STRENGTH = 0.75
const glintTextures = new Map() // key -> { texture, scale }

function glintMaterial (version, renderType, owned) {
  const { picture, scale } = GLINTS[renderType]
  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcColorFactor,
    blendDst: THREE.OneFactor,
    depthFunc: THREE.EqualDepth,
    depthWrite: false,
    side: THREE.DoubleSide,
    alphaTest: 0.1,
    fog: false
  })
  material.color.setScalar(GLINT_STRENGTH)
  Object.assign(material.userData, { bright: true, glint: true, tint: [1, 1, 1] })
  material.visible = false
  const key = `glint:${version}:${picture}:${scale}`
  withTexture(key, (map) => {
    if (!glintTextures.has(key)) {
      // (blurred and repeating: the picture's .mcmeta has blur, and the glint runs over and over it)
      map.magFilter = THREE.LinearFilter
      map.minFilter = THREE.LinearFilter
      map.wrapS = THREE.RepeatWrapping
      map.wrapT = THREE.RepeatWrapping
      map.matrixAutoUpdate = false
      map.needsUpdate = true
      glintTextures.set(key, { texture: map, scale })
      setGlint(glintTextures.get(key), glintMillis)
    }
    material.map = map
    material.visible = !material.userData.hidden
    material.needsUpdate = true
  }, { key, from: (done) => loadTexture(`textures/${version}/${picture}`, done) })
  owned.push(material)
  return material
}

// The glint's time (TextureTransform.setupGlintTexturing: the milliseconds the game has run, times the glint
// speed option and 8), as it was last turned to
let glintMillis = 0

function setGlint ({ texture, scale }, millis) {
  const across = (millis % 110000) / 110000
  const down = (millis % 30000) / 30000
  const angle = Math.PI / 18
  // translation(-across, down) . rotateZ(10 degrees) . scale
  texture.matrix.set(
    scale * Math.cos(angle), -scale * Math.sin(angle), -across,
    scale * Math.sin(angle), scale * Math.cos(angle), down,
    0, 0, 1
  )
}

// Move every glint to a moment: `millis` as setupGlintTexturing has it (0 holds it where a still picture has it)
function animateGlint (millis) {
  glintMillis = Math.floor(millis)
  for (const glint of glintTextures.values()) setGlint(glint, glintMillis)
}

// The material of a layer: its render type decides whether it is cut out, blended or glows
// (net.minecraft.client.renderer.rendertype.RenderTypes), `cull` whether back faces are drawn
// (`overlay`: it reddens when its entity is hurt)
function layerMaterial (version, renderType, cull, texture, tint, owned, overlay = false) {
  if (GLINTS[renderType]) return glintMaterial(version, renderType, owned)
  const bright = /^eyes|emissive/.test(renderType)
  const blended = /translucent|^eyes|banner_pattern/.test(renderType)
  const options = {
    transparent: blended,
    alphaTest: /solid/.test(renderType) ? 0 : 0.1,
    side: cull ? THREE.FrontSide : THREE.DoubleSide
  }
  const material = bright ? new THREE.MeshBasicMaterial(options) : new THREE.MeshLambertMaterial(options)
  if (PER_FACE_LIGHTING.test(renderType)) material.defines = { MC_PER_FACE: '' }
  if (/^eyes/.test(renderType)) {
    // (RenderPipelines.EYES: blended by the picture's alpha as anything translucent is, not added)
    material.depthWrite = false
  }
  if (/z_offset/.test(renderType)) {
    // (LayeringTransform.VIEW_OFFSET_Z_LAYERING: drawn a little towards the camera, over the wall it hangs on)
    material.polygonOffset = true
    material.polygonOffsetFactor = -1
    material.polygonOffsetUnits = -10
  }
  // What light there is where the entity stands multiplies this (Entities.setLight)
  const rgb = tint === undefined ? [1, 1, 1] : [(tint >> 16 & 255) / 255, (tint >> 8 & 255) / 255, (tint & 255) / 255]
  material.userData.tint = rgb
  material.userData.bright = bright
  material.userData.reddens = overlay && !bright
  material.color.setRGB(rgb[0], rgb[1], rgb[2])
  if (tint !== undefined && blended) material.opacity = (tint >>> 24) / 255
  material.visible = false
  const made = typeof texture === 'object' ? texture : undefined
  withTexture(made ? made.key : texturePath(version, texture), map => {
    material.map = map
    // (unless its entity hides it meanwhile: entities.js showInvisible)
    material.visible = !material.userData.hidden
    material.needsUpdate = true
  }, made)
  owned.push(material)
  return material
}

// A player head's layers in a skin (a path or an address; none: as they are)
function wearingSkin (layers, skin) {
  if (!skin) return layers
  return layers.map((layer) => /\/entity\/player\/[a-z]+\/[a-z_]+\.png$/.test(typeof layer.tex === 'string' ? layer.tex : '') ? { ...layer, tex: skinPicture(skin) } : layer)
}

// A player's skin as a picture to wear: the server's, made whole as the game does (skin.js)
function skinPicture (path) {
  return { key: 'skin:' + path, from: done => loadTexture(path, loaded => done(prepareSkin(loaded))) }
}

// A trim's picture: the pattern's, whose eight greys stand for the colours of a palette
// (assets/minecraft/atlases/armor_trims.json: paletted_permutations, keyed by trim_palette.png)
function trimPicture (version, layerType, pattern, palette) {
  const folder = `textures/${version}/trims`
  return {
    key: `trim:${version}:${layerType}:${pattern}:${palette}`,
    from: done => loadPixels(`${folder}/entity/${layerType}/${pattern}.png`, picture => {
      loadPixels(`${folder}/color_palettes/trim_palette.png`, from => loadPixels(`${folder}/color_palettes/${palette}.png`, to => {
        done(new THREE.DataTexture(swapPalette(picture.data, from.data, to.data), picture.width, picture.height, THREE.RGBAFormat))
      }))
    })
  }
}

// RGBA with each colour of one palette turned into the colour at its place in another, alpha kept
// (PalettedPermutations.createPaletteMapping: what is not in the palette stays as it is)
function swapPalette (pixels, from, to) {
  const swaps = new Map()
  for (let at = 0; at < from.length; at += 4) if (from[at + 3] !== 0) swaps.set(from[at] << 16 | from[at + 1] << 8 | from[at + 2], at)
  const out = new Uint8Array(pixels)
  for (let at = 0; at < out.length; at += 4) {
    if (out[at + 3] === 0) continue
    const place = swaps.get(out[at] << 16 | out[at + 1] << 8 | out[at + 2])
    if (place === undefined) continue
    out.set([to[place], to[place + 1], to[place + 2], Math.round(out[at + 3] * to[place + 3] / 255)], at)
  }
  return out
}

// The triangles of some cubes of the file's table: { position, normal, uv } in blocks
function cubesGeometry (indices) {
  const key = indices.join(',')
  if (geometries.has(key)) return geometries.get(key)
  const position = []
  const normal = []
  const uv = []
  for (const index of indices) {
    const polygons = data.cubes[index]
    for (let at = 0; at < polygons.length; at += 23) {
      for (const corner of [0, 1, 2, 0, 2, 3]) {
        const v = at + 3 + corner * 5
        position.push(polygons[v] / 16, polygons[v + 1] / 16, polygons[v + 2] / 16)
        uv.push(polygons[v + 3], polygons[v + 4])
        normal.push(polygons[at], polygons[at + 1], polygons[at + 2])
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometries.set(key, geometry)
  return geometry
}

// Loose quads (48 numbers each: x y z u v nx ny nz r g b a for four corners) as one geometry
function quadsGeometry (quads) {
  const position = []
  const normal = []
  const uv = []
  const color = []
  for (let at = 0; at < quads.length; at += 48) {
    for (const corner of [0, 1, 2, 0, 2, 3]) {
      const v = at + corner * 12
      position.push(quads[v], quads[v + 1], quads[v + 2])
      uv.push(quads[v + 3], quads[v + 4])
      normal.push(quads[v + 5], quads[v + 6], quads[v + 7])
      color.push(quads[v + 8], quads[v + 9], quads[v + 10], quads[v + 11])
    }
  }
  // (an experience orb is drawn half see-through by its vertices' alpha; most quads have none)
  const alpha = color.some((value, i) => i % 4 === 3 && value < 1)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(alpha ? color : color.filter((_, i) => i % 4 !== 3), alpha ? 4 : 3))
  return geometry
}

// A part and what hangs from it. `model` collects the parts by name and those that move.
function buildPart (part, material, model) {
  const group = new THREE.Group()
  group.name = part.n
  const [x, y, z, xRot, yRot, zRot] = part.p
  group.position.set(x / 16, y / 16, z / 16)
  group.rotation.set(xRot, yRot, zRot, 'ZYX')
  if (part.s) group.scale.set(part.s[0], part.s[1], part.s[2])
  if (part.h) group.visible = false
  if (part.c && !part.sd) group.add(new THREE.Mesh(cubesGeometry(part.c), material))
  for (const child of part.k ?? []) group.add(buildPart(child, material, model))
  if (!model.parts[part.n]) model.parts[part.n] = []
  model.parts[part.n].push(group)
  if (part.ly || part.lp || part.w || part.a || part.b || part.r || part.st) {
    model.moving.push({ group, rest: [xRot, yRot, zRot], place: [x, y, z], lookYaw: part.ly, lookPitch: part.lp, walk: part.w, attack: part.a, sway: part.b, ride: part.r, sit: part.st })
  }
  return group
}

// A group that stands under a pose matrix of the file (16 numbers, column-major)
function posedGroup (matrix) {
  const posed = new THREE.Group()
  posed.matrixAutoUpdate = false
  posed.matrix.fromArray(matrix)
  return posed
}

// The layers of a file entry as one object, drawn in the entry's own space. `poses`, if given, are used
// in place of the layers' own pose matrices (an item's layers under another display).
function buildLayers (layers, version, model, owned, ownedGeometries, poses) {
  const root = new THREE.Group()
  layers.forEach((layer, index) => {
    if (SKIPPED_RENDER_TYPES.test(layer.rt)) return
    const pose = poses ? poses[index] : layer.m
    if (layer.root) {
      if (!layer.tex || layer.tex === 'null') return
      const material = layerMaterial(version, layer.rt, layer.cull, layer.tex, layer.tint, owned, layer.ov)
      material.userData.layer = index
      material.userData.shownInvisible = !!layer.iv
      const posed = posedGroup(pose)
      if (model.posed) model.posed.push(posed)
      posed.add(buildPart(layer.root, material, model))
      if (layer.atlasRect) inAtlas(posed, layer.atlasRect, ownedGeometries)
      root.add(posed)
    } else {
      const parent = pose ? posedGroup(pose) : root
      if (pose) root.add(parent)
      for (const [texture, quads] of Object.entries(layer.quads)) {
        const material = layerMaterial(version, layer.rt, layer.cull, texture, undefined, owned, layer.ov)
        // (the glint's shader takes no colour from the vertices)
        if (!material.userData.glint) material.vertexColors = true
        material.userData.layer = index
        material.userData.shownInvisible = !!layer.iv
        const geometry = quadsGeometry(quads)
        ownedGeometries.push(geometry)
        parent.add(new THREE.Mesh(geometry, material))
      }
    }
  })
  return root
}

// What the file has of an item (or of an item in some state: 'bow@13', 'crossbow#arrow'): { layers } or
// { flat, ground, sprites }, with what other displays make of it (`fixed`: in a frame, `hand` and
// `lefthand`: held, seen from outside, `head`: worn on it): the poses of its layers there, or, where
// the game shows another model, that model the same way; undefined when it has nothing
function gameItem (name) {
  return data && data.items ? data.items[name] : undefined
}

// An item under a display: { layers, poses? } for a model, { flat, pose, sprites? } for a sprite
// ([[texture, tint?], ...]: the pictures that lie on each other); undefined when the file does not say.
// 'given' is the ground's display for an item that does not lie there (a fox has it in its mouth).
function gameItemDisplay (name, display) {
  const item = gameItem(name)
  if (!item) return undefined
  const shown = display === 'ground' || display === 'given' ? item : item[display]
  if (!shown) return undefined
  if (!(shown instanceof Array)) return shown.flat ? { flat: true, pose: shown.ground, sprites: shown.sprites } : { layers: shown.layers }
  return item.flat ? { flat: true, pose: shown[0], sprites: item.sprites } : { layers: item.layers, poses: shown }
}

/**
 * An item's model under a display ('ground', 'fixed', 'hand', ...) as the game's item renderer poses it,
 * for an item the file has the model of (not a sprite: see gameItemPose for those); else null.
 */
// Move the UVs of a group's meshes into a place in an atlas ([u0, v0, u1, v1]), each geometry its own
function inAtlas (group, [u0, v0, u1, v1], ownedGeometries) {
  group.traverse((part) => {
    if (!part.isMesh) return
    part.geometry = part.geometry.clone()
    ownedGeometries.push(part.geometry)
    const uv = part.geometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0))
  })
}

// The glint over an item's own model (ItemFeatureRenderer: each quad again in the glint's render type, over the
// place its picture has in the atlas; a special model, a shield's, again in entityGlint over its own UVs), as
// layers to draw after its own, under the same poses
function glintLayers (layers) {
  const atlas = data?.atlas ?? {}
  const firstModel = layers.findIndex((layer) => layer.root)
  return layers.map((layer, index) => {
    // (a model drawn from a sprite, a shield's, has its glint over the sprite's place in its atlas; once,
    // over its base, not again over each pattern laid on it: ShieldSpecialRenderer)
    if (layer.root) return index === firstModel ? { ...layer, rt: 'entity_glint', tint: undefined, atlasRect: atlas[layer.tex] } : null
    if (!layer.quads) return null
    const quads = {}
    for (const [texture, list] of Object.entries(layer.quads)) {
      const rect = atlas[texture]
      if (!rect) continue
      const [u0, v0, u1, v1] = rect
      const moved = list.slice()
      for (let at = 0; at < moved.length; at += 12) {
        moved[at + 3] = u0 + list[at + 3] * (u1 - u0)
        moved[at + 4] = v0 + list[at + 4] * (v1 - v0)
      }
      quads[texture] = moved
    }
    return Object.keys(quads).length > 0 ? { ...layer, rt: /translucent/.test(layer.rt) ? 'glint_translucent' : 'glint', quads } : null
  })
}

// `glint`: whether it glints (glintLayers); `patterned`: how it looks besides its kind (wearing.js lookOf):
// { patterns, base } of a banner or a shield (patternLayers), { profile } of a player's head (headSkin)
function gameItemMesh (name, display, version, glint = false, patterned) {
  const shown = gameItemDisplay(name, display)
  if (!shown || !shown.layers) return null
  const owned = []
  const ownedGeometries = []
  const { layers: own, from } = patterned?.patterns ? patternLayers(shown.layers, patterned.patterns, patterned.base) : { layers: patterned?.profile ? wearingSkin(shown.layers, headSkin(patterned.profile, version)) : shown.layers, from: shown.layers.map((_, index) => index) }
  const ownPoses = shown.poses && from.map((index) => shown.poses[index])
  const shine = glint ? glintLayers(own) : []
  // (each glint after the layers, under the pose of the layer it lies on)
  const layers = [...own, ...shine.filter(Boolean)]
  const poses = ownPoses ? [...ownPoses, ...shine.map((layer, index) => layer && ownPoses[index]).filter((pose, index) => shine[index])] : undefined
  const mesh = buildLayers(layers, version, { parts: {}, moving: [] }, owned, ownedGeometries, poses)
  mesh.dispose = () => {
    for (const material of owned) material.dispose()
    for (const geometry of ownedGeometries) geometry.dispose()
  }
  return mesh
}

// The pose of a sprite item under a display, for a sprite built around its own middle one block across:
// the game's model has it from 0 to 1, so half a block is put back first. Undefined when the file has
// no such item.
function gameItemPose (name, display) {
  const shown = gameItemDisplay(name, display)
  if (!shown || !shown.flat || !shown.pose) return undefined
  return new THREE.Matrix4().fromArray(shown.pose).multiply(new THREE.Matrix4().makeTranslation(0.5, 0.5, 0.5))
}

/**
 * The entity the file has under `key` (an entity type, or `type#variant`), standing at the origin and
 * facing the way the viewer's entities face at a yaw of 0; null when the file has none.
 * `mesh.gameModel` holds its parts by name and `poseGameModel` moves them.
 * For a player: `skin` is the picture of the skin they wear, `cape` of their cape (a path or an address).
 */
function gameEntityMesh (key, version, { skin, cape } = {}) {
  if (!hasGameModel(key)) return null
  const entry = data.entities[key]
  // (avatar: a player, or a mannequin, which is one that stands still)
  const model = { key, parts: {}, moving: [], posed: [], headYaw: 0, headPitch: 0, walkPos: 0, walkSpeed: 0, attackTime: 0, age: REST_AGE, avatar: entry.renderer === 'AvatarRenderer' }
  const owned = []
  const ownedGeometries = []
  const mesh = new THREE.Group()
  // The file's poses are for an entity with a yaw of 0, which the game draws turned half round
  // (LivingEntityRenderer.setupRotations: 180 degrees less the body's yaw); the viewer turns an entity
  // by pi less the game's yaw, so half a turn is taken back here.
  // (armour is not part of who wears it: wearing.js puts on what the entity has on; nor a saddle: saddle())
  let layers = entry.layers.filter(layer => !/^armor/.test(layer.rt) && !isSaddleLayer(layer) && !bodyLayerType(layer))
  if (skin) layers = layers.map((layer, index) => index === 0 ? { ...layer, tex: skinPicture(skin) } : layer)
  if (cape && entry.cape) layers = [...layers, { ...entry.cape, tex: cape }]
  const turned = buildLayers(layers, version, model, owned, ownedGeometries)
  // What these renderers draw is turned to the camera (they pose it by the camera's orientation, which
  // was none when the file was written): faceGameModel turns them each frame instead.
  model.facesCamera = CAMERA_FACING_RENDERERS.has(entry.renderer)
  if (!model.facesCamera) {
    turned.rotation.y = Math.PI
    mesh.add(turned)
  } else {
    // (turned about where the renderer has lifted it to before it turns it: the file has the lift in it)
    const lift = CAMERA_FACING_RENDERERS.get(entry.renderer)
    model.facing = new THREE.Group()
    model.facing.position.y = lift
    turned.position.y = -lift
    model.facing.add(turned)
    mesh.add(model.facing)
  }
  mesh.gameModel = model
  if (cape && entry.cape) model.cape = { posed: model.posed[model.posed.length - 1], rest: new THREE.Matrix4().fromArray(entry.cape.m) }
  mesh.dispose = () => {
    for (const material of owned) material.dispose()
    for (const geometry of ownedGeometries) geometry.dispose()
  }
  return mesh
}

// A layer of an animal's saddle (SimpleEquipmentLayer: the saddle's picture for that kind of wearer)
function isSaddleLayer (layer) {
  return /\/equipment\/[a-z_]*saddle\//.test(layer.tex ?? '')
}

// Put a saddle on an entity's mesh, or take it off: its layers from the file's saddled entry of the type
// (`<type>#saddled`), built into the mesh beside its own and posed with them
function saddle (mesh, type, saddled, version) {
  const model = mesh.gameModel
  if (!model || !!model.saddle === saddled) return
  if (!saddled) {
    model.saddle.parent?.remove(model.saddle)
    for (const material of model.saddleOwned) material.dispose()
    for (const geometry of model.saddleGeometries) geometry.dispose()
    model.moving = model.moving.filter((part) => !part.saddle)
    delete model.saddle
    return
  }
  const entry = data?.entities[`${type}#saddled`]
  const layers = entry?.layers.filter(isSaddleLayer) ?? []
  if (layers.length === 0) return
  model.saddleOwned = []
  model.saddleGeometries = []
  const before = model.moving.length
  model.saddle = buildLayers(layers, version, model, model.saddleOwned, model.saddleGeometries)
  for (const part of model.moving.slice(before)) part.saddle = true
  model.saddle.traverse((object) => { if (object.isMesh) object.renderOrder = 1 })
  model.saddle.rotation.y = Math.PI
  mesh.add(model.saddle)
}

// The kind of wearer a layer of body equipment is for ('horse_body', 'wolf_body', 'llama_body',
// 'happy_ghast_body'), or undefined for any other layer
function bodyLayerType (layer) {
  return /\/equipment\/([a-z_]*_body)\//.exec(layer.tex ?? '')?.[1]
}

// Put what an animal wears on its body on its mesh (horse or wolf armour, a carpet, a harness), or take it
// off: `shown` as WorldView shows an item (its name, or { name, dye }) or null. The shape is the file's for
// `<type>#body`, the pictures the item's equipment asset's for that kind of wearer, dyed where a picture takes
// dye (the item's own, else the picture's default: SimpleEquipmentLayer, EquipmentLayerRenderer).
function wearOnBody (mesh, type, shown, version) {
  const model = mesh.gameModel
  // (a plain item comes as its name alone)
  const item = typeof shown === 'string' ? { name: shown } : shown
  const key = item?.name ? JSON.stringify([item.name, item.dye]) : null
  if (!model || model.bodyKey === key) return
  if (model.body) {
    const worn = new Set()
    model.body.traverse((object) => worn.add(object))
    model.body.parent?.remove(model.body)
    for (const material of model.bodyOwned) material.dispose()
    for (const geometry of model.bodyGeometries) geometry.dispose()
    model.moving = model.moving.filter((part) => !part.body)
    for (const name of Object.keys(model.parts)) model.parts[name] = model.parts[name].filter((group) => !worn.has(group))
    delete model.body
  }
  model.bodyKey = key
  const asset = key && data?.equippable?.[item.name]?.[0] === 'body' ? data.equippable[item.name][1] : undefined
  const shape = data?.entities[`${type}#body`]?.layers.find(bodyLayerType)
  wornScales(model, type, !!(asset && shape))
  if (!asset || !shape) return
  const pictures = data.equipment?.[asset]?.[bodyLayerType(shape)] ?? []
  const layers = pictures.map((picture) => ({ ...shape, tex: picture.tex, tint: picture.dye === undefined ? undefined : ((item.dye ?? picture.dye) | 0xff000000) }))
  if (layers.length === 0) return
  model.bodyOwned = []
  model.bodyGeometries = []
  const before = model.moving.length
  model.body = buildLayers(layers, version, model, model.bodyOwned, model.bodyGeometries)
  for (const part of model.moving.slice(before)) part.body = true
  // (drawn after the wearer, as the game submits layers after the body: on a face they share, it shows)
  model.body.traverse((object) => { if (object.isMesh) object.renderOrder = 1 })
  model.body.rotation.y = Math.PI
  mesh.add(model.body)
}

// Scale the wearer's own parts as its model does with something on its body (HappyGhastModel shrinks the body
// to 0.9375 under a harness), or back as they are without: as the file's <type>#body entry has them
function wornScales (model, type, wearing) {
  if (!data?.entities[`${type}#body`]) return
  const scales = (entry) => {
    const found = new Map()
    const walk = (part) => {
      if (!found.has(part.n)) found.set(part.n, part.s ?? [1, 1, 1])
      for (const child of part.k ?? []) walk(child)
    }
    const base = entry?.layers.find((layer) => layer.root && !bodyLayerType(layer))
    if (base) walk(base.root)
    return found
  }
  const plain = scales(data?.entities[type])
  const worn = scales(data?.entities[`${type}#body`])
  for (const [name, scale] of worn) {
    const without = plain.get(name)
    if (!without || scale.every((value, axis) => value === without[axis])) continue
    const [x, y, z] = wearing ? scale : without
    for (const group of model.parts[name] ?? []) group.scale.set(x, y, z)
  }
}

// The game's renderers of flat things that always face the viewer (thrown items, experience orbs), and how high
// each lifts what it draws before turning it to the camera (ExperienceOrbRenderer: translate(0, 0.1, 0))
const CAMERA_FACING_RENDERERS = new Map([['ThrownItemRenderer', 0], ['ExperienceOrbRenderer', 0.1], ['DragonFireballRenderer', 0]])

// Turn a camera-facing game model to a camera (a no-op for any other)
function faceGameModel (mesh, camera) {
  if (mesh.gameModel.facesCamera) mesh.gameModel.facing.quaternion.copy(camera.quaternion)
}

// The age, in ticks, the file's poses are of (ModelDumper's REST_AGE), and of everything in a still picture
const REST_AGE = 1

// Turn the head, swing the limbs and sway the arms of a game model. yaw and pitch are the game's (radians:
// the head's yaw less the body's, and pitch positive looking down); walkPos, walkSpeed, attackTime and age
// are its render state's walkAnimationPos, walkAnimationSpeed, attackTime and ageInTicks. For a player any
// of humanoid.js's state besides. What is not given stays as it was.
function poseGameModel (mesh, state = {}) {
  const model = mesh.gameModel
  for (const [key, value] of Object.entries(state)) if (value !== undefined) model[key] = value
  if (model.avatar) return poseAvatar(mesh)
  const phase = ((model.walkPos % WALK_CYCLE) + WALK_CYCLE) % WALK_CYCLE / WALK_CYCLE
  const [swayX, swayZ] = armSway(model.age).map((now, axis) => now - armSway(REST_AGE)[axis])
  for (const part of model.moving) {
    const rotation = [part.rest[0], part.rest[1], part.rest[2]]
    for (let axis = 0; axis < 3; axis++) {
      if (part.lookYaw) rotation[axis] += part.lookYaw[axis] * model.headYaw
      if (part.lookPitch) rotation[axis] += part.lookPitch[axis] * model.headPitch
      if (part.walk && model.walkSpeed > 0) {
        const at = phase * part.walk.length
        const from = Math.floor(at) % part.walk.length
        const to = (from + 1) % part.walk.length
        const mix = at - Math.floor(at)
        rotation[axis] += (part.walk[from][axis] * (1 - mix) + part.walk[to][axis] * mix) * Math.min(1, model.walkSpeed)
      }
    }
    if (part.sway) {
      rotation[0] += part.sway * swayX
      rotation[2] += part.sway * swayZ
    }
    // (HumanoidModel's pose for one riding: its legs forward and its arms a little raised; a pet's, told to sit)
    if (part.ride || part.sit) {
      const riding = model.riding && part.ride ? part.ride : [0, 0, 0, 0, 0, 0]
      const sitting = model.sitting && part.sit ? part.sit : [0, 0, 0, 0, 0, 0]
      for (let axis = 0; axis < 3; axis++) rotation[axis] += riding[3 + axis] + sitting[3 + axis]
      if (!part.attack) part.group.position.set((part.place[0] + riding[0] + sitting[0]) / 16, (part.place[1] + riding[1] + sitting[1]) / 16, (part.place[2] + riding[2] + sitting[2]) / 16)
    }
    if (part.attack) {
      // (a swing ends where it started: past the last of its moments is none at all)
      // (through the moments the file has, a cubic through four of them: the swing's curves bend between them)
      const count = part.attack.length
      const at = Math.min(1, Math.max(0, model.attackTime)) * count
      const from = Math.min(count - 1, Math.floor(at))
      const w = at - from
      const add = (index) => {
        const sample = (k) => k <= 0 || k >= count ? 0 : (part.attack[k] ? part.attack[k][index] : 0)
        const p1 = sample(from)
        const p2 = sample(from + 1)
        // (beyond the ends, the line through the last two)
        const p0 = from - 1 < 0 ? 2 * p1 - p2 : sample(from - 1)
        const p3 = from + 2 > count ? 2 * p2 - p1 : sample(from + 2)
        return 0.5 * (2 * p1 + (p2 - p0) * w + (2 * p0 - 5 * p1 + 4 * p2 - p3) * w * w + (3 * p1 - p0 - 3 * p2 + p3) * w * w * w)
      }
      part.group.position.set((part.place[0] + add(0)) / 16, (part.place[1] + add(1)) / 16, (part.place[2] + add(2)) / 16)
      for (let axis = 0; axis < 3; axis++) rotation[axis] += add(3 + axis)
    }
    part.group.rotation.set(rotation[0], rotation[1], rotation[2], 'ZYX')
  }
}

// A player's model: every part of a name (the body's, its armour's, the hands that hold things) stands as
// HumanoidModel.setupAnim stands it
function poseAvatar (mesh) {
  const model = mesh.gameModel
  for (const [name, at] of Object.entries(humanoidPose(model))) {
    for (const group of model.parts[name] ?? []) {
      group.position.set((at.x + (group.userData.shift ?? 0)) / 16, at.y / 16, at.z / 16)
      group.rotation.set(at.xRot, at.yRot, at.zRot, 'ZYX')
    }
  }
  // ElytraModel.setupAnim, at ElytraAnimationState's targets: gliding (spread, by how steeply it comes down:
  // glideRatio), sneaking, standing
  const ratio = model.glideRatio ?? 1
  const [xRot, yRot, zRot, y] = model.fallFlying
    ? [0.2617994 + ratio * (0.34906584 - 0.2617994), 0, -0.2617994 + ratio * (-Math.PI / 2 + 0.2617994), 0]
    : model.crouching ? [Math.PI * 2 / 9, 0.08726646, -Math.PI / 4, 3] : [Math.PI / 12, 0, -Math.PI / 12, 0]
  for (const [name, side] of [['left_wing', 1], ['right_wing', -1]]) {
    for (const group of model.parts[name] ?? []) {
      group.position.y = y / 16
      group.rotation.set(xRot, side * yRot, side * zRot, 'ZYX')
    }
  }
  // AvatarRenderer.getRenderOffset: someone sneaking is drawn an eighth of a block lower
  mesh.children[0].position.y = model.crouching ? -0.125 : 0
}

// CapeLayer: a cape hangs a little lower and further out over a chestplate, and not at all under wings
function hangCape (mesh, over) {
  const cape = mesh.gameModel.cape
  if (!cape) return
  cape.posed.visible = over !== 'wings'
  cape.posed.matrix.copy(cape.rest)
  if (over === 'armour') cape.posed.matrix.multiply(new THREE.Matrix4().makeTranslation(0, -0.053125, 0.06875))
  cape.posed.matrixWorldNeedsUpdate = true
}

// PlayerCapeModel.setupAnim: the cape turned by how it flaps and leans (degrees; AvatarRenderer.extractCapeState),
// from the rest it was dumped at (all three none)
const capeTurn = (flap, lean, lean2) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4()
  .makeRotationY(-Math.PI)
  .multiply(new THREE.Matrix4().makeRotationX((6 + lean / 2 + flap) * Math.PI / 180))
  .multiply(new THREE.Matrix4().makeRotationZ(lean2 / 2 * Math.PI / 180))
  .multiply(new THREE.Matrix4().makeRotationY((180 - lean2 / 2) * Math.PI / 180)))
const CAPE_UNREST = capeTurn(0, 0, 0).invert()

function flapCape (mesh, { flap = 0, lean = 0, lean2 = 0 } = {}) {
  for (const group of mesh.gameModel?.parts.cape ?? []) {
    if (!group.userData.rest) group.userData.rest = group.quaternion.clone()
    group.quaternion.copy(group.userData.rest).multiply(CAPE_UNREST).multiply(capeTurn(flap, lean, lean2))
  }
}

// The second layer of a skin, by the bit of the player's settings that shows each part of it
// (net.minecraft.world.entity.player.PlayerModelPart)
const SKIN_PARTS = { cape: 1, jacket: 2, left_sleeve: 4, right_sleeve: 8, left_pants: 16, right_pants: 32, hat: 64 }

function showSkinParts (mesh, mask) {
  for (const [name, bit] of Object.entries(SKIN_PARTS)) {
    for (const group of mesh.gameModel.parts[name] ?? []) group.visible = (mask & bit) !== 0
  }
}

// Set the rotation (the game's degrees about x, y, z, as an armour stand's pose gives them) of every
// part with a name
function rotateGameModelPart (mesh, name, degrees) {
  for (const group of mesh.gameModel.parts[name] ?? []) {
    group.rotation.set(degrees[0] * Math.PI / 180, degrees[1] * Math.PI / 180, degrees[2] * Math.PI / 180, 'ZYX')
  }
}

// `minecraft:chest[facing=north,type=single,waterlogged=false]`: a block state as the file names it
function blockStateKey (name, properties = {}) {
  const pairs = Object.keys(properties).sort().map(key => `${key}=${properties[key]}`)
  return `minecraft:${name}[${pairs.join(',')}]`
}

// The names of the blocks the file has block entity models for
function gameBlockNames () {
  if (!data) return NO_NAMES
  if (!data.blockNames) data.blockNames = new Set(Object.keys(data.blocks).map(key => key.slice('minecraft:'.length, key.indexOf('['))))
  return data.blockNames
}
const NO_NAMES = new Set()

function hasGameBlockModel (name, properties) {
  return !!(data && data.blocks[blockStateKey(name, properties)] !== undefined)
}

// What the game's block entity renderer draws for a block state, with the block's corner at the origin;
// null when the file has nothing for it
// The patterns on a banner (BannerRenderer.submitPatterns): each of the first 16 is the base pattern's layer
// again, in its own picture (Sheets.getBannerSprite), tinted by its dye (DyeColor.getTextureDiffuseColor).
// `blockData`: the banner's block entity NBT as it has been since 1.20.5 ({ patterns: [{ pattern: its id, or
// itself ({ asset_id }), color: a dye's name }] }).
function bannerPatternLayers (layers, blockData) {
  const patterns = bannerPatterns(plain(blockData))
  if (patterns.length === 0) return layers
  return patternLayers(layers, patterns.map(({ pattern, color }) => typeof pattern === 'string' ? { pattern, color } : { asset: pattern?.asset_id, color })).layers
}

// The picture of a banner pattern, by its id ('minecraft:stripe_top'), its number in the server's registry
// (whose order is that of the ids: the models file's, sorted), or its asset itself
function patternAsset ({ pattern, id, asset }) {
  if (asset !== undefined) return /^(minecraft:)?([a-z0-9_/.-]+)$/.exec(asset)?.[2]
  if (typeof id === 'number') {
    if (!data.patternOrder) data.patternOrder = Object.keys(data.bannerPatterns ?? {}).sort()
    return data.bannerPatterns?.[data.patternOrder[id]]
  }
  if (typeof pattern === 'string') return data.bannerPatterns?.[pattern.includes(':') ? pattern : `minecraft:${pattern}`]
  return undefined
}

/**
 * A banner's or a shield's layers with its patterns (BannerRenderer.submitPatterns: each of the first 16 the
 * base pattern's layer again, in its own picture, banner/ or shield/ as the base pattern's, tinted by its dye,
 * DyeColor.getTextureDiffuseColor), and the base pattern in the colour `base` where given (a shield's base
 * colour). Returns { layers, from }: `from[i]` the layer each came from (for its pose).
 */
function patternLayers (layers, patterns = [], base) {
  const at = layers.findIndex((layer) => /\/(banner|shield)\/base\.png$/.test(layer.tex ?? ''))
  const from = layers.map((_, index) => index)
  if (at < 0) return { layers, from }
  const folder = /\/(banner|shield)\/base\.png$/.exec(layers[at].tex)[1]
  const tint = (dye) => data.dyeColours?.[dye ?? 'white']
  const result = layers.slice()
  if (base !== undefined && tint(base) !== undefined) result[at] = { ...layers[at], tint: tint(base) | 0xff000000 }
  for (const layer of patterns.slice(0, 16)) {
    const asset = patternAsset(layer)
    if (!asset || tint(layer.color) === undefined) continue
    result.push({ ...layers[at], tex: `minecraft:textures/entity/${folder}/${asset}.png`, tint: tint(layer.color) | 0xff000000 })
    from.push(at)
  }
  return { layers: result, from }
}

// `blockData`: its block entity's NBT, where what it holds changes how it looks (a banner's patterns)
function gameBlockMesh (name, properties, version, blockData) {
  if (!data) return null
  const index = data.blocks[blockStateKey(name, properties)]
  if (index === undefined) return null
  const model = { key: name, parts: {}, moving: [], posed: [] }
  const owned = []
  const ownedGeometries = []
  let layers = /banner$/.test(name) && blockData ? bannerPatternLayers(data.blockModels[index], blockData) : data.blockModels[index]
  // (a player's head in the skin of its profile)
  if (/^player_(wall_)?head$/.test(name)) layers = wearingSkin(layers, headSkin(plain(blockData)?.profile, version))
  const mesh = buildLayers(layers, version, model, owned, ownedGeometries)
  mesh.gameModel = model
  mesh.dispose = () => {
    for (const material of owned) material.dispose()
    for (const geometry of ownedGeometries) geometry.dispose()
  }
  return mesh
}

module.exports = {
  gameData,
  gameEntity,
  gameModelFar,
  gameBlockNames,
  faceGameModel,
  gameItem,
  gameItemDisplay,
  gameItemMesh,
  gameItemPose,
  buildLayers,
  trimPicture,
  swapPalette,
  loadGameModels,
  setGameModels,
  hasGameModel,
  gameModelBox,
  variantNames,
  gameEntityMesh,
  poseGameModel,
  showSkinParts,
  hangCape,
  flapCape,
  rotateGameModelPart,
  wearingSkin,
  hasGameBlockModel,
  gameBlockMesh,
  blockStateKey,
  texturePath,
  saddle,
  wearOnBody,
  animateGlint,
  glintMaterial,
  withTexture,
  texturesPending,
  REST_AGE,
  WALK_CYCLE
}
