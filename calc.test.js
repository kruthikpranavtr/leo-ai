import test from 'node:test';
import assert from 'node:assert/strict';
import './public/calc.js';

const { evaluate } = globalThis.LeoCalc;

test('arithmetic', () => {
  assert.equal(evaluate('25 * 4 + 100'), 200);
  assert.equal(evaluate('sqrt(16) + 2^3'), 12);
  assert.equal(evaluate('20% of 50'), 10);
  assert.equal(evaluate('-2 ** 2'), -4);
  assert.equal(evaluate('2 * (3 + 4) % 5'), 4);
});

test('code is never run', () => {
  for (const bad of ['Math.abs.constructor(1)', 'constructor', 'process.exit()', '1/0', '2 +']) {
    assert.throws(() => evaluate(bad), bad);
  }
});
