// Particles as the game draws them (net.minecraft.client.particle): each a quad turned to face the camera,
// lit by the light where it is, that moves, falls and bumps into blocks as Particle.tick has it, with the
// pictures of the game's own sprite sets (the models file's `particleSprites`, from assets/minecraft/particles).
// What is shown follows the game's Particles option (ClientLevel.addParticle): 'all', 'decreased' or 'minimal'.
const THREE = require('three')

// java.util.Random's kind of numbers, as a particle's own RandomSource gives them (the game seeds each
// particle's from the clock: these are Math.random's)
const random = {
  nextFloat: () => Math.random(),
  nextInt: (bound) => Math.floor(Math.random() * bound),
  nextBoolean: () => Math.random() < 0.5,
  nextGaussian () {
    let u = 0
    while (u === 0) u = Math.random()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random())
  }
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

// A sprite set (ParticleResources.MutableSpriteSet): pictures picked by age or at random
class SpriteSet {
  constructor (sprites) {
    this.sprites = sprites
  }

  get (index, max) {
    return this.sprites[Math.floor(index * (this.sprites.length - 1) / max)]
  }

  pick () {
    return this.sprites[random.nextInt(this.sprites.length)]
  }

  first () {
    return this.sprites[0]
  }
}

// How far a particle with physics may go in a tick and still bump into blocks (Particle's
// MAXIMUM_COLLISION_VELOCITY_SQUARED)
const MOST_COLLIDING_SPEED_SQUARED = 100 * 100
const EPSILON = 1e-7

/**
 * A particle (Particle and SingleQuadParticle). `speed`: the velocity it is given, [xa, ya, za], which the
 * game's second constructor spreads at random and normalises; none for one that starts still.
 */
class Particle {
  constructor (engine, x, y, z, speed) {
    this.engine = engine
    this.bb = [0, 0, 0, 0, 0, 0]
    this.bbWidth = 0.6
    this.bbHeight = 1.8
    this.onGround = false
    this.hasPhysics = true
    this.stoppedByCollision = false
    this.removed = false
    this.age = 0
    this.gravity = 0
    this.friction = 0.98
    this.speedUpWhenYMotionIsBlocked = false
    this.xd = 0
    this.yd = 0
    this.zd = 0
    this.setSize(0.2, 0.2)
    this.setPos(x, y, z)
    this.xo = x
    this.yo = y
    this.zo = z
    this.lifetime = Math.floor(4 / (random.nextFloat() * 0.9 + 0.1))
    if (speed) {
      const [xa, ya, za] = speed
      this.xd = xa + (random.nextFloat() * 2 - 1) * 0.4
      this.yd = ya + (random.nextFloat() * 2 - 1) * 0.4
      this.zd = za + (random.nextFloat() * 2 - 1) * 0.4
      const pace = (random.nextFloat() + random.nextFloat() + 1) * 0.15
      const length = Math.sqrt(this.xd * this.xd + this.yd * this.yd + this.zd * this.zd)
      this.xd = this.xd / length * pace * 0.4
      this.yd = this.yd / length * pace * 0.4 + 0.1
      this.zd = this.zd / length * pace * 0.4
    }
    // SingleQuadParticle
    this.quadSize = 0.1 * (random.nextFloat() * 0.5 + 0.5) * 2
    this.rCol = 1
    this.gCol = 1
    this.bCol = 1
    this.alpha = 1
    this.roll = 0
    this.oRoll = 0
    this.sprite = null
    this.layer = 'opaque'
  }

  setPower (power) {
    this.xd *= power
    this.yd = (this.yd - 0.1) * power + 0.1
    this.zd *= power
    return this
  }

  scale (scale) {
    this.quadSize *= scale
    this.setSize(0.2 * scale, 0.2 * scale)
    return this
  }

  setColor (r, g, b) {
    this.rCol = r
    this.gCol = g
    this.bCol = b
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    this.yd -= 0.04 * this.gravity
    this.move(this.xd, this.yd, this.zd)
    if (this.speedUpWhenYMotionIsBlocked && this.y === this.yo) {
      this.xd *= 1.1
      this.zd *= 1.1
    }
    this.xd *= this.friction
    this.yd *= this.friction
    this.zd *= this.friction
    if (this.onGround) {
      this.xd *= 0.7
      this.zd *= 0.7
    }
  }

  remove () {
    this.removed = true
  }

  setSize (w, h) {
    if (w === this.bbWidth && h === this.bbHeight) return
    this.bbWidth = w
    this.bbHeight = h
    const bb = this.bb
    const minX = (bb[0] + bb[3] - w) / 2
    const minZ = (bb[2] + bb[5] - w) / 2
    this.bb = [minX, bb[1], minZ, minX + w, bb[1] + h, minZ + w]
  }

  setPos (x, y, z) {
    this.x = x
    this.y = y
    this.z = z
    const w = this.bbWidth / 2
    this.bb = [x - w, y, z - w, x + w, y + this.bbHeight, z + w]
  }

  move (xa, ya, za) {
    if (this.stoppedByCollision) return
    const [originalXa, originalYa, originalZa] = [xa, ya, za]
    if (this.hasPhysics && (xa !== 0 || ya !== 0 || za !== 0) && xa * xa + ya * ya + za * za < MOST_COLLIDING_SPEED_SQUARED) {
      [xa, ya, za] = collide(this.bb, [xa, ya, za], (x, y, z) => this.engine.shapesAt(x, y, z))
    }
    if (xa !== 0 || ya !== 0 || za !== 0) {
      const bb = this.bb
      this.bb = [bb[0] + xa, bb[1] + ya, bb[2] + za, bb[3] + xa, bb[4] + ya, bb[5] + za]
      this.setLocationFromBoundingBox()
    }
    if (Math.abs(originalYa) >= 1e-5 && Math.abs(ya) < 1e-5) this.stoppedByCollision = true
    this.onGround = originalYa !== ya && originalYa < 0
    if (originalXa !== xa) this.xd = 0
    if (originalZa !== za) this.zd = 0
  }

  setLocationFromBoundingBox () {
    const bb = this.bb
    this.x = (bb[0] + bb[3]) / 2
    this.y = bb[1]
    this.z = (bb[2] + bb[5]) / 2
  }

  // The light it is drawn in: [block, sky] levels (0..15, in sixteenths), as Particle.getLightCoords has it: the
  // light where it is, or full sky light where the world is not known
  lightAt (partial) {
    return this.engine.levelsAt(this.x, this.y, this.z) ?? [0, 15]
  }

  quadSizeAt (partial) {
    return this.quadSize
  }

  setSpriteFromAge (sprites) {
    if (!this.removed) this.sprite = sprites.get(this.age, this.lifetime)
  }
}

/**
 * Where a box can go of `movement` among the blocks' collision boxes (Entity.collideBoundingBox for no entity:
 * Shapes.collide along each axis in turn, up and down first, then the way it moves most of the two others).
 * `shapesAt(x, y, z)`: a block's boxes, [[x0, y0, z0, x1, y1, z1], ...] within it, or null for none.
 */
function collide (bb, movement, shapesAt) {
  const xa = movement[0]
  const ya = movement[1]
  const za = movement[2]
  const boxes = []
  const minX = (xa < 0 ? bb[0] + xa : bb[0]) - EPSILON
  const minY = (ya < 0 ? bb[1] + ya : bb[1]) - EPSILON
  const minZ = (za < 0 ? bb[2] + za : bb[2]) - EPSILON
  const maxX = (xa > 0 ? bb[3] + xa : bb[3]) + EPSILON
  const maxY = (ya > 0 ? bb[4] + ya : bb[4]) + EPSILON
  const maxZ = (za > 0 ? bb[5] + za : bb[5]) + EPSILON
  const x0 = Math.floor(minX) - 1; const x1 = Math.floor(maxX) + 1
  const y0 = Math.floor(minY) - 1; const y1 = Math.floor(maxY) + 1
  const z0 = Math.floor(minZ) - 1; const z1 = Math.floor(maxZ) + 1
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        const shapes = shapesAt(x, y, z)
        if (!shapes) continue
        for (let i = 0; i < shapes.length; i++) {
          const s = shapes[i]
          boxes.push([x + s[0], y + s[1], z + s[2], x + s[3], y + s[4], z + s[5]])
        }
      }
    }
  }
  const box0 = bb[0]; const box1 = bb[1]; const box2 = bb[2]
  const box3 = bb[3]; const box4 = bb[4]; const box5 = bb[5]
  const box = [box0, box1, box2, box3, box4, box5]
  const result = [xa, ya, za]
  // (Direction.axisStepOrder: y, then the larger of x and z)
  const o0 = 1
  const o1 = Math.abs(xa) < Math.abs(za) ? 2 : 0
  const o2 = o1 === 2 ? 0 : 2
  const boxCount = boxes.length
  for (let step = 0; step < 3; step++) {
    const axis = step === 0 ? o0 : step === 1 ? o1 : o2
    let delta = result[axis]
    if (delta === 0) continue
    const a1 = axis === 0 ? 1 : 0
    const a2 = axis === 2 ? 1 : 2
    const b1Min = box[a1] + EPSILON
    const b1Max = box[a1 + 3] - EPSILON
    const b2Min = box[a2] + EPSILON
    const b2Max = box[a2 + 3] - EPSILON
    const baMin = box[axis]
    const baMax = box[axis + 3]
    for (let i = 0; i < boxCount; i++) {
      const other = boxes[i]
      if (!(other[a1 + 3] > b1Min && other[a1] < b1Max && other[a2 + 3] > b2Min && other[a2] < b2Max)) continue
      if (delta > 0 && other[axis] >= baMax - EPSILON) {
        const d = other[axis] - baMax
        if (d < delta) delta = d
      } else if (delta < 0 && other[axis + 3] <= baMin + EPSILON) {
        const d = other[axis + 3] - baMin
        if (d > delta) delta = d
      }
    }
    result[axis] = delta
    box[axis] += delta
    box[axis + 3] += delta
  }
  return result
}

// RisingParticle: drifts up a little way from where it is put, slowing
class RisingParticle extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, sprite) {
    super(engine, x, y, z, [xd, yd, zd])
    this.sprite = sprite
    this.friction = 0.96
    this.xd = this.xd * 0.01 + xd
    this.yd = this.yd * 0.01 + yd
    this.zd = this.zd * 0.01 + zd
    this.setPos(
      this.x + (random.nextFloat() - random.nextFloat()) * 0.05,
      this.y + (random.nextFloat() - random.nextFloat()) * 0.05,
      this.z + (random.nextFloat() - random.nextFloat()) * 0.05)
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    this.lifetime = Math.floor(8 / (random.nextFloat() * 0.8 + 0.2)) + 4
  }
}

// FlameParticle: goes where it is sent through anything, shrinks, and glows the more the older it is
class FlameParticle extends RisingParticle {
  move (xa, ya, za) {
    const bb = this.bb
    this.bb = [bb[0] + xa, bb[1] + ya, bb[2] + za, bb[3] + xa, bb[4] + ya, bb[5] + za]
    this.setLocationFromBoundingBox()
  }

  quadSizeAt (partial) {
    const s = (this.age + partial) / this.lifetime
    return this.quadSize * (1 - s * s * 0.5)
  }

  // (LightCoordsUtil.addSmoothBlockEmission: block light added by the part of its life gone, whole sixteenths)
  lightAt (partial) {
    const [block, sky] = super.lightAt(partial)
    const added = Math.floor(clamp((this.age + partial) / this.lifetime, 0, 1) * 240)
    return [Math.min(block * 16 + added, 240) / 16, sky]
  }
}

// BaseAshSmokeParticle: smoke and ash, darker at random, growing in at first, its picture by its age
class AshSmokeParticle extends Particle {
  constructor (engine, x, y, z, dir, xa, ya, za, scale, sprites, colorRandom, maxLifetime, gravity, hasPhysics) {
    super(engine, x, y, z, [0, 0, 0])
    this.friction = 0.96
    this.gravity = gravity
    this.speedUpWhenYMotionIsBlocked = true
    this.sprites = sprites
    this.xd = this.xd * dir[0] + xa
    this.yd = this.yd * dir[1] + ya
    this.zd = this.zd * dir[2] + za
    const col = random.nextFloat() * colorRandom
    this.setColor(col, col, col)
    this.quadSize *= 0.75 * scale
    this.lifetime = Math.max(Math.floor(maxLifetime / (random.nextFloat() * 0.8 + 0.2) * scale), 1)
    this.setSpriteFromAge(sprites)
    this.hasPhysics = hasPhysics
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// SuspendedParticle: a speck that hangs in the air (spores) or the water, through anything, an eighth lower
class SuspendedParticle extends Particle {
  constructor (engine, x, y, z, sprite, speed) {
    super(engine, x, y - 0.125, z, speed)
    this.sprite = sprite
    this.setSize(0.01, 0.01)
    this.quadSize *= random.nextFloat() * 0.6 + (speed ? 0.6 : 0.2)
    this.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2))
    this.hasPhysics = false
    this.friction = 1
    this.gravity = 0
  }
}

// SmokeParticle (and LargeSmokeParticle at 2.5 times, WhiteSmokeParticle pale)
const smoke = (scale, colour) => (engine, sprites, x, y, z, xa, ya, za) => {
  const particle = new AshSmokeParticle(engine, x, y, z, [0.1, 0.1, 0.1], xa, ya, za, scale, sprites, 0.3, 8, -0.1, true)
  if (colour) particle.setColor(...colour)
  return particle
}

// LavaParticle: a spark that leaps, falls, shrinks and smokes, at full block light
class LavaParticle extends Particle {
  constructor (engine, x, y, z, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.gravity = 0.75
    this.friction = 0.999
    this.xd *= 0.8
    this.yd *= 0.8
    this.zd *= 0.8
    this.yd = random.nextFloat() * 0.4 + 0.05
    this.quadSize *= random.nextFloat() * 2 + 0.2
    this.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2))
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  quadSizeAt (partial) {
    const s = (this.age + partial) / this.lifetime
    return this.quadSize * (1 - s * s)
  }

  tick () {
    super.tick()
    if (!this.removed && random.nextFloat() > this.age / this.lifetime) this.engine.addParticle('smoke', this.x, this.y, this.z, this.xd, this.yd, this.zd)
  }
}

// CritParticle: a spark struck off, greying to red as it goes
class CritParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.friction = 0.7
    this.gravity = 0.5
    this.xd = this.xd * 0.1 + xa * 0.4
    this.yd = this.yd * 0.1 + ya * 0.4
    this.zd = this.zd * 0.1 + za * 0.4
    const col = random.nextFloat() * 0.3 + 0.6
    this.setColor(col, col, col)
    this.quadSize *= 0.75
    this.lifetime = Math.max(Math.floor(6 / (random.nextFloat() * 0.8 + 0.6)), 1)
    this.hasPhysics = false
    this.tick()
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    super.tick()
    this.gCol *= 0.96
    this.bCol *= 0.9
  }
}

// HeartParticle: rises and slows, growing in
class HeartParticle extends Particle {
  constructor (engine, x, y, z, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.speedUpWhenYMotionIsBlocked = true
    this.friction = 0.86
    this.xd *= 0.01
    this.yd = this.yd * 0.01 + 0.1
    this.zd *= 0.01
    this.quadSize *= 1.5
    this.lifetime = 16
    this.hasPhysics = false
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }
}

// SuspendedTownParticle: a mote that drifts, slowing, through anything (happy villagers, mycelium, composting)
class SuspendedTownParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z, [xa, ya, za])
    this.sprite = sprite
    const br = random.nextFloat() * 0.1 + 0.2
    this.setColor(br, br, br)
    this.setSize(0.02, 0.02)
    this.quadSize *= random.nextFloat() * 0.6 + 0.5
    this.xd *= 0.02
    this.yd *= 0.02
    this.zd *= 0.02
    this.lifetime = Math.floor(20 / (random.nextFloat() * 0.8 + 0.2))
  }

  move (xa, ya, za) {
    const bb = this.bb
    this.bb = [bb[0] + xa, bb[1] + ya, bb[2] + za, bb[3] + xa, bb[4] + ya, bb[5] + za]
    this.setLocationFromBoundingBox()
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.lifetime-- <= 0) {
      this.remove()
      return
    }
    this.move(this.xd, this.yd, this.zd)
    this.xd *= 0.99
    this.yd *= 0.99
    this.zd *= 0.99
  }
}

// ExplodeParticle: a puff (poof) that rises and slows, its picture by its age
class ExplodeParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.gravity = -0.1
    this.friction = 0.9
    this.xd = xa + (random.nextFloat() * 2 - 1) * 0.05
    this.yd = ya + (random.nextFloat() * 2 - 1) * 0.05
    this.zd = za + (random.nextFloat() * 2 - 1) * 0.05
    const col = random.nextFloat() * 0.3 + 0.7
    this.setColor(col, col, col)
    this.quadSize = 0.1 * (random.nextFloat() * random.nextFloat() * 6 + 1)
    this.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2)) + 2
    this.setSpriteFromAge(sprites)
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// HugeExplosionParticle: a flash of fire, fully lit, that stays where it is; smaller the later in its seed's life
class HugeExplosionParticle extends Particle {
  constructor (engine, x, y, z, size, sprites) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprites = sprites
    this.lifetime = 6 + random.nextInt(4)
    const col = random.nextFloat() * 0.6 + 0.4
    this.setColor(col, col, col)
    this.quadSize = 2 * (1 - size * 0.5)
    this.setSpriteFromAge(sprites)
  }

  lightAt () {
    return [15, 15]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) this.remove()
    else this.setSpriteFromAge(this.sprites)
  }
}

// HugeExplosionSeedParticle: not drawn, it scatters six explosions a tick for eight ticks
class HugeExplosionSeedParticle extends Particle {
  constructor (engine, x, y, z) {
    super(engine, x, y, z, [0, 0, 0])
    this.lifetime = 8
  }

  tick () {
    for (let i = 0; i < 6; i++) {
      this.engine.addParticle('explosion',
        this.x + (Math.random() - Math.random()) * 4, this.y + (Math.random() - Math.random()) * 4, this.z + (Math.random() - Math.random()) * 4,
        this.age / this.lifetime, 0, 0)
    }
    if (++this.age === this.lifetime) this.remove()
  }
}

// PlayerCloudParticle: a translucent cloud that rises and grows in (a player's or a mob's poof, a sneeze)
class PlayerCloudParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprites = sprites
    this.layer = 'translucent'
    this.friction = 0.96
    this.xd = this.xd * 0.1 + xa
    this.yd = this.yd * 0.1 + ya
    this.zd = this.zd * 0.1 + za
    const col = 1 - random.nextFloat() * 0.3
    this.setColor(col, col, col)
    this.quadSize *= 1.875
    this.lifetime = Math.floor(Math.max(Math.floor(8 / (random.nextFloat() * 0.8 + 0.3)) * 2.5, 1))
    this.hasPhysics = false
    this.setSpriteFromAge(sprites)
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    super.tick()
    if (!this.removed) this.setSpriteFromAge(this.sprites)
  }
}

// NoteParticle: a note that rises, its colour by its pitch (0..1 of the 24 notes)
class NoteParticle extends Particle {
  constructor (engine, x, y, z, color, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.friction = 0.66
    this.speedUpWhenYMotionIsBlocked = true
    this.xd *= 0.01
    this.yd = this.yd * 0.01 + 0.2
    this.zd *= 0.01
    const channel = (shift) => Math.max(0, Math.sin((color + shift) * Math.PI * 2) * 0.65 + 0.35)
    this.setColor(channel(0), channel(1 / 3), channel(2 / 3))
    this.quadSize *= 1.5
    this.lifetime = 6
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }
}

// PortalParticle: drawn in towards where it was sent from, growing and brightening
class PortalParticle extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.xd = xd
    this.yd = yd
    this.zd = zd
    this.start = [x, y, z]
    this.quadSize = 0.1 * (random.nextFloat() * 0.2 + 0.5)
    const br = random.nextFloat() * 0.6 + 0.4
    this.setColor(br * 0.9, br * 0.3, br)
    this.lifetime = Math.floor(random.nextFloat() * 10) + 40
  }

  quadSizeAt (partial) {
    let s = 1 - (this.age + partial) / this.lifetime
    s *= s
    return this.quadSize * (1 - s)
  }

  lightAt (partial) {
    const [block, sky] = super.lightAt(partial)
    const brightness = Math.pow(this.age / this.lifetime, 4)
    return [Math.min(block * 16 + Math.floor(clamp(brightness, 0, 1) * 240), 240) / 16, sky]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const a = this.age / this.lifetime
    const pos = 1 - (-a + a * a * 2)
    this.x = this.start[0] + this.xd * pos
    this.y = this.start[1] + this.yd * pos + (1 - a)
    this.z = this.start[2] + this.zd * pos
  }
}

// ReversePortalParticle: a mote that drifts away faster and faster, shrinking (a respawn anchor's)
class ReversePortalParticle extends PortalParticle {
  constructor (engine, x, y, z, xd, yd, zd, sprite) {
    super(engine, x, y, z, xd, yd, zd, sprite)
    this.quadSize *= 1.5
    this.lifetime = Math.floor(random.nextFloat() * 2) + 60
  }

  quadSizeAt (partial) {
    return this.quadSize * (1 - (this.age + partial) / (this.lifetime * 1.5))
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const speed = this.age / this.lifetime
    this.x += this.xd * speed
    this.y += this.yd * speed
    this.z += this.zd * speed
  }
}

// FlyTowardsPositionParticle: a glyph drawn from where it was sent from into a place, swooping down at the end,
// brightening (an enchanting table's, from its bookshelves)
class FlyTowardsPositionParticle extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.xd = xd
    this.yd = yd
    this.zd = zd
    this.start = [x, y, z]
    this.setPos(x + xd, y + yd, z + zd)
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    this.quadSize = 0.1 * (random.nextFloat() * 0.5 + 0.2)
    const br = random.nextFloat() * 0.6 + 0.4
    this.setColor(0.9 * br, 0.9 * br, br)
    this.hasPhysics = false
    this.lifetime = Math.floor(random.nextFloat() * 10) + 30
  }

  lightAt (partial) {
    const [block, sky] = super.lightAt(partial)
    const brightness = Math.pow(this.age / this.lifetime, 4)
    return [Math.min(block * 16 + Math.floor(clamp(brightness, 0, 1) * 240), 240) / 16, sky]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const pos = 1 - this.age / this.lifetime
    const pp = Math.pow(1 - pos, 4)
    this.x = this.start[0] + this.xd * pos
    this.y = this.start[1] + this.yd * pos - pp * 1.2
    this.z = this.start[2] + this.zd * pos
  }
}

// SpellParticle: a swirl of an effect, translucent, that rises and fades in to its alpha
class SpellParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, [0.5 - Math.random(), ya, 0.5 - Math.random()])
    this.sprites = sprites
    this.layer = 'translucent'
    this.friction = 0.96
    this.gravity = -0.1
    this.speedUpWhenYMotionIsBlocked = true
    this.yd *= 0.2
    if (xa === 0 && za === 0) {
      this.xd *= 0.1
      this.zd *= 0.1
    }
    this.quadSize *= 0.75
    this.lifetime = Math.floor(8 / (random.nextFloat() * 0.8 + 0.2))
    this.hasPhysics = false
    this.originalAlpha = 1
    this.setSpriteFromAge(sprites)
  }

  setAlpha (alpha) {
    this.alpha = alpha
    this.originalAlpha = alpha
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
    this.alpha += (this.originalAlpha - this.alpha) * 0.05
  }
}

// WaterDropParticle (rain): a drop that bounces off the ground and is gone into what is under it
class WaterDropParticle extends Particle {
  constructor (engine, x, y, z, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.xd *= 0.3
    this.yd = random.nextFloat() * 0.2 + 0.1
    this.zd *= 0.3
    this.setSize(0.01, 0.01)
    this.gravity = 0.06
    this.lifetime = Math.floor(8 / (random.nextFloat() * 0.8 + 0.2))
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.lifetime-- <= 0) {
      this.remove()
      return
    }
    this.yd -= this.gravity
    this.move(this.xd, this.yd, this.zd)
    this.xd *= 0.98
    this.yd *= 0.98
    this.zd *= 0.98
    if (this.onGround) {
      if (random.nextFloat() < 0.5) this.remove()
      this.xd *= 0.7
      this.zd *= 0.7
    }
    // (into the top of the block it is in, or of what fills it)
    const [bx, by, bz] = [Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)]
    const inX = this.x - bx
    const inZ = this.z - bz
    let top = 0
    for (const box of this.engine.shapesAt(bx, by, bz) ?? []) if (inX >= box[0] && inX <= box[3] && inZ >= box[2] && inZ <= box[5]) top = Math.max(top, box[4])
    const fluid = this.engine.fluidAt(bx, by, bz)
    if (fluid) top = Math.max(top, fluid.level)
    if (top > 0 && this.y < by + top) this.remove()
  }
}

// SplashParticle: a water drop flung sideways where it was sent so
class SplashParticle extends WaterDropParticle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z, sprite)
    this.gravity = 0.04
    if (ya === 0 && (xa !== 0 || za !== 0)) {
      this.xd = xa
      this.yd = 0.1
      this.zd = za
    }
  }
}

// BubbleParticle: rises in water and is gone out of it
class BubbleParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.setSize(0.02, 0.02)
    this.quadSize *= random.nextFloat() * 0.6 + 0.2
    this.xd = xa * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.yd = ya * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.zd = za * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.lifetime = Math.floor(8 / (random.nextFloat() * 0.8 + 0.2))
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.lifetime-- <= 0) {
      this.remove()
      return
    }
    this.yd += 0.002
    this.move(this.xd, this.yd, this.zd)
    this.xd *= 0.85
    this.yd *= 0.85
    this.zd *= 0.85
    // (a block not known yet keeps it)
    const fluid = this.engine.fluidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))
    if (fluid !== null && fluid?.kind !== 'water') this.remove()
  }
}

// CampfireSmokeParticle: a column of smoke that drifts up and fades over its last three seconds
class CampfireSmokeParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, signal, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.layer = 'translucent'
    this.scale(3)
    this.setSize(0.25, 0.25)
    this.lifetime = random.nextInt(50) + (signal ? 280 : 80)
    this.gravity = 3e-6
    this.xd = xa
    this.yd = ya + random.nextFloat() / 500
    this.zd = za
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ < this.lifetime && !(this.alpha <= 0)) {
      this.xd += random.nextFloat() / 5000 * (random.nextBoolean() ? 1 : -1)
      this.zd += random.nextFloat() / 5000 * (random.nextBoolean() ? 1 : -1)
      this.yd -= this.gravity
      this.move(this.xd, this.yd, this.zd)
      if (this.age >= this.lifetime - 60 && this.alpha > 0.01) this.alpha -= 0.015
    } else {
      this.remove()
    }
  }
}

// DustParticleBase and DustParticle: a mote of a colour (redstone's), a little varied, growing in
class DustParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, color, scale, sprites) {
    super(engine, x, y, z, [xa, ya, za])
    this.sprites = sprites
    this.friction = 0.96
    this.speedUpWhenYMotionIsBlocked = true
    this.xd *= 0.1
    this.yd *= 0.1
    this.zd *= 0.1
    this.quadSize *= 0.75 * scale
    this.lifetime = Math.floor(Math.max(Math.floor(8 / (Math.random() * 0.8 + 0.2)) * scale, 1))
    this.setSpriteFromAge(sprites)
    const base = random.nextFloat() * 0.4 + 0.6
    const vary = (value) => (random.nextFloat() * 0.2 + 0.8) * value * base
    this.setColor(vary(color[0]), vary(color[1]), vary(color[2]))
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// SimpleAnimatedParticle: a fully lit, translucent spark, its picture by its age, fading out over the second half
// of its life (to a colour, where it has one)
class SimpleAnimatedParticle extends Particle {
  constructor (engine, x, y, z, sprites, gravity) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.layer = 'translucent'
    this.friction = 0.91
    this.gravity = gravity
    this.fade = null
  }

  lightAt () {
    return [15, 15]
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
    if (this.age > Math.floor(this.lifetime / 2)) {
      this.alpha = 1 - (this.age - Math.floor(this.lifetime / 2)) / this.lifetime
      if (this.fade) {
        this.rCol += (this.fade[0] - this.rCol) * 0.2
        this.gCol += (this.fade[1] - this.gCol) * 0.2
        this.bCol += (this.fade[2] - this.bCol) * 0.2
      }
    }
  }
}

// EndRodParticle: drifts through anything, fading to pale
class EndRodParticle extends SimpleAnimatedParticle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, sprites, 0.0125)
    this.xd = xa
    this.yd = ya
    this.zd = za
    this.quadSize *= 0.75
    this.lifetime = 60 + random.nextInt(12)
    this.fade = [0xf2 / 255, 0xde / 255, 0xc9 / 255]
    this.setSpriteFromAge(sprites)
  }

  move (xa, ya, za) {
    const bb = this.bb
    this.bb = [bb[0] + xa, bb[1] + ya, bb[2] + za, bb[3] + xa, bb[4] + ya, bb[5] + za]
    this.setLocationFromBoundingBox()
  }
}

// FireworkParticles.SparkParticle: a firework's spark, in a colour of its explosion, fading to another; one with a
// trail leaves sparks behind for half its life, one that twinkles flickers for its last two thirds
class FireworkSpark extends SimpleAnimatedParticle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, sprites, 0.1)
    this.xd = xa
    this.yd = ya
    this.zd = za
    this.quadSize *= 0.75
    this.lifetime = 48 + random.nextInt(12)
    this.alpha = 0.99
    this.trail = false
    this.twinkle = false
    this.setSpriteFromAge(sprites)
  }

  // (FireworkParticles.SparkParticle.extract: a twinkling spark is not drawn every other third of a tick's count)
  get hidden () {
    return this.twinkle && this.age >= Math.floor(this.lifetime / 3) && Math.floor((this.age + this.lifetime) / 3) % 2 !== 0
  }

  tick () {
    super.tick()
    if (this.trail && this.age < Math.floor(this.lifetime / 2) && (this.age + this.lifetime) % 2 === 0) {
      const spark = new FireworkSpark(this.engine, this.x, this.y, this.z, 0, 0, 0, this.sprites)
      spark.alpha = 0.99
      spark.setColor(this.rCol, this.gCol, this.bCol)
      spark.age = Math.floor(spark.lifetime / 2)
      spark.fade = this.fade
      spark.twinkle = this.twinkle
      this.engine.add(spark)
    }
  }
}

// FireworkParticles.OverlayParticle: the flash of an explosion, swelling and fading over four ticks
class FireworkFlash extends Particle {
  constructor (engine, x, y, z, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.layer = 'translucent'
    this.lifetime = 4
  }

  quadSizeAt (partial) {
    // (and its alpha, which the game sets as it draws it)
    this.alpha = 0.6 - (this.age + partial - 1) * 0.25 * 0.5
    return 7.1 * Math.sin((this.age + partial - 1) * 0.25 * Math.PI)
  }
}

// The shapes of a star and a creeper's face, from the middle out (FireworkParticles.Starter)
const STAR = [[0, 1], [0.3455, 0.309], [0.9511, 0.309], [0.3795918367346939, -0.12653061224489795], [0.6122448979591837, -0.8040816326530612], [0, -0.35918367346938773]]
const CREEPER = [[0, 0.2], [0.2, 0.2], [0.2, 0.6], [0.6, 0.6], [0.6, 0.2], [0.2, 0.2], [0.2, 0], [0.4, 0], [0.4, -0.6], [0.2, -0.6], [0.2, -0.4], [0, -0.4]]
// DyeColor.BLACK's firework colour, for an explosion of none
const FIREWORK_BLACK = 0x1e1b1b

// FireworkParticles.Starter: not drawn, it sets off a rocket's explosions one every other tick, each in its shape
// with a flash in its first colour. `explosions`: [{ shape, colors, fadeColors, hasTrail, hasTwinkle }]
class FireworkStarter extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, explosions) {
    super(engine, x, y, z)
    this.xd = xd
    this.yd = yd
    this.zd = zd
    this.explosions = explosions
    this.life = 0
    this.lifetime = explosions.length * 2 - 1 + (explosions.some((explosion) => explosion.hasTwinkle) ? 15 : 0)
  }

  spark (xa, ya, za, explosion) {
    const spark = this.engine.create('firework', this.x, this.y, this.z, xa, ya, za)
    if (!spark) return
    const colors = explosion.colors?.length > 0 ? explosion.colors : [FIREWORK_BLACK]
    const [r, g, b] = rgba(colors[random.nextInt(colors.length)])
    spark.setColor(r, g, b)
    spark.trail = !!explosion.hasTrail
    spark.twinkle = !!explosion.hasTwinkle
    if (explosion.fadeColors?.length > 0) spark.fade = rgba(explosion.fadeColors[random.nextInt(explosion.fadeColors.length)]).slice(0, 3)
  }

  ball (speed, steps, explosion) {
    for (let yStep = -steps; yStep <= steps; yStep++) {
      for (let xStep = -steps; xStep <= steps; xStep++) {
        for (let zStep = -steps; zStep <= steps; zStep++) {
          const xa = xStep + (Math.random() - Math.random()) * 0.5
          const ya = yStep + (Math.random() - Math.random()) * 0.5
          const za = zStep + (Math.random() - Math.random()) * 0.5
          const length = Math.sqrt(xa * xa + ya * ya + za * za) / speed + random.nextGaussian() * 0.05
          this.spark(xa / length, ya / length, za / length, explosion)
          if (yStep !== -steps && yStep !== steps && xStep !== -steps && xStep !== steps) zStep += steps * 2 - 1
        }
      }
    }
  }

  shape (speed, coords, explosion, flat) {
    const [sx, sy] = coords[0]
    this.spark(sx * speed, sy * speed, 0, explosion)
    const baseAngle = random.nextFloat() * Math.PI
    const angleMod = flat ? 0.034 : 0.34
    for (let angleStep = 0; angleStep < 3; angleStep++) {
      const angle = baseAngle + angleStep * Math.PI * angleMod
      let [ox, oy] = [sx, sy]
      for (let c = 1; c < coords.length; c++) {
        const [tx, ty] = coords[c]
        for (let subStep = 0.25; subStep <= 1; subStep += 0.25) {
          let xa = (ox + (tx - ox) * subStep) * speed
          const ya = (oy + (ty - oy) * subStep) * speed
          const za = xa * Math.sin(angle)
          xa *= Math.cos(angle)
          for (const flip of [-1, 1]) this.spark(xa * flip, ya, za * flip, explosion)
        }
        ox = tx
        oy = ty
      }
    }
  }

  burst (explosion) {
    const baseX = random.nextGaussian() * 0.05
    const baseZ = random.nextGaussian() * 0.05
    for (let i = 0; i < 70; i++) {
      this.spark(this.xd * 0.5 + random.nextGaussian() * 0.15 + baseX, this.yd * 0.5 + Math.random() * 0.5, this.zd * 0.5 + random.nextGaussian() * 0.15 + baseZ, explosion)
    }
  }

  tick () {
    if (this.life % 2 === 0 && this.life / 2 < this.explosions.length) {
      const explosion = this.explosions[this.life / 2]
      const shape = explosion.shape
      if (shape === 'small_ball' || shape === 0) this.ball(0.25, 2, explosion)
      else if (shape === 'large_ball' || shape === 1) this.ball(0.5, 4, explosion)
      else if (shape === 'star' || shape === 2) this.shape(0.5, STAR, explosion, false)
      else if (shape === 'creeper' || shape === 3) this.shape(0.5, CREEPER, explosion, true)
      else this.burst(explosion)
      const flash = this.engine.create('flash', this.x, this.y, this.z, 0, 0, 0, (explosion.colors?.[0] ?? FIREWORK_BLACK) | 0)
      if (flash) flash.alpha = 1
    }
    if (++this.life > this.lifetime) this.remove()
  }
}

// TotemParticle: a green, now and then yellow, spark flung out that falls
class TotemParticle extends SimpleAnimatedParticle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, sprites, 1.25)
    this.friction = 0.6
    this.xd = xa
    this.yd = ya
    this.zd = za
    this.quadSize *= 0.75
    this.lifetime = 60 + random.nextInt(12)
    this.setSpriteFromAge(sprites)
    if (random.nextInt(4) === 0) this.setColor(0.6 + random.nextFloat() * 0.2, 0.6 + random.nextFloat() * 0.3, random.nextFloat() * 0.2)
    else this.setColor(0.1 + random.nextFloat() * 0.2, 0.4 + random.nextFloat() * 0.3, random.nextFloat() * 0.2)
  }
}

// AttackSweepParticle: the sweep of a sword, fully lit, its picture by its age, for four ticks
class AttackSweepParticle extends Particle {
  constructor (engine, x, y, z, size, sprites) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprites = sprites
    this.lifetime = 4
    const col = random.nextFloat() * 0.6 + 0.4
    this.setColor(col, col, col)
    this.quadSize = 1 - size * 0.5
    this.setSpriteFromAge(sprites)
  }

  lightAt () {
    return [15, 15]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) this.remove()
    else this.setSpriteFromAge(this.sprites)
  }
}

// TrackingEmitter: not drawn, it throws a kind of particle out of an entity's middle for a few ticks, wherever
// the entity goes (`boxOf()`: { x, y, z, width, height } of the entity, or null once it is gone)
class TrackingEmitter extends Particle {
  constructor (engine, boxOf, kind, lifeTime) {
    const box = boxOf()
    super(engine, box.x, box.y + box.height / 2, box.z)
    this.boxOf = boxOf
    this.kind = kind
    this.life = 0
    this.lifeTime = lifeTime
    this.tick()
  }

  tick () {
    const box = this.boxOf()
    if (!box) {
      this.remove()
      return
    }
    for (let i = 0; i < 16; i++) {
      const xa = random.nextFloat() * 2 - 1
      const ya = random.nextFloat() * 2 - 1
      const za = random.nextFloat() * 2 - 1
      if (xa * xa + ya * ya + za * za > 1) continue
      this.engine.addParticle(this.kind, box.x + box.width * xa / 4, box.y + box.height * (0.5 + ya / 4), box.z + box.width * za / 4, xa, ya + 0.2, za)
    }
    if (++this.life >= this.lifeTime) this.remove()
  }
}

// TerrainParticle: a bit of a block, a quarter of its particle picture at random, greyed and tinted as the block
// is, that falls (the picture is the terrain atlas's: `bits` as models.js particleOf gives them)
class TerrainParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, bits) {
    super(engine, x, y, z, [xa, ya, za])
    this.gravity = 1
    this.setColor(0.6 * bits.tint[0], 0.6 * bits.tint[1], 0.6 * bits.tint[2])
    this.quadSize /= 2
    const uo = random.nextFloat() * 3
    const vo = random.nextFloat() * 3
    const [u0, u1, v0, v1] = bits.sprite
    const u = (f) => u0 + (u1 - u0) * f
    const v = (f) => v0 + (v1 - v0) * f
    this.sprite = [u((uo + 1) / 4), u(uo / 4), v(vo / 4), v((vo + 1) / 4)]
    this.atlas = 'blocks'
    this.layer = bits.translucent ? 'translucent' : 'opaque'
  }
}

// FallingLeavesParticle: a leaf that falls slowly, spinning, blown away or swirling, gone where it lands
class FallingLeavesParticle extends Particle {
  constructor (engine, x, y, z, sprite, fallAcceleration, sideAcceleration, swirl, flowAway, scale, startVelocity) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.rotSpeed = (random.nextBoolean() ? -30 : 30) * Math.PI / 180
    this.spinAcceleration = (random.nextBoolean() ? -5 : 5) * Math.PI / 180
    this.windBig = sideAcceleration
    this.swirl = swirl
    this.flowAway = flowAway
    this.lifetime = 300
    this.gravity = fallAcceleration * 1.2 * 0.0025
    const size = scale * (random.nextBoolean() ? 0.05 : 0.075)
    this.quadSize = size
    this.setSize(size, size)
    this.friction = 1
    this.yd = -startVelocity
    const particleRandom = random.nextFloat()
    this.xaFlowScale = Math.cos(particleRandom * 60 * Math.PI / 180) * this.windBig
    this.zaFlowScale = Math.sin(particleRandom * 60 * Math.PI / 180) * this.windBig
    this.swirlPeriod = (1000 + particleRandom * 3000) * Math.PI / 180
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.lifetime-- <= 0) this.remove()
    if (this.removed) return
    const relativeAge = Math.min((300 - this.lifetime) / 300, 1)
    let xa = 0
    let za = 0
    if (this.flowAway) {
      xa += this.xaFlowScale * Math.pow(relativeAge, 1.25)
      za += this.zaFlowScale * Math.pow(relativeAge, 1.25)
    }
    if (this.swirl) {
      xa += relativeAge * Math.cos(relativeAge * this.swirlPeriod) * this.windBig
      za += relativeAge * Math.sin(relativeAge * this.swirlPeriod) * this.windBig
    }
    this.xd += xa * 0.0025
    this.zd += za * 0.0025
    this.yd -= this.gravity
    this.rotSpeed += this.spinAcceleration / 20
    this.oRoll = this.roll
    this.roll += this.rotSpeed / 20
    this.move(this.xd, this.yd, this.zd)
    if (this.onGround || (this.lifetime < 299 && (this.xd === 0 || this.zd === 0))) this.remove()
  }
}

// DripParticle: a drop that hangs and swells (`hang`: then falls as the kind given), falls (`land`: and lands
// as the kind given, if any) or lies where it landed. `fluid`: what it falls into and is gone ('water', 'lava')
class DripParticle extends Particle {
  constructor (engine, x, y, z, fluid, sprite, { hang, land, landed = false, cooling = false, glowing = false } = {}) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.setSize(0.01, 0.01)
    this.gravity = 0.06
    this.fluid = fluid
    this.hang = hang
    this.land = land
    this.cooling = cooling
    this.glowing = glowing
    if (hang) {
      this.gravity *= 0.02
      this.lifetime = 40
    } else if (land !== undefined) {
      this.lifetime = Math.floor(64 / (random.nextFloat() * 0.8 + 0.2))
    } else if (landed) {
      this.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2))
    }
  }

  lightAt (partial) {
    const light = super.lightAt(partial)
    return this.glowing ? [15, light[1]] : light
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    // (a hanging drop of lava cools from yellow to red as it swells)
    if (this.cooling) this.setColor(1, 16 / (40 - this.lifetime + 16), 4 / (40 - this.lifetime + 8))
    if (this.lifetime-- <= 0) {
      this.remove()
      if (this.hang) this.engine.addParticle(this.hang, this.x, this.y, this.z, this.xd, this.yd, this.zd)
      return
    }
    this.yd -= this.gravity
    this.move(this.xd, this.yd, this.zd)
    if (this.hang) {
      this.xd *= 0.02
      this.yd *= 0.02
      this.zd *= 0.02
    } else if (this.land !== undefined && this.onGround) {
      this.remove()
      if (this.land) this.engine.addParticle(this.land, this.x, this.y, this.z, 0, 0, 0)
      return
    }
    this.xd *= 0.98
    this.yd *= 0.98
    this.zd *= 0.98
    if (this.fluid) {
      const fluid = this.engine.fluidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))
      if (fluid?.kind === this.fluid && this.y < Math.floor(this.y) + fluid.level) this.remove()
    }
  }
}

// DripParticle's providers: what drips, its colour, and how it goes on (DripParticle.*Provider)
const WATER_BLUE = [0.2, 0.3, 1]
const LAVA_RED = [1, 0.2857143, 0.083333336]
const TEAR_PURPLE = [0.51171875, 0.03125, 0.890625]
const drip = (fluid, colour, options = {}, after) => (engine, sprites, x, y, z) => {
  const particle = new DripParticle(engine, x, y, z, fluid, sprites.pick(), options)
  if (colour) particle.setColor(...colour)
  after?.(particle)
  return particle
}

// BreakingItemParticle: a bit of an item (eaten, broken, a snowball's), a quarter of its picture at random, that
// falls; sent its way slowly
class ItemBitParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite, sent = true) {
    super(engine, x, y, z, [0, 0, 0])
    this.gravity = 1
    this.quadSize /= 2
    const uo = random.nextFloat() * 3
    const vo = random.nextFloat() * 3
    const [u0, u1, v0, v1] = sprite
    const u = (f) => u0 + (u1 - u0) * f
    const v = (f) => v0 + (v1 - v0) * f
    this.sprite = [u((uo + 1) / 4), u(uo / 4), v(vo / 4), v((vo + 1) / 4)]
    this.atlas = 'items'
    if (sent) {
      this.xd = this.xd * 0.1 + xa
      this.yd = this.yd * 0.1 + ya
      this.zd = this.zd * 0.1 + za
    }
  }
}

// GlowParticle: a mote that glows the more the older it is, through anything, its picture by its age (a glow
// squid's, wax put on or off, copper scraped, an electric spark)
class GlowParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, [xa, ya, za])
    this.sprites = sprites
    this.friction = 0.96
    this.speedUpWhenYMotionIsBlocked = true
    this.quadSize *= 0.75
    this.hasPhysics = false
    this.setSpriteFromAge(sprites)
  }

  lightAt (partial) {
    const [block, sky] = super.lightAt(partial)
    return [Math.min(block * 16 + Math.floor(clamp((this.age + partial) / this.lifetime, 0, 1) * 240), 240) / 16, sky]
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// A glow particle of a colour, sent at a part of what it is given, for a while (GlowParticle's providers)
const glow = (colours, factor, life) => (engine, sprites, x, y, z, xa, ya, za) => {
  const particle = new GlowParticle(engine, x, y, z, 0, 0, 0, sprites)
  particle.setColor(...colours[random.nextInt(colours.length)])
  particle.xd = xa * factor[0]
  particle.yd = ya * factor[1]
  particle.zd = za * factor[0]
  particle.lifetime = life()
  return particle
}

// SoulParticle: a soul rising, translucent, its picture by its age (sculk's at full block light)
class SoulParticle extends RisingParticle {
  constructor (engine, x, y, z, xd, yd, zd, sprites, glowing) {
    super(engine, x, y, z, xd, yd, zd, sprites.first())
    this.sprites = sprites
    this.glowing = glowing
    this.layer = 'translucent'
    this.scale(1.5)
    this.setSpriteFromAge(sprites)
  }

  lightAt (partial) {
    const light = super.lightAt(partial)
    return this.glowing ? [15, light[1]] : light
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// SnowflakeParticle: a flake that falls slowly, slowing more
class SnowflakeParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.gravity = 0.225
    this.friction = 1
    this.xd = xa + (random.nextFloat() * 2 - 1) * 0.05
    this.yd = ya + (random.nextFloat() * 2 - 1) * 0.05
    this.zd = za + (random.nextFloat() * 2 - 1) * 0.05
    this.quadSize = 0.1 * (random.nextFloat() * random.nextFloat() + 1)
    this.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2)) + 2
    this.setColor(0.923, 0.964, 0.999)
    this.setSpriteFromAge(sprites)
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
    this.xd *= 0.95
    this.yd *= 0.9
    this.zd *= 0.95
  }
}

// SquidInkParticle: a blot of ink that spreads, fully lit, through anything, sinking where there is air
class SquidInkParticle extends SimpleAnimatedParticle {
  constructor (engine, x, y, z, xa, ya, za, colour, sprites) {
    super(engine, x, y, z, sprites, 0)
    this.friction = 0.92
    this.quadSize = 0.5
    this.alpha = 1
    this.setColor(...colour)
    this.lifetime = Math.floor(this.quadSize * 12 / (random.nextFloat() * 0.8 + 0.2))
    this.setSpriteFromAge(sprites)
    this.hasPhysics = false
    this.xd = xa
    this.yd = ya
    this.zd = za
  }

  tick () {
    super.tick()
    if (this.removed) return
    const [bx, by, bz] = [Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)]
    if (this.engine.fluidAt(bx, by, bz) === false && (this.engine.shapesAt(bx, by, bz) ?? []).length === 0) this.yd -= 0.0074
  }
}

// FallingDustParticle: dust off a block that is about to fall, in its colour, drifting down and spinning
class FallingDustParticle extends Particle {
  constructor (engine, x, y, z, colour, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.setColor(...colour)
    this.quadSize *= 0.67499995
    this.lifetime = Math.floor(Math.max(Math.floor(32 / (random.nextFloat() * 0.8 + 0.2)) * 0.9, 1))
    this.setSpriteFromAge(sprites)
    this.rotSpeed = (random.nextFloat() - 0.5) * 0.1
    this.roll = random.nextFloat() * Math.PI * 2
    this.oRoll = this.roll
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    this.setSpriteFromAge(this.sprites)
    this.oRoll = this.roll
    this.roll += Math.PI * this.rotSpeed * 2
    if (this.onGround) this.oRoll = this.roll = 0
    this.move(this.xd, this.yd, this.zd)
    this.yd = Math.max(this.yd - 0.003, -0.14)
  }
}

// The colours of the dust of blocks that fall (FallingBlock.getDustColor: sand's and gravel's own, concrete powder
// its dye's map colour), else the block's tint
const CONCRETE_DUST = [['white', 0xffffff], ['orange', 0xd87f33], ['magenta', 0xb24cd8], ['light_blue', 0x6699d8], ['yellow', 0xe5e533], ['lime', 0x7fcc19],
  ['pink', 0xf27fa5], ['gray', 0x4c4c4c], ['light_gray', 0x999999], ['cyan', 0x4c7f99], ['purple', 0x7f3fb2], ['blue', 0x334cb2], ['brown', 0x664c33],
  ['green', 0x667f33], ['red', 0x993333], ['black', 0x191919]]
const DUST_COLOURS = Object.fromEntries([
  ['sand', 0xdbd3a0], ['suspicious_sand', 0xdbd3a0], ['red_sand', 0xa95821], ['gravel', 0x807c7b], ['suspicious_gravel', 0x807c7b],
  ...CONCRETE_DUST.map(([dye, colour]) => [`${dye}_concrete_powder`, colour])
])

// DustColorTransitionParticle: dust that turns from one colour to another over its life
class DustColorTransitionParticle extends DustParticle {
  constructor (engine, x, y, z, xa, ya, za, from, to, scale, sprites) {
    super(engine, x, y, z, xa, ya, za, [1, 1, 1], scale, sprites)
    const base = random.nextFloat() * 0.4 + 0.6
    const vary = (colour) => colour.map((value) => (random.nextFloat() * 0.2 + 0.8) * value * base)
    this.from = vary(from)
    this.to = vary(to)
  }

  quadSizeAt (partial) {
    // (and its colour, which the game works out as it draws it)
    const a = (this.age + partial) / (this.lifetime + 1)
    this.setColor(...this.from.map((value, i) => value + (this.to[i] - value) * a))
    return super.quadSizeAt(partial)
  }
}

// BubblePopParticle: a bubble bursting at the surface, four ticks of its pictures
class BubblePopParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.lifetime = 4
    this.gravity = 0.008
    this.xd = xa
    this.yd = ya
    this.zd = za
    this.setSpriteFromAge(sprites)
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    this.yd -= this.gravity
    this.move(this.xd, this.yd, this.zd)
    this.setSpriteFromAge(this.sprites)
  }
}

// BubbleColumnUpParticle: a bubble rushing up a column, gone out of the water
class BubbleColumnUpParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.gravity = -0.125
    this.friction = 0.85
    this.setSize(0.02, 0.02)
    this.quadSize *= random.nextFloat() * 0.6 + 0.2
    this.xd = xa * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.yd = ya * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.zd = za * 0.2 + (random.nextFloat() * 2 - 1) * 0.02
    this.lifetime = Math.floor(40 / (random.nextFloat() * 0.8 + 0.2))
  }

  tick () {
    super.tick()
    const fluid = this.engine.fluidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))
    if (!this.removed && fluid !== null && fluid?.kind !== 'water') this.remove()
  }
}

// WaterCurrentDownParticle: a bubble swirling down a column, gone out of the water or on the bottom
class WaterCurrentDownParticle extends Particle {
  constructor (engine, x, y, z, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.lifetime = Math.floor(random.nextFloat() * 60) + 30
    this.hasPhysics = false
    this.yd = -0.05
    this.setSize(0.02, 0.02)
    this.quadSize *= random.nextFloat() * 0.6 + 0.2
    this.gravity = 0.002
    this.angle = 0
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    this.xd = (this.xd + 0.6 * Math.cos(this.angle)) * 0.07
    this.zd = (this.zd + 0.6 * Math.sin(this.angle)) * 0.07
    this.move(this.xd, this.yd, this.zd)
    const fluid = this.engine.fluidAt(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z))
    if ((fluid !== null && fluid?.kind !== 'water') || this.onGround) this.remove()
    this.angle += 0.08
  }
}

// SculkChargeParticle and SculkChargePopParticle: a charge creeping along sculk, turned to the face it creeps on,
// at full block light, translucent, its picture by its age
class SculkChargeParticle extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, sprites, size) {
    super(engine, x, y, z, [xd, yd, zd])
    this.sprites = sprites
    this.layer = 'translucent'
    this.friction = 0.96
    this.scale(size)
    this.hasPhysics = false
    this.alpha = 1
    this.xd = xd
    this.yd = yd
    this.zd = zd
    this.setSpriteFromAge(sprites)
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// GustParticle: a breeze's gust, fully lit, still, its pictures in turn
class GustParticle extends Particle {
  constructor (engine, x, y, z, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.setSpriteFromAge(sprites)
    this.lifetime = 12 + random.nextInt(4)
    this.quadSize = 1
    this.setSize(1, 1)
  }

  lightAt () {
    return [15, 15]
  }

  tick () {
    if (this.age++ >= this.lifetime) this.remove()
    else this.setSpriteFromAge(this.sprites)
  }
}

// GustSeedParticle: not drawn, it scatters three gusts every so many ticks for a while
class GustSeedParticle extends Particle {
  constructor (engine, x, y, z, scale, lifetime, delay) {
    super(engine, x, y, z, [0, 0, 0])
    this.spread = scale
    this.lifetime = lifetime
    this.delay = delay
  }

  tick () {
    if (this.age % (this.delay + 1) === 0) {
      for (let i = 0; i < 3; i++) {
        this.engine.addParticle('gust',
          this.x + (Math.random() - Math.random()) * this.spread, this.y + (Math.random() - Math.random()) * this.spread, this.z + (Math.random() - Math.random()) * this.spread,
          this.age / this.lifetime, 0, 0)
      }
    }
    if (this.age++ === this.lifetime) this.remove()
  }
}

// DragonBreathParticle: purple breath that spreads, and lifts off the ground where it lands
class DragonBreathParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z)
    this.sprites = sprites
    this.friction = 0.96
    this.xd = xa
    this.yd = ya
    this.zd = za
    this.setColor(0.7176471 + random.nextFloat() * (0.8745098 - 0.7176471), 0, 0.8235294 + random.nextFloat() * (0.9764706 - 0.8235294))
    this.quadSize *= 0.75
    this.lifetime = Math.floor(20 / (random.nextFloat() * 0.8 + 0.2))
    this.hitGround = false
    this.hasPhysics = false
    this.setSpriteFromAge(sprites)
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    this.setSpriteFromAge(this.sprites)
    if (this.onGround) {
      this.yd = 0
      this.hitGround = true
    }
    if (this.hitGround) this.yd += 0.002
    this.move(this.xd, this.yd, this.zd)
    if (this.y === this.yo) {
      this.xd *= 1.1
      this.zd *= 1.1
    }
    this.xd *= this.friction
    this.zd *= this.friction
    if (this.hitGround) this.yd *= this.friction
  }
}

// TrailParticle: a fully lit mote that goes to a place over a given time, in a colour a little varied
class TrailParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, target, colour, sprite) {
    super(engine, x, y, z, [xa, ya, za])
    this.sprite = sprite
    // (ARGB.scaleRGB: each channel by its own random factor, 255ths cut)
    const channel = (shift) => Math.min(255, Math.floor(((colour >> shift) & 255) * (0.875 + random.nextFloat() * 0.25))) / 255
    this.setColor(channel(16), channel(8), channel(0))
    this.quadSize = 0.26
    this.target = target
  }

  lightAt () {
    return [15, 15]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const alpha = 1 / (this.lifetime - this.age)
    this.x += (this.target[0] - this.x) * alpha
    this.y += (this.target[1] - this.y) * alpha
    this.z += (this.target[2] - this.z) * alpha
  }
}

// FireflyParticle: a firefly that wanders, glowing up and fading in and out over its life, gone into a block
class FireflyParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprite) {
    super(engine, x, y, z, [xa, ya, za])
    this.sprite = sprite
    this.layer = 'translucent'
    this.speedUpWhenYMotionIsBlocked = true
    this.friction = 0.96
    this.quadSize *= 0.75
    this.xd *= 0.8
    this.yd *= 0.8
    this.zd *= 0.8
  }

  static fade (progress, fadeIn, fadeOut) {
    if (progress >= 1 - fadeIn) return (1 - progress) / fadeIn
    return progress <= fadeOut ? progress / fadeOut : 1
  }

  // (its own block light only, by its fade: the light it is in is not counted)
  lightAt (partial) {
    return [Math.floor(255 * FireflyParticle.fade(clamp((this.age + partial) / this.lifetime, 0, 1), 0.1, 0.3)) / 16, 0]
  }

  tick () {
    super.tick()
    const [bx, by, bz] = [Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)]
    if (this.engine.fluidAt(bx, by, bz) || (this.engine.shapesAt(bx, by, bz) ?? []).length > 0) {
      this.remove()
      return
    }
    this.alpha = FireflyParticle.fade(clamp(this.age / this.lifetime, 0, 1), 0.3, 0.5)
    if (random.nextFloat() > 0.95 || this.age === 1) {
      this.xd = -0.05 + 0.1 * random.nextFloat()
      this.yd = -0.05 + 0.1 * random.nextFloat()
      this.zd = -0.05 + 0.1 * random.nextFloat()
    }
  }
}

// WakeParticle: the wake of a fish on a line, rippling through its pictures
class WakeParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, sprites) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprites = sprites
    this.setSize(0.01, 0.01)
    this.lifetime = Math.floor(8 / (random.nextFloat() * 0.8 + 0.2))
    this.setSpriteFromAge(sprites)
    this.gravity = 0
    this.xd = xa
    this.yd = ya
    this.zd = za
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    const life = 60 - this.lifetime
    if (this.lifetime-- <= 0) {
      this.remove()
      return
    }
    this.yd -= this.gravity
    this.move(this.xd, this.yd, this.zd)
    this.xd *= 0.98
    this.yd *= 0.98
    this.zd *= 0.98
    this.setSize(life * 0.001, life * 0.001)
    this.sprite = this.sprites.get(life % 4, 4)
  }
}

// TrialSpawnerDetectionParticle: a flame that rises off a trial spawner that has seen a player, at full block
// light, turned to the camera only about the upright
class TrialSpawnerDetectionParticle extends Particle {
  constructor (engine, x, y, z, xa, ya, za, scale, sprites) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprites = sprites
    this.facing = 'y'
    this.friction = 0.96
    this.gravity = -0.1
    this.speedUpWhenYMotionIsBlocked = true
    this.xd = xa
    this.yd = this.yd * 0.9 + ya
    this.zd = za
    this.quadSize *= 0.75 * scale
    this.lifetime = Math.max(Math.floor(8 / (0.5 + random.nextFloat() * 0.5) * scale), 1)
    this.setSpriteFromAge(sprites)
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 32, 0, 1)
  }

  tick () {
    super.tick()
    this.setSpriteFromAge(this.sprites)
  }
}

// FlyStraightTowardsParticle: drawn straight in from where it was sent from, from one colour to another (an
// ominous spawn's), at full block light
class FlyStraightTowardsParticle extends Particle {
  constructor (engine, x, y, z, xd, yd, zd, from, to, sprite) {
    super(engine, x, y, z)
    this.sprite = sprite
    this.xd = xd
    this.yd = yd
    this.zd = zd
    this.start = [x, y, z]
    this.setPos(x + xd, y + yd, z + zd)
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    this.quadSize = 0.1 * (random.nextFloat() * 0.5 + 0.2)
    this.hasPhysics = false
    this.lifetime = Math.floor(random.nextFloat() * 5) + 25
    this.from = from
    this.to = to
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const t = this.age / this.lifetime
    this.x = this.start[0] + this.xd * (1 - t)
    this.y = this.start[1] + this.yd * (1 - t)
    this.z = this.start[2] + this.zd * (1 - t)
    // (ARGB.srgbLerp: each 8-bit channel, cut)
    const [a, b] = [rgba(this.from), rgba(this.to)]
    const lerp8 = (i) => Math.floor(Math.round(a[i] * 255) + t * (Math.round(b[i] * 255) - Math.round(a[i] * 255))) / 255
    this.setColor(lerp8(0), lerp8(1), lerp8(2))
    this.alpha = lerp8(3)
  }
}

// ShriekParticle: a sculk shrieker's ring rising, after its delay, as two quads tilted up and out, fading
class ShriekParticle extends Particle {
  constructor (engine, x, y, z, delay, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.layer = 'translucent'
    this.quadSize = 0.85
    this.delay = delay
    this.lifetime = 30
    this.gravity = 0
    this.xd = 0
    this.yd = 0.1
    this.zd = 0
    this.alpha = 1
  }

  quadSizeAt (partial) {
    return this.quadSize * clamp((this.age + partial) / this.lifetime * 0.75, 0, 1)
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  quads (partial) {
    if (this.delay > 0) return []
    this.alpha = 1 - clamp((this.age + partial) / this.lifetime, 0, 1)
    return [
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.0472, 0, 0)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(1.0472, -Math.PI, 0, 'YXZ'))
    ]
  }

  tick () {
    if (this.delay > 0) this.delay--
    else super.tick()
  }
}

// VibrationSignalParticle: a vibration travelling to what heard it, as two quads along its way, swaying
class VibrationSignalParticle extends Particle {
  constructor (engine, x, y, z, targetOf, arrival, sprite) {
    super(engine, x, y, z, [0, 0, 0])
    this.sprite = sprite
    this.layer = 'translucent'
    this.quadSize = 0.3
    this.targetOf = targetOf
    this.lifetime = arrival
    this.alpha = 1
    this.rot = this.rotO = this.pitch = this.pitchO = 0
    const target = targetOf()
    if (target) this.aim(target)
    this.rotO = this.rot
    this.pitchO = this.pitch
  }

  aim ([tx, ty, tz]) {
    const dx = this.x - tx
    const dy = this.y - ty
    const dz = this.z - tz
    this.rot = Math.atan2(dx, dz)
    this.pitch = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz))
  }

  lightAt (partial) {
    return [15, super.lightAt(partial)[1]]
  }

  quads (partial) {
    const sway = Math.sin((this.age + partial - Math.PI * 2) * 0.05) * 2
    const rot = this.rotO + (this.rot - this.rotO) * partial
    const pitch = this.pitchO + (this.pitch - this.pitchO) * partial + Math.PI / 2
    const y = (angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle)
    const x = (angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle)
    return [y(rot).multiply(x(-pitch)).multiply(y(sway)), y(-Math.PI + rot).multiply(x(pitch)).multiply(y(sway))]
  }

  tick () {
    this.xo = this.x
    this.yo = this.y
    this.zo = this.z
    if (this.age++ >= this.lifetime) {
      this.remove()
      return
    }
    const target = this.targetOf()
    if (!target) {
      this.remove()
      return
    }
    const alpha = 1 / (this.lifetime - this.age)
    this.x += (target[0] - this.x) * alpha
    this.y += (target[1] - this.y) * alpha
    this.z += (target[2] - this.z) * alpha
    this.rotO = this.rot
    this.pitchO = this.pitch
    this.aim(target)
  }
}

// An int colour (0xRRGGBB, with or without alpha) as [r, g, b, a] 0..1
const rgba = (value) => [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, ((value >>> 24) & 255) / 255]

const suspendedTown = (colour) => (engine, sprites, x, y, z, xa, ya, za) => {
  const particle = new SuspendedTownParticle(engine, x, y, z, xa, ya, za, sprites.pick())
  if (colour) particle.setColor(...colour)
  return particle
}

// SpellParticle's providers: of a colour and alpha (entity_effect: ColorParticleOption), of a colour and power
// (effect, instant_effect: SpellParticleOption), as they are, or a witch's purple
const spell = (how) => (engine, sprites, x, y, z, xa, ya, za, data) => {
  const particle = new SpellParticle(engine, x, y, z, xa, ya, za, sprites)
  if (how === 'colour' && typeof data === 'number') {
    const [r, g, b, a] = rgba(data)
    particle.setColor(r, g, b)
    particle.setAlpha(a)
  } else if (how === 'power' && data) {
    const [r, g, b] = rgba(data.color ?? 0xffffff)
    particle.setColor(r, g, b)
    particle.setPower(data.power ?? 1)
  } else if (how === 'witch') {
    const brightness = random.nextFloat() * 0.5 + 0.35
    particle.setColor(brightness, 0, brightness)
  }
  return particle
}

/**
 * How each kind of particle is made (ParticleResources' providers): (engine, sprites, x, y, z, xAux, yAux,
 * zAux, data) to a particle, or null. Kinds not here are not drawn.
 */
const PROVIDERS = {
  flame: (engine, sprites, x, y, z, xa, ya, za) => new FlameParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  soul_fire_flame: (engine, sprites, x, y, z, xa, ya, za) => new FlameParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  copper_fire_flame: (engine, sprites, x, y, z, xa, ya, za) => new FlameParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  small_flame: (engine, sprites, x, y, z, xa, ya, za) => new FlameParticle(engine, x, y, z, xa, ya, za, sprites.pick()).scale(0.5),
  smoke: smoke(1),
  large_smoke: smoke(2.5),
  white_smoke: smoke(1, [0.7294118, 0.69411767, 0.7607843]),
  lava: (engine, sprites, x, y, z) => new LavaParticle(engine, x, y, z, sprites.pick()),
  // (AshParticle, WhiteAshParticle: drifting down, the white falling slowly and blown aside)
  ash: (engine, sprites, x, y, z) => new AshSmokeParticle(engine, x, y, z, [0.1, -0.1, 0.1], 0, 0, 0, 1, sprites, 0.5, 20, 0.1, false),
  white_ash: (engine, sprites, x, y, z) => {
    const xa = random.nextFloat() * -1.9 * random.nextFloat() * 0.1
    const ya = random.nextFloat() * -0.5 * random.nextFloat() * 0.1 * 5
    const za = random.nextFloat() * -1.9 * random.nextFloat() * 0.1
    const particle = new AshSmokeParticle(engine, x, y, z, [0.1, -0.1, 0.1], xa, ya, za, 1, sprites, 0, 20, 0.0125, false)
    particle.setColor(0xba / 255, 0xb1 / 255, 0xc2 / 255)
    return particle
  },
  crimson_spore: (engine, sprites, x, y, z) => {
    const particle = new SuspendedParticle(engine, x, y, z, sprites.pick(), [random.nextGaussian() * 1e-6, random.nextGaussian() * 1e-4, random.nextGaussian() * 1e-6])
    particle.setColor(0.9, 0.4, 0.5)
    return particle
  },
  warped_spore: (engine, sprites, x, y, z) => {
    const particle = new SuspendedParticle(engine, x, y, z, sprites.pick(), [0, random.nextFloat() * -1.9 * random.nextFloat() * 0.1, 0])
    particle.setColor(0.1, 0.1, 0.3)
    particle.setSize(0.001, 0.001)
    return particle
  },
  spore_blossom_air: (engine, sprites, x, y, z) => {
    const particle = new SuspendedParticle(engine, x, y, z, sprites.pick(), [0, -0.8, 0])
    particle.lifetime = 500 + random.nextInt(501)
    particle.gravity = 0.01
    particle.setColor(0.32, 0.5, 0.22)
    return particle
  },
  underwater: (engine, sprites, x, y, z) => {
    const particle = new SuspendedParticle(engine, x, y, z, sprites.pick())
    particle.setColor(0.4, 0.4, 0.7)
    return particle
  },
  crit: (engine, sprites, x, y, z, xa, ya, za) => new CritParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  enchanted_hit: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new CritParticle(engine, x, y, z, xa, ya, za, sprites.pick())
    particle.rCol *= 0.3
    particle.gCol *= 0.8
    return particle
  },
  damage_indicator: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new CritParticle(engine, x, y, z, xa, ya + 1, za, sprites.pick())
    particle.lifetime = 20
    return particle
  },
  heart: (engine, sprites, x, y, z) => new HeartParticle(engine, x, y, z, sprites.pick()),
  angry_villager: (engine, sprites, x, y, z) => new HeartParticle(engine, x, y + 0.5, z, sprites.pick()),
  happy_villager: suspendedTown([1, 1, 1]),
  mycelium: suspendedTown(),
  egg_crack: suspendedTown([1, 1, 1]),
  composter: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = suspendedTown([1, 1, 1])(engine, sprites, x, y, z, xa, ya, za)
    particle.lifetime = 3 + random.nextInt(5)
    return particle
  },
  poof: (engine, sprites, x, y, z, xa, ya, za) => new ExplodeParticle(engine, x, y, z, xa, ya, za, sprites),
  explosion: (engine, sprites, x, y, z, xa) => new HugeExplosionParticle(engine, x, y, z, xa, sprites),
  explosion_emitter: (engine, sprites, x, y, z) => new HugeExplosionSeedParticle(engine, x, y, z),
  cloud: (engine, sprites, x, y, z, xa, ya, za) => new PlayerCloudParticle(engine, x, y, z, xa, ya, za, sprites),
  sneeze: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new PlayerCloudParticle(engine, x, y, z, xa, ya, za, sprites)
    particle.setColor(0.22, 1, 0.53)
    particle.alpha = 0.4
    return particle
  },
  note: (engine, sprites, x, y, z, xa) => new NoteParticle(engine, x, y, z, xa, sprites.pick()),
  portal: (engine, sprites, x, y, z, xa, ya, za) => new PortalParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  reverse_portal: (engine, sprites, x, y, z, xa, ya, za) => new ReversePortalParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  enchant: (engine, sprites, x, y, z, xa, ya, za) => new FlyTowardsPositionParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  nautilus: (engine, sprites, x, y, z, xa, ya, za) => new FlyTowardsPositionParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  // (a vault's connection to a player: glowing, fading in over its first quarter to 0.6)
  vault_connection: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new FlyTowardsPositionParticle(engine, x, y, z, xa, ya, za, sprites.pick())
    particle.layer = 'translucent'
    particle.lightAt = (partial) => [15, Particle.prototype.lightAt.call(particle, partial)[1]]
    const size = particle.quadSizeAt.bind(particle)
    particle.quadSizeAt = (partial) => {
      particle.alpha = clamp(((particle.age + partial) / particle.lifetime) / 0.25, 0, 1) * 0.6
      return size(partial)
    }
    particle.scale(1.5)
    return particle
  },
  // (ShriekParticleOption: how many ticks before it rises)
  shriek: (engine, sprites, x, y, z, xa, ya, za, data) => new ShriekParticle(engine, x, y, z, typeof data === 'number' ? data : data?.delay ?? 0, sprites.pick()),
  // (VibrationParticleOption: where it goes, a block or an entity, and in how many ticks)
  vibration: (engine, sprites, x, y, z, xa, ya, za, data) => {
    // (a block's middle, or an entity's eyes)
    const position = data?.position
    const entity = data?.positionType === 'entity' ? position?.entityId : undefined
    const targetOf = typeof entity === 'number'
      ? () => {
          const box = engine.world.entityBox?.(entity)
          return box ? [box.x, box.y + (position.entityEyeHeight ?? 0), box.z] : null
        }
      : position && typeof position.x === 'number' ? () => [position.x + 0.5, position.y + 0.5, position.z + 0.5] : () => null
    return new VibrationSignalParticle(engine, x, y, z, targetOf, data?.ticks ?? 20, sprites.pick())
  },
  entity_effect: spell('colour'),
  effect: spell('power'),
  instant_effect: spell('power'),
  witch: spell('witch'),
  infested: spell(),
  raid_omen: spell(),
  trial_omen: spell(),
  rain: (engine, sprites, x, y, z) => new WaterDropParticle(engine, x, y, z, sprites.pick()),
  splash: (engine, sprites, x, y, z, xa, ya, za) => new SplashParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  bubble: (engine, sprites, x, y, z, xa, ya, za) => new BubbleParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  campfire_cosy_smoke: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new CampfireSmokeParticle(engine, x, y, z, xa, ya, za, false, sprites.pick())
    particle.alpha = 0.9
    return particle
  },
  campfire_signal_smoke: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new CampfireSmokeParticle(engine, x, y, z, xa, ya, za, true, sprites.pick())
    particle.alpha = 0.95
    return particle
  },
  // (DustParticleOptions: a colour 0xRRGGBB and a scale, 0.01 to 4)
  dust: (engine, sprites, x, y, z, xa, ya, za, data) => {
    const [r, g, b] = rgba(typeof data?.color === 'number' ? data.color : 0xff0000)
    return new DustParticle(engine, x, y, z, xa, ya, za, [r, g, b], clamp(data?.scale ?? 1, 0.01, 4), sprites)
  },
  end_rod: (engine, sprites, x, y, z, xa, ya, za) => new EndRodParticle(engine, x, y, z, xa, ya, za, sprites),
  totem_of_undying: (engine, sprites, x, y, z, xa, ya, za) => new TotemParticle(engine, x, y, z, xa, ya, za, sprites),
  firework: (engine, sprites, x, y, z, xa, ya, za) => new FireworkSpark(engine, x, y, z, xa, ya, za, sprites),
  electric_spark: glow([[1, 0.9, 1]], [0.25, 0.25], () => random.nextInt(2) + 2),
  scrape: glow([[0.29, 0.58, 0.51], [0.43, 0.77, 0.62]], [0.01, 0.01], () => random.nextInt(30) + 10),
  wax_off: glow([[1, 0.9, 1]], [0.005, 0.01], () => random.nextInt(30) + 10),
  wax_on: glow([[0.91, 0.55, 0.08]], [0.005, 0.01], () => random.nextInt(30) + 10),
  glow: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new GlowParticle(engine, x, y, z, 0.5 - Math.random(), ya, 0.5 - Math.random(), sprites)
    particle.setColor(...(random.nextBoolean() ? [0.6, 1, 0.8] : [0.08, 0.4, 0.4]))
    particle.yd *= 0.2
    if (xa === 0 && za === 0) {
      particle.xd *= 0.1
      particle.zd *= 0.1
    }
    particle.lifetime = Math.floor(8 / (Math.random() * 0.8 + 0.2))
    return particle
  },
  soul: (engine, sprites, x, y, z, xa, ya, za) => new SoulParticle(engine, x, y, z, xa, ya, za, sprites, false),
  sculk_soul: (engine, sprites, x, y, z, xa, ya, za) => new SoulParticle(engine, x, y, z, xa, ya, za, sprites, true),
  snowflake: (engine, sprites, x, y, z, xa, ya, za) => new SnowflakeParticle(engine, x, y, z, xa, ya, za, sprites),
  // (SculkChargeParticleOptions: the roll, which face of the block it creeps on)
  sculk_charge: (engine, sprites, x, y, z, xa, ya, za, data) => {
    const particle = new SculkChargeParticle(engine, x, y, z, xa, ya, za, sprites, 1.5)
    particle.roll = particle.oRoll = typeof data === 'number' ? data : data?.roll ?? 0
    particle.lifetime = random.nextInt(12) + 8
    return particle
  },
  sculk_charge_pop: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new SculkChargeParticle(engine, x, y, z, xa, ya, za, sprites, 1)
    particle.lifetime = random.nextInt(4) + 6
    return particle
  },
  sonic_boom: (engine, sprites, x, y, z, xa) => {
    const particle = new HugeExplosionParticle(engine, x, y, z, xa, sprites)
    particle.lifetime = 16
    particle.quadSize = 1.5
    particle.setSpriteFromAge(sprites)
    return particle
  },
  gust: (engine, sprites, x, y, z) => new GustParticle(engine, x, y, z, sprites),
  small_gust: (engine, sprites, x, y, z) => new GustParticle(engine, x, y, z, sprites).scale(0.15),
  gust_emitter_large: (engine, sprites, x, y, z) => new GustSeedParticle(engine, x, y, z, 3, 7, 0),
  gust_emitter_small: (engine, sprites, x, y, z) => new GustSeedParticle(engine, x, y, z, 1, 3, 2),
  // (PowerParticleOption: how far it is flung)
  dragon_breath: (engine, sprites, x, y, z, xa, ya, za, data) => new DragonBreathParticle(engine, x, y, z, xa, ya, za, sprites).setPower(typeof data === 'number' ? data : data?.power ?? 1),
  // (TrailParticleOption: where it goes, its colour, and how long it takes)
  trail: (engine, sprites, x, y, z, xa, ya, za, data) => {
    const target = data?.target ?? { x, y, z }
    const particle = new TrailParticle(engine, x, y, z, xa, ya, za, [target.x ?? target[0], target.y ?? target[1], target.z ?? target[2]], data?.color ?? 0xffffff, sprites.pick())
    particle.lifetime = data?.duration ?? 20
    return particle
  },
  firefly: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new FireflyParticle(engine, x, y, z, 0.5 - Math.random(), random.nextBoolean() ? ya : -ya, 0.5 - Math.random(), sprites.pick())
    particle.lifetime = 200 + random.nextInt(101)
    particle.scale(1.5)
    particle.alpha = 0
    return particle
  },
  fishing: (engine, sprites, x, y, z, xa, ya, za) => new WakeParticle(engine, x, y, z, xa, ya, za, sprites),
  dust_plume: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new AshSmokeParticle(engine, x, y, z, [0.7, 0.6, 0.7], xa, ya + 0.15, za, 1, sprites, 0.5, 7, 0.5, false)
    const shift = random.nextFloat() * 0.2
    particle.setColor(0xba / 255 - shift, 0xb1 / 255 - shift, 0xc2 / 255 - shift)
    const tick = particle.tick.bind(particle)
    particle.tick = () => {
      particle.gravity *= 0.88
      particle.friction *= 0.92
      tick()
    }
    return particle
  },
  trial_spawner_detected_player: (engine, sprites, x, y, z, xa, ya, za) => new TrialSpawnerDetectionParticle(engine, x, y, z, xa, ya, za, 1.5, sprites),
  trial_spawner_detected_player_ominous: (engine, sprites, x, y, z, xa, ya, za) => new TrialSpawnerDetectionParticle(engine, x, y, z, xa, ya, za, 1.5, sprites),
  ominous_spawning: (engine, sprites, x, y, z, xa, ya, za) => new FlyStraightTowardsParticle(engine, x, y, z, xa, ya, za, -12210434, -1, sprites.pick()).scale(3 + random.nextFloat() * 2),
  pause_mob_growth: (engine, sprites, x, y, z, xa, ya, za) => growthParticle(engine, x, y, z, xa, ya, za, sprites.pick(), false),
  reset_mob_growth: (engine, sprites, x, y, z, xa, ya, za) => growthParticle(engine, x, y, z, xa, ya, za, sprites.pick(), true),
  spit: (engine, sprites, x, y, z, xa, ya, za) => {
    const particle = new ExplodeParticle(engine, x, y, z, xa, ya, za, sprites)
    particle.gravity = 0.5
    return particle
  },
  // (DustColorTransitionOptions: from one colour to another, and a scale)
  dust_color_transition: (engine, sprites, x, y, z, xa, ya, za, data) => new DustColorTransitionParticle(engine, x, y, z, xa, ya, za,
    rgba(data?.fromColor ?? 0xffffff).slice(0, 3), rgba(data?.toColor ?? 0xffffff).slice(0, 3), clamp(data?.scale ?? 1, 0.01, 4), sprites),
  bubble_pop: (engine, sprites, x, y, z, xa, ya, za) => new BubblePopParticle(engine, x, y, z, xa, ya, za, sprites),
  bubble_column_up: (engine, sprites, x, y, z, xa, ya, za) => new BubbleColumnUpParticle(engine, x, y, z, xa, ya, za, sprites.pick()),
  current_down: (engine, sprites, x, y, z) => new WaterCurrentDownParticle(engine, x, y, z, sprites.pick()),
  squid_ink: (engine, sprites, x, y, z, xa, ya, za) => new SquidInkParticle(engine, x, y, z, xa, ya, za, [0, 0, 0], sprites),
  glow_squid_ink: (engine, sprites, x, y, z, xa, ya, za) => new SquidInkParticle(engine, x, y, z, xa, ya, za, [0.2, 0.8, 0.6], sprites),
  // (ColorParticleOption: the explosion's first colour)
  flash: (engine, sprites, x, y, z, xa, ya, za, data) => {
    const particle = new FireworkFlash(engine, x, y, z, sprites.pick())
    if (typeof data === 'number') particle.setColor(...rgba(data).slice(0, 3))
    return particle
  },
  sweep_attack: (engine, sprites, x, y, z, xa) => new AttackSweepParticle(engine, x, y, z, xa, sprites),
  dripping_water: drip('water', WATER_BLUE, { hang: 'falling_water' }),
  falling_water: drip('water', WATER_BLUE, { land: 'splash' }),
  dripping_lava: drip('lava', null, { hang: 'falling_lava', cooling: true }),
  falling_lava: drip('lava', LAVA_RED, { land: 'landing_lava' }),
  landing_lava: drip('lava', LAVA_RED, { landed: true }),
  dripping_dripstone_water: drip('water', WATER_BLUE, { hang: 'falling_dripstone_water' }),
  falling_dripstone_water: drip('water', WATER_BLUE, { land: 'splash' }),
  dripping_dripstone_lava: drip('lava', null, { hang: 'falling_dripstone_lava', cooling: true }),
  falling_dripstone_lava: drip('lava', LAVA_RED, { land: 'landing_lava' }),
  dripping_honey: drip(null, [0.622, 0.508, 0.082], { hang: 'falling_honey' }, (p) => { p.gravity *= 0.01; p.lifetime = 100 }),
  falling_honey: drip(null, [0.582, 0.448, 0.082], { land: 'landing_honey' }, (p) => { p.gravity = 0.01 }),
  landing_honey: drip(null, [0.522, 0.408, 0.082], { landed: true }, (p) => { p.lifetime = Math.floor(128 / (random.nextFloat() * 0.8 + 0.2)) }),
  dripping_obsidian_tear: drip(null, TEAR_PURPLE, { hang: 'falling_obsidian_tear', glowing: true }, (p) => { p.gravity *= 0.01; p.lifetime = 100 }),
  falling_obsidian_tear: drip(null, TEAR_PURPLE, { land: 'landing_obsidian_tear', glowing: true }, (p) => { p.gravity = 0.01 }),
  landing_obsidian_tear: drip(null, TEAR_PURPLE, { landed: true, glowing: true }, (p) => { p.lifetime = Math.floor(28 / (random.nextFloat() * 0.8 + 0.2)) }),
  falling_nectar: drip(null, [0.92, 0.782, 0.72], { land: null }, (p) => { p.lifetime = Math.floor(16 / (random.nextFloat() * 0.8 + 0.2)); p.gravity = 0.007 }),
  falling_spore_blossom: drip(null, [0.32, 0.5, 0.22], { land: null }, (p) => { p.lifetime = Math.floor(64 / (0.1 + random.nextFloat() * 0.8)); p.gravity = 0.005 }),
  cherry_leaves: (engine, sprites, x, y, z) => new FallingLeavesParticle(engine, x, y, z, sprites.pick(), 0.25, 2, false, true, 1, 0),
  pale_oak_leaves: (engine, sprites, x, y, z) => new FallingLeavesParticle(engine, x, y, z, sprites.pick(), 0.07, 10, true, false, 2, 0.021),
  // (ColorParticleOption: the leaves' tint, as an int or [r, g, b])
  tinted_leaves: (engine, sprites, x, y, z, xa, ya, za, data) => {
    const particle = new FallingLeavesParticle(engine, x, y, z, sprites.pick(), 0.07, 10, true, false, 2, 0.021)
    const colour = Array.isArray(data) ? data : typeof data === 'number' ? rgba(data) : [1, 1, 1]
    particle.setColor(colour[0], colour[1], colour[2])
    return particle
  }
}

// Which entities' events throw which particles (their handleEntityEvent): animals in love hearts (Animal, 18),
// tamed ones hearts or, untamed, smoke (TamableAnimal, AbstractHorse: 7, 6), villagers their moods
// (Villager: 12 to 14, and 42 splashing)
const ANIMALS = /^(cow|mooshroom|pig|sheep|chicken|horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|camel|camel_husk|rabbit|wolf|cat|ocelot|fox|panda|polar_bear|bee|turtle|strider|hoglin|goat|axolotl|frog|sniffer|armadillo|parrot|happy_ghast|nautilus|zombie_nautilus)$/
const TAMED = /^(wolf|cat|parrot|horse|donkey|mule|skeleton_horse|zombie_horse|llama|trader_llama|camel|camel_husk|nautilus|zombie_nautilus)$/
const VILLAGER_MOODS = { 12: 'heart', 13: 'angry_villager', 14: 'happy_villager', 42: 'splash' }

// SimpleVerticalParticle: a mote drifting up or down (a mob's growth reset or paused)
function growthParticle (engine, x, y, z, xa, ya, za, sprite, upwards) {
  const particle = new Particle(engine, x, y, z, [xa, ya, za])
  particle.sprite = sprite
  particle.xd = xa
  particle.zd = za
  particle.yd = ya + (upwards ? 0.03 : -0.03)
  particle.gravity = 0
  particle.quadSize *= random.nextFloat() * 0.6 + 0.5
  particle.lifetime = 8
  return particle
}

// The kinds that are bits of a block (BlockParticleOption: the state, `data`), drawn once its look is known
const BLOCK_PROVIDERS = {
  block: (engine, bits, x, y, z, xa, ya, za) => new TerrainParticle(engine, x, y, z, xa, ya, za, bits),
  // (crumbling: still, for up to half a second)
  block_crumble: (engine, bits, x, y, z, xa, ya, za) => {
    const particle = new TerrainParticle(engine, x, y, z, xa, ya, za, bits)
    particle.xd = particle.yd = particle.zd = 0
    particle.lifetime = random.nextInt(10) + 1
    return particle
  },
  // (FallingDustParticle: the pictures are its own, the colour the block's dust's)
  falling_dust: (engine, bits, x, y, z) => {
    const sprites = engine.spriteSets.falling_dust
    if (!sprites) return null
    const colour = DUST_COLOURS[bits.name] !== undefined ? rgba(DUST_COLOURS[bits.name]).slice(0, 3) : bits.tint
    return new FallingDustParticle(engine, x, y, z, colour, sprites)
  },
  dust_pillar: (engine, bits, x, y, z, xa, ya, za) => {
    const particle = new TerrainParticle(engine, x, y, z, xa, ya, za, bits)
    particle.xd = random.nextGaussian() / 30
    particle.yd = ya + random.nextGaussian() / 2
    particle.zd = random.nextGaussian() / 30
    particle.lifetime = random.nextInt(20) + 20
    return particle
  }
}

// How many ticks a block's bits wait for its look to be known before they are given up
const BITS_WAIT_TICKS = 10

// The kinds that are bits of an item: which (ItemParticleOption: `data.item`, its name; or one of its own), and
// whether they are sent on their way
const ITEM_KINDS = { item: [null, true], item_snowball: ['snowball', false], item_slime: ['slime_ball', false], item_cobweb: ['cobweb', false] }

// The items' pictures, packed as they are first needed into cells of 16 texels
const ITEM_CELL = 16
const ITEM_ATLAS = 512

// What the game's Particles option lets through (ClientLevel.calculateParticleLevel, addParticle): a particle
// that must be shown may still be at Minimal one time in ten, as Decreased; Decreased shows two in three
function shown (option, alwaysShow) {
  let level = option
  if (alwaysShow && level === 'minimal' && random.nextInt(10) === 0) level = 'decreased'
  if (level === 'decreased' && random.nextInt(3) === 0) level = 'minimal'
  return level !== 'minimal'
}

/**
 * The particles there are, ticked and drawn. `world`: { levelsAt(x, y, z) -> [block, sky] or null,
 * shapesAt(x, y, z) -> boxes or null, color(block, sky) -> [r, g, b] (the lightmap's for levels 0..15) };
 * `sprites`: the models file's particleSprites; `version`: the textures' folder.
 */
class ParticleEngine {
  constructor (scene, version, sprites = {}, world = {}) {
    this.scene = scene
    this.version = version
    this.world = world
    this.option = 'all'
    this.particles = []
    this.partial = 0
    this.camera = new THREE.Vector3()
    this.spriteSets = {}
    this.meshes = {}
    this.atlas = null
    this.blockAtlas = null
    this.waiting = []
    this._layers = { opaque: [], translucent: [], blocks_opaque: [], blocks_translucent: [], items_opaque: [] }
    this._layerKeys = ['opaque', 'translucent', 'blocks_opaque', 'blocks_translucent', 'items_opaque']
    this._quadParticles = []
    this._quadTurns = []
    this._turnPool = []
    this._rollQuat = new THREE.Quaternion()
    this._corner0 = new THREE.Vector3()
    this._corner1 = new THREE.Vector3()
    this.loadAtlas(sprites)
  }

  setWorld (world) {
    this.world = world
  }

  levelsAt (x, y, z) {
    const levels = this.world.levelsAt?.(x, y, z)
    return levels ? [levels.block ?? levels[0], levels.sky ?? levels[1]] : null
  }

  shapesAt (x, y, z) {
    return this.world.shapesAt?.(x, y, z) ?? null
  }

  // What a block state's bits look like at a place (models.js particleOf): null while not known, false for none
  bitsOf (stateId, x, y, z) {
    return this.world.particleOf?.(stateId, x, y, z) ?? null
  }

  // Bits of a block, made once what they look like is known (within a few ticks, or not at all):
  // `make(bits)` makes them
  withBits (stateId, x, y, z, make) {
    const bits = this.bitsOf(stateId, x, y, z)
    if (bits) make(bits)
    else if (bits === null) this.waiting.push({ stateId, x, y, z, make, ticks: 0 })
  }

  /**
   * A block broken (LevelEventHandler's 2001, ClientLevel.addDestroyBlockEffect): bits over each of its boxes, at
   * least two along each side of one and one more every quarter block, flung out from its middle. Whatever the
   * Particles option.
   */
  destroyBlock (pos, stateId) {
    this.withBits(stateId, pos.x, pos.y, pos.z, (bits) => {
      for (const [x1, y1, z1, x2, y2, z2] of bits.shapes) {
        const width = [Math.min(1, x2 - x1), Math.min(1, y2 - y1), Math.min(1, z2 - z1)]
        const count = width.map((w) => Math.max(2, Math.ceil(w / 0.25)))
        for (let xx = 0; xx < count[0]; xx++) {
          for (let yy = 0; yy < count[1]; yy++) {
            for (let zz = 0; zz < count[2]; zz++) {
              const rel = [(xx + 0.5) / count[0], (yy + 0.5) / count[1], (zz + 0.5) / count[2]]
              this.add(new TerrainParticle(this,
                pos.x + rel[0] * width[0] + x1, pos.y + rel[1] * width[1] + y1, pos.z + rel[2] * width[2] + z1,
                rel[0] - 0.5, rel[1] - 0.5, rel[2] - 0.5, bits))
            }
          }
        }
      }
    })
  }

  /**
   * What an entity's event throws out (ClientPacketListener.handleAnimate and handleEntityEvent): a critical hit
   * ('crit', 'magic_crit'), a totem (35), a death (60: LivingEntity.makePoofParticles), love, taming and moods.
   * `boxOf()`: { x, y, z, width, height } of the entity, or null once it is gone.
   */
  entityEvent (event, name, boxOf, { item, yaw = 0, pitch = 0, explosions } = {}) {
    const box = boxOf()
    if (!box) return
    if (event === 'break' && item) {
      this.itemBits(item, box, yaw, pitch)
      return
    }
    if (event === 'firework') {
      // (FireworkRocketEntity.handleEntityEvent 17, ClientLevel.createFireworks: a few puffs for a rocket of no
      // explosions)
      const [xd, yd, zd] = box.motion ?? [0, 0, 0]
      if (!(explosions?.length > 0)) {
        for (let i = 0; i < random.nextInt(3) + 2; i++) this.addParticle('poof', box.x, box.y, box.z, random.nextGaussian() * 0.05, 0.005, random.nextGaussian() * 0.05)
      } else {
        this.add(new FireworkStarter(this, box.x, box.y, box.z, xd, yd, zd, explosions))
      }
      return
    }
    if (event === 'burst') {
      // (Snowball, ThrownEgg.handleEntityEvent: eight bits where it hit; an egg's flung a little)
      for (let i = 0; i < 8; i++) {
        if (name === 'snowball') this.addParticle('item_snowball', box.x, box.y, box.z, 0, 0, 0)
        else this.addParticle('item', box.x, box.y, box.z, (random.nextFloat() - 0.5) * 0.08, (random.nextFloat() - 0.5) * 0.08, (random.nextFloat() - 0.5) * 0.08, { data: { item: name } })
      }
      return
    }
    if (event === 'crit' || event === 'magic_crit') {
      this.add(new TrackingEmitter(this, boxOf, event === 'crit' ? 'crit' : 'enchanted_hit', 3))
      return
    }
    if (event === 35) {
      this.add(new TrackingEmitter(this, boxOf, 'totem_of_undying', 30))
      return
    }
    // (Entity.getRandomX, getRandomY, getRandomZ: anywhere in its box, across and up)
    const around = (kind, count, lift, speed = 0.02, back = 0) => {
      for (let i = 0; i < count; i++) {
        const xa = random.nextGaussian() * speed
        const ya = random.nextGaussian() * speed
        const za = random.nextGaussian() * speed
        this.addParticle(kind,
          box.x + box.width * (2 * Math.random() - 1) - xa * back, box.y + box.height * Math.random() + lift - ya * back, box.z + box.width * (2 * Math.random() - 1) - za * back,
          xa, ya, za)
      }
    }
    if (event === 60) around('poof', 20, 0, 0.02, 10)
    else if (event === 18 && ANIMALS.test(name)) around('heart', 7, 0.5)
    else if ((event === 6 || event === 7) && TAMED.test(name)) around(event === 7 ? 'heart' : 'smoke', 7, 0.5)
    else if (VILLAGER_MOODS[event] && name === 'villager') around(VILLAGER_MOODS[event], 5, 1)
  }

  /**
   * Bits of an item one eats or breaks (LivingEntity.spawnItemParticles): five, out from below their eyes along
   * their look, flung up and on a little. `box` with `eye` (the eyes' height), `yaw` and `pitch` the game's degrees.
   */
  itemBits (item, box, yaw, pitch, count = 5) {
    // (Vec3.xRot then yRot, by the look's angles taken the other way)
    const turn = ([x, y, z]) => {
      const xr = -pitch * Math.PI / 180
      const yr = -yaw * Math.PI / 180
      const y1 = y * Math.cos(xr) + z * Math.sin(xr)
      const z1 = z * Math.cos(xr) - y * Math.sin(xr)
      return [x * Math.cos(yr) + z1 * Math.sin(yr), y1, z1 * Math.cos(yr) - x * Math.sin(yr)]
    }
    for (let i = 0; i < count; i++) {
      const d = turn([(random.nextFloat() - 0.5) * 0.1, random.nextFloat() * 0.1 + 0.1, 0])
      const p = turn([(random.nextFloat() - 0.5) * 0.3, -random.nextFloat() * 0.6 - 0.3, 0.6])
      this.addParticle('item', box.x + p[0], box.y + (box.eye ?? box.height * 0.85) + p[1], box.z + p[2], d[0], d[1] + 0.05, d[2], { data: { item } })
    }
  }

  // { kind, level } of what fills the block at a place; false for nothing, null while not known
  fluidAt (x, y, z) {
    return this.world.fluidAt?.(x, y, z) ?? null
  }

  // The pictures of every sprite set, packed into one texture as they load
  loadAtlas (sprites) {
    const { loadPixels } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
    const names = [...new Set(Object.values(sprites).flat())].sort()
    const pictures = {}
    let left = names.length
    if (left === 0) return
    for (const name of names) {
      loadPixels(`textures/${this.version}/particle/${name}.png`, (image) => {
        pictures[name] = image
        if (--left === 0) this.packAtlas(sprites, pictures)
      })
    }
  }

  packAtlas (sprites, pictures) {
    // (rows of pictures, as wide as the widest power of two that fits them all in a square or so)
    const entries = Object.entries(pictures).filter(([, image]) => image && image.width > 0).sort((a, b) => b[1].height - a[1].height)
    const area = entries.reduce((sum, [, image]) => sum + image.width * image.height, 0)
    let width = 64
    while (width * width < area * 1.3) width *= 2
    const places = {}
    let x = 0
    let y = 0
    let row = 0
    for (const [name, image] of entries) {
      if (x + image.width > width) {
        x = 0
        y += row
        row = 0
      }
      places[name] = { x, y, image }
      x += image.width
      row = Math.max(row, image.height)
    }
    let height = 1
    while (height < y + row) height *= 2
    const data = new Uint8Array(width * height * 4)
    const uv = {}
    for (const [name, { x, y, image }] of Object.entries(places)) {
      for (let row = 0; row < image.height; row++) {
        data.set(image.data.subarray(row * image.width * 4, (row + 1) * image.width * 4), ((y + row) * width + x) * 4)
      }
      uv[name] = [x / width, (x + image.width) / width, y / height, (y + image.height) / height]
    }
    const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.needsUpdate = true
    this.atlas = texture
    for (const [kind, list] of Object.entries(sprites)) {
      const found = list.map((name) => uv[name]).filter(Boolean)
      if (found.length > 0) this.spriteSets[kind] = new SpriteSet(found)
    }
    for (const [key, mesh] of Object.entries(this.meshes)) if (!key.startsWith('blocks') && !key.startsWith('items')) mesh.material.uniforms.map.value = texture
  }

  setOption (option) {
    this.option = option ?? 'all'
  }

  /**
   * A particle of a kind (its registry name) at a place, sent its way (ClientLevel.addParticle):
   * `overrideLimiter` shows it however far and whatever the option, `alwaysShow` mostly even at Minimal.
   */
  addParticle (kind, x, y, z, xd = 0, yd = 0, zd = 0, { overrideLimiter = false, alwaysShow = false, data } = {}) {
    if (!overrideLimiter) {
      const dx = x - this.camera.x
      const dy = y - this.camera.y
      const dz = z - this.camera.z
      if (dx * dx + dy * dy + dz * dz > 1024) return null
      if (!shown(this.option, alwaysShow)) return null
    }
    return this.create(kind, x, y, z, xd, yd, zd, data)
  }

  // The terrain atlas, which bits of blocks are drawn from (sampled texel by texel)
  setBlockAtlas (texture) {
    if (!texture || this.blockAtlasSource === texture) return
    this.blockAtlasSource = texture
    this.blockAtlas = texture.clone()
    this.blockAtlas.magFilter = THREE.NearestFilter
    this.blockAtlas.minFilter = THREE.NearestFilter
    this.blockAtlas.needsUpdate = true
    for (const [key, mesh] of Object.entries(this.meshes)) if (key.startsWith('blocks')) mesh.material.uniforms.map.value = this.blockAtlas
  }

  /**
   * Where an item's picture is in the items' atlas, [u0, u1, v0, v1] (the picture its model's particle is drawn
   * with, as items_textures.json names it); null until it is loaded (it is asked for), false for none
   */
  itemSprite (name) {
    if (this.itemSprites?.has(name)) return this.itemSprites.get(name)
    if (!this.itemSprites) {
      this.itemSprites = new Map()
      this.itemCells = 0
      this.itemData = new Uint8Array(ITEM_ATLAS * ITEM_ATLAS * 4)
      const texture = new THREE.DataTexture(this.itemData, ITEM_ATLAS, ITEM_ATLAS, THREE.RGBAFormat)
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      this.itemAtlas = texture
      const { loadJSON } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
      this.itemTextures = null
      const known = (list) => {
        this.itemTextures = new Map((Array.isArray(list) ? list : []).map(({ name, texture }) => [name, texture]))
        for (const waiting of this.itemsWaiting ?? []) this.itemSprite(waiting)
        this.itemsWaiting = []
      }
      try {
        loadJSON(`textures/${this.version}/items_textures.json`, known)
      } catch {
        known([])
      }
    }
    if (!this.itemTextures) {
      (this.itemsWaiting ??= []).push(name)
      return null
    }
    // (named 'block/stone' or 'items/apple')
    const texture = /^(minecraft:)?(block|item)s?\/(.+)$/.exec(this.itemTextures.get(name) ?? '')
    if (!texture || this.itemCells >= (ITEM_ATLAS / ITEM_CELL) ** 2) {
      this.itemSprites.set(name, false)
      return false
    }
    this.itemSprites.set(name, null)
    const { loadPixels } = globalThis.isElectron ? require('./utils.electron.js') : require('./utils')
    loadPixels(`textures/${this.version}/${texture[2] === 'block' ? 'blocks' : 'items'}/${texture[3]}.png`, (image) => {
      if (!image || !image.width) {
        this.itemSprites.set(name, false)
        return
      }
      // (its first square, a cell's worth of it: an animated picture's first frame)
      const cell = this.itemCells++
      const perRow = ITEM_ATLAS / ITEM_CELL
      const cx = (cell % perRow) * ITEM_CELL
      const cy = Math.floor(cell / perRow) * ITEM_CELL
      const side = Math.min(image.width, image.height)
      for (let y = 0; y < ITEM_CELL; y++) {
        for (let x = 0; x < ITEM_CELL; x++) {
          const from = (Math.floor(y * side / ITEM_CELL) * image.width + Math.floor(x * side / ITEM_CELL)) * 4
          this.itemData.set(image.data.subarray(from, from + 4), ((cy + y) * ITEM_ATLAS + cx + x) * 4)
        }
      }
      this.itemAtlas.needsUpdate = true
      this.itemSprites.set(name, [cx / ITEM_ATLAS, (cx + ITEM_CELL) / ITEM_ATLAS, cy / ITEM_ATLAS, (cy + ITEM_CELL) / ITEM_ATLAS])
    })
    return this.itemSprites.get(name)
  }

  // Bits of an item, made once its picture is loaded (within a few ticks, or not at all)
  withItem (name, make) {
    const sprite = this.itemSprite(name)
    if (sprite) make(sprite)
    else if (sprite === null) this.waiting.push({ item: name, make, ticks: 0 })
  }

  // ParticleEngine.createParticle and add
  create (kind, x, y, z, xd, yd, zd, data) {
    if (ITEM_KINDS[kind]) {
      const [own, sent] = ITEM_KINDS[kind]
      const name = own ?? data?.item
      if (typeof name !== 'string') return null
      let made = null
      this.withItem(name, (sprite) => {
        made = new ItemBitParticle(this, x, y, z, xd, yd, zd, sprite, sent)
        this.add(made)
      })
      return made
    }
    if (BLOCK_PROVIDERS[kind]) {
      if (typeof data !== 'number') return null
      let made = null
      this.withBits(data, x, y, z, (bits) => {
        made = BLOCK_PROVIDERS[kind](this, bits, x, y, z, xd, yd, zd)
        if (made) this.add(made)
      })
      return made
    }
    const provider = PROVIDERS[kind]
    const sprites = this.spriteSets[kind]
    if (!provider || !sprites) return null
    const particle = provider(this, sprites, x, y, z, xd, yd, zd, data)
    if (particle) this.add(particle)
    return particle
  }

  add (particle) {
    // (ParticleEngine's limit of 16384 a group: the oldest go first)
    if (this.particles.length >= 16384) this.particles.shift()
    this.particles.push(particle)
  }

  /**
   * A particle event from the server (ClientPacketListener.handleParticleEvent): none of `count` spreads
   * one particle sent at `speed` times the offset; more are scattered by the offset and sent at random.
   */
  serverParticles ({ kind, x, y, z, offset = [0, 0, 0], speed = 0, count = 0, longDistance = false, alwaysShow = false, data }) {
    const options = { overrideLimiter: longDistance, alwaysShow, data }
    if (count === 0) {
      this.addParticle(kind, x, y, z, speed * offset[0], speed * offset[1], speed * offset[2], options)
      return
    }
    for (let i = 0; i < count; i++) {
      this.addParticle(kind,
        x + random.nextGaussian() * offset[0], y + random.nextGaussian() * offset[1], z + random.nextGaussian() * offset[2],
        random.nextGaussian() * speed, random.nextGaussian() * speed, random.nextGaussian() * speed, options)
    }
  }

  // Let `ticks` go by (a fraction counts towards the next); how many whole ticks did
  advance (ticks) {
    this.partial += ticks
    const whole = Math.min(20, Math.floor(this.partial))
    this.partial -= Math.floor(this.partial)
    for (let i = 0; i < whole; i++) this.tick()
    return whole
  }

  tick () {
    // (bits whose look has come, or that have waited long enough)
    if (this.waiting.length > 0) {
      const still = []
      for (const wait of this.waiting) {
        const found = wait.item !== undefined ? this.itemSprite(wait.item) : this.bitsOf(wait.stateId, wait.x, wait.y, wait.z)
        if (found) wait.make(found)
        else if (found === null && ++wait.ticks < BITS_WAIT_TICKS) still.push(wait)
      }
      this.waiting = still
    }
    const initialCount = this.particles.length
    for (let i = 0; i < initialCount; i++) this.particles[i].tick()
    let write = 0
    const total = this.particles.length
    for (let i = 0; i < total; i++) {
      const particle = this.particles[i]
      if (!particle.removed) this.particles[write++] = particle
    }
    this.particles.length = write
  }

  /** Lay every particle out facing the camera (SingleQuadParticle.extract, QuadParticleRenderState). */
  draw (camera) {
    this.camera.copy(camera.position)
    // (by the atlas each is drawn from, and whether it is blended)
    const layers = this._layers
    const keys = this._layerKeys
    for (let i = 0; i < keys.length; i++) layers[keys[i]].length = 0
    const particles = this.particles
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[i]
      if (!particle.sprite || particle.hidden) continue
      const key = (particle.atlas ? particle.atlas + '_' : '') + (particle.layer === 'translucent' ? 'translucent' : 'opaque')
      layers[key].push(particle)
    }
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      this.drawLayer(key, layers[key], camera)
    }
  }

  drawLayer (layer, list, camera) {
    const atlas = layer.startsWith('blocks') ? this.blockAtlas : layer.startsWith('items') ? this.itemAtlas : this.atlas
    let mesh = this.meshes[layer]
    if (!mesh) {
      if (list.length === 0) return
      mesh = this.meshes[layer] = new THREE.Mesh(new THREE.BufferGeometry(), particleMaterial(atlas, layer.endsWith('translucent')))
      mesh.frustumCulled = false
      mesh.renderOrder = layer.endsWith('translucent') ? 2 : 1
      this.scene.add(mesh)
    }
    if (mesh.material.uniforms.map.value !== atlas) mesh.material.uniforms.map.value = atlas
    mesh.visible = list.length > 0 && !!atlas
    if (!mesh.visible) return
    // (each particle's quads: one turned to the camera, or those it turns itself, fixed in the world)
    const quadParticles = this._quadParticles
    const quadTurns = this._quadTurns
    const turnPool = this._turnPool
    const rollQuat = this._rollQuat
    quadParticles.length = 0
    quadTurns.length = 0
    let pooled = 0
    const partialTick = this.partial
    const camQ = camera.quaternion
    for (let i = 0; i < list.length; i++) {
      const particle = list[i]
      const own = particle.quads?.(partialTick)
      if (own) {
        for (let j = 0; j < own.length; j++) {
          quadParticles.push(particle)
          quadTurns.push(own[j])
        }
        continue
      }
      let turn = turnPool[pooled]
      if (!turn) {
        turn = new THREE.Quaternion()
        turnPool[pooled] = turn
      }
      pooled++
      turn.copy(camQ)
      // (FacingCameraMode.LOOKAT_Y: turned only about the upright)
      if (particle.facing === 'y') turn.set(0, turn.y, 0, turn.w).normalize()
      const roll = particle.oRoll + (particle.roll - particle.oRoll) * partialTick
      if (roll !== 0) {
        const half = roll * 0.5
        rollQuat.set(0, 0, Math.sin(half), Math.cos(half))
        turn.multiply(rollQuat)
      }
      quadParticles.push(particle)
      quadTurns.push(turn)
    }
    const quadCount = quadParticles.length
    const count = quadCount * 4
    const geometry = mesh.geometry
    let posAttr = geometry.getAttribute('position')
    if (!posAttr || posAttr.count < count) {
      const room = Math.max(64, count * 2)
      posAttr = new THREE.BufferAttribute(new Float32Array(room * 3), 3)
      geometry.setAttribute('position', posAttr)
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(room * 2), 2))
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(room * 4), 4))
      const indices = new Uint32Array(room / 4 * 6)
      for (let i = 0, v = 0; i < indices.length; i += 6, v += 4) {
        indices[i] = v; indices[i + 1] = v + 1; indices[i + 2] = v + 2
        indices[i + 3] = v; indices[i + 4] = v + 2; indices[i + 5] = v + 3
      }
      geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    }
    const uvAttr = geometry.getAttribute('uv')
    const colAttr = geometry.getAttribute('color')
    const positions = posAttr.array
    const uvs = uvAttr.array
    const colors = colAttr.array
    const corner0 = this._corner0
    const corner1 = this._corner1
    const colorFn = this.world.color
    for (let index = 0; index < quadCount; index++) {
      const particle = quadParticles[index]
      const turn = quadTurns[index]
      const x = particle.xo + (particle.x - particle.xo) * partialTick
      const y = particle.yo + (particle.y - particle.yo) * partialTick
      const z = particle.zo + (particle.z - particle.zo) * partialTick
      const size = particle.quadSizeAt(partialTick)
      const [block, sky] = particle.lightAt(partialTick)
      const light = colorFn ? colorFn(block, sky) : null
      const lr = light ? light[0] : 1
      const lg = light ? light[1] : 1
      const lb = light ? light[2] : 1
      const r = particle.rCol * lr
      const g = particle.gCol * lg
      const b = particle.bCol * lb
      const a = particle.alpha
      const sprite = particle.sprite
      const u0 = sprite[0]; const u1 = sprite[1]; const v0 = sprite[2]; const v1 = sprite[3]
      // Corners (1,-1,0), (1,1,0), (-1,1,0), (-1,-1,0): opposite pairs are exact negations
      corner0.set(1, -1, 0).applyQuaternion(turn).multiplyScalar(size)
      corner1.set(1, 1, 0).applyQuaternion(turn).multiplyScalar(size)
      const c0x = corner0.x; const c0y = corner0.y; const c0z = corner0.z
      const c1x = corner1.x; const c1y = corner1.y; const c1z = corner1.z
      const p = index * 12
      positions[p] = x + c0x; positions[p + 1] = y + c0y; positions[p + 2] = z + c0z
      positions[p + 3] = x + c1x; positions[p + 4] = y + c1y; positions[p + 5] = z + c1z
      positions[p + 6] = x - c0x; positions[p + 7] = y - c0y; positions[p + 8] = z - c0z
      positions[p + 9] = x - c1x; positions[p + 10] = y - c1y; positions[p + 11] = z - c1z
      const u = index * 8
      uvs[u] = u1; uvs[u + 1] = v1
      uvs[u + 2] = u1; uvs[u + 3] = v0
      uvs[u + 4] = u0; uvs[u + 5] = v0
      uvs[u + 6] = u0; uvs[u + 7] = v1
      const c = index * 16
      colors[c] = r; colors[c + 1] = g; colors[c + 2] = b; colors[c + 3] = a
      colors[c + 4] = r; colors[c + 5] = g; colors[c + 6] = b; colors[c + 7] = a
      colors[c + 8] = r; colors[c + 9] = g; colors[c + 10] = b; colors[c + 11] = a
      colors[c + 12] = r; colors[c + 13] = g; colors[c + 14] = b; colors[c + 15] = a
    }
    geometry.setDrawRange(0, quadCount * 6)
    posAttr.updateRange.offset = 0; posAttr.updateRange.count = quadCount * 12; posAttr.needsUpdate = true
    uvAttr.updateRange.offset = 0; uvAttr.updateRange.count = quadCount * 8; uvAttr.needsUpdate = true
    colAttr.updateRange.offset = 0; colAttr.updateRange.count = quadCount * 16; colAttr.needsUpdate = true
  }

  clear () {
    this.particles = []
    this.waiting = []
  }
}

// The particle pipelines (particle.vsh, particle.fsh): the picture times the colour, cut out under alpha 0.1, fogged;
// the translucent one blended, both writing depth
function particleMaterial (map, translucent) {
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { map: { value: null } }]),
    vertexShader: `
      attribute vec4 color;
      varying vec2 vUv;
      varying vec4 vColor;
      #include <fog_pars_vertex>
      void main () {
        vUv = uv;
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv;
      varying vec4 vColor;
      #include <fog_pars_fragment>
      void main () {
        vec4 color = texture2D(map, vUv) * vColor;
        if (color.a < 0.1) discard;
        gl_FragColor = color;
        #include <fog_fragment>
      }`,
    fog: true,
    transparent: translucent,
    depthWrite: true
  })
  material.uniforms.map.value = map
  return material
}

module.exports = { ParticleEngine, Particle, SpriteSet, collide, shown, PROVIDERS }
