const THREE = require('three')
const { loadTexture, loadPixels } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')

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
// The Cloud Distance option in chunks (Options.cloudRange): cells are drawn out to this many blocks over
// 16, and fade out over that distance (FogEnvironment's cloudEnd, at most visual/cloud_fog_end_distance)
const CLOUD_RANGE = 32

/**
 * Which cells of clouds.png hold a cloud (CloudRenderer.isCellEmpty: alpha below 10 is none), from the
 * picture's RGBA pixels: { width, height, filled: Uint8Array }.
 */
function cloudCells (pixels) {
  const filled = new Uint8Array(pixels.width * pixels.height)
  for (let i = 0; i < filled.length; i++) filled[i] = pixels.data[i * 4 + 3] >= 10 ? 1 : 0
  return { width: pixels.width, height: pixels.height, filled }
}

/**
 * Where the cloud layer stands for a camera (CloudRenderer.render): the cell of clouds.png the camera is
 * under and how far into it, in blocks. The layer drifts east with the world's age.
 */
function cloudPlacement (cells, cameraX, cameraZ, gameTime) {
  const drift = gameTime % (cells.width * 400)
  let cloudX = cameraX + drift * CLOUD_DRIFT
  let cloudZ = cameraZ + CLOUD_Z_OFFSET
  const widthBlocks = cells.width * CLOUD_CELL
  const heightBlocks = cells.height * CLOUD_CELL
  cloudX -= Math.floor(cloudX / widthBlocks) * widthBlocks
  cloudZ -= Math.floor(cloudZ / heightBlocks) * heightBlocks
  const cellX = Math.floor(cloudX / CLOUD_CELL)
  const cellZ = Math.floor(cloudZ / CLOUD_CELL)
  return { cellX, cellZ, xInCell: cloudX - cellX * CLOUD_CELL, zInCell: cloudZ - cellZ * CLOUD_CELL }
}

/**
 * The Fast cloud layer around a cell (CloudRenderer.buildMesh with buildFlatCell): one square, 12 blocks
 * across, for each cell with a cloud within `range` chunks, in blocks from the corner of the camera's
 * cell. Positions only: the colour is the layer's.
 */
function flatCloudGeometry (cells, cellX, cellZ, range = CLOUD_RANGE) {
  const radius = Math.ceil(range * 16 / CLOUD_CELL)
  const radiusSq = radius * radius
  const { width, height, filled } = cells
  let count = 0
  for (let x = -radius; x <= radius; x++) {
    const xSq = x * x
    const column = ((cellX + x) % width + width) % width
    for (let z = -radius; z <= radius; z++) {
      if (xSq + z * z > radiusSq) continue
      const row = ((cellZ + z) % height + height) % height
      if (filled[column + row * width]) count++
    }
  }
  const positions = new Float32Array(count * 18)
  let p = 0
  for (let x = -radius; x <= radius; x++) {
    const xSq = x * x
    const column = ((cellX + x) % width + width) % width
    const x0 = x * CLOUD_CELL
    const x1 = x0 + CLOUD_CELL
    for (let z = -radius; z <= radius; z++) {
      if (xSq + z * z > radiusSq) continue
      const row = ((cellZ + z) % height + height) % height
      if (!filled[column + row * width]) continue
      const z0 = z * CLOUD_CELL
      const z1 = z0 + CLOUD_CELL
      positions[p++] = x0; positions[p++] = 0; positions[p++] = z0
      positions[p++] = x1; positions[p++] = 0; positions[p++] = z0
      positions[p++] = x1; positions[p++] = 0; positions[p++] = z1
      positions[p++] = x0; positions[p++] = 0; positions[p++] = z0
      positions[p++] = x1; positions[p++] = 0; positions[p++] = z1
      positions[p++] = x0; positions[p++] = 0; positions[p++] = z1
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  return geometry
}

// CloudRenderer's Fancy clouds: each cell a box 12 by 4 by 12 (CellSize), its faces in rendertype_clouds.vsh's
// corners and order, shaded by their direction (faceColors: down 0.7, up 1, north and south 0.8, west and
// east 0.9). Directions as Direction.get3DDataValue numbers them: down, up, north, south, west, east.
const CLOUD_HEIGHT = 4
const FACE_SHADES = [0.7, 1, 0.8, 0.8, 0.9, 0.9]
const FACE_CORNERS = [
  [[1, 0, 0], [1, 0, 1], [0, 0, 1], [0, 0, 0]],
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
  [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]],
  [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]],
  [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]
]
const [DOWN, UP, NORTH, SOUTH, WEST, EAST] = [0, 1, 2, 3, 4, 5]

// Where the camera is to the layer (CloudRenderer.RelativeCameraPos): 'above', 'below' or 'inside', for a
// layer whose bottom is `bottom` blocks above the camera
function cloudSide (bottom) {
  return bottom + CLOUD_HEIGHT < 0 ? 'above' : bottom > 0 ? 'below' : 'inside'
}

/**
 * The Fancy cloud layer around a cell (CloudRenderer.buildMesh with buildExtrudedCell), as `side` of it the
 * camera is: the cells ring by ring out from the camera's (so near faces come first and hide those behind),
 * each with its top unless the camera is below and its bottom unless above, a side only where the next cell
 * is empty and only facing the camera's cell, and the cells about the camera with their faces inside too.
 * Positions in blocks from the corner of the camera's cell, and a shade for each corner.
 */
function fancyCloudGeometry (cells, cellX, cellZ, side, range = CLOUD_RANGE) {
  const radius = Math.ceil(range * 16 / CLOUD_CELL)
  const radiusSq = radius * radius
  const { width, height, filled } = cells
  const isEmpty = (column, row) => {
    const wx = ((column % width) + width) % width
    const wz = ((row % height) + height) % height
    return !filled[wx + wz * width]
  }
  const positions = []
  const shades = []
  const pushFace = (x, z, direction, inside) => {
    const corners = FACE_CORNERS[direction]
    const shade = FACE_SHADES[direction]
    const c0 = corners[inside ? 3 : 0]
    const c1 = corners[inside ? 2 : 1]
    const c2 = corners[inside ? 1 : 2]
    const c3 = corners[inside ? 0 : 3]
    const bx = x * CLOUD_CELL
    const bz = z * CLOUD_CELL
    positions.push(
      bx + c0[0] * CLOUD_CELL, c0[1] * CLOUD_HEIGHT, bz + c0[2] * CLOUD_CELL,
      bx + c1[0] * CLOUD_CELL, c1[1] * CLOUD_HEIGHT, bz + c1[2] * CLOUD_CELL,
      bx + c2[0] * CLOUD_CELL, c2[1] * CLOUD_HEIGHT, bz + c2[2] * CLOUD_CELL,
      bx + c0[0] * CLOUD_CELL, c0[1] * CLOUD_HEIGHT, bz + c0[2] * CLOUD_CELL,
      bx + c2[0] * CLOUD_CELL, c2[1] * CLOUD_HEIGHT, bz + c2[2] * CLOUD_CELL,
      bx + c3[0] * CLOUD_CELL, c3[1] * CLOUD_HEIGHT, bz + c3[2] * CLOUD_CELL
    )
    shades.push(shade, shade, shade, shade, shade, shade)
  }
  const drawUp = side !== 'below'
  const drawDown = side !== 'above'
  const emitCell = (x, z) => {
    const column = cellX + x
    const row = cellZ + z
    if (isEmpty(column, row)) return
    if (drawUp) pushFace(x, z, UP, false)
    if (drawDown) pushFace(x, z, DOWN, false)
    // (the game wraps the picture's x by its height too: clouds.png is square)
    if (z > 0 && isEmpty(column, row - 1)) pushFace(x, z, NORTH, false)
    if (z < 0 && isEmpty(column, row + 1)) pushFace(x, z, SOUTH, false)
    if (x > 0 && isEmpty(((column - 1) % height + height) % height, row)) pushFace(x, z, WEST, false)
    if (x < 0 && isEmpty(((column + 1) % height + height) % height, row)) pushFace(x, z, EAST, false)
    if (x >= -1 && x <= 1 && z >= -1 && z <= 1) {
      pushFace(x, z, 0, true)
      pushFace(x, z, 1, true)
      pushFace(x, z, 2, true)
      pushFace(x, z, 3, true)
      pushFace(x, z, 4, true)
      pushFace(x, z, 5, true)
    }
  }
  for (let ring = 0; ring <= 2 * radius; ring++) {
    for (let x = -ring; x <= ring; x++) {
      const z = ring - Math.abs(x)
      if (z < 0 || z > radius || x * x + z * z > radiusSq) continue
      if (z !== 0) emitCell(x, -z)
      emitCell(x, z)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('shade', new THREE.Float32BufferAttribute(shades, 1))
  return geometry
}

// rendertype_clouds: the layer's colour (visual/cloud_color, its alpha included) times the top face's
// 1.0, as Fast clouds have it, its alpha falling linearly to nothing at the cloud fog's end (linear_fog_value
// on the distance from the eye, fog_spherical_distance)
const CLOUD_VERTEX = `
uniform float mcCloudEnd;
varying float vFade;
void main () {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vFade = 1.0 - clamp(length(world.xyz - cameraPosition) / mcCloudEnd, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`
const CLOUD_FRAGMENT = `
uniform vec4 mcCloudColor;
varying float vFade;
void main () {
  gl_FragColor = vec4(mcCloudColor.rgb, mcCloudColor.a * vFade);
}`
// (Fancy: each corner's shade times the layer's colour)
const FANCY_CLOUD_VERTEX = `
attribute float shade;
uniform float mcCloudEnd;
varying float vFade;
varying float vShade;
void main () {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vFade = 1.0 - clamp(length(world.xyz - cameraPosition) / mcCloudEnd, 0.0, 1.0);
  vShade = shade;
  gl_Position = projectionMatrix * viewMatrix * world;
}`
const FANCY_CLOUD_FRAGMENT = `
uniform vec4 mcCloudColor;
varying float vFade;
varying float vShade;
void main () {
  gl_FragColor = vec4(mcCloudColor.rgb * vShade, mcCloudColor.a * vFade);
}`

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

// The fan's placement: squeezed along z by its alpha, turned about z, then tipped over by 90 degrees
// about x (the game's pose: XP 90, then ZP turn, then the scale)
function sunriseMatrix (turnDegrees, alpha) {
  const tip = new THREE.Matrix4().makeRotationX(Math.PI / 2)
  const turn = new THREE.Matrix4().makeRotationZ(turnDegrees * Math.PI / 180)
  const squeeze = new THREE.Matrix4().makeScale(1, 1, alpha)
  return tip.multiply(turn).multiply(squeeze)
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

// SkyRenderer.buildEndSky: the quad below the camera, and that quad turned to each other side, its picture
// sixteen times across
function endSkyGeometry () {
  const corners = [[-100, -100, -100, 0, 0], [-100, -100, 100, 0, 16], [100, -100, 100, 16, 16], [100, -100, -100, 16, 0]]
  const turns = [new THREE.Matrix4(), new THREE.Matrix4().makeRotationX(Math.PI / 2), new THREE.Matrix4().makeRotationX(-Math.PI / 2),
    new THREE.Matrix4().makeRotationX(Math.PI), new THREE.Matrix4().makeRotationZ(Math.PI / 2), new THREE.Matrix4().makeRotationZ(-Math.PI / 2)]
  const positions = []
  const uvs = []
  for (const turn of turns) {
    const turned = corners.map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(turn))
    for (const i of [0, 1, 2, 0, 2, 3]) {
      positions.push(turned[i].x, turned[i].y, turned[i].z)
      uvs.push(corners[i][3], corners[i][4])
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geometry
}

class Sky {
  constructor (scene) {
    this.scene = scene
    this.group = new THREE.Group()
    this.sun = celestialBody(SUN_HALF_SIZE)
    this.moon = celestialBody(MOON_HALF_SIZE)
    this.moon.mesh.scale.x = -1 // (SkyRenderer.buildMoonPhases: its picture lies the other way up from the sun's)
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
    // The sky itself. SkyRenderer.renderSkyDisc: over a background of the fog colour, a disc of the sky
    // colour 16 blocks overhead, fogged over its distance (sky.fsh), so the sky is its own colour
    // overhead and turns into the fog colour towards the horizon; below the horizon is the fog colour.
    // Drawn here on a sphere around the camera with that gradient computed per pixel.
    this.domeUniforms = {
      mcSkyColor: { value: new THREE.Color(0x78a7ff) },
      mcFogColor: { value: new THREE.Color(0xc0d8ff) },
      mcSkyEnd: { value: 96 },
      mcDarkDisc: { value: 0 }
    }
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(DISTANCE * 2, 24, 12), new THREE.ShaderMaterial({
      uniforms: this.domeUniforms,
      vertexShader: 'varying vec3 vDirection;\nvoid main() {\n  vDirection = position;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}',
      fragmentShader: [
        'uniform vec3 mcSkyColor;',
        'uniform vec3 mcFogColor;',
        'uniform float mcSkyEnd;',
        'uniform float mcDarkDisc;',
        'varying vec3 vDirection;',
        '// SkyRenderer.buildSkyDisc: a fan of eight triangles, its rim corners at every 45 degrees 512 blocks out.',
        '// Where a view ray meets such a disc `height` blocks above or below, how far out it is: 0 at the centre,',
        '// 1 at the rim (the octagon, not a circle), as the fan interpolates between its centre and rim',
        'float discReach(vec3 direction, float height) {',
        '  float across = height * length(direction.xz) / abs(direction.y);',
        '  float angle = atan(direction.z, direction.x);',
        '  float middle = (floor(angle / 0.7853982) + 0.5) * 0.7853982;',
        '  return across * cos(angle - middle) / (512.0 * 0.9238795);',
        '}',
        'void main() {',
        '  vec3 direction = normalize(vDirection);',
        '  float fog = 1.0;',
        '  vec3 color = mcSkyColor;',
        '  if (direction.y < 0.0 && mcDarkDisc > 0.5) {',
        '    // SkyRenderer.renderDarkDisc: with the eye below the horizon height, a black disc 4 blocks',
        '    // under the camera (built 16 under and moved up 12), fogged like the sky by the distance sky.vsh',
        '    // takes from its vertices as they were built: 16 at the centre, 512.25 at the rim',
        '    color = vec3(0.0);',
        '    float reach = discReach(direction, 4.0);',
        '    if (reach < 1.0) fog = clamp((16.0 + 496.25 * reach) / mcSkyEnd, 0.0, 1.0);',
        '  }',
        '  if (direction.y > 0.0) {',
        '    // where the view ray meets the disc 16 blocks overhead; sky.vsh takes the distance at the vertices',
        '    // (centre 16, rim 512.25) and interpolates',
        '    float reach = discReach(direction, 16.0);',
        '    if (reach < 1.0) fog = clamp((16.0 + 496.25 * reach) / mcSkyEnd, 0.0, 1.0);',
        '  }',
        '  gl_FragColor = vec4(mix(color, mcFogColor, fog), 1.0);',
        '}'
      ].join('\n'),
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false
    }))
    this.dome.renderOrder = -20
    this.dome.frustumCulled = false
    // SkyRenderer.buildSunriseFan and renderSunriseAndSunset: a fan in the sunrise/sunset colour, opaque
    // at its centre on the horizon where the sun rises or sets and clear at its rim, squeezed by its alpha
    const fan = { positions: [], colors: [] }
    const rim = []
    for (let i = 0; i <= 16; i++) {
      const angle = i * Math.PI * 2 / 16
      rim.push([Math.sin(angle) * 120, Math.cos(angle) * 120, -Math.cos(angle) * 40])
    }
    for (let i = 0; i < 16; i++) {
      fan.positions.push(0, 100, 0, ...rim[i], ...rim[i + 1])
      fan.colors.push(1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0)
    }
    const fanGeometry = new THREE.BufferGeometry()
    fanGeometry.setAttribute('position', new THREE.Float32BufferAttribute(fan.positions, 3))
    fanGeometry.setAttribute('color', new THREE.Float32BufferAttribute(fan.colors, 4))
    // (not `transparent`: that would draw it after the world instead of behind it; it is blended over the
    // sky by its own blending, in its place before the world)
    this.sunrise = new THREE.Mesh(fanGeometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide }))
    this.sunrise.renderOrder = -15
    this.sunrise.frustumCulled = false
    this.sunrise.matrixAutoUpdate = false
    this.sunrise.visible = false
    // SkyRenderer.buildEndSky and renderEndSky: the end's sky, six faces 100 blocks out, each the end sky's
    // picture sixteen times over in #282828 (and no fog)
    this.endSky = new THREE.Mesh(endSkyGeometry(), new THREE.MeshBasicMaterial({ color: 0x282828, side: THREE.DoubleSide, depthTest: false, depthWrite: false, fog: false }))
    this.endSky.renderOrder = -20
    this.endSky.frustumCulled = false
    this.endSky.visible = false
    this.overworldSky = [this.dome, this.sunrise, this.stars, this.sun.pivot, this.moon.pivot]
    this.group.add(...this.overworldSky, this.endSky)
    scene.add(this.group)

    this.cloudMaterial = new THREE.ShaderMaterial({
      uniforms: { mcCloudColor: { value: new THREE.Vector4(1, 1, 1, 0.8) }, mcCloudEnd: { value: CLOUD_RANGE * 16 } },
      vertexShader: CLOUD_VERTEX,
      fragmentShader: CLOUD_FRAGMENT,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false
    })
    // (Fancy clouds: back faces culled, depth written, as RenderPipelines.CLOUDS has them)
    this.fancyCloudMaterial = new THREE.ShaderMaterial({
      uniforms: this.cloudMaterial.uniforms,
      vertexShader: FANCY_CLOUD_VERTEX,
      fragmentShader: FANCY_CLOUD_FRAGMENT,
      transparent: true,
      side: THREE.FrontSide
    })
    this.cloudCells = null
    this.cloudCellX = null
    this.cloudCellZ = null
    this.cloudCellSide = null
    this.clouds = new THREE.Mesh(new THREE.BufferGeometry(), this.cloudMaterial)
    this.clouds.visible = false
    this.clouds.frustumCulled = false
    // (after the world's blended faces: drawOrder in worldrenderer.js)
    this.clouds.renderOrder = 1010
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
    loadTexture(`${dir}/end_sky.png`, (texture) => {
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      // (its v runs down the picture, as the game's does)
      texture.flipY = false
      this.endSky.material.map = texture
      this.endSky.material.needsUpdate = true
    })
    loadPixels(`${dir}/clouds.png`, (pixels) => {
      this.cloudCells = cloudCells(pixels)
      this.cloudCellX = null
      this.cloudCellZ = null
      this.cloudCellSide = null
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

  // env: from computeEnvironment(); moonPhase: a name such as 'full_moon'; gameTime: world age in ticks;
  // fog: from computeFog() (its colour is what the sky fades into, its skyEnd how soon)
  // darkDisc: the eye is below the world's horizon height (the game then darkens the sky below the horizon)
  update (camera, env, { moonPhase = 'full_moon', gameTime = 0, clouds = true, fog, darkDisc = false } = {}) {
    if (!this.version) return
    this.group.position.copy(camera.position)
    // The dimension's sky (its type's skybox): the overworld's, the end's, or none, where what shows is
    // the colour the frame is cleared to, the fog's (LevelRenderer.addSkyPass)
    // (none either while the camera player is blind or in darkness: the fog's colour, as with none)
    const skybox = fog?.skyHidden ? 'none' : env.skybox ?? 'overworld'
    for (const part of this.overworldSky) part.visible = skybox === 'overworld'
    this.endSky.visible = skybox === 'end' && !!this.endSky.material.map
    if (skybox === 'none') {
      this.dome.visible = true
      const fc = fog?.color ?? env.fogColor
      this.domeUniforms.mcSkyColor.value.setRGB(fc[0], fc[1], fc[2])
      this.domeUniforms.mcFogColor.value.setRGB(fc[0], fc[1], fc[2])
      this.domeUniforms.mcDarkDisc.value = 0
    }
    if (skybox !== 'overworld') {
      // (the clouds too are lost in a blind camera's fog)
      this.updateClouds(camera, env, clouds && !fog?.skyHidden, gameTime)
      return
    }
    const sc = env.skyColor
    this.domeUniforms.mcSkyColor.value.setRGB(sc[0], sc[1], sc[2])
    this.domeUniforms.mcDarkDisc.value = darkDisc ? 1 : 0
    if (fog) {
      const fc = fog.color
      this.domeUniforms.mcFogColor.value.setRGB(fc[0], fc[1], fc[2])
      this.domeUniforms.mcSkyEnd.value = fog.skyEnd
    }
    const sunrise = env.sunriseColor ?? [0, 0, 0, 0]
    this.sunrise.visible = sunrise[3] > 0.001
    if (this.sunrise.visible) {
      this.sunrise.material.color.setRGB(sunrise[0], sunrise[1], sunrise[2])
      this.sunrise.material.opacity = sunrise[3]
      // towards -x (west) while the sun is on that side, else towards +x
      const turn = (Math.sin(env.sunAngle * Math.PI / 180) < 0 ? 180 : 0) + 90
      this.sunrise.matrix.copy(sunriseMatrix(turn, sunrise[3]))
    }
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

    this.updateClouds(camera, env, clouds, gameTime)
  }

  // LevelRenderer: clouds where the cloud colour is not wholly clear (the nether's and the end's are).
  // `clouds`: 'fancy', 'fast' (or true), or false for none
  updateClouds (camera, env, clouds, gameTime) {
    this.clouds.visible = false
    if (this.cloudCells && clouds && (env.cloudAlpha ?? 0.8) > 0) {
      this.clouds.visible = true
      const fancy = clouds === 'fancy'
      // the layer is fixed to the world and drifts west to east; its faces are laid out again only when
      // the camera passes into another cell, or above, into or below Fancy clouds, as the game's are
      const place = cloudPlacement(this.cloudCells, camera.position.x, camera.position.z, gameTime)
      const side = fancy ? cloudSide(env.cloudHeight - camera.position.y) : 'flat'
      if (place.cellX !== this.cloudCellX || place.cellZ !== this.cloudCellZ || side !== this.cloudCellSide) {
        this.cloudCellX = place.cellX
        this.cloudCellZ = place.cellZ
        this.cloudCellSide = side
        this.clouds.geometry.dispose()
        this.clouds.geometry = fancy ? fancyCloudGeometry(this.cloudCells, place.cellX, place.cellZ, side) : flatCloudGeometry(this.cloudCells, place.cellX, place.cellZ)
        this.clouds.material = fancy ? this.fancyCloudMaterial : this.cloudMaterial
      }
      this.clouds.position.set(camera.position.x - place.xInCell, env.cloudHeight, camera.position.z - place.zInCell)
      const color = env.cloudColor
      this.cloudMaterial.uniforms.mcCloudColor.value.set(color[0], color[1], color[2], env.cloudAlpha ?? 0.8)
    }
  }
}

module.exports = { Sky, starPositions, celestialDirection, javaRandom, sunriseMatrix, cloudCells, cloudPlacement, flatCloudGeometry, fancyCloudGeometry, cloudSide }
