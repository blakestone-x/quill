// From the repo root: npm run build && node tests/preview.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  await waitFor(() => get('textarea'));
  const source = '# Start\n\n' + 'A paragraph.\n\n'.repeat(120) + 'Last paragraph.';
  const editor = get('textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, source);
  editor.dispatchEvent(new Event('input', { bubbles: true }));

  const checks = [];
  for (const layout of ['single', 'split']) {
    if (layout === 'split') {
      get('[title^="Horizontal split"]').click();
      await waitFor(() => document.querySelectorAll('textarea').length === 2);
    }
    get('[title="Preview (markdown)"]').click();
    await waitFor(() => get('.markdown-body'));
    const article = get('.markdown-body');
    const preview = article.parentElement;
    preview.focus({ preventScroll: true });
    preview.scrollTop = preview.scrollHeight;
    const pane = preview.parentElement.getBoundingClientRect();
    const last = article.lastElementChild.getBoundingClientRect();
    checks.push({
      layout, scroll: preview.scrollTop,
      visible: last.top >= pane.top && last.bottom <= pane.bottom && last.bottom <= innerHeight,
      focused: document.activeElement === preview
    });
    get('[title="Edit"]').click();
    await waitFor(() => !get('.markdown-body'));
    if (get('textarea').value !== source) throw new Error('Preview changed the Markdown source');
  }
  return checks;
}

run(__filename, exercise, (checks) => {
  console.log(checks);
  for (const { layout, scroll, visible, focused } of checks) {
    assert.ok(scroll > 0 && visible, `Last paragraph unreachable in ${layout} layout`);
    assert.ok(focused, `Preview cannot receive keyboard focus in ${layout} layout`);
  }
});
