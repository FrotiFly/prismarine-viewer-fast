// The browser page's side of lib/webGameData.js: fetching the game's models file and turning what the
// server sends into the viewer's settings. Kept free of Node modules (it is in the page bundle).

// The parsed models file at a URL relative to the page, or null when it is absent or unreadable (the
// viewer then draws its built-in shapes). `fetchImpl` is the browser's fetch unless given.
async function fetchGameModels (url, fetchImpl = globalThis.fetch) {
  try {
    const response = await fetchImpl(url, { cache: 'no-cache' })
    if (!response.ok) return null
    const models = await response.json()
    return models && typeof models === 'object' && models.entities ? models : null
  } catch (err) {
    return null
  }
}

// The arguments for Viewer.setEnvironment: what the server sent for the moment (botEnvironment) with
// what the page was set up with once (pageSetup's timeline, dimension and fogDistance)
function environmentArgs (setup, environment) {
  const args = { ...environment, timeline: setup.timeline, dimension: dimensionOf(setup, environment.dimensionName), fogDistance: setup.fogDistance }
  // (the bot's effects, and whether it is a spectator, are what its eyes see: not a camera of the page's own)
  if (!setup.firstPerson) {
    delete args.effects
    delete args.spectator
  }
  return args
}

// The dimension type the bot is in (`name` as mineflayer's bot.game.dimension has it, 'the_nether', with or
// without its namespace), from every one the page was given; else the one it was given alone
function dimensionOf ({ dimensions, dimension }, name) {
  const own = name && dimensions ? dimensions[String(name).replace(/^minecraft:/, '')] : undefined
  return own ?? dimension
}

module.exports = { fetchGameModels, environmentArgs, dimensionOf }
