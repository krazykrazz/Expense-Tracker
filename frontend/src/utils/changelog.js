/**
 * In-app release notes, newest first: the most recent releases only. scripts/update-release-files.js adds each release
 * to changelog.json and keeps the last 10; CHANGELOG.md keeps the full history (CHANGELOG_URL).
 */
import changelogEntries from './changelog.json';

const CHANGELOG_URL = 'https://github.com/krazykrazz/Expense-Tracker/blob/main/CHANGELOG.md';

/** The parts of an entry, in the order they are shown. */
const CHANGELOG_SECTIONS = ['added', 'changed', 'fixed', 'removed'];

export { changelogEntries, CHANGELOG_URL, CHANGELOG_SECTIONS };
