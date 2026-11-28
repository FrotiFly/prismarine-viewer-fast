/* global Worker */
const { LIGHTMAP_GLSL, BLOCK_LIGHT_TINT } = require('./environment')
const THREE = require('three')
const Vec3 = require('vec3').Vec3
const { loadTexture, loadJSON } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
const { EventEmitter } = require('events')
const { dispose3 } = require('./dispose')
const { BlockEntities } = require('./blockEntities')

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
    this.renderUpdateEmitter = new EventEmitter()
    this.blockStatesData = undefined
    this.texturesDataUrl = undefined

    this.material = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, alphaTest: 0.1 })
    // Animated textures are packed as vertical runs of frames; each vertex
    // carries (frames, frametime, framestep) and the shader steps down the run
    // in ticks. The step is per-vertex rather than a uniform because tiles keep
    // their native resolution, so frame height varies across the atlas.
    // Each vertex also carries its (block light, sky light); the game's lightmap turns that pair into a
    // colour that depends on the time of day and the weather (see environment.js)
    this.uniforms = {
      time: { value: 0 },
      mcSkyFactor: { value: 1 },
      mcBlockFactor: { value: 1.4 },
      mcBrightness: { value: 0.5 },
      mcSkyLightColor: { value: new THREE.Color(1, 1, 1) },
      mcAmbientColor: { value: new THREE.Color(0x0a0a0a) },
      mcBlockLightTint: { value: new THREE.Color(...BLOCK_LIGHT_TINT) },
      // The colour the scene's lights currently carry (they light entities); divided back out of the
      // world, whose light comes from the lightmap alone
      mcSceneLight: { value: new THREE.Color(1, 1, 1) }
    }
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', 'attribute vec3 animation;\nattribute vec2 light;\nvarying vec2 vMcLight;\nuniform float time;\n#include <common>')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMcLight = light;\n#ifdef USE_UV\nvUv.y += mod(floor(time / animation.y), animation.x) * animation.z;\n#endif')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', 'varying vec2 vMcLight;\nuniform vec3 mcSceneLight;\n' + LIGHTMAP_GLSL + '\n#include <common>')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mcLightmap(vMcLight) / max(mcSceneLight, vec3(0.001));')
    }

    this.workers = []
    for (let i = 0; i < numWorkers; i++) {
      // Node environement needs an absolute path, but browser needs the url of the file
      let src = __dirname
      if (typeof window !== 'undefined') src = 'worker.js'
      else src += '/worker.js'

      const worker = new Worker(src)
      worker.onmessage = ({ data }) => {
        if (data.type === 'geometry') {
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

          mesh = new THREE.Mesh(geometry, this.material)
          mesh.position.set(data.geometry.sx, data.geometry.sy, data.geometry.sz)
          this.sectionMeshs[data.key] = mesh
          this.scene.add(mesh)
        } else if (data.type === 'sectionFinished') {
          this.sectionsOutstanding.delete(data.key)
          this.renderUpdateEmitter.emit('update')
        }
      }
      if (worker.on) worker.on('message', (data) => { worker.onmessage({ data }) })
      this.workers.push(worker)
    }
  }

  // Apply an environment from computeEnvironment() to the world's lightmap
  setEnvironment (env, sceneLight = [1, 1, 1]) {
    this.uniforms.mcSceneLight.value.setRGB(...sceneLight)
    this.uniforms.mcSkyFactor.value = env.skyLightFactor
    this.uniforms.mcSkyLightColor.value.setRGB(...env.skyLightColor)
    this.uniforms.mcAmbientColor.value.setRGB(...env.ambientColor)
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
    this.blockEntities.setVersion(version)
    this.active = true
    for (const worker of this.workers) {
      worker.postMessage({ type: 'version', version })
    }

    this.updateTexturesData()
  }

  updateTexturesData () {
    loadTexture(this.texturesDataUrl || `textures/${this.assetsVersion}.png`, texture => {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.flipY = false
      this.material.map = texture
      this.material.needsUpdate = true
    })

    const loadBlockStates = () => {
      return new Promise(resolve => {
        if (this.blockStatesData) return resolve(this.blockStatesData)
        return loadJSON(`blocksStates/${this.assetsVersion}.json`, resolve)
      })
    }
    loadBlockStates().then((blockStates) => {
      for (const worker of this.workers) {
        worker.postMessage({ type: 'blockStates', json: blockStates })
      }
    })
  }

  update () {
    this.uniforms.time.value = performance.now() / 50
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
