/* global XMLHttpRequest, document */
const THREE = require('three')

const textureCache = {}
function loadTexture (texture, cb) {
  if (!textureCache[texture]) {
    // textures.minecraft.net sends no CORS headers: player skins go through the
    // server's proxy route (lib/mineflayer.js)
    const url = texture.replace(/^https?:\/\/textures\.minecraft\.net\/texture\//, 'texture/')
    textureCache[texture] = new Promise(resolve => new THREE.TextureLoader().load(url, resolve, undefined, () => {}))
  }
  textureCache[texture].then(cb)
}

const pixelInFlight = {}
function readImageData (image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const data = ctx.getImageData(0, 0, image.width, image.height)
  canvas.width = 0
  canvas.height = 0
  return data
}
function loadPixels (texture, cb) {
  if (!pixelInFlight[texture]) {
    if (textureCache[texture]) {
      pixelInFlight[texture] = textureCache[texture].then(({ image }) => readImageData(image), () => null)
    } else {
      pixelInFlight[texture] = new Promise(resolve => new THREE.TextureLoader().load(texture, ({ image }) => {
        resolve(readImageData(image))
      }, undefined, () => resolve(null)))
    }
  }
  const promise = pixelInFlight[texture]
  promise.then((data) => {
    cb(data)
    if (pixelInFlight[texture] === promise) delete pixelInFlight[texture]
  })
}

function loadJSON (url, callback) {
  const xhr = new XMLHttpRequest()
  xhr.open('GET', url, true)
  xhr.responseType = 'json'
  xhr.onload = function () {
    const status = xhr.status
    if (status === 200) {
      callback(xhr.response)
    } else {
      throw new Error(url + ' not found')
    }
  }
  xhr.send()
}

// A file's bytes, as they are
function loadBytes (url, callback) {
  const xhr = new XMLHttpRequest()
  xhr.open('GET', url, true)
  xhr.responseType = 'arraybuffer'
  xhr.onload = function () {
    if (xhr.status !== 200) throw new Error(url + ' not found')
    callback(new Uint8Array(xhr.response))
  }
  xhr.send()
}

module.exports = { loadTexture, loadPixels, loadJSON, loadBytes }
