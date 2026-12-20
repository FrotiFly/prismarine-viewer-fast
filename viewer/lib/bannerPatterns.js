// A banner's patterns as its block entity has them since 1.20.5 ({ patterns: [{ pattern, color }] }), or as worlds
// kept them from 1.13 till then ({ Patterns: [{ Pattern: code, Color: number }] }), told as now
// (BannerPatternFormatFix: each code's id, the number its dye, DyeColor's order)
function bannerPatterns (data) {
  if (Array.isArray(data?.patterns)) return data.patterns
  if (!Array.isArray(data?.Patterns)) return []
  return data.Patterns.map(({ Pattern: code, Color: color }) => ({ pattern: OLD_PATTERNS[code] ?? code, color: DYE_ORDER[color ?? 0] ?? 'white' }))
}

const DYE_ORDER = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
const OLD_PATTERNS = {
  b: 'base',
  bl: 'square_bottom_left',
  br: 'square_bottom_right',
  tl: 'square_top_left',
  tr: 'square_top_right',
  bs: 'stripe_bottom',
  ts: 'stripe_top',
  ls: 'stripe_left',
  rs: 'stripe_right',
  cs: 'stripe_center',
  ms: 'stripe_middle',
  drs: 'stripe_downright',
  dls: 'stripe_downleft',
  ss: 'small_stripes',
  cr: 'cross',
  sc: 'straight_cross',
  bt: 'triangle_bottom',
  tt: 'triangle_top',
  bts: 'triangles_bottom',
  tts: 'triangles_top',
  ld: 'diagonal_left',
  rd: 'diagonal_up_right',
  lud: 'diagonal_up_left',
  rud: 'diagonal_right',
  mc: 'circle',
  mr: 'rhombus',
  vh: 'half_vertical',
  hh: 'half_horizontal',
  vhr: 'half_vertical_right',
  hhb: 'half_horizontal_bottom',
  bo: 'border',
  cbo: 'curly_border',
  gra: 'gradient',
  gru: 'gradient_up',
  bri: 'bricks',
  glb: 'globe',
  cre: 'creeper',
  sku: 'skull',
  flo: 'flower',
  moj: 'mojang',
  pig: 'piglin'
}

module.exports = { bannerPatterns, OLD_PATTERNS, DYE_ORDER }
