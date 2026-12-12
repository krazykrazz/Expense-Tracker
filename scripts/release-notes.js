#!/usr/bin/env node

/**
 * Release notes from change files.
 *
 * A PR with a user-visible change adds one JSON file per change to .changes/ (see .changes/README.md):
 *   { "type": "fixed", "summary": "Recording a statement without a PDF works on a new billing cycle" }
 * A release collects them: the version bump follows from their types, and CHANGELOG.md, the in-app notes
 * (frontend/src/utils/changelog.json) and the GitHub Release body are all written from the same entry.
 *
 * Usage:
 *   node scripts/release-notes.js check                      validate .changes/*.json
 *   node scripts/release-notes.js plan [--bump auto|patch|minor|major]
 *                                                             print { current, next, bump, headline } as JSON
 *   node scripts/release-notes.js github-notes <version>     print that release's notes as Markdown
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const CHANGES_DIR = '.changes';
const CHANGELOG_DATA = path.join('frontend', 'src', 'utils', 'changelog.json');

/** Keep a Changelog sections, in the order they are shown. */
const SECTIONS = [
  { type: 'added', heading: 'Added' },
  { type: 'changed', heading: 'Changed' },
  { type: 'fixed', heading: 'Fixed' },
  { type: 'security', heading: 'Security' },
  { type: 'removed', heading: 'Removed' },
];
const TYPES = SECTIONS.map((s) => s.type);
const MAX_SUMMARY_LENGTH = 300;
const BUMPS = ['patch', 'minor', 'major'];

/** A change file's content as a change, or a list of what is wrong with it. */
function validateChange(content) {
  const errors = [];
  if (typeof content !== 'object' || content === null || Array.isArray(content)) {
    return { errors: ['must be a JSON object'] };
  }
  const unknown = Object.keys(content).filter(
    (key) => !['type', 'summary', 'breaking'].includes(key)
  );
  if (unknown.length > 0) errors.push(`unknown field(s): ${unknown.join(', ')}`);
  if (!TYPES.includes(content.type)) errors.push(`"type" must be one of ${TYPES.join(', ')}`);
  const summary =
    typeof content.summary === 'string' ? content.summary.replace(/\s+/g, ' ').trim() : '';
  if (!summary) errors.push('"summary" must be a non-empty string');
  else if (summary.length > MAX_SUMMARY_LENGTH)
    errors.push(`"summary" is longer than ${MAX_SUMMARY_LENGTH} characters`);
  if (content.breaking !== undefined && typeof content.breaking !== 'boolean')
    errors.push('"breaking" must be true or false');
  return errors.length > 0
    ? { errors }
    : { change: { type: content.type, summary, breaking: content.breaking === true } };
}

/**
 * Every change file in `.changes/`, sorted by file name so the notes are stable.
 * @throws {Error} listing every invalid file
 */
function readChanges(rootDir = ROOT_DIR) {
  const dir = path.join(rootDir, CHANGES_DIR);
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const changes = [];
  const problems = [];
  for (const name of files) {
    const file = path.join(CHANGES_DIR, name);
    let content;
    try {
      content = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch (error) {
      problems.push(`${file}: not valid JSON (${error.message})`);
      continue;
    }
    const { change, errors } = validateChange(content);
    if (errors) problems.push(...errors.map((e) => `${file}: ${e}`));
    else changes.push({ ...change, file });
  }
  if (problems.length > 0) throw new Error(`Invalid change file(s):\n  ${problems.join('\n  ')}`);
  return changes;
}

/** major if anything is breaking, minor if anything was added, otherwise patch. */
function bumpFor(changes) {
  if (changes.some((c) => c.breaking)) return 'major';
  if (changes.some((c) => c.type === 'added')) return 'minor';
  return 'patch';
}

function nextVersion(current, bump) {
  const [major, minor, patch] = current.split('.').map(Number);
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** The release entry as stored in changelog.json: one list per section. */
function buildEntry(version, displayDate, changes) {
  const entry = { version, date: displayDate };
  for (const { type } of SECTIONS) {
    entry[type] = changes
      .filter((c) => c.type === type)
      .map((c) => (c.breaking ? `Breaking: ${c.summary}` : c.summary));
  }
  return entry;
}

/** The sections of an entry as Markdown (`### Fixed` + bullets), without the version heading. */
function renderSections(entry) {
  return SECTIONS.filter(({ type }) => (entry[type] || []).length > 0)
    .map(
      ({ type, heading }) =>
        `### ${heading}\n\n${entry[type].map((item) => `- ${item}`).join('\n')}`
    )
    .join('\n\n');
}

/** A short line for the release PR title and commit message, e.g. "1 addition, 2 fixes". */
function headline(changes) {
  const words = {
    added: ['addition', 'additions'],
    changed: ['change', 'changes'],
    fixed: ['fix', 'fixes'],
    security: ['security fix', 'security fixes'],
    removed: ['removal', 'removals'],
  };
  return SECTIONS.map(({ type }) => [type, changes.filter((c) => c.type === type).length])
    .filter(([, n]) => n > 0)
    .map(([type, n]) => `${n} ${words[type][n === 1 ? 0 : 1]}`)
    .join(', ');
}

/** What a release would be: current and next version, the bump, and its headline. */
function planRelease(rootDir = ROOT_DIR, requestedBump = 'auto') {
  if (requestedBump !== 'auto' && !BUMPS.includes(requestedBump)) {
    throw new Error(`--bump must be auto, ${BUMPS.join(', ')}`);
  }
  const changes = readChanges(rootDir);
  if (changes.length === 0) {
    throw new Error(
      `Nothing to release: ${CHANGES_DIR}/ has no change files. Every user-visible change adds one.`
    );
  }
  const current = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'backend', 'package.json'), 'utf8')
  ).version;
  const bump = requestedBump === 'auto' ? bumpFor(changes) : requestedBump;
  return { current, next: nextVersion(current, bump), bump, headline: headline(changes) };
}

/** A released version's notes as Markdown, from the in-app changelog data. */
function githubNotes(rootDir, version) {
  const entries = JSON.parse(fs.readFileSync(path.join(rootDir, CHANGELOG_DATA), 'utf8'));
  const entry = entries.find((e) => e.version === version);
  if (!entry) throw new Error(`${CHANGELOG_DATA} has no entry for ${version}`);
  return renderSections(entry);
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'check') {
    const changes = readChanges();
    console.log(`${changes.length} valid change file(s) in ${CHANGES_DIR}/`);
  } else if (command === 'plan') {
    const bumpIndex = args.indexOf('--bump');
    console.log(
      JSON.stringify(planRelease(ROOT_DIR, bumpIndex >= 0 ? args[bumpIndex + 1] : 'auto'))
    );
  } else if (command === 'github-notes') {
    console.log(githubNotes(ROOT_DIR, args[0]));
  } else {
    throw new Error(
      'Usage: release-notes.js check | plan [--bump auto|patch|minor|major] | github-notes <version>'
    );
  }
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
  SECTIONS,
  CHANGES_DIR,
  CHANGELOG_DATA,
  validateChange,
  readChanges,
  bumpFor,
  nextVersion,
  buildEntry,
  renderSections,
  headline,
  planRelease,
  githubNotes,
};
