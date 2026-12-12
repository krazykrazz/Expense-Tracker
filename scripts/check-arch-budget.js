#!/usr/bin/env node

/**
 * Architecture budget: fails when a metric from report-arch-metrics.js goes above its limit in arch-budget.json.
 *
 * The limits only move down. A slice that removes a pattern lowers its limit in the same PR (`--tighten` writes every
 * limit down to the current count). Raising a limit means editing arch-budget.json in the diff, with a reason in the PR.
 *
 * Usage:
 *   node scripts/check-arch-budget.js              (check; exit 1 on a breach or an out-of-date budget file)
 *   node scripts/check-arch-budget.js --tighten    (lower each limit to its current count, then check)
 */

const fs = require('fs');
const path = require('path');
const { METRICS, collectMetrics } = require('./report-arch-metrics');

const ROOT_DIR = path.resolve(__dirname, '..');
const BUDGET_PATH = path.join(ROOT_DIR, 'arch-budget.json');

/**
 * Compares measured values with the budget. A metric with no limit, or a limit with no metric, is an error too:
 * the budget file must describe exactly the metrics the script measures.
 */
function checkArchBudget(measured, budget) {
  const limits = budget.metrics || {};
  const reportOnly = new Set(METRICS.filter((m) => m.reportOnly).map((m) => m.name));
  const rows = [];
  const problems = [];

  for (const [name, value] of Object.entries(measured)) {
    if (reportOnly.has(name)) continue;
    const limit = limits[name];
    if (!limit) {
      problems.push(`${name} has no limit in arch-budget.json (current value ${value})`);
      continue;
    }
    const status = value > limit.max ? 'over' : value < limit.max ? 'under' : 'at';
    rows.push({ name, value, max: limit.max, target: limit.target, status });
    if (status === 'over') problems.push(`${name} is ${value}, above its limit of ${limit.max}`);
  }
  for (const name of Object.keys(limits)) {
    if (!(name in measured) || reportOnly.has(name)) {
      problems.push(`arch-budget.json has a limit for ${name}, which is not a budgeted metric`);
    }
  }

  return { rows, problems };
}

/** The budget with every limit lowered to the measured value where that is lower. Never raises a limit. */
function tightenBudget(measured, budget) {
  const metrics = { ...budget.metrics };
  for (const [name, value] of Object.entries(measured)) {
    if (metrics[name] && value < metrics[name].max)
      metrics[name] = { ...metrics[name], max: value };
  }
  return { ...budget, metrics };
}

function formatMarkdown(rows) {
  const items = Object.fromEntries(METRICS.map((m) => [m.name, m.item]));
  const lines = [
    '## Architecture budget',
    '',
    '| Metric | Current | Limit | Target | Plan item |',
    '|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const mark = r.status === 'over' ? ' ❌' : r.status === 'under' ? ' ⬇️' : '';
    lines.push(
      `| \`${r.name}\` | ${r.value}${mark} | ${r.max} | ${r.target} | ${items[r.name] || ''} |`
    );
  }
  lines.push(
    '',
    '⬇️ = below its limit: run `node scripts/check-arch-budget.js --tighten` and commit `arch-budget.json`.'
  );
  return lines.join('\n');
}

function main() {
  let budget = JSON.parse(fs.readFileSync(BUDGET_PATH, 'utf-8'));
  const measured = collectMetrics(ROOT_DIR);

  if (process.argv.includes('--tighten')) {
    budget = tightenBudget(measured, budget);
    fs.writeFileSync(BUDGET_PATH, `${JSON.stringify(budget, null, 2)}\n`);
    console.log('arch-budget.json limits lowered to the current counts.');
  }

  const { rows, problems } = checkArchBudget(measured, budget);

  console.log('Architecture Budget (specs/architecture-modernization/spec.md)');
  console.log('='.repeat(64));
  for (const r of rows) {
    const flag = r.status === 'over' ? 'FAIL' : r.status === 'under' ? 'LOWER' : 'OK  ';
    console.log(`${flag} ${r.name}: ${r.value} / ${r.max} (target ${r.target})`);
  }
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${formatMarkdown(rows)}\n`);

  if (rows.some((r) => r.status === 'under')) {
    console.log(
      '\nSome metrics are below their limit: run with --tighten and commit arch-budget.json to lock in the gain.'
    );
  }
  if (problems.length > 0) {
    console.error('\nArchitecture budget check failed:');
    for (const p of problems) console.error(`  ${p}`);
    console.error(
      'Remove the new occurrences, or raise the limit in arch-budget.json with a reason in the PR.'
    );
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { checkArchBudget, tightenBudget, formatMarkdown };
