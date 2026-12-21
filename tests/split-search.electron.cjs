// npm run build && node tests/split-search.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const bodies = () => all('textarea:not([aria-hidden])');
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }

  async function jumpFrom(right, query = "Welcome to Quill") {
    right.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    right.focus();
    await new Promise(resolve => setTimeout(resolve, 0));
    get('[title^="Search all notes"]').click();
    await waitFor(() => get('[role=combobox]'));
    const search = get('[role=combobox]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, query);
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => get('[role=option]'));
    get('[role=option]').click();
    await waitFor(() => !get('[role=combobox]'));
    return document.activeElement;
  }

  await waitFor(() => bodies().length === 1);
  get('[title^="Vertical split"]').click();
  await waitFor(() => bodies().length === 2);
  const [left, right] = bodies();
  left.setSelectionRange(3, 7);
  right.setSelectionRange(4, 8);
  const firstFocus = (await jumpFrom(right)) === right;
  const shared = [firstFocus, left.selectionStart, left.selectionEnd, right.selectionStart, right.selectionEnd];

  all('[title="Preview (markdown)"]')[0].click();
  await waitFor(() => get('.markdown-body') && bodies().length === 1);
  const remaining = bodies()[0];
  const secondFocus = (await jumpFrom(remaining)) === remaining;
  const previewPreserved = !!get('.markdown-body');

  const oldId = all('[data-quill-title-for]')[1].dataset.quillTitleFor;
  all('[title^="New tab"]')[1].click();
  await waitFor(() => all('[data-quill-title-for]')[1].dataset.quillTitleFor !== oldId);
  const reselect = all('button[data-tab-id]').findLast(tab => tab.dataset.tabId === oldId);
  reselect.focus();
  reselect.click();
  await waitFor(() => all('[data-quill-title-for]')[1].dataset.quillTitleFor === oldId);
  const retainedTabFocus = document.activeElement === reselect;

  await jumpFrom(bodies()[0]);
  const split = get('[title^="Vertical split"]');
  split.focus();
  split.click();
  await waitFor(() => all('[data-quill-title-for]').length === 1);
  const retainedButtonFocus = document.activeElement === split;

  return { shared, previewPreserved, secondFocus, retainedTabFocus, retainedButtonFocus };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, { shared: [true, 3, 7, 0, 0], previewPreserved: true, secondFocus: true,
    retainedTabFocus: true, retainedButtonFocus: true });
});
