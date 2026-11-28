const THREE = require('three')
const { loadTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')

// The sun, the moon, the stars and the clouds, as the game's SkyRenderer and CloudRenderer place them.
// Everything celestial sits on a sphere of radius 100 around the camera: the sky is first turned -90
// degrees about the vertical, then each body is turned about the x axis by its own angle (the sun_angle,
// moon_angle and star_angle tracks of the day timeline) and drawn straight overhead at that turn.
const DISTANCE = 100
const SUN_HALF_SIZE = 30
const MOON_HALF_SIZE = 20
const STAR_COUNT = 1500
const STAR_SEED = 10842n
// CloudRenderer: one pixel of clouds.png is a cell 12 blocks wide; the layer drifts 0.03 blocks a tick
const CLOUD_CELL = 12
const CLOUD_DRIFT = 0.03
const CLOUD_Z_OFFSET = 3.96

// java.util.Random (the game's LegacyRandomSource), to put the stars where the game puts them
function javaRandom (seed) {
  const mask = (1n << 48n) - 1n
  let state = (seed ^ 0x5DEECE66Dn) & mask
  const next = (bits) => {
    state = (state * 0x5DEECE66Dn + 0xBn) & mask
    return Number(state >> (48n - BigInt(bits)))
  }
  return {
    nextFloat: () => next(24) / (1 << 24),
    nextDouble: () => (next(26) * 134217728 + next(27)) / 9007199254740992
  }
}

// SkyRenderer.buildStars: 1500 tries from seed 10842, each a point in the cube kept when it lies inside
// the unit sphere (and not at its centre), pushed out to the sky's radius. Returns [x, y, z, size, ...].
function starPositions () {
  const random = javaRandom(STAR_SEED)
  const stars = []
  for (let i = 0; i < STAR_COUNT; i++) {
    const x = random.nextFloat() * 2 - 1
    const y = random.nextFloat() * 2 - 1
    const z = random.nextFloat() * 2 - 1
    const size = 0.15 + random.nextFloat() * 0.1
    const lengthSquared = x * x + y * y + z * z
    if (lengthSquared <= 0.010000001 || lengthSquared >= 1) continue
    const scale = DISTANCE / Math.sqrt(lengthSquared)
    stars.push(x * scale, y * scale, z * scale, size)
    random.nextDouble() // the star's spin about its own direction, which a point does not show
  }
  return stars
}

// The direction a body is seen in for an angle in degrees: overhead at 0, towards -x (west) at 90
function celestialDirection (angleDegrees) {
  const angle = angleDegrees * Math.PI / 180
  return [-Math.sin(angle), Math.cos(angle), 0]
}

function celestialMaterial () {
  // drawn before the world and without depth, so the world covers it; added to the sky behind it
  return new THREE.MeshBasicMaterial({ transparent: false, depthTest: false, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide })
}

function celestialBody (halfSize) {
  const pivot = new THREE.Object3D()
  pivot.rotation.order = 'YXZ'
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(halfSize * 2, halfSize * 2), celestialMaterial())
  mesh.position.set(0, DISTANCE, 0)
  mesh.rotation.x = Math.PI / 2 // face down, towards the viewer
  mesh.renderOrder = -10
  mesh.frustumCulled = false
  mesh.visible = false // until its picture has loaded
  pivot.add(mesh)
  return { pivot, mesh }
}

class Sky {
  constructor (scene) {
    this.scene = scene
    this.group = new THREE.Group()
    this.sun = celestialBody(SUN_HALF_SIZE)
    this.moon = celestialBody(MOON_HALF_SIZE)
    const stars = starPositions()
    const positions = new Float32Array(stars.length / 4 * 3)
    for (let i = 0; i < stars.length / 4; i++) positions.set(stars.slice(i * 4, i * 4 + 3), i * 3)
    const starGeometry = new THREE.BufferGeometry()
    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.starMaterial = new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, transparent: false, depthTest: false, depthWrite: false, fog: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, opacity: 0 })
    this.stars = new THREE.Points(starGeometry, this.starMaterial)
    this.stars.rotation.order = 'YXZ'
    this.stars.renderOrder = -11
    this.stars.frustumCulled = false
    this.stars.visible = false
    this.group.add(this.stars, this.sun.pivot, this.moon.pivot)
    scene.add(this.group)

    this.cloudMaterial = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.5, opacity: 0.8, fog: false, side: THREE.DoubleSide, depthWrite: false })
    this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(256 * CLOUD_CELL, 256 * CLOUD_CELL), this.cloudMaterial)
    this.clouds.rotation.x = -Math.PI / 2
    this.clouds.visible = false
    this.clouds.frustumCulled = false
    scene.add(this.clouds)
    this.moonPhase = null
    this.version = null
  }

  setVersion (assetsVersion) {
    this.version = assetsVersion
    this.moonPhase = null
    this.sun.mesh.visible = false
    this.moon.mesh.visible = false
    this.clouds.visible = false
    const dir = `textures/${assetsVersion}/environment`
    this.loadInto(this.sun.mesh, `${dir}/celestial/sun.png`)
    loadTexture(`${dir}/clouds.png`, (texture) => {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.wrapS = THREE.RepeatWrapping
      texture.wrapT = THREE.RepeatWrapping
      texture.needsUpdate = true
      this.cloudMaterial.map = texture
      this.cloudMaterial.needsUpdate = true
      this.cloudsLoaded = true
    })
  }

  loadInto (mesh, path) {
    loadTexture(path, (texture) => {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      mesh.material.map = texture
      mesh.material.needsUpdate = true
      mesh.visible = true
    })
  }

  // env: from computeEnvironment(); moonPhase: a name such as 'full_moon'; gameTime: world age in ticks
  update (camera, env, { moonPhase = 'full_moon', gameTime = 0 } = {}) {
    if (!this.version) return
    this.group.position.copy(camera.position)
    const turn = -Math.PI / 2
    this.sun.pivot.rotation.set(env.sunAngle * Math.PI / 180, turn, 0)
    this.moon.pivot.rotation.set(env.moonAngle * Math.PI / 180, turn, 0)
    this.stars.rotation.set(env.starAngle * Math.PI / 180, turn, 0)
    // rain hides the sun and the moon (SkyRenderer draws them at 1 - rain level)
    const clear = 1 - (env.rain ?? 0)
    this.sun.mesh.material.opacity = clear
    this.moon.mesh.material.opacity = clear
    this.sun.mesh.material.color.setScalar(clear)
    this.moon.mesh.material.color.setScalar(clear)
    if (moonPhase !== this.moonPhase) {
      this.moonPhase = moonPhase
      this.loadInto(this.moon.mesh, `textures/${this.version}/environment/celestial/moon/${moonPhase}.png`)
    }
    const brightness = env.starBrightness ?? 0
    this.stars.visible = brightness > 0
    this.starMaterial.opacity = brightness
    this.starMaterial.color.setScalar(Math.min(1, brightness * 2))

    if (this.cloudsLoaded) {
      this.clouds.visible = true
      const size = 256 * CLOUD_CELL
      this.clouds.position.set(camera.position.x, env.cloudHeight, camera.position.z)
      this.cloudMaterial.color.setRGB(...env.cloudColor)
      // the layer is fixed to the world and drifts west to east; the plane follows the camera
      this.cloudMaterial.map.offset.set((camera.position.x + gameTime * CLOUD_DRIFT) / size, -(camera.position.z + CLOUD_Z_OFFSET) / size)
    }
  }
}

module.exports = { Sky, starPositions, celestialDirection, javaRandom }
