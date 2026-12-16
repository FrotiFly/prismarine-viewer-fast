/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { blockAnimation, otherHalf, Lid, ShulkerLid, Bell, Pot, Book } = require('../viewer/lib/blockAnimations')
const { BlockEntities } = require('../viewer/lib/blockEntities')

const run = (clock, ticks, ...given) => { let going; for (let i = 0; i < ticks; i++) going = clock.tick(...given); return going }

describe('the clocks of blocks that move', () => {
  test('a chest opens in ten ticks, stays open while anyone has it open, and shuts', () => {
    const lid = new Lid()
    lid.act(1, 1)
    run(lid, 5)
    expect(lid.at(0)).toBeCloseTo(0.4)
    expect(lid.at(1)).toBeCloseTo(0.5)
    expect(run(lid, 7)).toBe(false) // at rest
    expect(lid.at(1)).toBe(1)
    lid.act(1, 2)
    lid.act(1, 1)
    run(lid, 1)
    expect(lid.at(1)).toBe(1)
    lid.act(1, 0)
    run(lid, 11)
    expect(lid.at(1)).toBe(0)
  })

  test('a shulker box takes no notice of the second to open it', () => {
    const lid = new ShulkerLid()
    lid.act(1, 1)
    run(lid, 10)
    lid.act(1, 2)
    expect(lid.wanted).toBe(true)
    lid.act(1, 0)
    expect(lid.wanted).toBe(false)
  })

  test('a bell swings from the side it was struck on for fifty ticks', () => {
    const bell = new Bell()
    expect(bell.at(0.5)).toEqual([0, undefined])
    bell.act(1, 2)
    run(bell, 3)
    expect(bell.at(0.5)).toEqual([3.5, 'north'])
    expect(run(bell, 47)).toBe(false)
    expect(bell.at(0)[1]).toBe(undefined)
  })

  test('a pot wobbles for seven ticks when something goes in, ten when it does not', () => {
    const pot = new Pot()
    pot.act(1, 0)
    run(pot, 7)
    expect(pot.at(0)).toBe(1)
    run(pot, 1)
    expect(pot.at(0)).toBe(0)
    pot.act(1, 1)
    run(pot, 5)
    expect(pot.at(0)).toBe(0.5)
  })

  test('a book opens to who comes near and shuts when they go', () => {
    const book = new Book()
    run(book, 30, [1, 0], () => 0.9)
    expect(book.at(1)[2]).toBe(1)
    expect(book.at(1)[3]).toBeCloseTo(0)
    run(book, 11, null)
    expect(book.at(1)[2]).toBe(0)
  })

  test('which blocks move', () => {
    for (const name of ['chest', 'trapped_chest', 'ender_chest', 'waxed_oxidized_copper_chest']) expect(blockAnimation(name).Clock).toBe(Lid)
    expect(blockAnimation('lime_shulker_box').Clock).toBe(ShulkerLid)
    expect(blockAnimation('bell').Clock).toBe(Bell)
    expect(blockAnimation('oak_sign')).toBe(undefined)
  })

  test('the halves of a double chest know each other', () => {
    // ChestBlock.getConnectedDirection: clockwise of its facing for the left half, the other way for the right
    expect(otherHalf({ type: 'left', facing: 'north' })).toEqual([1, 0])
    expect(otherHalf({ type: 'right', facing: 'north' })).toEqual([-1, 0])
    expect(otherHalf({ type: 'left', facing: 'east' })).toEqual([0, 1])
    expect(otherHalf({ type: 'single', facing: 'north' })).toBe(null)
  })
})

describe('block entities in a scene', () => {
  let blocks
  let now
  beforeEach(() => {
    now = 1000
    jest.spyOn(performance, 'now').mockImplementation(() => now)
    blocks = new BlockEntities(new THREE.Scene(), '26.1')
    // (no pictures needed to see a lid move)
    blocks._getMaterial = (path, cb) => cb(new THREE.MeshLambertMaterial())
  })
  afterEach(() => jest.restoreAllMocks())
  const later = (ticks) => { now += ticks * 50; blocks.animate() }
  const lid = (x) => blocks.meshes[`${x},0,0`].gameModel.parts.lid[0]

  test('a chest without the models file opens too, lid and lock together', () => {
    blocks.setBlock({ x: 0, y: 0, z: 0 }, 'chest', { facing: 'north', type: 'single' })
    blocks.animate()
    expect(lid(0).rotation.x).toBeCloseTo(0)
    blocks.act({ x: 0, y: 0, z: 0 }, 1, 1)
    later(5)
    const half = lid(0).rotation.x
    expect(half).toBeLessThan(-0.5)
    later(10)
    expect(lid(0).rotation.x).toBeCloseTo(-Math.PI / 2)
    expect(blocks.meshes['0,0,0'].gameModel.parts.lock[0].rotation.x).toBeCloseTo(-Math.PI / 2)
    blocks.act({ x: 0, y: 0, z: 0 }, 1, 0)
    later(12)
    expect(lid(0).rotation.x).toBeCloseTo(0)
  })

  test('both halves of a double chest open when one does', () => {
    blocks.setBlock({ x: 0, y: 0, z: 0 }, 'chest', { facing: 'north', type: 'left' })
    blocks.setBlock({ x: 1, y: 0, z: 0 }, 'chest', { facing: 'north', type: 'right' })
    blocks.animate()
    later(3)
    blocks.act({ x: 0, y: 0, z: 0 }, 1, 1)
    later(6)
    expect(lid(1).rotation.x).toBeLessThan(-0.5)
    expect(lid(1).rotation.x).toBeCloseTo(lid(0).rotation.x)
    later(10)
    blocks.act({ x: 0, y: 0, z: 0 }, 1, 0)
    later(20)
    expect(lid(0).rotation.x).toBeCloseTo(0)
    expect(lid(1).rotation.x).toBeCloseTo(0)
  })

  test('a still picture holds every lid where it is told, and lets go again', () => {
    blocks.setBlock({ x: 0, y: 0, z: 0 }, 'ender_chest', { facing: 'south' })
    Object.assign(blocks, { still: true, hold: { lid: 1 } })
    blocks.animate()
    expect(lid(0).rotation.x).toBeCloseTo(-Math.PI / 2)
    Object.assign(blocks, { still: false, hold: null })
    later(2)
    expect(lid(0).rotation.x).toBeCloseTo(0)
  })

  test('a broken chest is forgotten', () => {
    blocks.setBlock({ x: 0, y: 0, z: 0 }, 'chest', { facing: 'north' })
    blocks.removeBlock({ x: 0, y: 0, z: 0 })
    blocks.act({ x: 0, y: 0, z: 0 }, 1, 1)
    expect(blocks.clocks.size).toBe(0)
  })
})
