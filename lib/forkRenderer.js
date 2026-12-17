const path = require('path')
const { fork } = require('child_process')

/**
 * Start the headless renderer (renderProcess.js, whose header has the messages) as a process of its own, with
 * the settings that keep its memory small. Both are for a process to be started with and cannot be set in it:
 *
 *  - two malloc arenas (glibc's; no effect elsewhere): the workers' geometry is freed by the main thread, and
 *    with an arena for each thread what one frees is not there for another to use. Some 90 MB;
 *  - a smaller young generation for V8, which fills up with nothing but garbage. Some 90 MB.
 *
 * Together they make loading a view a little slower (some 8% at most). Going lower still (one arena, 4 MB) saves 40
 * MB more and costs twice that.
 *
 * `options` are child_process.fork's; its env and execArgv come before these.
 */
function forkRenderer (options = {}) {
  return fork(path.join(__dirname, 'renderProcess.js'), [], {
    serialization: 'advanced',
    ...options,
    env: { MALLOC_ARENA_MAX: '2', ...(options.env ?? process.env) },
    execArgv: ['--max-semi-space-size=8', ...(options.execArgv ?? [])]
  })
}

module.exports = { forkRenderer }
