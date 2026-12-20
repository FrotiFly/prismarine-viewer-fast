/* eslint-env jest */
const { starPositions, celestialDirection, javaRandom } = require('../viewer/lib/sky')
const { sampleTrack, cubicBezier, moonPhaseAt, computeEnvironment } = require('../viewer/lib/environment')

describe('javaRandom', () => {
  test('matches java.util.Random for a known seed', () => {
    // new java.util.Random(42): nextFloat() then nextDouble(), as printed by Java itself
    const random = javaRandom(42n)
    expect(random.nextFloat()).toBeCloseTo(0.7275636, 6)
    expect(random.nextDouble()).toBeCloseTo(0.05466526274716077, 12)
  })
})

describe('stars', () => {
  const stars = starPositions()

  test('about half of the 1500 tries land inside the sphere, all on the sky at radius 100', () => {
    const count = stars.length / 4
    expect(count).toBeGreaterThan(700)
    expect(count).toBeLessThan(860)
    for (let i = 0; i < count; i++) {
      expect(Math.hypot(stars[i * 4], stars[i * 4 + 1], stars[i * 4 + 2])).toBeCloseTo(100, 3)
      expect(stars[i * 4 + 3]).toBeGreaterThanOrEqual(0.15)
      expect(stars[i * 4 + 3]).toBeLessThan(0.25)
    }
  })
})

describe('celestial angles', () => {
  // the shape of the game's sun track: a jump from 360 back to 0 at noon
  const sun = { keyframes: [{ ticks: 6000, value: 360 }, { ticks: 6000, value: 0 }] }

  test('the sun is overhead at noon, in the west at dusk, underfoot at midnight, in the east at dawn', () => {
    const close = (a, b) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5))
    close(celestialDirection(sampleTrack(sun, 6000)), [0, 1, 0])
    close(celestialDirection(sampleTrack(sun, 12000)), [-1, 0, 0])
    close(celestialDirection(sampleTrack(sun, 18000)), [0, -1, 0])
    close(celestialDirection(sampleTrack(sun, 0)), [1, 0, 0])
  })

  test('an eased track bends between its keyframes but meets them', () => {
    const eased = { ...sun, ease: { cubic_bezier: [0.362, 0.241, 0.638, 0.759] } }
    expect(sampleTrack(eased, 6000)).toBeCloseTo(0, 3)
    expect(sampleTrack(eased, 18000)).toBeCloseTo(180, 1) // the curve is symmetric
    expect(sampleTrack(eased, 9000)).not.toBeCloseTo(45, 0)
    expect(cubicBezier([0, 0, 1, 1], 0.3)).toBeCloseTo(0.3, 3)
  })
})

describe('moon and weather', () => {
  const moon = { period_ticks: 192000, tracks: { 'minecraft:visual/moon_phase': { keyframes: [{ ticks: 0, value: 'full_moon' }, { ticks: 24000, value: 'waning_gibbous' }, { ticks: 96000, value: 'new_moon' }] } } }

  test('the phase holds for a day and repeats every eight', () => {
    expect(moonPhaseAt(moon, 100)).toBe('full_moon')
    expect(moonPhaseAt(moon, 30000)).toBe('waning_gibbous')
    expect(moonPhaseAt(moon, 192000 + 96000)).toBe('new_moon')
    expect(moonPhaseAt(undefined, 5)).toBe('full_moon')
  })

  test('rain puts the stars out and greys the clouds', () => {
    const timeline = { tracks: { 'minecraft:visual/star_brightness': { keyframes: [{ ticks: 0, value: 0.5 }] } } }
    expect(computeEnvironment({ timeline, ticks: 18000 }).starBrightness).toBe(0.5)
    const rain = computeEnvironment({ timeline, ticks: 18000, rain: 1 })
    expect(rain.starBrightness).toBe(0)
    expect(rain.cloudColor[0]).toBeLessThan(1)
  })
})

describe('the Fast cloud layer (CloudRenderer)', () => {
  const { cloudCells, cloudPlacement, flatCloudGeometry } = require('../viewer/lib/sky')
  // a 4x4 picture with clouds (alpha 255) at (1, 0) and (2, 3), and one too faint to count (alpha 9) at (3, 3)
  const pixels = { width: 4, height: 4, data: new Uint8Array(64) }
  const paint = (x, y, alpha) => { pixels.data[(x + y * 4) * 4 + 3] = alpha }
  paint(1, 0, 255)
  paint(2, 3, 255)
  paint(3, 3, 9)
  const cells = cloudCells(pixels)

  test('a cell holds a cloud from an alpha of 10', () => {
    expect([...cells.filled]).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0])
  })

  test('the camera\'s cell: the picture repeats, the layer drifts 0.03 blocks a tick east and sits 3.96 blocks north', () => {
    expect(cloudPlacement(cells, 0, 0, 0)).toEqual({ cellX: 0, cellZ: 0, xInCell: 0, zInCell: expect.closeTo(3.96, 6) })
    // 400 ticks drift 12 blocks: one cell
    expect(cloudPlacement(cells, 0, 0, 400).cellX).toBe(1)
    // the picture is 48 blocks across, so 50 blocks east is 2 blocks into the first cell again
    const east = cloudPlacement(cells, 50, -10, 0)
    expect(east.cellX).toBe(0)
    expect(east.xInCell).toBeCloseTo(2)
    expect(east.cellZ).toBe(3)
    expect(east.zInCell).toBeCloseTo(-10 + 3.96 + 48 - 36)
    // the drift wraps with the picture's width times 400 ticks
    expect(cloudPlacement(cells, 7, 0, 4 * 400 + 100)).toEqual(cloudPlacement(cells, 7, 0, 100))
  })

  test('one square 12 blocks across for each cell with a cloud within the range, in blocks from the camera\'s cell', () => {
    const squares = (range) => {
      const position = flatCloudGeometry(cells, 0, 0, range).getAttribute('position')
      const found = []
      for (let i = 0; i < position.count; i += 6) found.push([position.getX(i), position.getZ(i)])
      for (let i = 0; i < position.count; i++) expect(position.getY(i)).toBe(0)
      return found.sort()
    }
    // a range of one chunk is two cells out (ceil(16 / 12)): of the repeating picture only (1, 0) is
    // within that circle; (2, 3) is one row north of the camera's, two cells east: 5 > 2 * 2
    expect(squares(1)).toEqual([[12, 0]])
    // two chunks, three cells: (1, 0) again three cells west (9 <= 9), and (2, 3) both ways
    expect(squares(2)).toEqual([[-36, 0], [-24, -12], [12, 0], [24, -12]].sort())
  })

  test('Fancy: a box for a cell, its top or bottom as the camera is, open sides only towards the camera, faces inside near it', () => {
    const { fancyCloudGeometry, cloudSide } = require('../viewer/lib/sky')
    // the faces of the cell (1, 0), one cell east of the camera's: [direction by its shade and normal]
    const faces = (side) => {
      const geometry = fancyCloudGeometry(cells, 0, 0, side, 1)
      const position = geometry.getAttribute('position')
      const shade = geometry.getAttribute('shade')
      const found = []
      for (let i = 0; i < position.count; i += 6) {
        const corner = (k) => [position.getX(i + k), position.getY(i + k), position.getZ(i + k)]
        const [a, b, c] = [corner(0), corner(1), corner(2)]
        const u = a.map((v, k) => b[k] - v)
        const w = a.map((v, k) => c[k] - v)
        const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]].map(Math.sign)
        found.push(`${Math.round(shade.getX(i) * 100) / 100} ${normal.join(',')}`)
      }
      return found
    }
    expect(cloudSide(10)).toBe('below')
    expect(cloudSide(-2)).toBe('inside')
    expect(cloudSide(-5)).toBe('above')
    // below: the bottom (0.7) facing down, no top; the west side (0.9) towards the camera, as the cell west
    // is empty; no east side away from it; and, the camera's neighbour, all six faces again inside
    const below = faces('below')
    expect(below.slice(0, 2)).toEqual(['0.7 0,-1,0', '0.9 -1,0,0'])
    expect(below.slice(2)).toHaveLength(6)
    expect(below.slice(2).map((face) => face.split(' ')[0])).toEqual(['0.7', '1', '0.8', '0.8', '0.9', '0.9'])
    expect(faces('above').slice(0, 2)).toEqual(['1 0,1,0', '0.9 -1,0,0'])
    expect(faces('inside').slice(0, 3)).toEqual(['1 0,1,0', '0.7 0,-1,0', '0.9 -1,0,0'])
  })
})
