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
