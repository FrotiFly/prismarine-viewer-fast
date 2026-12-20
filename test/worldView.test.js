/**
 * @jest-environment node
 */
/* eslint-env jest */

const EventEmitter = require('events')
const { Vec3 } = require('vec3')
const { WorldView, shownItem, droppedItem, entityLook, bedFacing, swingPace } = require('../viewer/lib/worldView')
const { swingTicks } = require('../viewer/lib/entities')

// A world whose getColumnAt stays pending until the test resolves it, so a load can be left in
// flight while the column is unloaded or the world is replaced.
function deferredWorld (name) {
  const pending = []
  return {
    pending,
    getColumnAt () {
      return new Promise(resolve => pending.push(() => resolve({ toJson: () => name })))
    }
  }
}

function setup () {
  const oldWorld = deferredWorld('old')
  const bot = new EventEmitter()
  bot.username = 'bot'
  bot.entities = {}
  bot.world = oldWorld
  const view = new WorldView(oldWorld, 4, new Vec3(0, 0, 0))
  const events = []
  view.on('loadChunk', ({ x, z, chunk }) => events.push(['load', x, z, chunk]))
  view.on('unloadChunk', ({ x, z }) => events.push(['unload', x, z]))
  view.listenToBot(bot)
  return { bot, view, events, oldWorld }
}

const pos = new Vec3(0, 0, 0)
const flush = () => new Promise(resolve => setImmediate(resolve))

describe('WorldView in-flight chunk loads', () => {
  it('drops a load that finishes after its column was unloaded', async () => {
    const { bot, view, events, oldWorld } = setup()
    bot.emit('chunkColumnLoad', pos)
    bot.emit('chunkColumnUnload', pos)
    oldWorld.pending[0]()
    await flush()
    expect(events).toEqual([['unload', 0, 0]])
    expect(view.loadedChunks['0,0']).toBeUndefined()
  })

  it('drops a load from the world the bot left across a transfer', async () => {
    const { bot, view, events, oldWorld } = setup()
    bot.emit('chunkColumnLoad', pos)
    bot.emit('chunkColumnUnload', pos)
    const newWorld = deferredWorld('new')
    bot.world = newWorld
    bot.emit('login')
    bot.emit('chunkColumnLoad', pos)
    newWorld.pending[0]()
    oldWorld.pending[0]()
    await flush()
    expect(events).toEqual([['unload', 0, 0], ['load', 0, 0, 'new']])
    expect(view.loadedChunks['0,0']).toBe(true)
  })

  it('drops a load that was superseded by a newer load of the same column', async () => {
    const { bot, events, oldWorld } = setup()
    bot.emit('chunkColumnLoad', pos)
    bot.emit('chunkColumnLoad', pos)
    oldWorld.pending[1]()
    oldWorld.pending[0]()
    await flush()
    expect(events).toEqual([['load', 0, 0, 'old']])
  })

  it('still loads a column when nothing intervenes', async () => {
    const { bot, view, events, oldWorld } = setup()
    bot.emit('chunkColumnLoad', pos)
    oldWorld.pending[0]()
    await flush()
    expect(events).toEqual([['load', 0, 0, 'old']])
    expect(view.loadedChunks['0,0']).toBe(true)
  })
})

describe('what WorldView tells of entities and blocks', () => {
  const registry = { entitiesByName: { player: { metadataKeys: ['shared_flags', 'living_entity_flags'] } }, items: { 896: { name: 'arrow' }, 900: { name: 'firework_rocket' } } }
  function watched (options) {
    const { bot } = setup()
    Object.assign(bot, { registry, players: {}, _client: new EventEmitter(), version: '1.21.4' })
    bot.entity = { id: 1, name: 'player', username: 'bot', position: pos, equipment: [], metadata: [] }
    bot.entities = { 1: bot.entity, 2: { id: 2, name: 'player', username: 'Ada', position: pos, equipment: [{ name: 'iron_sword' }], metadata: [2] } }
    bot._client.write = jest.fn()
    const view = new WorldView(bot.world, 4, pos, null, options)
    const told = []
    for (const name of ['entity', 'blockAction']) view.on(name, data => told.push({ name, ...data }))
    view.listenToBot(bot)
    return { bot, view, told }
  }

  it('an entity with what it holds, how it stands and its name', () => {
    const { told } = watched()
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ id: 2, equipment: ['iron_sword', null, null, null, null, null, null, null], meta: { shared_flags: 2 }, nameTag: { text: [{ text: 'Ada' }] } })
  })

  it('swings of either hand, being hurt, dying, and what blocks do', () => {
    const { bot, view, told } = watched()
    told.length = 0
    bot._client.emit('animation', { entityId: 2, animation: 0 })
    bot._client.emit('animation', { entityId: 2, animation: 3 })
    bot._client.emit('animation', { entityId: 2, animation: 4 }) // a critical hit's sparks: no swing
    bot._client.emit('animation', { entityId: 1, animation: 0 }) // the bot itself is not drawn
    bot.emit('entityHurt', bot.entities[2])
    bot.emit('entityDead', bot.entities[2])
    bot._client.emit('block_action', { location: { x: 1, y: 2, z: 3 }, byte1: 1, byte2: 1, blockId: 9 })
    expect(told).toEqual([
      { name: 'entity', id: 2, swing: 'main' }, { name: 'entity', id: 2, swing: 'off' },
      { name: 'entity', id: 2, hurt: true }, { name: 'entity', id: 2, dead: true },
      { name: 'blockAction', pos: { x: 1, y: 2, z: 3 }, action: 1, param: 1 }
    ])
    view.removeListenersFromBot(bot)
    expect(bot._client.listenerCount('animation') + bot._client.listenerCount('block_action')).toBe(0)
    expect(bot.listenerCount('entityHurt')).toBe(1) // (the view setup() made)
  })

  it('with `self`, the bot as the others see it: its own swings too', () => {
    const { bot, view, told } = watched({ self: true })
    const write = bot._client.write
    expect(told.map(({ id }) => id)).toEqual([1, 2])
    told.length = 0
    bot.heldItem = { name: 'torch' }
    bot.emit('heldItemChanged', bot.heldItem)
    bot._client.write('arm_animation', { hand: 0 })
    expect(told[0].equipment[0]).toBe('torch')
    expect(told[1]).toEqual({ name: 'entity', id: 1, swing: 'main' })
    // it dies and comes back: what lay there is gone and it stands again
    told.length = 0
    bot.emit('entityDead', bot.entity)
    bot.entity = bot.entities[1] = { ...bot.entity, id: 7 }
    bot.emit('spawn')
    expect(told.map(({ id, dead, delete: gone, username }) => [id, dead ?? gone ?? username])).toEqual([[1, true], [1, true], [7, 'bot']])
    view.removeListenersFromBot(bot)
    expect(bot._client.write).not.toBe(write)
    told.length = 0
    bot._client.write('arm_animation', { hand: 0 })
    expect(told).toEqual([])
  })

  it('items with what of their components shows', () => {
    expect(shownItem({ name: 'dirt', components: [] }, registry)).toBe('dirt')
    expect(shownItem(null, registry)).toBe(null)
    const components = [{ type: 'dyed_color', data: 255 }, { type: 'trim', data: { material: { materialId: 4 }, pattern: { patternId: 1 } } }]
    expect(shownItem({ name: 'leather_boots', components }, registry)).toEqual({ name: 'leather_boots', dye: 255, trim: { material: 4, pattern: 1 } })
    const loaded = (itemId) => shownItem({ name: 'crossbow', components: [{ type: 'charged_projectiles', data: { projectiles: [{ itemId }] } }] }, registry).charged
    expect([loaded(896), loaded(900)]).toEqual(['arrow', 'rocket'])
    // (before components)
    expect(shownItem({ name: 'leather_boots', nbt: { value: { display: { value: { color: { value: 0xff0000 } } } } } }, registry)).toEqual({ name: 'leather_boots', dye: 0xff0000 })
  })

  test('a swing is quicker with haste (or conduit power, the greater of the two) and slower with mining fatigue', () => {
    const bot = { registry: { effectsByName: { haste: { id: 3 }, mining_fatigue: { id: 4 }, conduit_power: { id: 29 } } } }
    expect(swingPace(bot, { effects: { 3: { amplifier: 1 }, 29: { amplifier: 2 } } })).toEqual({ swingHaste: 2 })
    expect(swingPace(bot, { effects: { 4: { amplifier: 0 } } })).toEqual({ swingFatigue: 0 })
    expect(swingPace(bot, { effects: {} })).toEqual({})
    // (LivingEntity.getCurrentSwingDuration: haste first)
    expect(swingTicks(6, { swingHaste: 1 })).toBe(4)
    expect(swingTicks(6, { swingFatigue: 2 })).toBe(12)
    expect(swingTicks(6, { swingHaste: 0, swingFatigue: 2 })).toBe(5)
    expect(swingTicks(6, { swingHaste: 200 })).toBe(1)
    expect(swingTicks(6)).toBe(6)
  })

  test('one asleep lies the way the bed at their sleeping place faces; anywhere else, in no bed', () => {
    const blocks = { '1,64,2': { name: 'red_bed', getProperties: () => ({ facing: 'east', part: 'head' }) }, '5,64,5': { name: 'stone' } }
    const bot = { registry: { entitiesByName: { villager: { metadataKeys: ['pose', 'sleeping_pos'] } } }, blockAt: (at) => blocks[`${at.x},${at.y},${at.z}`] ?? null }
    expect(bedFacing(bot, { name: 'villager', metadata: [2, { x: 1, y: 64, z: 2 }] })).toBe('east')
    expect(bedFacing(bot, { name: 'villager', metadata: [2, { x: 5, y: 64, z: 5 }] })).toBe(null)
    expect(bedFacing(bot, { name: 'villager', metadata: [0, undefined] })).toBe(null)
    expect(bedFacing(bot, { name: 'arrow', metadata: [] })).toBe(null)
  })

  test('a dropped item and a framed one say whether they glint, from their slot', () => {
    const items = { entitiesByName: { item: { metadataKeys: ['shared_flags', 'item'] }, item_frame: { metadataKeys: ['shared_flags', 'item', 'rotation'] } }, items: { 7: { name: 'iron_sword' } } }
    const slot = (components) => ({ itemId: 7, itemCount: 1, components })
    const enchanted = [{ type: 'enchantments', data: { enchantments: [{ id: 1, level: 1 }] } }]
    expect(droppedItem(items, { name: 'item', metadata: [0, slot(enchanted)] })).toEqual({ itemName: 'iron_sword', itemCount: 1, itemId: 7, itemGlint: true })
    expect(droppedItem(items, { name: 'item', metadata: [0, slot([])] })).toEqual({ itemName: 'iron_sword', itemCount: 1, itemId: 7 })
    expect(entityLook(items, { name: 'item_frame', metadata: [0, slot([{ type: 'enchantment_glint_override', data: true }]), 0] })).toMatchObject({ frameItem: 'iron_sword', frameGlint: true })
    expect(entityLook(items, { name: 'item_frame', metadata: [0, slot([]), 0] })).not.toHaveProperty('frameGlint')
    // (and their patterns and base colour)
    const patterned = [{ type: 'base_color', data: 'red' }, { type: 'banner_patterns', data: { layers: [{ pattern: { patternId: 2 }, colorId: 4 }] } }]
    expect(droppedItem(items, { name: 'item', metadata: [0, slot(patterned)] }).itemLook).toEqual({ base: 'red', patterns: [{ id: 2, color: 'yellow' }] })
    expect(entityLook(items, { name: 'item_frame', metadata: [0, slot(patterned), 0] }).frameLook).toEqual({ base: 'red', patterns: [{ id: 2, color: 'yellow' }] })
  })

  test('a shield or banner says its patterns (by their number in the registry, or given whole) and base colour', () => {
    const components = [
      { type: 'base_color', data: 'blue' },
      { type: 'banner_patterns', data: { layers: [{ pattern: { patternId: 7 }, colorId: 0 }, { pattern: { data: { assetId: 'minecraft:creeper', translationKey: 'x' } }, colorId: 15 }] } }
    ]
    expect(shownItem({ name: 'shield', components }, registry)).toEqual({ name: 'shield', base: 'blue', patterns: [{ id: 7, color: 'white' }, { asset: 'minecraft:creeper', color: 'black' }] })
  })

  test('a shield as items kept it before 1.20.5: its base colour by number, its patterns by code', () => {
    const nbt = { type: 'compound', name: '', value: { BlockEntityTag: { type: 'compound', value: { Base: { type: 'int', value: 11 }, Patterns: { type: 'list', value: { type: 'compound', value: [{ Pattern: { type: 'string', value: 'cr' }, Color: { type: 'int', value: 4 } }] } } } } } }
    expect(shownItem({ name: 'shield', nbt }, registry)).toEqual({ name: 'shield', base: 'blue', patterns: [{ pattern: 'cross', color: 'yellow' }] })
  })

  test('a player head says its profile, as a block entity has it', () => {
    const components = [{ type: 'profile', data: { type: 'partial', uuid: '00000001-0000-0002-0000-000300000004', properties: [], skinPatch: { body: 'entity/player/wide/ari' } } }]
    expect(shownItem({ name: 'player_head', components }, registry)).toEqual({ name: 'player_head', profile: { id: '00000001-0000-0002-0000-000300000004', texture: 'entity/player/wide/ari' } })
  })

  test('whether an item glints: enchanted, or told to glint or not; else nothing said', () => {
    const enchanted = { type: 'enchantments', data: { enchantments: [{ id: 12, level: 2 }] } }
    expect(shownItem({ name: 'iron_sword', components: [enchanted] }, registry)).toEqual({ name: 'iron_sword', glint: true })
    expect(shownItem({ name: 'iron_sword', components: [enchanted, { type: 'enchantment_glint_override', data: false }] }, registry)).toEqual({ name: 'iron_sword', glint: false })
    expect(shownItem({ name: 'iron_sword', components: [{ type: 'enchantment_glint_override', data: true }] }, registry)).toEqual({ name: 'iron_sword', glint: true })
    expect(shownItem({ name: 'iron_sword', components: [{ type: 'enchantments', data: { enchantments: [] } }] }, registry)).toBe('iron_sword')
    // (before components: the item's NBT lists its enchantments)
    expect(shownItem({ name: 'iron_sword', nbt: { value: { Enchantments: { value: { value: [{ id: { value: 'minecraft:sharpness' } }] } } } } }, registry)).toEqual({ name: 'iron_sword', glint: true })
  })
})

describe('the swirls of the effects an entity is under (LivingEntity.tickEffects)', () => {
  test('are carried with its look, each particle by kind and what it carries, and whether they are faint', () => {
    const registry = { entitiesByName: { zombie: { metadataKeys: ['shared_flags', 'effect_particles', 'effect_ambience'] } }, particles: { 21: { name: 'entity_effect' } } }
    const { meta } = entityLook(registry, { name: 'zombie', metadata: [0, [{ type: 'entity_effect', data: -16711681 }, { type: 21, data: 255 }], true] })
    expect(meta.effect_particles).toEqual([{ kind: 'entity_effect', data: -16711681 }, { kind: 'entity_effect', data: 255 }])
    expect(meta.effect_ambience).toBe(true)
  })
})

describe('looking up the skin of a player head (ResolvableProfile.resolveProfile, lookUpProfiles)', () => {
  const { lookUpProfile, withKnownProfile, knownProfiles } = require('../viewer/lib/worldView')
  const textures = [{ name: 'textures', value: 'eyJ0ZXh0dXJlcyI6e319' }]

  test('by name, through the id it is known by, once for each name', async () => {
    knownProfiles.clear()
    const asked = []
    const get = async (url) => {
      asked.push(url)
      if (url.includes('/users/profiles/minecraft/Someone')) return { id: '0123456789abcdef0123456789abcdef', name: 'Someone' }
      if (url.endsWith('/session/minecraft/profile/0123456789abcdef0123456789abcdef')) return { id: '0123456789abcdef0123456789abcdef', properties: [...textures, { name: 'other', value: 'x' }] }
      return null
    }
    expect(await lookUpProfile({ name: 'Someone' }, get)).toEqual({ name: 'Someone', properties: textures })
    expect(await lookUpProfile({ name: 'someone' }, get)).toEqual({ name: 'someone', properties: textures })
    expect(asked.length).toBe(2)
    // (and what an item's look says from then on)
    expect(withKnownProfile({ name: 'Someone' })).toEqual({ name: 'Someone', properties: textures })
  })

  test('a profile that gives its skin is not looked up; one nobody has stays as it was', async () => {
    knownProfiles.clear()
    let asked = 0
    const get = async () => { asked++; return null }
    expect(await lookUpProfile({ name: 'Someone', texture: 'entity/player/wide/steve' }, get)).toEqual({ name: 'Someone', texture: 'entity/player/wide/steve' })
    expect(asked).toBe(0)
    expect(await lookUpProfile({ name: 'Nobody' }, get)).toEqual({ name: 'Nobody' })
    expect(asked).toBe(1)
  })
})
