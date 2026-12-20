// A JSON file that is one object of many entries, of which few are ever asked for (the models of every block):
// each is parsed when it is first read, and the rest stay text.

const QUOTE = 34
const BACKSLASH = 92

// (copied out only when backed by SharedArrayBuffer: TextDecoder rejects shared memory)
const decoder = new TextDecoder()
const hasShared = typeof SharedArrayBuffer !== 'undefined'
const textOf = (bytes, start, end) => {
  const view = bytes.subarray(start, end)
  return decoder.decode(hasShared && bytes.buffer instanceof SharedArrayBuffer ? new Uint8Array(view) : view)
}

// Where the value of each entry of the object is in the text: [key, start, end...]. `bytes`: UTF-8.
function entriesOf (bytes) {
  const found = []
  const len = bytes.length
  let depth = 0
  let key = null // the text of the key whose value is being gone over
  let start = 0
  for (let at = 0; at < len; at++) {
    const byte = bytes[at]
    if (byte === QUOTE) {
      const from = at++
      while (bytes[at] !== QUOTE) at += bytes[at] === BACKSLASH ? 2 : 1
      if (depth === 1 && key === null) key = JSON.parse(textOf(bytes, from, at + 1))
    } else if (byte === 123 || byte === 91) { // { [
      depth++
      if (depth === 2) {
        while (++at < len) {
          const c = bytes[at]
          if (c === QUOTE) {
            while (bytes[++at] !== QUOTE) if (bytes[at] === BACKSLASH) at++
          } else if (c === 123 || c === 91) depth++
          else if (c === 125 || c === 93) {
            if (--depth === 1) break
          }
        }
      }
    } else if (byte === 125 || byte === 93) { // } ]
      if (--depth === 0 && key !== null) found.push(key, start, at)
    } else if (depth === 1) {
      if (byte === 58) start = at + 1 // :
      else if (byte === 44) { // ,
        found.push(key, start, at)
        key = null
      }
    }
  }
  return found
}

/** The object in `bytes` (a Uint8Array of JSON, which must not change afterwards). */
function lazyJson (bytes) {
  const object = {}
  const found = entriesOf(bytes)
  for (let i = 0; i < found.length; i += 3) {
    const key = found[i]
    const start = found[i + 1]
    const end = found[i + 2]
    Object.defineProperty(object, key, {
      enumerable: true,
      configurable: true,
      get () {
        const value = JSON.parse(textOf(bytes, start, end))
        Object.defineProperty(object, key, { value, enumerable: true, configurable: true, writable: true })
        return value
      }
    })
  }
  return object
}

module.exports = { lazyJson }
