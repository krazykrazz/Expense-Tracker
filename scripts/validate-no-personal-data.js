#!/usr/bin/env node

/**
 * Personal data guard
 *
 * This repo is public and some of the app's data folders sit inside the working tree, so a broad `git add` could publish
 * real databases, backups and statements. .gitignore only helps for the names it lists; this check fails on any tracked
 * or staged file that looks like app data, by name or by content.
 *
 * Names and places can also slip in as text, in tests and specs. Words listed in a private file outside the repo
 * (WORD_LIST_PATH, one per line, `#` for comments) are refused in files and commit messages. CI has no such list, so
 * that part only runs locally.
 *
 * Usage:
 *   node scripts/validate-no-personal-data.js                    every tracked file (CI)
 *   node scripts/validate-no-personal-data.js --staged           files about to be committed (pre-commit hook)
 *   node scripts/validate-no-personal-data.js --message <file>   a commit message (commit-msg hook)
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WORD_LIST_PATH =
  process.env.EXPENSE_TRACKER_PRIVATE_WORDS || path.join(os.homedir(), '.expense-tracker-private-words.txt');

/** Carries the owner's name on purpose. */
const WORD_CHECK_EXEMPT = new Set(['LICENSE']);

const DATA_FILE_NAME = /\.(db|sqlite3?|db-(wal|shm|journal)|csv|tsv|xlsx?|ofx|qfx|qbo|pdf|zip|7z|tar|t?gz|bak|dump|key|pem|p12|pfx)$|\.db\./i;
const ENV_FILE_NAME = /(^|\/)\.env(\.(?!example$)[^/]+)?$/i;
const DATA_FOLDER = /^(config|staging-data|preview-data|test-data|test-backups|test-extract|test-pbt-[^/]*)\/|^backend\/(backups|invoices|uploads|reports|test-backups|\.test-config)\/|^backend\/config\/(backups|config|database|invoices|secrets|statements)\/|(^|\/)backupConfig\.json$/i;

/** First bytes of the formats that hold app data, so a renamed file is caught too. */
const SIGNATURES = [
  { label: 'SQLite database', bytes: Buffer.from('SQLite format 3\0') },
  { label: 'PDF document', bytes: Buffer.from('%PDF-') },
  { label: 'gzip archive', bytes: Buffer.from([0x1f, 0x8b]) },
  { label: 'zip archive', bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]) }
];

/**
 * @param {string} file - Path relative to the repo root, with forward slashes
 * @param {Buffer} content
 * @returns {string|null} Why the file may not be committed, or null when it is fine
 */
function findProblem(file, content) {
  if (DATA_FOLDER.test(file)) return 'is in an app data folder';
  if (DATA_FILE_NAME.test(file)) return 'has a data file extension';
  if (ENV_FILE_NAME.test(file)) return 'is an environment file';
  const signature = SIGNATURES.find(({ bytes }) => content.subarray(0, bytes.length).equals(bytes));
  return signature ? `is a ${signature.label}` : null;
}

/** One case-insensitive pattern for all listed words, matching whole words only; null when there are none. */
function buildWordPattern(listText) {
  const words = listText.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  if (words.length === 0) return null;
  const alternatives = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'iu');
}

/** 1-based numbers of the lines that contain a listed word. The words themselves are never reported. */
function findPrivateWordLines(text, pattern) {
  if (!pattern) return [];
  return text.split('\n').flatMap((line, index) => (pattern.test(line) ? [index + 1] : []));
}

const loadWordPattern = () =>
  fs.existsSync(WORD_LIST_PATH) ? buildWordPattern(fs.readFileSync(WORD_LIST_PATH, 'utf8')) : null;

const git = (args, options = {}) =>
  execFileSync('git', args, { cwd: path.resolve(__dirname, '..'), maxBuffer: 256 * 1024 * 1024, ...options });

function listFiles(stagedOnly) {
  const args = stagedOnly
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
    : ['ls-files', '-z'];
  return git(args).toString('utf8').split('\0').filter(Boolean);
}

/** Contents of the files as staged, read in one git process (`:path` names the index version). */
function readStagedContents(files) {
  const output = git(['cat-file', '--batch'], { input: files.map((file) => `:${file}\n`).join('') });
  const contents = new Map();
  let offset = 0;
  for (const file of files) {
    const headerEnd = output.indexOf(0x0a, offset);
    const size = Number(output.toString('utf8', offset, headerEnd).split(' ')[2]);
    // Submodules and other non-blobs have no content line
    if (!Number.isInteger(size)) {
      offset = headerEnd + 1;
      continue;
    }
    contents.set(file, output.subarray(headerEnd + 1, headerEnd + 1 + size));
    offset = headerEnd + 1 + size + 1;
  }
  return contents;
}

function checkMessage(messageFile) {
  const lines = findPrivateWordLines(fs.readFileSync(messageFile, 'utf8'), loadWordPattern());
  if (lines.length > 0) {
    console.error(`❌ The commit message contains a private word (line ${lines.join(', ')}). This repo is public.`);
    console.error(`The words are listed in ${WORD_LIST_PATH}`);
    process.exit(1);
  }
}

function checkFiles(stagedOnly) {
  const files = listFiles(stagedOnly);
  const contents = readStagedContents(files);
  const wordPattern = loadWordPattern();
  const problems = files.flatMap((file) => {
    const content = contents.get(file) || Buffer.alloc(0);
    const problem = findProblem(file, content);
    if (problem) return [`${file} ${problem}`];
    if (WORD_CHECK_EXEMPT.has(file)) return [];
    const lines = findPrivateWordLines(content.toString('utf8'), wordPattern);
    return lines.length > 0 ? [`${file} contains a private word (line ${lines.slice(0, 5).join(', ')})`] : [];
  });

  if (problems.length > 0) {
    console.error('❌ These files may contain personal data and must not be committed to this public repo:');
    problems.forEach((problem) => console.error(`  ${problem}`));
    console.error('\nData files: unstage with `git rm --cached <file>`; a test that needs one creates it in a temp directory.');
    console.error(`Private words: use made-up values. The words are listed in ${WORD_LIST_PATH}`);
    process.exit(1);
  }
  console.log(`✅ No personal data found in ${files.length} file(s)${wordPattern ? '' : ' (no private word list, names not checked)'}.`);
}

function main() {
  const messageIndex = process.argv.indexOf('--message');
  if (messageIndex !== -1) checkMessage(process.argv[messageIndex + 1]);
  else checkFiles(process.argv.includes('--staged'));
}

if (require.main === module) {
  main();
}

module.exports = { findProblem, buildWordPattern, findPrivateWordLines };
