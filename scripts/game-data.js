#!/usr/bin/env node
// Extract the game's own data files that the viewer draws by (the day and moon timelines, the dimension
// types, the biomes) from the official Minecraft server JAR into game-data/<version>/data/minecraft/.
//   node scripts/game-data.js [version]        (npm run game-data -- [version]; default 26.1.2)
// They are Mojang's files, covered by the Minecraft EULA: game-data/ is gitignored and nothing here is
// committed. The game's own entity, block entity and item models (game-data/<version>/models.json) are
// written by the real client instead: test/screenshots, `npm run shots -- models`.
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const VERSION = process.argv[2] || '26.1.2'
const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'game-data', VERSION)
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
// What is extracted: everything under these folders of data/minecraft/
const WANTED = ['timeline/', 'dimension_type/', 'worldgen/biome/']

// The entries of a zip file (its central directory): { name, method, size, offset } each
function zipEntries (zip) {
  // the end of central directory record: the last 'PK\5\6' in the file
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip file')
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries = []
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('bad central directory')
    const method = zip.readUInt16LE(at + 10)
    const compressed = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const offset = zip.readUInt32LE(at + 42)
    entries.push({ name: zip.toString('utf8', at + 46, at + 46 + nameLength), method, compressed, offset })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

// The bytes of one entry (stored or deflated)
function zipRead (zip, entry) {
  const local = entry.offset
  if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header for ${entry.name}`)
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
  const data = zip.subarray(start, start + entry.compressed)
  if (entry.method === 0) return data
  if (entry.method === 8) return zlib.inflateRawSync(data)
  throw new Error(`${entry.name}: compression method ${entry.method}`)
}

async function json (url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return response.json()
}

async function main () {
  const done = path.join(OUT, 'data', 'minecraft')
  if (WANTED.every((folder) => fs.existsSync(path.join(done, folder)))) {
    console.log(`already extracted: ${OUT}`)
    return
  }
  const manifest = await json(MANIFEST)
  const version = manifest.versions.find((v) => v.id === VERSION)
  if (!version) throw new Error(`Mojang's version manifest has no ${VERSION}`)
  const details = await json(version.url)
  if (!details.downloads.server) throw new Error(`${VERSION} has no server download`)
  console.log(`downloading the ${VERSION} server JAR`)
  const response = await fetch(details.downloads.server.url)
  if (!response.ok) throw new Error(`server JAR: ${response.status}`)
  let jar = Buffer.from(await response.arrayBuffer())
  // Since 1.18 the download is a bundler: the server JAR proper is inside it
  const inner = zipEntries(jar).find((entry) => entry.name === `META-INF/versions/${VERSION}/server-${VERSION}.jar`)
  if (inner) jar = zipRead(jar, inner)
  let count = 0
  for (const entry of zipEntries(jar)) {
    const under = WANTED.some((folder) => entry.name.startsWith(`data/minecraft/${folder}`))
    if (!under || entry.name.endsWith('/')) continue
    const file = path.join(OUT, entry.name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, zipRead(jar, entry))
    count++
  }
  console.log(`extracted ${count} files to ${OUT}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
