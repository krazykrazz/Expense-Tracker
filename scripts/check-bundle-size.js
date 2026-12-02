#!/usr/bin/env node

/**
 * Frontend Bundle Size Budget Checker
 *
 * Reads the built index.html, adds up the files it loads up front and compares
 * them with bundle-budget.json. Lazy chunks (modals) are not counted.
 *
 * Usage:
 *   node scripts/check-bundle-size.js [dist-dir]     (default: frontend/dist)
 */

const fs = require('fs');
const path = require('path');

function attr(tag, name) {
  const match = tag.match(new RegExp(`${name}="([^"]+)"`));
  return match ? match[1] : null;
}

function initialFiles(html) {
  const files = { entryJs: [], preloadJs: [], css: [] };
  for (const tag of html.match(/<(script|link)\b[^>]*>/g) || []) {
    if (tag.startsWith('<script')) {
      const src = attr(tag, 'src');
      if (src && attr(tag, 'type') === 'module') files.entryJs.push(src);
    } else if (attr(tag, 'rel') === 'modulepreload') {
      files.preloadJs.push(attr(tag, 'href'));
    } else if (attr(tag, 'rel') === 'stylesheet') {
      files.css.push(attr(tag, 'href'));
    }
  }
  return files;
}

function sizeKb(distDir, urlPath) {
  const file = path.join(distDir, urlPath.replace(/^\//, ''));
  return fs.statSync(file).size / 1000;
}

function measure(distDir) {
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
  const files = initialFiles(html);
  const sum = (list) => list.reduce((total, f) => total + sizeKb(distDir, f), 0);
  if (files.entryJs.length === 0) throw new Error('No module script found in index.html');
  return {
    entryJs: sum(files.entryJs),
    initialJs: sum([...files.entryJs, ...files.preloadJs]),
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
