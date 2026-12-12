/**
 * In-app release notes, newest first: the most recent releases only. scripts/update-release-files.js writes each
 * release into changelog.json from the change files in .changes/ and keeps the last 10; CHANGELOG.md keeps the full
 * history (CHANGELOG_URL).
 */
import changelogEntries from './changelog.json';

const CHANGELOG_URL = 'https://github.com/krazykrazz/Expense-Tracker/blob/main/CHANGELOG.md';

/**
 * The sections of an entry, in the order they are shown. Must match SECTIONS in scripts/release-notes.js, which writes
 * them (a script test checks this).
 */
const CHANGELOG_SECTIONS = [
  { key: 'added', label: 'Added' },
  { key: 'changed', label: 'Changed' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'security', label: 'Security' },
  { key: 'removed', label: 'Removed' },
];

export { changelogEntries, CHANGELOG_URL, CHANGELOG_SECTIONS };
