/* Barra's web build -> ./dist   (your source files are NOT touched)
     npm install      (once)
     npm run build    (every time before you deploy)
   Cloudflare: Build command  npm install && npm run build
               Deploy command npx wrangler deploy --assets=./dist --name barras-website   (unchanged)

   FULLY AUTOMATIC, nothing to list by hand:
     - every <script src="assets/js/..."> in index.html  -> joined (same order) into ONE minified file  assets/m-<hash>.js
     - every <link rel="stylesheet" href="assets/css/..."> -> joined (same order) into ONE minified file assets/s-<hash>.css
     - every OTHER .js file in assets/js/ (any file not listed in index.html) -> its own
       hashed file assets/l-<hash>.js, and loadJs('assets/js/xxx.js') paths inside your code are rewritten to it
     - any other .css in assets/css/ that index.html does not use -> assets/x-<hash>.css (just copied, hashed)
     - NO sourcemaps are written, so DevTools cannot show your original files or names
     - hash = content hash: a file name changes by itself when its content changes (cache-safe)
   Everything else (images etc.) is copied as is. tools/, README, node_modules, dist are left out. */
import { transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify } from 'html-minifier-terser';
import JavaScriptObfuscator from 'javascript-obfuscator';

const ROOT = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(ROOT, 'dist');
const SKIP = new Set(['dist', 'node_modules', 'tools', 'build.mjs', 'package.json', 'package-lock.json', 'README.md', 'firestore.rules', 'worker', 'wrangler.jsonc', '.dev.vars', '.git', '.gitignore', '.DS_Store']);
/* NEVER publish secrets or notes: Firebase admin / service-account keys, env files, README.txt.
   Anything in dist/ is downloadable by anyone, so these are blocked by name and by pattern. */
const SECRET = (rel) => /(^|\/)(firebase-adminsdk|serviceaccount|service-account)[^/]*\.json$/i.test(rel) || /(^|\/)barras-website[^/]*\.json$/i.test(rel) || /(^|\/)\.env/i.test(rel) || /(^|\/)README\.(txt|md)$/i.test(rel) || /\.(pem|key)$/i.test(rel);
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 8);
const read = (r) => readFile(path.join(ROOT, r), 'utf8');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const JS = { loader: 'js', minify: true, target: 'es2020', legalComments: 'none' };
const obfuscateJs = (code) =>
  JavaScriptObfuscator.obfuscate(code, {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    renameGlobals: false,
    stringArray: true,
    stringArrayThreshold: 1,
    stringArrayEncoding: ['base64'],
    selfDefending: false
  }).getObfuscatedCode();

const encodeJs = (code) => {
  const encoded = Buffer.from(code, 'utf8').toString('base64');

  return `(() => {
    const binary = atob("${encoded}");
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    (0, eval)(new TextDecoder().decode(bytes));
  })();`;
};

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (SECRET(path.relative(ROOT, p).split(path.sep).join('/'))) continue;
    e.isDirectory() ? await walk(p, out) : out.push(path.relative(ROOT, p).split(path.sep).join('/'));
  }
  return out;
}

await rm(OUT, { recursive: true, force: true });
await mkdir(path.join(OUT, 'assets'), { recursive: true });
const put = async (prefix, ext, code) => { const name = `assets/${prefix}-${hash(code)}.${ext}`; await writeFile(path.join(OUT, name), code); return name; };

const files = await walk(ROOT);
let html = await read('index.html');

/* what index.html uses, in order */
const mainJs = [...html.matchAll(/<script\b[^>]*?\bsrc="(assets\/js\/[^"?]+)"[^>]*>\s*<\/script>/g)].map((m) => m[1]);
const mainCss = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]).filter((t) => /rel="stylesheet"/.test(t)).map((t) => (t.match(/href="(assets\/css\/[^"?]+)"/) || [])[1]).filter(Boolean);
if (!mainJs.length) throw new Error('No <script src="assets/js/..."> found in index.html.');

/* 1) every other js file: its own hashed file (min.js / vendor files are not re-minified) */
const lazy = new Map();   // 'assets/js/xxx.js' -> 'assets/l-xxxx.js'
for (const r of files.filter((f) => f.startsWith('assets/js/') && f.endsWith('.js') && !mainJs.includes(f))) {
  let src = await read(r);
  src = /\.min\.js$/.test(r) || r.startsWith('assets/js/vendor/') ? src.replace(/\/\/[#@] sourceMappingURL=\S+/g, '') : (await transform(src, JS)).code;
  if (!/\.min\.js$/.test(r) && !r.startsWith('assets/js/vendor/')) {
  src = obfuscateJs(src);
}

lazy.set(r, await put('l', 'js', encodeJs(src)));
}

/* 2) main bundle: swap loadJs() paths for the hashed names, then minify + hash */
let main = (await Promise.all(mainJs.map(read))).join('\n;\n'), swaps = new Map();
for (const [from, to] of lazy) {
  let n = 0;
  main = main.replace(new RegExp('([\'"`])' + esc(from) + '\\1', 'g'), (m, q) => { n++; return q + to + q; });
  swaps.set(from, n);
}
const mainMinified = (await transform(main, JS)).code;
const mainObfuscated = obfuscateJs(mainMinified);
const mName = await put('m', 'js', encodeJs(mainObfuscated));

/* 3) css
   Bundled css files move from assets/css/*.css to assets/<prefix>-<hash>.css, one folder level up,
   so a relative url(...) (background images, fonts) must be rewritten or it will point at the wrong file. */
const rebaseCss = (src, fromRel, toDir = 'assets') =>
  src.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, target) => {
    if (/^(data:|https?:\/\/|\/\/|#|\/)/.test(target)) return m;   // absolute/data/external: leave as is
    const fromRoot = path.posix.normalize(path.posix.join(path.posix.dirname(fromRel), target));
    const rebased = path.posix.relative(toDir, fromRoot);
    return `url(${q}${rebased}${q})`;
  });
const cssMin = async (src) => (await transform(src, { loader: 'css', minify: true, legalComments: 'none' })).code;
const sName = mainCss.length ? await put('s', 'css', await cssMin((await Promise.all(mainCss.map(async (r) => rebaseCss(await read(r), r)))).join('\n'))) : null;
for (const r of files.filter((f) => f.startsWith('assets/css/') && f.endsWith('.css') && !mainCss.includes(f))) await put('x', 'css', await cssMin(rebaseCss(await read(r), r)));

/* 4) index.html */
html = html.replace(/[ \t]*<script\b[^>]*?\bsrc="assets\/js\/[^"]+"[^>]*>\s*<\/script>[ \t]*\n?/g, '');
html = html.replace('</body>', `<script src="${mName}"></script>\n</body>`);
if (sName) {
  html = html.replace(/[ \t]*<link\b(?=[^>]*rel="stylesheet")(?=[^>]*href="assets\/css\/)[^>]*>[ \t]*\n?/g, '');
  html = html.replace('</head>', `<link rel="stylesheet" href="${sName}">\n</head>`);
}
if (/(?:src|href)="assets\/(?:js|css)\//.test(html)) throw new Error('index.html still points to assets/js/ or assets/css/ files. A tag was not recognised.');
/* head bits the browser tab needs (title, icon, description, theme color): copied into the shell page below */
const pick = (re) => (html.match(re) || [''])[0];
const shellHead = [
  pick(/<title>[\s\S]*?<\/title>/),
  pick(/<meta\s+name="description"[^>]*>/),
  pick(/<meta\s+name="theme-color"[^>]*>/),
  ...[...html.matchAll(/<link\b[^>]*rel="(?:icon|shortcut icon|apple-touch-icon)"[^>]*>/g)].map((m) => m[0])
].filter(Boolean).join('\n');
/* HTML minification */
html = await minify(html, {
  collapseWhitespace: true,
  removeComments: true,
  removeRedundantAttributes: true,
  removeEmptyAttributes: true,
  minifyCSS: true,
  minifyJS: false
});

/* HTML encoding */
const encoded = Buffer.from(html, 'utf8').toString('base64');

const packedHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${shellHead || '<title>Barra\'s</title>'}
</head>
<body>
<script>
const binary = atob("${encoded}");
const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
document.open();
document.write(new TextDecoder().decode(bytes));
document.close();
</script>
</body>
</html>`;

await writeFile(path.join(OUT, 'index.html'), packedHtml);

/* 5) everything else as is (images, favicon, _headers ...) */
for (const r of files) {
  if (r === 'index.html' || /^assets\/(js|css)\/.+\.(js|css)$/.test(r)) continue;
  await mkdir(path.dirname(path.join(OUT, r)), { recursive: true });
  await cp(path.join(ROOT, r), path.join(OUT, r));
}

for (const [from, n] of swaps) if (!n) console.warn(`note: nothing in your code refers to ${from} by name, so it is in dist but never loaded.`);
console.log(`dist ready: ${mName}${sName ? ', ' + sName : ''} + ${lazy.size} on-demand js file(s). ${[...swaps.values()].reduce((a, b) => a + b, 0)} loadJs paths rewritten. No sourcemaps.`);