// NBT as prismarine-nbt has it ({ type, value }), as plain values; anything else as it is
function plain (tag) {
  if (!tag || typeof tag !== 'object' || !('type' in tag && 'value' in tag)) return tag
  if (tag.type === 'compound') return Object.fromEntries(Object.entries(tag.value).map(([key, value]) => [key, plain(value)]))
  if (tag.type === 'list') return tag.value.value.map(value => plain({ type: tag.value.type, value }))
  return tag.value
}

module.exports = { plain }
