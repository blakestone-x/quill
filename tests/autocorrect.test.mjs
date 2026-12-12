import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
});
const { autoCorrectBeforeBoundary, undoAutoCorrection } = await vite.ssrLoadModule('/src/lib/autocorrect.ts');
await vite.close();

const correction = autoCorrectBeforeBoundary('we dont', 7);
const last = { ...correction, noteId: 'alpha', correctedText: correction.newText + '!', time: 1000 };

test('undo keeps the boundary and restores the original spelling in the same note', () => {
  assert.deepEqual(undoAutoCorrection(last, 'alpha', "we don't!", 5999), {
    newText: 'we dont!', newCursor: 7
  });
  assert.equal(undoAutoCorrection(last, 'alpha', "we don't!", 6000), null);
});

test('undo never applies a correction to another note or a newer edit', () => {
  assert.equal(undoAutoCorrection(last, 'beta', "we don't!", 1100), null);
  assert.equal(undoAutoCorrection(last, 'alpha', "we don't! More", 1100), null);
});
