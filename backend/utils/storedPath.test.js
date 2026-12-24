const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../config/logger', () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }));

const { resolveStoredPath } = require('./storedPath');

describe('resolveStoredPath', () => {
  let root;
  let base;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'stored-path-'));
    base = path.join(root, 'statements');
    fs.mkdirSync(path.join(base, '2026'), { recursive: true });
    fs.mkdirSync(path.join(root, 'secrets'));
    fs.mkdirSync(path.join(root, 'statements-old'));
    fs.writeFileSync(path.join(base, '2026', 'a.pdf'), 'pdf');
    fs.writeFileSync(path.join(root, 'secrets', 'plaid.key'), 'key');
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  test('returns the path of a file inside the directory, whether or not it exists', () => {
    expect(resolveStoredPath(base, '2026/a.pdf')).toBe(path.join(base, '2026', 'a.pdf'));
    expect(resolveStoredPath(base, 'missing.pdf')).toBe(path.join(base, 'missing.pdf'));
  });

  test.each(['../secrets/plaid.key', '2026/../../secrets/plaid.key', '../../proc/self/environ', '../statements-old/a.pdf', '..', '.', ''])(
    'refuses %j',
    (stored) => {
      expect(() => resolveStoredPath(base, stored)).toThrow(expect.objectContaining({ statusCode: 404 }));
    }
  );

  test('refuses a link that leads out of the directory', () => {
    // A junction needs no elevated rights on Windows; elsewhere the type is ignored
    fs.symlinkSync(path.join(root, 'secrets'), path.join(base, 'link'), 'junction');

    expect(() => resolveStoredPath(base, 'link/plaid.key')).toThrow('Stored file not found');
  });
});
