// From the repo root: npm run build && node tests/collapse.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const all = selector => [...document.querySelectorAll(selector)];
  const titles = () => all('[data-quill-title-for]');
  const tabs = () => all('button[draggable=true]');
  const split = () => document.querySelector('[title^="Vertical split"]').click();
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }

  await waitFor(() => titles().length === 1);
  const original = titles()[0].dataset.quillTitleFor;
  split();
  await waitFor(() => titles().length === 2);
  all('[title^="New tab"]')[1].click();
  await waitFor(() => titles()[1].dataset.quillTitleFor !== original);
  titles()[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  titles()[1].focus();
  await new Promise(resolve => setTimeout(resolve, 30));
  const unique = titles()[1].dataset.quillTitleFor;
  split();
  await waitFor(() => titles().length === 1);
  const right = [titles()[0].dataset.quillTitleFor === unique, tabs().length];

  // All four panes share both tabs. Pick the original in the last pane only.
  tabs()[1].click();
  await waitFor(() => titles()[0].dataset.quillTitleFor === unique);
  document.querySelector('[title^="2x2 grid"]').click();
  await waitFor(() => titles().length === 4);
  tabs()[6].click();
  await waitFor(() => titles()[3].dataset.quillTitleFor === original);
  const preview = all('[title="Preview (markdown)"]')[3];
  preview.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  preview.focus();
  preview.click();
  await waitFor(() => document.querySelector('.markdown-body'));
  await new Promise(resolve => setTimeout(resolve, 30));
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ctrlKey: true, key: 'g' }));
  await waitFor(() => titles().length === 1);
  return { right, grid: [titles()[0].dataset.quillTitleFor === original,
    tabs().length, Boolean(document.querySelector('.markdown-body'))] };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, { right: [true, 2], grid: [true, 2, true] });
});
