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

test('search stops reading a long conversation when the global result limit is full', () => {
  const notes = [{ id: 'one', title: 'needle', content: 'needle' }];
  let reads = 0;
  const messages = Array.from({ length: 1000 }, (_, i) => ({
    role: 'assistant',
    get content() {
      reads++;
      return i === 0 ? 'no match' : 'needle '.repeat(6);
    }
  }));
  const hits = searchEverything(notes, { one: messages }, 'needle', 8);
  assert.deepEqual(hits.map(h => h.field), ['title', 'content', ...Array(6).fill('agent')]);
  assert.deepEqual(hits.slice(2).map(h => h.agentIndex), [1, 1, 1, 1, 1, 2]);
  assert.equal(reads, 3);
});

test('a title can fill the result limit without scanning the body', () => {
  const notes = [{ id: 'one', title: 'needle', get content() { assert.fail('read past limit'); } }];
  assert.deepEqual(searchEverything(notes, {}, 'needle', 1).map(h => h.field), ['title']);
  assert.deepEqual(searchEverything(notes, {}, 'needle', 0), []);
});

test('long title snippets keep the match in context without moving its jump target', () => {
  const title = 'planning '.repeat(40) + 'January' + ' review'.repeat(40);
  const [hit] = searchEverything([{ id: 'one', title, content: '' }], {}, 'january');
  assert.equal(hit.noteTitle, title);
  assert.equal(hit.position, title.indexOf('January'));
  assert.equal(hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength), 'January');
  assert.match(hit.snippet, /^….{0,40}January.{0,40}…$/);
});
