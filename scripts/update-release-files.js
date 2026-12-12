#!/usr/bin/env node

/**
 * Release files for the Release workflow: sets the version everywhere it is recorded and writes the release's notes
 * from the change files in .changes/ (scripts/release-notes.js), which it then deletes.
 *
 * Usage: node scripts/update-release-files.js --version X.Y.Z --date YYYY-MM-DD
 */

const fs = require('fs');
const path = require('path');
const { CHANGES_DIR, CHANGELOG_DATA, readChanges, buildEntry, renderSections } = require('./release-notes');

function parseArguments(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (!key || !key.startsWith('--') || value === undefined) {
      throw new Error(`Invalid argument: ${key || ''}`);
    }
    values[key.slice(2)] = value;
  }
  return values;
}

function validateVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) {
    throw new Error(`Invalid semantic version: ${version || ''}`);
  }
}

function validateDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
    throw new Error(`Invalid ISO date: ${date || ''}`);
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Invalid ISO date: ${date}`);
  }
}

function formatDisplayDate(date) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

function readFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required file not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function writeFile(filePath, content) {
  fs.writeFileSync(filePath, content, 'utf8');
}

function updatePackageVersion(rootDir, relativePath, version) {
  const filePath = path.join(rootDir, relativePath);
  const packageJson = JSON.parse(readFile(filePath));
  packageJson.version = version;
  writeFile(filePath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

function updateLockfileVersion(rootDir, relativePath, version) {
  const filePath = path.join(rootDir, relativePath);
  const lockfile = JSON.parse(readFile(filePath));
  lockfile.version = version;
  if (lockfile.packages && lockfile.packages['']) {
    lockfile.packages[''].version = version;
  }
  writeFile(filePath, `${JSON.stringify(lockfile, null, 2)}\n`);
}

function updateChangelog(rootDir, version, date, entry) {
  const filePath = path.join(rootDir, 'CHANGELOG.md');
  let content = readFile(filePath);
  if (content.includes(`## [${version}]`)) {
    throw new Error(`CHANGELOG.md already contains version ${version}`);
  }
  if (!content.startsWith('# Changelog')) {
    throw new Error('CHANGELOG.md does not start with "# Changelog"');
  }
  content = content.replace('# Changelog', `# Changelog\n\n## [${version}] - ${date}\n\n${renderSections(entry)}`);
  writeFile(filePath, content);
}

/** Releases kept in the in-app list (changelog.json); CHANGELOG.md keeps them all. */
const IN_APP_RELEASES = 10;

function updateChangelogData(rootDir, entry) {
  const filePath = path.join(rootDir, CHANGELOG_DATA);
  const entries = JSON.parse(readFile(filePath));
  if (entries.some((e) => e.version === entry.version)) {
    throw new Error(`changelog.json already contains version ${entry.version}`);
  }
  writeFile(filePath, `${JSON.stringify([entry, ...entries].slice(0, IN_APP_RELEASES), null, 2)}\n`);
}

/**
 * Writes the release: versions, CHANGELOG.md and changelog.json from the change files, then deletes those files.
 * @returns {string[]} the files written and deleted, relative to rootDir
 * @throws {Error} if there is no change file, one is invalid, or the version is already recorded
 */
function updateReleaseFiles({ rootDir, version, date }) {
  validateVersion(version);
  validateDate(date);
  const changes = readChanges(rootDir);
  if (changes.length === 0) {
    throw new Error(`Nothing to release: ${CHANGES_DIR}/ has no change files`);
  }
  const entry = buildEntry(version, formatDisplayDate(date), changes);

  updatePackageVersion(rootDir, 'backend/package.json', version);
  updatePackageVersion(rootDir, 'frontend/package.json', version);
  updateLockfileVersion(rootDir, 'backend/package-lock.json', version);
  updateLockfileVersion(rootDir, 'frontend/package-lock.json', version);
  updateChangelog(rootDir, version, date, entry);
  updateChangelogData(rootDir, entry);
  for (const change of changes) fs.unlinkSync(path.join(rootDir, change.file));

  return [
    'backend/package.json',
    'frontend/package.json',
    'backend/package-lock.json',
    'frontend/package-lock.json',
    'CHANGELOG.md',
    CHANGELOG_DATA.split(path.sep).join('/'),
    ...changes.map((c) => c.file.split(path.sep).join('/')),
  ];
}

function main() {
  const args = parseArguments(process.argv.slice(2));
  const rootDir = path.resolve(args.root || path.resolve(__dirname, '..'));
  updateReleaseFiles({ rootDir, version: args.version, date: args.date });
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  parseArguments,
  validateVersion,
  validateDate,
  formatDisplayDate,
  updateReleaseFiles,
  IN_APP_RELEASES,
};
