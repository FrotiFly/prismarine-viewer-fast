/* eslint-env jest */
const THREE = require('three')
const { installShading, entityLight, fogValue, fogUniforms } = require('../viewer/lib/shading')
const { computeFog, skyFogAt, parseArgb, lightmapPixels, lightmapColor, computeEnvironment, DAYLIGHT } = require('../viewer/lib/environment')
const { cardinalShade } = require('../viewer/lib/models')

describe('the fixed shade of terrain faces (CardinalLighting.DEFAULT)', () => {
  test('top 1, bottom 0.5, north and south 0.8, west and east 0.6', () => {
    expect(cardinalShade([0, 1, 0])).toBe(1)
    expect(cardinalShade([0, -1, 0])).toBe(0.5)
    expect(cardinalShade([0, 0, -1])).toBe(0.8)
    expect(cardinalShade([0, 0, 1])).toBe(0.8)
    expect(cardinalShade([-1, 0, 0])).toBe(0.6)
    expect(cardinalShade([1, 0, 0])).toBe(0.6)
  })

  test('a tilted face takes the shade of the axis it is nearest to', () => {
    expect(cardinalShade([0.3, 0.9, 0.1])).toBe(1)
    expect(cardinalShade([0.2, -0.1, 0.95])).toBe(0.8)
  })
})

describe('the two fixed lights on entities (light.glsl)', () => {
  test('the top is fully lit, the bottom gets the ambient 0.4 alone', () => {
    expect(entityLight([0, 1, 0])).toBe(1)
    expect(entityLight([0, -1, 0])).toBeCloseTo(0.4)
  })

  test('north and south are equally lit, east and west equally and less', () => {
    expect(entityLight([0, 0, -1])).toBeCloseTo(0.4 + 0.6 * 0.7 / Math.hypot(0.2, 1, 0.7))
    expect(entityLight([0, 0, 1])).toBeCloseTo(entityLight([0, 0, -1]))
    expect(entityLight([1, 0, 0])).toBeCloseTo(0.4 + 0.6 * 0.2 / Math.hypot(0.2, 1, 0.7))
    expect(entityLight([-1, 0, 0])).toBeCloseTo(entityLight([1, 0, 0]))
  })
})

describe('fog (fog.glsl)', () => {
  const fog = { environmentalStart: 0, environmentalEnd: 1024, renderDistanceStart: 86.4, renderDistanceEnd: 96 }

  test('the larger of the two ramps', () => {
    expect(fogValue(0, 0, fog)).toBe(0)
    expect(fogValue(512, 0, fog)).toBe(0.5)
    expect(fogValue(91.2, 91.2, fog)).toBeCloseTo(0.5)
    expect(fogValue(200, 96, fog)).toBe(1)
  })

  test('installing replaces three.js\'s fog and Lambert chunks once', () => {
    const uniforms = installShading(THREE)
    expect(THREE.ShaderChunk.fog_fragment).toContain('mcFogEnv')
    expect(THREE.ShaderChunk.lights_lambert_vertex).toContain('mcLightDots')
    expect(installShading(THREE)).toBe(uniforms)
    const shader = { uniforms: {} }
    new THREE.MeshLambertMaterial().onBeforeCompile(shader)
    expect(shader.uniforms.mcFogEnv).toBe(fogUniforms.mcFogEnv)
  })
})

describe('the fog of a frame (FogRenderer.setupFog)', () => {
  const env = { ...DAYLIGHT, sunAngle: 0 }

  test('in clear air the fog colour is the fog attribute mixed a little towards the sky', () => {
    const fog = computeFog(env, { renderDistance: 6 })
    // 1 - (0.25 + 0.75 * 6 / 32) ^ 0.25 = 0.2094 of the way from #c0d8ff to #78a7ff, in 8-bit steps
    expect(fog.color.map((c) => Math.round(c * 255))).toEqual([176, 205, 255])
    expect(fog).toMatchObject({ environmentalStart: 0, environmentalEnd: 1024, renderDistanceEnd: 96, skyEnd: 96 })
    expect(fog.renderDistanceStart).toBeCloseTo(86.4)
  })

  test('the render-distance ramp is a tenth of the distance, at least 4 and at most 64 blocks', () => {
    expect(computeFog(env, { renderDistance: 2 }).renderDistanceStart).toBe(28)
    expect(computeFog(env, { renderDistance: 48 }).renderDistanceStart).toBe(768 - 64)
  })

  test('rain under open sky brings the environmental fog in', () => {
    const fog = computeFog({ ...env, rain: 1 }, { renderDistance: 6, rainFog: 1 })
    expect(fog.environmentalStart).toBe(-160)
    expect(fog.environmentalEnd).toBe(768)
  })

  test('looking at the rising or setting sun tints the fog with the sunrise colour', () => {
    const sunset = { ...env, sunAngle: 90, sunriseColor: [1, 0.5, 0.2, 0.8] }
    const towards = computeFog(sunset, { forward: [-1, 0, 0] })
    const away = computeFog(sunset, { forward: [1, 0, 0] })
    expect(towards.color[0]).toBeGreaterThan(away.color[0])
    expect(towards.color[2]).toBeLessThan(away.color[2])
    expect(away.color).toEqual(computeFog(env).color)
  })

  test('in water the fog is the water\'s: near, and brightened as the eyes adapt', () => {
    const adapted = computeFog(env, { inWater: true, waterVision: 1 })
    expect(adapted).toMatchObject({ environmentalStart: -8, environmentalEnd: 96, skyEnd: 96 })
    expect(adapted.color[2]).toBe(1)
    const fresh = computeFog(env, { inWater: true, waterVision: 0 })
    expect(fresh.environmentalEnd).toBe(24)
    expect(fresh.color.map((c) => Math.round(c * 255))).toEqual([5, 5, 51])
  })

  test('the fog darkens towards the bottom of a normal world but not of a superflat one', () => {
    const deep = computeFog(env, { cameraY: -48 })
    expect(deep.color[0]).toBeCloseTo(computeFog(env).color[0] * 0.25)
    expect(computeFog(env, { cameraY: -48, flat: true }).color).toEqual(computeFog(env).color)
  })
})

describe('the sky gradient (SkyRenderer.renderSkyDisc with sky.fsh)', () => {
  test('a sixth fog straight up at a sky fog end of 96, all fog near and below the horizon', () => {
    expect(skyFogAt(Math.PI / 2, 96)).toBeCloseTo(16 / 96)
    expect(skyFogAt(0.05, 96)).toBe(1)
    expect(skyFogAt(0, 96)).toBe(1)
    expect(skyFogAt(-0.5, 96)).toBe(1)
  })

  test('grows towards the horizon', () => {
    expect(skyFogAt(0.6, 96)).toBeLessThan(skyFogAt(0.3, 96))
  })
})

describe('colours with alpha and the lightmap texture', () => {
  test('parses #aarrggbb with its alpha', () => {
    expect(parseArgb('#80ff0000')).toEqual([1, 0, 0, 128 / 255])
    expect(parseArgb('#00ff00')).toEqual([0, 1, 0, 1])
  })

  test('the sunrise colour has no alpha at noon and some at sunset', () => {
    const timeline = { tracks: { 'minecraft:visual/sunrise_sunset_color': { keyframes: [{ ticks: 6000, value: '#00ffe533' }, { ticks: 12000, value: '#80ff8040' }, { ticks: 18000, value: '#00b33333' }] } } }
    expect(computeEnvironment({ timeline, dimension: {}, ticks: 6000 }).sunriseColor[3]).toBe(0)
    expect(computeEnvironment({ timeline, dimension: {}, ticks: 12000 }).sunriseColor[3]).toBeCloseTo(128 / 255)
    expect(computeEnvironment({ timeline, dimension: {}, ticks: 9000 }).sunriseColor[3]).toBeCloseTo(64 / 255, 2)
  })

  test('the lightmap texture has one texel per pair of light levels', () => {
    const pixels = lightmapPixels(DAYLIGHT)
    expect(pixels.length).toBe(16 * 16 * 4)
    const at = (block, sky) => [...pixels.slice((sky * 16 + block) * 4, (sky * 16 + block) * 4 + 3)]
    expect(at(0, 15)).toEqual(lightmapColor(0, 1, DAYLIGHT).map((c) => Math.round(c * 255)))
    expect(at(15, 0)).toEqual(lightmapColor(1, 0, DAYLIGHT).map((c) => Math.round(c * 255)))
    expect(at(0, 0)[0]).toBeLessThan(at(7, 0)[0])
    expect(pixels[3]).toBe(255)
  })
})
