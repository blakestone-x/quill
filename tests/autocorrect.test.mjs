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

test('only dictionary entries can trigger a correction', () => {
  const text = 'class constructor';
  assert.equal(autoCorrectBeforeBoundary(text, text.length), null);
  assert.equal(autoCorrectBeforeBoundary('we dont', 7)?.newText, "we don't");
});

test('do not rewrite the ends of identifiers or non-English words', () => {
  for (const text of ['sensor_dont', 'zone2teh', 'préteh', 'e\u0301teh', '数dont', '𐐀teh']) {
    assert.equal(autoCorrectBeforeBoundary(text, text.length), null, text);
  }
  assert.equal(autoCorrectBeforeBoundary('say: teh', 8)?.newText, 'say: the');
});

test('preserve address and path fragments until whitespace', () => {
  for (const text of [
    'go to https://example.test/dont', 'WWW.teh', 'user@teh', '@teh',
    '[link](https://example.test/?q=teh', './notes/monday', 'C:\\notes\\monday'
  ]) {
    assert.equal(autoCorrectBeforeBoundary(text, text.length), null, text);
  }
  for (const separator of [' ', '\n', '\t', '\u00a0']) {
    const prefix = 'https://example.test/' + separator;
    assert.equal(autoCorrectBeforeBoundary(prefix + 'teh', prefix.length + 3)?.newText, prefix + 'the');
  }
});
