/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const gameModels = require('../viewer/lib/gameModels')
const { gameModelKey, hangingPosition } = require('../viewer/lib/entities')
const { isBlockEntity } = require('../viewer/lib/blockEntities')

// One polygon of the cube table: a normal, then x y z u v for four corners
const SQUARE = [0, 0, -1, 0, 0, 0, 0, 0, 16, 0, 0, 1, 0, 16, 16, 0, 1, 1, 0, 16, 0, 0, 1]
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const part = (n, extra = {}) => ({ n, p: [0, 0, 0, 0, 0, 0], ...extra })

// A models file as the client's ModelDumper writes it, cut down to what is tested
function fixture () {
  const walk = Array.from({ length: 8 }, (_, phase) => [phase === 2 ? 1 : 0, 0, 0])
  const body = { rt: 'entity_cutout', cull: false, m: IDENTITY, tex: 'minecraft:textures/entity/cow/cow.png', root: part('root', { k: [part('head', { c: [0], ly: [0, 1, 0], lp: [1, 0, 0] }), part('body', { c: [0] }), part('right_arm', { c: [0], w: walk }), part('hat', { c: [0], h: 1 })] }) }
  const armour = (tex, shown) => ({ rt: 'armor_cutout_no_cull', cull: false, m: IDENTITY, tex, root: part('root', { k: ['head', 'body', 'right_arm', 'right_leg'].map(n => part(n, { c: [0], h: shown.includes(n) ? undefined : 1 })) }) })
  // (a cow that shrinks its body under a harness, as a happy ghast does)
  const shrunk = { ...body, root: part('root', { k: [part('head', { c: [0] }), part('body', { c: [0], s: [0.9375, 0.9375, 0.9375] })] }) }
  const harness = { rt: 'armor_cutout_no_cull', cull: false, m: IDENTITY, tex: 'minecraft:textures/entity/equipment/cow_body/white_harness.png', root: part('root', { k: [part('harness', { c: [0] })] }) }
  // (a banner: its cloth, and the base pattern in the banner's colour)
  const flag = { rt: 'entity_solid', cull: true, m: IDENTITY, tex: 'minecraft:textures/entity/banner/banner_base.png', root: part('flag', { c: [0] }) }
  const basePattern = { rt: 'banner_pattern', cull: true, m: IDENTITY, tex: 'minecraft:textures/entity/banner/base.png', tint: -5231066, root: part('flag', { c: [0] }) }
  return {
    bannerPatterns: { 'minecraft:stripe_top': 'stripe_top', 'minecraft:creeper': 'creeper' },
    atlas: { 'minecraft:textures/block/stone.png': [0.5, 0.25, 0.5625, 0.3125] },
    dyeColours: { blue: 0x3c44aa, white: 0xf9fffe },
    equippable: { blue_harness: ['body', 'blue_harness'] },
    equipment: { blue_harness: { cow_body: [{ tex: 'minecraft:textures/entity/equipment/cow_body/blue_harness.png' }] } },
    cubes: [SQUARE],
    entities: {
      cow: { width: 0.9, height: 1.4, box: [0.9, 1.4, 0.9], renderer: 'CowRenderer', layers: [body] },
      'wolf#ashen': { width: 0.6, height: 0.85, box: [0.6, 0.85, 0.6], renderer: 'WolfRenderer', layers: [body] },
      'wolf#ashen#tame': { width: 0.6, height: 0.85, box: [0.6, 0.85, 0.6], renderer: 'WolfRenderer', layers: [body] },
      'wolf#pale': { width: 0.6, height: 0.85, box: [0.6, 0.85, 0.6], renderer: 'WolfRenderer', layers: [body] },
      'wolf#tame': { width: 0.6, height: 0.85, box: [0.6, 0.85, 0.6], renderer: 'WolfRenderer', layers: [body] },
      'cow#body': { width: 0.9, height: 1.4, box: [0.9, 1.4, 0.9], renderer: 'CowRenderer', layers: [shrunk, harness] },
      'cow#baby': { width: 0.45, height: 0.7, box: [0.45, 0.7, 0.45], renderer: 'CowRenderer', layers: [body] },
      'cow#cold': { width: 0.9, height: 1.4, box: [0.9, 1.4, 0.9], renderer: 'CowRenderer', layers: [body] },
      'cow#warm': { width: 0.9, height: 1.4, box: [0.9, 1.4, 0.9], renderer: 'CowRenderer', layers: [body] },
      'sheep#c14': { width: 0.9, height: 1.3, box: [0.9, 1.3, 0.9], renderer: 'SheepRenderer', layers: [body] },
      'painting#kebab': { width: 0.5, height: 0.5, box: [1, 1, 0.0625], renderer: 'PaintingRenderer', layers: [{ rt: 'entity_solid_z_offset_forward', cull: true, quads: { 'minecraft:textures/painting/kebab.png': new Array(48).fill(0) } }] },
      'painting#pool': { width: 0.5, height: 0.5, box: [2, 1, 0.0625], renderer: 'PaintingRenderer', layers: [{ rt: 'entity_solid_z_offset_forward', cull: true, quads: { 'minecraft:textures/painting/pool.png': new Array(48).fill(0) } }] },
      experience_orb: { width: 0.5, height: 0.5, box: [0.5, 0.5, 0.5], renderer: 'ExperienceOrbRenderer', layers: [{ rt: 'entity_translucent', cull: true, quads: { 'minecraft:textures/entity/experience/experience_orb.png': new Array(48).fill(0) } }] },
      'armor#iron': { width: 0.5, height: 2, box: [0.5, 2, 0.5], renderer: 'ArmorStandRenderer', layers: [body, armour('minecraft:textures/entity/equipment/humanoid/iron.png', ['head']), armour('minecraft:textures/entity/equipment/humanoid/iron.png', ['body', 'right_arm']), armour('minecraft:textures/entity/equipment/humanoid_leggings/iron.png', ['body', 'right_leg']), armour('minecraft:textures/entity/equipment/humanoid/iron.png', ['right_leg'])] },
      item: { width: 0.25, height: 0.25, box: [0.25, 0.25, 0.25], renderer: 'ItemEntityRenderer', layers: [] }
    },
    blockModels: [[body], [flag, basePattern]],
    blocks: { 'minecraft:bell[attachment=floor,facing=north,powered=false]': 0, 'minecraft:red_banner[rotation=0]': 1 },
    items: {
      stone: { layers: [{ rt: 'item_cutout', cull: true, m: IDENTITY, quads: { 'minecraft:textures/block/stone.png': new Array(48).fill(0) } }], fixed: [[2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]], hand: [IDENTITY] },
      diamond: { flat: true, ground: [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1], fixed: [IDENTITY], hand: [IDENTITY] }
    }
  }
}

beforeEach(() => gameModels.setGameModels(fixture()))
afterAll(() => gameModels.setGameModels(null))

describe('the game\'s own models, read from the file the client wrote', () => {
  test('texture names become the viewer\'s paths (blocks and items in the plural)', () => {
    expect(gameModels.texturePath('26.1', 'minecraft:textures/entity/cow/cow.png')).toBe('textures/26.1/entity/cow/cow.png')
    expect(gameModels.texturePath('26.1', 'minecraft:textures/block/stone.png')).toBe('textures/26.1/blocks/stone.png')
    expect(gameModels.texturePath('26.1', 'minecraft:textures/item/diamond.png')).toBe('textures/26.1/items/diamond.png')
  })

  test('a block state is named with its properties in order', () => {
    expect(gameModels.blockStateKey('bell', { powered: 'false', facing: 'north', attachment: 'floor' })).toBe('minecraft:bell[attachment=floor,facing=north,powered=false]')
    expect(gameModels.blockStateKey('stone')).toBe('minecraft:stone[]')
    expect(gameModels.hasGameBlockModel('bell', { powered: 'false', facing: 'north', attachment: 'floor' })).toBe(true)
    expect(gameModels.hasGameBlockModel('bell', { powered: 'true', facing: 'north', attachment: 'floor' })).toBe(false)
  })

  test('a block with a model in the file is a block entity; none is without the file', () => {
    expect(isBlockEntity('bell')).toBe(true)
    expect(isBlockEntity('stone')).toBe(false)
    expect(isBlockEntity('chest')).toBe(true)
    gameModels.setGameModels(null)
    expect(isBlockEntity('bell')).toBe(false)
    expect(gameModels.gameBlockMesh('bell', {}, '26.1')).toBe(null)
  })

  test('a type\'s variants are listed in the registry\'s order, its young apart', () => {
    expect(gameModels.variantNames('cow')).toEqual(['cold', 'warm']) // (not cow#body, a look of them all)
    expect(gameModels.variantNames('wolf')).toEqual(['ashen', 'pale'])
    expect(gameModels.variantNames('painting')).toEqual(['kebab', 'pool'])
    expect(gameModels.hasGameModel('item')).toBe(false) // nothing drawn for it
    expect(gameModels.gameModelBox('painting#pool')).toEqual([2, 1, 0.0625])
  })

  test('something worn on the body is put on in its own pictures, the wearer scaled as its model has it, and taken off again', () => {
    const mesh = gameModels.gameEntityMesh('cow', '26.1')
    const { parts } = mesh.gameModel
    gameModels.wearOnBody(mesh, 'cow', 'blue_harness', '26.1')
    expect(mesh.gameModel.body).toBeDefined()
    expect(parts.harness).toHaveLength(1)
    expect(parts.body[0].scale.toArray()).toEqual([0.9375, 0.9375, 0.9375])
    expect(parts.head[0].scale.toArray()).toEqual([1, 1, 1])
    gameModels.wearOnBody(mesh, 'cow', null, '26.1')
    expect(mesh.gameModel.body).toBeUndefined()
    expect(parts.harness).toHaveLength(0)
    expect(parts.body[0].scale.toArray()).toEqual([1, 1, 1])
    gameModels.wearOnBody(mesh, 'cow', { name: 'blue_harness' }, '26.1')
    expect(parts.harness).toHaveLength(1)
    expect(parts.body[0].scale.x).toBe(0.9375)
    // (nothing to do for what has no body entry, or whose first layer is not a part tree)
    const orb = gameModels.gameEntityMesh('experience_orb', '26.1')
    expect(() => gameModels.wearOnBody(orb, 'experience_orb', null, '26.1')).not.toThrow()
    expect(() => gameModels.wearOnBody(orb, 'experience_orb', 'blue_harness', '26.1')).not.toThrow()
  })

  test('an item that glints has its quads again in the glint, over its picture\'s place in the atlas', () => {
    const meshes = (mesh) => { const found = []; mesh.traverse((part) => { if (part.isMesh) found.push(part) }); return found }
    expect(meshes(gameModels.gameItemMesh('stone', 'fixed', '26.1'))).toHaveLength(1)
    const shining = meshes(gameModels.gameItemMesh('stone', 'fixed', '26.1', true))
    expect(shining).toHaveLength(2)
    const glint = shining.find((mesh) => mesh.material.userData.glint)
    expect(glint.material.vertexColors).toBe(false)
    // (the quad's corners all at u, v = 0: the picture's corner in the atlas)
    expect(Array.from(glint.geometry.getAttribute('uv').array.slice(0, 2))).toEqual([0.5, 0.25])
  })

  test('a held banner and a shield show their patterns too, by id, by number in the registry or given whole', () => {
    const tints = (mesh) => {
      const found = []
      mesh.traverse((part) => { if (part.isMesh && part.material.userData.tint) found.push(part.material.userData.tint.map((value) => Math.round(value * 255))) })
      return found
    }
    gameModels.setGameModels({ ...fixture(), items: { white_banner: { layers: fixture().blockModels[1], fixed: [IDENTITY, IDENTITY] } } })
    // (number 1 in the sorted registry: minecraft:stripe_top, after minecraft:creeper)
    const mesh = gameModels.gameItemMesh('white_banner', 'fixed', '26.1', false, { patterns: [{ id: 1, color: 'blue' }, { asset: 'minecraft:creeper' }] })
    expect(tints(mesh)).toEqual([[255, 255, 255], [0xb0, 0x2e, 0x26], [0x3c, 0x44, 0xaa], [0xf9, 0xff, 0xfe]])
    // (a base colour tints the base pattern: a shield's)
    const based = gameModels.gameItemMesh('white_banner', 'fixed', '26.1', false, { patterns: [], base: 'blue' })
    expect(tints(based)[1]).toEqual([0x3c, 0x44, 0xaa])
  })

  test('a banner shows its patterns over its base, each in its dye, at most 16', () => {
    const layers = (mesh) => mesh.children.map((posed) => posed.children[0].children[0].material.userData)
    expect(layers(gameModels.gameBlockMesh('red_banner', { rotation: '0' }, '26.1'))).toHaveLength(2)
    const patterned = gameModels.gameBlockMesh('red_banner', { rotation: '0' }, '26.1', {
      patterns: [{ pattern: 'minecraft:stripe_top', color: 'blue' }, { pattern: { asset_id: 'minecraft:creeper', translation_key: 'x' } }, { pattern: 'minecraft:unknown', color: 'blue' }]
    })
    const tints = layers(patterned).map((userData) => userData.tint.map((value) => Math.round(value * 255)))
    // (the cloth, the base in red, a blue stripe, a creeper in white where no dye is named, nothing for an unknown pattern)
    expect(tints).toEqual([[255, 255, 255], [0xb0, 0x2e, 0x26], [0x3c, 0x44, 0xaa], [0xf9, 0xff, 0xfe]])
    const many = { patterns: Array.from({ length: 20 }, () => ({ pattern: 'minecraft:creeper', color: 'blue' })) }
    expect(layers(gameModels.gameBlockMesh('red_banner', { rotation: '0' }, '26.1', many))).toHaveLength(2 + 16)
  })

  test('an entity is built part by part, half a turn from the file\'s pose, hidden parts hidden', () => {
    const mesh = gameModels.gameEntityMesh('cow', '26.1')
    expect(mesh.children[0].rotation.y).toBeCloseTo(Math.PI)
    expect(Object.keys(mesh.gameModel.parts).sort()).toEqual(['body', 'hat', 'head', 'right_arm', 'root'])
    expect(mesh.gameModel.parts.hat[0].visible).toBe(false)
    const geometry = mesh.gameModel.parts.head[0].children[0].geometry
    expect(geometry.getAttribute('position').count).toBe(6) // one square, two triangles
    expect(Array.from(geometry.getAttribute('position').array.slice(0, 9))).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0]) // sixteenths to blocks
    expect(gameModels.gameEntityMesh('unknown', '26.1')).toBe(null)
    mesh.dispose()
  })

  test('the head follows a look and the limbs a walk, by what the file says of each part', () => {
    const mesh = gameModels.gameEntityMesh('cow', '26.1')
    const head = mesh.gameModel.parts.head[0]
    const arm = mesh.gameModel.parts.right_arm[0]
    gameModels.poseGameModel(mesh, { headYaw: 0.5, headPitch: -0.25 })
    expect([head.rotation.x, head.rotation.y]).toEqual([-0.25, 0.5])
    // phase 2 of 8 of the cycle is where this arm swings by 1 radian at full speed
    gameModels.poseGameModel(mesh, { walkPos: gameModels.WALK_CYCLE * 2 / 8, walkSpeed: 0.5 })
    expect(arm.rotation.x).toBeCloseTo(0.5)
    gameModels.poseGameModel(mesh, { walkPos: gameModels.WALK_CYCLE * 2.5 / 8, walkSpeed: 3 })
    expect(arm.rotation.x).toBeCloseTo(0.5) // half way to the next phase, the speed capped at 1
    gameModels.poseGameModel(mesh, { walkSpeed: 0 })
    expect(arm.rotation.x).toBe(0)
    expect(head.rotation.y).toBe(0.5) // the look is kept
    gameModels.rotateGameModelPart(mesh, 'head', [90, 0, 0])
    expect(head.rotation.x).toBeCloseTo(Math.PI / 2)
  })

  test('what faces the camera is turned to it and not half round', () => {
    const orb = gameModels.gameEntityMesh('experience_orb', '26.1')
    expect(orb.gameModel.facesCamera).toBe(true)
    expect(orb.children[0].rotation.y).toBe(0)
    const camera = new THREE.PerspectiveCamera()
    camera.rotation.set(0.3, 1, 0)
    camera.updateMatrixWorld()
    gameModels.faceGameModel(orb, camera)
    expect(orb.gameModel.facing.quaternion.equals(camera.quaternion)).toBe(true)
    // (lifted 0.1 straight up first, ExperienceOrbRenderer's translate, then turned about there)
    orb.updateMatrixWorld(true)
    const centre = new THREE.Vector3().setFromMatrixPosition(orb.gameModel.facing.matrixWorld)
    expect([centre.x, centre.y, centre.z]).toEqual([0, 0.1, 0].map(v => expect.closeTo(v, 6)))
    const cow = gameModels.gameEntityMesh('cow', '26.1')
    gameModels.faceGameModel(cow, camera)
    expect(cow.quaternion.equals(new THREE.Quaternion())).toBe(true)
  })

  test('armour a file has on an entity is not part of it (wearing.js puts on what it wears)', () => {
    const stand = gameModels.gameEntityMesh('armor#iron', '26.1')
    expect(stand.children[0].children.length).toBe(1) // the stand alone
  })

  test('an arm swings by what the file says of it and is back where it was at the end; idle arms sway', () => {
    const file = fixture()
    const arm = file.entities.cow.layers[0].root.k.find(({ n }) => n === 'right_arm')
    arm.a = Array.from({ length: 12 }, (_, at) => at === 3 ? [16, 0, 0, 1, 0, 0] : [0, 0, 0, 0, 0, 0])
    arm.b = 1
    gameModels.setGameModels(file)
    const mesh = gameModels.gameEntityMesh('cow', '26.1')
    const group = mesh.gameModel.parts.right_arm[0]
    gameModels.poseGameModel(mesh, { attackTime: 3 / 12 })
    expect([group.position.x, group.rotation.x]).toEqual([1, 1])
    // (between moments, a cubic through four of them: half way from a lone peak, a little over half)
    gameModels.poseGameModel(mesh, { attackTime: 3.5 / 12 })
    expect(group.position.x).toBeCloseTo(0.5625)
    gameModels.poseGameModel(mesh, { attackTime: 1 })
    expect([group.position.x, group.rotation.x]).toEqual([0, 0])
    gameModels.poseGameModel(mesh, { attackTime: 0, age: 25 })
    expect(group.rotation.z).not.toBe(0)
    gameModels.poseGameModel(mesh, { age: gameModels.REST_AGE })
    expect(group.rotation.z).toBeCloseTo(0)
  })

  test('a trim is its pattern with one palette\'s colours for the other\'s, and what is clear stays clear', () => {
    const grey = [224, 224, 224, 255, 0, 0, 0, 255]
    const gold = [255, 253, 144, 255, 98, 56, 0, 255]
    const pixels = [0, 0, 0, 255, 224, 224, 224, 255, 224, 224, 224, 0, 1, 2, 3, 255]
    expect(Array.from(gameModels.swapPalette(pixels, grey, gold))).toEqual([98, 56, 0, 255, 255, 253, 144, 255, 224, 224, 224, 0, 1, 2, 3, 255])
  })

  test('an item: its model under a display\'s pose, or for a sprite the pose alone', () => {
    const ground = gameModels.gameItemMesh('stone', 'ground', '26.1')
    expect(ground.children[0].matrix.elements[0]).toBe(1)
    const framed = gameModels.gameItemMesh('stone', 'fixed', '26.1')
    expect(framed.children[0].matrix.elements[0]).toBe(2)
    expect(gameModels.gameItemMesh('diamond', 'ground', '26.1')).toBe(null)
    // a sprite is built around its middle: the pose puts back the half block the game's model starts at
    const pose = gameModels.gameItemPose('diamond', 'ground')
    expect(new THREE.Vector3(0, 0, 0).applyMatrix4(pose).toArray()).toEqual([0.25, 0.25, 0.25])
    expect(gameModels.gameItemPose('stone', 'ground')).toBe(undefined)
    expect(gameModels.gameItemPose('nothing', 'fixed')).toBe(undefined)
  })
})

describe('which model an entity\'s metadata calls for', () => {
  test('the most particular the file has, else the type\'s own', () => {
    expect(gameModelKey('cow', {})).toBe('cow')
    expect(gameModelKey('cow', { baby: true })).toBe('cow#baby')
    expect(gameModelKey('cow', { variant: 1 })).toBe('cow#warm')
    expect(gameModelKey('cow', { variant: { variantId: 0 } })).toBe('cow#cold')
    expect(gameModelKey('cow', { variant: 1, baby: true })).toBe('cow#warm') // no young of that kind in the file
    // a tamed wolf in its own variant's tamed picture, else its variant's; the plain tamed one without a variant
    expect(gameModelKey('wolf', { variant: 0, flags: 4 })).toBe('wolf#ashen#tame')
    expect(gameModelKey('wolf', { variant: 1, flags: 4 })).toBe('wolf#pale')
    expect(gameModelKey('wolf', { variant: 1 })).toBe('wolf#pale')
    expect(gameModelKey('wolf', { flags: 4 })).toBe('wolf#tame')
    expect(gameModelKey('sheep', { wool: 14 })).toBe('sheep#c14')
    expect(gameModelKey('sheep', { wool: 3 })).toBe(undefined)
    expect(gameModelKey('painting', { painting_variant: { variantId: 1 } })).toBe('painting#pool')
    expect(gameModelKey('zombie', {})).toBe(undefined)
  })

  test('a mob about to strike has its arms up, by its flags and its weapon', () => {
    const file = fixture()
    for (const key of ['skeleton', 'skeleton#aggressive', 'skeleton#aggressive#bow', 'pillager', 'pillager#crossbow', 'zombie', 'zombie#baby', 'zombie#aggressive', 'zombie#aggressive#baby']) file.entities[key] = file.entities.cow
    gameModels.setGameModels(file)
    expect(gameModelKey('skeleton', { mob_flags: 0 }, ['bow'])).toBe('skeleton')
    expect(gameModelKey('skeleton', { mob_flags: 4 }, ['bow'])).toBe('skeleton#aggressive#bow')
    expect(gameModelKey('skeleton', { mob_flags: 4 }, ['stone_sword'])).toBe('skeleton#aggressive')
    expect(gameModelKey('pillager', {}, [{ name: 'crossbow', charged: 'arrow' }])).toBe('pillager#crossbow')
    expect(gameModelKey('zombie', { mob_flags: 4, baby: true })).toBe('zombie#aggressive#baby')
    expect(gameModelKey('zombie', { baby: true })).toBe('zombie#baby')
  })
})

describe('where a hanging entity is, from the block the server names', () => {
  test('a frame sits against the wall behind it', () => {
    // facing north (the viewer's yaw 0): the wall is to the south
    expect(hangingPosition('item_frame', { x: 10, y: 64, z: -3 }, 0, 0)).toEqual({ x: 10.5, y: 64.5, z: -2.5 + 0.46875 })
    // facing east (the game's yaw 270, the viewer's -pi/2)
    const east = hangingPosition('item_frame', { x: 10, y: 64, z: -3 }, -Math.PI / 2, 0)
    expect(east.x).toBeCloseTo(10.5 - 0.46875)
    expect(east.z).toBeCloseTo(-2.5)
    // on a floor, looking up
    expect(hangingPosition('item_frame', { x: 0, y: 0, z: 0 }, 0, Math.PI / 2).y).toBeCloseTo(0.5 - 0.46875)
  })

  test('a painting of even width or height is half a block to its left or up', () => {
    const odd = hangingPosition('painting', { x: 0, y: 0, z: 0 }, 0, 0, [1, 1, 0.0625])
    expect([odd.x, odd.y]).toEqual([0.5, 0.5])
    // two wide, facing north: its left is west
    const wide = hangingPosition('painting', { x: 0, y: 0, z: 0 }, 0, 0, [2, 2, 0.0625])
    expect([wide.x, wide.y]).toEqual([0, 1])
  })
})

describe('banner patterns as worlds kept them before 1.20.5', () => {
  const { bannerPatterns } = require('../viewer/lib/bannerPatterns')
  test('each code as its id, each colour number as its dye (BannerPatternFormatFix)', () => {
    expect(bannerPatterns({ Patterns: [{ Pattern: 'rd', Color: 14 }, { Pattern: 'moj', Color: 0 }, { Pattern: 'gru' }] })).toEqual([
      { pattern: 'diagonal_up_right', color: 'red' }, { pattern: 'mojang', color: 'white' }, { pattern: 'gradient_up', color: 'white' }
    ])
    expect(bannerPatterns({ patterns: [{ pattern: 'minecraft:cross', color: 'blue' }] })).toEqual([{ pattern: 'minecraft:cross', color: 'blue' }])
    expect(bannerPatterns({})).toEqual([])
  })
})
