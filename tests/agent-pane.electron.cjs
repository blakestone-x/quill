// From the repo root: npm run build && node tests/agent-pane.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
  const prompt = () => get('[placeholder^="Ask about"]');
  const editors = () => all('[placeholder^="Start typing"]');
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
  function activate(field) {
    field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    field.focus();
    field.click();
  }

  // The key only exposes the local composer. Never submit a question.
  await window.quill.setStore('apiKey', 'offline-fixture');
  await waitFor(() => editors().length === 1);
  type(get('[data-quill-title-for]'), 'Left');
  get('[title^="Vertical split"]').click();
  await waitFor(() => editors().length === 2);
  activate(all('[title^="New tab"]')[1]);
  await waitFor(() => !all('[data-quill-title-for]')[1].value);
  type(all('[data-quill-title-for]')[1], 'Right');
  activate(editors()[1]);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  await waitFor(prompt);

  const snapshots = [];
  async function record() {
    await new Promise(resolve => setTimeout(resolve, 0));
    snapshots.push([document.body.innerText.match(/Note: ([^\n]+)/)?.[1], prompt().value]);
  }
  await record();
  type(prompt(), 'right draft');
  activate(editors()[0]);
  await record();
  type(prompt(), 'left draft');
  activate(editors()[1]);
  await record();
  for (const title of ['Left', 'Right']) {
    activate(all('button[draggable=true]').filter(el => el.innerText.includes(title)).at(-1));
    await record();
  }
  return snapshots;
}

run(__filename, exercise, (snapshots) => {
  assert.deepEqual(snapshots, [
    ['Right', ''], ['Left', ''], ['Right', 'right draft'],
    ['Left', 'left draft'], ['Right', 'right draft']
  ]);
  console.log('Agent context and drafts follow the selected note across panes and tabs.');
});
