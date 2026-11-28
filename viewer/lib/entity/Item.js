const THREE = require('three')
const { gameItemMesh, gameItemPose } = require('../gameModels')
const { loadTexture, loadPixels, loadJSON } = globalThis.isElectron ? require('../utils.electron.js') : require('../utils')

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

/**
 * A dropped item of `itemName`. The mesh stays empty until the version's texture index and the texture
 * have loaded; an item the index has no usable texture for gets `fallback()` instead. Disposing the group
 * frees what it created and drops any load still in flight.
 */
function getItemMesh (itemName, version, fallback, display = 'ground') {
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
  const model = gameItemMesh(itemName, display, version)
  if (model) {
    attach(pivot, model)
    rest()
    return group
  }
  const pose = gameItemPose(itemName, display)
  // Without the game's poses: the `fixed` display of the two item model parents (an item in a frame) is
  // the sprite at full size turned half round, the block at half size
  if (!ground && !pose) pivot.rotation.y = Math.PI

  itemTextures(version).then(byName => {
    if (disposed) return
    const texture = byName[itemName]
    if (!texture || !/^(minecraft:)?(items|block)\//.test(texture)) {
      attach(group, fallback())
      return
    }
    const isBlock = /^(minecraft:)?block\//.test(texture)
    const size = pose ? 1 : (isBlock ? BLOCK_SCALE : FLAT_SCALE) * (ground ? 1 : 2)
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

module.exports = { getItemMesh, animateItem }
