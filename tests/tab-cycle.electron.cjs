// From the repo root: npm run build && node tests/tab-cycle.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

function fixture() {
  Object.defineProperty(window, 'quill', {
    configurable: true,
    set(stub) {
      stub.listNotes = async () => ['A', 'B', 'C'];
      stub.readNote = async id => `---\ntitle: ${id}\npinned: ${id === 'B'}\n---\nBody ${id}`;
      stub.allSettings = async () => ({
        layout: 'v',
        panes: [
          { id: 'left', noteIds: ['A'], activeNoteId: 'A' },
          { id: 'right', noteIds: ['A', 'B', 'C'], activeNoteId: 'C' }
        ]
      });
      Object.defineProperty(window, 'quill', { value: stub });
    }
  });
}

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 30));
  const all = selector => [...document.querySelectorAll(selector)];
  for (let i = 0; i < 100 && all('textarea').length !== 2; i++) await pause();
  const left = document.querySelector('[data-quill-pane=left] textarea');
  const right = () => document.querySelector('[data-quill-pane=right] textarea');
  async function cycle(options = {}) {
    const event = new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, ctrlKey: true, key: 'Tab', ...options
    });
    document.activeElement.dispatchEvent(event);
    await pause();
    return [event.defaultPrevented, right().value.trim()];
  }
  left.focus();
  const single = await cycle();
  right().focus();
  const steps = [
    await cycle(), await cycle({ repeat: true }), await cycle(),
    await cycle({ shiftKey: true }), await cycle({ shiftKey: true })
  ];
  const ignored = [];
  for (const options of [{ ctrlKey: false }, { altKey: true }, { isComposing: true }]) {
    ignored.push(await cycle(options));
  }
  const retained = document.activeElement === right();
  all('button[data-tab-id]').at(-1).focus();
  const fromTab = await cycle();
  return { single, steps, ignored, retained, fromTab,
    focused: document.activeElement.dataset.tabId, left: left.value.trim() };
}

run(__filename, exercise, result => {
  assert.deepEqual(result, {
    single: [false, 'Body C'],
    steps: ['B', 'B', 'A', 'B', 'C'].map(id => [true, 'Body ' + id]),
    ignored: Array(3).fill([false, 'Body C']),
    retained: true, fromTab: [true, 'Body B'], focused: 'B', left: 'Body A'
  });
}, fixture);
