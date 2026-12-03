// Jest config for the nightly coverage run: the package.json config plus per-path floors (coverage-floors.json).
// Floors are not in package.json because `npm run test:coverage` skips the serial backup suites, so backupService
// would always miss its floor there.
const base = require('./package.json').jest;

module.exports = {
  ...base,
  rootDir: __dirname,
  coverageThreshold: require('./coverage-floors.json')
};
