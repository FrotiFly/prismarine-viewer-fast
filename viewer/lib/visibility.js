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
const DX = new Int8Array([-1, 1, 0, 0, 0, 0])
const DY = new Int8Array([0, 0, -1, 1, 0, 0])
const DZ = new Int8Array([0, 0, 0, 0, -1, 1])

let sightEntered = new Uint8Array(0)
let qx = new Int16Array(4096)
let qy = new Int16Array(4096)
let qz = new Int16Array(4096)
let qAt = new Int32Array(4096)
let qOut = new Uint8Array(4096)

function ensureQueue (needed) {
  if (qx.length >= needed) return
  let cap = qx.length
  while (cap < needed) cap *= 2
  const grow = (prev, Type) => {
    const next = new Type(cap)
    next.set(prev)
    return next
  }
  qx = grow(qx, Int16Array)
  qy = grow(qy, Int16Array)
  qz = grow(qz, Int16Array)
  qAt = grow(qAt, Int32Array)
  qOut = grow(qOut, Uint8Array)
}

function sectionsInSight (open, nx, ny, nz, cx, cy, cz) {
  const count = nx * ny * nz
  const visible = new Uint8Array(count)
  const start = (cy * nz + cz) * nx + cx
  visible[start] = 1
  const stepY = nx * nz
  const steps = [-1, 1, -stepY, stepY, -nx, nx]
  if (sightEntered.length < count) sightEntered = new Uint8Array(count)
  const entered = sightEntered.subarray(0, count)
  for (let octant = 0; octant < 8; octant++) {
    const w0 = octant & 1
    const w1 = 2 + ((octant >> 1) & 1)
    const w2 = 4 + ((octant >> 2) & 1)
    const d0x = DX[w0]; const d0y = DY[w0]; const d0z = DZ[w0]; const s0 = steps[w0]; const bit0 = 1 << w0; const side0 = w0 ^ 1; const sb0 = 1 << side0
    const d1x = DX[w1]; const d1y = DY[w1]; const d1z = DZ[w1]; const s1 = steps[w1]; const bit1 = 1 << w1; const side1 = w1 ^ 1; const sb1 = 1 << side1
    const d2x = DX[w2]; const d2y = DY[w2]; const d2z = DZ[w2]; const s2 = steps[w2]; const bit2 = 1 << w2; const side2 = w2 ^ 1; const sb2 = 1 << side2
    entered.fill(0)
    let tail = 1
    qx[0] = cx; qy[0] = cy; qz[0] = cz; qAt[0] = start; qOut[0] = ALL_OPEN
    for (let head = 0; head < tail; head++) {
      const x = qx[head]
      const y = qy[head]
      const z = qz[head]
      const at = qAt[head]
      const out = qOut[head]
      if (tail + 3 > qx.length) ensureQueue(tail + 3)
      if (out & bit0) {
        const nextX = x + d0x; const nextY = y + d0y; const nextZ = z + d0z
        if (nextX >= 0 && nextY >= 0 && nextZ >= 0 && nextX < nx && nextY < ny && nextZ < nz) {
          const next = at + s0
          if (!(entered[next] & sb0)) {
            entered[next] |= sb0
            visible[next] = 1
            qx[tail] = nextX; qy[tail] = nextY; qz[tail] = nextZ; qAt[tail] = next; qOut[tail] = open[next * 6 + side0]
            tail++
          }
        }
      }
      if (out & bit1) {
        const nextX = x + d1x; const nextY = y + d1y; const nextZ = z + d1z
        if (nextX >= 0 && nextY >= 0 && nextZ >= 0 && nextX < nx && nextY < ny && nextZ < nz) {
          const next = at + s1
          if (!(entered[next] & sb1)) {
            entered[next] |= sb1
            visible[next] = 1
            qx[tail] = nextX; qy[tail] = nextY; qz[tail] = nextZ; qAt[tail] = next; qOut[tail] = open[next * 6 + side1]
            tail++
          }
        }
      }
      if (out & bit2) {
        const nextX = x + d2x; const nextY = y + d2y; const nextZ = z + d2z
        if (nextX >= 0 && nextY >= 0 && nextZ >= 0 && nextX < nx && nextY < ny && nextZ < nz) {
          const next = at + s2
          if (!(entered[next] & sb2)) {
            entered[next] |= sb2
            visible[next] = 1
            qx[tail] = nextX; qy[tail] = nextY; qz[tail] = nextZ; qAt[tail] = next; qOut[tail] = open[next * 6 + side2]
            tail++
          }
        }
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
  const stepY = nx * nz
  for (let y = 0, at = 0; y < ny; y++) {
    if (!drawn(y)) { at += stepY; continue }
    const y0 = y * 16
    const y1 = y0 + 16
    const drawnDown = y > 0 && drawn(y - 1)
    const drawnUp = y + 1 < ny && drawn(y + 1)
    for (let z = 0; z < nz; z++) {
      const z0 = z * 16
      const z1 = z0 + 16
      for (let x = 0; x < nx; x++, at++) {
        if (!visible[at]) continue
        const x0 = x * 16
        const x1 = x0 + 16
        if (x > 0 && !visible[at - 1]) {
          const px = x0 - PLUG_DEPTH
          positions.push(px, y0, z0, px, y1, z0, px, y1, z1, px, y0, z0, px, y1, z1, px, y0, z1)
        }
        if (x + 1 < nx && !visible[at + 1]) {
          const px = x1 + PLUG_DEPTH
          positions.push(px, y0, z0, px, y1, z0, px, y1, z1, px, y0, z0, px, y1, z1, px, y0, z1)
        }
        if (drawnDown && !visible[at - stepY]) {
          const py = y0 - PLUG_DEPTH
          positions.push(x0, py, z0, x0, py, z1, x1, py, z1, x0, py, z0, x1, py, z1, x1, py, z0)
        }
        if (drawnUp && !visible[at + stepY]) {
          const py = y1 + PLUG_DEPTH
          positions.push(x0, py, z0, x0, py, z1, x1, py, z1, x0, py, z0, x1, py, z1, x1, py, z0)
        }
        if (z > 0 && !visible[at - nx]) {
          const pz = z0 - PLUG_DEPTH
          positions.push(x0, y0, pz, x1, y0, pz, x1, y1, pz, x0, y0, pz, x1, y1, pz, x0, y1, pz)
        }
        if (z + 1 < nz && !visible[at + nx]) {
          const pz = z1 + PLUG_DEPTH
          positions.push(x0, y0, pz, x1, y0, pz, x1, y1, pz, x0, y0, pz, x1, y1, pz, x0, y1, pz)
        }
      }
    }
  }
  return positions
}

module.exports = { openSides, sectionsInSight, plugs, ALL_OPEN }
