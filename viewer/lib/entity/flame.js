// The flames on something burning (FlameFeatureRenderer, for an entity whose render state has
// displayFireAnimation: its shared flag 1). Quads of fire_0 and fire_1 by turns, one over another, each narrower
// and a little further back, sized by the entity's box and turned towards the camera about the vertical; lit as
// block light 15 is where it stands (LightCoordsUtil.withBlock).
const THREE = require('three')

// The quads in the flames' own frame, before it is turned to the camera: { x0, x1, y0, y1, z, picture (0: fire_0,
// 1: fire_1), mirrored (the picture's right edge on the left) } in blocks
function flameQuads (width, height) {
  const s = width * 1.4
  let h = height / s
  // (towards the camera, by less for a taller one)
  const lift = 0.3 - Math.trunc(h) * 0.02
  const quads = []
  let r = 0.5
  let yo = 0
  let zo = 0
  for (let index = 0; h > 0; index++) {
    // (the left corner takes u1, but on the two of every four whose u0 and u1 FlameFeatureRenderer swaps)
    quads.push({ x0: -r * s, x1: r * s, y0: -yo * s, y1: (1.4 - yo) * s, z: (lift + zo) * s, picture: index % 2, mirrored: Math.floor(index / 2) % 2 !== 0 })
    h -= 0.45
    yo -= 0.45
    r *= 0.9
    zo -= 0.03
  }
  return quads
}

// The first frame each flame picture's animation shows, of its 32 (fire_0.png.mcmeta lists its frames from the
// 17th; fire_1's go in order): what is seen with the animation held at its start
const FIRST_FRAME = [16, 0]
const FRAMES = 32

// A group of the flames for a box, its materials marked `flame` (Entities.setLight lights them)
function flameMesh (width, height, version, withTexture, texturePath) {
  const group = new THREE.Group()
  group.name = 'flames'
  const materials = [0, 1].map((picture) => {
    const material = new THREE.MeshBasicMaterial({ alphaTest: 0.1, side: THREE.DoubleSide, visible: false })
    material.userData.flame = true
    withTexture(texturePath(version, `minecraft:textures/block/fire_${picture}.png`), (shared) => {
      // (a copy of the shared picture, at the frame the animation starts on)
      const map = shared.clone()
      map.repeat.y = 1 / FRAMES
      map.offset.y = FIRST_FRAME[picture] / FRAMES
      map.needsUpdate = true
      material.map = map
      material.visible = true
      material.needsUpdate = true
    })
    return material
  })
  for (const quad of flameQuads(width, height)) {
    const [uLeft, uRight] = quad.mirrored ? [1, 0] : [0, 1]
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      quad.x0, quad.y0, quad.z, quad.x1, quad.y0, quad.z, quad.x1, quad.y1, quad.z,
      quad.x0, quad.y0, quad.z, quad.x1, quad.y1, quad.z, quad.x0, quad.y1, quad.z
    ], 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([
      uLeft, 1, uRight, 1, uRight, 0,
      uLeft, 1, uRight, 0, uLeft, 0
    ], 2))
    group.add(new THREE.Mesh(geometry, materials[quad.picture]))
  }
  return group
}

// Turn an entity's flames to a camera, about the vertical (Mth.rotationAroundAxis(Y_AXIS, camera.orientation)):
// `entityYaw` the entity mesh's own turn, which the flames are under
const turn = new THREE.Euler(0, 0, 0, 'YXZ')
function faceFlames (flames, camera, entityYaw) {
  turn.setFromQuaternion(camera.quaternion, 'YXZ')
  flames.rotation.y = turn.y - entityYaw
}

module.exports = { flameQuads, flameMesh, faceFlames }
