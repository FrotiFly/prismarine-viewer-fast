/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { cubeFaces, poseMatrix, modelGeometry, FACING_YAW } = require('../viewer/lib/javaModel')
const { isBlockEntity } = require('../viewer/lib/blockEntities')

describe('a model box laid out on its texture (ModelPart.Cube)', () => {
  // the chest's body: texOffs(0, 19).addBox(1, 0, 1, 14, 10, 14) on a 64x64 texture
  const faces = cubeFaces([0, 19], [1, 0, 1, 14, 10, 14], [64, 64])
  const face = (name) => faces.find((entry) => entry.face === name)

  test('has six faces unless some are left out', () => {
    expect(faces.map((entry) => entry.face)).toEqual(['down', 'up', 'west', 'north', 'east', 'south'])
    expect(cubeFaces([0, 0], [0, 0, 0, 1, 1, 1], [16, 16], ['up', 'down']).map((entry) => entry.face)).toEqual(['west', 'north', 'east', 'south'])
  })

  test('the north face sits right of the west face, below the top row, as wide as the box', () => {
    const us = face('north').corners.map((corner) => corner[3] * 64)
    const vs = face('north').corners.map((corner) => corner[4] * 64)
    expect([Math.min(...us), Math.max(...us)]).toEqual([14, 28])
    expect([Math.min(...vs), Math.max(...vs)]).toEqual([33, 43])
    expect(face('north').corners.every((corner) => corner[2] === 1)).toBe(true)
  })

  test('the top and bottom faces are in the top row, depth high', () => {
    const vs = face('up').corners.map((corner) => corner[4] * 64)
    expect([Math.min(...vs), Math.max(...vs)]).toEqual([19, 33])
    const us = face('down').corners.map((corner) => corner[3] * 64)
    expect([Math.min(...us), Math.max(...us)]).toEqual([14, 28])
  })
})

describe('placing a model', () => {
  test('a pose moves by sixteenths and turns', () => {
    const moved = new THREE.Vector3(0, 0, 0).applyMatrix4(poseMatrix({ offset: [0, 9, 1] }))
    expect(moved.toArray()).toEqual([0, 9 / 16, 1 / 16])
    const turned = new THREE.Vector3(1, 0, 0).applyMatrix4(poseMatrix({ rotation: [0, 0, Math.PI / 2] }))
    expect(turned.x).toBeCloseTo(0)
    expect(turned.y).toBeCloseTo(1)
  })

  test('every face is wound to face away from the box, also under a mirroring transform', () => {
    for (const transform of [new THREE.Matrix4(), new THREE.Matrix4().makeScale(2 / 3, -2 / 3, -2 / 3)]) {
      const geometry = modelGeometry([{ texOffs: [0, 0], box: [-4, -4, -4, 8, 8, 8] }], [64, 64], transform)
      const position = geometry.getAttribute('position')
      const normal = geometry.getAttribute('normal')
      const index = geometry.getIndex()
      expect(index.count).toBe(36)
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index.getX(i + k)))
        const winding = b.clone().sub(a).cross(c.clone().sub(a))
        const outward = new THREE.Vector3().fromBufferAttribute(normal, index.getX(i))
        expect(winding.dot(outward)).toBeGreaterThan(0)
        // the box is centred on the origin: outward is away from it
        expect(outward.dot(a.clone().add(b).add(c))).toBeGreaterThan(0)
      }
    }
  })

  test('facings have the game\'s yaws', () => {
    expect(FACING_YAW).toEqual({ south: 0, west: 90, north: 180, east: 270 })
  })
})

describe('which blocks are drawn as block entities', () => {
  test('chests, shulker boxes, beds and plain signs; not hanging signs', () => {
    for (const name of ['chest', 'ender_chest', 'red_bed', 'oak_sign', 'birch_wall_sign', 'purple_shulker_box']) expect(isBlockEntity(name)).toBe(true)
    for (const name of ['oak_hanging_sign', 'stone', 'white_banner']) expect(isBlockEntity(name)).toBe(false)
  })
})
