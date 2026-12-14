// From the repo root: npm run build && node tests/search-shortcuts.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = selector => document.querySelector(selector);
  const pause = () => new Promise(resolve => setTimeout(resolve, 25));
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await pause();
    }
    throw new Error('Timed out: ' + predicate);
  }
  async function shortcut(target, key, modifier = 'ctrlKey') {
    const event = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    await pause();
    return event.defaultPrevented;
  }
  const tabs = () => document.querySelectorAll('button[draggable=true]').length;
  await waitFor(() => get('textarea'));
  const editor = get('textarea');
  editor.focus();
  editor.setSelectionRange(3, 8);
  await shortcut(editor, 'f');
  await waitFor(() => get('[role=combobox]'));
  const search = get('[role=combobox]');
  await shortcut(search, 'n');
  await shortcut(search, 'g', 'metaKey');
  await shortcut(search, 'k');
  const closeBlocked = await shortcut(search, 'w');
  const editingBlocked = await shortcut(search, 'a');
  const during = {
    tabs: tabs(), panes: document.querySelectorAll('[data-quill-title-for]').length,
    agent: !!get('input[type=password]'), closeBlocked, editingBlocked
  };
  get('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
  await waitFor(() => !get('dialog'));
  const restored = document.activeElement === editor && editor.selectionStart === 3 && editor.selectionEnd === 8;
  await shortcut(document.activeElement, 'n');
  return { during, restored, after: tabs() };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    during: { tabs: 1, panes: 1, agent: false, closeBlocked: true, editingBlocked: false },
    restored: true, after: 2
  });
  console.log('Search keeps workspace shortcuts out of the background and restores editor shortcuts on close.');
});
