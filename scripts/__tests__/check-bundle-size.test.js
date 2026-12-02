const fs = require('fs');
const os = require('os');
const path = require('path');
const { initialFiles, measure, checkBundle } = require('../check-bundle-size');

const MANIFEST = {
  'index.html': {
    file: 'assets/index-abc.js',
    isEntry: true,
    imports: ['_react-vendor.js', '_apiClient.js'],
    dynamicImports: ['src/Modal.jsx'],
    css: ['assets/index-ghi.css'],
  },
  '_react-vendor.js': { file: 'assets/react-vendor-def.js' },
  // imported by the entry and by the react chunk: counted once
  '_apiClient.js': { file: 'assets/apiClient-jkl.js', imports: ['_react-vendor.js'], css: ['assets/api.css'] },
  'src/Modal.jsx': { file: 'assets/Modal-xyz.js', isDynamicEntry: true, imports: ['_react-vendor.js'] },
};

describe('check-bundle-size', () => {
  let dist;

  const write = (name, bytes) => fs.writeFileSync(path.join(dist, name), Buffer.alloc(bytes));

  beforeEach(() => {
    dist = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.mkdirSync(path.join(dist, '.vite'));
    fs.writeFileSync(path.join(dist, '.vite', 'manifest.json'), JSON.stringify(MANIFEST));
    write('assets/index-abc.js', 2000);
    write('assets/react-vendor-def.js', 3000);
    write('assets/apiClient-jkl.js', 1000);
    write('assets/index-ghi.css', 500);
    write('assets/api.css', 100);
    write('assets/Modal-xyz.js', 90000); // lazy: on disk, not counted
  });

  afterEach(() => {
    fs.rmSync(dist, { recursive: true, force: true });
  });

  it('follows static imports from the entry, once each, and ignores dynamic imports', () => {
    const files = initialFiles(MANIFEST);
    expect(files.entryJs).toBe('assets/index-abc.js');
    expect(files.js.sort()).toEqual([
      'assets/apiClient-jkl.js',
      'assets/index-abc.js',
      'assets/react-vendor-def.js',
    ]);
    expect(files.css.sort()).toEqual(['assets/api.css', 'assets/index-ghi.css']);
  });

  it('measures decimal kB of the up-front files only', () => {
    expect(measure(dist)).toEqual({ entryJs: 2, initialJs: 6, initialCss: 0.6 });
  });

  it('fails a metric over its limit and passes one at its limit', () => {
    const results = checkBundle(measure(dist), {
      entryJs: { maxKb: 2 },
      initialJs: { maxKb: 5.9 },
    });
    expect(results.map((r) => [r.name, r.passed])).toEqual([
      ['entryJs', true],
      ['initialJs', false],
    ]);
  });

  it('explains how to get the manifest when it is missing', () => {
    fs.rmSync(path.join(dist, '.vite'), { recursive: true });
    expect(() => measure(dist)).toThrow(/--manifest/);
  });

  it('refuses a manifest with no entry chunk', () => {
    expect(() => initialFiles({ 'a.js': { file: 'a.js' } })).toThrow(/No entry chunk/);
  });
});
