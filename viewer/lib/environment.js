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

// The value of a keyframed track at a time of day. Keyframes wrap around the period; between two
// keyframes the value is interpolated linearly ('constant' ease holds the earlier one).
function sampleTrack (track, ticks, period = 24000) {
  const frames = [...track.keyframes].sort((a, b) => a.ticks - b.ticks)
  if (frames.length === 0) return undefined
  if (frames.length === 1) return frames[0].value
  const time = ((ticks % period) + period) % period
  let next = frames.findIndex((frame) => frame.ticks > time)
  if (next === -1) next = 0
  const after = frames[next]
  const before = frames[(next - 1 + frames.length) % frames.length]
  if (track.ease === 'constant') return before.value
  const span = (after.ticks - before.ticks + period) % period
  if (span === 0) return before.value
  const passed = (time - before.ticks + period) % period
  return lerpValue(passed / span, before.value, after.value)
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
  rain: { skyGray: [0.6, 0.75], fogMultiply: [0.5, 0.5, 0.6], skyLightFactor: [0.24, 0.3125], skyLightColorAlpha: 0.3125 },
  thunder: { skyGray: [0.24, 0.94], fogMultiply: [0.25, 0.25, 0.3], skyLightFactor: [0.24, 0.52734375], skyLightColorAlpha: 0.52734375 }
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
    skyLightColor: mix(env.skyLightColor, mix3(weather.skyLightColorAlpha, env.skyLightColor, NIGHT_SKY_LIGHT_COLOR))
  }
}

function mix3 (t, a, b) {
  return [lerp(t, a[0], b[0]), lerp(t, a[1], b[1]), lerp(t, a[2], b[2])]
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
    sunAngle: at('visual/sun_angle', 0),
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
const DAYLIGHT = { skyColor: parseColor('#78a7ff'), fogColor: parseColor('#c0d8ff'), skyLightFactor: 1, skyLightColor: [1, 1, 1], ambientColor: parseColor('#0a0a0a'), sunAngle: 0, rain: 0, thunder: 0 }

module.exports = { parseColor, sampleTrack, applyModifier, blendToGray, computeEnvironment, lightmapColor, LIGHTMAP_GLSL, DAYLIGHT, BLOCK_LIGHT_TINT }
