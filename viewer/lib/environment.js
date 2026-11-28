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
function sampleTrack (track, ticks, period = 24000) {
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
  return lerpValue(progress, before.value, after.value)
}

// Combine a base value with a track's value by the track's modifier
function applyModifier (base, value, modifier) {
  if (value === undefined) return base
  if (modifier === 'multiply') {
    if (typeof base === 'number') return base * value
    const b = parseColor(base)
    const v = parseColor(value)
    return [b[0] * v[0], b[1] * v[1], b[2] * v[2]]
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

// The environment at a moment.
//   timeline: the day timeline JSON; dimension: the dimension type JSON
//   ticks: time of day (0..period); rain, thunder: 0..1 levels as the server reports them
function computeEnvironment ({ timeline, dimension, ticks, rain = 0, thunder = 0 }) {
  const attributes = dimension?.attributes ?? {}
  const tracks = timeline?.tracks ?? {}
  const period = timeline?.period_ticks ?? 24000
  const at = (name, base) => {
    const track = tracks[`minecraft:${name}`]
    return track ? applyModifier(base, sampleTrack(track, ticks, period), track.modifier) : base
  }
  let env = {
    skyColor: parseColor(at('visual/sky_color', attributes['minecraft:visual/sky_color'] ?? '#78a7ff')),
    fogColor: parseColor(at('visual/fog_color', attributes['minecraft:visual/fog_color'] ?? '#c0d8ff')),
    skyLightFactor: at('visual/sky_light_factor', 1),
    skyLightColor: parseColor(at('visual/sky_light_color', '#ffffff')),
    ambientColor: parseColor(attributes['minecraft:visual/ambient_light_color'] ?? '#0a0a0a'),
    // degrees, as the game's tracks give them
    sunAngle: at('visual/sun_angle', 0),
    moonAngle: at('visual/moon_angle', 180),
    starAngle: at('visual/star_angle', 0),
    starBrightness: at('visual/star_brightness', 0),
    cloudColor: parseColor(at('visual/cloud_color', attributes['minecraft:visual/cloud_color'] ?? '#ccffffff')),
    cloudHeight: attributes['minecraft:visual/cloud_height'] ?? 192.33,
    rain,
    thunder
  }
  // The game applies rain at (rain level - thunder level) and thunder at the thunder level
  env = applyWeather(env, WEATHER.rain, Math.max(0, rain - thunder))
  env = applyWeather(env, WEATHER.thunder, thunder)
  return env
}

// The default of the visual/block_light_tint attribute (#ffd88c)
const BLOCK_LIGHT_TINT = [1, 0xd8 / 255, 0x8c / 255]

// lightmap.fsh: the colour a surface with the given block and sky light (0..1) is multiplied by
function lightmapColor (blockLevel, skyLevel, env, { blockFactor = 1.4, brightness = 0.5, blockLightTint = BLOCK_LIGHT_TINT } = {}) {
  const curve = (level) => level / (4 - 3 * level)
  const blockBrightness = curve(blockLevel) * blockFactor
  const skyBrightness = curve(skyLevel) * env.skyLightFactor
  const parabolic = (2 * blockLevel - 1) * (2 * blockLevel - 1)
  const color = [0, 1, 2].map((i) => {
    const blockColor = lerp(0.9 * parabolic, blockLightTint[i], 1)
    return Math.min(1, Math.max(0, env.ambientColor[i] + env.skyLightColor[i] * skyBrightness + blockColor * blockBrightness))
  })
  const max = Math.max(color[0], color[1], color[2])
  if (max <= 0) return color
  const inverted = 1 - max
  const scaled = 1 - inverted * inverted * inverted * inverted
  return color.map((c) => lerp(brightness, c, c * (scaled / max)))
}

// The same lightmap as GLSL, for the world material: vec3 mcLightmap(vec2 light)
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
const DAYLIGHT = { skyColor: parseColor('#78a7ff'), fogColor: parseColor('#c0d8ff'), skyLightFactor: 1, skyLightColor: [1, 1, 1], ambientColor: parseColor('#0a0a0a'), sunAngle: 0, moonAngle: 180, starAngle: 0, starBrightness: 0, cloudColor: [1, 1, 1], cloudHeight: 192.33, rain: 0, thunder: 0 }

module.exports = { cubicBezier, moonPhaseAt, parseColor, sampleTrack, applyModifier, blendToGray, computeEnvironment, lightmapColor, LIGHTMAP_GLSL, DAYLIGHT, BLOCK_LIGHT_TINT }
