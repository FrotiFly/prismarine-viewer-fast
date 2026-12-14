// The unit tests, in Node without a browser: every test file but the two that drive a page with
// puppeteer (test/simple.test.js, test/viewer.test.js: `npm run jestTest` runs those, as upstream does).
module.exports = {
  testEnvironment: 'node',
  testRegex: './*\\.test\\.js$',
  testPathIgnorePatterns: ['/node_modules/', '/test/screenshots/', 'test/simple\\.test\\.js$', 'test/viewer\\.test\\.js$']
}
