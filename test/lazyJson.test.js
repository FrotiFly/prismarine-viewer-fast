/* eslint-env jest */
const { lazyJson } = require('../viewer/lib/lazyJson')

test('an object read entry by entry is the object JSON.parse gives', () => {
  const object = { stone: { a: [1, { b: '}' }], 'c,:"': null }, 'es"cap\\ed': [[], {}], é: 'ü{"', number: -1.5e3, yes: true, last: {} }
  for (const text of [JSON.stringify(object), JSON.stringify(object, null, 2), '{}']) {
    const lazy = lazyJson(Buffer.from(text))
    expect(Object.keys(lazy)).toEqual(Object.keys(JSON.parse(text)))
    expect(lazy).toEqual(JSON.parse(text))
  }
  const lazy = lazyJson(Buffer.from(JSON.stringify(object)))
  expect(lazy.stone).toBe(lazy.stone) // parsed once
  expect(lazy.dirt).toBeUndefined()
})
