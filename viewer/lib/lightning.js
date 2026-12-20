const THREE = require('three')
const { javaRandom } = require('./blockRandom')

// A bolt of lightning as LightningBoltRenderer.submit draws it from its seed: four nested sheaths (0.1 blocks
// wide and 0.2 more for each), each of the trunk down from 128 blocks up in steps of 16 that wander up to 5
// blocks a step, and two branches that wander up to 15. Positions in blocks from where it strikes; each vertex
// coloured (0.45, 0.45, 0.5) at alpha 0.3.
function boltGeometry (seed) {
  const random = javaRandom(BigInt(seed))
  const xOffs = new Array(8)
  const zOffs = new Array(8)
  let xOff = 0
  let zOff = 0
  for (let h = 7; h >= 0; h--) {
    xOffs[h] = xOff
    zOffs[h] = zOff
    xOff += random.nextInt(11) - 5
    zOff += random.nextInt(11) - 5
  }
  const positions = []
  const quad = (xo0, zo0, h, xo1, zo1, rr1, rr2, px1, pz1, px2, pz2) => {
    positions.push(
      xo0 + (px1 ? rr2 : -rr2), h * 16, zo0 + (pz1 ? rr2 : -rr2),
      xo1 + (px1 ? rr1 : -rr1), (h + 1) * 16, zo1 + (pz1 ? rr1 : -rr1),
      xo1 + (px2 ? rr1 : -rr1), (h + 1) * 16, zo1 + (pz2 ? rr1 : -rr1),
      xo0 + (px2 ? rr2 : -rr2), h * 16, zo0 + (pz2 ? rr2 : -rr2))
  }
  for (let r = 0; r < 4; r++) {
    const branch = javaRandom(BigInt(seed))
    for (let p = 0; p < 3; p++) {
      const hs = p > 0 ? 7 - p : 7
      const ht = p > 0 ? hs - 2 : 0
      let xo0 = xOffs[hs] - xOff
      let zo0 = zOffs[hs] - zOff
      for (let h = hs; h >= ht; h--) {
        const xo1 = xo0
        const zo1 = zo0
        const spread = p === 0 ? 11 : 31
        xo0 += branch.nextInt(spread) - (spread - 1) / 2
        zo0 += branch.nextInt(spread) - (spread - 1) / 2
        let rr1 = 0.1 + r * 0.2
        if (p === 0) rr1 *= h * 0.1 + 1
        let rr2 = 0.1 + r * 0.2
        if (p === 0) rr2 *= (h - 1) * 0.1 + 1
        quad(xo0, zo0, h, xo1, zo1, rr1, rr2, false, false, true, false)
        quad(xo0, zo0, h, xo1, zo1, rr1, rr2, true, false, true, true)
        quad(xo0, zo0, h, xo1, zo1, rr1, rr2, true, true, false, true)
        quad(xo0, zo0, h, xo1, zo1, rr1, rr2, false, true, false, false)
      }
    }
  }
  const count = positions.length / 3
  const indices = []
  for (let i = 0; i < count; i += 4) indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  return geometry
}

// The lightning pipeline: the bolt's colour added (BlendFunction.LIGHTNING: source alpha, one), all of it, alpha
// too, taken down by the fog (rendertype_lightning.fsh), both sides, writing depth
function boltMaterial () {
  return new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
    vertexShader: `
      #include <fog_pars_vertex>
      void main () {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      void main () {
        float fogFactor = 0.0;
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
          #endif
        #endif
        gl_FragColor = vec4(0.45, 0.45, 0.5, 0.3) * (1.0 - fogFactor);
      }`,
    fog: true,
    transparent: true,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor
  })
}

// A random seed, as the game's own random gives one (the bolt's shape is the client's to pick: LightningBolt)
const randomSeed = () => BigInt.asIntN(64, (BigInt(Math.floor(Math.random() * 2 ** 32)) << 32n) | BigInt(Math.floor(Math.random() * 2 ** 32)))

/**
 * A bolt's own clock (LightningBolt.tick on the client): it flashes for its first ticks (life 2 down to 0), then
 * once or twice more, if it has more flashes, each a few ticks after the last, with a new seed, before it is
 * gone; the sky flashes while it does. `tick()` returns whether it is still there.
 */
class Bolt {
  constructor (random = Math.random) {
    this.random = random
    this.life = 2
    this.flashes = Math.floor(random() * 3) + 1
    this.seed = randomSeed()
    this.gone = false
  }

  get flashing () {
    return !this.gone && this.life >= 0
  }

  tick () {
    if (this.gone) return false
    this.life--
    if (this.life < 0) {
      if (this.flashes === 0) {
        this.gone = true
        return false
      }
      if (this.life < -Math.floor(this.random() * 10)) {
        this.flashes--
        this.life = 1
        this.seed = randomSeed()
      }
    }
    return true
  }
}

// What the sky does while a bolt flashes (ClientLevel's environment layer for skyFlashTime): its colour a little
// way (0.22) towards a pale blue, as 8-bit values, and full sky light
function flashedEnvironment (env) {
  const flash = [204 / 255, 204 / 255, 1]
  const lerp8 = (t, a, b) => Math.floor(Math.round(a * 255) + t * (Math.round(b * 255) - Math.round(a * 255))) / 255
  return { ...env, skyColor: env.skyColor.map((value, i) => lerp8(0.22, value, flash[i])), skyLightFactor: 1 }
}

module.exports = { boltGeometry, boltMaterial, Bolt, flashedEnvironment }
