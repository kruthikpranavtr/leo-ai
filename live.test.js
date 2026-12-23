import test from 'node:test';
import assert from 'node:assert/strict';
import { askGemini, liveRules, readSources, todayText } from './routes/live.js';

const grounded = {
  text: 'Answer',
  candidates: [{ groundingMetadata: {
    groundingChunks: [{ web: { uri: 'https://a.example/x', title: 'A' } }, { web: { uri: 'https://a.example/x', title: 'A' } }, { web: { uri: 'javascript:alert(1)', title: 'bad' } }],
    searchEntryPoint: { renderedContent: '<div>chips</div>' },
  } }],
};
const client = (fn) => ({ models: { generateContent: fn } });
const ask = (ai) => askGemini(ai, { models: ['m1', 'm2'], contents: [], system: 'S', timeZone: 'Asia/Kolkata' });

test('questions are answered with Google Search and today\'s date', async () => {
  let seen;
  const out = await ask(client(async (req) => { seen = req; return grounded; }));
  assert.deepEqual(seen.config.tools, [{ googleSearch: {} }]);
  assert.match(seen.config.systemInstruction, new RegExp(String(new Date().getFullYear())));
  assert.equal(out.live, true);
  assert.deepEqual(out.sources, [{ url: 'https://a.example/x', title: 'A' }]);
});

test('every model is tried with search before answering without it', async () => {
  const calls = [];
  const out = await ask(client(async ({ model, config }) => {
    calls.push(model + (config.tools ? '+search' : ''));
    if (config.tools) throw new Error('no search');
    return { text: 'Old answer' };
  }));
  assert.deepEqual(calls, ['m1+search', 'm2+search', 'm1']);
  assert.equal(out.live, false);
  assert.match(liveRules('Asia/Kolkata', false), /out of date/);
});

test('failures are reported, not hidden', async () => {
  await assert.rejects(ask(client(async () => { throw new Error('down'); })), /down/);
});

test('bad input is safe', () => {
  assert.deepEqual(readSources(undefined), { sources: [], searchHtml: '' });
  assert.match(todayText('Not/AZone'), /UTC/);
});
