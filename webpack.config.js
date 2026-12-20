// eslint-disable-next-line no-unused-vars
const webpack = require('webpack')
const path = require('path')
const fs = require('fs')
const MinimizerPlugin = require('minimizer-webpack-plugin')
// const BundleAnalyzerPlugin = require('webpack-bundle-analyzer').BundleAnalyzerPlugin

const terserMinimizer = [
  new MinimizerPlugin({
    test: /\.[cm]?js(\?.*)?$/i,
    minify: MinimizerPlugin.terserMinify
  })
]

// Minify the index.js by removing unused minecraft data. Since the worker only needs to do meshing,
// we can remove all the other data unrelated to meshing.
const blockedIndexFiles = ['blocksB2J', 'blocksJ2B', 'blockMappings', 'steve', 'recipes']
const allowedWorkerFiles = ['blocks', 'blockCollisionShapes', 'tints', 'blockStates',
  'biomes', 'features', 'version', 'legacy', 'versions', 'version', 'protocolVersions']

const indexConfig = {
  entry: './lib/index.js',
  mode: 'production',
  optimization: {
    minimizer: terserMinimizer
  },
  output: {
    path: path.resolve(__dirname, './public'),
    filename: './index.js'
  },
  resolve: {
    fallback: {
      zlib: false,
      // only reached in Node (behind process.platform checks): looking up texture files on disk
      path: false,
      fs: false
    }
  },
  module: {
    rules: [
      {
        // three declares sideEffects: false, but examples/js scripts work by attaching to the THREE global
        test: /three[/\\]examples[/\\]js/,
        sideEffects: true
      }
    ]
  },
  plugins: [
    // fix "process is not defined" error:
    new webpack.ProvidePlugin({
      process: 'process/browser'
    }),
    new webpack.ProvidePlugin({
      Buffer: ['buffer', 'Buffer']
    }),
    new webpack.NormalModuleReplacementPlugin(
      // eslint-disable-next-line
      /viewer[\/|\\]lib[\/|\\]utils/,
      './utils.web.js'
    ),
    new webpack.NormalModuleReplacementPlugin(
      // eslint-disable-next-line
      /^\.[\/|\\]world$/,
      './world.web.js'
    )
    // new BundleAnalyzerPlugin()
  ],
  externals: [
    function (req, cb) {
      if (req.context.includes('minecraft-data') && req.request.endsWith('.json')) {
        const fileName = req.request.split('/').pop().replace('.json', '')
        if (blockedIndexFiles.includes(fileName)) {
          cb(null, [])
          return
        }
      }
      cb()
    }
  ]
}

// The worker needs the blocks of the version it is told to draw and no others. The game's data for all of them
// together is some 160 MB as JSON, so it is not part of the bundle: every file the bundle would have held is put in
// public/gameData, and the worker asks for one when minecraft-data first reads it. minecraft-data reads its
// files in the middle of other work and cannot wait, hence the synchronous request (which workers may make).
const gameData = new Map() // the path in public -> the file
const dataRoot = path.join(path.dirname(require.resolve('minecraft-data/package.json')), 'minecraft-data/data')

const readGameData = `self.readGameData = function (file) {
  var request = new XMLHttpRequest()
  request.open('GET', file, false)
  request.send()
  if (request.status >= 400 || !request.responseText) throw new Error('Could not load ' + file + ' (status ' + request.status + ')')
  return JSON.parse(request.responseText)
};`

class GameDataFiles {
  apply (compiler) {
    const { RawSource } = compiler.webpack.sources
    compiler.hooks.thisCompilation.tap('GameDataFiles', (compilation) => {
      compilation.hooks.processAssets.tap({ name: 'GameDataFiles', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL }, () => {
        // (parsed and written again: without the white space)
        for (const [name, file] of gameData) compilation.emitAsset(name, new RawSource(JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')))))
      })
    })
  }
}

const workerConfig = {
  entry: './viewer/lib/worker.js',
  mode: 'production',
  optimization: {
    minimizer: terserMinimizer
  },
  output: {
    path: path.join(__dirname, '/public'),
    filename: './worker.js'
  },
  resolve: {
    fallback: {
      zlib: false
    }
  },
  plugins: [
    // fix "process is not defined" error:
    new webpack.ProvidePlugin({
      process: 'process/browser'
    }),
    new webpack.ProvidePlugin({
      Buffer: ['buffer', 'Buffer']
    }),
    new webpack.BannerPlugin({ banner: readGameData, raw: true }),
    new GameDataFiles()
  ],
  externals: [
    function (req, cb) {
      if (req.context.includes('minecraft-data') && req.request.endsWith('.json')) {
        const fileName = req.request.split('/').pop().replace('.json', '')
        if (!allowedWorkerFiles.includes(fileName)) {
          cb(null, [])
          return
        }
        // (the lists of versions, in common/, are read at the start whatever the version: they stay in the bundle)
        const file = path.relative(dataRoot, path.resolve(req.context, req.request)).split(path.sep).join('/')
        // (the viewer draws no Bedrock version)
        if (file.startsWith('bedrock/') && !file.includes('/common/')) return cb(null, [])
        if (!file.startsWith('..') && !file.includes('/common/')) {
          const name = `gameData/${file}`
          gameData.set(name, path.join(dataRoot, file))
          cb(null, `self.readGameData(${JSON.stringify(name)})`)
          return
        }
      }
      cb()
    }
  ]
}

module.exports = [indexConfig, workerConfig]
