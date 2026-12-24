const { parseTrustProxy } = require('./trustProxy');

test.each([
  [undefined, false],
  ['', false],
  ['false', false],
  ['true', 1],
  ['2', 2],
  ['loopback, 172.16.0.0/12', 'loopback, 172.16.0.0/12']
])('TRUST_PROXY=%s is read as %s', (raw, expected) => {
  expect(parseTrustProxy(raw)).toBe(expected);
});
