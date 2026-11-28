// Geometry for the game's own entity-style models (net.minecraft.client.model.geom): boxes given as the
// game gives them (a texture offset and a cuboid in sixteenths, placed by a pose), laid out on the
// texture as ModelPart.Cube lays them out. Used for block entities the game draws with such models
// (beds, signs), so that their shape and texture mapping come straight from the game's definitions.
const THREE = require('three')

const FACES = ['down', 'up', 'west', 'north', 'east', 'south']
const FACE_NORMALS = { down: [0, -1, 0], up: [0, 1, 0], west: [-1, 0, 0], north: [0, 0, -1], east: [1, 0, 0], south: [0, 0, 1] }

// ModelPart.Cube: the four corners and texture rectangle of each face of a box. texOffs [u, v]; box
// [x, y, z, width, height, depth]; texSize [width, height]. Returns [{ face, corners: [[x, y, z, u, v] x 4] }]
// in the game's model units (sixteenths of a block), u and v as fractions of the texture.
function cubeFaces (texOffs, box, texSize, except = []) {
  const [minX, minY, minZ, width, height, depth] = box
  const maxX = minX + width
  const maxY = minY + height
  const maxZ = minZ + depth
  const t0 = [minX, minY, minZ]
  const t1 = [maxX, minY, minZ]
  const t2 = [maxX, maxY, minZ]
  const t3 = [minX, maxY, minZ]
  const l0 = [minX, minY, maxZ]
  const l1 = [maxX, minY, maxZ]
  const l2 = [maxX, maxY, maxZ]
  const l3 = [minX, maxY, maxZ]
  const u0 = texOffs[0]
  const u1 = u0 + depth
  const u2 = u1 + width
  const u22 = u2 + width
  const u3 = u2 + depth
  const u4 = u3 + width
  const v0 = texOffs[1]
  const v1 = v0 + depth
  const v2 = v1 + height
  const polygons = {
    down: [[l1, l0, t0, t1], u1, v0, u2, v1],
    up: [[t2, t3, l3, l2], u2, v1, u22, v0],
    west: [[t0, l0, l3, t3], u0, v1, u1, v2],
    north: [[t1, t0, t3, t2], u1, v1, u2, v2],
    east: [[l1, t1, t2, l2], u2, v1, u3, v2],
    south: [[l0, l1, l2, l3], u3, v1, u4, v2]
  }
  return FACES.filter((face) => !except.includes(face)).map((face) => {
    const [vertices, ua, va, ub, vb] = polygons[face]
    // ModelPart.Polygon: the first vertex takes (u1, v0), then (u0, v0), (u0, v1), (u1, v1)
    const uvs = [[ub, va], [ua, va], [ua, vb], [ub, vb]]
    return { face, corners: vertices.map((vertex, i) => [...vertex, uvs[i][0] / texSize[0], uvs[i][1] / texSize[1]]) }
  })
}

// PartPose: a translation in sixteenths and a rotation applied z, then y, then x (Quaternionf.rotationZYX)
function poseMatrix (pose = {}) {
  const [x, y, z] = pose.offset ?? [0, 0, 0]
  const [xRot, yRot, zRot] = pose.rotation ?? [0, 0, 0]
  const rotation = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(xRot, yRot, zRot, 'ZYX'))
  return new THREE.Matrix4().makeTranslation(x / 16, y / 16, z / 16).multiply(rotation)
}

// A geometry of model parts under a transform. parts: [{ texOffs, box, pose, except }]; transform: a
// THREE.Matrix4 from model space (blocks) to where the mesh's origin is. Faces are wound to face
// outwards after the transform and carry flat normals.
function modelGeometry (parts, texSize, transform = new THREE.Matrix4()) {
  const positions = []
  const normals = []
  const uvs = []
  const indices = []
  for (const part of parts) {
    const matrix = transform.clone().multiply(poseMatrix(part.pose))
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix)
    for (const { face, corners } of cubeFaces(part.texOffs, part.box, texSize, part.except)) {
      const base = positions.length / 3
      const points = corners.map((corner) => new THREE.Vector3(corner[0] / 16, corner[1] / 16, corner[2] / 16).applyMatrix4(matrix))
      const normal = new THREE.Vector3(...FACE_NORMALS[face]).applyMatrix3(normalMatrix).normalize()
      for (let i = 0; i < 4; i++) {
        positions.push(points[i].x, points[i].y, points[i].z)
        normals.push(normal.x, normal.y, normal.z)
        uvs.push(corners[i][3], corners[i][4])
      }
      // wind the two triangles so that their front is the side the normal points to
      const winding = new THREE.Vector3().subVectors(points[1], points[0]).cross(new THREE.Vector3().subVectors(points[2], points[0]))
      if (winding.dot(normal) >= 0) indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
      else indices.push(base, base + 2, base + 1, base, base + 3, base + 2)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  return geometry
}

// Direction.toYRot: the yaw in degrees of a horizontal facing
const FACING_YAW = { south: 0, west: 90, north: 180, east: 270 }

module.exports = { cubeFaces, poseMatrix, modelGeometry, FACING_YAW }
