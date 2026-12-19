// A lead between a creature and what holds it (LeashFeatureRenderer): two strips 24 steps long from the creature's
// lead offset to the holder's rope hold position, crossed so as to show from every side, sagging (a "slack"
// lead), in two browns by turns and lit along their length from the light at the one end's eyes to the other's.
const THREE = require('three')

const STEPS = 24

// The vertices of a lead from `start` to `end` ([x, y, z], world blocks), relative to its start: { positions,
// colors } (flat arrays, 4 * (STEPS + 1) vertices: the first strip forwards, then the second backwards), `lightAt`
// (progress 0..1) giving the lightmap's colour [r, g, b] there
function leashVertices (start, end, lightAt) {
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  const dz = end[2] - start[2]
  const offsetFactor = 1 / Math.sqrt(dx * dx + dz * dz || 1) * 0.05 / 2
  const dxOff = dz * offsetFactor
  const dzOff = dx * offsetFactor
  const positions = []
  const colors = []
  const pair = (k, fudge, backwards) => {
    const progress = k / STEPS
    const shade = k % 2 === (backwards ? 1 : 0) ? 0.7 : 1
    const light = lightAt(progress)
    const color = [0.5 * shade * light[0], 0.4 * shade * light[1], 0.3 * shade * light[2]]
    const x = dx * progress
    const y = dy > 0 ? dy * progress * progress : dy - dy * (1 - progress) * (1 - progress)
    const z = dz * progress
    positions.push(x - dxOff, y + fudge, z + dzOff, x + dxOff, y + 0.05 - fudge, z - dzOff)
    colors.push(...color, ...color)
  }
  for (let k = 0; k <= STEPS; k++) pair(k, 0.05, false)
  for (let k = STEPS; k >= 0; k--) pair(k, 0, true)
  return { positions, colors }
}

// The triangles of the two strips (each a triangle strip of 2 * (STEPS + 1) vertices)
function stripIndices () {
  const indices = []
  const perStrip = 2 * (STEPS + 1)
  for (const first of [0, perStrip]) {
    for (let i = 0; i + 2 < perStrip; i++) indices.push(first + i, first + i + 1, first + i + 2)
  }
  return indices
}

const INDICES = stripIndices()

// A mesh for a lead, to be given its vertices with placeLeash
function leashMesh () {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(4 * (STEPS + 1) * 3), 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(4 * (STEPS + 1) * 3), 3))
  geometry.setIndex(INDICES)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }))
  mesh.frustumCulled = false
  mesh.name = 'leash'
  return mesh
}

// Lay a lead's mesh from `start` to `end` (world blocks)
function placeLeash (mesh, start, end, lightAt) {
  const { positions, colors } = leashVertices(start, end, lightAt)
  mesh.position.set(start[0], start[1], start[2])
  mesh.geometry.attributes.position.array.set(positions)
  mesh.geometry.attributes.color.array.set(colors)
  mesh.geometry.attributes.position.needsUpdate = true
  mesh.geometry.attributes.color.needsUpdate = true
}

// A turned offset ([x, y, z]) as the game's Vec3.yRot(-yaw) has it, the yaw in the game's radians (0 south)
function turnedOffset ([x, y, z], yaw) {
  const cos = Math.cos(-yaw)
  const sin = Math.sin(-yaw)
  return [x * cos + z * sin, y, z * cos - x * sin]
}

module.exports = { leashVertices, leashMesh, placeLeash, turnedOffset, STEPS }
