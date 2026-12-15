// From the repo root: npm run build && node tests/agent-search.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

function fixture() {
  const content = ['First needle', 'line\n'.repeat(90), 'Second NEEDLE', 'tail\n'.repeat(90)].join('\n');
  const windowsFile = text => text.replaceAll('\n', '\r\n');
  window.quill = {
    listNotes: async () => ['one', 'two'],
    readNote: async id => windowsFile('---\ntitle: ' + id + '\n---\nBody\nline two'),
    readAgentLog: async id => id === 'two'
      ? windowsFile('## 2026-01-01 — user\nQuestion\n## 2026-01-01 — agent\n' + content)
      : null,
    allSettings: async () => ({}),
    getStore: async key => key === 'apiKey' ? 'offline-fixture' : undefined,
    setStore: async () => {},
    isAlwaysOnTop: async () => false,
    knowledgeBaseAvailable: async () => false,
    onUpdaterStatus: () => () => undefined,
    checkForUpdate: async () => ({ ok: false })
  };
}

async function exercise() {
  const get = selector => document.querySelector(selector);
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(selector) {
    for (let i = 0; i < 100; i++) {
      if (get(selector)) return get(selector);
      await delay(20);
    }
    throw new Error('Missing ' + selector);
  }
  await waitFor('textarea');
  const results = [];
  for (const index of [0, 1, 1]) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
    const search = await waitFor('[role=combobox]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'needle');
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor('#search-hit-1');
    get('#search-hit-' + index).click();
    const panel = await waitFor('.overflow-y-auto.selectable');
    await delay(1000); // Include smooth scrolling to the newest reply, if any.
    const mark = panel.querySelector('mark');
    const bounds = panel.getBoundingClientRect();
    const hit = mark?.getBoundingClientRect();
    results.push({
      body: get('textarea').value,
      title: get('[data-quill-title-for]').value,
      text: mark?.textContent ?? null,
      visible: !!hit && hit.top >= bounds.top && hit.bottom <= bounds.bottom
    });
    panel.scrollTop = panel.scrollHeight;
  }
  for (let i = 0; i < 2; i++) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    await delay(100);
  }
  const reopened = await waitFor('.overflow-y-auto.selectable');
  if (reopened.querySelector('mark')) throw new Error('Stale search on normal reopen');
  return results;
}

run(__filename, exercise, results => {
  assert.deepEqual(results, ['needle', 'NEEDLE', 'NEEDLE'].map(text => ({ body: 'Body\nline two', title: 'two', text, visible: true })));
  console.log('Agent search reveals the exact occurrence across notes and repeated jumps.');
}, fixture);
