const THREE = require('three')
const { loadTexture } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')

// Rain and snow as the game's WeatherEffectRenderer draws them: for every block column within a
// radius of the camera, one upright quad facing the camera, from the top of the terrain (the
// MOTION_BLOCKING heightmap) up, but only within the radius above and below the camera; rain or snow
// by the column's biome, nothing where the biome has no precipitation. The quads carry a scrolling
// strip of environment/rain.png or snow.png and fade with distance.
const { columnExtent, columnQuad, columnSeed, seedFraction, RADIUS } = require('./precipitation.core')

function makeLayer () {
  const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexColors: true, fog: false })
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
  mesh.frustumCulled = false
  mesh.visible = false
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
  // ticks is the world's age, tint the light the columns are drawn in ([r, g, b])
  update (camera, columnAt, ticks = 0, tint = [1, 1, 1]) {
    if (this.level <= 0 || !columnAt) return
    const layers = { rain: { positions: [], uvs: [], colors: [], indices: [] }, snow: { positions: [], uvs: [], colors: [], indices: [] } }
    const cx = Math.floor(camera.position.x)
    const cz = Math.floor(camera.position.z)
    for (let z = cz - RADIUS; z <= cz + RADIUS; z++) {
      for (let x = cx - RADIUS; x <= cx + RADIUS; x++) {
        const column = columnAt(x, z)
        if (!column || column.kind === 'none') continue
        const extent = columnExtent(column.top, camera.position.y)
        if (!extent) continue
        const quad = columnQuad(x, z, camera.position.x, camera.position.z)
        const far = Math.min(1, quad.distanceSquared / (RADIUS * RADIUS))
        const random = seedFraction(columnSeed(x, z))
        const layer = layers[column.kind]
        let u0 = 0
        let v
        let alpha
        if (column.kind === 'rain') {
          // falls at 3 to 4 texture lengths a 32 ticks, a quarter of the strip per block
          const fall = ((ticks & 131071) / 32) * (3 + random)
          v = (y) => y * 0.25 + fall
          alpha = (1 - far * 0.5) * this.level
        } else {
          // snow drifts down slowly and sideways, each column offset along the strip
          u0 = random + (ticks & 511) / 512 * 0.1
          const fall = (ticks & 511) / 512 + random
          v = (y) => y * 0.25 + fall
          alpha = (1 - far * 0.5) * 0.8 * this.level
        }
        const base = layer.positions.length / 3
        layer.positions.push(quad.x0, extent.bottom, quad.z0, quad.x1, extent.bottom, quad.z1, quad.x0, extent.top, quad.z0, quad.x1, extent.top, quad.z1)
        layer.uvs.push(u0, v(extent.bottom), u0 + 1, v(extent.bottom), u0, v(extent.top), u0 + 1, v(extent.top))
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
