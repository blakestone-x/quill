// From the repo root: npm run build && node tests/tab-drop.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  const pause = () => new Promise(resolve => setTimeout(resolve, 40));
  const tabs = () => [...document.querySelectorAll('button[draggable=true]')];
  for (let i = 0; i < 100 && !tabs().length; i++) await pause();
  for (let i = 0; i < 2; i++) {
    document.querySelector('[title^="New tab"]').click();
    await pause();
  }
  let original = tabs();
  async function move(source, target, side) {
    const dataTransfer = new DataTransfer();
    const { left, width } = target.getBoundingClientRect();
    const clientX = left + width * (side === 'before' ? 0.25 : 0.75);
    const fire = (element, type) => element.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer, clientX
    }));
    fire(source, 'dragstart');
    // A quick release can have only one dragover, on a child of the button.
    fire(target.querySelector('span') || target, 'dragover');
    await pause();
    fire(target, 'drop');
    fire(source, 'dragend');
    await pause();
    return tabs().map(button => original.indexOf(button));
  }
  const [a, b, c] = original;
  const before = await move(c, a, 'before');
  const after = await move(c, a, 'after');
  const self = await move(a, a, 'after');
  const end = await move(a, document.querySelector('[title^="New tab"]').nextElementSibling, 'after');
  // Splitting duplicates the tabs. Move the last tab from the left pane
  // to the front of the right pane, without duplicating it.
  document.querySelector('[title^="Vertical split"]').click();
  await pause();
  original = tabs();
  const split = await move(original[2], original[3], 'before');
  return { before, after, self, end, split };
}

run(__filename, exercise, result => {
  console.log(result);
  assert.deepEqual(result, {
    before: [2, 0, 1], after: [0, 2, 1], self: [0, 2, 1], end: [2, 1, 0], split: [0, 1, 5, 3, 4]
  });
});
