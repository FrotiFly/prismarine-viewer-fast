const THREE = require('three')
const TWEEN = require('@tweenjs/tween.js')
const { WorldRenderer } = require('./worldrenderer')
const { Entities } = require('./entities')
const { Primitives } = require('./primitives')
const { getVersion } = require('./version')
const { Vec3 } = require('vec3')
const { computeEnvironment, computeFog, lightmapColor, DAYLIGHT, effectsLight } = require('./environment')
const { flashedEnvironment } = require('./lightning')
const { ParticleEngine } = require('./particles')
const { campfireTick } = require('./ambient')
const { precipitationAt: precipitationKindAt } = require('./biomeTemperature')

// A normally spread number (java.util.Random.nextGaussian's kind)
function gaussian () {
  let u = 0
  while (u === 0) u = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random())
}
const { installShading, fogUniforms, setEntityLights } = require('./shading')
const { EntityOutline } = require('./outline')
const { animateGlint, gameData, gameEntity, buildLayers } = require('./gameModels')
const { Sky } = require('./sky')
const { Precipitation } = require('./precipitation')

// What the camera is in, for the fog: { inWater, inFluid ('lava' or 'powder_snow') } (Camera.getFluidInCamera)
function cameraFluid (lightSource, position) {
  if (!lightSource) return { inWater: false }
  if (typeof lightSource.fogTypeAt === 'function') {
    const kind = lightSource.fogTypeAt(position)
    return { inWater: kind === 'water', inFluid: kind === 'lava' || kind === 'powder_snow' ? kind : undefined }
  }
  return { inWater: typeof lightSource.inWater === 'function' ? lightSource.inWater(position) : false }
}

class Viewer {
  // workers: how many threads mesh the terrain (2 unless given). Each holds a copy of the world;
  // four loaded a view of 121 columns no sooner, in Node or in a browser.
  constructor (renderer, { workers } = {}) {
    // the game's fog and its lighting of entities, for every material (see shading.js)
    installShading(THREE)
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color('lightblue')

    // Nothing the viewer itself draws is lit by these (terrain is unlit, entities take the game's two
    // fixed lights from shading.js); they are here for whatever else is put in the scene.
    this.ambientLight = new THREE.AmbientLight(0xcccccc)
    this.scene.add(this.ambientLight)

    this.directionalLight = new THREE.DirectionalLight(0xffffff, 0.5)
    this.directionalLight.position.set(1, 1, 0.5).normalize()
    this.scene.add(this.directionalLight)

    const size = renderer.getSize(new THREE.Vector2())
    this.camera = new THREE.PerspectiveCamera(75, size.x / size.y, 0.05, 1000) // (Camera.PROJECTION_Z_NEAR)

    this.world = new WorldRenderer(this.scene, workers)
    renderer.setTransparentSort?.(this.world.drawOrder())
    // Who knows the light and the weather at a place: the bot's world or a copy here where there is one (listen,
    // useLocalWorld), else the mesher's workers, a moment later
    this.lightSource = this.world.asked
    this.entities = new Entities(this.scene)
    this.primitives = new Primitives(this.scene, this.camera)

    this.sky = new Sky(this.scene)
    this.precipitation = new Precipitation(this.scene)
    this.skyState = {}
    this.environment = DAYLIGHT
    this.fogSettings = null
    this.fog = null
    this.environmentInputs = null
    this.biomeColors = null
    this.cameraBiome = undefined

    this.domElement = renderer.domElement
    this.playerHeight = 1.6
    this.isSneaking = false
    this._fogForward = new THREE.Vector3()
    this._fogInput = { renderDistance: 0, flat: false, waterVision: 1, minY: 0, effects: null, forward: [0, 0, 0], inWater: false, inFluid: undefined, spectator: false, rainFog: 0, cameraY: 0 }
    this._skyOptions = { moonPhase: 'full_moon', gameTime: 0, clouds: true, fog: null, darkDisc: false }
    this._nearestPlayerCb = (x, y, z) => this.nearestPlayer(x, y, z)
    this._entityLightCb = (pos, emission) => this.entityLightAt(pos, emission)
    this._weatherLightScratch = { x: 0, y: 0, z: 0 }
    this._weatherPrecipCb = (x, z) => {
      const weather = typeof this.lightSource.precipitationAt === 'function' ? this.lightSource : this.world.asked
      return weather.precipitationAt(x, z)
    }
    this._weatherLightCb = (x, y, z) => {
      const p = this._weatherLightScratch
      p.x = x; p.y = y; p.z = z
      return this.lightSource.lightAt(p)
    }
    this._weatherColorCb = (block, sky) => lightmapColor(block / 15, sky / 15, this.environment)
  }

  // Set the time of day and weather. `timeline` and `dimension` are the game's own data files
  // (data/minecraft/timeline/day.json and data/minecraft/dimension_type/<dimension>.json); `ticks` is the
  // time of day, `rain` and `thunder` the 0..1 levels the server reports. `fogDistance` is the render
  // distance in blocks: the fog is the game's for that render distance (without it there is none).
  // `moonPhase` is a phase name (see moonPhaseAt) and `gameTime` the world's age in ticks (cloud drift).
  // `mipmaps`: the game's Mipmap Levels, how many smaller levels of its textures terrain is drawn with far off
  // (0 to 4, 4 by default as in the game).
  // `clouds`: 'fast' (or true, the default) or 'fancy' as the game's Clouds option draws them, false for
  // none (Off); `animationTicks` holds animated
  // textures at that tick instead of running them on the clock (0: their first frame).
  // `flat`: the world is superflat (its fog does not darken towards the bottom of the world);
  // `waterVision`: 0..1, how far the eyes have adapted under water (the game takes 30 s to reach 1);
  // `smoothLighting: false` is the game's Smooth Lighting: Off; `nameTags: false` hides the names of players on no team,
  // as the game does with the HUD hidden.
  // `weatherTicks`: the tick the rain and the snow stand at (default: `gameTime`, so they fall as it advances).
  // `hold`: with `animationTicks`, the moment everything that moves is held at: { age, attack, hurt, walk, ... }
  // (Entities.hold) and { lid, bell, pot, book } (BlockEntities.hold).
  // `biome`: the biome the camera is in, for a viewer without a world of its own to ask (the browser page).
  // `particles`: the game's Particles option, 'all' (the game's own default), 'decreased' or 'minimal'.
  setEnvironment ({ timeline, dimension, ticks, rain = 0, thunder = 0, fogDistance, moonPhase = 'full_moon', gameTime = 0, clouds = true, animationTicks, weatherTicks, flat = false, waterVision = 1, smoothLighting = true, nameTags = true, hold, biome, effects = {}, spectator = false, mipmaps, particles = 'all' } = {}) {
    this.particleOption = particles
    this.particles?.setOption(particles)
    this.environmentInputs = timeline ? { timeline, dimension, ticks, rain, thunder } : null
    this.plainWeather = { rain, thunder }
    this.cameraBiome = biome ?? this.biomeAtCamera()
    // (and what the camera player's effects do to the light: night vision, darkness)
    this.effectsEnvironment = effectsLight(effects, gameTime)
    const env = this.environmentNow()
    this.environment = env
    // Options.updateEntityViewScale: render distance over 8 chunks, between 1 and 2.5 (Entity Distance at 100%)
    if (fogDistance) this.entities.viewScale = Math.min(2.5, Math.max(1, fogDistance / 16 / 8))
    // (the game's Mipmap Levels, 0 to 4: 4 unless told)
    if (mipmaps !== undefined) this.world.setMipmapLevels?.(mipmaps)
    // (the game draws no section further above or below the camera's than the render distance)
    this.world.setVerticalRange?.(fogDistance ? Math.round(fogDistance / 16) : undefined)
    const fogEffects = { nightVision: env.nightVision, blindness: effects.blindness, darkness: env.darkness }
    this.fogSettings = fogDistance ? { renderDistance: fogDistance / 16, flat, waterVision, minY: this.world.minY, effects: fogEffects } : null
    this.world.setEnvironment(env)
    this.world.setSmoothLighting(smoothLighting)
    // (the dimension's shades of faces, and the lights entities are lit by: Lighting.updateLevel)
    this.world.setCardinalLight?.(env.cardinalLight ?? 'default')
    setEntityLights(env.cardinalLight ?? 'default')
    this.entities.nameTags = nameTags
    // (a spectator's camera sees invisible entities, see-through)
    this.entities.setSpectatorCamera?.(spectator)
    this.entities.piglinsZombify = dimension?.attributes?.['minecraft:gameplay/piglins_zombify'] ?? true
    this.precipitation.setLevel(rain)
    this.skyState = timeline ? { moonPhase, gameTime, clouds } : null
    this.world.animationTicks = animationTicks
    // (with the animated textures held at a moment, dropped items are held at the start of their spin)
    this.entities.stillItems = animationTicks !== undefined
    this.entities.hold = hold ?? null
    if (this.world.blockEntities) {
      Object.assign(this.world.blockEntities, { still: animationTicks !== undefined, hold: hold ?? null })
      this.world.blockEntities.setGameTime(gameTime)
    }
    this.weatherTicks = weatherTicks
    this.updateFog()
    return env
  }

  // The colours each biome gives the world, from the game's biome files: a table from biomes.js's
  // biomeTable() (grass, leaves and water by biome; the sky's and the water fog's colour by the biome
  // the camera is in). Without one, tints come from older game data and the sky is the dimension's.
  // Set it before columns are added.
  setBiomes (table) {
    this.biomeColors = table
    this.world.setBiomeColors(table)
  }

  // The name of the biome the camera is in, when the viewer has a world to ask
  biomeAtCamera () {
    if (!this.lightSource || typeof this.lightSource.biomeAt !== 'function') return undefined
    return this.lightSource.biomeAt(this.camera.position)
  }

  // The particles there are, once the game's sprite sets are loaded (the models file's): ticked, and laid out
  // facing the camera
  animateParticles () {
    if (!this.particles) {
      const sprites = gameData()?.particleSprites
      if (!sprites || !this.assetsVersion) return
      this.particles = new ParticleEngine(this.scene, this.assetsVersion, sprites, {
        levelsAt: (x, y, z) => this.lightSource?.lightAt({ x, y, z }) ?? null,
        shapesAt: (x, y, z) => this.lightSource?.shapesAt?.(x, y, z) ?? null,
        fluidAt: (x, y, z) => this.lightSource?.fluidAt?.(x, y, z) ?? null,
        // (the mesher's workers know the block models, wherever the world is)
        particleOf: (stateId, x, y, z) => this.world.asked?.particleOf(stateId, x, y, z) ?? null,
        entityBox: (id) => this.entityBox(id),
        color: (block, sky) => lightmapColor(block / 15, sky / 15, this.environment)
      })
      this.particles.setOption(this.particleOption)
      this.particlesAt = performance.now()
      this.world.onAmbient = (spawns) => {
        for (const [kind, x, y, z, xd, yd, zd, data] of spawns) this.particles?.addParticle(kind, x, y, z, xd, yd, zd, { data })
      }
    }
    this.particles.setBlockAtlas(this.world.atlas)
    // (at the world's tick rate; not at all while it is frozen, as the client neither ticks its particles nor
    // has blocks give any off then: Minecraft.isLevelRunningNormally)
    const now = performance.now()
    const { rate = 20, frozen = false } = this.ticking ?? {}
    const ticks = frozen ? 0 : this.particles.advance((now - this.particlesAt) * rate / 1000)
    this.particlesAt = now
    if (ticks > 0) {
      // (what blocks give off, but at Minimal, where none of it is shown; a lit campfire's smoke, always)
      if (this.particleOption !== 'minimal') {
        // (Level.isThundering: thunder over 0.9; the world's age, as last told, and the ticks since)
        this.ambientTicks = (this.ambientTicks ?? 0) + ticks
        this.world.askAmbient?.(this.camera.position, ticks, {
          skyDarken: Math.floor(15 - (this.environment?.skyLightLevel ?? 15)),
          thundering: (this.environment?.thunder ?? 0) > 0.9,
          gameTime: (this.skyState?.gameTime ?? 0) + this.ambientTicks
        })
      }
      const add = (kind, x, y, z, xd, yd, zd, options) => this.particles.addParticle(kind, x, y, z, xd, yd, zd, options)
      for (let i = 0; i < ticks; i++) this.rainSplashes()
      for (let i = 0; i < ticks; i++) this.effectSwirls()
      for (let i = 0; i < ticks; i++) this.eatingBits()
      for (let i = 0; i < ticks; i++) this.rocketTrails()
      for (let i = 0; i < ticks; i++) {
        const meshes = this.world.blockEntities?.meshes
        if (meshes) {
          for (const key in meshes) {
            const group = meshes[key]
            if (!group.blockName || !group.blockName.endsWith('campfire') || !(group.properties?.lit === true || group.properties?.lit === 'true') || !group.lightAt) continue
            const signal = group.properties.signal_fire === true || group.properties.signal_fire === 'true'
            campfireTick({ x: group.lightAt.x - 0.5, y: group.lightAt.y - 0.5, z: group.lightAt.z - 0.5 }, { signal, facing: group.properties.facing, cooking: group.cooking ?? [] }, add)
          }
        }
      }
    }
    this.particles.draw(this.camera)
  }

  // An elder guardian's face before the camera for a second and a half (ElderGuardianParticle, drawn by
  // ElderGuardianParticleGroup): its model as it is made, fully lit, tilting up past the eyes, fading in and out
  elderGuardian () {
    const entry = gameEntity('elder_guardian')
    if (!entry || !this.assetsVersion) return
    const model = { parts: {}, moving: [], posed: [] }
    const owned = []
    const geometries = []
    const layers = entry.layers.filter((layer) => layer.root).map((layer) => ({ ...layer, rt: 'entity_translucent' }))
    const identity = new THREE.Matrix4().toArray()
    const mesh = buildLayers(layers, this.assetsVersion, model, owned, geometries, layers.map(() => identity))
    const holder = new THREE.Group()
    holder.matrixAutoUpdate = false
    holder.add(mesh)
    holder.renderOrder = 3
    holder.dispose = () => {
      for (const material of owned) material.dispose()
      for (const geometry of geometries) geometry.dispose()
    }
    this.scene.add(holder)
    ;(this.faces ??= []).push({ holder, owned, age: 0, startedAt: performance.now() })
  }

  // Place the elder guardians' faces before the camera, at their age (the world's ticks, held while it is frozen)
  placeFaces () {
    if (!this.faces?.length) return
    const now = performance.now()
    const { rate = 20, frozen = false } = this.ticking ?? {}
    this.faces = this.faces.filter((face) => {
      if (!frozen) face.age += (now - (face.at ?? face.startedAt)) * rate / 1000
      face.at = now
      if (face.age >= 30) {
        this.scene.remove(face.holder)
        face.holder.dispose()
        return false
      }
      const ageScale = face.age / 30
      for (const material of face.owned) {
        material.transparent = true
        material.opacity = 0.05 + 0.5 * Math.sin(ageScale * Math.PI)
        material.color.setRGB(1, 1, 1)
      }
      const s = 0.42553192
      face.holder.matrix.compose(this.camera.position, this.camera.quaternion, new THREE.Vector3(1, 1, 1))
        .multiply(new THREE.Matrix4().makeRotationX((60 - 150 * ageScale) * Math.PI / 180))
        .multiply(new THREE.Matrix4().makeScale(s, -s, -s))
        .multiply(new THREE.Matrix4().makeTranslation(0, -0.56, 3.5))
      face.holder.matrixWorldNeedsUpdate = true
      return true
    })
  }

  // Where an entity is and how big, as the game's particles about it take it: { x, y, z, width, height } or null
  entityBox (id) {
    const mesh = this.entities.entities[id]
    const known = this.entities.known?.[id]
    if (!mesh) return null
    const eye = mesh.modelKey ? gameEntity(mesh.modelKey)?.eye : undefined
    return { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z, width: known?.width ?? 0.6, height: known?.height ?? 1.8, eye }
  }

  // The swirls about whoever is under an effect, a tick's (LivingEntity.tickEffects): one in four ticks, of a kind
  // of theirs at random, anywhere in the middle of their box; fewer for the invisible, and for faint effects
  effectSwirls () {
    for (const [id, record] of Object.entries(this.entities.known ?? {})) {
      const swirls = record.meta?.effect_particles
      if (!Array.isArray(swirls) || swirls.length === 0) continue
      const invisible = typeof record.meta.shared_flags === 'number' && (record.meta.shared_flags & 0x20) !== 0
      if (Math.floor(Math.random() * (invisible ? 15 : 4) * (record.meta.effect_ambience ? 5 : 1)) !== 0) continue
      const box = this.entityBox(id)
      if (!box) continue
      const { kind, data } = swirls[Math.floor(Math.random() * swirls.length)]
      if (!kind) continue
      this.particles.addParticle(kind,
        box.x + box.width * (2 * Math.random() - 1) * 0.5, box.y + box.height * Math.random(), box.z + box.width * (2 * Math.random() - 1) * 0.5,
        1, 1, 1, { data })
    }
  }

  // The bits of what is being eaten, a tick's (Consumable.shouldEmitParticlesAndSounds, emitParticlesAndSounds): five
  // every fourth tick once the first fifth or so of the eating is over, for what throws bits (the models file's
  // consumables: [ticks, animation, bits])
  eatingBits () {
    const consumables = gameData()?.consumables
    if (!consumables) return
    for (const [id, mesh] of Object.entries(this.entities.entities)) {
      const living = mesh.living
      const record = this.entities.known?.[id]
      if (!living?.using || !record) continue
      const slot = record.equipment?.[living.using === 'off' ? 1 : 0]
      const item = slot ? (typeof slot === 'string' ? slot : slot.name) : null
      const [ticks, , bits] = consumables[item] ?? []
      if (!bits) continue
      const remaining = ticks - Math.floor(living.useTicks)
      if (!(ticks - remaining > Math.floor(ticks * 0.21875) && remaining % 4 === 0) || living.bitsAt === living.useTicks) continue
      living.bitsAt = living.useTicks
      const box = this.entityBox(id)
      if (box) this.particles.itemBits(item, box, 180 - (record.headYaw ?? record.yaw ?? 0) * 180 / Math.PI, -(record.pitch ?? 0) * 180 / Math.PI)
    }
  }

  // The sparks a firework rocket leaves behind as it flies, every tick (FireworkRocketEntity.tick): falling back
  // at half the speed it rises
  rocketTrails () {
    for (const [id, mesh] of Object.entries(this.entities.entities)) {
      if (this.entities.known?.[id]?.name !== 'firework_rocket') continue
      const p = mesh.position
      const yd = mesh.rocketY === undefined ? 0 : p.y - mesh.rocketY
      mesh.rocketY = p.y
      this.particles.addParticle('firework', p.x, p.y, p.z, gaussian() * 0.05, -yd * 0.5, gaussian() * 0.05)
    }
  }

  // Drops of rain splashing where it lands around the camera, a tick's (WeatherEffectRenderer.tickRainParticles):
  // some 99 a tick in full rain within ten blocks (the game's Weather Radius), half at Decreased, none at Minimal,
  // where the ground is within ten blocks up or down and rain (not snow) falls on it; smoke off lava
  rainSplashes () {
    const rain = this.environment?.rain ?? 0
    if (!(rain > 0) || this.particleOption === 'minimal' || !this.lightSource?.precipitationAt) return
    const radius = 10
    const diameter = radius * 2 + 1
    const count = Math.floor(0.225 * diameter * diameter * rain * rain) / (this.particleOption === 'decreased' ? 2 : 1)
    const cx = Math.floor(this.camera.position.x)
    const cy = Math.floor(this.camera.position.y)
    const cz = Math.floor(this.camera.position.z)
    const seaLevel = this.seaLevel ?? (this.fogSettings && this.fogSettings.flat ? -63 : 63)
    for (let i = 0; i < count; i++) {
      const x = cx + Math.floor(Math.random() * diameter) - radius
      const z = cz + Math.floor(Math.random() * diameter) - radius
      const column = this.lightSource.precipitationAt(x, z)
      if (!column || column.top <= this.world.minY || Math.abs(column.top - cy) > 10) continue
      if (precipitationKindAt(column.biome, x, column.top, z, seaLevel) !== 'rain') continue
      const y = column.top - 1
      const bx = Math.random()
      const bz = Math.random()
      // (on the top of what is there, or of what fills it)
      let top = 0
      for (const box of this.lightSource.shapesAt?.(x, y, z) ?? []) if (bx >= box[0] && bx <= box[3] && bz >= box[2] && bz <= box[5]) top = Math.max(top, box[4])
      const fluid = this.lightSource.fluidAt?.(x, y, z)
      if (fluid) top = Math.max(top, fluid.level)
      this.particles.addParticle(fluid?.kind === 'lava' ? 'smoke' : 'rain', x + bx, y + top, z + bz, 0, 0, 0)
    }
  }

  // The environment as it is now: the time's, the weather's and the biome's the camera is in, the sky as a bolt
  // of lightning flashes it, and what the camera player's effects do to the light
  environmentNow () {
    let env = this.environmentInputs ? computeEnvironment({ ...this.environmentInputs, biome: this.biomeColors?.[this.cameraBiome] }) : { ...DAYLIGHT, ...this.plainWeather }
    if (this.skyFlash) env = flashedEnvironment(env)
    return { ...env, ...this.effectsEnvironment }
  }

  // The environment again when the camera has moved into another biome (the sky's colour is the biome's)
  followBiome () {
    if (!this.biomeColors || !this.environmentInputs) return
    // (without a world to ask, the biome is the one setEnvironment was told)
    if (!this.lightSource || typeof this.lightSource.biomeAt !== 'function') return
    const biome = this.biomeAtCamera()
    if (biome === this.cameraBiome) return
    this.cameraBiome = biome
    this.environment = this.environmentNow()
    this.world.setEnvironment(this.environment)
  }

  // The environment again when lightning starts or stops flashing the sky
  followFlash () {
    const flashing = !!this.entities.skyFlashing
    if (flashing === !!this.skyFlash || !this.environment) return
    this.skyFlash = flashing
    this.environment = this.environmentNow()
    this.world.setEnvironment(this.environment)
  }

  // The fog and the background for where the camera is now and where it looks (FogRenderer.setupFog):
  // the fog takes the sunrise colour towards the sun, thickens in rain under open sky, and is the
  // water's when the camera is in water.
  updateFog () {
    const env = this.environment
    if (!this.fogSettings) {
      if (!this.scene.background || !this.scene.background.isColor) this.scene.background = new THREE.Color()
      const sc = env.skyColor
      this.scene.background.setRGB(sc[0], sc[1], sc[2])
      this.scene.fog = null
      this.fog = null
      return
    }
    const position = this.camera.position
    const forward = this.camera.getWorldDirection(this._fogForward)
    const light = this.lightSource ? this.lightSource.lightAt(position) : null
    // (not known yet: as it was a moment ago)
    if (light) this.skyAtCamera = light.sky
    const openSky = Math.min(1, Math.max(0, ((this.skyAtCamera ?? 15) - 8) / 7))
    const fluid = cameraFluid(this.lightSource, position)
    const input = this._fogInput
    input.renderDistance = this.fogSettings.renderDistance
    input.flat = this.fogSettings.flat
    input.waterVision = this.fogSettings.waterVision
    input.minY = this.fogSettings.minY
    input.effects = this.fogSettings.effects
    input.forward[0] = forward.x
    input.forward[1] = forward.y
    input.forward[2] = forward.z
    input.inWater = fluid.inWater
    input.inFluid = fluid.inFluid
    input.spectator = this.entities.spectatorCamera
    input.rainFog = (env.rain ?? 0) * openSky
    input.cameraY = position.y
    const fog = computeFog(env, input)
    this.fog = fog
    if (!this.scene.fog) this.scene.fog = new THREE.Fog(0xffffff, 1, 2)
    const fc = fog.color
    this.scene.fog.color.setRGB(fc[0], fc[1], fc[2])
    this.scene.fog.near = fog.renderDistanceStart
    this.scene.fog.far = fog.renderDistanceEnd
    fogUniforms.mcFogEnv.value.set(fog.environmentalStart, fog.environmentalEnd)
    if (!this.scene.background || !this.scene.background.isColor) this.scene.background = new THREE.Color()
    this.scene.background.setRGB(fc[0], fc[1], fc[2])
  }

  // Draw the frame with a WebGLRenderer, and over it the outlines of what glows (outline.js)
  render (renderer) {
    renderer.render(this.scene, this.camera)
    const glowing = this.entities.glowing()
    if (glowing.length > 0) {
      if (!this.outline) this.outline = new EntityOutline()
      this.outline.render(renderer, this.camera, glowing)
    }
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
    this.assetsVersion = assetsVersion
    if (this.particles) {
      this.scene.remove(...Object.values(this.particles.meshes))
      this.particles = null
    }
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
    this.firstPerson = true
    if (pos) {
      let y = pos.y + this.playerHeight
      if (this.isSneaking) y -= 0.3
      new TWEEN.Tween(this.camera.position).to({ x: pos.x, y, z: pos.z }, 50).start()
    }
    this.camera.rotation.set(pitch, yaw, 0, 'ZYX')
  }

  // The hash of the world's seed, which the login packet carries: biomes then meet as in the game (biomeZoom.js)
  setBiomeZoomSeed (hashedSeed) {
    this.biomeZoomSeed = hashedSeed
    this.world.setBiomeZoomSeed(hashedSeed)
    if (this.localWorld) this.localWorld.setBiomeZoomSeed(hashedSeed)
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
    world.setBiomeZoomSeed(this.biomeZoomSeed)
    this.localWorld = world
    this.relightQueue = new Map()
    this.lightSource = {
      lightAt: (pos) => world.lightAt(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)),
      precipitationAt: (x, z) => world.precipitationAt(x, z),
      inWater: (pos) => world.inWater(pos.x, pos.y, pos.z),
      fogTypeAt: (pos) => world.fogTypeAt(pos.x, pos.y, pos.z),
      biomeAt: (pos) => world.biomeNameAt(pos.x, pos.y, pos.z),
      shapesAt: (x, y, z) => world.shapesAt(Math.floor(x), Math.floor(y), Math.floor(z)),
      fluidAt: (x, y, z) => world.columnAt(Math.floor(x), Math.floor(z)) ? world.fluidAt(x, y, z) ?? false : null
    }
    this.localWorldHandlers = {
      loadChunk: ({ x, z, chunk }) => {
        world.addColumn(x, z, chunk)
        for (const found of world.blockEntitiesIn(x, z, isBlockEntity)) this.world.blockEntities.setBlock(found.pos, found.name, found.properties, found.data)
      },
      unloadChunk: ({ x, z }) => world.removeColumn(x, z),
      blockEntityData: ({ pos, data }) => {
        world.setBlockEntityData(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z), data)
        this.world.blockEntities.setData(pos, data)
      },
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
    const order = []
    for (const cell of this.relightQueue.keys()) {
      const c1 = cell.indexOf(',')
      const c2 = cell.indexOf(',', c1 + 1)
      const dx = Number(cell.slice(0, c1)) * 16 + 8 - near.x
      const dy = Number(cell.slice(c1 + 1, c2)) * 16 + 8 - near.y
      const dz = Number(cell.slice(c2 + 1)) * 16 + 8 - near.z
      order.push({ cell, d2: dx * dx + dy * dy + dz * dz })
    }
    order.sort((a, b) => a.d2 - b.d2)
    for (const { cell } of order) {
      const light = []
      this.localWorld.relightPositions([...this.relightQueue.get(cell).values()], light)
      this.relightQueue.delete(cell)
      this.world.applyBlockUpdates([], light)
      if (performance.now() >= until) break
    }
    return this.relightQueue.size
  }

  // The colour entity materials are multiplied by at a position: the lightmap for the light there
  // (the game lights an entity with the lightmap at the block it stands in)
  // `emission`: the least light it has of its own.
  entityLightAt (pos, emission = 0) {
    const light = this.lightSource && this.lightSource.lightAt(pos)
    if (!light) return null
    return lightmapColor(Math.max(light.block, emission) / 15, Math.max(light.sky, emission) / 15, this.environment)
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

    emitter.on('biomeSeed', ({ hashedSeed }) => this.setBiomeZoomSeed(hashedSeed))
    emitter.on('seaLevel', ({ seaLevel }) => { this.seaLevel = seaLevel })
    emitter.on('particle', (particle) => this.particles?.serverParticles(particle))
    emitter.on('blockBreak', ({ pos, stateId }) => this.particles?.destroyBlock(pos, stateId))
    emitter.on('entityEvent', ({ id, name, event, item, yaw, pitch, explosions }) => this.particles?.entityEvent(event, name, () => this.entityBox(id), { item, yaw, pitch, explosions }))
    emitter.on('elderGuardian', () => this.elderGuardian())
    emitter.on('tickingState', ({ rate = 20, frozen = false } = {}) => { this.ticking = { rate, frozen } })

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

    emitter.on('blockEntity', ({ pos, name, properties, data }) => {
      this.world.blockEntities.setBlock(pos, name, properties, data)
    })
    if (!this.localWorldHandlers) {
      emitter.on('blockEntityData', ({ pos, data }) => {
        this.world.blockEntities.setData(pos, data)
      })
    }

    emitter.on('blockAction', ({ pos, action, param }) => {
      this.world.blockEntities.act(pos, action, param)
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
    this.world.setNearPoint(this.camera.position)
    this.world.update()
    this.world.updateSight(this.camera.position)
    this.world.faceTheCamera(this.camera.position)
    this.entities.animate(this.camera)
    this.animateParticles()
    this.placeFaces()
    this.world.blockEntities.animate(this._nearestPlayerCb)
    // (the glint runs with the time the game has run, times its speed, 0.5 by default; a still picture holds it)
    animateGlint(this.entities.stillItems ? 0 : performance.now() * 0.5 * 8)
    this.world.blockEntities.nearCamera(this.camera.position)
    this.followBiome()
    this.followFlash()
    this.updateFog()
    this.entities.setLight(this._entityLightCb)
    // (whether a swimmer is in water, Entity.isInWater: by the water at its feet, a little up)
    if (!this.entities.inWater) this.entities.inWater = (pos) => typeof this.lightSource?.inWater === 'function' && !!this.lightSource.inWater({ x: pos.x, y: pos.y + 0.1, z: pos.z })
    // (a lead is lit along its length by the light's levels, each turned into a colour by the lightmap)
    if (!this.entities.leashLight) {
      this.entities.leashLight = {
        levels: (pos) => this.lightSource && this.lightSource.lightAt(pos),
        color: this._weatherColorCb
      }
    }
    this.world.blockEntities.setLight(this._entityLightCb)
    if (this.precipitation.level > 0) {
      this.precipitation.update(
        this.camera,
        this._weatherPrecipCb,
        this.weatherTicks ?? this.skyState?.gameTime ?? 0,
        this._weatherLightCb,
        this._weatherColorCb,
        // (the server's, else the game's own: 63, or -63 in a superflat world)
        this.seaLevel ?? (this.fogSettings && this.fogSettings.flat ? -63 : 63)
      )
    }
    this.world.asked.update()
    if (this.skyState) {
      // ClientLevelData.getHorizonHeight: 63, or the bottom of a superflat world
      const horizon = this.fogSettings && this.fogSettings.flat ? this.world.minY : 63
      const opts = this._skyOptions
      opts.moonPhase = this.skyState.moonPhase
      opts.gameTime = this.skyState.gameTime
      opts.clouds = this.skyState.clouds
      opts.fog = this.fog
      opts.darkDisc = this.camera.position.y < horizon
      this.sky.update(this.camera, this.environment, opts)
    }
  }

  // Where the nearest player within three blocks of a place stands from it, as [x, z], or null
  // (Level.getNearestPlayer, as the enchanting table's book asks). In the first person the camera is one.
  nearestPlayer (x, y, z) {
    const players = this.entities.players()
    let nearestX = 0
    let nearestZ = 0
    let found = false
    let leastSq = 9
    for (let i = 0; i < players.length; i++) {
      const at = players[i]
      const dx = at.x - x
      const dy = at.y - y
      const dz = at.z - z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < leastSq) {
        leastSq = d2
        nearestX = dx
        nearestZ = dz
        found = true
      }
    }
    if (this.firstPerson) {
      const dx = this.camera.position.x - x
      const dy = this.camera.position.y - this.playerHeight - y
      const dz = this.camera.position.z - z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < leastSq) {
        nearestX = dx
        nearestZ = dz
        found = true
      }
    }
    return found ? [nearestX, nearestZ] : null
  }

  async waitForChunksToRender () {
    await this.world.waitForChunksToRender()
  }
}

module.exports = { Viewer }
