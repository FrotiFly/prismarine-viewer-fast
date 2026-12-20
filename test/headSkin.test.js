/* eslint-env jest */
const { headSkin, offlineUuid, uuidString, defaultSkin } = require('../viewer/lib/headSkin')

describe('the skin on a player head', () => {
  test('the texture its profile names, before all else', () => {
    expect(headSkin({ texture: 'minecraft:entity/player/wide/zuri', id: [1, 2, 3, 4] }, '26.1')).toBe('textures/26.1/entity/player/wide/zuri.png')
  })

  test('else the skin its textures property points to', () => {
    const value = Buffer.from(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } } })).toString('base64')
    expect(headSkin({ name: 'Someone', properties: [{ name: 'textures', value }] }, '26.1')).toBe('http://textures.minecraft.net/texture/abc')
  })

  test('else the default skin for its id, or for the offline UUID of its name', () => {
    expect(uuidString([1, 2, 3, 4])).toBe('00000001-0000-0002-0000-000300000004')
    // (the xor of the quarters, 1^2^3^4 = 4: the fifth of the slim ones)
    expect(headSkin({ id: [1, 2, 3, 4] }, '26.1')).toBe('textures/26.1/entity/player/slim/makena.png')
    expect(offlineUuid('Notch')).toBe('b50ad385-829d-3141-a216-7e7d7539ba7f')
    const { skinModel, defaultSkin: skin } = defaultSkin(offlineUuid('Notch'))
    expect(headSkin('Notch', '26.1')).toBe(`textures/26.1/entity/player/${skinModel === 'slim' ? 'slim' : 'wide'}/${skin}.png`)
    expect(headSkin({ name: 'Notch' }, '26.1')).toBe(headSkin('Notch', '26.1'))
  })

  test('none for no profile: the model\'s own', () => {
    expect(headSkin(undefined, '26.1')).toBe(undefined)
  })
})
