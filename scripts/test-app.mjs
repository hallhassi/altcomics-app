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

test('editorUtils: margin/position class detection, extraction, and formatting', () => {
  const utils = loadEditorUtils();

  assert.equal(utils.isMarginPositionClassCss('margin: 1em;'), true);
  assert.equal(utils.isMarginPositionClassCss('margin: 10% 1em 5%;'), true);
  assert.equal(utils.isMarginPositionClassCss('m: 10% 1em;'), true);
  assert.equal(utils.isMarginPositionClassCss('img { m: 10% 2em 5% 1em; }'), true);
  assert.equal(utils.isMarginPositionClassCss('margin-top: 2em;\nmargin-left: 1em;'), true);
  assert.equal(utils.isMarginPositionClassCss('position: relative;\ntop: 1em;\nleft: 2em;'), true);
  assert.equal(utils.isMarginPositionClassCss('color: red;'), false);
  assert.equal(utils.isMarginPositionClassCss('margin: 1em;\ncolor: red;'), false);
  assert.equal(utils.isMarginPositionClassCss('page::after { content: counter(book-page); position: absolute; bottom: 1em; }'), false);

  assert.deepEqual(Array.from(utils.extractMarginBoxValues('margin: 1em;').values), ['1em', '1em', '1em', '1em']);
  assert.deepEqual(Array.from(utils.extractMarginBoxValues('margin: 10% 1em;').values), ['10%', '1em', '10%', '1em']);
  assert.deepEqual(Array.from(utils.extractMarginBoxValues('margin: 10% 1em 5%;').values), ['10%', '1em', '5%', '1em']);
  assert.deepEqual(Array.from(utils.extractMarginBoxValues('margin: 1px 2px 3px 4px;').values), ['1px', '2px', '3px', '4px']);
  assert.equal(utils.extractMarginBoxValues('m: 5% 1em;').mirrored, true);
  assert.deepEqual(Array.from(utils.extractMarginBoxValues('margin-top: 2em; margin-right: 1em;').values), ['2em', '1em', '0', '0']);
  assert.deepEqual(Array.from(utils.extractMarginBoxValues('position: relative; top: 1em; left: 2em;').values), ['1em', '0', '0', '2em']);

  assert.equal(utils.buildMarginClassCss(['1em', '1em', '1em', '1em']), 'margin: 1em;');
  assert.equal(utils.buildMarginClassCss(['10%', '1em', '10%', '1em']), 'margin: 10% 1em;');
  assert.equal(utils.buildMarginClassCss(['10%', '1em', '5%', '1em']), 'margin: 10% 1em 5%;');
  assert.equal(utils.buildMarginClassCss(['1px', '2px', '3px', '4px']), 'm: 1px 2px 3px 4px;');
  assert.equal(utils.buildMarginClassCss(['10%', '2em', '5%', '1em']), 'm: 10% 2em 5% 1em;');
  assert.equal(utils.buildMarginClassCss(['0', '0', '0', '0']), 'margin: 0;');
  assert.equal(utils.buildMarginClassCss(['', '', '', '']), '');

  // Page-number config, auto-transform from left, and counter-reset compilation
  assert.equal(utils.computePageNumberTransform('50%'), 'translateX(-50%)');
  assert.equal(utils.computePageNumberTransform('0%'), 'translateX(0%)');
  assert.equal(utils.computePageNumberTransform('100%'), 'translateX(-100%)');
  assert.equal(utils.computePageNumberTransform('95%'), 'translateX(-95%)');
  assert.equal(utils.computePageNumberTransform('12px'), 'translateX(0%)');

  const defaultPn = utils.parsePageNumberConfig(utils.PAGE_NUMBER_DEFAULT_CSS);
  assert.equal(defaultPn.start, 0);
  assert.equal(defaultPn.stop, 0);
  assert.equal(defaultPn.fontSize, '12px');
  assert.equal(defaultPn.bottom, '2.5%');
  assert.equal(defaultPn.left, '50%');
  assert.equal(defaultPn.transform, 'translateX(-50%)');

  const builtPn = utils.buildPageNumberCss({
    start: 2,
    stop: 1,
    fontSize: '14px',
    bottom: '4%',
    left: '90%',
  });
  assert.match(builtPn, /transform:\s*translateX\(-90%\);/);
  assert.match(builtPn, /--pn-start:\s*2;/);
  assert.match(builtPn, /--pn-stop:\s*1;/);

  const compiledDefaultPn = utils.compileUserClassCss('page-number', utils.PAGE_NUMBER_DEFAULT_CSS);
  assert.match(compiledDefaultPn, /counter-reset:\s*book-page\s+0;/);
  assert.doesNotMatch(compiledDefaultPn, /:nth-child\(-n \+/);

  const compiledRangePn = utils.compileUserClassCss('page-number', builtPn);
  assert.match(compiledRangePn, /counter-reset:\s*book-page\s+-2;/);
  assert.match(compiledRangePn, /:nth-child\(-n \+ 2\)::after/);
  assert.match(compiledRangePn, /:nth-last-child\(-n \+ 1\)::after/);

  const builtPnWithExtras = utils.buildPageNumberCss({
    start: 0,
    stop: 0,
    fontSize: '12px',
    bottom: '2.5%',
    left: '50%',
    extraPairs: [
      { key: 'color', value: 'black' },
      { key: 'font-family', value: 'monospace' },
    ],
  });
  const parsedPnWithExtras = utils.parsePageNumberConfig(builtPnWithExtras);
  assert.deepEqual(
    Array.from(parsedPnWithExtras.extraPairs, (p) => ({ key: p.key, value: p.value })),
    [
      { key: 'color', value: 'black' },
      { key: 'font-family', value: 'monospace' },
    ]
  );
  const compiledPnColor = utils.compileUserClassCss('page-number', builtPnWithExtras);
  assert.match(compiledPnColor, /color:\s*black;/);
  assert.match(compiledPnColor, /color-scheme:\s*only light;/);
  assert.match(compiledPnColor, /forced-color-adjust:\s*none;/);

  const compiledColorClass = utils.compileUserClassCss('ucls_1', 'color: #111;');
  assert.match(compiledColorClass, /color:\s*#111;/);
  assert.match(compiledColorClass, /color-scheme:\s*only light;/);
  assert.match(compiledColorClass, /forced-color-adjust:\s*none;/);
  assert.match(compiledColorClass, /--page-text-color:\s*#111;/);

  // Threshold class config, clamping, SVG filter markup, and compilation
  assert.equal(utils.THRESHOLD_CLASS, 'threshold');
  assert.equal(utils.THRESHOLD_DEFAULT_VALUE, 128);
  assert.equal(utils.clampThresholdValue('0'), 0);
  assert.equal(utils.clampThresholdValue('128'), 128);
  assert.equal(utils.clampThresholdValue('256'), 256);
  assert.equal(utils.clampThresholdValue('-10'), 0);
  assert.equal(utils.clampThresholdValue('999'), 256);
  assert.equal(utils.clampThresholdValue('abc'), 128);
  assert.equal(utils.buildThresholdTableValues(0), '1');
  assert.equal(utils.buildThresholdTableValues(256), '0');
  const midTable = utils.buildThresholdTableValues(128).split(' ');
  assert.equal(midTable.length, 256);
  assert.equal(midTable[127], '0');
  assert.equal(midTable[128], '1');
  assert.match(utils.buildThresholdSvgFilterMarkup(128), /id="svg-threshold-128"/);
  assert.match(utils.buildThresholdSvgFilterMarkup(128), /feColorMatrix type="saturate" values="0"/);
  assert.equal(utils.isThresholdCss(utils.THRESHOLD_DEFAULT_CSS), true);
  assert.equal(utils.parseThresholdConfig(utils.THRESHOLD_DEFAULT_CSS).value, 128);
  assert.equal(utils.parseThresholdConfig(utils.buildThresholdCss(200)).value, 200);
  assert.equal(utils.shortenClassCss(utils.THRESHOLD_DEFAULT_CSS), 'threshold');
  const compiledThreshold = utils.compileUserClassCss('threshold', utils.buildThresholdCss(64));
  assert.match(compiledThreshold, /--threshold:\s*64;/);
  assert.match(compiledThreshold, /filter:\s*url\(#svg-threshold-64\);/);

  // object-position / object-fit classes (bare, img, spread, page)
  assert.equal(utils.isMarginPositionClassCss('object-position: top;'), false);
  const compiledObjPosBare = utils.compileUserClassCss('ucls_obj1', 'object-position: left top;');
  assert.match(compiledObjPosBare, /object-position:\s*left top;/);
  assert.match(compiledObjPosBare, /--img-pos-center:\s*initial;/);
  assert.match(compiledObjPosBare, /:where\(\.page\)\.ucls_obj1\.ucls_obj1\.ucls_obj1 > :where\(:is\(img,/);
  const compiledObjPosCenter = utils.compileUserClassCss('ucls_obj_c', 'object-position: center;');
  assert.match(compiledObjPosCenter, /--img-pos-center:\s*var\(--_sp-on,\s*\);/);
  const compiledObjPosCenterTop = utils.compileUserClassCss('ucls_obj_ct', 'object-position: top center !important;');
  assert.match(compiledObjPosCenterTop, /--img-pos-center:\s*var\(--_sp-on,\s*\)\s*!important;/);
  const compiledObjPosTopOnly = utils.compileUserClassCss('ucls_obj_t', 'object-position: top;');
  assert.match(compiledObjPosTopOnly, /--img-pos-center:\s*initial;/);
  const compiledObjFitContain = utils.compileUserClassCss('ucls_fit1', 'object-fit: contain;');
  assert.match(compiledObjFitContain, /--img-fit-contain:\s*var\(--_sp-on,\s*\);/);
  const compiledObjFitCover = utils.compileUserClassCss('ucls_fit2', 'object-fit: cover;');
  assert.match(compiledObjFitCover, /--img-fit-contain:\s*initial;/);
  const compiledObjPosSpread = utils.compileUserClassCss(
    'ucls_obj2',
    'spread { object-position: 20% 80%; object-fit: contain; }'
  );
  assert.match(compiledObjPosSpread, /:where\(\.page\)\.ucls_obj2\.ucls_obj2\.ucls_obj2 > :where\(img:not\(\.not-ucls_obj2\)\)/);
  assert.match(compiledObjPosSpread, /object-position:\s*20% 80%;/);
  assert.match(compiledObjPosSpread, /object-fit:\s*contain;/);
  assert.match(compiledObjPosSpread, /--img-fit-contain:\s*var\(--_sp-on,\s*\);/);
  assert.match(compiledObjPosSpread, /--img-pos-center:\s*initial;/);

  // Spread image margin custom properties (symmetric, mirrored, and single-side)
  const compiledSymMargin = utils.compileUserClassCss('ucls_m1', 'margin: 10% 5%;');
  assert.match(compiledSymMargin, /--img-margin-top:\s*calc\(10% \* 8\.5 \/ 11\);/);
  assert.match(compiledSymMargin, /--img-margin-right:\s*5%;/);
  assert.match(compiledSymMargin, /--img-margin-bottom:\s*calc\(10% \* 8\.5 \/ 11\);/);
  assert.match(compiledSymMargin, /--img-margin-left:\s*5%;/);

  const compiledMirroredMargin = utils.compileUserClassCss('ucls_m2', 'm: 1em 10% 0 2%;');
  assert.match(compiledMirroredMargin, /--img-margin-top:\s*1em;/);
  assert.match(compiledMirroredMargin, /--img-margin-right:\s*10%;/);
  assert.match(compiledMirroredMargin, /--img-margin-bottom:\s*0px;/);
  assert.match(compiledMirroredMargin, /--img-margin-left:\s*2%;/);
  // Left-page mirrored rule swaps right (inner) and left (outer)
  assert.match(compiledMirroredMargin, /--img-margin-right:\s*2%;/);
  assert.match(compiledMirroredMargin, /--img-margin-left:\s*10%;/);
});

test('editorUtils: flexible image URL parsing in any format', () => {
  const utils = loadEditorUtils();

  const standard = utils.extractImageCandidatesFromText('https://example.com/art/page1.webp?v=2');
  assert.equal(standard.length, 1);
  assert.equal(standard[0].explicitImage, true);
  assert.equal(standard[0].needsProbe, false);

  const queryFmt = utils.extractImageCandidatesFromText('https://pbs.twimg.com/media/Abc123?format=jpg&name=large');
  assert.equal(queryFmt.length, 1);
  assert.equal(queryFmt[0].explicitImage, true);

  const extensionless = utils.extractImageCandidatesFromText('https://images.unsplash.com/photo-1500000000?w=1080');
  assert.equal(extensionless.length, 1);
  assert.equal(extensionless[0].explicitImage, false);
  assert.equal(extensionless[0].needsProbe, true);

  const md = utils.extractImageCandidatesFromText('![cover art](https://cdn.example.com/item/42 "title")');
  assert.equal(md.length, 1);
  assert.equal(md[0].url, 'https://cdn.example.com/item/42');
  assert.equal(md[0].alt, 'cover art');
  assert.equal(md[0].explicitImage, true);

  const html = utils.extractImageCandidatesFromText('<img src="https://cdn.example.com/pic?id=9&amp;w=800" alt="panel">');
  assert.equal(html.length, 1);
  assert.equal(html[0].url, 'https://cdn.example.com/pic?id=9&w=800');
  assert.equal(html[0].explicitImage, true);

  const bb = utils.extractImageCandidatesFromText('[img]https://example.com/a.png[/img]');
  assert.equal(bb.length, 1);
  assert.equal(bb[0].url, 'https://example.com/a.png');
  assert.equal(bb[0].explicitImage, true);

  const css = utils.extractImageCandidatesFromText('background-image: url("https://example.com/bg");');
  assert.equal(css.length, 1);
  assert.equal(css[0].url, 'https://example.com/bg');
  assert.equal(css[0].explicitImage, true);

  const quoted = utils.extractImageCandidatesFromText('<//cdn.example.com/img.avif>');
  assert.equal(quoted.length, 1);
  assert.equal(quoted[0].url, 'https://cdn.example.com/img.avif');
  assert.equal(quoted[0].explicitImage, true);

  const wwwUrl = utils.extractImageCandidatesFromText('www.example.com/photo.jpeg');
  assert.equal(wwwUrl.length, 1);
  assert.equal(wwwUrl[0].url, 'https://www.example.com/photo.jpeg');
  assert.equal(wwwUrl[0].explicitImage, true);

  const dataUrl = utils.extractImageCandidatesFromText('data:image/png;base64,iVBORw0KGgo=');
  assert.equal(dataUrl.length, 1);
  assert.equal(dataUrl[0].kind, 'data');
  assert.equal(dataUrl[0].explicitImage, true);

  const multi = utils.extractImageCandidatesFromText('https://example.com/1.jpg\n![two](https://example.com/2)');
  assert.equal(multi.length, 2);

  // Plain text or mixed prose should NOT be treated as image URLs
  assert.equal(utils.extractImageCandidatesFromText('Hello world').length, 0);
  assert.equal(utils.extractImageCandidatesFromText('Check out https://example.com/a.jpg').length, 0);
  assert.equal(utils.extractImageCandidatesFromText('https://example.com/a.jpg\nsome caption text').length, 0);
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

test('pdf.js: CSS filter parsing, canvas length scaling, threshold split, and pixel fallback', () => {
  const src = readFile('public/pdf.js');
  const sandbox = {
    window: { BookApp: {} },
    Set,
    Map,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    Uint8Array,
    TextEncoder,
    console,
  };
  vm.runInNewContext(src, sandbox, { filename: 'public/pdf.js' });
  const f = sandbox.window.BookApp.pdfFilterUtils;
  assert.ok(f, 'pdfFilterUtils should be exported');

  const parsed = f.parseCssFilterFunctions(
    'contrast(1.5) blur(3px) drop-shadow(rgba(0, 0, 0, 0.5) 2px 4px 6px)'
  );
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].name, 'contrast');
  assert.equal(parsed[1].name, 'blur');
  assert.equal(parsed[2].name, 'drop-shadow');

  assert.equal(
    f.scaleCssFilterForCanvas('grayscale(1) blur(2px) drop-shadow(rgb(0, 0, 0) 2px 4px 6px)', 4, 6),
    'grayscale(1) blur(10px) drop-shadow(rgb(0, 0, 0) 8px 24px 30px)'
  );

  const split = f.splitFilterAroundThreshold('contrast(2) url("#svg-threshold-140") invert(1)');
  assert.equal(split.hasThresholdUrl, true);
  assert.equal(split.thresholdVal, 140);
  assert.equal(split.beforeFilter, 'contrast(2)');
  assert.equal(split.afterFilter, 'invert(1)');

  const imgData = { data: new Uint8ClampedArray([200, 100, 50, 255]) };
  f.applyPixelFiltersToImageData(imgData, 'invert(1)');
  assert.deepEqual(Array.from(imgData.data), [55, 155, 205, 255]);

  const grayData = { data: new Uint8ClampedArray([255, 0, 0, 255]) };
  f.applyPixelFiltersToImageData(grayData, 'grayscale(100%)');
  assert.equal(grayData.data[0], grayData.data[1]);
  assert.equal(grayData.data[1], grayData.data[2]);
  assert.equal(grayData.data[0], 54);
});

test('editorUtils: originals share links normalize away base URL and resolve to current origin', () => {
  const u = loadEditorUtils();
  assert.ok(u && typeof u.normalizeBookOriginals === 'function');
  assert.ok(typeof u.resolveOriginalsHref === 'function');

  // Dev preview URL -> origin-independent ?share=<id>
  assert.equal(
    u.normalizeBookOriginals('https://ais-dev-example.us-west2.run.app/editor.html?share=abcDEF123456'),
    '?share=abcDEF123456'
  );
  // Custom domain URL -> origin-independent ?share=<id>
  assert.equal(
    u.normalizeBookOriginals('https://custom.altcomics.org/?share=abcDEF123456&extra=1'),
    '?share=abcDEF123456'
  );
  // Raw share ID -> ?share=<id>
  assert.equal(u.normalizeBookOriginals('abcDEF1234567890'), '?share=abcDEF1234567890');
  // Non-share external URL -> preserved as-is
  assert.equal(
    u.normalizeBookOriginals('https://archive.org/details/mybook'),
    'https://archive.org/details/mybook'
  );

  // Resolving an old dev-preview URL opens on the CURRENT origin
  assert.equal(
    u.resolveOriginalsHref('https://ais-dev-example.us-west2.run.app/?share=abcDEF123456', {
      origin: 'https://custom.altcomics.org',
      pathname: '/editor.html',
    }),
    'https://custom.altcomics.org/editor.html?share=abcDEF123456'
  );
  // Switching origins resolves the same saved ?share=<id> to the new origin
  assert.equal(
    u.resolveOriginalsHref('?share=abcDEF123456', {
      origin: 'https://ais-dev-other.us-west2.run.app',
      pathname: '/',
    }),
    'https://ais-dev-other.us-west2.run.app/?share=abcDEF123456'
  );
  // Non-share external URL still opens directly
  assert.equal(
    u.resolveOriginalsHref('https://archive.org/details/mybook'),
    'https://archive.org/details/mybook'
  );
});

test('editorUtils: dedupeBookTitle increments duplicate book titles cleanly', () => {
  const u = loadEditorUtils();
  assert.ok(u && typeof u.dedupeBookTitle === 'function');

  assert.equal(u.dedupeBookTitle('', ['Alpha']), '');
  assert.equal(u.dedupeBookTitle('Alpha', []), 'Alpha');
  assert.equal(u.dedupeBookTitle('Alpha', ['Beta']), 'Alpha');
  assert.equal(u.dedupeBookTitle('Alpha', ['Alpha']), 'Alpha 2');
  assert.equal(u.dedupeBookTitle('alpha', ['Alpha']), 'alpha 2');
  assert.equal(u.dedupeBookTitle('Alpha', ['Alpha', 'Alpha 2']), 'Alpha 3');
  assert.equal(u.dedupeBookTitle('Alpha 2', ['Alpha', 'Alpha 2']), 'Alpha 3');
  assert.equal(u.dedupeBookTitle('Alpha 2', ['Alpha', 'Alpha 2', 'Alpha 3']), 'Alpha 4');
});


