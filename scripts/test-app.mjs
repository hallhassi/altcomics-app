import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const readFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function loadEditorUtils() {
  const src = readFile('public/editor/utils.js');
  const sandbox = {
    window: {
      location: { origin: 'https://altcomics.org' },
      BookApp: {},
    },
    document: {
      implementation: {
        createHTMLDocument: () => ({
          createElement: () => ({}),
        }),
      },
    },
    URL,
    Set,
    Map,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Date,
    JSON,
    console,
  };
  vm.runInNewContext(src, sandbox, { filename: 'public/editor/utils.js' });
  return sandbox.window.BookApp.editorUtils;
}

function loadWorkerHelpers() {
  const src = readFile('worker/index.js');
  const exportIdx = src.indexOf('export default {');
  assert.ok(exportIdx > 0, 'worker/index.js should contain export default');
  const helperBody =
    src.slice(0, exportIdx) +
    '\n;globalThis.__workerHelpers = { isPrivateIpv4Octets, isPrivateOrLocalHostname, parseSafeExternalUrl, escapeHtml, normalizePublishSlug, stripScriptTags, insertIssueLinkIntoIndexHtml };';
  const sandbox = {
    globalThis: {},
    URL,
    Set,
    Map,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Date,
    JSON,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(helperBody, sandbox, { filename: 'worker/index.js' });
  return sandbox.__workerHelpers;
}

test('index.html script loader references existing, syntactically valid JS files', () => {
  const html = readFile('index.html');
  const match = html.match(/loadScriptsInOrder\(\[\s*([\s\S]*?)\s*\]\)/);
  assert.ok(match, 'loadScriptsInOrder block not found in index.html');
  const scripts = Array.from(match[1].matchAll(/'([^']+)'/g)).map((m) => m[1]);
  assert.ok(scripts.length >= 9, `expected >= 9 editor scripts, got ${scripts.length}`);
  assert.equal(scripts[scripts.length - 1], './editor.js', 'editor.js must load last');

  for (const rel of scripts) {
    const diskPath = path.join(ROOT, 'public', rel.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(diskPath), `missing script on disk: ${rel}`);
    const code = fs.readFileSync(diskPath, 'utf8');
    assert.doesNotThrow(() => new vm.Script(code, { filename: rel }), `syntax error in ${rel}`);
  }
});

test('editor factory module contracts match public/editor.js wiring', () => {
  const editorSrc = readFile('public/editor.js');
  const utils = loadEditorUtils();
  const utilExports = new Set(Object.keys(utils));

  const modules = [
    { file: 'public/editor/media.js', factory: 'createEditorMedia' },
    { file: 'public/editor/classes.js', factory: 'createEditorClasses' },
    { file: 'public/editor/publishing.js', factory: 'createEditorPublishing' },
    { file: 'public/editor/trash.js', factory: 'createEditorTrashR2' },
    { file: 'public/editor/backups-shares.js', factory: 'createEditorBackupsShares' },
    { file: 'public/editor/sync.js', factory: 'createEditorCloudSync' },
    { file: 'public/editor/zoom.js', factory: 'attachEditorZoom' },
  ];

  for (const { file, factory } of modules) {
    const modSrc = readFile(file);

    // 1. Check editorUtils destructuring
    const um = modSrc.match(/const\s*\{([^}]*)\}\s*=\s*window\.BookApp\.editorUtils;/);
    if (um) {
      const utilKeys = um[1]
        .split(',')
        .map((s) => s.trim().split(/[\s:]/)[0])
        .filter(Boolean);
      for (const k of utilKeys) {
        assert.ok(utilExports.has(k), `${file} imports unknown editorUtils key "${k}"`);
      }
    }

    // 2. Check ctx destructuring against call site in editor.js
    const pm = modSrc.match(/const\s*\{([^}]*)\}\s*=\s*ctx;/);
    if (pm) {
      const modParams = pm[1]
        .split(',')
        .map((s) => s.trim().split(/[\s=:]/)[0])
        .filter(Boolean);
      const callMatch = editorSrc.match(new RegExp(`${factory}\\(\\s*\\{([\\s\\S]*?)\\n\\s*\\}\\);`));
      assert.ok(callMatch, `call site for ${factory} not found in public/editor.js`);
      const passedKeys = new Set();
      for (const line of callMatch[1].split('\n')) {
        const m = line.match(/^\s{4,6}(\w+)\s*[,:]/);
        if (m) passedKeys.add(m[1]);
      }
      const missing = modParams.filter((k) => !passedKeys.has(k));
      const extra = [...passedKeys].filter((k) => !modParams.includes(k));
      assert.deepEqual(missing, [], `${file} expects ctx keys missing in editor.js: ${missing.join(', ')}`);
      assert.deepEqual(extra, [], `editor.js passes unused ctx keys to ${file}: ${extra.join(', ')}`);
    }

    // 3. Check return keys vs destructuring in editor.js
    const destMatch = editorSrc.match(new RegExp(`const\\s*\\{([^}]*)\\}\\s*=\\s*${factory}\\(`));
    if (destMatch) {
      const destKeys = destMatch[1]
        .split(',')
        .map((s) => s.trim().split(/[\s:]/)[0])
        .filter(Boolean);
      const lastReturnIdx = modSrc.lastIndexOf('\n    return {');
      assert.ok(lastReturnIdx !== -1, `return block not found in ${file}`);
      const retBlock = modSrc.slice(lastReturnIdx);
      for (const k of destKeys) {
        const hasKey = new RegExp(`\\b${k}\\b`).test(retBlock);
        assert.ok(hasKey, `editor.js destructures "${k}" from ${factory}, but ${file} does not return it`);
      }
    }
  }
});

test('editorUtils: R2 key derivation and raw URL extraction', () => {
  const utils = loadEditorUtils();

  assert.equal(
    utils.deriveR2KeyFromUrl('https://media.altcomics.org/user123/img_01.webp'),
    'user123/img_01.webp'
  );
  assert.equal(
    utils.deriveR2KeyFromUrl('https://media.altcomics.org/user123/img_01.webp?v=2'),
    'user123/img_01.webp'
  );
  assert.equal(utils.deriveR2KeyFromUrl('https://media.altcomics.org/too/many/parts.png'), '');
  assert.equal(utils.deriveR2KeyFromUrl('not a valid url'), '');

  assert.equal(
    utils.extractRawR2UrlFromSrc(
      'https://media.altcomics.org/cdn-cgi/image/width=1200,format=auto/user123/page1.jpg'
    ),
    'https://media.altcomics.org/user123/page1.jpg'
  );
  assert.equal(
    utils.extractRawR2UrlFromSrc('https://media.altcomics.org/user123/page1.jpg'),
    'https://media.altcomics.org/user123/page1.jpg'
  );
  assert.equal(utils.extractRawR2UrlFromSrc('http://media.altcomics.org/user123/page1.jpg'), '');
});

test('editorUtils: storage formatting, CSS helpers, and slug validation', () => {
  const utils = loadEditorUtils();

  assert.equal(utils.formatStorageGb(0), '0');
  assert.equal(utils.formatStorageGb(NaN), '-');
  assert.equal(utils.formatStorageGb(500_000_000), '0.5');
  assert.equal(utils.formatStorageGb(1_250_000_000), '1.25');
  assert.equal(utils.formatStorageGb(5_000_000), '0.005');

  assert.equal(utils.getNotClassName('wide'), 'not-wide');
  assert.deepEqual(Array.from(utils.splitCssSelectors('.a, .b[data-x="1,2"], .c:is(.d, .e)')), [
    '.a',
    '.b[data-x="1,2"]',
    '.c:is(.d, .e)',
  ]);

  assert.equal(utils.PUBLISH_SLUG_RE.test('261225'), true);
  assert.equal(utils.PUBLISH_SLUG_RE.test('my_book-1'), true);
  assert.equal(utils.PUBLISH_SLUG_RE.test('-bad-start'), false);
  assert.equal(utils.PUBLISH_SLUG_RE.test('bad/slash'), false);
  assert.equal(utils.RESERVED_PUBLISH_SLUGS.has('edit'), true);
  assert.equal(utils.RESERVED_PUBLISH_SLUGS.has('index'), true);
});

test('worker helpers: SSRF protection, slug normalization, and HTML sanitization', () => {
  const w = loadWorkerHelpers();

  assert.equal(w.isPrivateOrLocalHostname('localhost'), true);
  assert.equal(w.isPrivateOrLocalHostname('127.0.0.1'), true);
  assert.equal(w.isPrivateOrLocalHostname('10.0.0.5'), true);
  assert.equal(w.isPrivateOrLocalHostname('192.168.1.10'), true);
  assert.equal(w.isPrivateOrLocalHostname('169.254.169.254'), true);
  assert.equal(w.isPrivateOrLocalHostname('[::1]'), true);
  assert.equal(w.isPrivateOrLocalHostname('example.com'), false);

  assert.equal(w.parseSafeExternalUrl('http://127.0.0.1/secret.png', 'https://media.altcomics.org'), null);
  assert.equal(w.parseSafeExternalUrl('javascript:alert(1)', 'https://media.altcomics.org'), null);
  assert.ok(w.parseSafeExternalUrl('https://images.example.com/art.png', 'https://media.altcomics.org'));

  assert.equal(w.normalizePublishSlug('261225'), '261225');
  assert.equal(w.normalizePublishSlug('edit'), null);
  assert.equal(w.normalizePublishSlug('../etc/passwd'), null);

  assert.equal(
    w.stripScriptTags('<div class="page"><script>alert(1)</script><p>ok</p></div>'),
    '<div class="page"><p>ok</p></div>'
  );
  assert.equal(w.escapeHtml('<"a&b">'), '&lt;&quot;a&amp;b&quot;&gt;');
});

test('index.html inline scripts and worker/index.js parse without syntax errors', () => {
  const html = readFile('index.html');
  const scriptMatches = Array.from(html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi));
  assert.ok(scriptMatches.length >= 2, 'expected inline scripts in index.html');
  for (let i = 0; i < scriptMatches.length; i++) {
    const code = scriptMatches[i][1];
    assert.doesNotThrow(() => new vm.Script(code, { filename: `index.html#script-${i}` }));
  }

  const workerSrc = readFile('worker/index.js');
  assert.ok(workerSrc.includes("url.pathname === '/site-notice'"), 'worker should expose POST /site-notice');
  assert.ok(workerSrc.includes('timedNoticeHtml'), 'worker should return timedNoticeHtml in /site-index');
});
