// From the repo root: npm run build && node tests/composition.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  // The harness blocks HTTP(S); check submission via the local conversation.
  const submitted = () => document.body.innerText.split('\n').includes('YOU');
  const pause = () => new Promise(resolve => setTimeout(resolve, 20));
  async function waitFor(selector) {
    for (let i = 0; i < 100; i++) {
      const field = document.querySelector(selector);
      if (field) return field;
      await pause();
    }
    throw new Error('Missing ' + selector);
  }
  function type(field, text) {
    field.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  async function press(field, key, options = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
    field.dispatchEvent(event);
    await pause();
    return [event.defaultPrevented, field.value];
  }

  const editor = await waitFor('[placeholder^="Start typing"]');
  const composing = { isComposing: true };
  // At an IME boundary Chromium can report keyCode 229 without isComposing.
  const boundary = { keyCode: 229 };
  type(editor, 'teh');
  const boundaryTypo = await press(editor, 'Enter', boundary);
  type(editor, 'teh');
  const typo = await press(editor, 'Enter', composing);
  type(editor, '2+3');
  const math = await press(editor, '=', composing);
  // A shortcut or held key must not insert an inline result.
  for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'repeat']) {
    const [handled, value] = await press(editor, '=', { [flag]: true });
    if (handled || value !== '2+3') throw new Error(flag + ' + = changed the note: ' + value);
  }
  const boundaryMath = await press(editor, '=', boundary);
  type(editor, '2+3');
  const normalMath = await press(editor, '=');
  const [shortcutHandled] = await press(editor, 'f', { ctrlKey: true, isComposing: true });

  const [boundaryShortcut] = await press(editor, 'f', { ctrlKey: true, ...boundary });

  if (!boundaryShortcut) await press(editor, 'f', { ctrlKey: true });
  const search = await waitFor('[role=combobox]');
  type(search, '2+3');
  const [boundaryPick] = await press(search, 'Enter', boundary);
  if (search.isConnected) await press(search, 'Enter');

  await press(editor, 'k', { ctrlKey: true });
  const key = await waitFor('input[type=password]');
  type(key, 'offline-fixture');
  await press(key, 'Enter', composing);
  const stillEditingKey = key.isConnected;
  if (stillEditingKey) await press(key, 'Enter', boundary);
  const boundaryKey = key.isConnected;
  if (boundaryKey) await press(key, 'Enter');
  const prompt = await waitFor('[placeholder^="Ask about"]');
  type(prompt, '候補');
  const newline = await press(prompt, 'Enter', { shiftKey: true });
  const draft = await press(prompt, 'Enter', composing);
  const boundaryDraft = await press(prompt, 'Enter', boundary);
  const beforeSend = submitted();
  const sent = await press(prompt, 'Enter');
  return {
    boundaryShortcut, boundaryTypo, boundaryMath, boundaryPick, boundaryKey, boundaryDraft,
    typo, math, normalMath, shortcutHandled, stillEditingKey, newline, draft, beforeSend, sent, afterSend: submitted()
  };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    boundaryShortcut: false,
    boundaryTypo: [false, 'teh'],
    boundaryMath: [false, '2+3'],
    boundaryPick: false,
    boundaryKey: true,
    boundaryDraft: [false, '候補'],
    typo: [false, 'teh'],
    math: [false, '2+3'],
    normalMath: [true, '2+3= 5'],
    shortcutHandled: false,
    stillEditingKey: true,
    newline: [false, '候補'],
    draft: [false, '候補'],
    beforeSend: false,
    sent: [true, ''],
    afterSend: true
  });
  console.log('IME composition leaves text intact and waits for a separate Enter to send.');
});
