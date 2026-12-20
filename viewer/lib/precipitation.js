const THREE = require('three')
const { loadTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')

// Rain and snow as the game's WeatherEffectRenderer draws them (Minecraft 26.1.2): for every block
// column within a radius of the camera, one upright quad across the line of sight, from the top of the
// terrain (the MOTION_BLOCKING heightmap) up, but only within the radius above and below the camera;
// rain or snow by the column's biome, nothing where the biome has no precipitation. Each quad carries
// a strip of environment/rain.png or snow.png at the column's own offset (a quarter of the texture a
// block), in the light of the column's top, fading with distance, fogged like the world, and cut where
// the texture is clear (particle.fsh).
const { columnExtent, columnQuad, rainColumn, snowColumn, snowLight, RADIUS } = require('./precipitation.core')
const { precipitationAt } = require('./biomeTemperature')

const MAX_COLS = (RADIUS * 2 + 1) * (RADIUS * 2 + 1)

function makeLayer () {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: true, alphaTest: 0.1 })
  const geometry = new THREE.BufferGeometry()
  const positions = new Float32Array(MAX_COLS * 4 * 3)
  const uvs = new Float32Array(MAX_COLS * 4 * 2)
  const colors = new Float32Array(MAX_COLS * 4 * 4)
  const indices = new Uint16Array(MAX_COLS * 6)
  for (let i = 0; i < MAX_COLS; i++) {
    const b = i * 4
    const j = i * 6
    indices[j] = b; indices[j + 1] = b + 1; indices[j + 2] = b + 2
    indices[j + 3] = b + 2; indices[j + 4] = b + 1; indices[j + 5] = b + 3
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.setDrawRange(0, 0)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.visible = false
  // after the world's own blended faces
  mesh.renderOrder = 1020
  mesh.userData.buffers = { positions, uvs, colors, indices, lastCount: MAX_COLS }
  return mesh
}

class Precipitation {
  constructor (scene) {
    this.scene = scene
    this.rain = makeLayer()
    this.snow = makeLayer()
    scene.add(this.rain, this.snow)
    this.level = 0
    this.loaded = { rain: false, snow: false }
  }

  setVersion (assetsVersion) {
    for (const kind of ['rain', 'snow']) {
      this.loaded[kind] = false
      loadTexture(`textures/${assetsVersion}/environment/${kind}.png`, (texture) => {
        texture.magFilter = THREE.NearestFilter
        texture.minFilter = THREE.NearestFilter
        texture.wrapS = THREE.RepeatWrapping
        texture.wrapT = THREE.RepeatWrapping
        texture.needsUpdate = true
        this[kind].material.map = texture
        this[kind].material.needsUpdate = true
        this.loaded[kind] = true
      })
    }
  }

  setLevel (level) {
    this.level = Math.max(0, Math.min(1, level))
    if (this.level === 0) {
      this.rain.visible = false
      this.snow.visible = false
    }
  }

  // columnAt(x, z) -> { top, kind } gives a column's terrain top (first free y) and what falls there;
  // ticks is the tick the strips stand at (the game counts its own from when the client joined);
  // lightAt(x, y, z) -> { block, sky } (0..15) or null, and colorOf(block, sky) -> [r, g, b] the colour
  // the lightmap gives those levels
  // `seaLevel`: the world's (ClientLevel.getSeaLevel): how far up the snow line is
  update (camera, columnAt, ticks = 0, lightAt = () => null, colorOf = () => [1, 1, 1], seaLevel = 63) {
    if (this.level <= 0 || !columnAt) return
    const rainBuf = this.rain.userData.buffers
    const snowBuf = this.snow.userData.buffers
    let rainCount = 0
    let snowCount = 0
    const camX = camera.position.x
    const camY = camera.position.y
    const camZ = camera.position.z
    const cx = Math.floor(camX)
    const cy = Math.floor(camY)
    const cz = Math.floor(camZ)
    const invRadiusSq = 1 / (RADIUS * RADIUS)
    for (let z = cz - RADIUS; z <= cz + RADIUS; z++) {
      for (let x = cx - RADIUS; x <= cx + RADIUS; x++) {
        const column = columnAt(x, z)
        if (!column || column.kind === 'none') continue
        // (rain or snow by the biome's temperature at the camera's height: WeatherEffectRenderer asks at
        // the column and the camera's y)
        const kind = column.biome ? precipitationAt(column.biome, x, cy, z, seaLevel) : column.kind
        if (kind === 'none') continue
        const extent = columnExtent(column.top, camY)
        if (!extent) continue
        const quad = columnQuad(x, z, camX, camZ)
        if (!quad) continue
        const far = Math.min(1, quad.distanceSquared * invRadiusSq)
        const snow = kind === 'snow'
        const buf = snow ? snowBuf : rainBuf
        const slot = snow ? snowCount++ : rainCount++
        const offset = snow ? snowColumn(x, z, ticks) : rainColumn(x, z, ticks)
        // Mth.lerp(far, the most (1 for rain, 0.8 for snow), 0.5) times the rain level
        const most = snow ? 0.8 : 1
        const alpha = (most + (0.5 - most) * far) * this.level
        const light = lightAt(x, Math.max(cy, column.top), z) ?? { block: 0, sky: 15 }
        const tint = snow ? colorOf(snowLight(light.block), snowLight(light.sky)) : colorOf(light.block, light.sky)
        // The game's v runs down the picture and three's up it: the top of the quad shows the texture
        // at (bottom y) / 4 + offset, the bottom at (top y) / 4 + offset
        const vTop = -(extent.bottom * 0.25 + offset.v)
        const vBottom = -(extent.top * 0.25 + offset.v)
        const p = slot * 12
        const u = slot * 8
        const c = slot * 16
        const { positions, uvs, colors } = buf
        positions[p] = quad.x0; positions[p + 1] = extent.bottom; positions[p + 2] = quad.z0
        positions[p + 3] = quad.x1; positions[p + 4] = extent.bottom; positions[p + 5] = quad.z1
        positions[p + 6] = quad.x0; positions[p + 7] = extent.top; positions[p + 8] = quad.z0
        positions[p + 9] = quad.x1; positions[p + 10] = extent.top; positions[p + 11] = quad.z1
        uvs[u] = offset.u; uvs[u + 1] = vBottom
        uvs[u + 2] = offset.u + 1; uvs[u + 3] = vBottom
        uvs[u + 4] = offset.u; uvs[u + 5] = vTop
        uvs[u + 6] = offset.u + 1; uvs[u + 7] = vTop
        const r = tint[0]; const g = tint[1]; const b = tint[2]
        colors[c] = r; colors[c + 1] = g; colors[c + 2] = b; colors[c + 3] = alpha
        colors[c + 4] = r; colors[c + 5] = g; colors[c + 6] = b; colors[c + 7] = alpha
        colors[c + 8] = r; colors[c + 9] = g; colors[c + 10] = b; colors[c + 11] = alpha
        colors[c + 12] = r; colors[c + 13] = g; colors[c + 14] = b; colors[c + 15] = alpha
      }
    }
    const upload = (mesh, loaded, count) => {
      mesh.visible = loaded && count > 0
      if (!mesh.visible) return
      const buf = mesh.userData.buffers
      if (count !== buf.lastCount) {
        buf.lastCount = count
        mesh.geometry.dispose()
        const next = new THREE.BufferGeometry()
        next.setAttribute('position', new THREE.BufferAttribute(buf.positions.subarray(0, count * 12), 3).setUsage(THREE.DynamicDrawUsage))
        next.setAttribute('uv', new THREE.BufferAttribute(buf.uvs.subarray(0, count * 8), 2).setUsage(THREE.DynamicDrawUsage))
        next.setAttribute('color', new THREE.BufferAttribute(buf.colors.subarray(0, count * 16), 4).setUsage(THREE.DynamicDrawUsage))
        next.setIndex(new THREE.BufferAttribute(buf.indices.subarray(0, count * 6), 1))
        next.setDrawRange(0, count * 6)
        mesh.geometry = next
        return
      }
      const geometry = mesh.geometry
      const posAttr = geometry.attributes.position
      const uvAttr = geometry.attributes.uv
      const colAttr = geometry.attributes.color
      posAttr.updateRange.offset = 0; posAttr.updateRange.count = count * 12; posAttr.needsUpdate = true
      uvAttr.updateRange.offset = 0; uvAttr.updateRange.count = count * 8; uvAttr.needsUpdate = true
      colAttr.updateRange.offset = 0; colAttr.updateRange.count = count * 16; colAttr.needsUpdate = true
    }
    upload(this.rain, this.loaded.rain, rainCount)
    upload(this.snow, this.loaded.snow, snowCount)
  }
}

module.exports = { Precipitation }
