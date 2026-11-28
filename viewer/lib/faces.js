// The six faces of a model element and how a face's texture is laid on it, shared by the terrain mesher
// (models.js) and block items (entity/Item.js). It requires nothing: the browser's main bundle takes it
// in with the items, and models.js would bring minecraft-data with it.

// A texture coordinate across a face (0 to 1) pulled a hair towards the middle. A face's corners lie
// exactly on the edge of its texture's cell of the atlas, and a fragment drawn exactly there would be
// read from the next cell (a line of another texture along the edge of a block); at most a six
// hundredth of a texel, which shows nowhere else.
const UV_INSET = 1e-4
function insetUv (across) {
  return 0.5 + (across - 0.5) * (1 - 2 * UV_INSET)
}

// For each face: its normal, and its four corners as [x, y, z, u, v] (0 or 1 each)
const elemFaces = {
  up: {
    dir: [0, 1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    corners: [
      [0, 1, 1, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 0, 0, 0],
      [1, 1, 0, 1, 0]
    ]
  },
  down: {
    dir: [0, -1, 0],
    mask1: [1, 1, 0],
    mask2: [0, 1, 1],
    // (the texture's first corner is at low x, high z, as the game's bottom faces have it)
    corners: [
      [1, 0, 1, 1, 0],
      [0, 0, 1, 0, 0],
      [1, 0, 0, 1, 1],
      [0, 0, 0, 0, 1]
    ]
  },
  east: {
    dir: [1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [1, 1, 1, 0, 0],
      [1, 0, 1, 0, 1],
      [1, 1, 0, 1, 0],
      [1, 0, 0, 1, 1]
    ]
  },
  west: {
    dir: [-1, 0, 0],
    mask1: [1, 1, 0],
    mask2: [1, 0, 1],
    corners: [
      [0, 1, 0, 0, 0],
      [0, 0, 0, 0, 1],
      [0, 1, 1, 1, 0],
      [0, 0, 1, 1, 1]
    ]
  },
  north: {
    dir: [0, 0, -1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [1, 0, 0, 0, 1],
      [0, 0, 0, 1, 1],
      [1, 1, 0, 0, 0],
      [0, 1, 0, 1, 0]
    ]
  },
  south: {
    dir: [0, 0, 1],
    mask1: [1, 0, 1],
    mask2: [0, 1, 1],
    corners: [
      [0, 0, 1, 0, 1],
      [1, 0, 1, 1, 1],
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0]
    ]
  }
}

module.exports = { elemFaces, insetUv }
