// From the repo root: npm run build && node tests/grouped-calculator.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 30));
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  const body = document.querySelector('textarea');
  body.focus();
  document.execCommand('selectAll');
  document.execCommand('insertText', false, 'Budget: 1,200+50 remaining');
  await pause();
  const cursor = body.value.indexOf(' remaining');
  body.setSelectionRange(cursor, cursor);
  body.dispatchEvent(new KeyboardEvent('keydown', { key: '=', bubbles: true, cancelable: true }));
  await pause();
  return body.value;
}

run(__filename, exercise, value => assert.equal(value, 'Budget: 1,200+50= 1250 remaining'));
