// From the repo root: npm run build && node tests/offline-startup.electron.cjs
const run = require('./renderer-smoke.cjs');
const assert = require('node:assert/strict');

async function exercise() {
  for (let attempt = 0; attempt < 100; attempt++) {
    const editor = document.querySelector('textarea');
    if (editor) {
      await document.fonts.ready;
      return { editor: editor.tagName, hasFallback: getComputedStyle(document.body).fontFamily.includes('system-ui') };
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Offline editor never became ready');
}

run(__filename, exercise, (loaded, blockedRequests) => {
  assert.deepEqual(loaded, { editor: 'TEXTAREA', hasFallback: true });
  assert.deepEqual(blockedRequests, [], 'the empty renderer should not initiate HTTP requests');
  console.log('Empty renderer opened using local fonts with no attempted HTTP requests.');
});
