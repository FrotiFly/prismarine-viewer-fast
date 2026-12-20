/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { ParticleEngine, Particle, collide, shown } = require('../viewer/lib/particles')

// An engine with no pictures to load, in a world of stone below y 64 (each block a whole box)
function engine (shapesAt = (x, y, z) => y < 64 ? [[0, 0, 0, 1, 1, 1]] : []) {
  const made = new ParticleEngine(new THREE.Scene(), '26.1', {}, { shapesAt, levelsAt: () => ({ block: 0, sky: 15 }) })
  made.spriteSets.flame = { pick: () => [0, 1, 0, 1], get: () => [0, 1, 0, 1], first: () => [0, 1, 0, 1] }
  return made
}

describe('a particle among blocks (Entity.collideBoundingBox)', () => {
  test('falls onto the ground and stops there, moving no further down', () => {
    const shapes = (x, y, z) => y < 64 ? [[0, 0, 0, 1, 1, 1]] : []
    expect(collide([0.4, 64.5, 0.4, 0.6, 64.7, 0.6], [0, -1, 0], shapes)).toEqual([0, -0.5, 0])
    // (into a wall, along x, but free to fall)
    const wall = (x, y, z) => x === 1 ? [[0, 0, 0, 1, 1, 1]] : []
    const [xa, ya] = collide([0.7, 70, 0.4, 0.9, 70.2, 0.6], [0.5, -0.25, 0], wall)
    expect(xa).toBeCloseTo(0.1, 9)
    expect(ya).toBe(-0.25)
  })

  test('a particle with physics lands, and is held where it lands', () => {
    const made = engine()
    const particle = new Particle(made, 0.5, 64.3, 0.5)
    particle.gravity = 1
    particle.lifetime = 100
    for (let i = 0; i < 20; i++) particle.tick()
    expect(particle.y).toBeCloseTo(64, 9)
    expect(particle.onGround || particle.stoppedByCollision).toBe(true)
  })
})

describe('which particles the Particles option shows (ClientLevel.addParticle)', () => {
  test('all of them at All; none at Minimal but those that must be shown, one time in ten', () => {
    const tries = 3000
    const count = (option, alwaysShow) => Array.from({ length: tries }, () => shown(option, alwaysShow)).filter(Boolean).length
    expect(count('all', false)).toBe(tries)
    expect(count('minimal', false)).toBe(0)
    // (one in ten taken as Decreased, of which two in three are shown: one in fifteen)
    expect(count('minimal', true) / tries).toBeCloseTo(1 / 15, 1)
    expect(count('decreased', false) / tries).toBeCloseTo(2 / 3, 1)
  })

  test('none further than 32 blocks from the camera, unless the server says to show it whatever', () => {
    const made = engine()
    made.camera.set(0, 64, 0)
    expect(made.addParticle('flame', 40, 64, 0)).toBe(null)
    expect(made.addParticle('flame', 40, 64, 0, 0, 0, 0, { overrideLimiter: true })).not.toBe(null)
    made.setOption('minimal')
    expect(made.addParticle('flame', 1, 64, 0)).toBe(null)
    expect(made.addParticle('flame', 1, 64, 0, 0, 0, 0, { overrideLimiter: true })).not.toBe(null)
  })
})

describe('particles the server sends (ClientPacketListener.handleParticleEvent)', () => {
  test('none of a count is one particle, sent at the speed times the offset; more are each their own', () => {
    const made = engine()
    made.camera.set(0, 70, 2)
    made.serverParticles({ kind: 'flame', x: 0, y: 70, z: 0, offset: [1, 0, 0], speed: 0.5, count: 0 })
    expect(made.particles.length).toBe(1)
    // (a flame keeps what it is sent with, and a hundredth of its own spread)
    expect(made.particles[0].xd).toBeCloseTo(0.5, 1)
    made.serverParticles({ kind: 'flame', x: 0, y: 70, z: 0, offset: [0.2, 0.2, 0.2], speed: 0, count: 7 })
    expect(made.particles.length).toBe(8)
    made.serverParticles({ kind: 'not_a_particle', x: 0, y: 70, z: 0, count: 3 })
    expect(made.particles.length).toBe(8)
  })

  test('a flame glows the more the older it is, and lives out its life', () => {
    const made = engine()
    const flame = made.create('flame', 0, 70, 0, 0, 0, 0)
    expect(flame.lightAt(0)[0]).toBe(0)
    flame.age = Math.floor(flame.lifetime / 2)
    expect(flame.lightAt(0)[0]).toBeGreaterThan(6)
    for (let i = 0; i <= flame.lifetime + 1; i++) made.tick()
    expect(made.particles.length).toBe(0)
  })
})

describe('a drop of water (DripParticle)', () => {
  test('hangs for two seconds, falls, and splashes where it lands', () => {
    const made = engine()
    for (const kind of ['dripping_water', 'falling_water', 'splash']) made.spriteSets[kind] = made.spriteSets.flame
    made.camera.set(0, 66, 0)
    made.create('dripping_water', 0.5, 66, 0.5, 0, 0, 0)
    for (let i = 0; i < 41; i++) made.tick()
    expect(made.particles.map((p) => p.hang ?? p.land)).toEqual(['splash'])
    // (it falls two blocks to the stone at 64 and splashes there)
    for (let i = 0; i < 40 && made.particles[0].land; i++) made.tick()
    expect(made.particles.length).toBe(1)
    expect(made.particles[0].land).toBe(undefined)
    expect(made.particles[0].y).toBeCloseTo(64, 1)
  })
})

describe('what entities throw out (handleEntityEvent, handleAnimate)', () => {
  const box = () => ({ x: 0, y: 64, z: 0, width: 0.9, height: 1.4 })
  const kinds = (made) => made.particles.map((particle) => particle.constructor.name)
  const ready = () => {
    const made = engine()
    for (const kind of ['heart', 'poof', 'crit', 'smoke', 'totem_of_undying']) made.spriteSets[kind] = made.spriteSets.flame
    made.camera.set(0, 64, 3)
    return made
  }

  test('an animal in love seven hearts; the same event of a creature that is not an animal nothing', () => {
    const made = ready()
    made.entityEvent(18, 'cow', box)
    expect(kinds(made)).toEqual(Array(7).fill('HeartParticle'))
    made.clear()
    made.entityEvent(18, 'zombie', box)
    expect(made.particles).toEqual([])
  })

  test('a death twenty puffs about its box; a critical hit sparks for three ticks out of its middle', () => {
    const made = ready()
    made.entityEvent(60, 'zombie', box)
    expect(made.particles.length).toBe(20)
    made.clear()
    made.entityEvent('crit', 'zombie', box)
    // (the emitter and what it threw the tick it was made: of 16 tries, those inside a ball)
    const first = made.particles.length
    // (about half of 16 tries a tick fall inside the ball)
    expect(first).toBeGreaterThan(1)
    made.tick()
    made.tick()
    const emitters = made.particles.filter((particle) => particle.constructor.name === 'TrackingEmitter')
    expect(emitters.length).toBe(0)
    expect(made.particles.length).toBeGreaterThan(first)
  })
})

describe('the bits of an item eaten or broken (LivingEntity.spawnItemParticles)', () => {
  test('five, from below the eyes, ahead along the look', () => {
    const made = engine()
    made.itemSprites = new Map([['apple', [0, 0.25, 0, 0.25]]])
    made.camera.set(0, 65, 0)
    const box = { x: 0, y: 64, z: 0, width: 0.6, height: 1.8, eye: 1.62 }
    // (the game's yaw 0 looks south, +z; 180 north)
    made.itemBits('apple', box, 180, 0)
    expect(made.particles.length).toBe(5)
    for (const particle of made.particles) {
      expect(particle.z).toBeCloseTo(-0.6, 1)
      expect(particle.y).toBeLessThan(64 + 1.62 - 0.29)
      expect(particle.atlas).toBe('items')
    }
  })
})

describe('a firework going off (FireworkRocketEntity 17, FireworkParticles.Starter)', () => {
  const ready = () => {
    const made = engine()
    for (const kind of ['firework', 'flash', 'poof']) made.spriteSets[kind] = made.spriteSets.flame
    made.camera.set(0, 70, 3)
    return made
  }
  const box = () => ({ x: 0, y: 70, z: 0, width: 0.25, height: 0.25 })

  test('a rocket of no explosions only puffs', () => {
    const made = ready()
    made.entityEvent('firework', 'firework_rocket', box, { explosions: [] })
    expect(made.particles.length).toBeGreaterThanOrEqual(2)
    expect(made.particles.every((p) => p.constructor.name === 'ExplodeParticle')).toBe(true)
  })

  test('each explosion two ticks after the last, in its shape and colour, with a flash', () => {
    const made = ready()
    made.entityEvent('firework', 'firework_rocket', box, { explosions: [{ shape: 'small_ball', colors: [0xff0000] }, { shape: 'burst', colors: [0x0000ff] }] })
    made.tick()
    const sparks = () => made.particles.filter((p) => p.constructor.name === 'FireworkSpark')
    // (a small ball: the outside of a cube of five steps each way, and its middle row through)
    const ball = sparks().length
    expect(ball).toBeGreaterThan(50)
    expect(sparks().every((p) => p.rCol === 1 && p.bCol === 0)).toBe(true)
    expect(made.particles.some((p) => p.constructor.name === 'FireworkFlash')).toBe(true)
    made.tick()
    made.tick()
    // (and then seventy sparks of the burst, in blue)
    expect(sparks().filter((p) => p.bCol === 1).length).toBe(70)
  })
})

describe('particles drawn as quads of their own (ShriekParticle, VibrationSignalParticle)', () => {
  test('a vibration goes to the block that heard it in the ticks it is given, as two quads', () => {
    const made = engine()
    made.spriteSets.vibration = made.spriteSets.flame
    made.camera.set(0, 70, 0)
    const vibration = made.create('vibration', 0.5, 70.5, 0.5, 0, 0, 0, { positionType: 'block', position: { x: 4, y: 70, z: 0 }, ticks: 8 })
    expect(vibration.quads(0).length).toBe(2)
    for (let i = 0; i < 7; i++) made.tick()
    expect(vibration.x).toBeCloseTo(4.5, 6)
    made.tick()
    made.tick()
    expect(made.particles.length).toBe(0)
  })

  test('a shriek waits out its delay, then rises as two tilted quads', () => {
    const made = engine()
    made.spriteSets.shriek = made.spriteSets.flame
    made.camera.set(0, 70, 0)
    const shriek = made.create('shriek', 0.5, 70, 0.5, 0, 0, 0, 3)
    expect(shriek.quads(0)).toEqual([])
    for (let i = 0; i < 4; i++) made.tick()
    expect(shriek.quads(0).length).toBe(2)
    expect(shriek.y).toBeGreaterThan(70)
  })
})
