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
    if (typeof emitter.lightAt === 'function') this.lightSource = emitter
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

    emitter.on('blockUpdate', ({ pos, stateId }) => {
      this.setBlockStateId(new Vec3(pos.x, pos.y, pos.z), stateId)
    })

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
