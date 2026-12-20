// Which sections can be seen at all from where the camera is, so that the caves under a hill are not drawn
// behind it (WorldRenderer.setHideUnseen). As the game does it (Minecraft 26.1.2, net.minecraft.client.renderer.chunk.VisGraph and
// SectionOcclusionGraph): the mesher notes for each section from which of its six sides one can get to
// which others without going through a full opaque block, and the sections are walked from the camera's on
// through sides that are open to each other.
//
// The game's walk can now and then lose a section that is in sight (it goes through each once, by the first
// way it finds). This one cannot: a line of sight runs the same way along each axis all its length, so for
// each of the eight ways there are it is enough to go on in three directions, and a section is gone through
// again for each side it is come into by.

// The sides of a section, and the bit of each: 0 -x, 1 +x, 2 -y, 3 +y, 4 -z, 5 +z
const ALL_OPEN = 63
const DIRECTIONS = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]]

const stack = new Int16Array(4096)
const seen = new Uint8Array(4096)

/**
 * For each side of a section, the sides one can get to from it (bits): six numbers, or null when every side
 * is open to every other. `blocks(i)`: whether the block at y * 256 + z * 16 + x shuts out the view.
 */
function openSides (blocks) {
  let shut = 0
  for (let i = 0; i < 4096; i++) {
    seen[i] = blocks(i) ? 1 : 0
    shut += seen[i]
  }
  // (VisGraph: it takes 256 blocks to wall a section off)
  if (shut < 256) return null
  const open = [0, 0, 0, 0, 0, 0]
  if (shut === 4096) return open
  for (let start = 0; start < 4096; start++) {
    // (only what reaches a side matters)
    const x0 = start & 15
    const z0 = (start >> 4) & 15
    const y0 = start >> 8
    if (seen[start] || !(x0 === 0 || x0 === 15 || y0 === 0 || y0 === 15 || z0 === 0 || z0 === 15)) continue
    let sides = 0
    let size = 0
    stack[size++] = start
    seen[start] = 1
    while (size > 0) {
      const at = stack[--size]
      const x = at & 15
      const z = (at >> 4) & 15
      const y = at >> 8
      if (x === 0) sides |= 1
      else if (!seen[at - 1]) { seen[at - 1] = 1; stack[size++] = at - 1 }
      if (x === 15) sides |= 2
      else if (!seen[at + 1]) { seen[at + 1] = 1; stack[size++] = at + 1 }
      if (y === 0) sides |= 4
      else if (!seen[at - 256]) { seen[at - 256] = 1; stack[size++] = at - 256 }
      if (y === 15) sides |= 8
      else if (!seen[at + 256]) { seen[at + 256] = 1; stack[size++] = at + 256 }
      if (z === 0) sides |= 16
      else if (!seen[at - 16]) { seen[at - 16] = 1; stack[size++] = at - 16 }
      if (z === 15) sides |= 32
      else if (!seen[at + 16]) { seen[at + 16] = 1; stack[size++] = at + 16 }
    }
    for (let side = 0; side < 6; side++) if (sides & (1 << side)) open[side] |= sides
  }
  return open.every(sides => sides === ALL_OPEN) ? null : open
}

/**
 * The sections in sight from one of them, in a box of nx by ny by nz: a Uint8Array with 1 for each, by
 * (y * nz + z) * nx + x. `open`: six numbers per section (openSides; 63 throughout for one that is not
 * known). cx, cy, cz: the camera's section.
 */
function sectionsInSight (open, nx, ny, nz, cx, cy, cz) {
  const count = nx * ny * nz
  const visible = new Uint8Array(count)
  const start = (cy * nz + cz) * nx + cx
  visible[start] = 1
  const steps = [-1, 1, -nx * nz, nx * nz, -nx, nx]
  const entered = new Uint8Array(count)
  const queue = []
  for (let octant = 0; octant < 8; octant++) {
    const ways = [octant & 1, 2 + (octant >> 1 & 1), 4 + (octant >> 2 & 1)]
    entered.fill(0)
    queue.length = 0
    // (a place: its x, y, z, index, and the sides open to where it was come into from)
    queue.push(cx, cy, cz, start, ALL_OPEN)
    for (let head = 0; head < queue.length; head += 5) {
      const x = queue[head]
      const y = queue[head + 1]
      const z = queue[head + 2]
      const at = queue[head + 3]
      const out = queue[head + 4]
      for (const way of ways) {
        if (!(out & (1 << way))) continue
        const direction = DIRECTIONS[way]
        const nextX = x + direction[0]
        const nextY = y + direction[1]
        const nextZ = z + direction[2]
        if (nextX < 0 || nextY < 0 || nextZ < 0 || nextX >= nx || nextY >= ny || nextZ >= nz) continue
        const next = at + steps[way]
        const side = way ^ 1 // come into by the opposite side
        if (entered[next] & (1 << side)) continue
        entered[next] |= 1 << side
        visible[next] = 1
        queue.push(nextX, nextY, nextZ, next, open[next * 6 + side])
      }
    }
  }
  return visible
}

// How far behind the side of a section its plug stands, in blocks
const PLUG_DEPTH = 0.05

/**
 * Squares that close off what is not in sight: one on each side of a section in sight that another, not in
 * sight, lies behind. A line of sight never gets from the one to the other (it is why the other is not in
 * sight), so nobody ever sees a plug - but for where the GPU leaves a pixel uncovered along the edge of a
 * block, as it does now and then: what shows there is whatever is drawn behind, through all the rock, and with
 * what is out of sight left out that would be the sky, a bright speck in a dark cave. It is the plug instead.
 * Returns the corners of two triangles for each, in blocks from the box's corner. `drawn(y)`: whether the
 * box's layer of sections y is drawn at all (the render distance up and down): none stands in or faces one
 * that is not, where the game shows what is beyond.
 */
function plugs (visible, nx, ny, nz, drawn = () => true) {
  const positions = []
  const size = [nx, ny, nz]
  const steps = [1, nx * nz, nx]
  for (let y = 0, at = 0; y < ny; y++) {
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++, at++) {
        if (!visible[at] || !drawn(y)) continue
        const place = [x, y, z]
        for (let axis = 0; axis < 3; axis++) {
          for (const way of [-1, 1]) {
            const beyond = place[axis] + way
            if (beyond < 0 || beyond >= size[axis] || visible[at + way * steps[axis]] || (axis === 1 && !drawn(beyond))) continue
            const [u, v] = [(axis + 1) % 3, (axis + 2) % 3]
            for (const [du, dv] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
              const corner = [0, 0, 0]
              corner[axis] = place[axis] * 16 + (way > 0 ? 16 + PLUG_DEPTH : -PLUG_DEPTH)
              corner[u] = (place[u] + du) * 16
              corner[v] = (place[v] + dv) * 16
              positions.push(...corner)
            }
          }
        }
      }
    }
  }
  return positions
}

module.exports = { openSides, sectionsInSight, plugs, ALL_OPEN }
