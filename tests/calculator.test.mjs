import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
});
const { findExpressionBeforeCursor, tryEvaluate } = await vite.ssrLoadModule('/src/lib/calculator.ts');
await vite.close();

function inline(text) {
  const match = findExpressionBeforeCursor(text, text.length);
  return match && tryEvaluate(match.expr);
}

test('chains Quill’s own scientific-notation results without dropping the mantissa', () => {
  const first = inline('1/10000000');
  assert.equal(first, '1e-7');
  assert.equal(inline(`1/10000000= ${first}*2`), '2e-7');
  assert.equal(inline('Rate: 1.5e-8*2'), '3e-8');
  assert.equal(inline('2E+3+1'), '2001');
  assert.equal(inline('2e3+1'), '2001');
  assert.equal(inline('2E3+1'), '2001');
  assert.equal(inline('2E-3*2'), '0.004');
  assert.equal(inline('1e-7+3e-9'), '1.03e-7');
});

test('small results retain significant digits instead of rounding to zero', () => {
  assert.equal(inline('1/100000000000'), '1e-11');
  assert.equal(inline('-1/100000000000'), '-1e-11');
  assert.equal(inline('0.1+0.2'), '0.3');
  assert.equal(inline('1/3'), '0.3333333333');
});

test('a signed exponent alone is not an operation, and prose stays outside the calculation', () => {
  for (const literal of ['1e-7', '2E+3', '-1.5e-8', '1e3', '2E3', '1/0']) assert.equal(inline(literal), null);
  assert.equal(inline('price 2+3'), '5');
  assert.equal(inline('3+4\n5+6'), '11');
});

test('malformed exponents and standalone e do not become arithmetic', () => {
  for (const text of ['1e--7*2', '2E+-3+1', '2ee-3*4', '1e2e-3+4', '1e2.4*5', '1e+*2', '2*e+3']) {
    assert.equal(inline(text), null, text);
  }
});

test('calculates whole comma-grouped amounts rather than the suffix after the last comma', () => {
  assert.equal(inline('Budget: 1,200+50'), '1250');
  assert.equal(inline('1,000,000-(2,500.50*2)'), '994999');
  assert.equal(inline('Rate 1,200e-2+1'), '13');
  assert.equal(inline('Price, 2+3'), '5');
  assert.equal(inline('Line 1, 2+3'), '5');
  for (const text of ['1,20+50', '1,,000+1', '1.2,000+3', '2e1,000+1', '1234,567+1']) {
    assert.equal(inline(text), null, text);
  }
});

test('pasted math symbols keep the whole expression, including signs and precedence', () => {
  assert.equal(inline('Cost: 10×6+2'), '62');
  assert.equal(inline('36÷3−2×4'), '4');
  assert.equal(inline('−1,200+50'), '-1150');
  assert.equal(inline('2e−3×5'), '0.01');
  assert.equal(inline('1e−7'), null);
  assert.equal(inline('1÷0'), null);
  assert.equal(inline('−12'), null);
  assert.equal(inline('1,20×3+1'), null);
});

test('rounding does not introduce extra digits into large decimal totals', () => {
  assert.equal(inline('300,000+0.03'), '300000.03');
  assert.equal(inline('−300,000−0.03'), '-300000.03');
  assert.equal(inline('250,000,000+0.01'), '250000000.01');
});
