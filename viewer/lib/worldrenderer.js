/* global Worker */
const { lightmapPixels, DAYLIGHT } = require('./environment')
const { installShading, attachFogUniforms } = require('./shading')
const THREE = require('three')
const Vec3 = require('vec3').Vec3
const { loadTexture, loadRawTexture, loadPixels, loadJSON } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { EventEmitter } = require('events')
const { dispose3 } = require('./dispose')
const { BlockEntities } = require('./blockEntities')

// How terrain reads its texture, from the game's terrain.fsh (Minecraft 26.1.2, with mipmaps off and
// texture filtering "none"). sampleNearest there: the atlas is sampled with linear filtering at a
// position pulled to the texel's centre, by more the larger the texel is on screen, so that a texel
// seen large is one flat colour with edges a pixel soft, and texels seen small blend. Then the layer's
// alpha rule (RenderPipelines: cutout terrain discards below 0.5 and is opaque, translucent terrain
// discards below 0.01 and blends).
const TERRAIN_SAMPLING = `
#ifdef USE_MAP
  vec2 mcPixelSize = 1.0 / mcAtlasSize;
  vec2 mcDu = dFdx(vUv);
  vec2 mcDv = dFdy(vUv);
  vec2 mcTexelScreenSize = max(sqrt(mcDu * mcDu + mcDv * mcDv), vec2(1.0e-8));
  vec2 mcTexelCoords = vUv / mcPixelSize;
  vec2 mcTexelCenter = floor(mcTexelCoords + 0.5) - 0.5;
  vec2 mcTexelOffset = mcTexelCoords - mcTexelCenter;
  mcTexelOffset = clamp((mcTexelOffset - 0.5) * mcPixelSize / mcTexelScreenSize + 0.5, 0.0, 1.0);
  // The game pads every sprite in its atlas (Stitcher: a pixel or more around each), so filtering never
  // reaches the neighbouring sprite. This atlas has no padding: the sample is held within the 16-pixel
  // cell the fragment is in instead.
  vec2 mcCell = floor(mcTexelCoords / 16.0) * 16.0;
  vec2 mcSample = clamp(mcTexelCenter + mcTexelOffset, mcCell + 0.5, mcCell + 15.5);
  vec4 texelColor = texture2D(map, mcSample * mcPixelSize);
  diffuseColor *= texelColor;
  if (vMcTranslucent > 0.5) {
    if (diffuseColor.a < 0.01) discard;
  } else {
    if (diffuseColor.a < 0.5) discard;
    diffuseColor.a = 1.0;
  }
#endif
`

// Textures in the atlas are 16 pixels square or multiples of that
const ALPHA_CELL = 16

// Which 16x16 cells of the atlas hold partly transparent pixels: { columns, rows, cells } with a 1 for
// such a cell. `image` is { width, height, data } (RGBA).
function textureAlphaGrid (image) {
  const columns = Math.ceil(image.width / ALPHA_CELL)
  const rows = Math.ceil(image.height / ALPHA_CELL)
  const cells = new Uint8Array(columns * rows)
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const alpha = image.data[(y * image.width + x) * 4 + 3]
      if (alpha > 0 && alpha < 255) cells[Math.floor(y / ALPHA_CELL) * columns + Math.floor(x / ALPHA_CELL)] = 1
    }
  }
  return { columns, rows, cells }
}

function mod (x, n) {
  return ((x % n) + n) % n
}

class WorldRenderer {
  constructor (scene, numWorkers = 4) {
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
    this.sectionsOutstanding = new Set()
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
    // carries (frames, frametime, framestep) and the shader steps down the run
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
      mcAtlasSize: { value: new THREE.Vector2(1024, 1024) }
    }
    // (dFdx and dFdy in the fragment shader)
    this.material.extensions = { derivatives: true }
    this.blendMaterial.extensions = { derivatives: true }
    installShading(THREE)
    this.blendMaterial.onBeforeCompile = this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms)
      attachFogUniforms(shader)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', 'attribute vec3 animation;\nattribute vec2 light;\nvarying vec2 vMcLight;\nvarying float vMcTranslucent;\nuniform float time;\n#include <common>')
        // (a vertex of a blended texture carries its block light plus 2, see models.js)
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMcTranslucent = step(1.5, light.x);\nvMcLight = vec2(light.x - 2.0 * vMcTranslucent, light.y);\n#ifdef USE_UV\nvUv.y += mod(floor(time / animation.y), animation.x) * animation.z;\n#endif')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', 'varying vec2 vMcLight;\nvarying float vMcTranslucent;\nuniform sampler2D mcLightmap;\nuniform vec2 mcAtlasSize;\n#include <common>')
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

      const worker = new Worker(src)
      worker.onmessage = ({ data }) => {
        if (data.type === 'geometry' && this.verticesPerUpdate !== Infinity) {
          // held back and put in the scene a bounded amount per update(), newest per section, so that
          // a burst of re-meshed sections cannot make one frame slow (each is a buffer upload)
          this.heldGeometry.set(data.key, data)
        } else if (data.type === 'geometry') {
          this.setSectionGeometry(data)
        } else if (data.type === 'sectionFinished') {
          this.sectionsOutstanding.delete(data.key)
          this.renderUpdateEmitter.emit('update')
        }
      }
      if (worker.on) worker.on('message', (data) => { worker.onmessage({ data }) })
      this.workers.push(worker)
    }
  }

  // The game's Smooth Lighting option (default on). Off: every face has one light and no ambient
  // occlusion. A change meshes everything again, as the game does (LevelRenderer.allChanged).
  setSmoothLighting (smooth) {
    if (this.smoothLighting === smooth) return
    this.smoothLighting = smooth
    for (const worker of this.workers) worker.postMessage({ type: 'smoothLighting', value: smooth })
    this.whenBoundsReady(() => {
      for (const key of Object.keys(this.loadedChunks)) {
        const [x, z] = key.split(',').map(Number)
        for (let y = this.minY; y < this.minY + this.worldHeight; y += 16) this.setSectionDirty(new Vec3(x, y, z))
      }
    })
  }

  // The colours each biome gives grass, leaves and water: a table from biomes.js's biomeTable(). Without
  // one the mesher falls back on the tints of older game data. Set it before columns are added.
  setBiomeColors (table) {
    this.biomeColors = table
    for (const worker of this.workers) worker.postMessage({ type: 'biomeColors', table })
  }

  // Apply an environment from computeEnvironment() to the world's lightmap
  setEnvironment (env) {
    const key = [env.skyLightFactor, ...env.skyLightColor, ...env.ambientColor].join(',')
    if (key === this.lightmapKey) return
    this.lightmapKey = key
    this.lightmap.image.data.set(lightmapPixels(env))
    this.lightmap.needsUpdate = true
  }

  resetWorld () {
    this.active = false
    for (const mesh of Object.values(this.sectionMeshs)) {
      this.scene.remove(mesh)
    }
    this.sectionMeshs = {}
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
      if (texture.image && texture.image.width) this.uniforms.mcAtlasSize.value.set(texture.image.width, texture.image.height)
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
        loadPixels(`textures/${this.assetsVersion}.png`, (image) => resolve(textureAlphaGrid(image)))
      })
    }
    loadTextureAlpha().then((grid) => {
      if (grid) {
        this.uniforms.mcAtlasSize.value.set(grid.columns * ALPHA_CELL, grid.rows * ALPHA_CELL)
        for (const worker of this.workers) worker.postMessage({ type: 'textureAlpha', grid })
      }
      return loadBlockStates()
    }).then((blockStates) => {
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

  // Put a section's new geometry in the scene, replacing what was there
  setSectionGeometry (data) {
    let mesh = this.sectionMeshs[data.key]
    if (mesh) {
      this.scene.remove(mesh)
      dispose3(mesh)
      delete this.sectionMeshs[data.key]
    }

    const chunkCoords = data.key.split(',')
    if (!this.loadedChunks[chunkCoords[0] + ',' + chunkCoords[2]]) return

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(data.geometry.positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.geometry.normals, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(data.geometry.colors, 3))
    geometry.setAttribute('light', new THREE.BufferAttribute(data.geometry.lights, 2))
    geometry.setAttribute('uv', new THREE.BufferAttribute(data.geometry.uvs, 2))
    geometry.setAttribute('animation', new THREE.BufferAttribute(data.geometry.animations, 3))
    geometry.setIndex(data.geometry.indices)
    const opaqueCount = data.geometry.opaqueCount ?? data.geometry.indices.length
    if (opaqueCount > 0) geometry.addGroup(0, opaqueCount, 0)
    if (data.geometry.indices.length > opaqueCount) geometry.addGroup(opaqueCount, data.geometry.indices.length - opaqueCount, 1)

    mesh = new THREE.Mesh(geometry, [this.material, this.blendMaterial])
    mesh.position.set(data.geometry.sx, data.geometry.sy, data.geometry.sz)
    this.sectionMeshs[data.key] = mesh
    this.scene.add(mesh)
  }

  // Put held geometry in the scene, the sections nearest `near` first, up to a number of vertices
  // (Infinity: all of it). Only used when verticesPerUpdate has been set.
  applyHeldGeometry (maxVertices = Infinity, near = this.nearPoint) {
    let held = [...this.heldGeometry.values()]
    if (maxVertices !== Infinity && near) {
      const distance = (data) => Math.hypot(data.geometry.sx - near.x, data.geometry.sy - near.y, data.geometry.sz - near.z)
      held = held.map((data) => ({ data, d: distance(data) })).sort((a, b) => a.d - b.d).map((entry) => entry.data)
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
      for (let y = this.minY; y < this.minY + this.worldHeight; y += 16) {
        const loc = new Vec3(x, y, z)
        this.setSectionDirty(loc)
        this.setSectionDirty(loc.offset(-16, 0, 0))
        this.setSectionDirty(loc.offset(16, 0, 0))
        this.setSectionDirty(loc.offset(0, 0, -16))
        this.setSectionDirty(loc.offset(0, 0, 16))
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
      for (const y of dirty) this.setSectionDirty(new Vec3(x, y, z))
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
        this.setSectionDirty(new Vec3(x, y, z), false)
        const key = `${x},${y},${z}`
        const mesh = this.sectionMeshs[key]
        if (mesh) {
          this.scene.remove(mesh)
          dispose3(mesh)
        }
        delete this.sectionMeshs[key]
      }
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
        for (const dz of [-reach, 0, reach]) {
          const section = new Vec3(Math.floor((pos.x + dx) / 16) * 16, Math.floor((pos.y + dy) / 16) * 16, Math.floor((pos.z + dz) / 16) * 16)
          const key = `${section.x},${section.y},${section.z}`
          if (seen.has(key) || section.y < this.minY || section.y >= this.minY + this.worldHeight) continue
          seen.add(key)
          if (this.loadedChunks[`${section.x},${section.z}`]) this.setSectionDirty(section)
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
      if (this.loadedChunks[`${sx},${sz}`]) this.setSectionDirty(new Vec3(sx, sy, sz))
    }
    return dirty.size
  }

  setSectionDirty (pos, value = true) {
    // Dispatch sections to workers based on position
    // This guarantees uniformity accross workers and that a given section
    // is always dispatched to the same worker
    const hash = mod(Math.floor(pos.x / 16) + Math.floor(pos.y / 16) + Math.floor(pos.z / 16), this.workers.length)
    this.workers[hash].postMessage({ type: 'dirty', x: pos.x, y: pos.y, z: pos.z, value })
    this.sectionsOutstanding.add(`${Math.floor(pos.x / 16) * 16},${Math.floor(pos.y / 16) * 16},${Math.floor(pos.z / 16) * 16}`)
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
