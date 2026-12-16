// From the repo root: npm run build && node tests/grouped-calculator.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 30));
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  const body = document.querySelector('textarea');
  body.focus();
  const results = [];
  for (const text of [
    'Budget: 1,200+50 remaining',
    'Cost: 1,200×3÷2−50 remaining',
    'Total: 300,000+0.03 remaining'
  ]) {
    document.execCommand('selectAll');
    document.execCommand('insertText', false, text);
    await pause();
    const cursor = body.value.indexOf(' remaining');
    body.setSelectionRange(cursor, cursor);
    body.dispatchEvent(new KeyboardEvent('keydown', { key: '=', bubbles: true, cancelable: true }));
    await pause();
    results.push(body.value);
  }
  return results;
}

run(__filename, exercise, value => assert.deepEqual(value, [
  'Budget: 1,200+50= 1250 remaining',
  'Cost: 1,200×3÷2−50= 1750 remaining',
  'Total: 300,000+0.03= 300000.03 remaining'
]));
