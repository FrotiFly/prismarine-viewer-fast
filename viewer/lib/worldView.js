const { spiral, ViewRect, chunkPos } = require('./simpleUtils')
const { Vec3 } = require('vec3')
const EventEmitter = require('events')
const { isBlockEntity } = require('./blockEntities')

// Skin and cape texture URLs of a player entity (textures.minecraft.net on
// online-mode servers); a player without skin data has one of the game's default skins
function playerSkin (bot, e) {
  const skinData = e.username !== undefined && bot.players[e.username]?.skinData
  if (!skinData) return defaultSkin(e.uuid)
  return { skin: skinData.url, skinModel: skinData.model, cape: skinData.capeUrl }
}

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

// A dropped item's stack lives in the entity's metadata, keyed by the raw metadata index.
function droppedItemName (registry, entity) {
  if (entity.name !== 'item' || !entity.metadata) return undefined
  const keys = registry.entitiesByName?.item?.metadataKeys
  const slots = keys ? [entity.metadata[keys.indexOf('item')]] : Object.values(entity.metadata)
  for (const slot of slots) {
    if (!slot || typeof slot !== 'object') continue
    if (slot.present === false || slot.itemCount === 0) continue
    const id = slot.itemId ?? slot.blockId
    if (id === undefined || id < 0) continue
    return registry.items[id]?.name
  }
}

// The entity metadata that decides how an entity is drawn, by the names minecraft-data gives the keys
// (gameModels.js picks the model from them)
const LOOK_KEYS = new Set(['baby', 'wool', 'villager_data', 'variant', 'type_variant', 'type', 'client_flags', 'head_pose', 'body_pose',
  'left_arm_pose', 'right_arm_pose', 'left_leg_pose', 'right_leg_pose', 'rotation', 'painting_variant', 'size'])

// { meta: { key: value }, frameItem } for an entity: its look-deciding metadata and, for an item frame,
// the name of the item in it (null for none). Empty when the entity has no metadata yet.
function entityLook (registry, entity) {
  const keys = registry.entitiesByName?.[entity.name]?.metadataKeys
  if (!keys || !entity.metadata) return {}
  const meta = {}
  let frameItem
  for (let index = 0; index < keys.length; index++) {
    const value = entity.metadata[index]
    if (value === undefined) continue
    if (LOOK_KEYS.has(keys[index])) meta[keys[index]] = value
    if (keys[index] === 'item' && (entity.name === 'item_frame' || entity.name === 'glow_item_frame')) {
      const id = value && typeof value === 'object' && value.itemCount !== 0 && value.present !== false ? (value.itemId ?? value.blockId) : undefined
      frameItem = id === undefined || id < 0 ? null : (registry.items[id]?.name ?? null)
    }
  }
  return frameItem === undefined ? { meta } : { meta, frameItem }
}

// What an entity holds and wears, by mineflayer's slots (0 main hand, 1 off hand, 2 feet, 3 legs,
// 4 chest, 5 head): item names, null for an empty slot. Undefined for an entity with nothing on.
function entityEquipment (entity) {
  if (!entity.equipment || !entity.equipment.some(Boolean)) return undefined
  return Array.from({ length: 6 }, (_, slot) => entity.equipment[slot]?.name ?? null)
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
  constructor (world, viewDistance, position = new Vec3(0, 0, 0), emitter = null, options = {}) {
    super()
    this.options = { blockEntities: true, relight: true, lightPackets: false, ...options }
    this.world = world
    this.viewDistance = viewDistance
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
    this.listeners[bot.username] = {
      // 'move': botPosition,
      entitySpawn: function (e) {
        if (e === bot.entity) return
        worldView.emitter.emit('entity', { id: e.id, name: e.name, pos: e.position, pitch: e.pitch, yaw: e.yaw, headYaw: e.headYaw, width: e.width, height: e.height, username: e.username, riding: !!e.vehicle, itemName: droppedItemName(bot.registry, e), ...entityLook(bot.registry, e), equipment: entityEquipment(e), ...playerSkin(bot, e) })
      },
      entityUpdate: function (e) {
        const itemName = droppedItemName(bot.registry, e)
        if (itemName !== undefined) worldView.emitter.emit('entity', { id: e.id, pos: e.position, itemName })
        else if (e !== bot.entity && e.name !== 'item') {
          // (metadata arrives after the spawn, and changes: a sheep is shorn, a frame is given an item)
          const look = entityLook(bot.registry, e)
          if (look.meta && (Object.keys(look.meta).length > 0 || look.frameItem !== undefined)) worldView.emitter.emit('entity', { id: e.id, ...look })
        }
      },
      entityMoved: function (e) {
        worldView.emitter.emit('entity', { id: e.id, pos: e.position, pitch: e.pitch, yaw: e.yaw, headYaw: e.headYaw })
      },
      entityEquip: function (e) {
        if (e !== bot.entity) worldView.emitter.emit('entity', { id: e.id, equipment: Array.from({ length: 6 }, (_, slot) => e.equipment[slot]?.name ?? null) })
      },
      entityAttach: function (e) {
        worldView.emitter.emit('entity', { id: e.id, riding: true })
      },
      entityDetach: function (e) {
        worldView.emitter.emit('entity', { id: e.id, riding: false })
      },
      entityHurt: function (e) {
        worldView.emitter.emit('entity', { id: e.id, hurt: true })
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
          worldView.emitter.emit('blockEntity', { pos: newBlock.position, name: newBlock.name, properties })
        }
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

    for (const id in bot.entities) {
      const e = bot.entities[id]
      if (e && e !== bot.entity) {
        this.emitter.emit('entity', { id: e.id, name: e.name, pos: e.position, pitch: e.pitch, yaw: e.yaw, headYaw: e.headYaw, width: e.width, height: e.height, username: e.username, riding: !!e.vehicle, itemName: droppedItemName(bot.registry, e), ...entityLook(bot.registry, e), equipment: entityEquipment(e), ...playerSkin(bot, e) })
      }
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

  removeListenersFromBot (bot) {
    if (this.lightListeners[bot.username]) {
      bot._client.removeListener('update_light', this.lightListeners[bot.username])
      delete this.lightListeners[bot.username]
    }
    for (const [evt, listener] of Object.entries(this.listeners[bot.username])) {
      bot.removeListener(evt, listener)
    }
    delete this.listeners[bot.username]
  }

  async init (pos) {
    const [botX, botZ] = chunkPos(pos)

    const positions = []
    spiral(this.viewDistance * 2, this.viewDistance * 2, (x, z) => {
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
    const dx = Math.abs(botX - Math.floor(pos.x / 16))
    const dz = Math.abs(botZ - Math.floor(pos.z / 16))
    if (dx < this.viewDistance && dz < this.viewDistance) {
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
      }
    }
  }

  _emitBlockEntities (pos, column) {
    if (this.lightWorld) {
      // the palette-aware scan: reads only the sections that hold such a block
      for (const found of this.lightWorld.blockEntitiesIn(pos.x, pos.z, isBlockEntity)) this.emitter.emit('blockEntity', found)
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
              this.emitter.emit('blockEntity', { pos: worldPos, name: block.name, properties })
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

  async updatePosition (pos, force = false) {
    const [lastX, lastZ] = chunkPos(this.lastPos)
    const [botX, botZ] = chunkPos(pos)
    if (lastX !== botX || lastZ !== botZ || force) {
      const newView = new ViewRect(botX, botZ, this.viewDistance)
      for (const coords of Object.keys(this.loadedChunks)) {
        const x = parseInt(coords.split(',')[0])
        const z = parseInt(coords.split(',')[1])
        const p = new Vec3(x, 0, z)
        if (!newView.contains(Math.floor(x / 16), Math.floor(z / 16))) {
          this.unloadChunk(p)
        }
      }
      const positions = []
      spiral(this.viewDistance * 2, this.viewDistance * 2, (x, z) => {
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

module.exports = { defaultSkin, WorldView, lightSections }
