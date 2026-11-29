/* eslint-env jest */
const { parseColor, sampleTrack, applyModifier, blendToGray, computeEnvironment, lightmapColor } = require('../viewer/lib/environment')

// A cut-down day timeline in the game's format (values chosen for the test, not copied from the game)
const timeline = {
  period_ticks: 24000,
  tracks: {
    'minecraft:visual/sky_color': { modifier: 'multiply', keyframes: [{ ticks: 1000, value: '#ffffff' }, { ticks: 11000, value: '#ffffff' }, { ticks: 13000, value: '#000000' }, { ticks: 23000, value: '#000000' }] },
    'minecraft:visual/sky_light_factor': { modifier: 'multiply', keyframes: [{ ticks: 1000, value: 1 }, { ticks: 11000, value: 1 }, { ticks: 13000, value: 0.25 }, { ticks: 23000, value: 0.25 }] }
  }
}
const dimension = { attributes: { 'minecraft:visual/sky_color': '#8080ff', 'minecraft:visual/fog_color': '#c0c0ff', 'minecraft:visual/ambient_light_color': '#0a0a0a' } }

describe('colours and tracks', () => {
  test('parses hex with and without alpha, and signed integers', () => {
    expect(parseColor('#ff8000')).toEqual([1, 128 / 255, 0])
    expect(parseColor('#80ff8000')).toEqual([1, 128 / 255, 0])
    expect(parseColor(-1)).toEqual([1, 1, 1])
  })

  test('interpolates between keyframes and wraps around the period', () => {
    const track = timeline.tracks['minecraft:visual/sky_light_factor']
    expect(sampleTrack(track, 6000)).toBe(1)
    expect(sampleTrack(track, 12000)).toBeCloseTo(0.625)
    expect(sampleTrack(track, 18000)).toBe(0.25)
    expect(sampleTrack(track, 0)).toBeCloseTo(0.25 + 0.75 * 0.5) // halfway from 23000 back up to 1000
  })

  test('a colour track goes channel by channel (ARGB.srgbLerp), signed ARGB integers as hex strings', () => {
    // visual/cloud_color's own keyframes: -1 is white, -15132378 is #ff191926
    const ints = { modifier: 'multiply', keyframes: [{ ticks: 11867, value: -1 }, { ticks: 13670, value: -15132378 }] }
    const hex = { modifier: 'multiply', keyframes: [{ ticks: 11867, value: '#ffffff' }, { ticks: 13670, value: '#191926' }] }
    for (let t = 11867; t <= 13670; t += 17) {
      const color = sampleTrack(ints, t, 24000, 'color')
      expect(color).toEqual(sampleTrack(hex, t, 24000, 'color'))
      // a grey going from white to dark blue-grey: never a bright colour of its own
      expect(Math.max(...color) - Math.min(...color)).toBeLessThanOrEqual((0x26 - 0x19) / 255 + 1e-9)
      expect(color[2]).toBeGreaterThanOrEqual(color[0])
    }
    // whole 8-bit steps, truncated as Mth.lerpInt truncates: halfway from 255 to 25 is 140
    expect(sampleTrack(ints, (11867 + 13670) / 2, 24000, 'color')[0]).toBe(140 / 255)
  })

  test('the clouds fade through grey at dusk and dawn, never through other colours', () => {
    const day = { ...timeline, tracks: { ...timeline.tracks, 'minecraft:visual/cloud_color': { modifier: 'multiply', keyframes: [{ ticks: 133, value: -1 }, { ticks: 11867, value: -1 }, { ticks: 13670, value: -15132378 }, { ticks: 22330, value: -15132378 }] } } }
    let previous = computeEnvironment({ timeline: day, dimension, ticks: 11800 }).cloudColor
    for (let t = 11800; t < 24000 + 300; t += 10) {
      const cloud = computeEnvironment({ timeline: day, dimension, ticks: t % 24000 }).cloudColor
      expect(Math.max(...cloud) - Math.min(...cloud)).toBeLessThan(0.06)
      // and no jumps from one moment to the next
      for (let i = 0; i < 3; i++) expect(Math.abs(cloud[i] - previous[i])).toBeLessThan(0.03)
      previous = cloud
    }
  })

  test('a constant-ease track holds the earlier keyframe', () => {
    expect(sampleTrack({ ease: 'constant', keyframes: [{ ticks: 100, value: 1 }, { ticks: 200, value: 5 }] }, 150)).toBe(1)
  })

  test('multiply works on numbers and colours', () => {
    expect(applyModifier(0.5, 0.5, 'multiply')).toBe(0.25)
    expect(applyModifier('#8080ff', '#000000', 'multiply')).toEqual([0, 0, 0])
  })

  test('blending to gray at factor 1 gives the scaled greyscale', () => {
    const gray = blendToGray([1, 1, 1], 0.6, 1)
    expect(gray[0]).toBeCloseTo(0.6)
    expect(blendToGray([0.2, 0.4, 0.6], 0.6, 0)).toEqual([0.2, 0.4, 0.6])
  })
})

describe('computeEnvironment', () => {
  test('noon keeps the dimension colours and full sky light', () => {
    const env = computeEnvironment({ timeline, dimension, ticks: 6000 })
    expect(env.skyColor).toEqual(parseColor('#8080ff'))
    expect(env.skyLightFactor).toBe(1)
  })

  test('midnight is a black sky and dim sky light', () => {
    const env = computeEnvironment({ timeline, dimension, ticks: 18000 })
    expect(env.skyColor).toEqual([0, 0, 0])
    expect(env.skyLightFactor).toBe(0.25)
  })

  test('rain greys the sky and dims the light; thunder more so', () => {
    const clear = computeEnvironment({ timeline, dimension, ticks: 6000 })
    const rain = computeEnvironment({ timeline, dimension, ticks: 6000, rain: 1 })
    const thunder = computeEnvironment({ timeline, dimension, ticks: 6000, rain: 1, thunder: 1 })
    // lerp(0.3125, 1, 0.24) and lerp(0.52734375, 1, 0.24)
    expect(rain.skyLightFactor).toBeCloseTo(0.7625)
    expect(thunder.skyLightFactor).toBeCloseTo(0.59921875)
    expect(rain.skyColor[2]).toBeLessThan(clear.skyColor[2])
    expect(thunder.skyColor[2]).toBeLessThan(rain.skyColor[2])
    expect(rain.fogColor).toEqual([clear.fogColor[0] * 0.5, clear.fogColor[1] * 0.5, clear.fogColor[2] * 0.6])
  })

  test('without a timeline the dimension values stand', () => {
    expect(computeEnvironment({ dimension, ticks: 18000 }).skyLightFactor).toBe(1)
  })
})

describe('lightmapColor', () => {
  const day = computeEnvironment({ timeline, dimension, ticks: 6000 })
  const night = computeEnvironment({ timeline, dimension, ticks: 18000 })

  test('open sky at noon is full white', () => {
    expect(lightmapColor(0, 1, day)).toEqual([1, 1, 1])
  })

  test('no light at all leaves only the ambient colour, brightened by the gamma curve', () => {
    const dark = lightmapColor(0, 0, day)
    expect(dark[0]).toBeGreaterThan(0.03)
    expect(dark[0]).toBeLessThan(0.12)
  })

  test('night dims the open sky but not a torch-lit surface', () => {
    expect(lightmapColor(0, 1, night)[0]).toBeLessThan(0.6)
    expect(lightmapColor(14 / 15, 1, night)[0]).toBeGreaterThan(0.9)
  })

  test('block light is warm: red at least as strong as blue', () => {
    const lit = lightmapColor(0.5, 0, day)
    expect(lit[0]).toBeGreaterThan(lit[2])
  })
})

describe('light byte order', () => {
  const { swappedLightX, lightByteOrderSwapped } = require('../viewer/lib/world')

  test('the swap is its own inverse and stays within a row', () => {
    for (let x = 0; x < 16; x++) {
      expect(swappedLightX(swappedLightX(x))).toBe(x)
      expect(swappedLightX(x)).toBeGreaterThanOrEqual(0)
      expect(swappedLightX(x)).toBeLessThan(16)
    }
    expect(swappedLightX(12)).toBe(2)
  })

  test('detection answers for a current version and for one without parsed light', () => {
    expect(typeof lightByteOrderSwapped(require('prismarine-chunk')('1.21.4'))).toBe('boolean')
    expect(lightByteOrderSwapped(require('prismarine-chunk')('1.8'))).toBe(false)
  })
})
