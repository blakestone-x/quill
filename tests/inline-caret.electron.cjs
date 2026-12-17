// From the repo root: npm run build && node tests/inline-caret.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  const editor = document.querySelector('textarea');
  const title = document.querySelector('[data-quill-title-for]');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function press(key, ctrlKey = false) {
    const event = new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true });
    editor.dispatchEvent(event);
    if (!event.defaultPrevented) throw new Error('Not handled: ' + key);
    await Promise.resolve(); // React can commit, but no paint yet.
  }

  async function type(prefix, key, undo = false) {
    editor.focus();
    editor.select();
    document.execCommand('insertText', false, prefix + ' suffix');
    editor.setSelectionRange(prefix.length, prefix.length);
    await press(key);
    if (undo) await press('z', true);
    // Another input and a focus change can both arrive before the next paint.
    document.execCommand('insertText', false, 'X');
    title.focus();
    await frame();
    return [editor.value, document.activeElement === title];
  }

  return [
    await type('4+5', '='),
    await type('teh', ' '),
    await type('goin', 'Enter'),
    await type('goin', ' ', true)
  ];
}

run(__filename, exercise, result => {
  console.log(result);
  assert.deepEqual(result, [
    ['4+5= 9X suffix', true],
    ['the X suffix', true],
    ['going\nX suffix', true],
    ['goinX  suffix', true]
  ]);
});
