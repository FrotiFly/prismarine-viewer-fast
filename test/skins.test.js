/* eslint-env jest */
const { defaultSkin } = require('../viewer/lib/worldView')

describe('the default skin of a player without one (DefaultPlayerSkin.get)', () => {
  // offline UUIDs (UUID.nameUUIDFromBytes("OfflinePlayer:<name>")) and the index the JDK gives:
  // Math.floorMod(uuid.hashCode(), 18) into nine slim skins followed by the same nine wide
  test('matches the game for offline players', () => {
    expect(defaultSkin('c1fc4352-1f35-3a62-8dff-272e3ff117d1')).toEqual({ skinModel: undefined, defaultSkin: 'efe' }) // Ada
    expect(defaultSkin('9fc31ef6-5c67-35c5-9415-92b1944347de')).toEqual({ skinModel: undefined, defaultSkin: 'noor' }) // Bram
    expect(defaultSkin('bc4b4923-e34d-3367-a0e7-f642f34b0a9d')).toEqual({ skinModel: 'slim', defaultSkin: 'kai' }) // Cleo
    expect(defaultSkin('a224f938-f9eb-344a-bdf6-44cc2be08c09')).toEqual({ skinModel: undefined, defaultSkin: 'steve' }) // Dov
    expect(defaultSkin('36532b5e-c442-3dbb-a24c-c7e55d0f979a')).toEqual({ skinModel: 'slim', defaultSkin: 'makena' }) // Alex
  })

  test('takes a UUID without dashes, and nothing from what is not one', () => {
    expect(defaultSkin('c1fc43521f353a628dff272e3ff117d1')).toEqual({ skinModel: undefined, defaultSkin: 'efe' })
    expect(defaultSkin(undefined)).toEqual({})
    expect(defaultSkin('not-a-uuid')).toEqual({})
  })
})
