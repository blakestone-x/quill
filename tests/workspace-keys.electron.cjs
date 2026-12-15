// From the repo root: npm run build && node tests/workspace-keys.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 30));
  const tabs = () => document.querySelectorAll('button[draggable=true]').length;
  const panes = () => document.querySelectorAll('[data-quill-title-for]').length;
  async function key(key, options = {}) {
    const event = new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, ctrlKey: true, key, ...options
    });
    document.activeElement.dispatchEvent(event);
    await pause();
    return event.defaultPrevented;
  }
  for (let i = 0; i < 100 && !document.querySelector('textarea'); i++) await pause();
  await pause(); // Allow the workspace key listener to mount.
  document.querySelector('textarea').focus();
  await key('n');
  const first = tabs();
  const repeats = [await key('n', { repeat: true }), await key('n', { repeat: true })];
  const held = tabs();
  await key('N', { ctrlKey: false, metaKey: true });
  const next = tabs();
  // Ctrl+Alt can represent AltGr when typing a literal backslash.
  const intercepted = await key('\\', { altKey: true });
  const typed = panes();
  await key('\\');
  const split = panes();
  const consumed = await key('\\', { repeat: true });
  const editing = await key('z', { repeat: true });
  return { first, repeats, held, next, intercepted, typed, split, consumed, final: panes(), editing };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    first: 2, repeats: [true, true], held: 2, next: 3,
    intercepted: false, typed: 1, split: 2, consumed: true, final: 2, editing: false
  });
});
