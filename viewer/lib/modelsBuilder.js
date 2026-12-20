function cleanupBlockName (name) {
  if (name.startsWith('block') || name.startsWith('minecraft:block')) return name.split('/')[1]
  return name
}

function getModel (name, blocksModels) {
  name = cleanupBlockName(name)
  const data = blocksModels[name]
  if (!data) {
    return null
  }

  let model = { textures: {}, elements: [], ao: true }

  for (const axis in ['x', 'y', 'z']) {
    if (axis in data) {
      model[axis] = data[axis]
    }
  }

  if (data.parent) {
    model = getModel(data.parent, blocksModels)
  }
  if (data.textures) {
    Object.assign(model.textures, JSON.parse(JSON.stringify(data.textures)))
  }
  if (data.elements) {
    model.elements = JSON.parse(JSON.stringify(data.elements))
  }
  if (data.ambientocclusion !== undefined) {
    model.ao = data.ambientocclusion
  }
  return model
}

function unwrapTexture (ref) {
  // 26.x wraps some model texture refs in objects ({ sprite, force_translucent, ... })
  return typeof ref === 'object' && ref !== null ? ref.sprite : ref
}

// Whether a model texture ref is marked to be drawn blended whatever its pixels (26.x's Material
// force_translucent: glass, its panes, redstone dust)
const forcesTranslucent = (ref) => typeof ref === 'object' && ref !== null && ref.force_translucent === true

function prepareModel (model, texturesJson) {
  // resolve texture names eg west: #all -> blocks/stone, noting those that come to a ref marked
  // force_translucent on the way (FaceBakery.computeMaterialTransparency)
  const refs = { ...model.textures }
  const forced = new Set()
  for (const tex in model.textures) {
    let ref = refs[tex]
    let force = forcesTranslucent(ref)
    let root = unwrapTexture(ref)
    while (root.charAt(0) === '#') {
      ref = refs[root.substr(1)]
      force = force || forcesTranslucent(ref)
      root = unwrapTexture(ref)
    }
    model.textures[tex] = root
    if (force) forced.add(tex)
  }
  for (const tex in model.textures) {
    let name = model.textures[tex]
    name = cleanupBlockName(name)
    model.textures[tex] = texturesJson[name]
  }
  for (const elem of model.elements) {
    for (const sideName of Object.keys(elem.faces)) {
      const face = elem.faces[sideName]

      if (face.texture.charAt(0) === '#') {
        const name = face.texture.substr(1)
        face.texture = JSON.parse(JSON.stringify(model.textures[name]))
        if (forced.has(name)) face.texture.forceTranslucent = true
      } else if (
        !(cleanupBlockName(face.texture) in texturesJson) &&
        face.texture in model.textures
      ) {
        face.texture = JSON.parse(JSON.stringify(model.textures[face.texture]))
      } else {
        let name = face.texture
        name = cleanupBlockName(name)
        face.texture = JSON.parse(JSON.stringify(texturesJson[name]))
      }

      let uv = face.uv
      if (!uv) {
        const _from = elem.from
        const _to = elem.to

        // A face without a uv is textured by where it lies on the block's side. The game's rule
        // (net.minecraft.client.resources.model.cuboid.FaceBakery, Minecraft 26.1.2), with each face's
        // first corner as models.js's elemFaces has it. Seen from outside a texture reads the right way
        // round on every side: on the north face, where +x is to the left, its left edge is at the
        // element's high x.
        uv = {
          north: [16 - _to[0], 16 - _to[1], 16 - _from[0], 16 - _from[1]],
          east: [_from[2], 16 - _to[1], _to[2], 16 - _from[1]],
          south: [_from[0], 16 - _to[1], _to[0], 16 - _from[1]],
          west: [_from[2], 16 - _to[1], _to[2], 16 - _from[1]],
          up: [_from[0], _from[2], _to[0], _to[2]],
          down: [_from[0], 16 - _to[2], _to[0], 16 - _from[2]]
        }[sideName]
      }

      const su = (uv[2] - uv[0]) * face.texture.su / 16
      const sv = (uv[3] - uv[1]) * face.texture.sv / 16
      face.texture.bu = face.texture.u + 0.5 * face.texture.su
      face.texture.bv = face.texture.v + 0.5 * face.texture.sv
      face.texture.u += uv[0] * face.texture.su / 16
      face.texture.v += uv[1] * face.texture.sv / 16
      face.texture.su = su
      face.texture.sv = sv
    }
  }
}

function resolveModel (name, blocksModels, texturesJson) {
  const model = getModel(name, blocksModels)
  prepareModel(model, texturesJson.textures)
  return model
}

function prepareBlocksStates (mcAssets, atlas) {
  const blocksStates = mcAssets.blocksStates
  mcAssets.blocksStates.missing_texture = {
    variants: {
      normal: {
        model: 'missing_texture'
      }
    }
  }
  mcAssets.blocksModels.missing_texture = {
    parent: 'block/cube_all',
    textures: {
      all: 'blocks/missing_texture'
    }
  }
  for (const block of Object.values(blocksStates)) {
    if (!block) continue
    if (block.variants) {
      for (const variant of Object.values(block.variants)) {
        if (variant instanceof Array) {
          for (const v of variant) {
            v.model = resolveModel(v.model, mcAssets.blocksModels, atlas.json)
          }
        } else {
          variant.model = resolveModel(variant.model, mcAssets.blocksModels, atlas.json)
        }
      }
    }
    if (block.multipart) {
      for (const variant of block.multipart) {
        if (variant.apply instanceof Array) {
          for (const v of variant.apply) {
            v.model = resolveModel(v.model, mcAssets.blocksModels, atlas.json)
          }
        } else {
          variant.apply.model = resolveModel(variant.apply.model, mcAssets.blocksModels, atlas.json)
        }
      }
    }
  }
  // The game's fluid models (FluidModel: a still, a flowing and, for water, an overlay texture) are not
  // block models; the mesher's port of FluidRenderer takes them from here.
  const fluidTextures = { water: { flow: 'water_flow', overlay: 'water_overlay' }, lava: { flow: 'lava_flow' } }
  for (const [fluid, extra] of Object.entries(fluidTextures)) {
    const variant = blocksStates[fluid] && blocksStates[fluid].variants && Object.values(blocksStates[fluid].variants)[0]
    const model = variant && (variant instanceof Array ? variant[0] : variant).model
    if (!model || !model.textures) continue
    for (const [key, name] of Object.entries(extra)) {
      if (atlas.json.textures[name]) model.textures[key] = atlas.json.textures[name]
    }
  }
  return blocksStates
}

module.exports = { prepareBlocksStates }
