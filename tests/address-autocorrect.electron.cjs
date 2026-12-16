// From the repo root: npm run build && node tests/address-autocorrect.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  const editor = document.querySelector('textarea');
  editor.focus();
  async function boundary(text, key) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, text);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    editor.setSelectionRange(text.length, text.length);
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    editor.dispatchEvent(event);
    await pause();
    // Synthetic keys don't perform native insertion. Quill should leave
    // the address untouched and let Chromium handle the boundary.
    return [event.defaultPrevented, editor.value];
  }
  return [
    await boundary('https://example.test/dont', '/'),
    await boundary('Email me@teh', '.'),
    await boundary('[link](https://example.test/?q=teh', ')'),
    await boundary('C:\\notes\\monday', '.'),
    await boundary('https://example.test/ teh', ' ')
  ];
}

run(__filename, exercise, result => {
  console.log(result);
  assert.deepEqual(result, [
    [false, 'https://example.test/dont'],
    [false, 'Email me@teh'],
    [false, '[link](https://example.test/?q=teh'],
    [false, 'C:\\notes\\monday'],
    [true, 'https://example.test/ the ']
  ]);
});
