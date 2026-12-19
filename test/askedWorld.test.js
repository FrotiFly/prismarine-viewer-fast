/* eslint-env jest */
const { AskedWorld, answer } = require('../viewer/lib/askedWorld')

describe('a world that is asked of a worker', () => {
  const world = {
    light: { block: 3, sky: 0 },
    lightAt () { return this.light },
    waterLevel: (x, y) => y < 63 ? 1 : y === 63 ? 8 / 9 : 0,
    fluidAt (x, y, z) {
      const level = this.waterLevel(x, y, z)
      return level > 0 ? { kind: 'water', level } : null
    },
    precipitationAt: (x, z) => x < 0 ? null : { top: x + z, kind: 'rain' }
  }
  let questions, asked
  beforeEach(() => {
    questions = []
    asked = new AskedWorld(question => questions.push(question))
  })
  const reply = () => { while (questions.length > 0) asked.hear(answer(world, questions.shift())) }

  test('knows nothing at first, then what the answer said', () => {
    expect(asked.lightAt({ x: 1.5, y: -0.5, z: 2 })).toBeNull()
    expect(asked.precipitationAt(4, 5)).toBeNull()
    asked.update(0)
    expect(questions[0]).toMatchObject({ lights: [1, -1, 2], columns: [4, 5] })
    reply()
    expect(asked.lightAt({ x: 1.2, y: -0.1, z: 2.9 })).toEqual({ block: 3, sky: 0 })
    expect(asked.precipitationAt(4, 5)).toEqual({ top: 9, kind: 'rain' })
  })

  test('tells whether a place is in water, and until it knows, whether the last one was', () => {
    const at = (y) => asked.inWater({ x: 0, y, z: 0 })
    const ask = (y) => {
      at(y)
      asked.update(0)
      reply()
      return at(y)
    }
    expect(at(60.5)).toBe(false)
    expect(ask(60.5)).toBe(true)
    expect(at(63.5)).toBe(true) // (not asked yet)
    expect(ask(63.95)).toBe(false)
    expect(at(63.5)).toBe(true)
    expect(ask(64.5)).toBe(false)
  })

  test('asks again now and then, and only for what is still looked at', () => {
    asked.lightAt({ x: 0, y: 0, z: 0 })
    asked.lightAt({ x: 9, y: 0, z: 0 })
    asked.update(0)
    reply()
    asked.update(10)
    expect(questions).toHaveLength(0) // nothing new
    asked.lightAt({ x: 0, y: 0, z: 0 })
    asked.update(300)
    expect(questions.pop().lights).toEqual([0, 0, 0])
  })

  test('an answer about the world before is not heard', () => {
    asked.lightAt({ x: 0, y: 0, z: 0 })
    asked.update(0)
    asked.forget()
    asked.lightAt({ x: 0, y: 0, z: 0 })
    reply()
    expect(asked.lightAt({ x: 0, y: 0, z: 0 })).toBeNull()
  })
})
