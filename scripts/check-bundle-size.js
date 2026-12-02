#!/usr/bin/env node

/**
 * Frontend Bundle Size Budget Checker
 *
 * Reads the Vite build manifest (`vite build --manifest`), adds up the entry chunk, the chunks it imports statically
 * and their CSS, and compares them with bundle-budget.json. Lazy chunks (modals) are not counted.
 *
 * Usage:
 *   node scripts/check-bundle-size.js [dist-dir]     (default: frontend/dist; needs dist/.vite/manifest.json)
 */

const fs = require('fs');
const path = require('path');

function loadManifest(distDir) {
  const manifestPath = path.join(distDir, '.vite', 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`${manifestPath} not found; build with "vite build --manifest"`);
  }
  return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
}

/** Files loaded before the first render: the entry chunk, everything it imports statically, and their CSS. */
function initialFiles(manifest) {
  const entry = Object.values(manifest).find((chunk) => chunk.isEntry);
  if (!entry) throw new Error('No entry chunk in the Vite manifest');

  const js = new Set();
  const css = new Set();
  const seen = new Set();
  const visit = (chunk) => {
    if (seen.has(chunk)) return;
    seen.add(chunk);
    js.add(chunk.file);
    for (const file of chunk.css || []) css.add(file);
    for (const key of chunk.imports || []) visit(manifest[key]);
  };
  visit(entry);

  return { entryJs: entry.file, js: [...js], css: [...css] };
}

function sizeKb(distDir, file) {
  return fs.statSync(path.join(distDir, file)).size / 1000;
}

function measure(distDir) {
  const files = initialFiles(loadManifest(distDir));
  const sum = (list) => list.reduce((total, f) => total + sizeKb(distDir, f), 0);
  return {
    entryJs: sizeKb(distDir, files.entryJs),
    initialJs: sum(files.js),
    initialCss: sum(files.css),
  };
}

function checkBundle(measured, budgets) {
  return Object.entries(budgets).map(([name, budget]) => ({
    name,
    kb: measured[name],
    maxKb: budget.maxKb,
    description: budget.description,
    passed: measured[name] <= budget.maxKb,
  }));
}

function main() {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.resolve(process.argv[2] || path.join(rootDir, 'frontend', 'dist'));
  const config = JSON.parse(fs.readFileSync(path.join(rootDir, 'bundle-budget.json'), 'utf-8'));

  let results;
  try {
    results = checkBundle(measure(distDir), config.budgets);
  } catch (error) {
    console.error(`Cannot measure the bundle in ${distDir}: ${error.message}`);
    process.exit(1);
  }

  console.log('Frontend Bundle Size Budget');
  console.log('='.repeat(40));
  for (const r of results) {
    console.log(`${r.passed ? 'OK  ' : 'FAIL'} ${r.name}: ${r.kb.toFixed(1)} kB / ${r.maxKb} kB`);
  }

  const failed = results.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.error('\nBundle budget exceeded. Find what grew (or lazy-load it); raise bundle-budget.json only with a reason.');
    for (const r of failed) console.error(`  ${r.name}: ${r.description}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { initialFiles, measure, checkBundle };
