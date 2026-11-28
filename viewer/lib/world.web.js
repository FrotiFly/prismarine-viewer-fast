// The page bundle draws what the server sends it and never keeps a copy of the world: the real module
// (./world.js) pulls in every version's game data, which would make the page hundreds of megabytes.
// webpack swaps this in for it in the page bundle only; the meshing worker keeps the real one.
class World {
  constructor () {
    throw new Error('a local world copy is not available in the browser page (it is used by the headless renderer)')
  }
}

module.exports = { World, lightByteOrderSwapped: () => false, swappedLightX: (x) => x }
