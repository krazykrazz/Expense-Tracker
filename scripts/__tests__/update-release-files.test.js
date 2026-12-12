const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  normalizeDescription,
  validateVersion,
  validateDate,
  formatDisplayDate,
  updateReleaseFiles,
  IN_APP_RELEASES,
} = require('../update-release-files');

const changelogPath = (rootDir) => path.join(rootDir, 'frontend', 'src', 'utils', 'changelog.json');
const readChangelog = (rootDir) => JSON.parse(fs.readFileSync(changelogPath(rootDir), 'utf8'));

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function createTempReleaseDir() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-files-'));
  writeJson(path.join(rootDir, 'backend', 'package.json'), { name: 'backend', version: '1.0.0' });
  writeJson(path.join(rootDir, 'frontend', 'package.json'), { name: 'frontend', version: '1.0.0' });
  writeJson(path.join(rootDir, 'backend', 'package-lock.json'), {
    name: 'backend',
    version: '1.0.0',
    packages: { '': { name: 'backend', version: '1.0.0' } },
  });
  writeJson(path.join(rootDir, 'frontend', 'package-lock.json'), {
    name: 'frontend',
    version: '1.0.0',
    packages: { '': { name: 'frontend', version: '1.0.0' } },
  });
  fs.writeFileSync(path.join(rootDir, 'CHANGELOG.md'), '# Changelog\n\n## [1.0.0] - 2026-01-01\n');
  // A full in-app list: versions 1.0.<IN_APP_RELEASES - 1> (newest) down to 1.0.0
  const entries = Array.from({ length: IN_APP_RELEASES }, (_, i) => ({
    version: `1.0.${IN_APP_RELEASES - 1 - i}`,
    date: 'January 1, 2026',
    added: [],
    changed: ['Earlier release'],
    fixed: [],
    removed: [],
  }));
  writeJson(changelogPath(rootDir), entries);
  return rootDir;
}

describe('update-release-files', () => {
  let rootDir;

  beforeEach(() => {
    rootDir = createTempReleaseDir();
  });

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  test('updates all release locations with safe text', () => {
    const changed = updateReleaseFiles({
      rootDir,
      version: '1.2.3',
      date: '2026-11-21',
      description: 'Fix <headers> &  protect "quotes" {braces}',
    });

    expect(changed).toEqual([
      'backend/package.json',
      'frontend/package.json',
      'backend/package-lock.json',
      'frontend/package-lock.json',
      'CHANGELOG.md',
      'frontend/src/utils/changelog.json',
    ]);

    const backend = JSON.parse(fs.readFileSync(path.join(rootDir, 'backend', 'package.json'), 'utf8'));
    const frontend = JSON.parse(fs.readFileSync(path.join(rootDir, 'frontend', 'package.json'), 'utf8'));
    expect(backend.version).toBe('1.2.3');
    expect(frontend.version).toBe('1.2.3');

    const backendLock = JSON.parse(fs.readFileSync(path.join(rootDir, 'backend', 'package-lock.json'), 'utf8'));
    expect(backendLock.version).toBe('1.2.3');
    expect(backendLock.packages[''].version).toBe('1.2.3');

    const changelog = fs.readFileSync(path.join(rootDir, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toContain('## [1.2.3] - 2026-11-21');
    expect(changelog).toContain('Fix <headers> & protect "quotes"');

    // JSON keeps the text exactly as written; React escapes it when the Updates tab renders it
    expect(readChangelog(rootDir)[0]).toEqual({
      version: '1.2.3',
      date: 'November 21, 2026',
      added: [],
      changed: ['Fix <headers> & protect "quotes" {braces}'],
      fixed: [],
      removed: [],
    });
  });

  test('keeps only the newest IN_APP_RELEASES entries in the in-app list', () => {
    updateReleaseFiles({ rootDir, version: '1.2.3', date: '2026-11-21', description: 'New release' });

    const versions = readChangelog(rootDir).map((entry) => entry.version);
    expect(versions).toHaveLength(IN_APP_RELEASES);
    expect(versions[0]).toBe('1.2.3');
    expect(versions).not.toContain('1.0.0');
  });

  test('normalizes multiline descriptions', () => {
    expect(normalizeDescription('  Fix\n this \t release  ')).toBe('Fix this release');
  });

  test('rejects invalid versions and dates', () => {
    expect(() => validateVersion('1.2')).toThrow('Invalid semantic version');
    expect(() => validateDate('2026-02-30')).toThrow('Invalid ISO date');
  });

  test('formats an ISO date consistently', () => {
    expect(formatDisplayDate('2026-11-21')).toBe('November 21, 2026');
  });

  test('rejects a duplicate release version', () => {
    updateReleaseFiles({
      rootDir,
      version: '1.2.3',
      date: '2026-11-21',
      description: 'First release',
    });

    expect(() => updateReleaseFiles({
      rootDir,
      version: '1.2.3',
      date: '2026-11-22',
      description: 'Duplicate release',
    })).toThrow('already contains version');
  });
});
