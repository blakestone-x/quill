import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
});
const { searchEverything } = await vite.ssrLoadModule('/src/lib/search.ts');
await vite.close();

test('title, note and conversation highlights use literal source offsets', () => {
  const title = 'İstanbul [A+B]';
  const content = 'x'.repeat(60) + '\n\n    Note [a+b] end';
  const message = 'İstanbul\n\n  Log [A+b] end';
  const hits = searchEverything(
    [{ id: 'one', title, content }],
    { one: [{ role: 'assistant', content: message }] },
    '[a+b]'
  );

  assert.deepEqual(hits.map((h) => h.field), ['title', 'content', 'agent']);
  assert.deepEqual(hits.map((h) => h.snippet.slice(h.matchStart, h.matchStart + h.matchLength)),
    ['[A+B]', '[a+b]', '[A+b]']);
  assert.equal(hits[0].position, title.indexOf('[A+B]'));
  assert.equal(hits[1].position, content.indexOf('[a+b]'));
  assert.equal(hits[2].position, message.indexOf('[A+b]'));
});

test('repeated literal matches keep their offsets and the five-hit cap per note', () => {
  const notes = ['one', 'two'].map((id) => ({ id, title: 'Sample', content: 'a  b '.repeat(6) }));
  const hits = searchEverything(notes, {}, 'a  b');
  assert.deepEqual(hits.map((h) => h.position), [0, 5, 10, 15, 20, 0, 5, 10, 15, 20]);
  assert.ok(hits.every((h) => h.snippet.slice(h.matchStart, h.matchStart + h.matchLength) === 'a  b'));
});
