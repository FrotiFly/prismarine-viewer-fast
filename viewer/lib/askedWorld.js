// What a viewer with no world of its own (a page) has to know of the world it draws: how light it is where an
// entity stands, and what falls from the sky down to where. The mesher's workers have the world, but answer
// later: what is asked for the first time is null, and from then on what the last answer said.

// Answers are asked for again this often: blocks and light change
const AGAIN_MS = 250

class AskedWorld {
  // ask({ epoch, lights: [x, y, z, ...], columns: [x, z, ...] }) sends a question
  constructor (ask) {
    this.ask = ask
    this.epoch = 0
    this.forget()
  }

  // Another world: what was known is not about it, nor is an answer still on its way
  forget () {
    this.epoch++
    this.lights = new Map() // 'x,y,z' -> { at, answer, used, asked }
    this.columns = new Map() // 'x,z' -> the same
    this.refreshed = -Infinity
  }

  look (known, at) {
    const key = at.join()
    let entry = known.get(key)
    if (!entry) known.set(key, entry = { at, answer: null, used: true, asked: false })
    entry.used = true
    return entry.answer
  }

  // { block, sky } (0..15) at a place, as World.lightAt has it
  lightAt ({ x, y, z }) {
    return this.look(this.lights, [Math.floor(x), Math.floor(y), Math.floor(z)])
  }

  // { top, kind } of a column of blocks, as World.precipitationAt has it
  precipitationAt (x, z) {
    return this.look(this.columns, [x, z])
  }

  // Once a frame: send for what was asked anew and, now and then, for all that is still looked at
  update (now = performance.now()) {
    const again = now - this.refreshed > AGAIN_MS
    if (again) this.refreshed = now
    const question = { epoch: this.epoch, lights: [], columns: [] }
    for (const name of ['lights', 'columns']) {
      for (const [key, entry] of this[name]) {
        if (again && !entry.used) this[name].delete(key)
        else if (again || !entry.asked) question[name].push(...entry.at)
        entry.asked = true
        if (again) entry.used = false
      }
    }
    if (question.lights.length + question.columns.length > 0) this.ask(question)
  }

  // The answer to a question: an array of what was found for each place, in its order
  hear ({ epoch, question, lights, columns }) {
    if (epoch !== this.epoch) return
    lights.forEach((answer, i) => this.learn(this.lights, question.lights.slice(i * 3, i * 3 + 3), answer))
    columns.forEach((answer, i) => this.learn(this.columns, question.columns.slice(i * 2, i * 2 + 2), answer))
  }

  learn (known, at, answer) {
    const entry = known.get(at.join())
    if (entry) entry.answer = answer
  }
}

/** The answer to a question, from a World (world.js). */
function answer (world, question) {
  const { epoch, lights, columns } = question
  const found = { epoch, question, lights: [], columns: [] }
  for (let i = 0; i < lights.length; i += 3) found.lights.push(world.lightAt(lights[i], lights[i + 1], lights[i + 2]))
  for (let i = 0; i < columns.length; i += 2) found.columns.push(world.precipitationAt(columns[i], columns[i + 1]))
  return found
}

module.exports = { AskedWorld, answer }
