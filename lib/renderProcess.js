// A headless renderer in a process of its own, so that rendering, meshing results, relighting and
// texture loads never run where a bot does. Fork this file (child_process.fork with
// { serialization: 'advanced' }) and talk to it over IPC:
//
//   -> { type: 'init', version, width, height, viewDistance, timeline, dimension }
//   <- { type: 'ready' } | { type: 'error', message }
//   -> { type: 'event', name, data }      what a WorldView emits ('loadChunk', 'blockUpdate', 'entity',
//                                         'unloadChunk', 'lightPacket'), forwarded as it is
//   -> { type: 'frame', id, camera: { x, y, z, yaw, pitch }, environment: {...setEnvironment's
//        arguments but timeline and dimension}, marks: [{ id, kind, x, y }], waitForChunks: true | ms }
//   <- { type: 'frame', id, jpeg, annotated, renderMs, pending } | { type: 'frame', id, error }
//
// The WorldView on the bot's side should be made with { blockEntities: false, relight: false,
// lightPackets: true } and this process's stand-in as its emitter. Needs an X display.
const EventEmitter = require('events')

let state = null

function init ({ version, width = 640, height = 360, viewDistance = 6, timeline, dimension }) {
  global.THREE = require('three')
  global.Worker = require('worker_threads').Worker
  const { createCanvas } = require('node-canvas-webgl/lib')
  const { Viewer } = require('../viewer')
  const canvas = createCanvas(width, height)
  const renderer = new global.THREE.WebGLRenderer({ canvas })
  const viewer = new Viewer(renderer)
  if (!viewer.setVersion(version)) throw new Error(`Minecraft ${version} is not supported`)
  viewer.useLocalWorld()
  const events = new EventEmitter()
  viewer.listen(events)
  viewer.camera.aspect = width / height
  viewer.camera.updateProjectionMatrix()
  state = { viewer, renderer, canvas, events, width, height, viewDistance, timeline, dimension, drawnEntities: 0 }
}

// Draw numbered marks on a frame (red for entities, blue for blocks)
async function annotate (jpeg, marks) {
  const { createCanvas, loadImage } = require('canvas')
  const { width, height } = state
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d')
  context.drawImage(await loadImage(jpeg), 0, 0)
  context.font = 'bold 14px sans-serif'
  context.textBaseline = 'top'
  context.lineWidth = 2
  for (const mark of marks) {
    const text = String(mark.id)
    const boxWidth = context.measureText(text).width + 8
    const x = Math.min(width - boxWidth, Math.max(0, mark.x - boxWidth / 2))
    const y = Math.min(height - 20, Math.max(0, mark.y - 10))
    context.fillStyle = mark.kind === 'entity' ? '#d4281c' : '#1c5fd4'
    context.fillRect(x, y, boxWidth, 20)
    context.strokeStyle = '#ffffff'
    context.strokeRect(x, y, boxWidth, 20)
    context.fillStyle = '#ffffff'
    context.fillText(text, x + 4, y + 3)
  }
  return canvas.toBuffer('image/jpeg', { quality: 0.85 })
}

async function frame ({ camera, environment = {}, marks = [], waitForChunks = false }) {
  const { viewer, renderer, canvas } = state
  const started = performance.now()
  // waitForChunks: true waits until everything sent so far is meshed; a number waits at most that many ms
  if (waitForChunks) {
    const meshed = viewer.world.waitForChunksToRender()
    await (typeof waitForChunks === 'number' ? Promise.race([meshed, new Promise((resolve) => setTimeout(resolve, waitForChunks))]) : meshed)
  }
  viewer.setEnvironment({ ...environment, timeline: state.timeline, dimension: state.dimension, fogDistance: environment.fogDistance ?? state.viewDistance * 16 })
  viewer.camera.position.set(camera.x, camera.y, camera.z)
  viewer.camera.rotation.set(camera.pitch, camera.yaw, 0, 'ZYX')
  viewer.update()
  renderer.render(viewer.scene, viewer.camera)
  // An entity's texture loads the first time it is drawn: after new ones appear, give the loads a
  // moment and draw again
  const entityCount = Object.keys(viewer.entities.entities).length
  if (entityCount > state.drawnEntities) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    viewer.update()
    renderer.render(viewer.scene, viewer.camera)
  }
  state.drawnEntities = entityCount
  const jpeg = canvas.toBuffer('image/jpeg', { quality: 0.85 })
  const annotated = marks.length > 0 ? await annotate(jpeg, marks) : jpeg
  return { jpeg, annotated, renderMs: Math.round(performance.now() - started), pending: viewer.world.sectionsOutstanding.size }
}

// Frames are rendered one at a time, in the order asked for
let queue = Promise.resolve()

process.on('message', (message) => {
  try {
    if (message.type === 'init') {
      init(message)
      process.send({ type: 'ready' })
    } else if (message.type === 'event') {
      if (state) state.events.emit(message.name, message.data)
    } else if (message.type === 'frame') {
      queue = queue.then(() => frame(message)).then(
        (result) => process.send({ type: 'frame', id: message.id, ...result }),
        (err) => process.send({ type: 'frame', id: message.id, error: String(err && err.message ? err.message : err) })
      )
    }
  } catch (err) {
    process.send({ type: 'error', message: String(err && err.stack ? err.stack : err) })
  }
})

// Without the bot's process there is nothing to render for
process.on('disconnect', () => process.exit(0))
