// Builds the page without a server into site/: node local/build-site.js
import fs from 'node:fs';
import { build } from 'esbuild';

fs.rmSync('site', { recursive: true, force: true });
fs.cpSync('public', 'site', { recursive: true });
await build({ entryPoints: ['local/local.js'], bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022', outfile: 'site/local.js' });
const html = fs.readFileSync('site/index.html', 'utf8');
const changed = html.replace('<script src="app.js"></script>', '<script src="local.js"></script>\n  <script src="app.js"></script>');
if (changed === html) throw new Error('index.html no longer loads app.js as expected');
fs.writeFileSync('site/index.html', changed);
fs.writeFileSync('site/.nojekyll', '');
