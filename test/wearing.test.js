/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const gameModels = require('../viewer/lib/gameModels')
const { wornLayers, wearArmour, holdItems, heldItemKey, swingOf, glints } = require('../viewer/lib/wearing')
const { Entities } = require('../viewer/lib/entities')

const SQUARE = [0, 0, -1, 0, 0, 0, 0, 0, 16, 0, 0, 1, 0, 16, 16, 0, 1, 1, 0, 16, 0, 0, 1]
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const moved = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
const part = (n, extra = {}) => ({ n, p: [0, 0, 0, 0, 0, 0], c: [0], ...extra })
const tree = (...names) => ({ n: 'root', p: [0, 0, 0, 0, 0, 0], k: names.map(name => part(name, name === 'right_arm' ? { p: [-5, 2, 0, 0, 0, 0] } : {})) })
const PARTS = ['head', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg']
const armour = (type, ...names) => [{ rt: 'armor_cutout_no_cull', cull: false, m: IDENTITY, tex: `minecraft:textures/entity/equipment/${type}/iron.png`, root: tree(...names) }]

// A models file as the client writes it, cut down to a player, a skeleton and a few things to wear and hold
function fixture () {
  const body = (extra = {}) => ({ rt: 'entity_cutout', cull: false, ov: 1, m: IDENTITY, tex: 'minecraft:textures/entity/zombie/zombie.png', root: tree(...PARTS), ...extra })
  const worn = {
    hands: { right: { n: 'right_arm', m: moved(0, 0.5, 0) }, left: { n: 'left_arm', m: IDENTITY } },
    hat: { n: 'head', m: IDENTITY },
    skull: { n: 'head', m: IDENTITY },
    armour: { head: armour('humanoid', 'head'), chest: armour('humanoid', 'body', 'right_arm', 'left_arm'), legs: armour('humanoid_leggings', 'body', 'right_leg', 'left_leg'), feet: armour('humanoid', 'right_leg', 'left_leg'), wings: armour('wings', 'left_wing', 'right_wing') }
  }
  const item = { layers: [{ rt: 'item_cutout', cull: true, m: IDENTITY, quads: { 'minecraft:textures/block/stone.png': new Array(48).fill(0) } }], hand: [IDENTITY], lefthand: [IDENTITY], head: [IDENTITY], fixed: [IDENTITY] }
  return {
    format: 2,
    cubes: [SQUARE],
    entities: {
      player: { width: 0.6, height: 1.8, tag: 1.8, renderer: 'AvatarRenderer', layers: [body()], ...worn },
      skeleton: { width: 0.6, height: 1.99, renderer: 'SkeletonRenderer', layers: [body()], ...worn, hands: { right: { n: 'right_arm', m: IDENTITY, x: 1 }, left: { n: 'left_arm', m: IDENTITY, x: -1 } } },
      'skeleton#aggressive': { width: 0.6, height: 1.99, renderer: 'SkeletonRenderer', layers: [body()], hands: { right: { n: 'right_arm', m: moved(9, 9, 9) } } },
      vindicator: { width: 0.6, height: 1.95, renderer: 'VindicatorRenderer', layers: [body()] },
      'zombie#baby': { width: 0.3, height: 0.98, renderer: 'ZombieRenderer', layers: [body()], hands: { right: { n: 'right_arm', m: moved(0, 0.28125, 0) }, left: { n: 'left_arm', m: IDENTITY } } },
      'zombie#armed#baby': { width: 0.3, height: 0.98, renderer: 'ZombieRenderer', layers: [body()], hands: { right: { n: 'right_arm', m: moved(9, 9, 9) }, left: { n: 'left_arm', m: IDENTITY } } }
    },
    equipment: {
      iron: { humanoid: [{ tex: 'minecraft:iron.png' }], humanoid_leggings: [{ tex: 'minecraft:iron_legs.png' }] },
      leather: { humanoid: [{ tex: 'minecraft:leather.png', dye: 0xa06540 }, { tex: 'minecraft:overlay.png' }] },
      elytra: { wings: [{ tex: 'minecraft:elytra.png', player: true }] }
    },
    foil: ['enchanted_book'],
    equippable: { iron_helmet: ['head', 'iron'], iron_chestplate: ['chest', 'iron'], iron_leggings: ['legs', 'iron'], leather_chestplate: ['chest', 'leather'], elytra: ['chest', 'elytra'] },
    trims: { patterns: ['bolt', 'coast'], materials: [{ palette: 'amethyst', darker: {} }, { palette: 'iron', darker: { iron: 'iron_darker' } }] },
    swings: { iron_spear: ['STAB', 19, 0.38] },
    skulls: { zombie_head: body({ ov: undefined }) },
    items: { iron_sword: item, iron_shovel: item, shield: item, 'shield@0': item, bow: item, 'bow@0': item, 'bow@13': item, 'bow@18': item, crossbow: item, 'crossbow#arrow': item, carved_pumpkin: item },
    blockModels: [],
    blocks: {}
  }
}

beforeEach(() => gameModels.setGameModels(fixture()))
afterAll(() => gameModels.setGameModels(null))
const mesh = (key = 'player') => gameModels.gameEntityMesh(key, '26.1')

describe('armour', () => {
  test('a piece is the wearer\'s own armour model in each picture of its material', () => {
    expect(wornLayers('player', 'chest', 'iron_chestplate', '26.1').map(({ tex }) => tex)).toEqual(['minecraft:iron.png'])
    expect(wornLayers('player', 'legs', 'iron_leggings', '26.1').map(({ tex }) => tex)).toEqual(['minecraft:iron_legs.png'])
    expect(wornLayers('player', 'head', 'iron_chestplate', '26.1')).toEqual([]) // not worn there
    expect(wornLayers('player', 'head', 'dirt', '26.1')).toEqual([])
  })

  test('what glints has the glint over its first picture, once', () => {
    const types = (item) => wornLayers('player', 'chest', item, '26.1').map(({ rt }) => rt)
    expect(types({ name: 'iron_chestplate', glint: true })).toEqual(['armor_cutout_no_cull', 'armor_entity_glint'])
    expect(types({ name: 'leather_chestplate', glint: true })).toEqual(['armor_cutout_no_cull', 'armor_entity_glint', 'armor_cutout_no_cull'])
    expect(types('iron_chestplate')).toEqual(['armor_cutout_no_cull'])
    // (as WorldView says, else as its kind glints)
    expect([glints({ name: 'iron_sword', glint: true }), glints({ name: 'enchanted_book', glint: false }), glints('enchanted_book'), glints('iron_sword')]).toEqual([true, false, true, false])
  })

  test('leather is dyed and its stitching is not; undyed it is brown', () => {
    const tints = (item) => wornLayers('player', 'chest', item, '26.1').map(({ tint }) => tint === undefined ? undefined : tint & 0xffffff)
    expect(tints({ name: 'leather_chestplate', dye: 0x0000ff })).toEqual([0x0000ff, undefined])
    expect(tints('leather_chestplate')).toEqual([0xa06540, undefined])
  })

  test('a trim lies on top, in its darker palette on armour of its own material', () => {
    const trimmed = (name, material) => wornLayers('player', 'chest', { name, trim: { material, pattern: 1 } }, '26.1').pop().tex.key
    expect(trimmed('iron_chestplate', 1)).toBe('trim:26.1:humanoid:coast:iron_darker')
    expect(trimmed('leather_chestplate', 1)).toBe('trim:26.1:humanoid:coast:iron')
  })

  test('wings take the picture of their player\'s cape', () => {
    expect(wornLayers('player', 'chest', 'elytra', '26.1')[0].tex).toBe('minecraft:elytra.png')
    expect(wornLayers('player', 'chest', 'elytra', '26.1', 'http://cape')[0].tex).toBe('http://cape')
  })

  test('it moves with its wearer, and comes off again', () => {
    const player = mesh()
    wearArmour(player, [null, null, null, null, 'iron_chestplate', 'iron_helmet'], '26.1')
    expect(player.gameModel.parts.head.length).toBe(2)
    gameModels.poseGameModel(player, { headYaw: 0.4, attackTime: 0.3 })
    for (const name of ['head', 'right_arm']) {
      const [own, worn] = player.gameModel.parts[name]
      expect(worn.rotation.toArray()).toEqual(own.rotation.toArray())
      expect(worn.position.toArray()).toEqual(own.position.toArray())
    }
    expect(wearArmour(player, [null, null, null, null, 'iron_chestplate', 'iron_helmet'], '26.1')).toBe(false) // nothing new
    wearArmour(player, undefined, '26.1')
    expect(player.gameModel.parts.head.length).toBe(1)
    expect(player.children[0].children.length).toBe(1)
  })
})

describe('what hands hold', () => {
  const under = (group, name) => { for (let at = group; at; at = at.parent) if (at.name === name) return true; return false }

  test('an item hangs under its arm, the other way round for the left-handed', () => {
    const player = mesh()
    holdItems(player, { main: 'iron_sword', off: 'shield' }, {}, '26.1')
    expect(under(player.hung.right.inner, 'right_arm')).toBe(true)
    expect(under(player.hung.left.inner, 'left_arm')).toBe(true)
    expect(player.hung.right.inner.parent.matrix.elements[13]).toBe(0.5)
    holdItems(player, { main: 'iron_sword' }, { mainArm: 'left' }, '26.1')
    expect(player.hung.right).toBe(undefined)
    expect(player.hung.left.is).toContain('iron_sword')
  })

  test('an arm that stands aside for what it holds has a joint of its own, which goes with it', () => {
    const skeleton = mesh('skeleton')
    holdItems(skeleton, { main: 'iron_sword' }, {}, '26.1')
    const [arm, joint] = skeleton.gameModel.parts.right_arm
    expect(joint.position.x - arm.position.x).toBeCloseTo(1 / 16)
    holdItems(skeleton, {}, {}, '26.1')
    expect(skeleton.gameModel.parts.right_arm).toEqual([arm])
  })

  test('where a mob\'s hands are is its type\'s to say, whether they show its pose\'s', () => {
    const angry = mesh('skeleton#aggressive')
    holdItems(angry, { main: 'iron_sword' }, {}, '26.1')
    expect(angry.hung.right.inner.parent.matrix.elements[12]).toBe(0)
    // (and at its own size: a young one's are where its smaller arms end)
    const young = mesh('zombie#armed#baby')
    holdItems(young, { main: 'iron_shovel' }, {}, '26.1')
    expect(young.hung.right.inner.parent.matrix.elements[13]).toBeCloseTo(0.28125)
    const crossed = mesh('vindicator')
    holdItems(crossed, { main: 'iron_sword' }, {}, '26.1')
    expect(crossed.hung.right).toBe(undefined)
  })

  test('an item in use looks as it does by then, a loaded crossbow loaded', () => {
    expect(heldItemKey('bow')).toBe('bow')
    expect([0, 12.9, 13, 40].map(ticks => heldItemKey('bow', ticks))).toEqual(['bow@0', 'bow@0', 'bow@13', 'bow@18'])
    expect(heldItemKey({ name: 'crossbow', charged: 'arrow' })).toBe('crossbow#arrow')
    expect(heldItemKey('iron_sword', 5)).toBe('iron_sword')
  })

  test('on the head: a block as a block, a head as a head, a helmet not at all', () => {
    const player = mesh()
    holdItems(player, { head: 'carved_pumpkin' }, {}, '26.1')
    expect(under(player.hung.hat.inner, 'head')).toBe(true)
    holdItems(player, { head: 'zombie_head' }, {}, '26.1')
    expect(player.hung.hat.is).toContain('zombie_head')
    holdItems(player, { head: 'iron_helmet' }, {}, '26.1')
    expect(player.hung.hat).toBe(undefined)
  })

  test('a spear is thrust, and slower than a fist', () => {
    expect(swingOf('iron_spear')).toEqual({ type: 'STAB', ticks: 19, reach: 0.38 })
    expect(swingOf(null)).toEqual({ type: 'WHACK', ticks: 6, reach: 0 })
  })
})

describe('an entity from its events to its mesh', () => {
  let now
  beforeEach(() => {
    now = 1000
    jest.spyOn(performance, 'now').mockImplementation(() => now)
  })
  afterEach(() => jest.restoreAllMocks())
  const pos = { x: 0, y: 0, z: 0 }
  const scene = () => {
    const entities = new Entities(new THREE.Scene())
    entities.setVersion('26.1')
    entities.later = (ticks) => { now += ticks * 50; entities.animate(new THREE.PerspectiveCamera()) }
    return entities
  }
  const red = (entity) => { let most = 0; entity.traverse(({ material }) => { most = Math.max(most, material?.userData.overlay?.value.w ?? 0) }); return most }

  test('a player who strikes swings their arm, and it comes back', () => {
    const entities = scene()
    entities.update({ id: 1, name: 'player', username: 'Ada', pos, yaw: 0, height: 1.8 })
    entities.later(1)
    const arm = entities.entities[1].gameModel.parts.right_arm[0]
    const rest = arm.rotation.x
    entities.update({ id: 1, swing: 'main' })
    entities.later(4)
    expect(arm.rotation.x).toBeLessThan(rest - 0.5)
    entities.later(6)
    expect(arm.rotation.x).toBeCloseTo(rest, 1)
  })

  test('the arms of a player who does nothing are never quite still', () => {
    const entities = scene()
    entities.update({ id: 1, name: 'player', username: 'Ada', pos, yaw: 0 })
    entities.later(1)
    const arm = entities.entities[1].gameModel.parts.left_arm[0]
    const before = arm.rotation.z
    entities.later(20)
    expect(Math.abs(arm.rotation.z - before)).toBeGreaterThan(0.01)
  })

  test('one who is hurt is red for half a second, their armour is not', () => {
    const entities = scene()
    entities.update({ id: 1, name: 'player', username: 'Ada', pos, yaw: 0, equipment: [null, null, null, null, 'iron_chestplate', null] })
    entities.later(1)
    expect(red(entities.entities[1])).toBe(0)
    entities.update({ id: 1, hurt: true })
    entities.later(1)
    expect(red(entities.entities[1])).toBeCloseTo(1 - 178 / 255)
    const [own, worn] = entities.entities[1].gameModel.parts.body
    expect(red(own)).toBeGreaterThan(0)
    expect(red(worn)).toBe(0)
    entities.later(10)
    expect(red(entities.entities[1])).toBe(0)
  })

  test('a name tag comes and goes with its entity, and is not shown from afar', () => {
    const entities = scene()
    entities.update({ id: 1, name: 'player', username: 'Ada', pos, yaw: 0, height: 1.8 })
    entities.later(1)
    const tag = entities.entities[1].nameTag
    expect(tag.content.text).toEqual([{ text: 'Ada' }])
    expect(tag.position.y).toBeCloseTo(2.3)
    expect(tag.visible).toBe(true)
    entities.update({ id: 1, meta: { shared_flags: 2, pose: 5 } })
    entities.later(1)
    expect(entities.entities[1].nameTag.content.sneaking).toBe(true)
    expect(entities.entities[1].nameTag.position.y).toBeCloseTo(1.875)
    entities.entities[1].position.x = 40
    entities.later(1)
    expect(entities.entities[1].nameTag.visible).toBe(false)
    entities.update({ id: 1, delete: true })
    expect(entities.scene.children.length).toBe(0)
  })

  test('a skeleton that draws its bow takes another model and stays hurt', () => {
    const entities = scene()
    entities.update({ id: 2, name: 'skeleton', pos, yaw: 0, width: 0.6, height: 1.99 })
    entities.later(1)
    entities.update({ id: 2, hurt: true })
    entities.update({ id: 2, meta: { mob_flags: 4 } })
    entities.later(1)
    expect(entities.entities[2].modelKey).toBe('skeleton#aggressive')
    expect(red(entities.entities[2])).toBeGreaterThan(0)
  })
})
