const EventEmitter = require('events')
const { WorldView } = require('../viewer')
const { checkedViewDistance } = require('../viewer/lib/simpleUtils')

// `host` limits the interface the server listens on (e.g. '127.0.0.1' behind a proxy); all interfaces by default.
// The game's own data, all optional, as lib/renderProcess.js takes it: `models` the path of the models file
// (viewer/lib/gameModels.js; the page fetches it), `timeline` and `moon` the day and moon timelines,
// `dimension` the dimension type (`dimensions` all of them by name, for a bot that changes dimension), `biomes`
// the biome files by name. Without them the page draws the
// built-in shapes in constant daylight.
module.exports = (bot, { viewDistance = 6, firstPerson = false, port = 3000, prefix = '', host, models, timeline, moon, dimension, dimensions, biomes, lookUpProfiles = false }) => {
  // (the world's ticking state comes when the bot joins: remember it for the viewers to come)
  require('../viewer/lib/worldView').rememberTicking(bot)
  const express = require('express')
  const { pageSetup, botEnvironment, serveModels } = require('./webGameData')
  const { getVersion } = require('../viewer/lib/version')

  const app = express()
  const http = require('http').createServer(app)

  const io = require('socket.io')(http, { path: prefix + '/socket.io' })

  const { setupRoutes } = require('./common')
  setupRoutes(app, prefix)
  // The models are read here too: which blocks the bot's side sends as block entities depends on them
  if (serveModels(app, prefix, models)) require('../viewer/lib/gameModels').loadGameModels(models)
  checkedViewDistance(viewDistance)
  const setup = pageSetup({ timeline, dimension, dimensions, biomes, viewDistance }, getVersion(bot.version))

  // Proxies player skins and capes for the browser (textures.minecraft.net
  // sends no CORS headers). Only that host, by texture hash, so it can't be
  // used as an open proxy.
  app.get(prefix + '/texture/:hash([0-9a-f]+)', async (req, res) => {
    try {
      const texture = await fetch(`https://textures.minecraft.net/texture/${req.params.hash}`)
      if (!texture.ok) return res.sendStatus(texture.status === 404 ? 404 : 502)
      res.type('png').send(Buffer.from(await texture.arrayBuffer()))
    } catch (err) {
      res.sendStatus(502)
    }
  })

  const sockets = []
  const worldViews = new Set()
  const primitives = {}

  bot.viewer = new EventEmitter()

  // How far to see from now on, in chunks, for every page that is open and those to come
  bot.viewer.setViewDistance = (distance) => {
    viewDistance = checkedViewDistance(distance)
    setup.fogDistance = viewDistance * 16
    for (const socket of sockets) socket.emit('viewDistance', { fogDistance: setup.fogDistance })
    return Promise.all([...worldViews].map(worldView => worldView.setViewDistance(viewDistance)))
  }

  bot.viewer.erase = (id) => {
    delete primitives[id]
    for (const socket of sockets) {
      socket.emit('primitive', { id })
    }
  }

  bot.viewer.drawBoxGrid = (id, start, end, color = 'aqua') => {
    primitives[id] = { type: 'boxgrid', id, start, end, color }
    for (const socket of sockets) {
      socket.emit('primitive', primitives[id])
    }
  }

  bot.viewer.drawLine = (id, points, color = 0xff0000) => {
    primitives[id] = { type: 'line', id, points, color }
    for (const socket of sockets) {
      socket.emit('primitive', primitives[id])
    }
  }

  bot.viewer.drawPoints = (id, points, color = 0xff0000, size = 5) => {
    primitives[id] = { type: 'points', id, points, color, size }
    for (const socket of sockets) {
      socket.emit('primitive', primitives[id])
    }
  }

  io.on('connection', (socket) => {
    socket.emit('version', bot.version)
    // (before the world: the biome colours must be in place when the first columns are meshed)
    socket.emit('setup', { ...setup, firstPerson })
    const sendEnvironment = () => socket.emit('environment', botEnvironment(bot, moon))
    sendEnvironment()
    sockets.push(socket)

    // (seen from outside, the bot is drawn as any player is: dressed, holding what it holds, striking)
    const worldView = new WorldView(bot.world, viewDistance, bot.entity.position, socket, { self: !firstPerson, lookUpProfiles })
    worldViews.add(worldView)
    worldView.init(bot.entity.position)

    worldView.on('blockClicked', (block, face, button) => {
      bot.viewer.emit('blockClicked', block, face, button)
    })

    for (const id in primitives) {
      socket.emit('primitive', primitives[id])
    }

    function botPosition () {
      const packet = { pos: bot.entity.position, yaw: bot.entity.yaw }
      if (firstPerson) {
        packet.pitch = bot.entity.pitch
      }
      socket.emit('position', packet)
      worldView.updatePosition(bot.entity.position)
    }

    bot.on('move', botPosition)
    // the server sends the time every second; the weather when it changes
    bot.on('time', sendEnvironment)
    bot.on('weatherUpdate', sendEnvironment)
    // (and at once in another dimension)
    bot.on('respawn', sendEnvironment)
    worldView.listenToBot(bot)
    socket.on('disconnect', () => {
      bot.removeListener('move', botPosition)
      bot.removeListener('time', sendEnvironment)
      bot.removeListener('weatherUpdate', sendEnvironment)
      bot.removeListener('respawn', sendEnvironment)
      worldView.removeListenersFromBot(bot)
      worldViews.delete(worldView)
      sockets.splice(sockets.indexOf(socket), 1)
    })
  })

  http.listen(port, host, () => {
    console.log(`Prismarine viewer web server running on ${host ?? '*'}:${port}`)
  })

  bot.viewer.close = () => {
    http.close()
    for (const socket of sockets) {
      socket.disconnect()
    }
  }
}
