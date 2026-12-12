#!/usr/bin/env node

/**
 * Change file check for pull requests (.github/workflows/change-file.yml).
 *
 * A PR that changes the app (backend/ or frontend/src/, not tests or maintenance scripts) must add a change file to
 * .changes/ describing the change for users, or carry the `no-changelog` label (refactors, tests, internal tooling).
 * Release and Dependabot branches are exempt. Every change file in the branch must also be valid.
 *
 * Usage (CI): node scripts/check-change-file.js <base-ref>    e.g. origin/main; labels come from GITHUB_EVENT_PATH
 */

const fs = require('fs');
const { execFileSync } = require('child_process');
const { CHANGES_DIR, readChanges } = require('./release-notes');

const SKIP_LABEL = 'no-changelog';
const EXEMPT_BRANCHES = /^(release|dependabot)\//;
const APP_CODE = /^(backend|frontend\/src)\//;
const NOT_USER_FACING = /(\.(test|spec)\.[jt]sx?$)|(^|\/)(__tests__|test|test-utils|scripts)\//;

/** Whether a changed path is app code a user could notice (tests and maintenance scripts are not). */
const isAppCode = (file) => APP_CODE.test(file) && !NOT_USER_FACING.test(file);
const isChangeFile = (file) => file.startsWith(`${CHANGES_DIR}/`) && file.endsWith('.json');

/**
 * @param {{ files: string[], labels: string[], headRef: string }} pr - paths changed by the PR, its labels and branch
 * @returns {{ ok: boolean, reason: string }}
 */
function decide({ files, labels, headRef }) {
  if (EXEMPT_BRANCHES.test(headRef)) return { ok: true, reason: `${headRef} is exempt` };
  if (labels.includes(SKIP_LABEL)) return { ok: true, reason: `labelled ${SKIP_LABEL}` };
  if (files.some(isChangeFile)) return { ok: true, reason: 'adds a change file' };
  const app = files.filter(isAppCode);
  if (app.length === 0) return { ok: true, reason: 'no app code changed' };
  return {
    ok: false,
    reason:
      `This PR changes app code (${app.slice(0, 3).join(', ')}${app.length > 3 ? ', …' : ''}) but adds no change ` +
      `file. Add ${CHANGES_DIR}/<name>.json describing it for users (see ${CHANGES_DIR}/README.md), or add the ` +
      `"${SKIP_LABEL}" label if users won't notice it.`,
  };
}

function main() {
  const baseRef = process.argv[2];
  if (!baseRef) throw new Error('Usage: check-change-file.js <base-ref>');

  // Every change file present must be valid, whether or not this PR added it
  readChanges();

  const event = process.env.GITHUB_EVENT_PATH
    ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    : {};
  const pr = event.pull_request || {};
  const mergeBase = execFileSync('git', ['merge-base', baseRef, 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const files = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=ACMR', mergeBase, 'HEAD'],
    { encoding: 'utf8' }
  )
    .split('\n')
    .filter(Boolean);

  const { ok, reason } = decide({
    files,
    labels: (pr.labels || []).map((l) => l.name),
    headRef: (pr.head && pr.head.ref) || process.env.GITHUB_HEAD_REF || '',
  });
  if (!ok) {
    console.error(reason);
    process.exit(1);
  }
  console.log(`Change file check passed: ${reason}.`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { decide, isAppCode, SKIP_LABEL };
