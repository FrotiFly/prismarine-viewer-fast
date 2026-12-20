// The smaller pictures a texture is drawn from far off, as the game makes them (Minecraft 26.1.2,
// net.minecraft.client.renderer.texture.MipmapGenerator.generateMipLevels): each level half the size of the
// one before, each of its pixels the mean of four, in linear light (ARGB.meanLinear), or for a texture whose
// strategy is dark_cutout (leaves) the mean of those that are not clear (darkenedAlphaBlend); and a cut-out
// texture's alpha scaled on each level so that as much of it passes the alpha test as on the first
// (scaleAlphaToCoverage), so that it neither thins out nor thickens far off.
//
// Pictures are { width, height, data: RGBA bytes, rows from the top }.

// ARGB's tables: sRGB to linear in 1024 steps, and back
const SRGB_TO_LINEAR = new Uint16Array(256)
const LINEAR_TO_SRGB = new Uint8Array(1024)
for (let i = 0; i < 256; i++) {
  const x = Math.fround(i / 255)
  const linear = x >= Math.fround(0.04045) ? Math.fround(Math.pow((x + 0.055) / 1.055, 2.4)) : Math.fround(x / Math.fround(12.92))
  SRGB_TO_LINEAR[i] = Math.round(Math.fround(linear * 1023))
}
for (let i = 0; i < 1024; i++) {
  const x = Math.fround(i / 1023)
  const srgb = x >= Math.fround(0.0031308) ? Math.fround(1.055 * Math.pow(x, 0.4166666666666667) - 0.055) : Math.fround(Math.fround(12.92) * x)
  LINEAR_TO_SRGB[i] = Math.round(Math.fround(srgb * 255)) & 0xff
}

const alphaAt = (picture, x, y) => picture.data[(y * picture.width + x) * 4 + 3] / 255
const clamp01 = (value) => Math.min(1, Math.max(0, value))

// MipmapGenerator.alphaTestCoverage: how much of the picture passes an alpha test at `ref`, its alpha scaled,
// over four by four samples between each four neighbouring pixels
function alphaTestCoverage (picture, ref, scale) {
  const { width, height } = picture
  let coverage = 0
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const a00 = clamp01(alphaAt(picture, x, y) * scale)
      const a10 = clamp01(alphaAt(picture, x + 1, y) * scale)
      const a01 = clamp01(alphaAt(picture, x, y + 1) * scale)
      const a11 = clamp01(alphaAt(picture, x + 1, y + 1) * scale)
      let texel = 0
      for (let sy = 0; sy < 4; sy++) {
        const fy = (sy + 0.5) / 4
        for (let sx = 0; sx < 4; sx++) {
          const fx = (sx + 0.5) / 4
          const alpha = a00 * (1 - fx) * (1 - fy) + a10 * fx * (1 - fy) + a01 * (1 - fx) * fy + a11 * fx * fy
          if (alpha > ref) texel++
        }
      }
      coverage += texel / 16
    }
  }
  return coverage / ((width - 1) * (height - 1))
}

// MipmapGenerator.scaleAlphaToCoverage: the scale of alpha (found in five halvings between 0 and 4) that
// comes nearest the coverage wanted, applied with the texture's bias and a fortieth more
function scaleAlphaToCoverage (picture, desired, ref, bias) {
  let low = 0
  let high = 4
  let scale = 1
  let best = 1
  let bestError = Infinity
  for (let i = 0; i < 5; i++) {
    const coverage = alphaTestCoverage(picture, ref, scale)
    const error = Math.abs(coverage - desired)
    if (error < bestError) {
      bestError = error
      best = scale
    }
    if (coverage < desired) low = scale
    else if (coverage > desired) high = scale
    else break
    scale = (low + high) * 0.5
  }
  const { data } = picture
  for (let at = 3; at < data.length; at += 4) {
    const alpha = clamp01(Math.fround(Math.fround(data[at] / 255) * best + bias + 0.025))
    data[at] = Math.floor(Math.fround(alpha * 255))
  }
}

// ARGB.meanLinear of four pixels at byte offsets
function meanLinear (data, offsets, out, to) {
  out[to + 3] = ((data[offsets[0] + 3] + data[offsets[1] + 3] + data[offsets[2] + 3] + data[offsets[3] + 3]) / 4) | 0
  for (let channel = 0; channel < 3; channel++) {
    const sum = SRGB_TO_LINEAR[data[offsets[0] + channel]] + SRGB_TO_LINEAR[data[offsets[1] + channel]] + SRGB_TO_LINEAR[data[offsets[2] + channel]] + SRGB_TO_LINEAR[data[offsets[3] + channel]]
    out[to + channel] = LINEAR_TO_SRGB[(sum / 4) | 0]
  }
}

// MipmapGenerator.darkenedAlphaBlend: the mean, in linear light, of those of four pixels that are not wholly
// clear (their alpha too), over four
function darkenedAlphaBlend (data, offsets, out, to) {
  const totals = [0, 0, 0, 0]
  for (const from of offsets) {
    if (data[from + 3] === 0) continue
    for (let channel = 0; channel < 4; channel++) totals[channel] += SRGB_TO_LINEAR[data[from + channel]] / 1023
  }
  for (let channel = 0; channel < 4; channel++) out[to + channel] = LINEAR_TO_SRGB[Math.floor(Math.fround(Math.fround(totals[channel] / 4) * 1023))]
}

/**
 * The levels of a texture after its first, down to `levels`: [level 1, level 2, ...]. `strategy` is its
 * .mcmeta's mipmap_strategy ('auto', 'mean', 'cutout', 'strict_cutout' or 'dark_cutout'), `bias` its
 * alpha_cutoff_bias; the picture as the atlas has it (its clear pixels given their colours already).
 */
function mipLevels (picture, levels, strategy = 'auto', bias = 0) {
  if (strategy === 'auto') {
    let clear = false
    for (let at = 3; at < picture.data.length && !clear; at += 4) clear = picture.data[at] === 0
    strategy = clear ? 'cutout' : 'mean'
  }
  const cutout = strategy === 'cutout' || strategy === 'strict_cutout' || strategy === 'dark_cutout'
  const ref = strategy === 'strict_cutout' ? 0.3 : 0.5
  const coverage = cutout ? alphaTestCoverage(picture, ref, 1) : 0
  const blend = strategy === 'dark_cutout' ? darkenedAlphaBlend : meanLinear
  const result = []
  let last = picture
  for (let level = 1; level <= levels; level++) {
    const width = last.width >> 1
    const height = last.height >> 1
    if (width < 1 || height < 1) break
    const data = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const at = (dx, dy) => ((y * 2 + dy) * last.width + x * 2 + dx) * 4
        blend(last.data, [at(0, 0), at(1, 0), at(0, 1), at(1, 1)], data, (y * width + x) * 4)
      }
    }
    const next = { width, height, data }
    if (cutout) scaleAlphaToCoverage(next, coverage, ref, bias)
    result.push(next)
    last = next
  }
  return result
}

module.exports = { mipLevels, alphaTestCoverage, SRGB_TO_LINEAR, LINEAR_TO_SRGB }
