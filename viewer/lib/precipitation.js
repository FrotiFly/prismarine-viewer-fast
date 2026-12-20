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

function makeLayer () {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: true, alphaTest: 0.1 })
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
  mesh.frustumCulled = false
  mesh.visible = false
  // after the world's own blended faces
  mesh.renderOrder = 1020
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
    const layers = { rain: { positions: [], uvs: [], colors: [], indices: [] }, snow: { positions: [], uvs: [], colors: [], indices: [] } }
    const cx = Math.floor(camera.position.x)
    const cy = Math.floor(camera.position.y)
    const cz = Math.floor(camera.position.z)
    for (let z = cz - RADIUS; z <= cz + RADIUS; z++) {
      for (let x = cx - RADIUS; x <= cx + RADIUS; x++) {
        const column = columnAt(x, z)
        if (!column || column.kind === 'none') continue
        // (rain or snow by the biome's temperature at the camera's height: WeatherEffectRenderer asks at
        // the column and the camera's y)
        const kind = column.biome ? precipitationAt(column.biome, x, cy, z, seaLevel) : column.kind
        if (kind === 'none') continue
        const extent = columnExtent(column.top, camera.position.y)
        if (!extent) continue
        const quad = columnQuad(x, z, camera.position.x, camera.position.z)
        if (!quad) continue
        const far = Math.min(1, quad.distanceSquared / (RADIUS * RADIUS))
        const snow = kind === 'snow'
        const layer = layers[kind]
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
        const base = layer.positions.length / 3
        layer.positions.push(quad.x0, extent.bottom, quad.z0, quad.x1, extent.bottom, quad.z1, quad.x0, extent.top, quad.z0, quad.x1, extent.top, quad.z1)
        layer.uvs.push(offset.u, vBottom, offset.u + 1, vBottom, offset.u, vTop, offset.u + 1, vTop)
        for (let i = 0; i < 4; i++) layer.colors.push(tint[0], tint[1], tint[2], alpha)
        layer.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
      }
    }
    for (const kind of ['rain', 'snow']) {
      const mesh = this[kind]
      const layer = layers[kind]
      mesh.visible = this.loaded[kind] && layer.indices.length > 0
      if (!mesh.visible) continue
      mesh.geometry.dispose()
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(layer.positions, 3))
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(layer.uvs, 2))
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(layer.colors, 4))
      geometry.setIndex(layer.indices)
      mesh.geometry = geometry
    }
  }
}

module.exports = { Precipitation }
