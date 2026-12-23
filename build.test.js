import test from 'node:test';
import assert from 'node:assert/strict';
import { isBuildRequest } from './routes/build.js';
import { askGemini } from './routes/live.js';
import './public/site.js';

const { readSite, readFiles, previewPage, startPage, makeZip, fileName } = globalThis.LeoSite;
const page = 'Here it is.\n\n```html index.html\n<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><script src="app.js"></script></body></html>\n```\n\n```css style.css\nh1{color:red}\n```\n\n```js app.js\nlet a = "$& </script>";\n```';

test('requests for a website are recognised in English, Tanglish and Tamil', () => {
  for (const text of ['build a website for my college', 'Oru coffee shop ku website build pannu', 'எனக்கு ஒரு வெப்சைட் பில்ட் பண்ணி கொடு', 'portfolio website venum', 'make me a tic tac toe game']) assert.ok(isBuildRequest(text), text);
  for (const text of ['Who is the chief minister of Tamil Nadu?', 'Tamil Nadu CM yaaru', 'write a python snake game', 'how do I make a website?', 'give me the score of the game']) assert.ok(!isBuildRequest(text), text);
  assert.ok(isBuildRequest('background color maathu', page));
  assert.ok(!isBuildRequest('CM yaaru', page));
});

test('the files of a website are read and put into one preview page', () => {
  const files = readSite(page);
  assert.deepEqual(files.map((f) => f.name), ['index.html', 'style.css', 'app.js']);
  const html = previewPage(files, startPage(files));
  assert.match(html, /<style>h1\{color:red\}<\/style>/);
  assert.ok(html.includes('let a = "$& <\\/script>";'));
  assert.deepEqual(readSite('```python snake.py\nprint(1)\n```'), []);
  assert.equal(readFiles('```html\n<!doctype html><p>')[0].done, false);
  assert.equal(fileName('html', '../../etc/index.html'), 'etc/index.html');
  assert.equal(new DataView(makeZip(files).buffer).getUint32(0, true), 0x04034b50);
});

test('an answer that reaches the length limit is continued', async () => {
  const answers = [{ text: '```html index.html\n<!doctype html><p>on', candidates: [{ finishReason: 'MAX_TOKENS' }] }, { text: '```html\ne</p>\n```', candidates: [{ finishReason: 'STOP' }] }];
  const seen = [];
  const ai = { models: { generateContent: async (request) => { seen.push(request); return answers.shift(); } } };
  const out = await askGemini(ai, { models: ['m'], contents: [{ role: 'user', parts: [{ text: 'x' }] }], system: 'S', search: false });
  assert.equal(out.reply, '```html index.html\n<!doctype html><p>one</p>\n```');
  assert.equal(seen[0].config.tools, undefined);
  assert.equal(seen[1].contents.length, 3);
});
