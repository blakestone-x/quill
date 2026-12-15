// From the repo root: npm run build && node tests/tab-action.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const tabs = () => [...document.querySelectorAll('button[draggable=true]')];
  const close = tab => tab.querySelector('[role=button]');
  const actions = () => tabs().map(tab => {
    const button = close(tab);
    return [button.title, button.getAttribute('aria-label')];
  });
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  async function openMenu(tab) {
    tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const item = () => [...document.querySelectorAll('button')].find(
      button => ['Close tab', 'Delete note'].includes(button.innerText));
    await waitFor(item);
    return item();
  }

  await waitFor(() => tabs().length === 1);
  const single = actions();
  document.querySelector('[title^="Vertical split"]').click();
  await waitFor(() => tabs().length === 2);
  document.querySelector('[title^="New tab"]').click();
  await waitFor(() => tabs().length === 3);
  const mixed = actions();
  // The first tab is inactive but still open on the right.
  const sharedMenu = await openMenu(tabs()[0]);
  const shared = sharedMenu.innerText;
  sharedMenu.click();
  await waitFor(() => tabs().length === 2);
  const remaining = actions();
  const last = (await openMenu(tabs()[1])).innerText;
  return { single, mixed, shared, remaining, last };
}

run(__filename, exercise, result => {
  const remove = ['Delete note', 'Delete note'];
  const close = ['Close tab', 'Close tab'];
  assert.deepEqual(result, {
    single: [remove], mixed: [close, remove, close], shared: 'Close tab',
    remaining: [remove, remove], last: 'Delete note'
  });
  console.log('Tab buttons and menus distinguish closing a shared tab from deleting the last copy.');
});
