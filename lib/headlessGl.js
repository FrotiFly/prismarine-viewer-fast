// Draw calls of headless-gl (the `gl` package, WebGL without a browser) without the one thing they spend most
// of their time on: to be sure that no index points past the vertices, drawElements looks through all the
// indices of a draw, each time it is drawn. What a buffer holds does not change between two uploads, so the
// largest index of a range is worked out once here and remembered with the buffer's contents; everything else
// drawElements checks is still checked each time.
//
// Call it before a context is made. Does nothing (and returns false) where the package is not built as it
// was when this was written (8.1).
const TRIANGLES = 4
const ARRAYS = { 5123: Uint16Array, 5125: Uint32Array } // UNSIGNED_SHORT, UNSIGNED_INT

function quickenDraws () {
  let Context
  try {
    const from = { paths: [require.resolve('node-canvas-webgl/lib'), __dirname] }
    Context = require(require.resolve('gl/src/javascript/webgl-rendering-context', from)).WebGLRenderingContext
  } catch (err) {
    return false
  }
  const checked = Context.prototype
  const native = Object.getPrototypeOf(checked)
  if (checked.quickened) return true
  for (const name of ['_checkStencilState', '_framebufferOk', '_checkVertexAttribState', 'drawElements', 'bufferSubData']) if (typeof checked[name] !== 'function') return false
  if (typeof native.drawElements !== 'function') return false

  // contents of an element buffer (a new array with each bufferData) -> 'type,offset,count' -> largest index
  const largest = new WeakMap()
  const slow = checked.drawElements
  checked.drawElements = function (mode, count, type, offset) {
    const elements = this._vertexObjectState?._elementArrayBufferBinding?._elements
    const Indices = ARRAYS[type]
    const size = Indices?.BYTES_PER_ELEMENT
    if (mode !== TRIANGLES || !elements || !Indices || !(count > 0) || count % 3 !== 0 || offset % size !== 0 || offset + count * size > elements.length ||
      elements.byteOffset !== 0 || (type === 5125 && !this._extensions.oes_element_index_uint) || !this._vertexObjectState._attribs[0]._isPointer) {
      return slow.call(this, mode, count, type, offset)
    }
    let ranges = largest.get(elements)
    if (!ranges) largest.set(elements, ranges = new Map())
    const range = (offset < 0x100000 && count < 0x100000) ? ((count * 0x100000 + offset) * 2 + (type === 5125 ? 1 : 0)) : `${type},${offset},${count}`
    let max = ranges.get(range)
    if (max === undefined) {
      const indices = new Indices(elements.buffer, offset, count)
      max = 0
      for (let i = 0; i < count; i++) if (indices[i] > max) max = indices[i]
      ranges.set(range, max)
    }
    if (!this._checkStencilState() || !this._framebufferOk() || !this._checkVertexAttribState(max)) return
    return native.drawElements.call(this, mode, count, type, offset)
  }
  const change = checked.bufferSubData
  checked.bufferSubData = function (target, offset, data) {
    const elements = this._vertexObjectState?._elementArrayBufferBinding?._elements
    if (elements) largest.delete(elements)
    return change.call(this, target, offset, data)
  }
  checked.quickened = true
  return true
}

module.exports = { quickenDraws }
