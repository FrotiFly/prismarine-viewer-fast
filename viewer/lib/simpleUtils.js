function getBufferFromStream (stream) {
  return new Promise(
    (resolve, reject) => {
      let buffer = Buffer.from([])
      stream.on('data', buf => {
        buffer = Buffer.concat([buffer, buf])
      })
      stream.on('end', () => resolve(buffer))
      stream.on('error', reject)
    }
  )
}

function spiral (X, Y, fun) { // TODO: move that to spiralloop package
  let x = 0
  let y = 0
  let dx = 0
  let dy = -1
  const N = Math.max(X, Y) * Math.max(X, Y)
  const hX = X / 2
  const hY = Y / 2
  for (let i = 0; i < N; i++) {
    if (-hX < x && x <= hX && -hY < y && y <= hY) {
      fun(x, y)
    }
    if (x === y || (x < 0 && x === -y) || (x > 0 && x === 1 - y)) {
      const tmp = dx
      dx = -dy
      dy = tmp
    }
    x += dx
    y += dy
  }
}

// The columns in view at a render distance, as the game has them (ChunkTrackingView.isWithinDistance): as many
// chunks off as the distance says along an axis, and a round corner between
class ViewArea {
  constructor (cx, cz, viewDistance) {
    this.cx = cx
    this.cz = cz
    this.viewDistance = viewDistance
  }

  contains (x, z) {
    const dx = Math.max(0, Math.abs(x - this.cx) - 1)
    const dz = Math.max(0, Math.abs(z - this.cz) - 1)
    return dx * dx + dz * dz < this.viewDistance * this.viewDistance
  }
}

function chunkPos (pos) {
  const x = Math.floor(pos.x / 16)
  const z = Math.floor(pos.z / 16)
  return [x, z]
}

// A render distance as someone gave it: whole chunks, one at the least
function checkedViewDistance (viewDistance) {
  if (!Number.isInteger(viewDistance) || viewDistance < 1) throw new RangeError(`viewDistance must be a whole number of chunks, 1 or more, not ${viewDistance}`)
  return viewDistance
}

module.exports = { checkedViewDistance, getBufferFromStream, spiral, ViewArea, chunkPos }
