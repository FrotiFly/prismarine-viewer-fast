'use strict'
/**
 * verify-render.js — Headless pixel checks for Bug 1 and Bug 2.
 * Uses node-canvas-webgl + THREE.js WebGLRenderer (100×100 px).
 * Exits code 1 if node-canvas-webgl fails to load or any check fails.
 */

const THREE = require('three')
global.THREE = THREE
global.Worker = require('worker_threads').Worker

let createCanvas
try {
  ;({ createCanvas } = require('node-canvas-webgl/lib'))
} catch (e) {
  console.error('FATAL: node-canvas-webgl failed to load —', e.message)
  process.exit(1)
}

const prismarineWorld = require('prismarine-world')
const prismarineChunk = require('prismarine-chunk')
const mcData = require('minecraft-data')('1.21.4')
const { Vec3 } = require('vec3')

const { Viewer } = require('../viewer/lib/viewer')
const { WorldView } = require('../viewer/lib/worldView')

const VERSION = '1.21.4'
const W = 100
const H = 100

let failures = 0

function assert (condition, msg) {
  if (condition) {
    console.log('  PASS:', msg)
  } else {
    console.error('  FAIL:', msg)
    failures++
  }
}

// THREE scene background is 'lightblue' = #ADD8E6 = RGB(173,216,230)
function isSkyBlue (r, g, b) {
  return r >= 150 && r <= 200 && g >= 200 && g <= 240 && b >= 210 && b <= 255
}

// Build a prismarine-world with a 7×7 wall of blockName at x=4..10, y=64..70, z=8
function buildWallWorld (blockName) {
  const World = prismarineWorld(VERSION)
  const Chunk = prismarineChunk(VERSION)
  const world = new World(null)
  const chunk = new Chunk()

  const block = mcData.blocksByName[blockName]
  if (!block) throw new Error('Unknown block: ' + blockName)
  const stateId = block.minStateId

  for (let x = 4; x <= 10; x++) {
    for (let y = 64; y <= 70; y++) {
      chunk.setBlockStateId(new Vec3(x, y, 8), stateId)
    }
  }
  world.setColumn(0, 0, chunk)
  return world
}

// Set up scene, load world, render one frame, return center pixel {r,g,b}.
// textureWaitMs: extra ms to wait after chunk render, for async entity texture loads.
async function renderWorld (world, camPos, lookAt, textureWaitMs = 800) {
  const canvas = createCanvas(W, H)
  const renderer = new THREE.WebGLRenderer({ canvas })
  const viewer = new Viewer(renderer)

  viewer.setVersion(VERSION)

  const worldView = new WorldView(world, 2, new Vec3(camPos.x, camPos.y, camPos.z))
  viewer.listen(worldView)
  await worldView.init(new Vec3(camPos.x, camPos.y, camPos.z))
  await viewer.waitForChunksToRender()

  // Allow async entity-texture loads to complete
  await new Promise(resolve => setTimeout(resolve, textureWaitMs))

  viewer.camera.position.set(camPos.x, camPos.y, camPos.z)
  viewer.camera.lookAt(lookAt.x, lookAt.y, lookAt.z)
  viewer.update()
  renderer.render(viewer.scene, viewer.camera)

  // gl.readPixels returns y=0 at the bottom; (W/2, H/2) is center
  const gl = canvas.__gl__
  const pixels = new Uint8Array(4)
  gl.readPixels(Math.floor(W / 2), Math.floor(H / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels)

  return { r: pixels[0], g: pixels[1], b: pixels[2] }
}

// Chest groups are centred at (blockX + 0.5, blockY, blockZ + 0.5).
// Camera at x=7.5 aligns with the centre of the chest at worldX=7.
// y=67.3 is within the chest body (base spans y=67 to y+10/16=67.625).
const CAM = { x: 7.5, y: 67.3, z: 2 }
const LOOK = { x: 7.5, y: 67.3, z: 8.5 }

async function main () {
  // -------------------------------------------------------------------------
  // Test 1 — Bug 1: stone_brick_stairs must not render as sky
  // -------------------------------------------------------------------------
  console.log('\nTest 1 — Bug 1 (stone_brick_stairs must be visible, not sky-blue)')
  {
    const world = buildWallWorld('stone_brick_stairs')
    const { r, g, b } = await renderWorld(world, CAM, LOOK)
    console.log('  Center pixel:', `R=${r} G=${g} B=${b}`)
    assert(!isSkyBlue(r, g, b), `stairs pixel is NOT sky-blue (got R=${r} G=${g} B=${b})`)
    // Stone-brick is grayish — channels are similar and reasonably bright
    const maxCh = Math.max(r, g, b)
    assert(maxCh > 25, `stairs pixel is not black (maxCh=${maxCh})`)
  }

  // -------------------------------------------------------------------------
  // Test 2 — Bug 2: chest must render with entity texture, not as sky
  // -------------------------------------------------------------------------
  console.log('\nTest 2 — Bug 2 (chest must be visible with entity texture, not sky-blue)')
  {
    const world = buildWallWorld('chest')
    const { r, g, b } = await renderWorld(world, CAM, LOOK)
    console.log('  Center pixel:', `R=${r} G=${g} B=${b}`)
    assert(!isSkyBlue(r, g, b), `chest pixel is NOT sky-blue (got R=${r} G=${g} B=${b})`)
    const maxCh = Math.max(r, g, b)
    assert(maxCh > 25, `chest pixel is not black (maxCh=${maxCh})`)
  }

  // -------------------------------------------------------------------------
  // Test 3 — Regression: stone adjacent to a chest must not have sky-blue holes
  // -------------------------------------------------------------------------
  console.log('\nTest 3 — Regression (stone surrounding a chest has no sky-blue holes at center)')
  {
    const World = prismarineWorld(VERSION)
    const Chunk = prismarineChunk(VERSION)
    const world = new World(null)
    const chunk = new Chunk()

    const stoneId = mcData.blocksByName.stone.minStateId
    const chestId = mcData.blocksByName.chest.minStateId

    // 7×7×1 slab of stone at z=8, y=64..70, x=4..10
    for (let x = 4; x <= 10; x++) {
      for (let y = 64; y <= 70; y++) {
        chunk.setBlockStateId(new Vec3(x, y, 8), stoneId)
      }
    }
    // Replace the centre stone block with a chest
    chunk.setBlockStateId(new Vec3(7, 67, 8), chestId)
    world.setColumn(0, 0, chunk)

    const { r, g, b } = await renderWorld(world, CAM, LOOK)
    console.log('  Center pixel:', `R=${r} G=${g} B=${b}`)
    // The center block is a chest — must not bleed sky-blue through the stone border
    assert(!isSkyBlue(r, g, b), `mixed stone+chest scene has no sky-blue hole at center (R=${r} G=${g} B=${b})`)
    const maxCh = Math.max(r, g, b)
    assert(maxCh > 25, `mixed scene center pixel is not black (maxCh=${maxCh})`)
  }

  // -------------------------------------------------------------------------
  // Result
  // -------------------------------------------------------------------------
  console.log('\n---')
  if (failures === 0) {
    console.log('All render checks PASSED')
    process.exit(0)
  } else {
    console.log(failures + ' check(s) FAILED')
    process.exit(1)
  }
}

main().catch(e => {
  console.error('FATAL:', e)
  process.exit(1)
})
