const THREE = require('three')
const { gameData, gameItemDisplay, gameItemMesh, gameItemPose, glintMaterial, texturePath: gameTexturePath } = require('../gameModels')
const { javaRandom } = require('../blockRandom')
const { lazyJson } = require('../lazyJson')
const { loadTexture, loadPixels, loadJSON, loadBytes, readShared } = globalThis.isElectron ? require('../utils.electron.js') : require('../utils')

const blockStatesCache = {}
function loadBlocksStates (version, cb) {
  if (blockStatesCache[version]) return blockStatesCache[version].then(cb)
  if (readShared) {
    blockStatesCache[version] = Promise.resolve(lazyJson(readShared(`blocksStates/${version}.json`)))
  } else if (loadBytes) {
    blockStatesCache[version] = new Promise(resolve => loadBytes(`blocksStates/${version}.json`, bytes => resolve(lazyJson(bytes))))
  } else {
    blockStatesCache[version] = new Promise(resolve => loadJSON(`blocksStates/${version}.json`, resolve))
  }
  blockStatesCache[version].then(cb)
}

// Ground display of the two item model parents: item/generated is the sprite at half scale extruded one
// pixel deep, block/block is the block at quarter scale.
const FLAT_SCALE = 0.5
const FLAT_DEPTH = 1 / 16
const BLOCK_SCALE = 0.25

const indexes = {}

function itemTextures (version) {
  if (!indexes[version]) {
    indexes[version] = new Promise(resolve => loadJSON(`textures/${version}/items_textures.json`, entries => {
      const byName = {}
      for (const entry of entries) byName[entry.name] = entry.texture
      resolve(byName)
    }))
  }
  return indexes[version]
}

// 'minecraft:block/white_wool' -> 'textures/26.1/blocks/white_wool.png'
function texturePath (version, texture) {
  return `textures/${version}/${texture.replace(/^minecraft:/, '').replace(/^block\//, 'blocks/')}.png`
}

// The sprite as the vanilla item model builder makes it: the picture on both faces and a rim of side
// quads wherever an opaque texel borders a transparent one, so the silhouette has thickness.
function spriteGeometry (pixels, size, depth) {
  // An animated texture is a vertical strip of square frames; only the first is rendered.
  const w = pixels.width
  const h = pixels.height >= w && pixels.height % w === 0 ? w : pixels.height
  const opaque = (x, y) => x >= 0 && y >= 0 && x < w && y < h && pixels.data[(y * pixels.width + x) * 4 + 3] > 0

  const positions = []
  const normals = []
  const uvs = []
  const px = x => (x / w - 0.5) * size
  const py = y => (0.5 - y / h) * size
  const pu = x => x / pixels.width
  const pv = y => 1 - y / pixels.height
  const quad = (corners, normal, uv) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      positions.push(corners[i][0], corners[i][1], corners[i][2])
      normals.push(normal[0], normal[1], normal[2])
      uvs.push(uv[i][0], uv[i][1])
    }
  }

  const d = depth / 2
  const vb = pv(h); const vt = pv(0)
  quad([[-size / 2, -size / 2, d], [size / 2, -size / 2, d], [size / 2, size / 2, d], [-size / 2, size / 2, d]],
    [0, 0, 1], [[0, vb], [1, vb], [1, vt], [0, vt]])
  quad([[size / 2, -size / 2, -d], [-size / 2, -size / 2, -d], [-size / 2, size / 2, -d], [size / 2, size / 2, -d]],
    [0, 0, -1], [[1, vb], [0, vb], [0, vt], [1, vt]])

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!opaque(x, y)) continue
      const u0 = pu(x); const u1 = pu(x + 1); const v0 = pv(y + 1); const v1 = pv(y)
      const uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
      if (!opaque(x - 1, y)) quad([[px(x), py(y + 1), -d], [px(x), py(y + 1), d], [px(x), py(y), d], [px(x), py(y), -d]], [-1, 0, 0], uv)
      if (!opaque(x + 1, y)) quad([[px(x + 1), py(y + 1), d], [px(x + 1), py(y + 1), -d], [px(x + 1), py(y), -d], [px(x + 1), py(y), d]], [1, 0, 0], uv)
      if (!opaque(x, y - 1)) quad([[px(x), py(y), d], [px(x + 1), py(y), d], [px(x + 1), py(y), -d], [px(x), py(y), -d]], [0, 1, 0], uv)
      if (!opaque(x, y + 1)) quad([[px(x), py(y + 1), -d], [px(x + 1), py(y + 1), -d], [px(x + 1), py(y + 1), d], [px(x), py(y + 1), d]], [0, -1, 0], uv)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geometry
}

// The glint over a sprite (ItemFeatureRenderer: each quad again in the glint's render type): the sprite's
// geometry with its picture's place turned into the place the picture has in the game's atlas (`rect`: [u0,
// v0, u1, v1], v down), which is what the glint's picture is moved over. `frames`: how many frames the picture
// stacks (its first is drawn).
function glintGeometry (geometry, rect, frames) {
  const [u0, v0, u1, v1] = rect
  const glint = geometry.clone()
  const uv = glint.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) {
    // (the sprite's v runs up its whole picture; the atlas's down its first frame)
    uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + (1 - uv.getY(i)) * frames * (v1 - v0))
  }
  return glint
}

// The model a block's item is drawn with, from the prepared block states: the block's own model as it
// stands by default (a log upright: its item model is the block's, models/item/<name>.json), or null for
// a block drawn from parts (a fence) or without a shape of its own.
function blockItemModel (blocksStates, itemName) {
  const state = blocksStates[itemName]
  if (!state || !state.variants) return null
  const one = (variant) => (variant instanceof Array ? variant[0] : variant)
  const entries = Object.entries(state.variants)
  const chosen = entries.find(([key]) => /(^|,)axis=y(,|$)/.test(key)) ?? entries.find(([, variant]) => !one(variant).x && !one(variant).y) ?? entries[0]
  const model = chosen && one(chosen[1]).model
  return model && model.elements && model.elements.length > 0 ? model : null
}

/**
 * A block model as an item: every element's every face with that face's own texture (a log's ends and
 * its bark, a furnace's front) turned by the face's own `rotation`, one block across around its middle.
 * Positions in blocks, texture coordinates into the block atlas (the faces' tiles, as the prepared
 * states have them; corners and rotation as the terrain mesher reads them, models.js renderElement).
 */
function blockItemGeometry (model) {
  const { elemFaces, insetUv } = require('../faces')
  const positions = []
  const normals = []
  const uvs = []
  const indices = []
  for (const element of model.elements) {
    for (const [name, face] of Object.entries(element.faces)) {
      const { dir, corners } = elemFaces[name]
      const tile = face.texture
      const turn = (face.rotation || 0) * Math.PI / 180
      const cos = Math.cos(turn)
      const sin = -Math.sin(turn)
      const first = positions.length / 3
      for (const corner of corners) {
        positions.push(
          (corner[0] ? element.to[0] : element.from[0]) / 16 - 0.5,
          (corner[1] ? element.to[1] : element.from[1]) / 16 - 0.5,
          (corner[2] ? element.to[2] : element.from[2]) / 16 - 0.5)
        normals.push(dir[0], dir[1], dir[2])
        const u = (corner[3] - 0.5) * cos - (corner[4] - 0.5) * sin + 0.5
        const v = (corner[3] - 0.5) * sin + (corner[4] - 0.5) * cos + 0.5
        uvs.push(tile.u + insetUv(u) * tile.su, tile.v + insetUv(v) * tile.sv)
      }
      indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  return geometry
}

let atlasTextures = {}
// The block atlas as a texture for item models (rows from the top, as the tiles' coordinates count)
function blockAtlas (version, cb) {
  if (atlasTextures[version]) return cb(atlasTextures[version])
  loadTexture(`textures/${version}.png`, loaded => {
    if (!atlasTextures[version]) {
      const texture = new THREE.Texture(loaded.image)
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.flipY = false
      texture.needsUpdate = true
      atlasTextures = { ...atlasTextures, [version]: texture }
    }
    cb(atlasTextures[version])
  })
}

/**
 * An item of `itemName` (or the name of one of its states, such as 'bow@13'), dropped on the ground or,
 * by `display`, as it shows elsewhere ('fixed', 'hand', ...: gameModels.js gameItemDisplay). `dye`: the
 * colour of dyed leather. The mesh stays empty until the version's texture index and the texture
 * have loaded; an item the index has no usable texture for gets `fallback()` instead. Disposing the group
 * frees what it created and drops any load still in flight.
 */
// ItemEntityRenderer.submitMultipleFromCount: a stack on the ground shows as a few copies (ItemClusterRenderState:
// two of up to 16, three of up to 32, four of up to 48, five of more), at places its item's number decides. Where,
// from the first, each lies ([x, y, z] in the item's own space): scattered for a model of some depth, stacked for
// a flat one.
function clusterOffsets (count, seed, depth) {
  const copies = count <= 1 ? 1 : count <= 16 ? 2 : count <= 32 ? 3 : count <= 48 ? 4 : 5
  const random = javaRandom(BigInt(seed))
  const across = (scale) => (Math.fround(random.nextFloat()) * 2 - 1) * scale
  if (depth > 0.0625) return [[0, 0, 0], ...Array.from({ length: copies - 1 }, () => [across(0.15), across(0.15), across(0.15)])]
  const step = depth * 1.5
  const back = -(step * (copies - 1) / 2)
  return Array.from({ length: copies }, (_, i) => i === 0 ? [0, 0, back] : [across(0.075), across(0.075), back + step * i])
}

// Lay out copies of what a pivot holds (`made`) as a stack of `count` lies
function cluster (pivot, made, count, seed) {
  if (!(count > 1) || seed === undefined) return
  const box = new THREE.Box3()
  made.traverse(part => {
    if (!part.geometry) return
    part.geometry.computeBoundingBox()
    box.union(part.geometry.boundingBox)
  })
  pivot.remove(made)
  clusterOffsets(count, seed, box.isEmpty() ? 0 : box.max.z - box.min.z).forEach((offset, i) => {
    const place = new THREE.Group()
    place.position.set(...offset)
    // (the copies share the first's geometry and materials, which it disposes of)
    place.add(i === 0 ? made : made.clone())
    pivot.add(place)
  })
}

// `glint`: whether it glints (a sprite's glint is drawn where the file says where its picture is in the atlas)
function getItemMesh (itemName, version, fallback, display = 'ground', { dye, count, seed, glint = false, patterned } = {}) {
  const group = new THREE.Object3D()
  const pivot = new THREE.Object3D()
  group.add(pivot)
  // (only an item on the ground bobs and spins)
  const ground = display === 'ground'
  if (ground) group.item = { pivot, size: 0, age: 0, bobOffset: Math.random() * Math.PI * 2 }

  let disposed = false
  const owned = []
  group.dispose = () => {
    disposed = true
    // The map is shared through the texture cache, so only the geometry and material are ours.
    for (const mesh of owned) {
      if (mesh.geometry) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      } else mesh.dispose()
    }
  }
  const attach = (parent, mesh) => {
    owned.push(mesh)
    parent.add(mesh)
  }
  // ItemEntityRenderer.submit lifts an item by its model's lowest point and a sixteenth, so that it
  // rests on the ground
  const rest = () => {
    if (!group.item) return
    pivot.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(pivot)
    const low = pivot.worldToLocal(new THREE.Vector3(0, box.min.y, 0)).y
    group.item.lift = Number.isFinite(low) ? -low + 0.0625 : 0
  }

  // The game's own model of the item (a block, a chest, a bed: anything that is not a sprite), posed
  // as the game poses it for this display
  const model = gameItemMesh(itemName, display, version, glint, patterned)
  if (model) {
    attach(pivot, model)
    rest()
    cluster(pivot, model, count, seed)
    return group
  }
  const pose = gameItemPose(itemName, display)
  // Without the game's poses: the `fixed` display of the two item model parents (an item in a frame) is
  // the sprite at full size turned half round, the block at half size
  if (!ground && !pose) pivot.rotation.y = Math.PI

  // A sprite whose pictures the file names: each on the last (an overlay, the dyed part under it)
  const sprites = gameItemDisplay(itemName, display)?.sprites
  if (pose && sprites) {
    sprites.forEach(([texture, tint], index) => {
      const path = gameTexturePath(version, texture)
      loadPixels(path, pixels => loadTexture(path, map => {
        if (disposed) return
        map.magFilter = THREE.NearestFilter
        map.minFilter = THREE.NearestFilter
        const mesh = new THREE.Mesh(spriteGeometry(pixels, 1, FLAT_DEPTH), new THREE.MeshLambertMaterial({ map, transparent: true, alphaTest: 0.1 }))
        const colour = tint === undefined ? 0xffffff : dye ?? tint
        mesh.material.userData.tint = [(colour >> 16 & 255) / 255, (colour >> 8 & 255) / 255, (colour & 255) / 255]
        mesh.material.color.setRGB(...mesh.material.userData.tint)
        mesh.renderOrder = index
        mesh.matrixAutoUpdate = false
        mesh.matrix.copy(pose)
        attach(pivot, mesh)
        const rect = glint ? gameData()?.atlas?.[texture] : undefined
        if (rect) {
          const frames = pixels.height > pixels.width && pixels.height % pixels.width === 0 ? pixels.height / pixels.width : 1
          const shine = new THREE.Mesh(glintGeometry(mesh.geometry, rect, frames), glintMaterial(version, 'glint', []))
          shine.renderOrder = index + 0.5
          shine.matrixAutoUpdate = false
          shine.matrix.copy(pose)
          attach(pivot, shine)
        }
        rest()
      }))
    })
    return group
  }

  itemTextures(version).then(byName => {
    if (disposed) return
    const texture = byName[itemName]
    if (!texture || !/^(minecraft:)?(items|block)\//.test(texture)) {
      attach(group, fallback())
      return
    }
    const isBlock = /^(minecraft:)?block\//.test(texture)
    const size = pose ? 1 : (isBlock ? BLOCK_SCALE : FLAT_SCALE) * (ground ? 1 : 2)
    if (isBlock && !pose) {
      // Without the game's own item models: the block's model, each face with its own texture, at the
      // scale models/block/block.json gives the display (a quarter on the ground, raised three
      // sixteenths; a half in a frame). One texture on a plain box, as this used to be drawn, put a
      // log's end grain on all six sides. (Tinted faces, a grass block's top, are left untinted here.)
      loadBlocksStates(version, blocksStates => {
        if (disposed) return
        const model = blockItemModel(blocksStates, itemName)
        if (!model) return boxItem()
        blockAtlas(version, map => {
          if (disposed) return
          const mesh = new THREE.Mesh(blockItemGeometry(model), new THREE.MeshLambertMaterial({ map, transparent: true, alphaTest: 0.1 }))
          mesh.scale.setScalar(size)
          if (ground) mesh.position.y = 3 / 16
          // (the pivot is turned half round for a framed sprite; a block's fixed display is not turned)
          else mesh.rotation.y = Math.PI
          attach(pivot, mesh)
          rest()
        })
      })
      return
    }
    boxItem()

    function boxItem () {
      const path = texturePath(version, texture)
      loadPixels(path, pixels => loadTexture(path, map => {
        if (disposed) return
        map.magFilter = THREE.NearestFilter
        map.minFilter = THREE.NearestFilter
        const geometry = isBlock && !pose ? new THREE.BoxGeometry(size, size, size) : spriteGeometry(pixels, size, size * FLAT_DEPTH)
        const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, transparent: true, alphaTest: 0.1 }))
        if (pose) {
        // (the sprite as the game's item model has it, under the game's pose for this display)
          mesh.matrixAutoUpdate = false
          mesh.matrix.copy(pose)
          attach(pivot, mesh)
          rest()
        } else {
          attach(pivot, mesh)
          if (group.item) group.item.size = size
        }
      }))
    }
  })

  return group
}

// Vanilla ItemEntityRenderer: bob sin(age / 10 + bobOffset) * 0.1 + 0.1, spin age / 20 + bobOffset radians.
// `still` holds the item at age 0 with no offset (the moment the screenshot tests hold the game's at).
function animateItem (mesh, ticks, still = false) {
  const item = mesh.item
  item.age += ticks
  const age = still ? 0 : item.age
  const offset = still ? 0 : item.bobOffset
  const lift = item.lift !== undefined ? item.lift : item.size / 2
  item.pivot.position.y = lift + 0.1 + Math.sin(age / 10 + offset) * 0.1
  item.pivot.rotation.y = age / 20 + offset
}

module.exports = { clusterOffsets, getItemMesh, animateItem, blockItemModel, blockItemGeometry }
