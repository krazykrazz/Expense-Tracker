const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  METRICS,
  collectMetrics,
  listSourceFiles,
  lineCount,
  stripJsComments,
  countUnroundedSums,
} = require('../report-arch-metrics');
const { checkArchBudget, tightenBudget } = require('../check-arch-budget');

const lines = (n) => `${Array.from({ length: n }, (_, i) => `// line ${i}`).join('\n')}\n`;

// Each file holds known occurrences; the comments say what each metric should count.
const FIXTURE = {
  'backend/controllers/aController.js': `
    const repo = require('../repositories/aRepository');
    const { getDatabase } = require('../database/db');
    try { x(); } catch (error) {
      if (error.message.includes('UNIQUE')) return res.status(400).json({});
      if (error.message === 'Not found') return res.status(404).json({});
    }`,
  'backend/controllers/aController.test.js': `catch (e) { error.message.includes('x'); res.status(400); }`, // test: ignored
  'backend/repositories/aRepository.js': `
    db.run('BEGIN TRANSACTION');
    const q1 = 'SELECT SUM(amount) FROM expenses';
    const q2 = 'SELECT ROUND(SUM(amount), 2) FROM expenses';
    const q3 = 'SELECT ROUND(COALESCE(SUM(amount), 0), 2) FROM expenses';
    const q4 = 'SELECT SUM(is_paid) FROM rows'; // arch:not-money
    const q5 = 'SELECT SUM(amount) FROM legacy_payments'; // arch:preserve-precision`,
  'backend/database/db.js': `run('BEGIN IMMEDIATE TRANSACTION');`, // the helper itself: allowed
  'backend/services/bigService.js': lines(801),
  'backend/scripts/tool.js': lines(900), // scripts: ignored
  'backend/node_modules/dep/index.js': `catch (e) {}`, // dependencies: ignored
  'frontend/src/App.jsx': `
    // replaces window.confirm() in comments only
    window.dispatchEvent(new CustomEvent('sync'));
    if (!window.confirm('Sure?')) return;
    console.error('x');
    const a = <div className="modal-overlay" style={{ color: 'red' }}>{list.map((x, index) => <i key={index} />)}</div>;
    const b = <div className={\`cc-confirm-overlay \${open}\`} />;`,
  'frontend/src/utils/logger.js': `console.error('the logger may use console');`,
  'frontend/src/components/shared/Modal.jsx': `<div className="modal-overlay" />`, // the shell itself: allowed
  'frontend/src/components/Big.jsx': lines(401),
  'frontend/src/components/Big.test.jsx': lines(900), // test: ignored
  'frontend/src/styles/variables.css': `:root { --c: #ffffff; } :root[data-theme='dark'] { --c: #000; }`, // tokens: allowed
  'frontend/src/components/Big.css': `
    .a { color: #fff; background: #123456 !important; font-size: 12px; }
    :root[data-theme='dark'] .a { font-size: var(--font-sm); }
    @media (max-width: 768px) { .a { font-size: 12px; } }`,
};

describe('report-arch-metrics', () => {
  let root;

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-'));
    for (const [file, text] of Object.entries(FIXTURE)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
  });

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('lists source files only: no tests, scripts or dependencies', () => {
    expect(listSourceFiles(root, 'backend', ['.js'])).toEqual([
      'backend/controllers/aController.js',
      'backend/database/db.js',
      'backend/repositories/aRepository.js',
      'backend/services/bigService.js',
    ]);
  });

  it('counts every metric in the fixture', () => {
    expect(collectMetrics(root)).toEqual({
      'backend.controllerMessageMatches': 2,
      'backend.controllerCatchBlocks': 1,
      'backend.controllerStatus400': 1,
      'backend.controllersImportingRepositories': 1,
      'backend.controllersImportingDb': 1,
      'backend.rawTransactionStatements': 1,
      'backend.sqlSumWithoutRound': 1,
      'backend.filesOver800Lines': 1,
      'frontend.windowCustomEvents': 1,
      'frontend.consoleCalls': 1,
      'frontend.browserDialogs': 1,
      'frontend.arrayIndexKeys': 1,
      'frontend.handRolledOverlays': 2,
      'frontend.componentFilesOver400Lines': 1,
      'frontend.inlineStyles': 1,
      'css.lines': 5,
      'css.hexColors': 2,
      'css.importantDeclarations': 1,
      'css.darkThemeOverrides': 1,
      'css.distinctFontSizes': 2,
      'css.mediaQueries': 1,
    });
  });

  it('counts lines the way an editor does', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('a\nb')).toBe(2);
    expect(lineCount('a\r\nb\r\n')).toBe(2);
  });

  it('ignores patterns that only appear in comments', () => {
    const code = stripJsComments('/** window.confirm() */\n// window.alert()\nwindow.confirm()');
    expect(code).not.toMatch(/alert|\*/);
    expect(code).toContain('window.confirm()');
  });

  it('treats SUM inside ROUND, ROUND(COALESCE or roundMoney as rounded, and skips annotated sums', () => {
    expect(countUnroundedSums('SUM(a) + ROUND(SUM(b), 2) + ROUND( COALESCE( SUM(c), 0), 2)')).toBe(
      1
    );
    expect(countUnroundedSums("roundMoney('COALESCE(SUM(amount), 0)') + SUM(other_amount)")).toBe(
      1
    );
    expect(countUnroundedSums('SUM(flag) -- arch:not-money')).toBe(0);
    expect(countUnroundedSums('SUM(amount) -- arch:preserve-precision')).toBe(0);
  });
});

describe('check-arch-budget', () => {
  const budget = {
    metrics: {
      a: { max: 5, target: 0 },
      b: { max: 5, target: 0 },
      c: { max: 5, target: 0 },
    },
  };

  it('fails a metric above its limit and passes one at or below it', () => {
    const { rows, problems } = checkArchBudget({ a: 6, b: 5, c: 4 }, budget);
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['a', 'over'],
      ['b', 'at'],
      ['c', 'under'],
    ]);
    expect(problems).toEqual(['a is 6, above its limit of 5']);
  });

  it('fails when a metric has no limit or a limit has no metric', () => {
    const { problems } = checkArchBudget({ a: 1, b: 1, d: 1 }, budget);
    expect(problems).toEqual([
      'd has no limit in arch-budget.json (current value 1)',
      'arch-budget.json has a limit for c, which is not a budgeted metric',
    ]);
  });

  it('skips report-only metrics, and refuses a limit for one', () => {
    const reportOnly = METRICS.find((m) => m.reportOnly).name;
    expect(checkArchBudget({ [reportOnly]: 99 }, { metrics: {} }).problems).toEqual([]);
    expect(
      checkArchBudget({ [reportOnly]: 99 }, { metrics: { [reportOnly]: { max: 1 } } }).problems
    ).toHaveLength(1);
  });

  it('tightens limits down to the measured values and never raises one', () => {
    const tightened = tightenBudget({ a: 9, b: 5, c: 2 }, budget);
    expect(
      Object.fromEntries(Object.entries(tightened.metrics).map(([k, v]) => [k, v.max]))
    ).toEqual({ a: 5, b: 5, c: 2 });
    expect(tightened.metrics.c.target).toBe(0);
  });

  it('arch-budget.json has a limit for exactly the budgeted metrics', () => {
    const file = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', '..', 'arch-budget.json'), 'utf-8')
    );
    const budgeted = METRICS.filter((m) => !m.reportOnly).map((m) => m.name);
    expect(Object.keys(file.metrics).sort()).toEqual(budgeted.sort());
  });
});
