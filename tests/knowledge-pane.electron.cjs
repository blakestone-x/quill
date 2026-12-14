// From the repo root: npm run build && node tests/knowledge-pane.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];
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

  const menu = () => get('[title^="Knowledge base"]');
  async function choose(label) {
    menu().click();
    const option = () => all('button').find(el => el.innerText.startsWith(label));
    await waitFor(option);
    option().click();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  await waitFor(() => menu() && editors().length === 1);
  type(get('[data-quill-title-for]'), 'Left');
  type(editors()[0], 'Left only');
  get('[title^="Vertical split"]').click();
  await waitFor(() => editors().length === 2);
  activate(all('[title^="New tab"]')[1]);
  await waitFor(() => !all('[data-quill-title-for]')[1].value);
  const right = all('[data-quill-title-for]')[1];
  type(right, 'Right');
  activate(editors()[1]);
  type(editors()[1], 'Right only');

  const pushes = [];
  const unlinks = [];
  window.quill.knowledgeBasePush = window.quill.knowledgeBasePushLive = async payload => {
    pushes.push([payload.kind, payload.title, payload.body.includes('Right only'),
      payload.body.includes('Left only')]);
    return { ok: true };
  };
  window.quill.knowledgeBaseUnlinkLive = async id => {
    unlinks.push(id === right.dataset.quillTitleFor);
    return { ok: true };
  };
  await choose('Push as session');
  await choose('Push as template');
  await choose('Live as template');
  await waitFor(() => pushes.length === 3);
  activate(editors()[0]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const leftTitle = menu().title;
  await choose('Push as template');
  activate(editors()[1]);
  await new Promise(resolve => setTimeout(resolve, 0));
  const rightTitle = menu().title;
  await choose('Off');
  return { pushes, unlinks, leftTitle, rightTitle, offTitle: menu().title };
}

// Enable the menu on the in-memory stub before the renderer checks availability.
function enableMenu() {
  Object.defineProperty(window, 'quill', {
    configurable: true,
    set(stub) {
      stub.knowledgeBaseAvailable = async () => true;
      Object.defineProperty(window, 'quill', { value: stub });
    }
  });
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    pushes: [
      ['session_log', 'Right', true, false],
      ['template', 'Right', true, false],
      ['template', 'Right', true, false],
      ['template', 'Left', false, true]
    ],
    unlinks: [true],
    leftTitle: 'Knowledge base',
    rightTitle: 'Knowledge base: live-syncing as template',
    offTitle: 'Knowledge base'
  });
  console.log('Knowledge-base pushes, live sync, status and unlink follow pane focus.');
}, enableMenu);
