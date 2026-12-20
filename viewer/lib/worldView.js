const { spiral, ViewArea, chunkPos, checkedViewDistance } = require('./simpleUtils')
const { hashedSeedOf } = require('./biomeZoom')
const { Vec3 } = require('vec3')
const EventEmitter = require('events')
const { isBlockEntity, holdsData } = require('./blockEntities')
const { componentRuns, textColor } = require('./nameTag')
const { defaultSkin, uuidString } = require('./headSkin')
const { plain } = require('./plainNbt')
const { bannerPatterns, DYE_ORDER } = require('./bannerPatterns')

// Skin and cape texture URLs of a player entity (textures.minecraft.net on
// online-mode servers); a player without skin data has one of the game's default skins
function playerSkin (bot, e) {
  const skinData = e.username !== undefined && bot.players[e.username]?.skinData
  if (!skinData) return defaultSkin(e.uuid)
  return { skin: skinData.url, skinModel: skinData.model, cape: skinData.capeUrl }
}

// Whether the item in a slot of metadata (a dropped item's, a frame's) glints: true or false where it says,
// undefined where it glints as its kind does (as shownItem has it)
function slotGlint (slot) {
  const components = Array.isArray(slot?.components) ? slot.components : undefined
  const component = (type) => components?.find(one => one.type === type)?.data
  return glintOf(component('enchantment_glint_override'), components ? component('enchantments')?.enchantments : (slot?.nbtData?.value?.Enchantments ?? slot?.nbtData?.value?.ench)?.value?.value)
}

// ItemStack.hasFoil, of what can be told: the glint override where there is one, else whether it is
// enchanted; undefined for neither
function glintOf (override, enchantments) {
  if (typeof override === 'boolean') return override
  if (enchantments?.length > 0) return true
  return undefined
}

// What lies on the ground as a dropped item: { itemName, itemCount, itemId (its number, which picks where the
// copies of a stack lie), itemGlint? }, or {}
function droppedItem (registry, entity) {
  if (entity.name !== 'item' || !entity.metadata) return {}
  const keys = registry.entitiesByName?.item?.metadataKeys
  const slots = keys ? [entity.metadata[keys.indexOf('item')]] : Object.values(entity.metadata)
  const slot = slots.find(slot => slot && typeof slot === 'object' && slot.present !== false && slot.itemCount !== 0 && (slot.itemId ?? slot.blockId) >= 0)
  if (!slot) return {}
  const id = slot.itemId ?? slot.blockId
  const glint = slotGlint(slot)
  const patterned = slotLook(slot)
  return { itemName: registry.items[id]?.name, itemCount: slot.itemCount ?? 1, itemId: id, ...(glint === undefined ? {} : { itemGlint: glint }), ...(patterned === undefined ? {} : { itemLook: patterned }) }
}

// The entity metadata that decides how an entity is drawn, by the names minecraft-data gives the keys
// (gameModels.js picks the model from them)
const LOOK_KEYS = new Set(['flags', 'collar_color', 'anger_end_time', 'shared_flags', 'pose', 'living_entity_flags', 'mob_flags', 'player_main_hand', 'player_mode_customisation', 'baby', 'wool', 'villager_data', 'variant', 'type_variant', 'type', 'client_flags', 'head_pose', 'body_pose',
  'left_arm_pose', 'right_arm_pose', 'left_leg_pose', 'right_leg_pose', 'rotation', 'painting_variant', 'size', 'value',
  'puff_state', 'color', 'immune_to_zombification', 'drowned_conversion'])

// { meta: { key: value }, frameItem, frameGlint? } for an entity: its look-deciding metadata and, for an item frame,
// the name of the item in it (null for none). Empty when the entity has no metadata yet.
function entityLook (registry, entity) {
  const keys = registry.entitiesByName?.[entity.name]?.metadataKeys
  if (!keys || !entity.metadata) return {}
  const meta = {}
  let frameItem
  let frameGlint
  let frameLook
  for (let index = 0; index < keys.length; index++) {
    const value = entity.metadata[index]
    if (value === undefined) continue
    if (LOOK_KEYS.has(keys[index])) meta[keys[index]] = value
    // (the swirls of the effects it is under, since 1.20.5: [{ kind, data }]; whether they are faint, from a beacon)
    if (keys[index] === 'effect_particles' && Array.isArray(value)) meta.effect_particles = value.map((particle) => ({ kind: typeof particle?.type === 'string' ? particle.type.replace(/^minecraft:/, '') : registry.particles?.[particle?.type]?.name, data: particle?.data }))
    if (keys[index] === 'effect_ambience') meta.effect_ambience = !!value
    if (keys[index] === 'item' && (entity.name === 'item_frame' || entity.name === 'glow_item_frame')) {
      const id = value && typeof value === 'object' && value.itemCount !== 0 && value.present !== false ? (value.itemId ?? value.blockId) : undefined
      frameItem = id === undefined || id < 0 ? null : (registry.items[id]?.name ?? null)
      if (frameItem) {
        frameGlint = slotGlint(value)
        frameLook = slotLook(value)
      }
    }
  }
  if (frameItem === undefined) return { meta }
  return { meta, frameItem, ...(frameGlint === undefined ? {} : { frameGlint }), ...(frameLook === undefined ? {} : { frameLook }) }
}

// What changes how long a swing of the arm takes (LivingEntity.getCurrentSwingDuration): haste or conduit
// power (MobEffectUtil.getDigSpeedAmplification: the greater amplifier of the two) and mining fatigue, as
// { swingHaste?, swingFatigue? }: amplifiers
function swingPace (bot, entity) {
  const effects = entity?.effects ?? {}
  const amplifier = (name) => {
    const id = bot.registry?.effectsByName?.[name]?.id
    return id === undefined ? undefined : effects[id]?.amplifier
  }
  const haste = [amplifier('haste'), amplifier('conduit_power')].filter((value) => value !== undefined)
  const fatigue = amplifier('mining_fatigue')
  return { ...(haste.length > 0 ? { swingHaste: Math.max(...haste) } : {}), ...(fatigue !== undefined ? { swingFatigue: fatigue } : {}) }
}

/**
 * Keep the world's ticking state on the bot as the server sends it ({ rate, frozen }), from the start: the server
 * sends it when one joins, which may be before a viewer is listening. Call with no packet as soon as the bot is
 * made; WorldView.listenToBot tells the viewer what it has.
 */
function rememberTicking (bot, packet) {
  if (packet) {
    bot.viewerTicking = { rate: packet.tick_rate ?? packet.tickRate ?? 20, frozen: !!(packet.is_frozen ?? packet.isFrozen) }
    return
  }
  if (bot.viewerTickingWatched || !bot._client) return
  bot.viewerTickingWatched = true
  bot._client.on('set_ticking_state', (state) => rememberTicking(bot, state))
}

// The explosions of a firework rocket in flight, from the item its metadata carries (the fireworks component):
// [{ shape, colors, fadeColors, hasTrail, hasTwinkle }]
function rocketExplosions (bot, e) {
  const index = bot.registry?.entitiesByName?.firework_rocket?.metadataKeys?.indexOf('fireworks_item') ?? -1
  const item = index >= 0 ? e.metadata?.[index] : undefined
  const fireworks = (Array.isArray(item?.components) ? item.components : []).find((component) => component.type === 'fireworks')?.data
  return Array.isArray(fireworks?.explosions) ? fireworks.explosions : []
}

// Which of mineflayer's equipment slots (0 the main hand, 1 the other, 2 the feet to 5 the head) each event of
// an item broken is for (LivingEntity.handleEntityEvent 47 to 52)
const BROKEN_SLOTS = { 47: 0, 48: 1, 49: 5, 50: 4, 51: 3, 52: 2 }

// An entity's look as the game has it: { yaw, pitch } in degrees (mineflayer keeps pi less the yaw, and the
// pitch the other way, in radians)
function gameLook (e) {
  return { yaw: (Math.PI - (e.yaw ?? 0)) * 180 / Math.PI, pitch: -(e.pitch ?? 0) * 180 / Math.PI }
}

const itemName = (slot) => slot ? (typeof slot === 'string' ? slot : slot.name) : null

// Profiles looked up as the game looks up a player head's (ResolvableProfile.resolveProfile: by id from Mojang's
// session server, by name first from its API), where a WorldView is told to (lookUpProfiles): key -> the textures
// properties, null for none, or the lookup on its way
const knownProfiles = new Map()

// The key a profile is looked up by: its id, else its name; none for one that needs no looking up (its texture
// or its textures are given)
function profileKey (profile) {
  if (!profile || typeof profile !== 'object' || profile.texture !== undefined || profile.properties?.length > 0) return null
  const id = uuidString(profile.id)
  if (id) return 'id:' + id
  return typeof profile.name === 'string' && profile.name !== '' ? 'name:' + profile.name.toLowerCase() : null
}

// A profile with its textures where they have been looked up
function withKnownProfile (profile) {
  const found = knownProfiles.get(profileKey(profile))
  return found && !found.then ? { ...profile, properties: found } : profile
}

/**
 * Look a profile up (once per id or name; `get(url)` -> the response's JSON or null): resolves to the profile with
 * its textures, or as it was where there is none or the lookup fails.
 */
async function lookUpProfile (profile, get = fetchJson) {
  const key = profileKey(profile)
  if (!key) return profile
  if (!knownProfiles.has(key)) {
    knownProfiles.set(key, (async () => {
      try {
        let id = uuidString(profile.id)
        if (!id) id = (await get(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(profile.name)}`))?.id
        if (!id) return null
        const found = await get(`https://sessionserver.mojang.com/session/minecraft/profile/${id.replace(/-/g, '')}`)
        return Array.isArray(found?.properties) ? found.properties.filter((p) => p?.name === 'textures').map(({ name, value }) => ({ name, value })) : null
      } catch (err) {
        return null
      }
    })().then((properties) => {
      knownProfiles.set(key, properties?.length > 0 ? properties : null)
      return knownProfiles.get(key)
    }))
  }
  const properties = await knownProfiles.get(key)
  return properties ? { ...profile, properties } : profile
}

async function fetchJson (url) {
  const response = await fetch(url)
  return response.ok ? response.json() : null
}

// A world_particles packet as ParticleEngine.serverParticles takes it, in the packet's layout since 1.20.5
// ({ particle: { type, data } }) or before it ({ particleId, data })
function serverParticle (bot, packet) {
  const kind = typeof packet.particle?.type === 'string' ? packet.particle.type : bot.registry?.particles?.[packet.particle?.type ?? packet.particleId]?.name
  return {
    kind: typeof kind === 'string' ? kind.replace(/^minecraft:/, '') : undefined,
    x: packet.x,
    y: packet.y,
    z: packet.z,
    offset: [packet.offsetX ?? 0, packet.offsetY ?? 0, packet.offsetZ ?? 0],
    speed: packet.velocityOffset ?? packet.particleData ?? 0,
    count: packet.amount ?? packet.particles ?? 0,
    longDistance: !!packet.longDistance,
    alwaysShow: !!packet.alwaysShow,
    // (an item's bits: the item by name)
    data: kind === 'item' || kind === 'minecraft:item' ? { item: bot.registry?.items?.[(packet.particle?.data ?? packet.data)?.itemId]?.name } : packet.particle?.data ?? packet.data
  }
}

// DyeColor, by number
const DYES = DYE_ORDER

// What an item looks like besides its kind, from its components: a shield's or a banner's patterns
// (BannerPatternLayers: each by its number in the server's registry or given whole), a shield's base colour, a
// player head's profile (ResolvableProfile, as a block entity's NBT has it: { name?, id?, properties?, texture? }):
// { patterns?, base?, profile? }
function looksOf (component) {
  const found = {}
  const profile = component('profile')
  if (profile && typeof profile === 'object') {
    found.profile = {
      ...(profile.name !== undefined ? { name: profile.name } : {}),
      ...(profile.uuid !== undefined ? { id: profile.uuid } : {}),
      ...(profile.properties?.length > 0 ? { properties: profile.properties.map(({ name, value }) => ({ name, value })) } : {}),
      ...(profile.skinPatch?.body !== undefined ? { texture: profile.skinPatch.body } : {})
    }
    found.profile = withKnownProfile(found.profile)
  }
  const layers = component('banner_patterns')?.layers
  const base = component('base_color')
  if (typeof base === 'string') found.base = base
  else if (typeof base === 'number' && DYES[base]) found.base = DYES[base]
  if (layers?.length > 0) {
    found.patterns = layers.map(({ pattern, colorId }) => ({ ...(pattern?.data ? { asset: pattern.data.assetId } : { id: pattern?.patternId }), color: DYES[colorId] ?? 'white' }))
  }
  return found
}

// The same as items kept it before 1.20.5 (since 1.13): a shield's or banner's BlockEntityTag, its patterns by
// code and its base colour by number (bannerPatterns.js)
function oldLooks (nbt) {
  const tag = plain(nbt)?.BlockEntityTag
  if (!tag || typeof tag !== 'object') return {}
  const found = {}
  if (typeof tag.Base === 'number' && DYES[tag.Base]) found.base = DYES[tag.Base]
  if (Array.isArray(tag.Patterns) && tag.Patterns.length > 0) found.patterns = bannerPatterns(tag).map(({ pattern, color }) => ({ pattern, color }))
  return found
}

// The same of the item in a slot of metadata (a dropped item's, a frame's), or undefined for none
function slotLook (slot) {
  const components = Array.isArray(slot?.components) ? slot.components : []
  const found = looksOf((type) => components.find(one => one.type === type)?.data)
  return Object.keys(found).length > 0 ? found : undefined
}

// An item as the viewer draws it on someone (viewer/lib/wearing.js): its name, or with what of its
// components shows { name, dye, trim: { material, pattern }, charged, glint }; null for none. `glint`: true
// where it is enchanted or told to glint, false where told not to; absent where it glints as its kind does.
function shownItem (item, registry) {
  if (!item || !item.name) return null
  const component = (type) => item.components?.find?.(one => one.type === type)?.data
  const shown = { name: item.name }
  // (before components: a number in the item's NBT)
  const dye = component('dyed_color') ?? item.nbt?.value?.display?.value?.color?.value
  const color = typeof dye === 'object' && dye !== null ? dye.color ?? dye.rgb : dye
  if (typeof color === 'number') shown.dye = color & 0xffffff
  const trim = component('trim')
  const material = trim?.material?.materialId ?? trim?.material
  const pattern = trim?.pattern?.patternId ?? trim?.pattern
  if (typeof material === 'number' && typeof pattern === 'number') shown.trim = { material, pattern }
  Object.assign(shown, looksOf(component), item.components ? {} : oldLooks(item.nbt))
  const glint = glintOf(component('enchantment_glint_override'), item.components?.length > 0 ? component('enchantments')?.enchantments : (item.nbt?.value?.Enchantments ?? item.nbt?.value?.ench)?.value?.value)
  if (glint !== undefined) shown.glint = glint
  const projectiles = component('charged_projectiles')?.projectiles
  if (projectiles?.length > 0) shown.charged = registry?.items[projectiles[0].itemId]?.name === 'firework_rocket' ? 'rocket' : 'arrow'
  else if (item.name === 'crossbow' && item.nbt?.value?.Charged?.value) shown.charged = 'arrow'
  return Object.keys(shown).length > 1 ? shown : item.name
}

// What an entity holds and wears, by mineflayer's slots (0 main hand, 1 off hand, 2 feet, 3 legs,
// 4 chest, 5 head): items as shownItem has them. Undefined for an entity with nothing on.
function entityEquipment (registry, entity) {
  if (!entity.equipment || !entity.equipment.some(Boolean)) return undefined
  // (the hands, the four armour slots, and an animal's body and saddle: EquipmentSlot BODY and SADDLE)
  return Array.from({ length: 8 }, (_, slot) => shownItem(entity.equipment[slot], registry))
}

/**
 * The name tag over an entity as the game words it, for viewer/lib/nameTag.js: { text: runs, below?: runs },
 * or null for none. A player's is their name in their team's prefix, suffix and colour
 * (PlayerTeam.formatNameForTeam), with the score under names where the server shows one; anything else has
 * one when it was given a name that always shows.
 */
function entityNameTag (bot, entity) {
  if (entity.username !== undefined) {
    const team = bot.teamMap?.[entity.username]
    if (team && !showsName(team, bot.teamMap?.[bot.username])) return null
    const color = textColor(typeof team?.color === 'object' ? team.color?.name : team?.color)
    const style = color === undefined ? {} : { color }
    const tag = { text: [...componentRuns(json(team?.prefix), style), { text: entity.username, ...style }, ...componentRuns(json(team?.suffix), style)] }
    // (LivingEntityRenderer.shouldShowName: the name of someone on a team shows whatever the HUD does)
    if (team) tag.team = true
    const score = bot.scoreboard?.belowName
    if (score) {
      const value = score.itemsMap?.[entity.username]?.value ?? 0
      tag.below = [{ text: `${value} ` }, ...componentRuns(typeof score.title === 'string' ? score.title : json(score.title))]
    }
    return tag
  }
  const keys = bot.registry?.entitiesByName?.[entity.name]?.metadataKeys
  if (!keys || !entity.metadata) return undefined
  const name = entity.metadata[keys.indexOf('custom_name')]
  if (name === undefined || name === null || !entity.metadata[keys.indexOf('custom_name_visible')]) return null
  const text = componentRuns(name)
  return text.length > 0 ? { text } : null
}

// prismarine-chat's messages keep the component they were made from
const json = (message) => message?.json ?? message

// LivingEntityRenderer.shouldShowName, by the team's name tag visibility and the viewer's own team
function showsName (team, mine) {
  switch (String(team.nameTagVisibility).replace(/_/g, '').toLowerCase()) {
    case 'never': return false
    case 'hideforotherteams': return !mine || mine.team === team.team
    case 'hideforownteam': return !mine || mine.team !== team.team
    default: return true
  }
}

// Everything a viewer is told of an entity when it first sees it
// The way the bed someone lies asleep in faces (LivingEntity.getBedOrientation: the facing of the bed at their
// sleeping_pos), or null for one not in a bed
function bedFacing (bot, entity) {
  const keys = bot.registry?.entitiesByName?.[entity.name]?.metadataKeys
  const at = keys?.includes('sleeping_pos') ? entity.metadata?.[keys.indexOf('sleeping_pos')] : undefined
  if (!at || typeof at !== 'object' || typeof at.x !== 'number' || typeof bot.blockAt !== 'function') return null
  const block = bot.blockAt(new Vec3(at.x, at.y, at.z))
  return block && /_bed$/.test(block.name) ? block.getProperties?.().facing ?? null : null
}

function entityDescription (bot, e) {
  return { id: e.id, name: e.name, bedFacing: bedFacing(bot, e), pos: e.position, pitch: e.pitch, yaw: e.yaw, headYaw: e.headYaw, width: e.width, height: e.height, username: e.username, riding: isRiding(bot, e), vehicle: isRiding(bot, e) ? e.vehicle.id : null, leashHolder: leashHolderOf(bot, e) ?? null, ...droppedItem(bot.registry, e), ...entityLook(bot.registry, e), equipment: e === bot.entity ? ownEquipment(bot) : entityEquipment(bot.registry, e), nameTag: entityNameTag(bot, e), outlineColor: entityOutlineColor(bot, e), ...playerSkin(bot, e) }
}

// Who holds an entity's lead, by id, or undefined. The server says so in an attach_entity packet, which
// mineflayer takes for getting on a vehicle (it was, before 1.9): WorldView keeps the leads apart
// (bot.viewerLeashes). One tied to a fence before the viewer came has the knot for its "vehicle".
function leashHolderOf (bot, e) {
  return bot.viewerLeashes?.get(e.id) ?? (e.vehicle?.name === 'leash_knot' ? e.vehicle.id : undefined)
}

// Whether an entity rides another (set_passengers), not merely led by it
function isRiding (bot, e) {
  return !!e.vehicle && leashHolderOf(bot, e) !== e.vehicle.id
}

// The colour a glowing entity is outlined in (Entity.getTeamColor): its team's, by its name or (a creature's)
// its UUID, as 0xRRGGBB; white on none, or on a team without a colour
function entityOutlineColor (bot, e) {
  const team = bot.teamMap?.[e.username ?? e.uuid]
  const name = typeof team?.color === 'object' ? team.color?.name : team?.color
  return (name && name !== 'reset' ? textColor(name) : undefined) ?? 0xffffff
}

// The bot's own equipment: the server does not send a player what it wears itself, it is in its inventory
function ownEquipment (bot) {
  const slots = bot.inventory?.slots ?? []
  return [bot.heldItem, slots[45], slots[8], slots[7], slots[6], slots[5]].map(item => shownItem(item, bot.registry))
}

// The section indexes (0 = the lowest section of the world) a light packet carries data for.
// Light masks cover one section below and one above the world, so bit i is section i - 1; each
// mask is a list of 64-bit words, given as [high, low] 32-bit halves or as BigInts.
function lightSections (...masks) {
  const sections = new Set()
  for (const mask of masks) {
    if (!mask) continue
    mask.forEach((word, wordIndex) => {
      const value = Array.isArray(word) ? (BigInt(word[0] >>> 0) << 32n) | BigInt(word[1] >>> 0) : BigInt.asUintN(64, BigInt(word))
      for (let bit = 0; bit < 64; bit++) {
        if ((value >> BigInt(bit)) & 1n) sections.add(wordIndex * 64 + bit - 1)
      }
    })
  }
  return [...sections].sort((a, b) => a - b)
}

class WorldView extends EventEmitter {
  // options, for a viewer that lives in another thread or process and keeps its own copy of the world
  // (Viewer.useLocalWorld), so that as little as possible runs where the bot does:
  //   blockEntities: false - do not scan loaded columns for chests and the like (the viewer does)
  //   relight: false       - do not relight the bot's world around block changes
  //   lightPackets: true   - forward the server's light packets as they are ('lightPacket') instead of
  //                          re-sending the whole column ('lightUpdate')
  // and for one that sees the bot from outside:
  //   self: true           - send the bot itself too, as the entity it is
  // and, as the game does, online:
  //   lookUpProfiles: true - look up the skins of players' heads that name a player but not their skin (Mojang's
  //                          API and session server), and send the heads again with them
  constructor (world, viewDistance, position = new Vec3(0, 0, 0), emitter = null, options = {}) {
    super()
    this.options = { blockEntities: true, relight: true, lightPackets: false, self: false, lookUpProfiles: false, ...options }
    this.world = world
    this.viewDistance = checkedViewDistance(viewDistance)
    this.loadedChunks = {}
    // loadChunk awaits the world, so a load can finish after its column was unloaded or the world
    // was replaced. Each load records a token under its column key and the world generation it read
    // from; it only emits if both are still current once the column arrives.
    this.pendingLoads = {}
    this.nextLoadToken = 0
    this.worldGeneration = 0
    this.lastPos = new Vec3(0, 0, 0).update(position)
    this.emitter = emitter || this

    this.listeners = {}
    this.lightListeners = {}
    this.packetListeners = {}
    this.forgetSelf = {}
    this.emitter.on('mouseClick', async (click) => {
      const ori = new Vec3(click.origin.x, click.origin.y, click.origin.z)
      const dir = new Vec3(click.direction.x, click.direction.y, click.direction.z)
      const block = this.world.raycast(ori, dir, 256)
      if (!block) return
      this.emit('blockClicked', block, block.face, click.button)
    })
  }

  listenToBot (bot) {
    const worldView = this
    const hidden = (e) => e === bot.entity && !worldView.options.self
    const send = (entity) => {
      worldView.emitter.emit('entity', entity)
      if (entity.equipment) worldView._lookUpWorn(bot, entity)
    }
    // (and every entity's outline colour, which its team gives it)
    const sendNames = () => {
      for (const e of Object.values(bot.entities)) {
        if (!e || hidden(e)) continue
        if (e.username !== undefined) send({ id: e.id, nameTag: entityNameTag(bot, e), outlineColor: entityOutlineColor(bot, e) })
        else send({ id: e.id, outlineColor: entityOutlineColor(bot, e) })
      }
    }
    this.listeners[bot.username] = {
      // 'move': botPosition,
      entitySpawn: function (e) {
        if (hidden(e)) return
        send(entityDescription(bot, e))
      },
      entityUpdate: function (e) {
        const dropped = droppedItem(bot.registry, e)
        if (dropped.itemName !== undefined) worldView.emitter.emit('entity', { id: e.id, pos: e.position, ...dropped })
        else if (!hidden(e) && e.name !== 'item') {
          // (metadata arrives after the spawn, and changes: a sheep is shorn, a frame is given an item)
          const look = entityLook(bot.registry, e)
          const nameTag = entityNameTag(bot, e)
          if (nameTag !== undefined) look.nameTag = nameTag
          if (look.meta && Object.keys(look.meta).length > 0) look.bedFacing = bedFacing(bot, e)
          if ((look.meta && Object.keys(look.meta).length > 0) || look.frameItem !== undefined || look.nameTag) send({ id: e.id, ...look })
        }
      },
      entityMoved: function (e) {
        worldView.emitter.emit('entity', { id: e.id, pos: e.position, pitch: e.pitch, yaw: e.yaw, headYaw: e.headYaw })
      },
      entityEquip: function (e) {
        if (e !== bot.entity) send({ id: e.id, equipment: Array.from({ length: 8 }, (_, slot) => shownItem(e.equipment[slot], bot.registry)) })
      },
      entityAttach: function (e) {
        worldView.emitter.emit('entity', { id: e.id, riding: isRiding(bot, e), vehicle: isRiding(bot, e) ? e.vehicle.id : null })
      },
      entityDetach: function (e) {
        worldView.emitter.emit('entity', { id: e.id, riding: false })
      },
      entityHurt: function (e) {
        send({ id: e.id, hurt: true })
      },
      entityDead: function (e) {
        send({ id: e.id, dead: true })
      },
      // (a name tag goes by its player's team and, under it, the score)
      teamCreated: sendNames,
      teamRemoved: sendNames,
      teamUpdated: sendNames,
      teamMemberAdded: sendNames,
      teamMemberRemoved: sendNames,
      // (mineflayer says so before it has put it there)
      scoreboardPosition: () => setImmediate(sendNames),
      scoreUpdated: (scoreboard) => {
        if (scoreboard === bot.scoreboard?.belowName) sendNames()
      },
      entityGone: function (e) {
        worldView.emitter.emit('entity', { id: e.id, delete: true })
      },
      chunkColumnLoad: function (pos) {
        worldView.loadChunk(pos)
      },
      chunkColumnUnload: function (pos) {
        if (worldView.lightWorld) worldView.lightWorld.columnTops = {}
        worldView.unloadChunk(pos)
      },
      // A dimension change or server transfer unloads every column (each arrives above as a
      // chunkColumnUnload) and may replace bot.world with a fresh object; follow it so chunks that
      // load afterwards are read from the world the bot is now in, not the one it left.
      login: function () {
        worldView.setWorld(bot.world)
      },
      blockUpdate: function (oldBlock, newBlock) {
        if (worldView.lightWorld) delete worldView.lightWorld.columnTops[`${oldBlock.position.x},${oldBlock.position.z}`]
        const stateId = newBlock.stateId ? newBlock.stateId : ((newBlock.type << 4) | newBlock.metadata)
        if (worldView.options.relight && worldView.lightWorld && worldView.lightWorld.columnAt(oldBlock.position.x, oldBlock.position.z)?.skyLightSections) {
          worldView.lightWorld.relightAround(oldBlock.position)
        }
        worldView.emitter.emit('blockUpdate', { pos: oldBlock.position, stateId })
        if (isBlockEntity(oldBlock.name)) {
          worldView.emitter.emit('removeBlockEntity', { pos: oldBlock.position })
        }
        if (isBlockEntity(newBlock.name)) {
          const properties = newBlock.getProperties ? newBlock.getProperties() : {}
          worldView.emitter.emit('blockEntity', { pos: newBlock.position, name: newBlock.name, properties, ...(newBlock.entity && holdsData(newBlock.name) ? { data: newBlock.entity } : {}) })
          if (newBlock.entity) worldView._lookUpHead(newBlock.position, newBlock.entity)
        }
      },
      // what a block entity holds has come or changed (ClientboundBlockEntityDataPacket: a sign's text)
      blockEntityData: function (block) {
        if (!block?.position || !block.entity || !holdsData(block.name)) return
        worldView.emitter.emit('blockEntityData', { pos: block.position, data: block.entity })
        worldView._lookUpHead(block.position, block.entity)
      }
    }

    for (const [evt, listener] of Object.entries(this.listeners[bot.username])) {
      bot.on(evt, listener)
    }

    // The same light model the mesher uses, reading the bot's own world: for the light at an
    // entity's position, and to relight the bot's world around block changes (the server leaves that
    // to the client, see lighting.js), so that what the bot holds matches what is drawn
    try {
      const { World } = require('./world')
      const light = new World(bot.version)
      light.columnAt = (x, z) => worldView.world.getColumn(Math.floor(x / 16), Math.floor(z / 16))
      this.lightWorld = light
    } catch (err) {
      this.lightWorld = null
    }

    // Light changes on its own after a block does (a torch placed, a roof closed): the server sends
    // the relit sections separately (ClientboundLightUpdatePacket). mineflayer stores them but has no
    // event for it, so listen to the packet; its own handler is registered first and has run by now.
    if (bot._client) {
      this.lightListeners[bot.username] = (packet) => {
        if (worldView.options.lightPackets) {
          if (worldView.loadedChunks[`${packet.chunkX * 16},${packet.chunkZ * 16}`]) worldView.emitter.emit('lightPacket', packet)
          return
        }
        worldView.updateLight(new Vec3(packet.chunkX * 16, 0, packet.chunkZ * 16),
          lightSections(packet.skyLightMask, packet.blockLightMask, packet.emptySkyLightMask, packet.emptyBlockLightMask))
      }
      bot._client.on('update_light', this.lightListeners[bot.username])
    }

    if (bot._client) {
      const packets = this.packetListeners[bot.username] = {
        // ClientboundAnimatePacket: 0 a swing of the main hand, 3 of the other (mineflayer has a name for
        // the first alone)
        animation: ({ entityId, animation }) => {
          if ((animation === 0 || animation === 3) && bot.entities[entityId] && !hidden(bot.entities[entityId])) send({ id: entityId, swing: animation === 0 ? 'main' : 'off', ...swingPace(bot, bot.entities[entityId]) })
          // (4 and 5: a critical hit, and a magic one, struck on it)
          if ((animation === 4 || animation === 5) && bot.entities[entityId]) worldView.emitter.emit('entityEvent', { id: entityId, name: bot.entities[entityId].name, event: animation === 4 ? 'crit' : 'magic_crit' })
        },
        // what happens to an entity that throws particles out (its handleEntityEvent): a death, a totem, love, taming,
        // a villager's mood (viewer/lib/particles.js entityEvent)
        entity_status: ({ entityId, entityStatus }) => {
          const e = bot.entities[entityId]
          if (!e) return
          if ([6, 7, 12, 13, 14, 18, 35, 42, 60].includes(entityStatus)) worldView.emitter.emit('entityEvent', { id: entityId, name: e.name, event: entityStatus })
          // (something it has on or holds broken, 47 to 52 by slot: its bits, out from its eyes along its look)
          const slot = BROKEN_SLOTS[entityStatus]
          if (slot !== undefined) {
            const item = itemName(e.equipment?.[slot])
            if (item) worldView.emitter.emit('entityEvent', { id: entityId, name: e.name, event: 'break', item, ...gameLook(e) })
          }
          // (a snowball or an egg that hits: its bits)
          if (entityStatus === 3 && /^(snowball|egg|blue_egg|brown_egg)$/.test(e.name)) worldView.emitter.emit('entityEvent', { id: entityId, name: e.name, event: 'burst' })
          // (a rocket going off: its explosions, as its item's fireworks component has them)
          if (entityStatus === 17 && e.name === 'firework_rocket') worldView.emitter.emit('entityEvent', { id: entityId, name: e.name, event: 'firework', explosions: rocketExplosions(bot, e) })
        },
        // Something a block does (a chest opened, a bell rung): which and how is the client's to know
        // (viewer/lib/blockAnimations.js)
        block_action: ({ location, byte1, byte2 }) => {
          worldView.emitter.emit('blockAction', { pos: { x: location.x, y: location.y, z: location.z }, action: byte1, param: byte2 })
        },
        // the hash of the world's seed, which the borders between biomes are drawn by (biomeZoom.js); again with
        // every dimension the bot comes into
        // who rides what (mineflayer keeps it but tells only of the bot's own): every passenger of the vehicle,
        // and those that were and are not
        set_passengers: ({ entityId, passengers }) => {
          if (!bot.viewerPassengers) bot.viewerPassengers = new Map()
          const before = bot.viewerPassengers.get(entityId) ?? []
          bot.viewerPassengers.set(entityId, passengers)
          for (const id of passengers) send({ id, riding: true, vehicle: entityId })
          for (const id of before) if (!passengers.includes(id)) send({ id, riding: false, vehicle: null })
        },
        // a lead tied or untied (mineflayer has already taken it for riding: set that right)
        attach_entity: ({ entityId, vehicleId }) => {
          if (!bot.viewerLeashes) bot.viewerLeashes = new Map()
          if (vehicleId === -1) bot.viewerLeashes.delete(entityId)
          else bot.viewerLeashes.set(entityId, vehicleId)
          const e = bot.entities[entityId]
          const riding = e ? isRiding(bot, e) : false
          send({ id: entityId, leashHolder: vehicleId === -1 ? null : vehicleId, riding, vehicle: riding ? e.vehicle.id : null })
        },
        // particles the server sends (ClientboundLevelParticlesPacket): of a kind by name, with what it carries
        // (a block state, a colour), spread as the client spreads them (viewer/lib/particles.js)
        world_particles: (packet) => worldView.emitter.emit('particle', serverParticle(bot, packet)),
        // a block broken (LevelEvent.PARTICLES_DESTROY_BLOCK, 2001: its state as the event's data), which the
        // viewer breaks into bits
        world_event: ({ effectId, location, data }) => {
          if (effectId === 2001) worldView.emitter.emit('blockBreak', { pos: { x: location.x, y: location.y, z: location.z }, stateId: data })
        },
        // how fast the world ticks, or that it is frozen (/tick: ClientboundTickingStatePacket); what particles go by
        set_ticking_state: (packet) => {
          rememberTicking(bot, packet)
          worldView.emitter.emit('tickingState', bot.viewerTicking)
        },
        // the bot cursed by an elder guardian (ClientboundGameEventPacket.GUARDIAN_ELDER_EFFECT): its face before
        // the camera (viewer.js elderGuardian)
        game_state_change: ({ reason }) => {
          if (reason === 10 || reason === 'guardian_elder_effect') worldView.emitter.emit('elderGuardian', {})
        },
        login: (packet) => worldView.seedFrom(bot, packet),
        respawn: (packet) => worldView.seedFrom(bot, packet)
      }
      for (const [name, listener] of Object.entries(packets)) bot._client.on(name, listener)
    }

    if (this.options.self) this.listenToSelf(bot, send)
    // (the login came before the viewer did: what was caught of it, or what the caller was told)
    const seed = hashedSeedOf(this.options.biomeSeed ?? bot.viewerBiomeSeed)
    if (seed !== undefined) this.emitter.emit('biomeSeed', { hashedSeed: String(seed) })
    if (typeof bot.viewerSeaLevel === 'number') this.emitter.emit('seaLevel', { seaLevel: bot.viewerSeaLevel })
    if (bot.viewerTicking) this.emitter.emit('tickingState', bot.viewerTicking)

    for (const id in bot.entities) {
      const e = bot.entities[id]
      if (e && !hidden(e)) send(entityDescription(bot, e))
    }
  }

  // What the server tells everyone of the bot but the bot itself: where it goes, what it has on and holds,
  // the swings of its arm and whether it sneaks
  listenToSelf (bot, send) {
    const id = () => bot.entity.id
    const moved = () => send({ id: id(), pos: bot.entity.position, pitch: bot.entity.pitch, yaw: bot.entity.yaw })
    const dressed = () => send({ id: id(), equipment: ownEquipment(bot) })
    // (back from the dead, or in another world: a body of its own, the old one gone)
    let shown = id()
    const again = () => {
      send({ id: shown, delete: true })
      shown = id()
      send(entityDescription(bot, bot.entity))
    }
    Object.assign(this.listeners[bot.username], { move: moved, heldItemChanged: dressed, spawn: again })
    bot.on('move', moved)
    bot.on('heldItemChanged', dressed)
    bot.on('spawn', again)
    bot.inventory?.on?.('updateSlot', dressed)
    // (there is no event for what the bot does itself: the packet it sends is one)
    const client = bot._client
    const write = client?.write
    if (write) {
      client.write = function (name, params) {
        if (name === 'arm_animation') send({ id: id(), swing: params?.hand === 1 ? 'off' : 'main', ...swingPace(bot, bot.entity) })
        return write.apply(client, arguments)
      }
    }
    this.forgetSelf[bot.username] = () => {
      bot.inventory?.removeListener?.('updateSlot', dressed)
      if (write) client.write = write
    }
  }

  // The terrain top of a column and what falls there (see World.precipitationAt); null when unknown
  precipitationAt (x, z) {
    if (!this.lightWorld) return null
    try {
      return this.lightWorld.precipitationAt(x, z)
    } catch (err) {
      return null
    }
  }

  // What fills a block (World.fluidAt): false for nothing; null when unknown
  fluidAt (x, y, z) {
    if (!this.lightWorld) return null
    try {
      return this.lightWorld.fluidAt(x, y, z) ?? false
    } catch (err) {
      return null
    }
  }

  // A block's collision boxes (World.shapesAt); null when unknown
  shapesAt (x, y, z) {
    if (!this.lightWorld) return null
    try {
      return this.lightWorld.shapesAt(Math.floor(x), Math.floor(y), Math.floor(z))
    } catch (err) {
      return null
    }
  }

  // Block and sky light (0-15) at a position in the bot's world; null when unknown
  lightAt (pos) {
    if (!this.lightWorld) return null
    try {
      return this.lightWorld.lightAt(Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z))
    } catch (err) {
      return null
    }
  }

  // Send a loaded column's light again and say which sections changed
  async updateLight (pos, sections) {
    const key = `${pos.x},${pos.z}`
    if (!this.loadedChunks[key]) return
    const generation = this.worldGeneration
    const column = await this.world.getColumnAt(pos)
    if (!column || !this.loadedChunks[key] || this.worldGeneration !== generation) return
    this.emitter.emit('lightUpdate', { x: pos.x, z: pos.z, chunk: column.toJson(), sections })
  }

  seedFrom (bot, packet) {
    // (the world's sea level, which the snow line goes by: CommonPlayerSpawnInfo.seaLevel)
    const seaLevel = packet.worldState?.seaLevel ?? packet.seaLevel
    if (typeof seaLevel === 'number') {
      bot.viewerSeaLevel = seaLevel
      this.emitter.emit('seaLevel', { seaLevel })
    }
    const seed = hashedSeedOf(packet.worldState?.hashedSeed ?? packet.hashedSeed)
    if (seed === undefined) return
    bot.viewerBiomeSeed = seed
    this.emitter.emit('biomeSeed', { hashedSeed: String(seed) })
  }

  removeListenersFromBot (bot) {
    if (this.lightListeners[bot.username]) {
      bot._client.removeListener('update_light', this.lightListeners[bot.username])
      delete this.lightListeners[bot.username]
    }
    for (const [name, listener] of Object.entries(this.packetListeners[bot.username] ?? {})) bot._client.removeListener(name, listener)
    delete this.packetListeners[bot.username]
    this.forgetSelf[bot.username]?.()
    delete this.forgetSelf[bot.username]
    for (const [evt, listener] of Object.entries(this.listeners[bot.username])) {
      bot.removeListener(evt, listener)
    }
    delete this.listeners[bot.username]
  }

  async init (pos) {
    const [botX, botZ] = chunkPos(pos)

    const positions = []
    spiral(this.viewDistance * 2 + 2, this.viewDistance * 2 + 2, (x, z) => {
      const p = new Vec3((botX + x) * 16, 0, (botZ + z) * 16)
      positions.push(p)
    })

    this.lastPos.update(pos)
    await this._loadChunks(positions)
  }

  async _loadChunks (positions, sliceSize = 5, waitTime = 0) {
    for (let i = 0; i < positions.length; i += sliceSize) {
      await new Promise((resolve) => setTimeout(resolve, waitTime))
      await Promise.all(positions.slice(i, i + sliceSize).map(p => this.loadChunk(p)))
    }
  }

  setWorld (world) {
    this.world = world
    this.worldGeneration++
  }

  async loadChunk (pos) {
    const [botX, botZ] = chunkPos(this.lastPos)
    if (new ViewArea(botX, botZ, this.viewDistance).contains(Math.floor(pos.x / 16), Math.floor(pos.z / 16))) {
      const key = `${pos.x},${pos.z}`
      const token = ++this.nextLoadToken
      const generation = this.worldGeneration
      this.pendingLoads[key] = token
      const column = await this.world.getColumnAt(pos)
      if (this.pendingLoads[key] !== token || this.worldGeneration !== generation) return
      delete this.pendingLoads[key]
      if (column) {
        const chunk = column.toJson()
        this.emitter.emit('loadChunk', { x: pos.x, z: pos.z, chunk })
        this.loadedChunks[key] = true
        if (this.options.blockEntities) this._emitBlockEntities(pos, column)
        this._lookUpHeads(pos, column)
      }
    }
  }

  // The heads in a loaded column whose skins are to be looked up (lookUpProfiles)
  _lookUpHeads (pos, column) {
    if (!this.options.lookUpProfiles) return
    for (const [key, nbt] of Object.entries(column.blockEntities ?? {})) {
      const data = plain(nbt)
      if (!profileKey(data?.profile)) continue
      const [x, y, z] = key.split(',').map(Number)
      const at = typeof data.x === 'number' ? { x: data.x, y: data.y, z: data.z } : { x: pos.x + (x & 15), y, z: pos.z + (z & 15) }
      this._lookUpHead(at, nbt)
    }
  }

  // A head's data again once its profile's skin has been looked up (lookUpProfiles)
  _lookUpHead (pos, nbt) {
    if (!this.options.lookUpProfiles) return
    const data = plain(nbt)
    if (!profileKey(data?.profile)) return
    lookUpProfile(data.profile).then((profile) => {
      if (profile.properties) this.emitter.emit('blockEntityData', { pos: { x: pos.x, y: pos.y, z: pos.z }, data: { ...data, profile } })
    })
  }

  // An entity again once the skins of the heads it wears or holds have been looked up (lookUpProfiles)
  _lookUpWorn (bot, description) {
    if (!this.options.lookUpProfiles || !Array.isArray(description?.equipment)) return
    const waiting = description.equipment.filter((item) => profileKey(item?.profile)).map((item) => lookUpProfile(item.profile))
    if (waiting.length === 0) return
    Promise.all(waiting).then((found) => {
      const e = bot.entities[description.id]
      if (e && found.some((profile) => profile.properties)) this.emitter.emit('entity', { id: e.id, equipment: e === bot.entity ? ownEquipment(bot) : entityEquipment(bot.registry, e) })
    })
  }

  _emitBlockEntities (pos, column) {
    if (this.lightWorld) {
      // the palette-aware scan: reads only the sections that hold such a block
      for (const found of this.lightWorld.blockEntitiesIn(pos.x, pos.z, isBlockEntity)) {
        // (what the block entities hold, from the bot's own column: the copy has only what it was made with)
        const data = holdsData(found.name) ? column.getBlockEntity?.(new Vec3(found.pos.x - pos.x, found.pos.y, found.pos.z - pos.z)) : undefined
        if (data) found.data = data
        else delete found.data
        this.emitter.emit('blockEntity', found)
      }
      return
    }
    // The column knows its own vertical extent (-64..319 in current overworlds; 0..255 before 1.18)
    const minY = column.minY ?? 0
    const maxY = minY + (column.worldHeight ?? 256)
    for (let y = minY; y < maxY; y++) {
      for (let localX = 0; localX < 16; localX++) {
        for (let localZ = 0; localZ < 16; localZ++) {
          try {
            const block = column.getBlock(new Vec3(localX, y, localZ))
            if (block && isBlockEntity(block.name)) {
              const worldPos = { x: pos.x + localX, y, z: pos.z + localZ }
              const properties = block.getProperties ? block.getProperties() : {}
              this.emitter.emit('blockEntity', { pos: worldPos, name: block.name, properties, ...(block.entity && holdsData(block.name) ? { data: block.entity } : {}) })
            }
          } catch (e) {
            // Some versions have restricted y ranges; skip invalid positions silently
          }
        }
      }
    }
  }

  unloadChunk (pos) {
    this.emitter.emit('unloadChunk', { x: pos.x, z: pos.z })
    delete this.loadedChunks[`${pos.x},${pos.z}`]
    delete this.pendingLoads[`${pos.x},${pos.z}`]
  }

  // See farther or less far from now on (in chunks): columns are loaded or unloaded to suit
  async setViewDistance (viewDistance) {
    if (checkedViewDistance(viewDistance) === this.viewDistance) return
    this.viewDistance = viewDistance
    await this.updatePosition(this.lastPos.clone(), true)
  }

  async updatePosition (pos, force = false) {
    const [lastX, lastZ] = chunkPos(this.lastPos)
    const [botX, botZ] = chunkPos(pos)
    if (lastX !== botX || lastZ !== botZ || force) {
      const newView = new ViewArea(botX, botZ, this.viewDistance)
      for (const coords of Object.keys(this.loadedChunks)) {
        const x = parseInt(coords.split(',')[0])
        const z = parseInt(coords.split(',')[1])
        const p = new Vec3(x, 0, z)
        if (!newView.contains(Math.floor(x / 16), Math.floor(z / 16))) {
          this.unloadChunk(p)
        }
      }
      const positions = []
      spiral(this.viewDistance * 2 + 2, this.viewDistance * 2 + 2, (x, z) => {
        const p = new Vec3((botX + x) * 16, 0, (botZ + z) * 16)
        if (!this.loadedChunks[`${p.x},${p.z}`]) {
          positions.push(p)
        }
      })
      this.lastPos.update(pos)
      await this._loadChunks(positions)
    } else {
      this.lastPos.update(pos)
    }
  }
}

module.exports = { shownItem, droppedItem, entityLook, bedFacing, swingPace, serverParticle, rememberTicking, lookUpProfile, withKnownProfile, knownProfiles, entityNameTag, defaultSkin, WorldView, lightSections }
