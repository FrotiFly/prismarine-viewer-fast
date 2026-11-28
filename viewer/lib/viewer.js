const THREE = require('three')
const TWEEN = require('@tweenjs/tween.js')
const { WorldRenderer } = require('./worldrenderer')
const { Entities } = require('./entities')
const { Primitives } = require('./primitives')
const { getVersion } = require('./version')
const { Vec3 } = require('vec3')
const { computeEnvironment, lightmapColor, DAYLIGHT } = require('./environment')
const { Rain } = require('./rain')
const { Sky } = require('./sky')
const { Precipitation } = require('./precipitation')

class Viewer {
  constructor (renderer) {
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color('lightblue')

    this.ambientLight = new THREE.AmbientLight(0xcccccc)
    this.scene.add(this.ambientLight)

    this.directionalLight = new THREE.DirectionalLight(0xffffff, 0.5)
    this.directionalLight.position.set(1, 1, 0.5).normalize()
    this.directionalLight.castShadow = true
    this.scene.add(this.directionalLight)

    const size = renderer.getSize(new THREE.Vector2())
    this.camera = new THREE.PerspectiveCamera(75, size.x / size.y, 0.1, 1000)

    this.world = new WorldRenderer(this.scene)
    this.entities = new Entities(this.scene)
    this.primitives = new Primitives(this.scene, this.camera)

    this.rain = new Rain(this.scene)
    this.sky = new Sky(this.scene)
    this.precipitation = new Precipitation(this.scene)
    this.skyState = {}
    this.environment = DAYLIGHT

    this.domElement = renderer.domElement
    this.playerHeight = 1.6
    this.isSneaking = false
  }

  // Set the time of day and weather. `timeline` and `dimension` are the game's own data files
  // (data/minecraft/timeline/day.json and data/minecraft/dimension_type/<dimension>.json); `ticks` is the
  // time of day, `rain` and `thunder` the 0..1 levels the server reports. `fogDistance` is in blocks.
  // `precipitation` is how much rain to draw (default: the rain level; pass 0 when the camera is under cover).
  // `moonPhase` is a phase name (see moonPhaseAt) and `gameTime` the world's age in ticks (cloud drift).
  setEnvironment ({ timeline, dimension, ticks, rain = 0, thunder = 0, fogDistance, precipitation = rain, moonPhase = 'full_moon', gameTime = 0 } = {}) {
    const env = timeline ? computeEnvironment({ timeline, dimension, ticks, rain, thunder }) : { ...DAYLIGHT, rain, thunder }
    this.environment = env
    this.scene.background = new THREE.Color(...env.skyColor)
    this.scene.fog = fogDistance ? new THREE.Fog(new THREE.Color(...env.fogColor), fogDistance * 0.6, fogDistance) : null
    const open = lightmapColor(0, 1, env)
    this.world.setEnvironment(env, open)
    // The block world carries its own light. Entities and block entities are lit by the scene's lights:
    // give those the colour the lightmap gives a surface under open sky. Faces keep the game's
    // directional shading (top brightest), which the fixed light direction provides.
    this.ambientLight.color.setRGB(open[0] * 0.8, open[1] * 0.8, open[2] * 0.8)
    this.directionalLight.color.setRGB(open[0], open[1], open[2])
    // With a world to ask where the terrain is, rain and snow are drawn as the game draws them;
    // without one, as plain streaks around the camera
    const columns = this.lightSource && typeof this.lightSource.precipitationAt === 'function'
    this.precipitation.setLevel(columns ? rain : 0)
    this.rain.setLevel(columns ? 0 : precipitation)
    this.skyState = timeline ? { moonPhase, gameTime } : null
    return env
  }

  resetAll () {
    this.world.resetWorld()
    this.entities.clear()
    this.primitives.clear()
  }

  setVersion (version) {
    const assetsVersion = getVersion(version)
    if (assetsVersion === null) {
      const msg = `${version} is not supported`
      window.alert(msg)
      console.log(msg)
      return false
    }
    console.log(`Using version: ${version} (assets: ${assetsVersion})`)
    this.version = version
    this.world.setVersion(version, assetsVersion)
    this.entities.setVersion(assetsVersion)
    this.sky.setVersion(assetsVersion)
    this.precipitation.setVersion(assetsVersion)
    this.primitives.clear()
    return true
  }

  addColumn (x, z, chunk) {
    this.world.addColumn(x, z, chunk)
  }

  removeColumn (x, z) {
    this.world.removeColumn(x, z)
  }

  setBlockStateId (pos, stateId) {
    this.world.setBlockStateId(pos, stateId)
  }

  updateEntity (e) {
    this.entities.update(e)
  }

  updatePrimitive (p) {
    this.primitives.update(p)
  }

  setFirstPersonCamera (pos, yaw, pitch) {
    if (pos) {
      let y = pos.y + this.playerHeight
      if (this.isSneaking) y -= 0.3
      new TWEEN.Tween(this.camera.position).to({ x: pos.x, y, z: pos.z }, 50).start()
    }
    this.camera.rotation.set(pitch, yaw, 0, 'ZYX')
  }

  // Keep a copy of the world in the viewer itself, fed by the same events that feed the mesher. With it
  // the viewer needs nothing more from where the bot runs than plain events: it finds block entities,
  // relights around block changes, lights entities and places rain from its own copy. For a viewer in
  // another thread or process than the bot (see lib/renderProcess.js); pair it with a WorldView created
  // with { blockEntities: false, relight: false, lightPackets: true }.
  useLocalWorld () {
    const { World } = require('./world')
    const { isBlockEntity } = require('./blockEntities')
    const world = new World(this.version)
    this.localWorld = world
    this.relightQueue = new Map()
    this.lightSource = {
      lightAt: (pos) => world.lightAt(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)),
      precipitationAt: (x, z) => world.precipitationAt(x, z)
    }
    this.localWorldHandlers = {
      loadChunk: ({ x, z, chunk }) => {
        world.addColumn(x, z, chunk)
        for (const found of world.blockEntitiesIn(x, z, isBlockEntity)) this.world.blockEntities.setBlock(found.pos, found.name, found.properties)
      },
      unloadChunk: ({ x, z }) => world.removeColumn(x, z),
      blockUpdate: (update) => this.applyBlockUpdates([update]),
      blockUpdates: (updates) => this.applyBlockUpdates(updates),
      // the server's own light for a column (ClientboundLightUpdatePacket), applied to the copy and
      // passed on to the mesher
      lightPacket: (packet) => {
        const x = packet.chunkX * 16
        const z = packet.chunkZ * 16
        const column = world.getColumn(x, z)
        if (!column || typeof column.loadParsedLight !== 'function') return
        column.loadParsedLight(packet.skyLight, packet.blockLight, packet.skyLightMask, packet.blockLightMask, packet.emptySkyLightMask, packet.emptyBlockLightMask)
        column._skyTop = undefined
        const { lightSections } = require('./worldView')
        this.world.updateColumnLight(x, z, column.toJson(), lightSections(packet.skyLightMask, packet.blockLightMask, packet.emptySkyLightMask, packet.emptyBlockLightMask))
      }
    }
  }

  // Apply block changes to the viewer's own world copy and to the mesher, as one batch (needs
  // useLocalWorld). The blocks change at once. Light is recomputed here, not in every mesher worker, and
  // not at once: the changes that can alter light are noted, and relightPending() works them off, so
  // that a flood of changes costs bounded time per call and nearby changes are relit together.
  applyBlockUpdates (updates) {
    const world = this.localWorld
    const { isBlockEntity } = require('./blockEntities')
    const applied = []
    let noted = 0
    for (const update of updates) {
      const x = Math.floor(update.pos.x)
      const y = Math.floor(update.pos.y)
      const z = Math.floor(update.pos.z)
      const before = world.stateAt(x, y, z)
      if (before === undefined || before === update.stateId) continue // not loaded here, or no change
      const at = new Vec3(x, y, z)
      world.setBlockStateId(at, update.stateId, false)
      applied.push({ pos: { x, y, z }, stateId: update.stateId })
      if (world.changesLight(before, update.stateId)) {
        // grouped by the 16-block cell they lie in, so that a group is relit in one pass
        const cell = `${x >> 4},${y >> 4},${z >> 4}`
        let group = this.relightQueue.get(cell)
        if (!group) {
          group = new Map()
          this.relightQueue.set(cell, group)
        }
        group.set(`${x},${y},${z}`, [x, y, z])
        noted++
      }
      const was = world.blocksByStateId[before]
      const now = world.blocksByStateId[update.stateId]
      if (was && isBlockEntity(was.name)) this.world.blockEntities.removeBlock({ x, y, z })
      if (now && isBlockEntity(now.name)) {
        const block = world.getBlock(at)
        this.world.blockEntities.setBlock({ x, y, z }, now.name, block?.getProperties ? block.getProperties() : {})
      }
    }
    this.world.applyBlockUpdates(applied, [])
    return { applied: applied.length, relit: noted }
  }

  // Relight around noted block changes for at most `budgetMs`, the groups nearest `near` ({x, y, z},
  // default the camera) first, and hand the new light to the mesher. Returns how many groups remain.
  relightPending (budgetMs = Infinity, near = this.camera.position) {
    if (!this.relightQueue || this.relightQueue.size === 0) return 0
    const until = performance.now() + budgetMs
    const order = [...this.relightQueue.keys()].map((cell) => {
      const [cx, cy, cz] = cell.split(',').map(Number)
      return { cell, distance: Math.hypot(cx * 16 + 8 - near.x, cy * 16 + 8 - near.y, cz * 16 + 8 - near.z) }
    }).sort((a, b) => a.distance - b.distance)
    for (const { cell } of order) {
      const light = []
      this.localWorld.relightPositions([...this.relightQueue.get(cell).values()], light)
      this.relightQueue.delete(cell)
      this.world.applyBlockUpdates([], light)
      if (performance.now() >= until) break
    }
    return this.relightQueue.size
  }

  // The colour entity materials are multiplied by at a position: the lightmap there, with the colour
  // the scene lights already carry (that of open sky) divided out
  entityLightAt (pos) {
    const light = this.lightSource && this.lightSource.lightAt(pos)
    if (!light) return null
    const env = this.environment
    const local = lightmapColor(light.block / 15, light.sky / 15, env)
    const open = lightmapColor(0, 1, env)
    return local.map((c, i) => c / Math.max(open[i], 0.001))
  }

  listen (emitter) {
    if (this.localWorldHandlers) {
      for (const [name, handler] of Object.entries(this.localWorldHandlers)) emitter.on(name, handler)
    } else if (typeof emitter.lightAt === 'function') {
      this.lightSource = emitter
    }
    emitter.on('entity', (e) => {
      this.updateEntity(e)
    })

    emitter.on('primitive', (p) => {
      this.updatePrimitive(p)
    })

    emitter.on('loadChunk', ({ x, z, chunk }) => {
      this.addColumn(x, z, chunk)
    })

    emitter.on('unloadChunk', ({ x, z }) => {
      this.removeColumn(x, z)
    })

    emitter.on('lightUpdate', ({ x, z, chunk, sections }) => {
      this.world.updateColumnLight(x, z, chunk, sections)
    })

    // (with its own world copy the viewer applies block changes itself, in applyBlockUpdates)
    if (!this.localWorld) {
      emitter.on('blockUpdate', ({ pos, stateId }) => {
        this.setBlockStateId(new Vec3(pos.x, pos.y, pos.z), stateId)
      })
    }

    emitter.on('blockEntity', ({ pos, name, properties }) => {
      this.world.blockEntities.setBlock(pos, name, properties)
    })

    emitter.on('removeBlockEntity', ({ pos }) => {
      this.world.blockEntities.removeBlock(pos)
    })

    this.domElement.addEventListener('pointerdown', (evt) => {
      const raycaster = new THREE.Raycaster()
      const mouse = new THREE.Vector2()
      mouse.x = (evt.clientX / this.domElement.clientWidth) * 2 - 1
      mouse.y = -(evt.clientY / this.domElement.clientHeight) * 2 + 1
      raycaster.setFromCamera(mouse, this.camera)
      const ray = raycaster.ray
      emitter.emit('mouseClick', { origin: ray.origin, direction: ray.direction, button: evt.button })
    })
  }

  update () {
    TWEEN.update()
    this.world.update()
    this.entities.animate()
    if (this.lightSource) this.entities.setLight((pos) => this.entityLightAt(pos))
    this.rain.update(this.camera)
    if (this.precipitation.level > 0) {
      this.precipitation.update(this.camera, (x, z) => this.lightSource.precipitationAt(x, z), this.skyState?.gameTime ?? 0, lightmapColor(0, 1, this.environment))
    }
    if (this.skyState) this.sky.update(this.camera, this.environment, this.skyState)
  }

  async waitForChunksToRender () {
    await this.world.waitForChunksToRender()
  }
}

module.exports = { Viewer }
