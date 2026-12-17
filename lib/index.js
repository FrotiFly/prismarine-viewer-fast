/* global THREE */

global.THREE = require('three')
const TWEEN = require('@tweenjs/tween.js')
require('three/examples/js/controls/OrbitControls')

const { Viewer, Entity } = require('../viewer')
const { setGameModels } = require('../viewer/lib/gameModels')
const { fetchGameModels, environmentArgs } = require('./pageGameData')

// All URLs are relative to the page: it may be served under a path prefix (behind a proxy, say)
const io = require('socket.io-client')
const socket = io({
  path: window.location.pathname + 'socket.io',
  // (connected once the game's models are in: the entities and block entities that arrive are built with them)
  autoConnect: false
})

let firstPositionUpdate = true

const renderer = new THREE.WebGLRenderer()
renderer.setPixelRatio(window.devicePixelRatio || 1)
renderer.setSize(window.innerWidth, window.innerHeight)
document.body.appendChild(renderer.domElement)

const viewer = new Viewer(renderer)
// The terrain is kept by the GPU alone, and meshed anew should that lose it
viewer.world.keepGeometry = false
renderer.domElement.addEventListener('webglcontextrestored', () => viewer.world.meshAgain())

// (for the console, and for test/screenshots, which holds its animations still)
window.viewer = viewer

let controls = new THREE.OrbitControls(viewer.camera, renderer.domElement)

function animate () {
  window.requestAnimationFrame(animate)
  if (controls) controls.update()
  // (the server tells the time once a second; rain falls in between)
  viewer.weatherTicks = window.performance.now() / 50
  viewer.update()
  renderer.render(viewer.scene, viewer.camera)
}
animate()

window.addEventListener('resize', () => {
  viewer.camera.aspect = window.innerWidth / window.innerHeight
  viewer.camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

// The game's own entity and block entity models, when the server has the file; without it the viewer
// draws its built-in shapes
fetchGameModels('models.json').then((models) => {
  if (models) setGameModels(models)
  console.log(models ? 'Drawing entities with the game\'s models' : 'No game models file: drawing the built-in entity shapes')
  socket.connect()
})

// The game's day timeline, dimension and biome colours (lib/webGameData.js pageSetup), then the time and
// weather as they change
let setup = null
socket.on('setup', (data) => {
  setup = data
  if (data.biomes) viewer.setBiomes(data.biomes)
  // (through the bot's eyes nothing is seen of what rock hides; a camera one can move may be inside it)
  viewer.world.setHideUnseen(!!data.firstPerson)
})
let lastEnvironment = null
socket.on('environment', (environment) => {
  lastEnvironment = environment
  if (setup) viewer.setEnvironment(environmentArgs(setup, environment))
})
// (the fog stands at the render distance)
socket.on('viewDistance', ({ fogDistance }) => {
  if (!setup) return
  setup.fogDistance = fogDistance
  if (lastEnvironment) viewer.setEnvironment(environmentArgs(setup, lastEnvironment))
})

socket.on('version', (version) => {
  if (!viewer.setVersion(version)) {
    return false
  }

  firstPositionUpdate = true
  viewer.listen(socket)

  let botMesh
  socket.on('position', ({ pos, addMesh, yaw, pitch }) => {
    if (yaw !== undefined && pitch !== undefined) {
      if (controls) {
        controls.dispose()
        controls = null
      }
      viewer.setFirstPersonCamera(pos, yaw, pitch)
      return
    }
    if (pos.y > 0 && firstPositionUpdate) {
      controls.target.set(pos.x, pos.y, pos.z)
      viewer.camera.position.set(pos.x, pos.y + 20, pos.z + 20)
      controls.update()
      firstPositionUpdate = false
    }
    if (addMesh) {
      if (!botMesh) {
        botMesh = new Entity('1.16.4', 'player', viewer.scene).mesh
        viewer.scene.add(botMesh)
      }
      new TWEEN.Tween(botMesh.position).to({ x: pos.x, y: pos.y, z: pos.z }, 50).start()

      const da = (yaw - botMesh.rotation.y) % (Math.PI * 2)
      const dy = 2 * da % (Math.PI * 2) - da
      new TWEEN.Tween(botMesh.rotation).to({ y: botMesh.rotation.y + dy }, 50).start()
    }
  })
})
