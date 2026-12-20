const { Vec3 } = require('vec3')

module.exports = ({ version, world, center = new Vec3(0, 0, 0), viewDistance = 4, port = 3000, host = '0.0.0.0', prefix = '', ready = Promise.resolve() }) => {
  const express = require('express')

  const app = express()
  const http = require('http').createServer(app)

  const io = require('socket.io')(http)

  const { setupRoutes } = require('./common')
  setupRoutes(app, prefix)

  const sockets = []
  const viewer = { world }
  const chunkJsonCache = new Map()

  const cx = Math.floor(center.x / 16)
  const cz = Math.floor(center.z / 16)
  const coords = []
  for (let x = cx - viewDistance; x <= cx + viewDistance; x++) {
    for (let z = cz - viewDistance; z <= cz + viewDistance; z++) {
      const dx = x - cx
      const dz = z - cz
      coords.push([dx * dx + dz * dz, x, z])
    }
  }
  coords.sort((a, b) => a[0] - b[0])

  async function sendChunks (targets) {
    if (targets.length === 0) return
    await ready

    for (let i = 0; i < coords.length; i++) {
      const x = coords[i][1]
      const z = coords[i][2]
      const key = `${x},${z}`
      let chunk = chunkJsonCache.get(key)
      if (!chunk) {
        const column = await viewer.world.getColumn(x, z)
        if (!column) continue
        chunk = column.toJson()
        chunkJsonCache.set(key, chunk)
      }
      const payload = { x: x * 16, z: z * 16, chunk }
      for (const socket of targets) {
        if (socket.connected) socket.emit('loadChunk', payload)
      }
    }
  }

  viewer.update = () => {
    chunkJsonCache.clear()
    sendChunks(sockets)
  }

  io.on('connection', (socket) => {
    socket.emit('version', version)
    sockets.push(socket)

    sendChunks([socket])
    socket.emit('position', { pos: center, addMesh: false })

    socket.on('disconnect', () => {
      const idx = sockets.indexOf(socket)
      if (idx !== -1) sockets.splice(idx, 1)
    })
  })

  http.listen(port, host, () => {
    console.log(`Prismarine viewer web server running on ${host}:${port}`)
  })

  return viewer
}
