// From the repo root: npm run build && node tests/preview.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  const inPane = (selector, index) => document.querySelectorAll(selector)[index];
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  await waitFor(() => get('textarea:not([aria-hidden])'));
  const source = '# Start\n\n' + 'A paragraph.\n\n'.repeat(120) + 'Last paragraph.';
  function edit(editor, value) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, value);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  edit(get('textarea:not([aria-hidden])'), source);

  const checks = [];
  for (const layout of ['single', 'split']) {
    if (layout === 'split') {
      get('[title^="Horizontal split"]').click();
      await waitFor(() => document.querySelectorAll('textarea:not([aria-hidden])').length === 2);
    }
    const paneIndex = layout === 'single' ? 0 : 1;
    const before = inPane('textarea:not([aria-hidden])', paneIndex);
    const start = source.indexOf('paragraph', layout === 'single' ? 660 : 940);
    before.focus();
    before.setSelectionRange(start, start + 9, 'backward');
    before.scrollTop = layout === 'single' ? 1810 : 2710;
    const top = before.scrollTop;
    const previewButton = inPane('[title="Preview (markdown)"]', paneIndex);
    previewButton.focus();
    previewButton.click();
    await waitFor(() => get('.markdown-body'));
    const article = get('.markdown-body');
    const preview = article.parentElement;
    if (document.activeElement !== preview) {
      throw new Error(`Entering preview left keyboard focus off the reading pane (${layout})`);
    }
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
    const after = inPane('textarea:not([aria-hidden])', paneIndex);
    if (after.value !== source) throw new Error('Preview changed the Markdown source');
    checks.at(-1).restored = {
      selection: after.selectionStart === start && after.selectionEnd === start + 9 &&
        after.selectionDirection === 'backward',
      scroll: top > 0 && after.scrollTop === top,
      focus: document.activeElement === after
    };
  }
  // Both panes now show the same note. Old offsets must not select
  // unrelated text after the other editor changes the source.
  const firstEditor = get('textarea:not([aria-hidden])');
  firstEditor.focus();
  firstEditor.setSelectionRange(source.length, source.length);
  if (!document.execCommand('insertText', false, ' Native edit.')) {
    throw new Error('Fixture did not establish a native undo before the other-pane edit');
  }
  get('[title="Preview (markdown)"]').click();
  await waitFor(() => get('.markdown-body'));
  const changed = 'Revised elsewhere.\n' + source + ' Native edit.';
  edit(get('textarea:not([aria-hidden])'), changed);
  await waitFor(() => get('.markdown-body').innerText.includes('Revised elsewhere'));
  get('[title="Edit"]').click();
  await waitFor(() => !get('.markdown-body'));
  const updated = get('textarea:not([aria-hidden])');
  if (updated.value !== changed || updated.selectionStart !== updated.selectionEnd) {
    throw new Error('Stale editor state restored over a change from the other pane');
  }
  updated.focus();
  document.execCommand('undo');
  if (updated.value !== changed) throw new Error('Native undo reverted an edit from the other pane');
  return checks;
}

run(__filename, exercise, (checks) => {
  console.log(checks);
  for (const { layout, scroll, visible, focused, restored } of checks) {
    assert.ok(scroll > 0 && visible, `Last paragraph unreachable in ${layout} layout`);
    assert.deepEqual(restored, { selection: true, scroll: true, focus: true });
    assert.ok(focused, `Preview cannot receive keyboard focus in ${layout} layout`);
  }
});
