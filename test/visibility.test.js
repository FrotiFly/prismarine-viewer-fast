/* eslint-env jest */
const { openSides, sectionsInSight, plugs, ALL_OPEN } = require('../viewer/lib/visibility')

const at = (x, y, z) => y * 256 + z * 16 + x

describe('which sides of a section are open to each other', () => {
  test('a section with room in it is open throughout; a full one is shut', () => {
    expect(openSides(() => false)).toBe(null)
    expect(openSides(i => i < 255)).toBe(null)
    expect(openSides(() => true)).toEqual([0, 0, 0, 0, 0, 0])
  })

  test('a floor parts above from below', () => {
    const open = openSides(i => i >> 8 === 7)
    expect(open[2] & 8).toBe(0) // not from under it to over it
    expect(open[2] & 1).toBe(1) // but to the west, below the floor
    expect(open[0]).toBe(ALL_OPEN) // and from the west to both
  })

  test('a tunnel bends from one side to another and leads nowhere else', () => {
    const tunnel = new Set()
    for (let x = 0; x <= 8; x++) tunnel.add(at(x, 5, 5))
    for (let z = 5; z < 16; z++) tunnel.add(at(8, 5, z))
    expect(openSides(i => !tunnel.has(i))).toEqual([1 | 32, 0, 0, 0, 0, 1 | 32])
  })
})

describe('which sections are in sight', () => {
  const box = (nx, ny, nz, sides) => {
    const open = new Uint8Array(nx * ny * nz * 6).fill(ALL_OPEN)
    for (const [index, value] of Object.entries(sides)) open.set(value, index * 6)
    return open
  }

  test('all of them where nothing is in the way', () => {
    expect([...sectionsInSight(box(3, 2, 3, {}), 3, 2, 3, 1, 1, 1)].every(Boolean)).toBe(true)
  })

  test('a wall is seen and what is behind it is not', () => {
    const shut = [0, 0, 0, 0, 0, 0]
    expect([...sectionsInSight(box(4, 1, 1, { 1: shut }), 4, 1, 1, 0, 0, 0)]).toEqual([1, 1, 0, 0])
  })

  test('one does not see round a corner and back', () => {
    // a row of three with the middle one shut, and an open row beside it: past the wall and back again is
    // no line of sight for a camera in line with the wall... but is from the next section over
    const shut = [0, 0, 0, 0, 0, 0]
    const open = box(3, 1, 2, { 1: shut })
    expect(sectionsInSight(open, 3, 1, 2, 0, 0, 0)[2]).toBe(0)
    expect(sectionsInSight(open, 3, 1, 2, 0, 0, 1)[2]).toBe(1)
  })

  test('a plug closes each side of what is in sight that has something out of sight behind it', () => {
    // a row of four, the last two out of sight: one square, a little into the third
    const corners = plugs([1, 1, 0, 0], 4, 1, 1)
    expect(corners).toHaveLength(6 * 3)
    for (let i = 0; i < corners.length; i += 3) expect(corners[i]).toBeCloseTo(32.05)
    expect(plugs([1, 1, 1, 1], 4, 1, 1)).toEqual([]) // nothing at the edge of the world
  })

  test('no plug stands in, or faces, a layer of sections too far up or down to be drawn', () => {
    // a column of four, the top one out of sight: a plug under it, unless it is beyond the render distance
    expect(plugs([1, 1, 1, 0], 1, 4, 1)).toHaveLength(6 * 3)
    expect(plugs([1, 1, 1, 0], 1, 4, 1, (y) => y < 3)).toEqual([])
    // the bottom two too far down: those in sight there have none, and the top one's out-of-sight neighbour
    // above still has its plug
    expect(plugs([0, 1, 1, 0], 1, 4, 1, (y) => y >= 2)).toHaveLength(6 * 3)
  })

  // Against the plain truth: lines drawn from all over the camera's section through random walls
  test('nothing that a line of sight reaches is ever left out', () => {
    let seed = 7
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    const n = 5
    for (let world = 0; world < 30; world++) {
      const shut = Array.from({ length: n * n * n }, () => random() < 0.45)
      const centre = (2 * n + 2) * n + 2
      shut[centre] = false
      const open = new Uint8Array(n * n * n * 6)
      shut.forEach((is, i) => open.fill(is ? 0 : ALL_OPEN, i * 6, i * 6 + 6))
      const visible = sectionsInSight(open, n, n, n, 2, 2, 2)
      for (let ray = 0; ray < 400; ray++) {
        const p = [2 + random(), 2 + random(), 2 + random()]
        const d = [random() - 0.5, random() - 0.5, random() - 0.5]
        for (let t = 0; t < 20; t += 0.01) {
          const [x, y, z] = p.map((v, i) => Math.floor(v + d[i] * t))
          if (Math.min(x, y, z) < 0 || Math.max(x, y, z) >= n) break
          const i = (y * n + z) * n + x
          // (a step across an edge can skip a section the line only grazes: those are told by their neighbours)
          if (!visible[i]) {
            const before = p.map((v, k) => Math.floor(v + d[k] * (t - 0.01)))
            const crossed = [x, y, z].filter((v, k) => v !== before[k]).length
            expect(crossed).toBeGreaterThan(1)
            break
          }
          if (shut[i]) break
        }
      }
    }
  })
})
