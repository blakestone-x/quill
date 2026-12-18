// From the repo root: npm run build && node tests/create-focus.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

function fixture() {
  window.noteWrites = [];
  Object.defineProperty(window, 'quill', {
    configurable: true,
    set(stub) {
      stub.listNotes = async () => ['left-note'];
      stub.readNote = async () => '---\ntitle: Left note\n---\nKeep this note unchanged.';
      stub.allSettings = async () => ({
        layout: 'v',
        panes: [
          { id: 'left', noteIds: ['left-note'], activeNoteId: 'left-note' },
          { id: 'right', noteIds: [], activeNoteId: null }
        ]
      });
      stub.writeNote = async (id, markdown) => { window.noteWrites.push({ id, markdown }); return true; };
      Object.defineProperty(window, 'quill', { value: stub });
    }
  });
}

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 30));
  const titles = () => [...document.querySelectorAll('[data-quill-title-for]')];
  const adds = () => [...document.querySelectorAll('[title="New tab (Ctrl+N)"]')];
  async function waitFor(condition, stage) {
    for (let i = 0; i < 100 && !condition(); i++) await pause();
    if (!condition()) throw new Error(stage + " titles=" + titles().length + " adds=" + adds().length + " HTML=" + document.body.innerText.slice(0, 320));
  }
  await waitFor(() => titles().length === 1 && adds().length === 2, "initial");
  const left = titles()[0];
  await pause();
  const rightAdd = adds()[1];
  rightAdd.focus();
  await pause();
  rightAdd.click();
  await waitFor(() => titles().length === 2, "created");
  const right = titles()[1];
  const focus = document.activeElement === right;
  if (focus) document.execCommand('insertText', false, 'New glaze note');
  await new Promise(resolve => setTimeout(resolve, 500));
  const originalNewId = right.dataset.quillTitleFor;
  const firstName = right.value;
  const shortcut = new KeyboardEvent('keydown', {
    key: 'n', ctrlKey: true, bubbles: true, cancelable: true
  });
  right.dispatchEvent(shortcut);
  await waitFor(() => titles().length === 2 &&
    titles()[1].dataset.quillTitleFor !== originalNewId, "keyboard create");
  const shortcutTitle = titles()[1];
  const shortcutFocus = document.activeElement === shortcutTitle;
  if (shortcutFocus) document.execCommand('insertText', false, 'Shortcut note');
  await new Promise(resolve => setTimeout(resolve, 500));
  const writes = window.noteWrites;
  return {
    focus, shortcutFocus, consumed: shortcut.defaultPrevented,
    left: left.value, right: firstName, shortcutTitle: shortcutTitle.value,
    wroteRight: writes.some(w => w.id === originalNewId && w.markdown.includes('New glaze note')),
    wroteShortcut: writes.some(w => w.id === shortcutTitle.dataset.quillTitleFor && w.markdown.includes('Shortcut note')),
    wroteLeft: writes.some(w => w.id === 'left-note')
  };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    focus: true, shortcutFocus: true, consumed: true,
    left: 'Left note', right: 'New glaze note', shortcutTitle: 'Shortcut note',
    wroteRight: true, wroteShortcut: true, wroteLeft: false
  });
}, fixture);
