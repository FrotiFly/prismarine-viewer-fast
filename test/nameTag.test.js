/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const { componentRuns, tagHeight } = require('../viewer/lib/nameTag')
const { layoutText, sheetGlyphs } = require('../viewer/lib/gameFont')
const { entityNameTag } = require('../viewer/lib/worldView')

describe('text components as runs of styled text', () => {
  test('JSON, parsed or not, with what is inherited and what is not', () => {
    const component = { text: 'Bob', color: 'red', bold: true, extra: [{ text: ' the ', color: '#0000ff' }, 'builder'] }
    const runs = [{ text: 'Bob', color: 0xff5555, bold: true }, { text: ' the ', color: 0x0000ff, bold: true }, { text: 'builder', color: 0xff5555, bold: true }]
    expect(componentRuns(component)).toEqual(runs)
    expect(componentRuns(JSON.stringify(component))).toEqual(runs)
  })

  test('NBT, as entity metadata has it', () => {
    expect(componentRuns({ type: 'compound', value: { color: { type: 'string', value: 'gold' }, text: { type: 'string', value: 'Bessie' } } })).toEqual([{ text: 'Bessie', color: 0xffaa00 }])
  })

  test('section signs: a colour ends the formats before it, r ends everything', () => {
    expect(componentRuns('§lA§cB§rC')).toEqual([{ text: 'A', bold: true }, { text: 'B', color: 0xff5555 }, { text: 'C' }])
    expect(componentRuns(null)).toEqual([])
  })
})

describe('the game\'s font', () => {
  // Two cells of four pixels: an i one pixel wide, and an n of three
  const pixels = { width: 8, height: 4, data: new Uint8Array(8 * 4 * 4) }
  for (const [x, y] of [[0, 0], [0, 2], [4, 1], [6, 3]]) pixels.data[(y * 8 + x) * 4 + 3] = 255
  const glyphs = sheetGlyphs(pixels, { chars: ['in'], height: 8, ascent: 7 }, 0)
  const font = { glyphs, spaces: { ' ': 4 }, sheets: [] }

  test('a glyph is as wide as its last column with anything in it, and one more', () => {
    // (drawn at twice the picture's size: 8 high from cells of 4)
    expect(glyphs.i).toMatchObject({ advance: 3, top: 0, width: 8, height: 8 })
    expect(glyphs.n.advance).toBe(7)
  })

  test('a line runs glyph by glyph; bold is a pixel wider; a line under starts a pixel early', () => {
    expect(layoutText([{ text: 'in i' }], font)).toMatchObject({ width: 3 + 7 + 4 + 3 })
    const styled = layoutText([{ text: 'i', bold: true, underlined: true, color: 0xff0000 }], font)
    expect(styled.width).toBe(4)
    expect(styled.effects).toEqual([{ x0: -1, y0: 8, x1: 4, y1: 9, color: 0xff0000 }])
  })

  test('a tag hangs half a block over its entity', () => {
    expect(tagHeight(1.8)).toBeCloseTo(2.3)
  })
})

describe('what a name tag says', () => {
  const registry = { entitiesByName: { cow: { metadataKeys: ['shared_flags', 'custom_name', 'custom_name_visible'] } } }
  const message = (json) => ({ json })

  test('a player\'s name in their team\'s prefix and colour', () => {
    const bot = { registry, username: 'me', teamMap: { Oda: { team: 'reds', color: 'red', prefix: message({ text: '[Red] ', color: 'gray' }), suffix: message({ text: '' }), nameTagVisibility: 'always' } } }
    expect(entityNameTag(bot, { username: 'Oda' })).toEqual({ text: [{ text: '[Red] ', color: 0xaaaaaa }, { text: 'Oda', color: 0xff5555 }], team: true })
    expect(entityNameTag(bot, { username: 'Mia' })).toEqual({ text: [{ text: 'Mia' }] })
  })

  test('a team can hide it, from everyone or from the others', () => {
    const team = (nameTagVisibility) => ({ team: 'reds', nameTagVisibility })
    const bot = (visibility, mine) => ({ registry, username: 'me', teamMap: { Oda: team(visibility), me: mine } })
    expect(entityNameTag(bot('never'), { username: 'Oda' })).toBe(null)
    expect(entityNameTag(bot('hideForOtherTeams', { team: 'blues' }), { username: 'Oda' })).toBe(null)
    expect(entityNameTag(bot('hideForOtherTeams', { team: 'reds' }), { username: 'Oda' })).not.toBe(null)
    expect(entityNameTag(bot('hideForOwnTeam', { team: 'reds' }), { username: 'Oda' })).toBe(null)
  })

  test('the score under names, where the server shows one', () => {
    const bot = { registry, username: 'me', teamMap: {}, scoreboard: { belowName: { title: message({ text: 'hearts' }), itemsMap: { Oda: { value: 7 } } } } }
    expect(entityNameTag(bot, { username: 'Oda' }).below).toEqual([{ text: '7 ' }, { text: 'hearts' }])
  })

  test('anything else only with a name that always shows', () => {
    const bot = { registry }
    expect(entityNameTag(bot, { name: 'cow', metadata: [0, 'Bessie', true] })).toEqual({ text: [{ text: 'Bessie' }] })
    expect(entityNameTag(bot, { name: 'cow', metadata: [0, 'Bessie', false] })).toBe(null)
    expect(entityNameTag(bot, { name: 'cow', metadata: [0] })).toBe(null)
  })
})
