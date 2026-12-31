#!/usr/bin/env node

/**
 * Architecture metrics for the plan of record (specs/architecture-modernization/spec.md).
 *
 * Counts patterns the plan is removing (error-text matching in controllers, hand-rolled overlays, raw hex colours, ...)
 * in non-test source files. scripts/check-arch-budget.js compares the counts with arch-budget.json so they can only go
 * down. The counts are static and heuristic on purpose: each pattern is the one a slice removes, so a slice lowers its
 * metric and the budget in the same PR.
 *
 * Usage:
 *   node scripts/report-arch-metrics.js          (prints the metrics as JSON)
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.vite',
  '__tests__',
  'test',
  'test-utils',
  'scripts',
]);
const TEST_FILE = /\.(test|spec)\.[jt]sx?$|(^|\/)(vitest|jest)\.[\w.]*\.?js$/;

/** Source files under `dir` (repo-relative, `/`-separated) with one of `exts`, skipping tests, builds and scripts. */
function listSourceFiles(rootDir, dir, exts) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) return;
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(childRel);
      } else if (exts.some((ext) => entry.name.endsWith(ext)) && !TEST_FILE.test(entry.name)) {
        out.push(childRel);
      }
    }
  };
  walk(dir);
  return out.sort();
}

/** Lines as an editor counts them: a trailing newline does not start another line. */
function lineCount(text) {
  if (text === '') return 0;
  const lines = text.split(/\r?\n/);
  return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
}

/** JavaScript without comments, so documentation that mentions a pattern (e.g. "replaces window.confirm()") isn't counted. */
function stripJsComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function countMatches(text, regex) {
  const global = new RegExp(
    regex.source,
    regex.flags.includes('g') ? regex.flags : `${regex.flags}g`
  );
  return (text.match(global) || []).length;
}

/**
 * SQL `SUM(` calls whose result isn't rounded. A `SUM(` counts as rounded when it is the argument of `ROUND(`
 * (directly or through `COALESCE(`), or appears inside the SQL string passed to `roundMoney`. Lines marked
 * `arch:not-money` (sums of counts or flags) and `arch:preserve-precision` (legacy sub-cent money used before a
 * final balance-rounding boundary) are skipped.
 */
function countUnroundedSums(text) {
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.includes('arch:not-money') || line.includes('arch:preserve-precision')) continue;
    const sum = /\bSUM\s*\(/g;
    let match;
    while ((match = sum.exec(line)) !== null) {
      const before = line.slice(0, match.index);
      const roundMoneyArgument = before.match(/\broundMoney\s*\(\s*(['"`])[^'"`]*$/);
      if (!/ROUND\s*\(\s*(COALESCE\s*\(\s*)?$/.test(before) && !roundMoneyArgument) count++;
    }
  }
  return count;
}

function distinctFontSizes(texts) {
  const values = new Set();
  for (const text of texts) {
    for (const match of text.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
      values.add(
        match[1]
          .trim()
          .replace(/\s*!important$/, '')
          .toLowerCase()
      );
    }
  }
  return values.size;
}

/** Reads every file once and exposes the groups the metrics need. */
function loadSources(rootDir) {
  const read = (files) =>
    files.map((file) => ({ file, text: fs.readFileSync(path.join(rootDir, file), 'utf-8') }));

  const backend = read(listSourceFiles(rootDir, 'backend', ['.js']));
  const frontend = read(listSourceFiles(rootDir, 'frontend/src', ['.js', '.jsx']));
  const css = read(listSourceFiles(rootDir, 'frontend/src', ['.css']));
  const under = (list, prefix) => list.filter((f) => f.file.startsWith(prefix));

  return {
    backend,
    controllers: under(backend, 'backend/controllers/'),
    sql: [...under(backend, 'backend/repositories/'), ...under(backend, 'backend/services/')],
    frontend,
    components: under(frontend, 'frontend/src/components/'),
    css,
    cssOutsideTokens: css.filter((f) => !f.file.endsWith('/styles/variables.css')),
  };
}

const sumOver = (files, fn) => files.reduce((total, f) => total + fn(f), 0);
const jsCount = (files, regex) =>
  sumOver(files, (f) => countMatches(stripJsComments(f.text), regex));
const filesWhere = (files, predicate) => files.filter(predicate).length;

/** Every metric: what it counts, the plan item that drives it to its target, and how it is measured. */
const METRICS = [
  {
    name: 'backend.controllerMessageMatches',
    item: 'P1-E',
    description:
      'Controller branches that pick a response by error text (error.message.includes/startsWith/===)',
    measure: (s) => jsCount(s.controllers, /\.message\s*(\.\s*(includes|startsWith)\s*\(|[!=]==)/),
  },
  {
    name: 'backend.controllerCatchBlocks',
    item: 'P1-E',
    description: 'catch blocks in controllers (asyncHandler + errorHandler replace them)',
    measure: (s) => jsCount(s.controllers, /\bcatch\s*\(/),
  },
  {
    name: 'backend.controllerStatus400',
    item: 'P1-E / P1-V',
    description:
      'Hand-written res.status(400) in controllers (validation middleware and fail() replace them)',
    measure: (s) => jsCount(s.controllers, /\.status\(\s*400\s*\)/),
  },
  {
    name: 'backend.controllersImportingRepositories',
    item: 'P5-D',
    description:
      'Controllers that require a repository directly instead of going through a service',
    measure: (s) =>
      filesWhere(s.controllers, (f) => /require\(\s*['"]\.\.\/repositories\//.test(f.text)),
  },
  {
    name: 'backend.controllersImportingDb',
    item: 'P5-D',
    description: 'Controllers that touch the database connection directly',
    measure: (s) =>
      filesWhere(s.controllers, (f) =>
        /require\(\s*['"]\.\.\/database\/db['"]\s*\)|getDatabase\s*\(/.test(f.text)
      ),
  },
  {
    name: 'backend.rawTransactionStatements',
    item: 'P1-T',
    description:
      'BEGIN statements outside the transaction helpers (database/db.js, utils/dbHelper.js) and migrations',
    measure: (s) =>
      jsCount(
        s.backend.filter(
          (f) =>
            ![
              'backend/database/db.js',
              'backend/utils/dbHelper.js',
              'backend/database/migrations.js',
            ].includes(f.file)
        ),
        /['"`]BEGIN(\s+(IMMEDIATE|EXCLUSIVE|DEFERRED))?(\s+TRANSACTION)?\s*;?\s*['"`]/
      ),
  },
  {
    name: 'backend.sqlSumWithoutRound',
    item: 'P1-M',
    description:
      'SQL SUM( in repositories and services not wrapped in ROUND( (mark non-money sums with arch:not-money)',
    measure: (s) => sumOver(s.sql, (f) => countUnroundedSums(f.text)),
  },
  {
    name: 'backend.filesOver800Lines',
    item: 'P5-S',
    description: 'Backend source files longer than 800 lines',
    measure: (s) => filesWhere(s.backend, (f) => lineCount(f.text) > 800),
  },
  {
    name: 'frontend.windowCustomEvents',
    item: 'P2',
    description:
      'new CustomEvent( used to pass data between components (query invalidation replaces them)',
    measure: (s) => jsCount(s.frontend, /\bnew\s+CustomEvent\s*\(/),
  },
  {
    name: 'frontend.consoleCalls',
    item: 'P2.4',
    description: 'console.* calls outside utils/logger.js (use createLogger)',
    measure: (s) =>
      jsCount(
        s.frontend.filter((f) => f.file !== 'frontend/src/utils/logger.js'),
        /\bconsole\.(log|warn|error|info|debug)\s*\(/
      ),
  },
  {
    name: 'frontend.browserDialogs',
    item: 'P3.C',
    description: 'window.confirm( / window.alert( (useConfirm and the undo toast replace them)',
    measure: (s) => jsCount(s.frontend, /\bwindow\.(confirm|alert)\s*\(/),
  },
  {
    name: 'frontend.arrayIndexKeys',
    item: 'P3.1 / P4-B',
    description: 'React keys built from an array index',
    measure: (s) =>
      jsCount(s.frontend, /key=\{\s*(index|idx|i)\s*\}|key=\{`[^`]*\$\{(index|idx|i)\}[^`]*`\}/),
  },
  {
    name: 'frontend.handRolledOverlays',
    item: 'P3.3',
    description: 'Elements with an *overlay class outside the shared Modal shell',
    measure: (s) =>
      jsCount(
        s.frontend.filter((f) => f.file !== 'frontend/src/components/shared/Modal.jsx'),
        /className=(?:"|'|\{`|\{'|\{")[^"'`}]*?[\w-]*overlay\b/
      ),
  },
  {
    name: 'frontend.componentFilesOver400Lines',
    item: 'P3.1',
    description: 'Files under components/ longer than 400 lines',
    measure: (s) => filesWhere(s.components, (f) => lineCount(f.text) > 400),
  },
  {
    name: 'frontend.inlineStyles',
    item: 'P4-B',
    description: 'Inline style={{...}} props',
    measure: (s) => jsCount(s.frontend, /\bstyle=\{\{/),
  },
  {
    name: 'css.lines',
    item: 'P4-B',
    description:
      'Lines of CSS under frontend/src (reported, not budgeted: features legitimately add CSS)',
    reportOnly: true,
    measure: (s) => sumOver(s.css, (f) => lineCount(f.text)),
  },
  {
    name: 'css.hexColors',
    item: 'P4-B',
    description: 'Hex colour literals outside styles/variables.css (use semantic tokens)',
    measure: (s) => sumOver(s.cssOutsideTokens, (f) => countMatches(f.text, /#[0-9a-fA-F]{3,8}\b/)),
  },
  {
    name: 'css.importantDeclarations',
    item: 'P4-B',
    description: '!important declarations',
    measure: (s) => sumOver(s.css, (f) => countMatches(f.text, /!important/)),
  },
  {
    name: 'css.darkThemeOverrides',
    item: 'P4-B',
    description:
      "[data-theme='dark'] selectors outside styles/variables.css (tokens carry the dark values)",
    measure: (s) =>
      sumOver(s.cssOutsideTokens, (f) => countMatches(f.text, /data-theme\s*=\s*['"]?dark/)),
  },
  {
    name: 'css.distinctFontSizes',
    item: 'P4-A',
    description: 'Distinct font-size values (target: the type-scale tokens only)',
    measure: (s) => distinctFontSizes(s.css.map((f) => f.text)),
  },
  {
    name: 'css.mediaQueries',
    item: 'P4-B',
    description: '@media rules (container queries and the three breakpoint tokens replace most)',
    measure: (s) => sumOver(s.css, (f) => countMatches(f.text, /@media\b/)),
  },
];

function collectMetrics(rootDir = ROOT_DIR) {
  const sources = loadSources(rootDir);
  return Object.fromEntries(METRICS.map((m) => [m.name, m.measure(sources)]));
}

function main() {
  console.log(JSON.stringify(collectMetrics(), null, 2));
}

if (require.main === module) {
  main();
}

module.exports = {
  METRICS,
  collectMetrics,
  listSourceFiles,
  lineCount,
  stripJsComments,
  countUnroundedSums,
  distinctFontSizes,
};
