const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  SECTIONS,
  validateChange,
  readChanges,
  bumpFor,
  nextVersion,
  buildEntry,
  renderSections,
  headline,
  planRelease,
  githubNotes,
} = require('../release-notes');
const { decide, isAppCode } = require('../check-change-file');

const change = (type, summary, extra = {}) => ({ type, summary, breaking: false, ...extra });

describe('release-notes', () => {
  let rootDir;
  const writeChange = (name, content) =>
    fs.writeFileSync(
      path.join(rootDir, '.changes', name),
      typeof content === 'string' ? content : JSON.stringify(content)
    );

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-'));
    fs.mkdirSync(path.join(rootDir, '.changes'));
    fs.mkdirSync(path.join(rootDir, 'backend'));
    fs.writeFileSync(
      path.join(rootDir, 'backend', 'package.json'),
      JSON.stringify({ version: '1.40.1' })
    );
  });

  afterEach(() => fs.rmSync(rootDir, { recursive: true, force: true }));

  test('validates a change file and normalizes its summary', () => {
    expect(validateChange({ type: 'fixed', summary: '  Two\n words ' })).toEqual({
      change: { type: 'fixed', summary: 'Two words', breaking: false },
    });
    expect(validateChange({ type: 'feature', summary: '', extra: 1 }).errors).toEqual([
      'unknown field(s): extra',
      '"type" must be one of added, changed, fixed, security, removed',
      '"summary" must be a non-empty string',
    ]);
    expect(validateChange({ type: 'fixed', summary: 'x'.repeat(301) }).errors).toEqual([
      '"summary" is longer than 300 characters',
    ]);
  });

  test('reads change files sorted by name, ignores the README, and names every invalid file', () => {
    writeChange('b.json', { type: 'fixed', summary: 'Second' });
    writeChange('a.json', { type: 'added', summary: 'First' });
    fs.writeFileSync(path.join(rootDir, '.changes', 'README.md'), '# docs');
    expect(readChanges(rootDir).map((c) => c.summary)).toEqual(['First', 'Second']);

    writeChange('c.json', '{ not json');
    writeChange('d.json', { type: 'nope', summary: 'x' });
    expect(() => readChanges(rootDir)).toThrow(
      /c\.json: not valid JSON[\s\S]*d\.json: "type" must be one of/
    );
  });

  test('derives the bump: breaking > added > anything else', () => {
    expect(bumpFor([change('fixed', 'a'), change('changed', 'b')])).toBe('patch');
    expect(bumpFor([change('fixed', 'a'), change('added', 'b')])).toBe('minor');
    expect(bumpFor([change('added', 'a'), change('changed', 'b', { breaking: true })])).toBe(
      'major'
    );
    expect([
      nextVersion('1.40.1', 'patch'),
      nextVersion('1.40.1', 'minor'),
      nextVersion('1.40.1', 'major'),
    ]).toEqual(['1.40.2', '1.41.0', '2.0.0']);
  });

  test('groups changes into sections and renders Keep a Changelog Markdown in section order', () => {
    const entry = buildEntry('1.41.0', 'December 12, 2026', [
      change('fixed', 'Fix A'),
      change('added', 'New B'),
      change('changed', 'Now C', { breaking: true }),
    ]);
    expect(entry).toEqual({
      version: '1.41.0',
      date: 'December 12, 2026',
      added: ['New B'],
      changed: ['Breaking: Now C'],
      fixed: ['Fix A'],
      security: [],
      removed: [],
    });
    expect(renderSections(entry)).toBe(
      '### Added\n\n- New B\n\n### Changed\n\n- Breaking: Now C\n\n### Fixed\n\n- Fix A'
    );
  });

  test('summarizes a release in a headline', () => {
    expect(headline([change('added', 'a'), change('fixed', 'b'), change('fixed', 'c')])).toBe(
      '1 addition, 2 fixes'
    );
  });

  test('the app shows the same sections, in the same order, as the scripts write', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', '..', 'frontend', 'src', 'utils', 'changelog.js'),
      'utf8'
    );
    const appSections = [...source.matchAll(/key: '(\w+)'/g)].map((m) => m[1]);
    expect(appSections).toEqual(SECTIONS.map((s) => s.type));
  });

  test('plans the next release, honours an explicit bump, and refuses an empty release', () => {
    expect(() => planRelease(rootDir)).toThrow(/Nothing to release/);

    writeChange('a.json', { type: 'added', summary: 'New' });
    expect(planRelease(rootDir)).toEqual({
      current: '1.40.1',
      next: '1.41.0',
      bump: 'minor',
      headline: '1 addition',
    });
    expect(planRelease(rootDir, 'patch').next).toBe('1.40.2');
    expect(() => planRelease(rootDir, 'huge')).toThrow(/--bump must be/);
  });

  test('renders a released version for the GitHub Release from changelog.json', () => {
    const dataDir = path.join(rootDir, 'frontend', 'src', 'utils');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'changelog.json'),
      JSON.stringify([
        {
          version: '1.40.1',
          date: 'x',
          added: [],
          changed: [],
          fixed: ['Fix'],
          security: [],
          removed: [],
        },
      ])
    );
    expect(githubNotes(rootDir, '1.40.1')).toBe('### Fixed\n\n- Fix');
    expect(() => githubNotes(rootDir, '9.9.9')).toThrow(/no entry for 9\.9\.9/);
  });
});

describe('check-change-file', () => {
  const pr = (files, extra = {}) => ({ files, labels: [], headRef: 'feature/x', ...extra });

  test('counts only user-facing app code', () => {
    expect(isAppCode('backend/services/x.js')).toBe(true);
    expect(isAppCode('frontend/src/components/X.jsx')).toBe(true);
    expect(isAppCode('frontend/src/components/X.test.jsx')).toBe(false);
    expect(isAppCode('backend/test/runHandler.js')).toBe(false);
    expect(isAppCode('backend/scripts/seed.js')).toBe(false);
    expect(isAppCode('scripts/release-notes.js')).toBe(false);
  });

  test('requires a change file for app code, unless labelled or on an exempt branch', () => {
    expect(decide(pr(['backend/services/x.js'])).ok).toBe(false);
    expect(decide(pr(['backend/services/x.js'])).reason).toMatch(
      /\.changes\/<name>\.json[\s\S]*no-changelog/
    );
    expect(decide(pr(['backend/services/x.js', '.changes/x.json'])).ok).toBe(true);
    expect(decide(pr(['backend/services/x.js'], { labels: ['no-changelog'] })).ok).toBe(true);
    expect(decide(pr(['backend/services/x.js'], { headRef: 'dependabot/npm/x' })).ok).toBe(true);
    expect(decide(pr(['backend/services/x.js'], { headRef: 'release/v1.41.0' })).ok).toBe(true);
    expect(decide(pr(['docs/README.md', 'backend/x.test.js'])).ok).toBe(true);
  });
});
