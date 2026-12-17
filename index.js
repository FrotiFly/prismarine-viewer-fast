module.exports = {
  mineflayer: require('./lib/mineflayer'),
  standalone: require('./lib/standalone'),
  headless: require('./lib/headless'),
  forkRenderer: require('./lib/forkRenderer').forkRenderer,
  viewer: require('./viewer'),
  supportedVersions: require('./viewer').supportedVersions,
  readGameData: require('./lib/gameData').readGameData
}
