// A headless renderer in a process of its own, so that rendering, meshing results, relighting and
// texture loads never run where a bot does. Fork it with forkRenderer.js (or
// child_process.fork with { serialization: 'advanced' }, for more memory) and talk to it over IPC:
//
//   -> { type: 'init', version, width, height, viewDistance, timeline, dimension, dimensions, biomes, models, hideUnseen, workers }
//      workers: how many threads mesh the terrain (2): each holds a copy of the world, some 60 MB for a view of
//      121 columns, and takes it in; four loaded that view no sooner, on five cores or on ten,
//      hideUnseen: false draws what cannot be seen too (WorldRenderer.setHideUnseen: for a camera that may
//      be inside the ground, as a player's eyes never are),
//      models: the path of the game's own entity and block entity models (viewer/lib/gameModels.js),
//      biomes: the game's biome files by name ({ plains: {...}, ... }, data/minecraft/worldgen/biome),
//      optional: with them grass, leaves, water and the sky take each biome's own colours
//   <- { type: 'ready' } | { type: 'error', message }
//   -> { type: 'viewDistance', viewDistance }  see as far as this from now on, in chunks: where the fog stands. The
//                                         columns are the caller's to send: WorldView.setViewDistance
//   -> { type: 'event', name, data, at }  what a WorldView emits ('loadChunk', 'blockUpdate', 'entity',
//                                         'blockAction', 'unloadChunk', 'lightPacket'), forwarded as it is; or many at
//                                         once as { type: 'events', events: [{ name, data }], at }.
//                                         `at` is when it was sent (Date.now())
//   -> { type: 'frame', id, camera: { x, y, z, yaw, pitch }, environment: {...setEnvironment's
//        arguments but timeline and dimension}, marks: [{ id, kind, x, y }], waitForChunks: true | ms,
//        fov: vertical degrees (default: the viewer's 75), format: 'png' for a lossless picture (in
//        `jpeg` all the same; for comparing pictures) }
//   <- { type: 'frame', id, jpeg, annotated, renderMs, pending, behindMs, queued } | { type: 'frame', id, error }
//      behindMs: how long the oldest world event not yet applied had been waiting when the picture was
//      taken (0: the picture shows every block change received); queued: how many were waiting;
//      relightPending: groups of changed blocks whose light had not been recomputed yet (blocks are
//      always applied first; light follows, nearest the camera first)
//   -> { type: 'stats' }  <- { type: 'stats', events, blockUpdates, relit, frames, maxBehindMs, queued, outstanding }
//
// The WorldView on the bot's side should be made with { blockEntities: false, relight: false,
// lightPackets: true } and this process's stand-in as its emitter. Needs an X display.
const EventEmitter = require('events')
const { dimensionOf } = require('./pageGameData')

let state = null
// How much new geometry one frame takes in (each section is a buffer upload at render time)
const VERTICES_PER_FRAME = 600000

function init ({ version, width = 640, height = 360, viewDistance = 6, timeline, dimension, dimensions, biomes, models, hideUnseen = true, workers }) {
  global.THREE = require('three')
  global.Worker = require('worker_threads').Worker
  require('./headlessGl').quickenDraws()
  const { createCanvas } = require('node-canvas-webgl/lib')
  const { Viewer } = require('../viewer')
  // (before anything is built: which blocks are block entities depends on it)
  if (models) require('../viewer/lib/gameModels').loadGameModels(models)
  const canvas = createCanvas(width, height)
  const renderer = new global.THREE.WebGLRenderer({ canvas })
  const viewer = new Viewer(renderer, { workers })
  if (!viewer.setVersion(version)) throw new Error(`Minecraft ${version} is not supported`)
  viewer.useLocalWorld()
  viewer.world.keepGeometry = false
  if (hideUnseen) viewer.world.setHideUnseen(true)
  if (biomes) {
    const { loadColorMaps } = require('./colormaps')
    const { biomeTable } = require('../viewer/lib/biomes')
    viewer.setBiomes(biomeTable(biomes, loadColorMaps(viewer.world.assetsVersion)))
  }
  // re-meshed sections enter the scene a bounded amount per frame, nearest first
  viewer.world.verticesPerUpdate = VERTICES_PER_FRAME
  const events = new EventEmitter()
  viewer.listen(events)
  viewer.camera.aspect = width / height
  viewer.camera.updateProjectionMatrix()
  const kinds = new Set()
  events.on('entity', (entity) => {
    const kind = entity.itemName ?? entity.name
    if (kind !== undefined && !kinds.has(kind)) {
      kinds.add(kind)
      state.newEntityKinds = true
    }
  })
  state = { picture: makePicture(renderer.getContext(), width, height), viewer, renderer, events, width, height, viewDistance, timeline, dimension, dimensions, newEntityKinds: false }
}

// The frame as it was drawn, encoded: the pixels are read into one array that is used again, turned the
// right way up row by row and handed to a canvas whole. (The WebGL canvas's own toBuffer makes its arrays
// anew for each picture, reads back what was on the canvas before and copies byte by byte.)
function makePicture (gl, width, height) {
  const { createCanvas, ImageData } = require('canvas')
  const canvas = createCanvas(width, height)
  const context = canvas.getContext('2d', { alpha: false })
  const row = width * 4
  const pixels = new Uint8Array(row * height)
  const upright = new Uint8ClampedArray(row * height)
  const image = new ImageData(upright, width, height)
  return {
    encode (format) {
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      for (let y = 0; y < height; y++) upright.set(pixels.subarray(y * row, (y + 1) * row), (height - 1 - y) * row)
      context.putImageData(image, 0, 0)
      return format === 'png' ? canvas.toBuffer('image/png') : canvas.toBuffer('image/jpeg', { quality: 0.85 })
    }
  }
}

// Until the pictures that were asked for are in, and at most this long (one that cannot be found, or has to
// come from the skin server, does not hold a frame up for more)
const TEXTURES_MS = 120
async function texturesIn () {
  const { texturesPending } = require('../viewer/lib/gameModels')
  const { picturesLoading } = require('../viewer/lib/utils')
  const until = performance.now() + TEXTURES_MS
  // (one picture's arrival can ask for the next: none twice in a row)
  for (let quiet = 0; quiet < 2 && performance.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, 2))
    quiet = picturesLoading() + texturesPending() === 0 ? quiet + 1 : 0
  }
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

async function frame ({ camera, environment = {}, marks = [], waitForChunks = false, fov, format }) {
  const { viewer, renderer, picture } = state
  const started = performance.now()
  // waitForChunks: true waits until everything sent so far is meshed; a number waits at most that many ms
  if (waitForChunks) {
    const meshed = viewer.world.waitForChunksToRender()
    await (typeof waitForChunks === 'number' ? Promise.race([meshed, new Promise((resolve) => setTimeout(resolve, waitForChunks))]) : meshed)
  }
  viewer.world.nearPoint = camera
  // a picture that waited for the world takes all of it in; otherwise a bounded amount
  if (waitForChunks) viewer.world.applyHeldGeometry(Infinity)
  viewer.setEnvironment({ ...environment, timeline: state.timeline, dimension: dimensionOf(state, environment.dimensionName), fogDistance: environment.fogDistance ?? state.viewDistance * 16 })
  if (fov !== undefined && fov !== viewer.camera.fov) {
    viewer.camera.fov = fov
    viewer.camera.updateProjectionMatrix()
  }
  viewer.camera.position.set(camera.x, camera.y, camera.z)
  viewer.camera.rotation.set(camera.pitch, camera.yaw, 0, 'ZYX')
  viewer.update()
  renderer.render(viewer.scene, viewer.camera)
  // An entity's texture loads the first time one of its kind is drawn: when a kind not drawn before has
  // appeared, let it load and draw again, so it is not shown untextured. (Kinds, not
  // entities: waiting whenever any entity appeared cost 120 ms on a large share of frames.)
  const { texturesPending } = require('../viewer/lib/gameModels')
  if (state.newEntityKinds || texturesPending() > 0) {
    state.newEntityKinds = false
    await texturesIn()
    viewer.update()
    renderer.render(viewer.scene, viewer.camera)
  }
  const jpeg = picture.encode(format)
  const annotated = marks.length > 0 ? await annotate(jpeg, marks) : jpeg
  return { jpeg, annotated, renderMs: Math.round(performance.now() - started), pending: viewer.world.sectionsOutstanding.size }
}

// World events are queued and applied in slices, so that a flood of them (a forest fire is thousands
// of block changes a second) can neither starve the pictures nor back up the channel: a frame request
// waits for at most FRAME_CATCH_UP_MS of catching up, then the picture is taken of the world as far as
// it has been applied, and the reply says how far behind that was.
const SLICE_MS = 25
const FRAME_CATCH_UP_MS = 40
// ...and for at most this much relighting around changed blocks, nearest the camera first
const FRAME_RELIGHT_MS = 30
const BLOCK_BATCH = 256
const pendingEvents = [] // { name, data, at }
let head = 0
const pendingFrames = []
let pumping = false
const stats = { events: 0, blockUpdates: 0, relit: 0, frames: 0, maxBehindMs: 0 }

// Apply queued events until the time is up. Consecutive block changes go in as one batch.
function drain (budgetMs) {
  const until = performance.now() + budgetMs
  while (head < pendingEvents.length && performance.now() < until) {
    const event = pendingEvents[head]
    if (event.name === 'blockUpdate') {
      const batch = []
      while (head < pendingEvents.length && pendingEvents[head].name === 'blockUpdate' && batch.length < BLOCK_BATCH) batch.push(pendingEvents[head++].data)
      const done = state.viewer.applyBlockUpdates(batch)
      stats.blockUpdates += batch.length
      stats.relit += done.relit
    } else {
      head++
      state.events.emit(event.name, event.data)
    }
    stats.events++
  }
  if (head > 1024 && head * 2 > pendingEvents.length) {
    pendingEvents.splice(0, head)
    head = 0
  }
}

// How long the oldest event not yet applied has been waiting (0 when the world is up to date)
function behindMs () {
  return head < pendingEvents.length ? Math.max(0, Date.now() - pendingEvents[head].at) : 0
}

async function pump () {
  if (pumping || !state) return
  pumping = true
  try {
    while (head < pendingEvents.length || pendingFrames.length > 0 || state.viewer.relightQueue.size > 0) {
      if (pendingFrames.length > 0) {
        drain(FRAME_CATCH_UP_MS)
        // (a picture of everything sent so far waits for it all to be applied, and then, in frame(), meshed)
        while (pendingFrames[pendingFrames.length - 1].waitForChunks === true && head < pendingEvents.length) {
          await new Promise((resolve) => setImmediate(resolve))
          drain(SLICE_MS)
        }
        state.viewer.relightPending(FRAME_RELIGHT_MS, pendingFrames[pendingFrames.length - 1].camera)
        // only the newest request matters: an older one still waiting would show an older moment
        const request = pendingFrames.pop()
        for (const stale of pendingFrames.splice(0)) process.send({ type: 'frame', id: stale.id, error: 'superseded by a newer request' })
        const behind = behindMs()
        stats.maxBehindMs = Math.max(stats.maxBehindMs, behind)
        try {
          const result = await frame(request)
          stats.frames++
          process.send({ type: 'frame', id: request.id, ...result, behindMs: behind, queued: pendingEvents.length - head, relightPending: state.viewer.relightQueue.size })
        } catch (err) {
          process.send({ type: 'frame', id: request.id, error: String(err && err.message ? err.message : err) })
        }
      } else {
        drain(SLICE_MS)
        state.viewer.relightPending(SLICE_MS)
      }
      // let the mesher's results and new messages in
      await new Promise((resolve) => setImmediate(resolve))
    }
  } finally {
    pumping = false
  }
}

process.on('message', (message) => {
  try {
    if (message.type === 'init') {
      init(message)
      process.send({ type: 'ready' })
    } else if (message.type === 'viewDistance') {
      state.viewDistance = message.viewDistance
    } else if (message.type === 'event') {
      pendingEvents.push({ name: message.name, data: message.data, at: message.at ?? Date.now() })
      pump()
    } else if (message.type === 'events') {
      // a batch: [{ name, data }], all sent at message.at
      const at = message.at ?? Date.now()
      for (const event of message.events) pendingEvents.push({ name: event.name, data: event.data, at })
      pump()
    } else if (message.type === 'frame') {
      pendingFrames.push(message)
      pump()
    } else if (message.type === 'stats') {
      process.send({ type: 'stats', ...stats, queued: pendingEvents.length - head, outstanding: state ? state.viewer.world.sectionsOutstanding.size : 0 })
    }
  } catch (err) {
    process.send({ type: 'error', message: String(err && err.stack ? err.stack : err) })
  }
})

// VIEWER_STATS=1 prints a line of counters to stderr every 10 s, for finding out what a run asked of it
if (process.env.VIEWER_STATS) {
  setInterval(() => {
    console.error(`renderer: ${JSON.stringify({ ...stats, queued: pendingEvents.length - head, relightPending: state ? state.viewer.relightQueue.size : 0, held: state ? state.viewer.world.heldGeometry.size : 0, outstanding: state ? state.viewer.world.sectionsOutstanding.size : 0 })}`)
    stats.maxBehindMs = 0
  }, 10000).unref()
}

// Without the bot's process there is nothing to render for
process.on('disconnect', () => process.exit(0))
