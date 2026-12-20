/* global Worker */
const { lightmapPixels, DAYLIGHT } = require('./environment')
const { installShading, attachFogUniforms } = require('./shading')
const THREE = require('three')
const Vec3 = require('vec3').Vec3
const { loadTexture, loadRawTexture, loadPixels, loadJSON, loadBytes, readShared, releaseRawTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { EventEmitter } = require('events')
const { dispose3 } = require('./dispose')
const { BlockEntities } = require('./blockEntities')
const { AskedWorld } = require('./askedWorld')
const { sectionsInSight, plugs, ALL_OPEN } = require('./visibility')

// How terrain reads its texture, from the game's terrain.fsh (Minecraft 26.1.2, texture filtering "none").
// sampleNearest there: the atlas is sampled with linear filtering at a position pulled to the texel's
// centre, by more the larger the texel is on screen, so that a texel seen large is one flat colour with
// edges a pixel soft, and texels seen small blend; with the gradients of the position as it was
// (textureGrad), which pick the mipmap level far off (LevelRenderer's sampler: linear between levels, up to
// the levels there are, mcMaxLod). Then the layer's alpha rule (RenderPipelines: cutout terrain discards
// below 0.5 and is opaque, translucent terrain discards below 0.01 and blends).
// The game's default Mipmap Levels
const DEFAULT_MIPMAP_LEVELS = 4

const TERRAIN_SAMPLING = `
#ifdef USE_MAP
  vec2 mcDu = dFdx(vUv);
  vec2 mcDv = dFdy(vUv);
  vec2 mcDuPx = mcDu * mcAtlasSize;
  vec2 mcDvPx = mcDv * mcAtlasSize;
  vec2 mcTexelCoords = vUv * mcAtlasSize;
  vec2 mcTexelCenter = floor(mcTexelCoords + 0.5) - 0.5;
  vec2 mcTexelOffset = mcTexelCoords - mcTexelCenter;
  vec2 mcInvScreen = inversesqrt(max(mcDuPx * mcDuPx + mcDvPx * mcDvPx, vec2(1.0e-16)));
  mcTexelOffset = clamp((mcTexelOffset - 0.5) * mcInvScreen + 0.5, 0.0, 1.0);
  // (no further than the levels there are: the GPU is given all of them down to one pixel)
  float mcRho = sqrt(max(dot(mcDuPx, mcDuPx), dot(mcDvPx, mcDvPx)));
  float mcLod = clamp(log2(max(mcRho, 1.0e-8)), 0.0, mcMaxLod);
  float mcShrink = mcRho > mcMaxScale ? mcMaxScale / mcRho : 1.0;
  // The game pads every sprite in its atlas (Stitcher: by a texel for each mipmap level), so filtering
  // never reaches the neighbouring sprite. This atlas has no padding: the sample is held within the
  // 16-pixel cell of the face instead (or of the fragment for a face over several), by half a texel of the
  // smaller level it reads.
  vec2 mcCell = (vMcCell.x > -0.5 ? floor(vMcCell + 0.5) : floor(mcTexelCoords * 0.0625)) * 16.0;
  float mcMargin = 0.5 * exp2(ceil(mcLod));
  vec2 mcSample = clamp(mcTexelCenter + mcTexelOffset, mcCell + mcMargin, mcCell + 16.0 - mcMargin);
  vec4 texelColor = texture2DGradEXT(map, mcSample * mcInvAtlasSize, mcDu * mcShrink, mcDv * mcShrink);
  diffuseColor *= texelColor;
  if (vMcTranslucent > 0.5) {
    if (diffuseColor.a < 0.01) discard;
  } else {
    if (diffuseColor.a < 0.5) discard;
    diffuseColor.a = 1.0;
  }
#endif
`

// The frame of an animated texture, and the cell of the atlas a face is in: models.js framesInTile packs the
// cell's number with the count of frames.
const TERRAIN_FRAME = `
#ifdef USE_UV
  float mcTile;
  float mcFrame = 0.0;
  if (animation.y < -0.5) {
    mcTile = tile;
  } else {
    mcTile = floor(tile * (1.0 / 1024.0));
    mcFrame = mod(floor(time / animation.x), tile - mcTile * 1024.0) * animation.y;
    vUv.y += mcFrame;
  }
  vMcCell = vec2(-1.0);
  if (mcTile > 0.5) {
    vec2 mcCells = mcAtlasSize * 0.0625;
    float mcRow = floor((mcTile - 0.5) / mcCells.x);
    vMcCell = vec2(mcTile - 1.0 - mcRow * mcCells.x, mcRow + floor(mcFrame * mcCells.y + 0.5));
  }
#endif
`

// Textures in the atlas are 16 pixels square or multiples of that
const ALPHA_CELL = 16

// Which 16x16 cells of the atlas hold partly transparent pixels (1), and which wholly transparent ones (2):
// { columns, rows, cells }. `image` is { width, height, data } (RGBA).
function textureAlphaGrid (image) {
  const { width, height, data } = image
  const columns = Math.ceil(width / ALPHA_CELL)
  const rows = Math.ceil(height / ALPHA_CELL)
  const cells = new Uint8Array(columns * rows)
  for (let y = 0, at = 3; y < height; y++) {
    const row = Math.floor(y / ALPHA_CELL) * columns
    for (let x = 0; x < width; x++, at += 4) {
      const alpha = data[at]
      if (alpha !== 255) cells[row + (x >> 4)] |= alpha === 0 ? 2 : 1
    }
  }
  return { columns, rows, cells }
}

function mod (x, n) {
  return ((x % n) + n) % n
}

// A buffer attribute's arrays are the GPU's once uploaded (BufferAttribute.onUpload). Their memory is given back
// here and now, where it can be: the collector comes for such arrays late, some hundred megabytes of them on.
function letGo () {
  if (!this.array) return
  if (this.array.buffer.transfer) this.array.buffer.transfer(0)
  this.array = null
}

const ALL_WAYS = 127

// Faces that are blended are drawn the farthest first, as the game sorts a section's (VertexSorting.byDistance, by
// the middle of each): the near side of a honey block covers what is inside it, not the other way about.
// blendedFaces: the indices of a section's blended faces, six each, with the middle of each face.
function blendedFaces ({ indices, opaqueCount, positions }, posScale = 1) {
  const faces = (indices.length - opaqueCount) / 6
  if (faces < 2) return null
  const middles = new Float32Array(faces * 3)
  const w = posScale / 6
  for (let face = 0; face < faces; face++) {
    const base = opaqueCount + face * 6
    const v0 = indices[base] * 3
    const v1 = indices[base + 1] * 3
    const v2 = indices[base + 2] * 3
    const v3 = indices[base + 3] * 3
    const v4 = indices[base + 4] * 3
    const v5 = indices[base + 5] * 3
    const f3 = face * 3
    middles[f3] = (positions[v0] + positions[v1] + positions[v2] + positions[v3] + positions[v4] + positions[v5]) * w
    middles[f3 + 1] = (positions[v0 + 1] + positions[v1 + 1] + positions[v2 + 1] + positions[v3 + 1] + positions[v4 + 1] + positions[v5 + 1]) * w
    middles[f3 + 2] = (positions[v0 + 2] + positions[v1 + 2] + positions[v2 + 2] + positions[v3 + 2] + positions[v4 + 2] + positions[v5 + 2]) * w
  }
  return { indices: indices.slice(opaqueCount), middles }
}

let sortAway = new Float32Array(0)
const sortIndexList = []

function sortBlended (mesh, x, y, z) {
  const { blended, opaqueCount } = mesh.geometry.userData
  const { indices, middles } = blended
  const count = middles.length / 3
  if (sortAway.length < count) {
    sortAway = new Float32Array(count)
  }
  const dx = x - mesh.position.x
  const dy = y - mesh.position.y
  const dz = z - mesh.position.z
  for (let face = 0; face < count; face++) {
    const f3 = face * 3
    const fx = middles[f3] - dx
    const fy = middles[f3 + 1] - dy
    const fz = middles[f3 + 2] - dz
    sortAway[face] = fx * fx + fy * fy + fz * fz
  }
  // reuse JS array for sorting without Array.from allocations
  sortIndexList.length = count
  for (let i = 0; i < count; i++) sortIndexList[i] = i
  sortIndexList.sort((a, b) => sortAway[b] - sortAway[a])
  const index = mesh.geometry.index
  const indexArray = index.array
  for (let i = 0; i < count; i++) {
    const src = sortIndexList[i] * 6
    const dst = opaqueCount + i * 6
    indexArray[dst] = indices[src]
    indexArray[dst + 1] = indices[src + 1]
    indexArray[dst + 2] = indices[src + 2]
    indexArray[dst + 3] = indices[src + 3]
    indexArray[dst + 4] = indices[src + 4]
    indexArray[dst + 5] = indices[src + 5]
  }
  index.updateRange.offset = opaqueCount
  index.updateRange.count = indices.length
  index.needsUpdate = true
}

// Draw the faces of a section that point the ways in a set (bits, by models.js WAYS), and its blended ones.
// Lists that follow each other go in one draw call (`order`: which way each list is of).
function showWays (geometry, shown) {
  const { ways, order, opaqueCount, count } = geometry.userData
  if (geometry.userData.shown === shown) return
  geometry.userData.shown = shown
  geometry.clearGroups()
  let start = 0
  let at = 0
  for (let i = 0; i < ways.length; i++) {
    const length = ways[i]
    if (!(shown & (1 << order[i])) && length > 0) {
      if (at > start) geometry.addGroup(start, at - start, 0)
      start = at + length
    }
    at += length
  }
  if (at > start) geometry.addGroup(start, at - start, 0)
  if (count > opaqueCount) geometry.addGroup(opaqueCount, count - opaqueCount, 1)
}

// LevelRenderer.addMainPass: the terrain's blended faces (water, stained glass, ice) are drawn when everything
// else in the world has been, blended or not: they write depth, and whatever comes after them is gone where it
// is behind them (the legs of someone standing in water). Clouds, weather and name tags come later still, by
// their renderOrder.
const BLENDED_TERRAIN = 1000

class WorldRenderer {
  constructor (scene, numWorkers = 2) {
    this.sectionMeshs = {}
    this.active = false
    this.version = undefined
    this.assetsVersion = undefined
    // World Y bounds, fetched per version in setVersion. Defaults match pre-1.18.
    this.minY = 0
    this.worldHeight = 256
    this.boundsReady = Promise.resolve()
    this.boundsGeneration = 0
    this.scene = scene
    this.blockEntities = new BlockEntities(scene, undefined)
    this.loadedChunks = {}
    // Sections asked of the workers and not back yet: key -> the serial number of the last request
    this.sectionsOutstanding = new Map()
    this.dirtySerial = 0
    // Requests of this turn, by worker, sent together (flushDirty)
    this.dirtyQueues = null
    // false: a section's arrays are let go once the GPU has them. A page whose WebGL context was lost and has
    // come back must then have it all meshed again (meshAgain)
    this.keepGeometry = true
    this.nearSection = ''
    // Through which sides of each section one can see to which (visibility.js), and whether what is in sight
    // has to be worked out again
    // (only with setHideUnseen)
    this.hideUnseen = false
    this.plugs = null
    this.openSections = new Map()
    this.eye = new THREE.Vector3() // where the camera is (faceTheCamera)
    this.sightChanged = true
    this.sightFrom = null
    this.faceCameraDirty = true
    this.lastFaceBlockX = NaN
    this.lastFaceBlockY = NaN
    this.lastFaceBlockZ = NaN
    this.faceBlockId = 0
    this.geometryVersion = 0
    this.hasAnimated = false
    // the world as far as the workers tell of it, for a viewer that has none to ask
    this.asked = new AskedWorld(question => this.workers[0].postMessage({ type: 'question', question }))
    // Infinity: new geometry goes into the scene as it arrives. A number: at most that many vertices
    // per update(), nearest to nearPoint first (see applyHeldGeometry)
    this.verticesPerUpdate = Infinity
    this.heldGeometry = new Map()
    this.nearPoint = null
    this.renderUpdateEmitter = new EventEmitter()
    this.blockStatesData = undefined
    this.texturesDataUrl = undefined
    this.smoothLighting = true

    // The game does not light terrain by a light direction: a face's brightness is baked into its vertex
    // colours by the mesher (the fixed shade per direction and the ambient occlusion, see models.js), and
    // the lightmap turns the light the face carries into a colour (terrain.vsh: Color * lightmap). So the
    // material is unlit.
    // Two materials with one shader, as the game has its layers: what is opaque or cut out is drawn
    // first, nearest first, writing depth; what is blended (water, stained glass, ice) after it, farthest
    // first. One blended material for both let a water surface drawn early hide the pool's walls
    // behind it.
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true })
    this.blendMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true })
    // Animated textures are packed as vertical runs of frames; each vertex
    // carries its frames (in `tile`) and (frametime, framestep) and the shader steps down the run
    // in ticks. The step is per-vertex rather than a uniform because tiles keep
    // their native resolution, so frame height varies across the atlas.
    // Each vertex also carries its (block light, sky light), each 0..1; the game's lightmap turns that
    // pair into a colour that depends on the time of day and the weather. As in the game it is a 16x16
    // texture sampled with linear filtering (environment.js, lightmapPixels).
    this.lightmap = new THREE.DataTexture(lightmapPixels(DAYLIGHT), 16, 16, THREE.RGBAFormat)
    this.lightmap.magFilter = THREE.LinearFilter
    this.lightmap.minFilter = THREE.LinearFilter
    this.lightmap.generateMipmaps = false
    this.lightmap.needsUpdate = true
    this.lightmapKey = ''
    this.uniforms = {
      time: { value: 0 },
      mcLightmap: { value: this.lightmap },
      mcAtlasSize: { value: new THREE.Vector2(1024, 1024) },
      mcInvAtlasSize: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
      // the atlas's mipmap levels besides its own (setMipmapLevels)
      mcMaxLod: { value: 0 },
      mcMaxScale: { value: 1 },
      // 1 when light attribute is packed Uint8Array (0..120 + 128 translucent bit), 0 for legacy Float32Array
      mcLightPacked: { value: 0 }
    }
    this.mipmapLevels = DEFAULT_MIPMAP_LEVELS
    this.material.defaultAttributeValues = this.blendMaterial.defaultAttributeValues = { animation: [1, -1] }
    // (dFdx and dFdy in the fragment shader, and texture2DGradEXT)
    this.material.extensions = { derivatives: true, shaderTextureLOD: true }
    this.blendMaterial.extensions = { derivatives: true, shaderTextureLOD: true }
    installShading(THREE)
    this.blendMaterial.onBeforeCompile = this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms)
      attachFogUniforms(shader)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', 'attribute float tile;\nattribute vec2 animation;\nattribute vec2 light;\nvarying vec2 vMcLight;\nvarying float vMcTranslucent;\nvarying vec2 vMcCell;\nuniform vec2 mcAtlasSize;\nuniform float time;\nuniform float mcLightPacked;\n#include <common>')
        // (a vertex of a blended texture carries its block light plus 2, or +128 when packed as Uint8Array, see models.js)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nif (mcLightPacked > 0.5) {\n  vMcTranslucent = step(127.5, light.x);\n  vMcLight = vec2((light.x - 128.0 * vMcTranslucent) * (1.0 / 120.0), light.y * (1.0 / 120.0));\n} else {\n  vMcTranslucent = step(1.5, light.x);\n  vMcLight = vec2(light.x - 2.0 * vMcTranslucent, light.y);\n}\n' + TERRAIN_FRAME)
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', 'varying vec2 vMcLight;\nvarying float vMcTranslucent;\nvarying vec2 vMcCell;\nuniform sampler2D mcLightmap;\nuniform vec2 mcAtlasSize;\nuniform vec2 mcInvAtlasSize;\nuniform float mcMaxLod;\nuniform float mcMaxScale;\n#include <common>')
        .replace('#include <map_fragment>', TERRAIN_SAMPLING)
        // the material's own alpha test must not cut what the layer rule above has kept
        .replace('#include <alphatest_fragment>', '')
        .replace('#include <color_fragment>', '#include <color_fragment>\n// sample_lightmap.glsl: texel centres are the whole light levels\ndiffuseColor.rgb *= texture2D(mcLightmap, clamp(vMcLight, 0.0, 1.0) * (15.0 / 16.0) + 0.5 / 16.0).rgb;')
    }

    this.workers = []
    for (let i = 0; i < numWorkers; i++) {
      // Node environement needs an absolute path, but browser needs the url of the file
      let src = __dirname
      if (typeof window !== 'undefined') src = 'worker.js'
      else src += '/worker.js'

      // (the limit, Node's alone: meshing leaves little behind it, and a larger nursery only holds garbage)
      const worker = new Worker(src, { resourceLimits: { maxYoungGenerationSizeMb: 8 } })
      worker.onmessage = ({ data }) => {
        if (data.type === 'answer') return this.asked.hear(data)
        if (data.type === 'ambient') return this.onAmbient?.(data.spawns)
        if (data.type === 'geometry') this.setOpenSides(data.key, data.open)
        if (data.type === 'geometry' && this.verticesPerUpdate !== Infinity && data.geometry) {
          // held back and put in the scene a bounded amount per update(), newest per section, so that
          // a burst of re-meshed sections cannot make one frame slow (each is a buffer upload)
          this.heldGeometry.set(data.key, data)
        } else if (data.type === 'geometry') {
          this.heldGeometry.delete(data.key)
          this.setSectionGeometry(data)
        }
        if (data.type === 'geometry') this.sectionFinished(data.key, data.serial)
        else if (data.type === 'sectionsFinished') {
          for (let i = 0; i < data.finished.length; i += 2) this.sectionFinished(data.finished[i], data.finished[i + 1])
        }
        if (this.sectionsOutstanding.size === 0) this.renderUpdateEmitter.emit('update')
      }
      if (worker.on) worker.on('message', (data) => { worker.onmessage({ data }) })
      this.workers.push(worker)
    }
  }

  // For WebGLRenderer.setTransparentSort: three's own order (by renderOrder, the farthest first) but for the
  // blended terrain
  drawOrder () {
    const orderOf = (item) => item.material === this.blendMaterial ? BLENDED_TERRAIN : item.renderOrder
    // (the sections of terrain by how far they are, not by how deep into the picture: two side by side are as deep
    // as each other, and of those the one behind the other's glass has to come first)
    const ex = this.eye
    const away = (item) => {
      const p = item.object.position
      const dx = p.x - ex.x
      const dy = p.y - ex.y
      const dz = p.z - ex.z
      return dx * dx + dy * dy + dz * dz
    }
    return (a, b) => a.groupOrder - b.groupOrder || orderOf(a) - orderOf(b) ||
      (a.material === this.blendMaterial && b.material === this.blendMaterial ? away(b) - away(a) : b.z - a.z) || a.id - b.id
  }

  setOpenSides (key, open) {
    // (a section meshed as its column was unloaded: it would lie outside the box updateSight goes through)
    const c1 = key.indexOf(',')
    const c2 = key.indexOf(',', c1 + 1)
    if (!this.loadedChunks[key.slice(0, c1) + ',' + key.slice(c2 + 1)]) open = null
    const before = this.openSections.get(key)
    if (open ? before && open.every((sides, i) => sides === before[i]) : !before) return
    if (open) this.openSections.set(key, open)
    else this.openSections.delete(key)
    this.sightChanged = true
  }

  // Leave out the sections that cannot be seen from where the camera is: caves under the ground, say, as the
  // game does. For a camera where a player's eyes may be: from inside the ground, or nearer to a wall than the
  // camera's near plane (0.1 blocks at its corners), one looks through the rock, at what is left out. Set it
  // before columns are added.
  setHideUnseen (hide) {
    this.hideUnseen = hide
    for (const worker of this.workers) worker.postMessage({ type: 'hideUnseen', value: hide })
  }

  // How many sections above and below the camera's are drawn (SectionOcclusionGraph.getRelativeFrom: no
  // further than the render distance, in chunks, up or down); undefined for all
  setVerticalRange (sections) {
    if (sections === this.verticalRange) return
    this.verticalRange = sections
    this.sightChanged = true
  }

  updateSight (point) {
    const range = this.verticalRange
    if (!this.hideUnseen && range === undefined) return
    const ax = Math.floor(point.x / 16)
    const ay = Math.floor(point.y / 16)
    const az = Math.floor(point.z / 16)
    if (!this.sightChanged && this.sightFrom && this.sightFrom[0] === ax && this.sightFrom[1] === ay && this.sightFrom[2] === az) return
    if (this.sightFrom) { this.sightFrom[0] = ax; this.sightFrom[1] = ay; this.sightFrom[2] = az } else this.sightFrom = [ax, ay, az]
    this.sightChanged = false
    const meshes = this.sectionMeshs
    const nearY = (key) => {
      if (range === undefined) return true
      const c1 = key.indexOf(',')
      const c2 = key.indexOf(',', c1 + 1)
      return Math.abs(Number(key.slice(c1 + 1, c2)) / 16 - ay) <= range
    }
    if (!this.hideUnseen) {
      for (const key in meshes) meshes[key].visible = nearY(key)
      return
    }
    // a box of all that is loaded, with a layer of open space around it, in which the camera may be
    let lowX = Infinity
    let lowZ = Infinity
    let highX = -Infinity
    let highZ = -Infinity
    const lowY = Math.floor(this.minY / 16) - 1
    const highY = Math.floor((this.minY + this.worldHeight) / 16)
    let colCount = 0
    for (const key in this.loadedChunks) {
      const c = key.indexOf(',')
      const x = Number(key.slice(0, c)) / 16
      const z = Number(key.slice(c + 1)) / 16
      if (x - 1 < lowX) lowX = x - 1
      if (x + 1 > highX) highX = x + 1
      if (z - 1 < lowZ) lowZ = z - 1
      if (z + 1 > highZ) highZ = z + 1
      colCount++
    }
    const sx = highX - lowX + 1
    const sy = highY - lowY + 1
    const sz = highZ - lowZ + 1
    // (from outside the box anything might be seen; and a box of columns far apart is not worth the walk)
    if (colCount === 0 || ax < lowX || ax > highX || ay < lowY || ay > highY || az < lowZ || az > highZ || sx * sy * sz > 200000) {
      for (const key in meshes) meshes[key].visible = nearY(key)
      this.setPlugs([], [lowX, lowY, lowZ])
      return
    }
    const indexOfKey = (key) => {
      const c1 = key.indexOf(',')
      const c2 = key.indexOf(',', c1 + 1)
      const x = Number(key.slice(0, c1)) / 16 - lowX
      const y = Number(key.slice(c1 + 1, c2)) / 16 - lowY
      const z = Number(key.slice(c2 + 1)) / 16 - lowZ
      return (y * sz + z) * sx + x
    }
    const openLen = sx * sy * sz * 6
    if (!this._sightOpen || this._sightOpen.length < openLen) this._sightOpen = new Uint8Array(openLen)
    const open = this._sightOpen.subarray(0, openLen)
    open.fill(ALL_OPEN)
    for (const [key, sides] of this.openSections) open.set(sides, indexOfKey(key) * 6)
    const visible = sectionsInSight(open, sx, sy, sz, ax - lowX, ay - lowY, az - lowZ)
    for (const key in meshes) meshes[key].visible = visible[indexOfKey(key)] === 1 && nearY(key)
    this.setPlugs(plugs(visible, sx, sy, sz, (y) => range === undefined || Math.abs(y + lowY - ay) <= range), [lowX, lowY, lowZ])
  }

  // The plugs behind what is in sight (visibility.js), from the corner of a box of sections: as dark as the
  // inside of the rock they stand in, and fogged as it would be
  setPlugs (positions, corner) {
    if (!this.plugs) {
      this.plugs = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide }))
      this.plugs.name = 'plugs'
      this.plugs.frustumCulled = false
      // (after the terrain, which covers all but a pixel here and there of them)
      this.plugs.renderOrder = 1
      this.scene.add(this.plugs)
    }
    this.plugs.geometry.dispose()
    this.plugs.geometry = new THREE.BufferGeometry()
    this.plugs.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    this.plugs.position.set(corner[0] * 16, corner[1] * 16, corner[2] * 16)
    this.plugs.visible = positions.length > 0
  }

  // Leave out the faces of each section that point away from the camera: those that point west in a section
  // wholly to the west of it, and so on. The GPU would throw them away itself, but only after working out
  // where each of their corners is, which for terrain is most of the work of a frame.
  faceTheCamera ({ x, y, z }) {
    this.eye.set(x, y, z)
    const bx = Math.floor(x)
    const by = Math.floor(y)
    const bz = Math.floor(z)
    const blockChanged = bx !== this.lastFaceBlockX || by !== this.lastFaceBlockY || bz !== this.lastFaceBlockZ
    if (!this.faceCameraDirty && !blockChanged) return
    this.faceCameraDirty = false
    if (blockChanged) {
      this.lastFaceBlockX = bx
      this.lastFaceBlockY = by
      this.lastFaceBlockZ = bz
      this.faceBlockId++
    }
    // (the game sorts the sections around the camera again as it moves by a block, others as it moves by a section)
    const block = this.faceBlockId
    const sx = x >> 4
    const sy = y >> 4
    const sz = z >> 4
    let section = this.lastFaceSection
    if (sx !== this.lastFaceSecX || sy !== this.lastFaceSecY || sz !== this.lastFaceSecZ) {
      this.lastFaceSecX = sx
      this.lastFaceSecY = sy
      this.lastFaceSecZ = sz
      section = `${sx},${sy},${sz}`
      this.lastFaceSection = section
    }
    const meshes = this.sectionMeshs
    const eye = this.eye
    for (const key in meshes) {
      const mesh = meshes[key]
      if (!mesh.visible) continue
      const { userData } = mesh.geometry
      if (userData.blended) {
        const from = mesh.position.distanceToSquared(eye) < 1024 ? block : section
        if (userData.sortedFrom !== from) {
          userData.sortedFrom = from
          sortBlended(mesh, x, y, z)
        }
      }
      const box = userData.box
      const shown = (x < box[3] ? 1 : 0) | (y < box[4] ? 2 : 0) | (z < box[5] ? 4 : 0) | 8 | (x > box[0] ? 16 : 0) | (y > box[1] ? 32 : 0) | (z > box[2] ? 64 : 0)
      showWays(mesh.geometry, shown)
    }
  }

  // Ask for the particles blocks give off around a place over `ticks` ticks (ambient.js): onAmbient(spawns)
  // hears them
  askAmbient (at, ticks, { skyDarken = 0, thundering = false, gameTime = 0 } = {}) {
    this.workers[0]?.postMessage({ type: 'ambient', x: at.x, y: at.y, z: at.z, ticks, skyDarken, thundering, gameTime })
  }

  // A section is back from its worker; not if it has been asked for again since
  sectionFinished (key, serial) {
    if (!(this.sectionsOutstanding.get(key) > serial)) this.sectionsOutstanding.delete(key)
  }

  // The game's Smooth Lighting option (default on). Off: every face has one light and no ambient
  // occlusion. A change meshes everything again, as the game does (LevelRenderer.allChanged).
  setSmoothLighting (smooth) {
    if (this.smoothLighting === smooth) return
    this.smoothLighting = smooth
    for (const worker of this.workers) worker.postMessage({ type: 'smoothLighting', value: smooth })
    this.meshAllColumns()
  }

  // The shades of faces in the dimension (its type's cardinal_light: 'default' or 'nether', models.js
  // CARDINAL). They are in the meshes, so a change meshes everything again.
  setCardinalLight (type = 'default') {
    if ((this.cardinalLight ?? 'default') === type) return
    this.cardinalLight = type
    for (const worker of this.workers) worker.postMessage({ type: 'cardinalLight', value: type })
    this.meshAllColumns()
  }

  // For a WebGL context that was lost and is there again: what the GPU held is gone, and with keepGeometry off
  // it is nowhere else
  meshAgain () {
    // (nothing to dispose of: it went with the context)
    for (const mesh of Object.values(this.sectionMeshs)) this.scene.remove(mesh)
    this.sectionMeshs = {}
    this.sightChanged = true
    this.meshAllColumns()
  }

  meshAllColumns () {
    this.whenBoundsReady(() => {
      for (const key of Object.keys(this.loadedChunks)) {
        const [x, z] = key.split(',').map(Number)
        for (let y = this.minY; y < this.minY + this.worldHeight; y += 16) this.setSectionDirty(new Vec3(x, y, z))
      }
    })
  }

  // The colours each biome gives grass, leaves and water: a table from biomes.js's biomeTable(). Without
  // one the mesher falls back on the tints of older game data. Set it before columns are added.
  // The hash of the world's seed, by which the borders between biomes go (World.setBiomeZoomSeed)
  setBiomeZoomSeed (hashedSeed) {
    for (const worker of this.workers) worker.postMessage({ type: 'biomeSeed', hashedSeed: hashedSeed === undefined ? undefined : String(hashedSeed) })
  }

  setBiomeColors (table) {
    this.biomeColors = table
    for (const worker of this.workers) worker.postMessage({ type: 'biomeColors', table })
  }

  // Apply an environment from computeEnvironment() to the world's lightmap
  setEnvironment (env) {
    const key = [env.skyLightFactor, ...env.skyLightColor, ...env.ambientColor, ...(env.blockLightTint ?? []), env.nightVision ?? 0, env.darkness?.blend ?? 0, env.darkness?.ticks ?? 0].join(',')
    if (key === this.lightmapKey) return
    this.lightmapKey = key
    this.lightmap.image.data.set(lightmapPixels(env))
    this.lightmap.needsUpdate = true
  }

  resetWorld () {
    this.active = false
    for (const mesh of Object.values(this.sectionMeshs)) {
      this.scene.remove(mesh)
      dispose3(mesh)
    }
    this.sectionMeshs = {}
    this.heldGeometry.clear()
    this.sectionsOutstanding.clear()
    this.asked.forget()
    this.openSections.clear()
    this.sightChanged = true
    this.faceCameraDirty = true
    this.hasAnimated = false
    this.geometryVersion++
    this.dirtyQueues = null
    this.blockEntities.clear()
    for (const worker of this.workers) {
      worker.postMessage({ type: 'reset' })
    }
  }

  setVersion (version, assetsVersion = version) {
    this.version = version
    this.assetsVersion = assetsVersion
    // Counter rather than a boundsReady comparison: loadJSON may call back
    // synchronously, before boundsReady is assigned.
    const generation = ++this.boundsGeneration
    this.boundsReady = new Promise(resolve => {
      loadJSON('worldBounds.json', (bounds) => {
        // A later setVersion() owns minY/worldHeight now.
        if (generation !== this.boundsGeneration) return resolve()
        // worldBounds.json only has entries for supportedVersions, while
        // version is the server's exact version, so fall back to the snapped
        // assets version (same major, hence same bounds) when it is absent.
        const { minY = 0, worldHeight = 256 } = bounds[version] ?? bounds[assetsVersion] ?? {}
        this.minY = minY
        this.worldHeight = worldHeight
        resolve()
      })
    })
    this.resetWorld()
    this.blockEntities.setVersion(assetsVersion)
    this.active = true
    for (const worker of this.workers) {
      worker.postMessage({ type: 'version', version })
    }

    this.updateTexturesData()
  }

  // How many mipmap levels the atlas is drawn with besides its own, 0 to 4 (the game's Mipmap Levels)
  setMipmapLevels (levels) {
    levels = Math.max(0, Math.min(4, Math.round(levels)))
    if (levels === this.mipmapLevels) return
    this.mipmapLevels = levels
    this.applyMipmaps()
  }

  // Give the atlas its mipmap levels (the files prerender.js makes, from the game's MipmapGenerator:
  // mipmaps.js), and below the last of them more, which are never read but WebGL wants every level down
  // to one pixel; or none
  applyMipmaps () {
    const texture = this.atlas
    if (!texture) return
    const levels = this.texturesDataUrl ? 0 : this.mipmapLevels
    const token = (this.mipmapToken ?? 0) + 1
    this.mipmapToken = token
    const done = (mips) => {
      if (this.mipmapToken !== token) return
      texture.mipmaps = mips
      texture.minFilter = mips.length > 0 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
      texture.needsUpdate = true
      this.uniforms.mcMaxLod.value = mips.length > 0 ? levels : 0
      this.uniforms.mcMaxScale.value = mips.length > 0 ? Math.pow(2, levels) : 1
    }
    if (levels === 0) return done([])
    const raw = texture.isDataTexture
    const load = raw ? loadRawTexture : loadTexture
    const found = []
    let waiting = levels
    for (let level = 1; level <= levels; level++) {
      load(`textures/${this.assetsVersion}.mip${level}.png`, (mip) => {
        found[level] = raw ? { data: mip.image.data, width: mip.image.width, height: mip.image.height } : mip.image
        if (--waiting > 0) return
        const { width, height } = texture.image
        const chain = [raw ? { data: texture.image.data, width, height } : texture.image, ...found.slice(1)]
        for (let w = width >> (levels + 1), h = height >> (levels + 1); w >= 1 || h >= 1; w >>= 1, h >>= 1) {
          const size = [Math.max(1, w), Math.max(1, h)]
          const data = new Uint8Array(size[0] * size[1] * 4)
          chain.push(raw ? { data, width: size[0], height: size[1] } : new globalThis.ImageData(new Uint8ClampedArray(data.buffer), size[0], size[1]))
          if (w <= 1 && h <= 1) break
        }
        done(chain)
        if (!this.keepGeometry && releaseRawTexture) {
          for (let l = 1; l <= levels; l++) releaseRawTexture(`textures/${this.assetsVersion}.mip${l}.png`)
        }
      })
    }
  }

  updateTexturesData () {
    // (the atlas's own bytes where they can be had: see loadRawTexture)
    const load = this.texturesDataUrl || !loadRawTexture ? loadTexture : loadRawTexture
    load(this.texturesDataUrl || `textures/${this.assetsVersion}.png`, texture => {
      // linear, for the game's way of sampling the atlas (see the material's shader)
      texture.magFilter = THREE.LinearFilter
      texture.minFilter = THREE.LinearFilter
      texture.generateMipmaps = false
      texture.flipY = false
      texture.needsUpdate = true
      for (const material of [this.material, this.blendMaterial]) {
        material.map = texture
        material.needsUpdate = true
      }
      if (texture.image && texture.image.width) {
        this.uniforms.mcAtlasSize.value.set(texture.image.width, texture.image.height)
        this.uniforms.mcInvAtlasSize.value.set(1 / texture.image.width, 1 / texture.image.height)
      }
      this.atlas = texture
      this.applyMipmaps()
    })

    const loadBlockStates = () => {
      return new Promise(resolve => {
        if (this.blockStatesData) return resolve(this.blockStatesData)
        return loadJSON(`blocksStates/${this.assetsVersion}.json`, resolve)
      })
    }
    // The workers mesh once they have the block states: before that, tell them which textures are
    // blended (those with partly transparent pixels), which takes the atlas's pixels
    const loadTextureAlpha = () => {
      return new Promise(resolve => {
        if (this.texturesDataUrl) return resolve(null)
        // (where the atlas is read as bytes for its texture, they are at hand)
        const read = loadRawTexture ? (path, cb) => loadRawTexture(path, texture => texture.isDataTexture ? cb(texture.image) : loadPixels(path, cb)) : loadPixels
        read(`textures/${this.assetsVersion}.png`, (image) => resolve(textureAlphaGrid(image)))
      })
    }
    loadTextureAlpha().then((grid) => {
      if (grid) {
        const aw = grid.columns * ALPHA_CELL
        const ah = grid.rows * ALPHA_CELL
        this.uniforms.mcAtlasSize.value.set(aw, ah)
        this.uniforms.mcInvAtlasSize.value.set(1 / aw, 1 / ah)
        for (const worker of this.workers) worker.postMessage({ type: 'textureAlpha', grid })
      }
      if (!this.keepGeometry && releaseRawTexture) releaseRawTexture(`textures/${this.assetsVersion}.png`)
      // (in Node the workers share the file's text, and each parses what it comes to need of it)
      if (readShared && !this.blockStatesData) {
        const bytes = readShared(`blocksStates/${this.assetsVersion}.json`)
        for (const worker of this.workers) worker.postMessage({ type: 'blockStates', bytes })
        return null
      }
      // (a page cannot share memory with them, as a rule: a copy of the text for each, the last one ours)
      if (loadBytes && !this.blockStatesData) {
        const version = this.assetsVersion
        loadBytes(`blocksStates/${version}.json`, (bytes) => {
          if (version !== this.assetsVersion) return
          this.workers.forEach((worker, i) => worker.postMessage({ type: 'blockStates', bytes }, i === this.workers.length - 1 ? [bytes.buffer] : []))
        })
        return null
      }
      return loadBlockStates()
    }).then((blockStates) => {
      if (!blockStates) return
      for (const worker of this.workers) {
        worker.postMessage({ type: 'blockStates', json: blockStates })
      }
    })
  }

  update () {
    // animationTicks: a fixed moment for animated textures (0 is every texture's first frame), for
    // pictures that must come out the same every time; otherwise they run on the clock
    this.uniforms.time.value = this.animationTicks ?? performance.now() / 50
    if (this.heldGeometry.size > 0) this.applyHeldGeometry(this.verticesPerUpdate)
  }

  // Where the camera is: what is nearest is meshed first
  setNearPoint (point) {
    const section = `${point.x >> 4},${point.y >> 4},${point.z >> 4}`
    if (section === this.nearSection) return
    this.nearSection = section
    for (const worker of this.workers) worker.postMessage({ type: 'near', x: point.x - 8, y: point.y - 8, z: point.z - 8 })
  }

  // Put a section's new geometry in the scene, replacing what was there (none: nothing of it shows)
  setSectionGeometry (data) {
    let mesh = this.sectionMeshs[data.key]
    if (mesh) {
      this.scene.remove(mesh)
      dispose3(mesh)
      delete this.sectionMeshs[data.key]
    }

    const key = data.key
    const c1 = key.indexOf(',')
    const c2 = key.indexOf(',', c1 + 1)
    if (!data.geometry || !this.loadedChunks[key.slice(0, c1) + ',' + key.slice(c2 + 1)]) return

    const geometry = new THREE.BufferGeometry()
    const attribute = (array, size, normalized = false) => {
      const made = new THREE.BufferAttribute(array, size, normalized)
      if (!this.keepGeometry) made.onUpload(letGo)
      return made
    }
    if (data.geometry.lights instanceof Uint8Array) this.uniforms.mcLightPacked.value = 1
    geometry.setAttribute('position', attribute(data.geometry.positions, 3))
    geometry.setAttribute('color', attribute(data.geometry.colors, 3, data.geometry.colors instanceof Uint8Array))
    geometry.setAttribute('light', attribute(data.geometry.lights, 2, false))
    geometry.setAttribute('uv', attribute(data.geometry.uvs, 2, data.geometry.uvs instanceof Uint16Array))
    geometry.setAttribute('tile', attribute(data.geometry.tiles, 1))
    // (a section with nothing animated in it has none: defaultAttributeValues)
    if (data.geometry.animations) {
      geometry.setAttribute('animation', attribute(data.geometry.animations, 2))
      this.hasAnimated = true
    }
    // (blended faces are put in another order as the camera moves)
    const posPacked = data.geometry.positions instanceof Int16Array
    const posScale = posPacked ? 1 / 1024 : 1
    const blended = blendedFaces(data.geometry, posScale)
    geometry.setIndex(blended ? new THREE.BufferAttribute(data.geometry.indices, 1) : attribute(data.geometry.indices, 1))
    const [x, y, z, radius] = data.geometry.bounds
    const boundScale = posPacked ? 1024 : 1
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(x * boundScale, y * boundScale, z * boundScale), radius * boundScale)
    const { ways, order, box, indices, opaqueCount, sx, sy, sz } = data.geometry
    // (which faces of it are drawn is the camera's to say: faceTheCamera)
    geometry.userData = { ways, order, box: [sx + box[0], sy + box[1], sz + box[2], sx + box[3], sy + box[4], sz + box[5]], opaqueCount, count: indices.length, shown: -1, blended, sortedFrom: null }
    showWays(geometry, ALL_WAYS)

    mesh = new THREE.Mesh(geometry, [this.material, this.blendMaterial])
    mesh.position.set(data.geometry.sx, data.geometry.sy, data.geometry.sz)
    if (posPacked) mesh.scale.setScalar(posScale)
    // (it never moves)
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    this.sectionMeshs[data.key] = mesh
    this.sightChanged = true
    this.faceCameraDirty = true
    this.geometryVersion++
    this.scene.add(mesh)
  }

  // Put held geometry in the scene, the sections nearest `near` first, up to a number of vertices
  // (Infinity: all of it). Only used when verticesPerUpdate has been set.
  applyHeldGeometry (maxVertices = Infinity, near = this.nearPoint) {
    const held = [...this.heldGeometry.values()]
    if (maxVertices !== Infinity && near && held.length > 1) {
      const nx = near.x
      const ny = near.y
      const nz = near.z
      held.sort((a, b) => {
        const ga = a.geometry
        const gb = b.geometry
        const adx = ga.sx - nx; const ady = ga.sy - ny; const adz = ga.sz - nz
        const bdx = gb.sx - nx; const bdy = gb.sy - ny; const bdz = gb.sz - nz
        return (adx * adx + ady * ady + adz * adz) - (bdx * bdx + bdy * bdy + bdz * bdz)
      })
    }
    let vertices = 0
    for (const data of held) {
      this.heldGeometry.delete(data.key)
      this.setSectionGeometry(data)
      vertices += data.geometry.positions.length / 3
      if (vertices >= maxVertices) break
    }
    return this.heldGeometry.size
  }

  addColumn (x, z, chunk) {
    this.loadedChunks[`${x},${z}`] = true
    for (const worker of this.workers) {
      worker.postMessage({ type: 'chunk', x, z, chunk })
    }
    // The worker cannot mesh anything until blockStates lands, so waiting on the
    // bounds fetch here costs no rendering latency.
    this.whenBoundsReady(() => {
      // (the columns around it show faces towards it, and take its light at their corners)
      for (const dx of [0, -16, 16]) {
        for (const dz of [0, -16, 16]) {
          if (!this.loadedChunks[`${x + dx},${z + dz}`]) continue
          for (let y = this.minY; y < this.minY + this.worldHeight; y += 16) this.setSectionDirty({ x: x + dx, y, z: z + dz })
        }
      }
    })
  }

  // A loaded column whose light changed: give the workers the column again and re-mesh the sections
  // that were relit, with the ones above and below them (a face takes the light of the space it faces,
  // which may be in the next section)
  updateColumnLight (x, z, chunk, sections) {
    if (!this.loadedChunks[`${x},${z}`]) return
    for (const worker of this.workers) {
      worker.postMessage({ type: 'chunk', x, z, chunk })
    }
    this.whenBoundsReady(() => {
      const dirty = new Set()
      for (const section of sections) {
        for (const near of [section - 1, section, section + 1]) {
          const y = this.minY + near * 16
          if (y >= this.minY && y < this.minY + this.worldHeight) dirty.add(y)
        }
      }
      for (const y of dirty) this.markSectionDirty(x, y, z)
    })
  }

  removeColumn (x, z) {
    delete this.loadedChunks[`${x},${z}`]
    this.blockEntities.removeColumn(x, z)
    for (const worker of this.workers) {
      worker.postMessage({ type: 'unloadChunk', x, z })
    }
    this.whenBoundsReady(() => {
      for (let y = this.minY; y < this.minY + this.worldHeight; y += 16) {
        const key = `${x},${y},${z}`
        this.sectionsOutstanding.delete(key)
        this.heldGeometry.delete(key)
        this.openSections.delete(key)
        this.sightChanged = true
        this.faceCameraDirty = true
        this.geometryVersion++
        const mesh = this.sectionMeshs[key]
        if (mesh) {
          this.scene.remove(mesh)
          dispose3(mesh)
        }
        delete this.sectionMeshs[key]
      }
      if (this.sectionsOutstanding.size === 0) this.renderUpdateEmitter.emit('update')
    })
  }

  // fn must not run once a later setVersion() has replaced boundsReady.
  whenBoundsReady (fn) {
    const boundsReady = this.boundsReady
    boundsReady.then(() => {
      if (this.boundsReady === boundsReady) fn()
    })
  }

  setBlockStateId (pos, stateId) {
    for (const worker of this.workers) {
      worker.postMessage({ type: 'blockUpdate', pos, stateId })
    }
    // The workers relight around the change (lighting.js), and light reaches 15 blocks: re-mesh every
    // section that far away, not only the block's own
    const reach = 15
    const seen = new Set()
    for (const dx of [-reach, 0, reach]) {
      for (const dy of [-reach, 0, reach]) {
        const sy = Math.floor((pos.y + dy) / 16) * 16
        if (sy < this.minY || sy >= this.minY + this.worldHeight) continue
        for (const dz of [-reach, 0, reach]) {
          const sx = Math.floor((pos.x + dx) / 16) * 16
          const sz = Math.floor((pos.z + dz) / 16) * 16
          const key = `${sx},${sy},${sz}`
          if (seen.has(key)) continue
          seen.add(key)
          if (this.loadedChunks[`${sx},${sz}`]) this.markSectionDirty(sx, sy, sz)
        }
      }
    }
  }

  // Apply a batch of block changes whose light the caller has already worked out. `light` lists the
  // changed light as x, y, z, block, sky per position. Each section is re-meshed once however many of
  // the changes touch it: a section holding a changed block or changed light, or bordering one.
  applyBlockUpdates (updates, light = []) {
    if (updates.length === 0 && light.length === 0) return
    const lightArray = Int32Array.from(light)
    for (const worker of this.workers) {
      worker.postMessage({ type: 'blockUpdates', updates, light: lightArray })
    }
    const dirty = new Map()
    const touch = (x, y, z) => {
      const sx = Math.floor(x / 16) * 16
      const sy = Math.floor(y / 16) * 16
      const sz = Math.floor(z / 16) * 16
      if (sy < this.minY || sy >= this.minY + this.worldHeight) return
      const key = `${sx},${sy},${sz}`
      if (!dirty.has(key)) dirty.set(key, [sx, sy, sz])
    }
    const around = (x, y, z) => {
      touch(x, y, z)
      // a face shows the light, and is culled by the block, of the next position over
      if ((x & 15) === 0) touch(x - 1, y, z)
      if ((x & 15) === 15) touch(x + 1, y, z)
      if ((y & 15) === 0) touch(x, y - 1, z)
      if ((y & 15) === 15) touch(x, y + 1, z)
      if ((z & 15) === 0) touch(x, y, z - 1)
      if ((z & 15) === 15) touch(x, y, z + 1)
    }
    for (const update of updates) around(Math.floor(update.pos.x), Math.floor(update.pos.y), Math.floor(update.pos.z))
    for (let i = 0; i < light.length; i += 5) around(light[i], light[i + 1], light[i + 2])
    for (const [sx, sy, sz] of dirty.values()) {
      if (this.loadedChunks[`${sx},${sz}`]) this.markSectionDirty(sx, sy, sz)
    }
    return dirty.size
  }

  // Have a section (its corner) meshed again
  setSectionDirty (pos) {
    this.markSectionDirty(pos.x, pos.y, pos.z)
  }

  markSectionDirty (px, py, pz) {
    // Dispatch sections to workers based on position
    // This guarantees uniformity accross workers and that a given section
    // is always dispatched to the same worker
    const x = Math.floor(px / 16)
    const y = Math.floor(py / 16)
    const z = Math.floor(pz / 16)
    const serial = ++this.dirtySerial
    this.sectionsOutstanding.set(`${x * 16},${y * 16},${z * 16}`, serial)
    if (!this.dirtyQueues) {
      // (what one turn asks for goes in one message to each worker)
      this.dirtyQueues = this.workers.map(() => [])
      Promise.resolve().then(() => this.flushDirty())
    }
    this.dirtyQueues[mod(x + y + z, this.workers.length)].push(x * 16, y * 16, z * 16, serial)
  }

  flushDirty () {
    const queues = this.dirtyQueues
    this.dirtyQueues = null
    queues?.forEach((sections, index) => {
      if (sections.length > 0) this.workers[index].postMessage({ type: 'dirty', sections })
    })
  }

  // Listen for chunk rendering updates emitted if a worker finished a render and resolve if the number
  // of sections not rendered are 0
  waitForChunksToRender () {
    // Must chain on boundsReady so every earlier addColumn has registered
    // its sections before the size check.
    return this.boundsReady.then(() => new Promise((resolve, reject) => {
      if (this.sectionsOutstanding.size === 0) {
        resolve()
        return
      }

      const updateHandler = () => {
        if (this.sectionsOutstanding.size === 0) {
          this.renderUpdateEmitter.removeListener('update', updateHandler)
          resolve()
        }
      }
      this.renderUpdateEmitter.on('update', updateHandler)
    }))
  }
}

module.exports = { WorldRenderer }
