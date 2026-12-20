// Day/night and weather, computed the way the game does it (Minecraft 1.21.11+/26.x "environment
// attributes"): a dimension gives base values (sky colour, fog colour, ambient light), a timeline
// modifies them over the day through keyframed tracks, and rain and thunder modify the result.
//
// The timeline and dimension type are the game's own data files (data/minecraft/timeline/day.json,
// data/minecraft/dimension_type/overworld.json); they are not shipped here - pass them in. The weather
// modifiers and the lightmap are the game's code (WeatherAttributes, lightmap.fsh), reimplemented.

// A colour as [r, g, b] in 0..1 from '#rrggbb', '#aarrggbb' or a signed ARGB integer
function parseColor (value) {
  if (Array.isArray(value)) return value
  let argb
  if (typeof value === 'string') {
    const hex = value.replace('#', '')
    argb = parseInt(hex.length > 6 ? hex.slice(-6) : hex, 16)
  } else {
    argb = value & 0xffffff
  }
  return [((argb >> 16) & 255) / 255, ((argb >> 8) & 255) / 255, (argb & 255) / 255]
}

// A colour with its alpha as [r, g, b, a] in 0..1 from '#aarrggbb' ('#rrggbb' is opaque)
function parseArgb (value) {
  if (Array.isArray(value)) return value.length > 3 ? value : [...value, 1]
  const rgb = parseColor(value)
  let alpha = 1
  if (typeof value === 'string') {
    const hex = value.replace('#', '')
    if (hex.length > 6) alpha = parseInt(hex.slice(0, hex.length - 6), 16) / 255
  } else {
    alpha = ((value >>> 24) & 255) / 255
  }
  return [rgb[0], rgb[1], rgb[2], alpha]
}

function lerp (t, a, b) {
  return a + (b - a) * t
}

function lerpValue (t, a, b) {
  if (typeof a === 'number' && typeof b === 'number') return lerp(t, a, b)
  if (typeof a === 'boolean') return a
  const ca = parseColor(a)
  const cb = parseColor(b)
  return [lerp(t, ca[0], cb[0]), lerp(t, ca[1], cb[1]), lerp(t, ca[2], cb[2])]
}

// A CSS-style cubic bezier easing through (0,0), (x1,y1), (x2,y2), (1,1): the progress y at time x
function cubicBezier ([x1, y1, x2, y2], x) {
  const at = (a, b, t) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t
  let low = 0
  let high = 1
  for (let i = 0; i < 24; i++) {
    const mid = (low + high) / 2
    if (at(x1, x2, mid) < x) low = mid
    else high = mid
  }
  return at(y1, y2, (low + high) / 2)
}

// The value of a keyframed track at a time of day. Keyframes wrap around the period; between two
// keyframes the value is interpolated, linearly unless the track names an ease ('constant' holds the
// earlier one, { cubic_bezier } bends the progress). Two keyframes at the same tick are a jump: the
// later one is the value from that tick on (the sun's angle goes 360 -> 0 at noon).
// `kind: 'color'` is a colour attribute (AttributeTypes.RGB_COLOR / ARGB_COLOR): it is interpolated
// channel by channel (LerpFunction.ofColor, ARGB.srgbLerp) whether its keyframes are '#rrggbb' strings
// or signed ARGB integers (visual/cloud_color's are -1 and -15132378: lerped as numbers, the integers
// between them are any colour at all, and the clouds flashed through them at dusk and dawn).
function sampleTrack (track, ticks, period = 24000, kind) {
  const frames = track.keyframes
  if (frames.length === 0) return undefined
  if (frames.length === 1) return frames[0].value
  const time = ((ticks % period) + period) % period
  let before = null
  let after = null
  for (const frame of frames) {
    if (frame.ticks <= time && (before === null || frame.ticks >= before.ticks)) before = frame
    if (frame.ticks > time && (after === null || frame.ticks < after.ticks)) after = frame
  }
  // wrap: before the first keyframe the last one still holds; after the last, the first comes next
  if (before === null) before = frames.reduce((a, f) => (f.ticks >= a.ticks ? f : a))
  if (after === null) after = frames.reduce((a, f) => (f.ticks < a.ticks ? f : a))
  if (track.ease === 'constant' || (typeof before.value === 'string' && !before.value.startsWith('#'))) return before.value
  const span = ((after.ticks - before.ticks + period) % period) || period
  const passed = (time - before.ticks + period) % period
  let progress = passed / span
  if (track.ease && track.ease.cubic_bezier) progress = cubicBezier(track.ease.cubic_bezier, progress)
  if (kind === 'color') return lerpColor8(progress, parseColor(before.value), parseColor(after.value))
  return lerpValue(progress, before.value, after.value)
}

// Combine a base value with a track's value by the track's modifier
function applyModifier (base, value, modifier) {
  if (value === undefined) return base
  if (modifier === 'multiply') {
    if (typeof base === 'number') return base * value
    // (ARGB.multiply: of the 8-bit values, the product truncated)
    const b = parseColor(base).map((c) => Math.round(c * 255))
    const v = parseColor(value).map((c) => Math.round(c * 255))
    return [0, 1, 2].map((i) => Math.floor(b[i] * v[i] / 255) / 255)
  }
  if (modifier === 'maximum') return Math.max(base, value)
  if (modifier === 'minimum') return Math.min(base, value)
  if (modifier === 'add') return base + value
  return value // 'override', and tracks with no modifier
}

// ARGB.greyscale, then scaled, then blended in: ColorModifier.BLEND_TO_GRAY
function blendToGray (color, brightness, factor) {
  const gray = (color[0] * 0.3 + color[1] * 0.59 + color[2] * 0.11) * brightness
  return [lerp(factor, color[0], gray), lerp(factor, color[1], gray), lerp(factor, color[2], gray)]
}

// What full rain and full thunder do to each attribute (WeatherAttributes.RAIN / THUNDER)
const NIGHT_SKY_LIGHT_COLOR = [0x7a / 255, 0x7a / 255, 1]
const WEATHER = {
  rain: { skyGray: [0.6, 0.75], cloudGray: [0.24, 0.5], fogMultiply: [0.5, 0.5, 0.6], skyLightFactor: [0.24, 0.3125], skyLightColorAlpha: 0.3125 },
  thunder: { skyGray: [0.24, 0.94], cloudGray: [0.095, 0.94], fogMultiply: [0.25, 0.25, 0.3], skyLightFactor: [0.24, 0.52734375], skyLightColorAlpha: 0.52734375 }
}

function applyWeather (env, weather, level) {
  if (level <= 0) return env
  const mix = (a, b) => [lerp(level, a[0], b[0]), lerp(level, a[1], b[1]), lerp(level, a[2], b[2])]
  const fog = weather.fogMultiply
  return {
    ...env,
    skyColor: mix(env.skyColor, blendToGray(env.skyColor, weather.skyGray[0], weather.skyGray[1])),
    fogColor: mix(env.fogColor, [env.fogColor[0] * fog[0], env.fogColor[1] * fog[1], env.fogColor[2] * fog[2]]),
    // FloatModifier.ALPHA_BLEND: lerp(alpha, base, value)
    skyLightFactor: lerp(level, env.skyLightFactor, lerp(weather.skyLightFactor[1], env.skyLightFactor, weather.skyLightFactor[0])),
    // ColorModifier.ALPHA_BLEND towards the night sky-light colour
    skyLightColor: mix(env.skyLightColor, mix3(weather.skyLightColorAlpha, env.skyLightColor, NIGHT_SKY_LIGHT_COLOR)),
    cloudColor: mix(env.cloudColor, blendToGray(env.cloudColor, weather.cloudGray[0], weather.cloudGray[1])),
    // stars are overridden to 0 in rain
    starBrightness: lerp(level, env.starBrightness, 0)
  }
}

function mix3 (t, a, b) {
  return [lerp(t, a[0], b[0]), lerp(t, a[1], b[1]), lerp(t, a[2], b[2])]
}

// The moon's phase at a world time: a name such as 'full_moon', from the moon timeline
// (data/minecraft/timeline/moon.json, its visual/moon_phase track over eight days)
function moonPhaseAt (moonTimeline, worldTicks) {
  const track = moonTimeline?.tracks?.['minecraft:visual/moon_phase']
  if (!track) return 'full_moon'
  return sampleTrack({ ...track, ease: 'constant' }, worldTicks, moonTimeline.period_ticks ?? 192000)
}

// The sunrise/sunset colour track at a time: keyframes are '#aarrggbb', interpolated with their alpha
function sunriseColorAt (track, ticks, period) {
  if (!track) return [0, 0, 0, 0]
  const frames = track.keyframes.map((frame) => ({ ticks: frame.ticks, value: parseArgb(frame.value) }))
  const rgb = sampleTrack({ ...track, keyframes: frames.map((frame) => ({ ticks: frame.ticks, value: frame.value.slice(0, 3) })) }, ticks, period)
  const alpha = sampleTrack({ ...track, keyframes: frames.map((frame) => ({ ticks: frame.ticks, value: frame.value[3] })) }, ticks, period)
  return [rgb[0], rgb[1], rgb[2], alpha]
}

// The environment at a moment.
//   timeline: the day timeline JSON; dimension: the dimension type JSON
//   ticks: time of day (0..period); rain, thunder: 0..1 levels as the server reports them
//   biome: the colours of the biome the camera is in (biomes.js, biomeColors), when known
function computeEnvironment ({ timeline, dimension, ticks, rain = 0, thunder = 0, biome }) {
  // a biome's own attributes come over the dimension's and under the timeline's and the weather's
  const attributes = { ...(dimension?.attributes ?? {}) }
  if (biome?.skyColor) attributes['minecraft:visual/sky_color'] = biome.skyColor
  if (biome?.fogColor) attributes['minecraft:visual/fog_color'] = biome.fogColor
  // (the day's timeline is the overworld's alone: the nether and the end have only the universal timeline,
  // which changes nothing seen: tags/timeline/in_nether.json, in_end.json)
  const tracks = dayTimelineIn(dimension) ? timeline?.tracks ?? {} : {}
  // The attributes' own defaults where neither the dimension nor the biome sets them (EnvironmentAttributes:
  // black sky and fog, clear clouds); without a dimension at all, the overworld's
  const cloudDefault = dimension ? '#00000000' : '#ccffffff'
  const skyDefault = dimension ? '#000000' : '#78a7ff'
  const fogDefault = dimension ? '#000000' : '#c0d8ff'
  const period = timeline?.period_ticks ?? 24000
  const at = (name, base, kind) => {
    const track = tracks[`minecraft:${name}`]
    return track ? applyModifier(base, sampleTrack(track, ticks, period, kind), track.modifier) : base
  }
  let env = {
    skyColor: parseColor(at('visual/sky_color', attributes['minecraft:visual/sky_color'] ?? skyDefault, 'color')),
    fogColor: parseColor(at('visual/fog_color', attributes['minecraft:visual/fog_color'] ?? fogDefault, 'color')),
    skyLightFactor: at('visual/sky_light_factor', attributes['minecraft:visual/sky_light_factor'] ?? 1),
    // (how bright the sky's light counts for the world, 0 to 15: Level.skyDarken is 15 less it)
    skyLightLevel: at('gameplay/sky_light_level', attributes['minecraft:gameplay/sky_light_level'] ?? 15),
    skyLightColor: parseColor(at('visual/sky_light_color', attributes['minecraft:visual/sky_light_color'] ?? '#ffffff', 'color')),
    blockLightTint: parseColor(attributes['minecraft:visual/block_light_tint'] ?? '#ffd88c'),
    // AtmosphericFogEnvironment's distances (the nether's fog is near), in blocks
    fogStart: attributes['minecraft:visual/fog_start_distance'] ?? 0,
    fogEnd: attributes['minecraft:visual/fog_end_distance'] ?? 1024,
    skyFogEnd: attributes['minecraft:visual/sky_fog_end_distance'] ?? 512,
    // the dimension type's: what sky it has ('overworld', 'none' or 'end'), its faces' shades (models.js
    // CARDINAL) and the lights entities are lit by (shading.js)
    skybox: dimension?.skybox ?? 'overworld',
    cardinalLight: dimension?.cardinal_light ?? 'default',
    ambientColor: parseColor(attributes['minecraft:visual/ambient_light_color'] ?? '#0a0a0a'),
    // degrees, as the game's tracks give them
    sunAngle: at('visual/sun_angle', 0),
    moonAngle: at('visual/moon_angle', 180),
    starAngle: at('visual/star_angle', 0),
    starBrightness: at('visual/star_brightness', 0),
    cloudColor: parseColor(at('visual/cloud_color', attributes['minecraft:visual/cloud_color'] ?? cloudDefault, 'color')),
    // the layer's alpha: the dimension's (#cc...: 0.8), which the timeline's opaque multiply keeps; none
    // where the dimension gives no colour (the attribute's default is clear: no clouds in the nether)
    cloudAlpha: parseArgb(attributes['minecraft:visual/cloud_color'] ?? cloudDefault)[3],
    cloudHeight: attributes['minecraft:visual/cloud_height'] ?? 192.33,
    // [r, g, b, a]: the glow towards the sun at sunrise and sunset; alpha 0 the rest of the day
    // the fog of the water the camera may be in: the biome's, or the attribute's default
    waterFogColor: biome?.waterFogColor ?? WATER_FOG_COLOR,
    waterFogEnd: 96 * (biome?.waterFogEndScale ?? 1),
    sunriseColor: sunriseColorAt(tracks['minecraft:visual/sunrise_sunset_color'], ticks, period),
    rain,
    thunder
  }
  // The game applies rain at (rain level - thunder level) and thunder at the thunder level
  env = applyWeather(env, WEATHER.rain, Math.max(0, rain - thunder))
  env = applyWeather(env, WEATHER.thunder, thunder)
  return env
}

// Whether the day's timeline applies in a dimension (its `timelines` tag is the overworld's)
function dayTimelineIn (dimension) {
  return (dimension?.timelines ?? '#minecraft:in_overworld') === '#minecraft:in_overworld'
}

// ARGB.srgbLerp: colours are blended as their 8-bit values (Mth.lerpInt truncates)
function lerpColor8 (t, a, b) {
  return [
    Math.floor(lerp(t, Math.round(a[0] * 255), Math.round(b[0] * 255))) / 255,
    Math.floor(lerp(t, Math.round(a[1] * 255), Math.round(b[1] * 255))) / 255,
    Math.floor(lerp(t, Math.round(a[2] * 255), Math.round(b[2] * 255))) / 255
  ]
}

// LavaFogEnvironment's and PowderedSnowFogEnvironment's colours
const LAVA_FOG_COLOR = [0x99 / 255, 0x1a / 255, 0]
const POWDER_SNOW_FOG_COLOR = [0x9f / 255, 0xba / 255, 0xcc / 255]

// The default of the visual/water_fog_color attribute (#050533); biomes that set their own are not known here
const WATER_FOG_COLOR = parseColor('#050533')

// The fog of a frame, as net.minecraft.client.renderer.fog.FogRenderer.setupFog computes it with
// AtmosphericFogEnvironment (in air) or WaterFogEnvironment (the camera in water):
//   env: from computeEnvironment(); renderDistance: in chunks
//   forward: the camera's unit forward vector [x, y, z] (the fog takes the sunrise colour towards the sun)
//   inWater: the camera is in water; waterVision: 0..1, how far the eyes have adapted (LocalPlayer.getWaterVision)
//   rainFog: 0..1, the rain level scaled by how much sky the camera has above it (AtmosphericFogEnvironment.updateRainFogState)
//   cameraY, minY, flat: for the darkening of the fog near the bottom of the world
// Returns { color, environmentalStart, environmentalEnd, renderDistanceStart, renderDistanceEnd, skyEnd }.
//   effects: what the camera's player is under (cameraEffects): blindness and darkness draw the fog in and
//   darken it, and hide the sky; night vision brightens it
//   inFluid: 'lava' or 'powder_snow' when the camera is in either (Lava- and PowderedSnowFogEnvironment), which
//   come before everything else; spectator: the camera is a spectator's, who sees further in them
function computeFog (env, { renderDistance = 6, forward = [0, 0, -1], inWater = false, waterVision = 1, rainFog = 0, cameraY = 64, minY = -64, flat = false, effects = {}, inFluid, spectator = false } = {}) {
  const blocks = renderDistance * 16
  const fog = {}
  let color
  if (inFluid === 'lava' || inFluid === 'powder_snow') {
    color = inFluid === 'lava' ? LAVA_FOG_COLOR : POWDER_SNOW_FOG_COLOR
    if (spectator) {
      fog.environmentalStart = -8
      fog.environmentalEnd = blocks * 0.5
    } else if (inFluid === 'lava' && effects.fireResistance) {
      fog.environmentalStart = 0
      fog.environmentalEnd = 5
    } else if (inFluid === 'lava') {
      fog.environmentalStart = 0.25
      fog.environmentalEnd = 1
    } else {
      fog.environmentalStart = 0
      fog.environmentalEnd = 2
    }
    fog.skyEnd = fog.environmentalEnd
    // (their colour is neither darkened nor brightened by the eyes' adaptation; night vision still brightens it)
    const brighten = effects.nightVision > 0 && !effects.darkness ? effects.nightVision : 0
    if (brighten > 0) {
      const m = Math.max(color[0], color[1], color[2])
      fog.color = [lerp(brighten, color[0], color[0] / m), lerp(brighten, color[1], color[1] / m), lerp(brighten, color[2], color[2] / m)]
    } else {
      fog.color = color
    }
    // (LevelRenderer.addSkyPass: no sky in either)
    fog.skyHidden = true
    const span = Math.min(64, Math.max(4, blocks / 10))
    fog.renderDistanceStart = blocks - span
    fog.renderDistanceEnd = blocks
    return fog
  }
  if (inWater) {
    color = env.waterFogColor ?? WATER_FOG_COLOR
    fog.environmentalStart = -8
    fog.environmentalEnd = (env.waterFogEnd ?? 96) * Math.max(0.25, waterVision)
    fog.skyEnd = fog.environmentalEnd
  } else {
    color = env.fogColor
    const sunrise = env.sunriseColor
    if (renderDistance >= 4 && sunrise && sunrise[3] > 0) {
      const sunX = Math.sin(env.sunAngle * Math.PI / 180) > 0 ? -1 : 1
      const towardsSun = forward[0] * sunX
      if (towardsSun > 0) color = lerpColor8(towardsSun * sunrise[3], color, sunrise)
    }
    // applyWeatherDarken: the sky colour that the fog is mixed with is darkened by the weather once more
    const rainScale = 1 - (env.rain ?? 0) * 0.5
    const rainBlue = 1 - (env.rain ?? 0) * 0.4
    const thunderScale = 1 - (env.thunder ?? 0) * 0.5
    const rt = rainScale * thunderScale
    const sky = [env.skyColor[0] * rt, env.skyColor[1] * rt, env.skyColor[2] * rainBlue * thunderScale]
    const skyFogEnd = Math.min((env.skyFogEnd ?? 512) / 16, renderDistance)
    const mix = 1 - Math.pow(lerp(Math.min(1, Math.max(0, skyFogEnd / 32)), 0.25, 1), 0.25)
    color = lerpColor8(mix, color, sky)
    const end = env.fogEnd ?? 1024
    fog.environmentalStart = (env.fogStart ?? 0) - 160 * rainFog
    fog.environmentalEnd = Math.max(Math.min(96, end), end - 256 * rainFog)
    fog.skyEnd = Math.min(blocks, env.skyFogEnd ?? 512)
  }
  // FogRenderer.computeFogColor: towards the bottom of the world the fog goes dark (not on a superflat
  // world, whose onset range is one block)
  const onset = flat ? 1 : 32
  let darkness = Math.min(1, Math.max(0, (onset + minY - cameraY) / onset))
  // (the first effect that darkens: BlindnessFogEnvironment, then DarknessFogEnvironment)
  const { blindness, darkness: darknessEffect } = effects
  if (blindness) darkness = !blindness.infinite && blindness.duration <= 19 ? Math.max(blindness.duration / 20, darkness) : 1
  else if (darknessEffect) darkness = Math.max(darknessEffect.blend ?? 1, darkness)
  if (darkness > 0) {
    const brightness = (1 - darkness) * (1 - darkness)
    color = [color[0] * brightness, color[1] * brightness, color[2] * brightness]
  }
  // brightened towards its brightest channel: as the eyes have adapted under water, else by night vision
  const brighten = inWater ? waterVision : (effects.nightVision > 0 && !darknessEffect ? effects.nightVision : 0)
  if (brighten > 0 && color[0] !== 0 && color[1] !== 0 && color[2] !== 0) {
    const scale = 1 / Math.max(color[0], color[1], color[2])
    color = [lerp(brighten, color[0], color[0] * scale), lerp(brighten, color[1], color[1] * scale), lerp(brighten, color[2], color[2] * scale)]
  }
  fog.color = color
  // The distances: blindness's or darkness's, before the water's or the air's (FogRenderer.FOG_ENVIRONMENTS)
  if (blindness) {
    const distance = blindness.infinite ? 5 : lerp(Math.min(1, blindness.duration / 20), blocks, 5)
    fog.environmentalStart = distance * 0.25
    fog.environmentalEnd = distance
    fog.skyEnd = distance * 0.8
  } else if (darknessEffect) {
    const distance = lerp(darknessEffect.blend ?? 1, blocks, 15)
    fog.environmentalStart = distance * 0.75
    fog.environmentalEnd = distance
    fog.skyEnd = distance
  }
  // Camera.extractRenderState: blindness and darkness hide the sky (LevelRenderer.addSkyPass)
  fog.skyHidden = !!(blindness || darknessEffect)
  const span = Math.min(64, Math.max(4, blocks / 10))
  fog.renderDistanceStart = blocks - span
  fog.renderDistanceEnd = blocks
  return fog
}

// How much of the fog colour the sky shows at an elevation (radians above the horizon), 0..1. SkyRenderer
// draws the sky as a disc 16 blocks overhead, 512 across, in the sky colour, fogged over its distance up
// to FogData.skyEnd; the distance is taken at the disc's centre and rim and interpolated between
// (sky.vsh), so it grows linearly with the distance from the centre. Below the disc is the fog colour.
function skyFogAt (elevation, skyEnd) {
  if (elevation <= 0) return 1
  const fromCentre = 16 / Math.tan(elevation)
  if (fromCentre >= 512) return 1
  const distance = 16 + (Math.hypot(512, 16) - 16) * fromCentre / 512
  return Math.min(1, Math.max(0, distance / skyEnd))
}

// The default of the visual/block_light_tint attribute (#ffd88c)
const BLOCK_LIGHT_TINT = [1, 0xd8 / 255, 0x8c / 255]
// The default of the visual/night_vision_color attribute (#999999)
const NIGHT_VISION_COLOR = [0.6, 0.6, 0.6]

// LightmapRenderStateExtractor.calculateDarknessScale: the darkness effect's pulse, by the camera player's age
// in ticks (`ticks`) and the effect's blend (Darkness Effects at 100%)
function darknessScale ({ blend = 1, ticks = 0 }) {
  return Math.max(0, Math.cos(ticks * Math.PI * 0.025) * 0.45 * blend)
}

// What the camera player's effects do to the lightmap, as fields of the environment: `effects` as
// Viewer.setEnvironment takes them ({ nightVision, blindness, darkness: { duration, infinite } }), `ticks`
// the player's age for the darkness's pulse
function effectsLight (effects = {}, ticks = 0) {
  const light = {}
  if (effects.nightVision) light.nightVision = nightVisionScale(effects.nightVision)
  // (MobEffectInstance.getBlendFactor: the darkness fades in and out over a second or so)
  if (effects.darkness) light.darkness = { blend: effects.darkness.infinite ? 1 : Math.min(1, effects.darkness.duration / 22), ticks }
  return light
}

// GameRenderer.getNightVisionScale: whole, flickering in its last ten seconds
function nightVisionScale ({ duration, infinite }) {
  return infinite || duration > 200 ? 1 : 0.7 + Math.sin(duration * Math.PI * 0.2) * 0.3
}

// lightmap.fsh: the colour a surface with the given block and sky light (0..1) is multiplied by
//   env.nightVision: the night vision in the lightmap (LightmapRenderStateExtractor: the effect's scale, or
//   under water with conduit power the eyes' adaptation); env.darkness: the darkness effect's blend and the
//   moment of its pulse (darknessLight)
function lightmapColor (blockLevel, skyLevel, env, { blockFactor = 1.4, brightness = 0.5 - (env.darkness?.blend ?? 0), blockLightTint = env.blockLightTint ?? BLOCK_LIGHT_TINT } = {}) {
  if (brightness < 0) brightness = 0
  const blockBrightness = (blockLevel / (4 - 3 * blockLevel)) * blockFactor
  const skyBrightness = (skyLevel / (4 - 3 * skyLevel)) * env.skyLightFactor
  const parabolic = (2 * blockLevel - 1) * (2 * blockLevel - 1)
  const pMix = 0.9 * parabolic
  const nightVision = env.nightVision ?? 0
  const nvColor = env.nightVisionColor ?? NIGHT_VISION_COLOR
  const amb = env.ambientColor
  const skyCol = env.skyLightColor
  const darkness = env.darkness ? darknessScale(env.darkness) : 0
  const c0 = Math.min(1, Math.max(0, Math.max(amb[0], nvColor[0] * nightVision) + skyCol[0] * skyBrightness + lerp(pMix, blockLightTint[0], 1) * blockBrightness - darkness))
  const c1 = Math.min(1, Math.max(0, Math.max(amb[1], nvColor[1] * nightVision) + skyCol[1] * skyBrightness + lerp(pMix, blockLightTint[1], 1) * blockBrightness - darkness))
  const c2 = Math.min(1, Math.max(0, Math.max(amb[2], nvColor[2] * nightVision) + skyCol[2] * skyBrightness + lerp(pMix, blockLightTint[2], 1) * blockBrightness - darkness))
  const max = Math.max(c0, c1, c2)
  if (max <= 0) return [c0, c1, c2]
  const inverted = 1 - max
  const scaled = (1 - inverted * inverted * inverted * inverted) / max
  return [
    lerp(brightness, c0, c0 * scaled),
    lerp(brightness, c1, c1 * scaled),
    lerp(brightness, c2, c2 * scaled)
  ]
}

// The lightmap as the game keeps it: a 16x16 texture, one texel per pair of light levels (block light
// across, sky light down), rendered by lightmap.fsh whenever its inputs change and sampled by terrain
// with linear filtering (sample_lightmap.glsl). Returns 16 * 16 * 4 bytes, RGBA.
function lightmapPixels (env, options) {
  const pixels = new Uint8Array(16 * 16 * 4)
  for (let sky = 0; sky < 16; sky++) {
    for (let block = 0; block < 16; block++) {
      const color = lightmapColor(block / 15, sky / 15, env, options)
      const at = (sky * 16 + block) * 4
      pixels[at] = Math.round(color[0] * 255)
      pixels[at + 1] = Math.round(color[1] * 255)
      pixels[at + 2] = Math.round(color[2] * 255)
      pixels[at + 3] = 255
    }
  }
  return pixels
}

// The same lightmap as GLSL, for a material that wants it per pixel: vec3 mcLightmap(vec2 light)
const LIGHTMAP_GLSL = `
uniform float mcSkyFactor;
uniform float mcBlockFactor;
uniform float mcBrightness;
uniform vec3 mcSkyLightColor;
uniform vec3 mcAmbientColor;
uniform vec3 mcBlockLightTint;
float mcCurve(float level) { return level / (4.0 - 3.0 * level); }
vec3 mcLightmap(vec2 light) {
  float parabolic = (2.0 * light.x - 1.0) * (2.0 * light.x - 1.0);
  vec3 color = mcAmbientColor;
  color += mcSkyLightColor * (mcCurve(light.y) * mcSkyFactor);
  color += mix(mcBlockLightTint, vec3(1.0), 0.9 * parabolic) * (mcCurve(light.x) * mcBlockFactor);
  color = clamp(color, 0.0, 1.0);
  float maxComponent = max(max(color.x, color.y), color.z);
  float inverted = 1.0 - maxComponent;
  float scaled = 1.0 - inverted * inverted * inverted * inverted;
  vec3 notGamma = maxComponent > 0.0 ? color * (scaled / maxComponent) : color;
  return mix(color, notGamma, mcBrightness);
}
`

// What the scene looked like before this module existed: constant daylight
const DAYLIGHT = { skyColor: parseColor('#78a7ff'), fogColor: parseColor('#c0d8ff'), skyLightFactor: 1, skyLightColor: [1, 1, 1], ambientColor: parseColor('#0a0a0a'), sunAngle: 0, moonAngle: 180, starAngle: 0, starBrightness: 0, cloudColor: [1, 1, 1], cloudAlpha: 0.8, cloudHeight: 192.33, sunriseColor: [0, 0, 0, 0], rain: 0, thunder: 0 }

module.exports = { cubicBezier, moonPhaseAt, parseColor, parseArgb, computeFog, skyFogAt, sampleTrack, applyModifier, blendToGray, computeEnvironment, lightmapColor, lightmapPixels, LIGHTMAP_GLSL, DAYLIGHT, BLOCK_LIGHT_TINT, nightVisionScale, darknessScale, effectsLight }
