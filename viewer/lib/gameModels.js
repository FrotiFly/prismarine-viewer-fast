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
// and pitch) and the rotation a walk adds at eight phases of its cycle (`w`).
//
// Without the file (loadGameModels never called) nothing here is used and the viewer draws its older
// built-in shapes.
const THREE = require('three')
const { loadTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')

// A walk cycle in units of walk position: the limbs swing with cos(position * 0.6662)
// (HumanoidModel.setupAnim, QuadrupedModel.setupAnim)
const WALK_CYCLE = 2 * Math.PI / 0.6662

// Render types that are not surfaces of the entity: the boat's mask that keeps water out of it, effects
// drawn with shaders of their own
const SKIPPED_RENDER_TYPES = /^(water_mask|breeze_wind|beacon_beam|end_portal|end_gateway|energy_swirl)/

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
function variantNames (type) {
  if (!data) return []
  if (!data.variantNames) data.variantNames = {}
  if (!data.variantNames[type]) {
    data.variantNames[type] = Object.keys(data.entities).filter(key => key.startsWith(type + '#') && key.indexOf('#', type.length + 1) === -1)
      .map(key => key.slice(type.length + 1)).filter(name => name !== 'baby').sort()
  }
  return data.variantNames[type]
}

// 'minecraft:textures/block/stone.png' -> 'textures/<version>/blocks/stone.png' (the asset folders of
// the viewer name blocks and items in the plural)
function texturePath (version, texture) {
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

function withTexture (path, cb) {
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
  loadTexture(path, loaded => {
    clearTimeout(giveUp)
    if (!entry.gaveUp) pending--
    const texture = new THREE.Texture(loaded.image)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.flipY = false
    texture.wrapS = THREE.ClampToEdgeWrapping
    texture.wrapT = THREE.ClampToEdgeWrapping
    texture.needsUpdate = true
    entry.texture = texture
    for (const waiting of entry.waiting) waiting(texture)
    entry.waiting = null
  })
}

// The material of a layer: its render type decides whether it is cut out, blended or glows
// (net.minecraft.client.renderer.rendertype.RenderTypes), `cull` whether back faces are drawn
function layerMaterial (version, renderType, cull, texture, tint, owned) {
  const bright = /^eyes|emissive/.test(renderType)
  const blended = /translucent|^eyes|banner_pattern/.test(renderType)
  const options = {
    transparent: blended,
    alphaTest: /solid/.test(renderType) ? 0 : 0.1,
    side: cull ? THREE.FrontSide : THREE.DoubleSide
  }
  const material = bright ? new THREE.MeshBasicMaterial(options) : new THREE.MeshLambertMaterial(options)
  if (/^eyes/.test(renderType)) {
    material.blending = THREE.AdditiveBlending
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
  material.color.setRGB(rgb[0], rgb[1], rgb[2])
  if (tint !== undefined && blended) material.opacity = (tint >>> 24) / 255
  material.visible = false
  withTexture(texturePath(version, texture), map => {
    material.map = map
    material.visible = true
    material.needsUpdate = true
  })
  owned.push(material)
  return material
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
      color.push(quads[v + 8], quads[v + 9], quads[v + 10])
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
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
  if (part.ly || part.lp || part.w) model.moving.push({ group, rest: [xRot, yRot, zRot], lookYaw: part.ly, lookPitch: part.lp, walk: part.w })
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
      const material = layerMaterial(version, layer.rt, layer.cull, layer.tex, layer.tint, owned)
      const posed = posedGroup(pose)
      posed.add(buildPart(layer.root, material, model))
      root.add(posed)
    } else {
      const parent = pose ? posedGroup(pose) : root
      if (pose) root.add(parent)
      for (const [texture, quads] of Object.entries(layer.quads)) {
        const material = layerMaterial(version, layer.rt, layer.cull, texture, undefined, owned)
        material.vertexColors = true
        const geometry = quadsGeometry(quads)
        ownedGeometries.push(geometry)
        parent.add(new THREE.Mesh(geometry, material))
      }
    }
  })
  return root
}

// What the file has of an item: { layers } or { flat, ground }, with the poses of other displays
// (`fixed`: in a frame, `hand`: in a right hand seen from outside); undefined when it has nothing
function gameItem (name) {
  return data && data.items ? data.items[name] : undefined
}

/**
 * An item's model under a display ('ground', 'fixed' or 'hand') as the game's item renderer poses it,
 * for an item the file has the model of (not a sprite: see gameItemPose for those); else null.
 */
function gameItemMesh (name, display, version) {
  const item = gameItem(name)
  if (!item || !item.layers) return null
  const owned = []
  const ownedGeometries = []
  const mesh = buildLayers(item.layers, version, { parts: {}, moving: [] }, owned, ownedGeometries, display === 'ground' ? undefined : item[display])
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
  const item = gameItem(name)
  if (!item || !item.flat) return undefined
  const pose = display === 'ground' ? item.ground : item[display] && item[display][0]
  if (!pose) return undefined
  return new THREE.Matrix4().fromArray(pose).multiply(new THREE.Matrix4().makeTranslation(0.5, 0.5, 0.5))
}

// The layers of an entity entry that are armour (HumanoidArmorLayer's render type), each with the slot
// it covers, told by which parts it shows: { head, chest, legs, feet }
function armourLayers (key) {
  if (!data || !data.entities[key]) return {}
  const shown = (part, names = []) => {
    if (part.h) return names
    if (part.c) names.push(part.n)
    for (const child of part.k ?? []) shown(child, names)
    return names
  }
  const slots = {}
  for (const layer of data.entities[key].layers) {
    if (!/^armor/.test(layer.rt) || !layer.root) continue
    const parts = shown(layer.root)
    const slot = parts.includes('head') ? 'head' : parts.includes('right_arm') ? 'chest' : /leggings/.test(layer.tex) ? 'legs' : 'feet'
    if (!slots[slot]) slots[slot] = []
    slots[slot].push(layer)
  }
  return slots
}

// Put the armour of a slot, as another entry wears it, on a game model's mesh. As HumanoidArmorLayer
// does (the wearer's model copies its pose to the armour's), each armour part stands and moves as the
// wearer's part of the same name. Returns what was added (remove and dispose it to take it off), or null
// when the file has no such armour or the mesh no such parts.
function addArmour (mesh, key, slot, version) {
  const layers = armourLayers(key)[slot]
  const host = mesh.gameModel
  if (!layers || !host.parts.head || !host.parts.body) return null
  const worn = { parts: {}, moving: [] }
  const owned = []
  // (under the wearer's own pose, which is not the armour stand's for a wearer of another size)
  const wearerPose = mesh.children[0].children.find(child => !child.matrixAutoUpdate)
  const added = buildLayers(layers, version, worn, owned, [], wearerPose ? layers.map(() => wearerPose.matrix.toArray()) : undefined)
  for (const [name, groups] of Object.entries(worn.parts)) {
    const like = host.parts[name] && host.parts[name][0]
    if (!like || name === 'root') continue
    const moves = host.moving.find(part => part.group === like)
    for (const group of groups) {
      group.position.copy(like.position)
      group.rotation.copy(like.rotation)
      group.scale.copy(like.scale)
      host.parts[name].push(group)
      if (moves) host.moving.push({ ...moves, group })
    }
  }
  added.dispose = () => {
    for (const material of owned) material.dispose()
    for (const groups of Object.values(worn.parts)) {
      for (const group of groups) {
        for (const list of Object.values(host.parts)) if (list.includes(group)) list.splice(list.indexOf(group), 1)
        const at = host.moving.findIndex(part => part.group === group)
        if (at >= 0) host.moving.splice(at, 1)
      }
    }
  }
  mesh.children[0].add(added)
  return added
}

/**
 * The entity the file has under `key` (an entity type, or `type#variant`), standing at the origin and
 * facing the way the viewer's entities face at a yaw of 0; null when the file has none.
 * `mesh.gameModel` holds its parts by name and `poseGameModel` moves them.
 */
function gameEntityMesh (key, version) {
  if (!hasGameModel(key)) return null
  const model = { key, parts: {}, moving: [], headYaw: 0, headPitch: 0, walkPos: 0, walkSpeed: 0 }
  const owned = []
  const ownedGeometries = []
  const mesh = new THREE.Group()
  // The file's poses are for an entity with a yaw of 0, which the game draws turned half round
  // (LivingEntityRenderer.setupRotations: 180 degrees less the body's yaw); the viewer turns an entity
  // by pi less the game's yaw, so half a turn is taken back here.
  // (armour is not part of who wears it: wearArmour puts on what the entity has on)
  const layers = data.entities[key].layers.filter(layer => !/^armor/.test(layer.rt))
  const turned = buildLayers(layers, version, model, owned, ownedGeometries)
  // What these renderers draw is turned to the camera (they pose it by the camera's orientation, which
  // was none when the file was written): faceGameModel turns the mesh each frame instead.
  model.facesCamera = CAMERA_FACING_RENDERERS.has(data.entities[key].renderer)
  if (!model.facesCamera) turned.rotation.y = Math.PI
  mesh.add(turned)
  mesh.gameModel = model
  mesh.dispose = () => {
    for (const material of owned) material.dispose()
    for (const geometry of ownedGeometries) geometry.dispose()
  }
  return mesh
}

// The game's renderers of flat things that always face the viewer (thrown items, experience orbs)
const CAMERA_FACING_RENDERERS = new Set(['ThrownItemRenderer', 'ExperienceOrbRenderer', 'DragonFireballRenderer'])

// Turn a camera-facing game model to a camera (a no-op for any other)
function faceGameModel (mesh, camera) {
  if (mesh.gameModel.facesCamera) mesh.quaternion.copy(camera.quaternion)
}

// Turn the head and swing the limbs of a game model. yaw and pitch are the game's (radians: the head's
// yaw less the body's, and pitch positive looking down); walkPos and walkSpeed are
// LivingEntityRenderState's walkAnimationPos and walkAnimationSpeed.
function poseGameModel (mesh, { headYaw, headPitch, walkPos, walkSpeed } = {}) {
  const model = mesh.gameModel
  if (headYaw !== undefined) model.headYaw = headYaw
  if (headPitch !== undefined) model.headPitch = headPitch
  if (walkPos !== undefined) model.walkPos = walkPos
  if (walkSpeed !== undefined) model.walkSpeed = walkSpeed
  const phase = ((model.walkPos % WALK_CYCLE) + WALK_CYCLE) % WALK_CYCLE / WALK_CYCLE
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
    part.group.rotation.set(rotation[0], rotation[1], rotation[2], 'ZYX')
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
function gameBlockMesh (name, properties, version) {
  if (!data) return null
  const index = data.blocks[blockStateKey(name, properties)]
  if (index === undefined) return null
  const model = { key: name, parts: {}, moving: [] }
  const owned = []
  const ownedGeometries = []
  const mesh = buildLayers(data.blockModels[index], version, model, owned, ownedGeometries)
  mesh.gameModel = model
  mesh.dispose = () => {
    for (const material of owned) material.dispose()
    for (const geometry of ownedGeometries) geometry.dispose()
  }
  return mesh
}

module.exports = { gameModelFar, gameBlockNames, faceGameModel, gameItem, gameItemMesh, gameItemPose, addArmour, loadGameModels, setGameModels, hasGameModel, gameModelBox, variantNames, gameEntityMesh, poseGameModel, rotateGameModelPart, hasGameBlockModel, gameBlockMesh, blockStateKey, texturePath, texturesPending, WALK_CYCLE }
