/* eslint-env jest */
const { prepareBlocksStates } = require('../viewer/lib/modelsBuilder')

// A cube_all with one face, and blocks that give it a texture plainly, or marked force_translucent (26.x:
// glass), directly or through another texture variable
function assets () {
  const tile = (u) => ({ u, v: 0, su: 1 / 16, sv: 1 / 16 })
  return {
    mcAssets: {
      blocksStates: {
        glass: { variants: { '': { model: 'block/glass' } } },
        stone: { variants: { '': { model: 'block/stone' } } },
        tinted: { variants: { '': { model: 'block/tinted' } } }
      },
      blocksModels: {
        cube_all: { textures: { particle: '#all', side: '#all' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#side' } } }] },
        glass: { parent: 'block/cube_all', textures: { all: { sprite: 'minecraft:block/glass', force_translucent: true } } },
        stone: { parent: 'block/cube_all', textures: { all: 'minecraft:block/stone' } },
        tinted: { parent: 'block/cube_all', textures: { all: '#pane', pane: { sprite: 'minecraft:block/glass', force_translucent: true } } }
      }
    },
    atlas: { json: { textures: { glass: tile(0), stone: tile(1 / 16), missing_texture: tile(2 / 16) } } }
  }
}

test('a face whose texture the model marks force_translucent is drawn blended; others as their pixels say', () => {
  const { mcAssets, atlas } = assets()
  const states = prepareBlocksStates(mcAssets, atlas)
  const face = (block) => states[block].variants[''].model.elements[0].faces.north.texture
  expect(face('glass').forceTranslucent).toBe(true)
  expect(face('glass').u).toBe(0)
  expect(face('stone').forceTranslucent).toBeUndefined()
  // (through another variable as well)
  expect(face('tinted').forceTranslucent).toBe(true)
})
