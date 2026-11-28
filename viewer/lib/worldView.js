const { precipitationKind } = require('./precipitation.core')
const { spiral, ViewRect, chunkPos } = require('./simpleUtils')
const { Vec3 } = require('vec3')
const EventEmitter = require('events')
const { isBlockEntity } = require('./blockEntities')

// Skin and cape texture URLs of a player entity (textures.minecraft.net on
// online-mode servers); nothing for other entities or players without skin data
function playerSkin (bot, e) {
  const skinData = e.username !== undefined && bot.players[e.username]?.skinData
  if (!skinData) return { skinModel: defaultSkinModel(e.uuid) }
  return { skin: skinData.url, skinModel: skinData.model, cape: skinData.capeUrl }
}

// Vanilla's DefaultPlayerSkin: a player without skin data is Alex when the Java hashCode of
// their UUID is odd, which is the xor of the lowest bit of each 32-bit quarter.
function defaultSkinModel (uuid) {
  if (typeof uuid !== 'string') return undefined
  const hex = uuid.replace(/-/g, '')
  if (hex.length !== 32) return undefined
  const odd = [7, 15, 23, 31].reduce((acc, i) => acc ^ parseInt(hex[i], 16), 0) & 1
  return odd ? 'slim' : undefined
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
  constructor (world, viewDistance, position = new Vec3(0, 0, 0), emitter = null) {
    super()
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
    this.columnTops = {}
    this.registry = null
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
        worldView.emitter.emit('entity', { id: e.id, name: e.name, pos: e.position, width: e.width, height: e.height, username: e.username, riding: !!e.vehicle, itemName: droppedItemName(bot.registry, e), ...playerSkin(bot, e) })
      },
      entityUpdate: function (e) {
        const itemName = droppedItemName(bot.registry, e)
        if (itemName !== undefined) worldView.emitter.emit('entity', { id: e.id, pos: e.position, itemName })
      },
      entityMoved: function (e) {
        worldView.emitter.emit('entity', { id: e.id, pos: e.position, pitch: e.pitch, yaw: e.yaw })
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
        worldView.columnTops = {}
        worldView.unloadChunk(pos)
      },
      // A dimension change or server transfer unloads every column (each arrives above as a
      // chunkColumnUnload) and may replace bot.world with a fresh object; follow it so chunks that
      // load afterwards are read from the world the bot is now in, not the one it left.
      login: function () {
        worldView.setWorld(bot.world)
      },
      blockUpdate: function (oldBlock, newBlock) {
        delete worldView.columnTops[`${oldBlock.position.x},${oldBlock.position.z}`]
        const stateId = newBlock.stateId ? newBlock.stateId : ((newBlock.type << 4) | newBlock.metadata)
        if (worldView.lightWorld && worldView.lightWorld.columnAt(oldBlock.position.x, oldBlock.position.z)?.skyLightSections) {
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

    this.registry = bot.registry
    this.columnTops = {}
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
        worldView.updateLight(new Vec3(packet.chunkX * 16, 0, packet.chunkZ * 16),
          lightSections(packet.skyLightMask, packet.blockLightMask, packet.emptySkyLightMask, packet.emptyBlockLightMask))
      }
      bot._client.on('update_light', this.lightListeners[bot.username])
    }

    for (const id in bot.entities) {
      const e = bot.entities[id]
      if (e && e !== bot.entity) {
        this.emitter.emit('entity', { id: e.id, name: e.name, pos: e.position, width: e.width, height: e.height, username: e.username, riding: !!e.vehicle, itemName: droppedItemName(bot.registry, e), ...playerSkin(bot, e) })
      }
    }
  }

  // The terrain top of a column (the first y above every block that stops motion or holds fluid: the
  // game's MOTION_BLOCKING heightmap) and what falls there ('none', 'rain' or 'snow', by biome).
  // Cached per column until a block in it changes. null where nothing is loaded.
  precipitationAt (x, z) {
    const key = `${x},${z}`
    if (this.columnTops[key] !== undefined) return this.columnTops[key]
    let result = null
    try {
      const column = this.world.getColumn(Math.floor(x / 16), Math.floor(z / 16))
      if (column && this.registry) {
        const minY = column.minY ?? 0
        const lx = x & 15
        const lz = z & 15
        let top = minY
        for (let y = minY + (column.worldHeight ?? 256) - 1; y >= minY; y--) {
          // an empty section holds nothing to stop the rain
          if ((y & 15) === 15 && !column.sections[(y - minY) >> 4]) { y -= 15; continue }
          const stateId = column.getBlockStateId(new Vec3(lx, y, lz))
          if (stateId === 0) continue
          const block = this.registry.blocksByStateId[stateId]
          if (block && (block.boundingBox === 'block' || block.name === 'water' || block.name === 'lava')) { top = y + 1; break }
        }
        const biome = this.registry.biomes[column.getBiome(new Vec3(lx, Math.max(minY, top - 1), lz))]
        result = { top, kind: precipitationKind(biome) }
      }
    } catch (err) {
      result = null
    }
    if (result) this.columnTops[key] = result
    return result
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
        this._emitBlockEntities(pos, column)
      }
    }
  }

  _emitBlockEntities (pos, column) {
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

module.exports = { WorldView, lightSections }
