import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

test('saving and reopening a Markdown note preserves literal titles and tags', async (t) => {
  // Load the renderer storage module without starting Electron or touching user data.
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  t.after(() => vite.close());
  const { writeNote, readNote } = await vite.ssrLoadModule('/src/lib/storage.ts');
  const files = new Map();
  globalThis.window = {
    quill: {
      writeNote: async (id, text) => files.set(id, text),
      readNote: async (id) => files.get(id) ?? null
    }
  };
  t.after(() => { delete globalThis.window; });

  const note = {
    id: 'sample', createdAt: 0, updatedAt: 1000, pinned: true,
    content: 'First line\n---\nLast line', tags: ['work, home', '007', 'true', "Sam's"]
  };
  for (const title of ['007', 'null', '', '  draft  ', '"quoted"', "Sam's: \"draft\"", '[a, b]']) {
    await writeNote({ ...note, title });
    const saved = await readNote(note.id);
    assert.equal(saved.title, title);
    assert.deepEqual(saved.tags, note.tags);
    assert.equal(saved.content, note.content);
    assert.equal(saved.pinned, true);
    assert.equal(saved.updatedAt, note.updatedAt);
  }

  files.set('legacy', "---\ntitle: Old note\ntags: [work, home]\npinned: true\n---\nBody");
  const legacy = await readNote('legacy');
  assert.equal(legacy.title, 'Old note');
  assert.deepEqual(legacy.tags, ['work', 'home']);
  assert.equal(legacy.pinned, true);
});

test('Windows Markdown loads at editor offsets and keeps agent history searchable', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  t.after(() => vite.close());
  const { readNote, readAgentLog, writeNote } = await vite.ssrLoadModule('/src/lib/storage.ts');
  const { searchEverything } = await vite.ssrLoadModule('/src/lib/search.ts');
  let raw = '---\r\ntitle: Draft\r\n---\r\n\r\nintro\r\nneedle\r\n';
  globalThis.window = {
    quill: {
      readNote: async () => raw,
      writeNote: async (_, text) => { raw = text; return true; },
      readAgentLog: async () => [
        '---', 'kind: agent_log', '---',
        '## 2026-01-01 — user', '', 'Question', '',
        '## 2026-01-02 — agent (model)', '', 'First', 'needle', ''
      ].join('\r\n')
    }
  };
  t.after(() => { delete globalThis.window; });

  const note = await readNote('sample');
  assert.equal(note.content, '\nintro\nneedle\n');
  await writeNote(note);
  assert.equal((await readNote('sample')).content, note.content);
  const log = await readAgentLog('sample');
  assert.deepEqual(log, [
    { role: 'user', ts: Date.parse('2026-01-01'), content: 'Question' },
    { role: 'assistant', ts: Date.parse('2026-01-02'), content: 'First\nneedle' }
  ]);
  const hits = searchEverything([note], { sample: log }, 'needle');
  assert.deepEqual(hits.map(h => [h.field, h.position]), [['content', 7], ['agent', 6]]);
});


test('a missing listed note cannot be mistaken for a fresh empty workspace', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  });
  t.after(() => vite.close());
  const { loadAllNotes } = await vite.ssrLoadModule('/src/lib/storage.ts');
  let ids = ['vanished'];
  globalThis.window = { quill: { listNotes: async () => ids, readNote: async () => null } };
  t.after(() => { delete globalThis.window; });

  await assert.rejects(loadAllNotes(), /listed note could not be read/);
  ids = [];
  assert.deepEqual(await loadAllNotes(), []);
});
