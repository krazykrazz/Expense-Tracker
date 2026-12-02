const fs = require('fs');
const os = require('os');
const path = require('path');
const { initialFiles, measure, checkBundle } = require('../check-bundle-size');

const HTML = `<!doctype html><html><head>
<script type="module" crossorigin src="/assets/index-abc.js"></script>
<link rel="modulepreload" crossorigin href="/assets/react-vendor-def.js">
<link rel="stylesheet" crossorigin href="/assets/index-ghi.css">
</head><body></body></html>`;

describe('check-bundle-size', () => {
  let dist;

  beforeEach(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'index.html'), HTML);
    fs.writeFileSync(path.join(dist, 'assets', 'index-abc.js'), Buffer.alloc(2000));
    fs.writeFileSync(path.join(dist, 'assets', 'react-vendor-def.js'), Buffer.alloc(3000));
    fs.writeFileSync(path.join(dist, 'assets', 'index-ghi.css'), Buffer.alloc(500));
    // A lazy chunk is on disk but not referenced by index.html
    fs.writeFileSync(path.join(dist, 'assets', 'Modal-xyz.js'), Buffer.alloc(90000));
  });

  afterEach(() => {
    fs.rmSync(dist, { recursive: true, force: true });
  });

  it('classifies the files index.html loads up front', () => {
    expect(initialFiles(HTML)).toEqual({
      entryJs: ['/assets/index-abc.js'],
      preloadJs: ['/assets/react-vendor-def.js'],
      css: ['/assets/index-ghi.css'],
    });
  });

  it('measures only the up-front files, in decimal kB', () => {
    expect(measure(dist)).toEqual({ entryJs: 2, initialJs: 5, initialCss: 0.5 });
  });

  it('fails a metric over its limit and passes one at its limit', () => {
    const results = checkBundle(measure(dist), {
      entryJs: { maxKb: 2 },
      initialJs: { maxKb: 4.9 },
    });
    expect(results.map((r) => [r.name, r.passed])).toEqual([
      ['entryJs', true],
      ['initialJs', false],
    ]);
  });

  it('refuses an index.html with no module script', () => {
    fs.writeFileSync(path.join(dist, 'index.html'), '<html></html>');
    expect(() => measure(dist)).toThrow(/No module script/);
  });
});
