const THREE = require('three')

// Falling rain around the camera: short vertical streaks in a box that follows it. The game draws
// textured columns only where the sky is open above; this draws streaks wherever the camera is, so the
// caller passes level 0 when the camera is under cover.
const COUNT = 1200
const RADIUS = 12
const HEIGHT = 16
const STREAK = 0.9
const FALL_PER_FRAME = 0.9

class Rain {
  constructor (scene) {
    this.scene = scene
    this.level = 0
    this.offsets = new Float32Array(COUNT * 3)
    // A fixed pseudo-random layout, so frames are reproducible
    let seed = 12345
    const random = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    for (let i = 0; i < COUNT; i++) {
      this.offsets[i * 3] = (random() * 2 - 1) * RADIUS
      this.offsets[i * 3 + 1] = random() * HEIGHT
      this.offsets[i * 3 + 2] = (random() * 2 - 1) * RADIUS
    }
    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 6), 3))
    this.material = new THREE.LineBasicMaterial({ color: 0x6f86c9, transparent: true, opacity: 0.55, fog: false })
    this.lines = new THREE.LineSegments(this.geometry, this.material)
    this.lines.frustumCulled = false
    this.lines.visible = false
    this.fallen = 0
    scene.add(this.lines)
  }

  // 0 hides the rain; higher levels draw proportionally more streaks
  setLevel (level) {
    this.level = Math.max(0, Math.min(1, level))
    this.lines.visible = this.level > 0
    this.geometry.setDrawRange(0, Math.round(COUNT * this.level) * 2)
  }

  // Advance the fall and keep the box centred on the camera
  update (camera) {
    if (this.level <= 0) return
    this.fallen = (this.fallen + FALL_PER_FRAME) % HEIGHT
    const positions = this.geometry.attributes.position.array
    for (let i = 0; i < COUNT; i++) {
      const x = camera.position.x + this.offsets[i * 3]
      const y = camera.position.y - HEIGHT / 2 + ((this.offsets[i * 3 + 1] - this.fallen + HEIGHT) % HEIGHT)
      const z = camera.position.z + this.offsets[i * 3 + 2]
      positions.set([x, y, z, x, y + STREAK, z], i * 6)
    }
    this.geometry.attributes.position.needsUpdate = true
  }
}

module.exports = { Rain }
