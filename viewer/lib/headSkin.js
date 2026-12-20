const { plain } = require('./plainNbt')

// The game's default skins in the order of net.minecraft.client.resources.DefaultPlayerSkin (Minecraft
// 26.1.2): nine with slim arms, then the same nine with wide arms
const DEFAULT_SKINS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri']

// DefaultPlayerSkin.get: a player without skin data wears the skin at floorMod(uuid.hashCode(), 18),
// the hash being the xor of the UUID's four 32-bit quarters. Returns { skinModel, defaultSkin }
// (skinModel 'slim' or undefined for wide arms; nothing for something that is not a UUID).
function defaultSkin (uuid) {
  if (typeof uuid !== 'string') return {}
  const hex = uuid.replace(/-/g, '')
  if (hex.length !== 32) return {}
  let hash = 0
  for (let i = 0; i < 4; i++) hash ^= parseInt(hex.slice(i * 8, i * 8 + 8), 16)
  const index = (((hash | 0) % 18) + 18) % 18
  return { skinModel: index < 9 ? 'slim' : undefined, defaultSkin: DEFAULT_SKINS[index % 9] }
}

// MD5 of bytes (RFC 1321), as bytes
function md5 (bytes) {
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
  const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)
  const length = bytes.length
  const padded = new Uint8Array(((length + 8) >> 6) * 64 + 64)
  padded.set(bytes)
  padded[length] = 0x80
  const bits = length * 8
  for (let i = 0; i < 8; i++) padded[padded.length - 8 + i] = i < 4 ? (bits >>> (i * 8)) & 0xff : Math.floor(bits / 2 ** (i * 8)) & 0xff
  let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]
  for (let chunk = 0; chunk < padded.length; chunk += 64) {
    const m = Array.from({ length: 16 }, (_, i) => padded[chunk + i * 4] | (padded[chunk + i * 4 + 1] << 8) | (padded[chunk + i * 4 + 2] << 16) | (padded[chunk + i * 4 + 3] << 24))
    let [a, b, c, d] = [a0, b0, c0, d0]
    for (let i = 0; i < 64; i++) {
      const round = i >> 4
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d)
      const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16
      const sum = (a + f + k[i] + m[g]) | 0
      const shift = shifts[round * 4 + (i % 4)]
      ;[a, d, c] = [d, c, b]
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0
    }
    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }
  const out = []
  for (const word of [a0, b0, c0, d0]) for (let i = 0; i < 4; i++) out.push((word >>> (i * 8)) & 0xff)
  return out
}

// UUIDUtil.createOfflinePlayerUUID: UUID.nameUUIDFromBytes of "OfflinePlayer:" and the name (version 3)
function offlineUuid (name) {
  const bytes = md5([...new TextEncoder().encode('OfflinePlayer:' + name)])
  bytes[6] = (bytes[6] & 0x0f) | 0x30
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// A UUID as the game writes it in NBT (four ints, most significant first) or as a string, as a string
function uuidString (id) {
  if (typeof id === 'string') return /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : undefined
  if (!Array.isArray(id) || id.length !== 4) return undefined
  const hex = id.map((part) => (part >>> 0).toString(16).padStart(8, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// The address of the skin in a profile's textures property (base64 JSON: textures.SKIN.url)
function texturesUrl (properties) {
  const list = Array.isArray(properties) ? properties : Object.entries(properties ?? {}).map(([name, value]) => ({ name, value: Array.isArray(value) ? value[0]?.value : value?.value ?? value }))
  const value = list.find((property) => property?.name === 'textures')?.value
  if (typeof value !== 'string') return undefined
  try {
    const decoded = JSON.parse(typeof atob === 'function' ? atob(value) : Buffer.from(value, 'base64').toString('utf8'))
    const url = decoded?.textures?.SKIN?.url
    return typeof url === 'string' && /^https?:\/\//.test(url) ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * The skin a player's head wears (SkullBlockRenderer, PlayerSkinRenderCache.getOrDefault), from its profile as
 * a block entity's NBT or an item's component has it: the texture the profile names itself (PlayerSkin.Patch,
 * ClientAsset.ResourceTexture: textures/<path>.png); else the skin its textures property points to; else, until
 * the game has looked the profile up (which a viewer does not), the default skin for its id, or for the offline
 * UUID of its name (ResolvableProfile.createPartialProfile). A path under textures/<version>/ or an address;
 * undefined for no profile (the model's own: DefaultPlayerSkin.getDefaultTexture).
 */
function headSkin (profile, version) {
  const found = plain(profile)
  if (found === undefined || found === null) return undefined
  const named = typeof found === 'string' ? { name: found } : found
  const texture = /^(minecraft:)?([a-z0-9_/.-]+)$/.exec(typeof named.texture === 'string' ? named.texture : '')?.[2]
  if (texture) return `textures/${version}/${texture}.png`
  const url = texturesUrl(named.properties)
  if (url) return url
  const uuid = uuidString(named.id) ?? (typeof named.name === 'string' && named.name !== '' ? offlineUuid(named.name) : undefined)
  const { skinModel, defaultSkin: skin } = defaultSkin(uuid ?? '00000000-0000-0000-0000-000000000000')
  return `textures/${version}/entity/player/${skinModel === 'slim' ? 'slim' : 'wide'}/${skin}.png`
}

module.exports = { headSkin, defaultSkin, offlineUuid, uuidString, md5, DEFAULT_SKINS }
