import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = process.cwd();
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });

// 1. Bundle browser UI JS into a single self-contained HTML file
const uiResult = await esbuild.build({
  entryPoints: [path.join(srcDir, 'ui.ts')],
  bundle: true,
  minify: true,
  write: false,
  format: 'esm',
  target: ['es2022'],
  platform: 'browser',
});

const bundledJs = uiResult.outputFiles[0].text;
const rawCss = fs.readFileSync(path.join(srcDir, 'ui.css'), 'utf8');
const rawHtml = fs.readFileSync(path.join(srcDir, 'ui.html'), 'utf8');

const safeJs = bundledJs.replace(/<\/script>/gi, '<\\/script>');
const finalHtml = rawHtml
  .replace('__INLINE_CSS__', () => rawCss)
  .replace('__INLINE_JS__', () => safeJs);

fs.writeFileSync(path.join(distDir, 'dashboard.html'), finalHtml, 'utf8');

// 2. Bundle MCP server + scanner into zero-dependency dist/server.mjs
await esbuild.build({
  entryPoints: [path.join(srcDir, 'server.mjs')],
  bundle: true,
  minify: false,
  outfile: path.join(distDir, 'server.mjs'),
  format: 'esm',
  target: ['node22'],
  platform: 'node',
  external: ['node:*'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});

// Remove unbundled scanner.mjs from dist if present from earlier builds
const legacyScanner = path.join(distDir, 'scanner.mjs');
if (fs.existsSync(legacyScanner)) {
  fs.unlinkSync(legacyScanner);
}

console.log('Built dist/dashboard.html:', Buffer.byteLength(finalHtml, 'utf8'), 'bytes');
console.log('Built dist/server.mjs:', fs.statSync(path.join(distDir, 'server.mjs')).size, 'bytes');
