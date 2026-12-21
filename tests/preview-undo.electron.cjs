// Real Chromium edit commands, running the built Quill editor with synthetic notes.
const assert = require('node:assert/strict');
const run = require('./renderer-smoke.cjs');

function fixture() {
  Object.defineProperty(window, 'quill', {
    configurable: true,
    set(stub) {
      stub.listNotes = async () => ['A', 'B'];
      stub.readNote = async id => `---\ntitle: Note ${id}\n---\n${id === 'A' ? 'Body of A' : 'Body of A reversible edit split edit'}`;
      stub.allSettings = async () => ({
        panes: [{ id: 'main', noteIds: ['A', 'B'], activeNoteId: 'A', mode: 'edit' }]
      });
      Object.defineProperty(window, 'quill', { value: stub });
    }
  });
}

async function exercise() {
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  const panes = () => [...document.querySelectorAll('[data-quill-pane]')];
  const body = (pane = panes()[0]) => pane?.querySelector('textarea');
  const insert = (field, text) => {
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    if (!document.execCommand('insertText', false, text)) throw new Error('Native insert failed');
  };
  async function roundTrip(pane, text, rounds) {
    const before = body(pane);
    const original = before.value;
    insert(before, text);
    const expected = original + text;
    const focus = [];
    for (let n = 0; n < rounds; n++) {
      pane.querySelector('[title="Preview (markdown)"]').click();
      const reading = () => pane.querySelector('[aria-label="Markdown preview"]');
      await waitFor(() => reading()?.textContent.includes(text));
      const previewFocused = document.activeElement === reading();
      body(pane)?.focus();
      const hiddenNotFocusable = document.activeElement === reading();
      pane.querySelector('[title="Edit"]').click();
      await waitFor(() => !reading());
      focus.push([previewFocused, hiddenNotFocusable, document.activeElement === body(pane)]);
    }
    const sameControl = before === body(pane);
    const undone = document.execCommand('undo');
    const afterUndo = body(pane).value;
    const redone = document.execCommand('redo');
    const afterRedo = body(pane).value;
    if (!sameControl || !undone || afterUndo !== original || !redone || afterRedo !== expected) {
      throw new Error(JSON.stringify({ sameControl, undone, afterUndo, redone, afterRedo }));
    }
    return focus;
  }

  await waitFor(() => body()?.value === 'Body of A');
  insert(body(), ' control');
  if (!document.execCommand('undo') || body().value !== 'Body of A') {
    throw new Error('Fixture did not establish native undo before preview');
  }
  const single = await roundTrip(panes()[0], ' reversible edit', 2);

  document.querySelector('[title^="Vertical split"]').click();
  await waitFor(() => panes().length === 2 && body(panes()[1])?.value === 'Body of A reversible edit');
  const split = await roundTrip(panes()[1], ' split edit', 1);
  const mirrored = body(panes()[0]).value;

  // B's source is now exactly A's edited source. Switching tabs while
  // previewing must discard A's native stack even when the value is identical.
  const right = panes()[1];
  const aEditor = body(right);
  right.querySelector('[title="Preview (markdown)"]').click();
  await waitFor(() => right.querySelector('.markdown-body'));
  right.querySelector('button[data-tab-id="B"]').click();
  await waitFor(() => right.querySelector('[data-quill-title-for="B"]'));
  right.querySelector('[title="Edit"]').click();
  await waitFor(() => !right.querySelector('.markdown-body'));
  const bEditor = body(right);
  bEditor.focus();
  const otherUndone = document.execCommand('undo');
  return { single, split, mirrored, other: bEditor.value, ownControl: bEditor !== aEditor, otherUndone };
}

run(__filename, exercise, (result, requests) => {
  assert.deepEqual(result, {
    single: [[true, true, true], [true, true, true]],
    split: [[true, true, true]], mirrored: 'Body of A reversible edit split edit',
    other: 'Body of A reversible edit split edit', ownControl: true, otherUndone: false
  });
  assert.deepEqual(requests, []);
}, fixture);
