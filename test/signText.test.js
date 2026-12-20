/* eslint-env jest */
const THREE = require('three')
global.THREE = THREE
const nbt = require('prismarine-nbt')
const { signSides, firstLine } = require('../viewer/lib/signText')

// A font of six-pixel letters and four-pixel spaces, as loadFont gives one
const font = { spaces: { ' ': 4 }, glyphs: Object.fromEntries([...'abcdefghij'].map((char) => [char, { advance: 6 }])), sheets: [] }
const text = (runs) => runs.map((run) => run.text).join('')

describe('what a sign says', () => {
  test('both sides of a sign since 1.20, from its NBT as mineflayer keeps it', () => {
    const data = nbt.comp({
      front_text: nbt.comp({ messages: nbt.list(nbt.string(['Hello', '', 'there', ''])), color: nbt.string('red'), has_glowing_text: nbt.byte(1) }),
      back_text: nbt.comp({ messages: nbt.list(nbt.string(['', '', '', ''])), color: nbt.string('black'), has_glowing_text: nbt.byte(0) }),
      is_waxed: nbt.byte(0)
    })
    expect(signSides(data)).toEqual([
      { side: 'front', messages: ['Hello', '', 'there', ''], color: 'red', glowing: true },
      { side: 'back', messages: ['', '', '', ''], color: 'black', glowing: false }
    ])
  })

  test('one side before 1.20, its lines as JSON', () => {
    expect(signSides({ Text1: '{"text":"a"}', Text2: '""', Text3: '""', Text4: '""', Color: 'blue', GlowingText: 0 }))
      .toEqual([{ side: 'front', messages: ['{"text":"a"}', '""', '""', '""'], color: 'blue', glowing: false }])
  })

  test('nothing for what is not a sign', () => {
    expect(signSides(undefined)).toEqual([])
    expect(signSides({ Items: [] })).toEqual([])
  })
})

describe('the first line Font.split makes of a message', () => {
  test('a message that fits is whole', () => {
    expect(text(firstLine([{ text: 'abc def' }], font, 90))).toBe('abc def')
  })

  test('one that does not ends at its last space before the width, the space dropped', () => {
    // 'abc def ghi': 3*6 + 4 + 3*6 = 40, then a space (44) and 'ghi' runs past 50 at 'h'
    expect(text(firstLine([{ text: 'abc def ghi' }], font, 50))).toBe('abc def')
  })

  test('a word longer than the line is cut before the letter that passes the width', () => {
    expect(text(firstLine([{ text: 'abcdefghij' }], font, 20))).toBe('abc')
  })

  test('bold letters are a pixel wider, and runs keep their styles', () => {
    const runs = firstLine([{ text: 'ab', color: 1 }, { text: 'cd', bold: true }], font, 20)
    // 6 + 6 + 7 = 19, then 7 more passes 20
    expect(runs).toEqual([{ text: 'ab', color: 1 }, { text: 'c', bold: true }])
  })

  test('a line break ends the line', () => {
    expect(text(firstLine([{ text: 'ab\ncd' }], font, 90))).toBe('ab')
  })
})
