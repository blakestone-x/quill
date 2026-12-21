// From the repo root: npm run build && node tests/preview-tab-scroll.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

function fixture() {
  Object.defineProperty(window, 'quill', {
    configurable: true,
    set(stub) {
      stub.listNotes = async () => ['A', 'B'];
      stub.readNote = async id => `---\ntitle: Note ${id}\n---\n# Heading ${id}\n\n` +
        ('A long paragraph.\n\n').repeat(160);
      stub.allSettings = async () => ({
        layout: 'grid',
        panes: [
          { id: 'left', noteIds: ['A'], activeNoteId: 'A', mode: 'preview' },
          { id: 'right', noteIds: ['A', 'B'], activeNoteId: 'A', mode: 'preview' },
          { id: 'edit-b', noteIds: ['B'], activeNoteId: 'B', mode: 'edit' },
          { id: 'edit-a', noteIds: ['A'], activeNoteId: 'A', mode: 'edit' }
        ]
      });
      Object.defineProperty(window, 'quill', { value: stub });
    }
  });
}

async function exercise() {
  const all = selector => [...document.querySelectorAll(selector)];
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }

  const previews = () => all('[aria-label="Markdown preview"]');
  await waitFor(() => previews().length === 2 && all('textarea:not([aria-hidden])').length === 2);
  const [left, right] = previews();
  if (previews().includes(document.activeElement)) {
    throw new Error('Restoring a preview must not move keyboard focus into it');
  }
  left.scrollTop = 300;
  right.scrollTop = 1800;
  if (left.scrollTop !== 300 || right.scrollTop !== 1800) throw new Error('Fixture must scroll');

  right.focus({ preventScroll: true });
  const next = new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key: 'Tab', ctrlKey: true
  });
  right.dispatchEvent(next);
  await waitFor(() => previews()[1].querySelector('h1').textContent === 'Heading B');
  const switched = { handled: next.defaultPrevented, scroll: previews()[1].scrollTop,
    focus: document.activeElement === previews()[1], other: left.scrollTop };

  previews()[1].scrollTop = 900;
  const editor = all('textarea:not([aria-hidden])')[0];
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
    editor, editor.value + '\n\nUpdated in another pane.'
  );
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => previews()[1].textContent.includes('Updated in another pane.'));
  const liveUpdate = { scroll: previews()[1].scrollTop, other: left.scrollTop };

  const tab = all('button[data-tab-id="A"]')[1];
  tab.focus();
  tab.click();
  await waitFor(() => previews()[1].querySelector('h1').textContent === 'Heading A');
  const clicked = { scroll: previews()[1].scrollTop, focus: document.activeElement === tab,
    other: left.scrollTop };
  return { switched, liveUpdate, clicked };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    switched: { handled: true, scroll: 0, focus: true, other: 300 },
    liveUpdate: { scroll: 900, other: 300 },
    clicked: { scroll: 0, focus: true, other: 300 }
  });
}, fixture);
