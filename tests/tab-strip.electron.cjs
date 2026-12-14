// From the repo root: npm run build && node tests/tab-strip.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  function type(field, value) {
    const proto = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  await waitFor(() => get('textarea'));
  const strip = get('[title^="New tab"]').parentElement;
  const title = get('[data-quill-title-for]');
  const tab = () => all('button[draggable=true]').find(button => button.innerText.includes(title.value));
  function visible() {
    const rect = tab().getBoundingClientRect();
    const bounds = strip.getBoundingClientRect();
    return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
  }

  const results = [];
  for (let i = 0; i < 12; i++) {
    if (i === 0) get('[title^="New tab"]').click();
    else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true }));
    await waitFor(() => !title.value);
    type(title, 'Planning document ' + String(i).padStart(2, '0'));
    await waitFor(() => tab() && get('textarea'));
    results.push(visible());
    if (i === 0) type(get('textarea'), 'First body match');
  }
  if (strip.scrollWidth <= strip.clientWidth) throw new Error('Expected tab overflow');

  // Browsing other tabs by hand must not snap back on an ordinary body edit.
  strip.scrollLeft = 0;
  type(get('textarea'), 'destination text');
  await new Promise(resolve => setTimeout(resolve, 50));
  const manual = strip.scrollLeft;
  strip.scrollLeft = strip.scrollWidth;
  tab().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
  const pin = () => all('button').find(button => button.innerText === 'Pin tab');
  await waitFor(pin);
  pin().click();
  await waitFor(() => all('button[draggable=true]')[0] === tab());
  const pinned = visible();

  strip.scrollLeft = strip.scrollWidth;
  get('[title^="Search all notes"]').click();
  await waitFor(() => get('[role=combobox]'));
  type(get('[role=combobox]'), 'First body match');
  await waitFor(() => get('[role=option]'));
  get('[role=option]').click();
  await waitFor(() => !get('dialog') && title.value === 'Planning document 00');
  return { visible: results.filter(Boolean).length, manual, pinned, jump: visible(),
    editorFocused: document.activeElement === get('textarea') };
}

run(__filename, exercise, (result) => {
  console.log(result);
  assert.deepEqual(result, { visible: 12, manual: 0, pinned: true, jump: true, editorFocused: true });
});
