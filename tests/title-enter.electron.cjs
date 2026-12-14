// From the repo root: npm run build && node tests/title-enter.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const titles = () => document.querySelectorAll('[data-quill-title-for]');
  const editors = () => document.querySelectorAll('textarea');
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  function enter(title, options = {}) {
    title.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true, ...options
    });
    title.dispatchEvent(event);
    return event.defaultPrevented;
  }

  await waitFor(() => editors().length === 1);
  const title = titles()[0];
  const body = editors()[0];
  const original = body.value;
  body.focus();
  body.setSelectionRange(3, 3);
  for (const flag of ['isComposing', 'repeat', 'shiftKey', 'metaKey', 'ctrlKey', 'altKey']) {
    if (enter(title, { [flag]: true }) || document.activeElement !== title) {
      throw new Error('Unexpected Enter handling with ' + flag);
    }
  }
  const resumed = enter(title) && document.activeElement === body &&
    body.selectionStart === 3 && body.selectionEnd === 3 && body.value === original;
  document.querySelector('[title^="Horizontal split"]').click();
  await waitFor(() => editors().length === 2);
  const samePane = enter(titles()[1]) && document.activeElement === editors()[1];
  document.querySelector('[title="Preview (markdown)"]').click();
  await waitFor(() => document.querySelector('.markdown-body'));
  const preview = !enter(titles()[0]) && document.activeElement === titles()[0];
  return { resumed, samePane, preview };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, { resumed: true, samePane: true, preview: true });
});
