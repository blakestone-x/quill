import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
});
after(() => vite.close());
const { Autosave } = await vite.ssrLoadModule('/src/lib/autosave.ts');

test('flush saves only the latest edits across notes and logs, never deleted notes', async () => {
  const saves = new Autosave();
  const files = [];
  const queue = (id, text) => saves.queue(id, 300, async () => files.push(text), assert.fail);
  queue('one', 'stale');
  queue('two', 'second');
  queue('one', 'first');
  queue('log:one', 'transcript');
  queue('three', 'deleted');
  saves.cancel('three');
  await saves.flush();
  assert.deepEqual(files.sort(), ['first', 'second', 'transcript']);
  assert.equal(saves.dirty, false);
});

test('close joins an in-flight autosave and saves newer edits in order', async () => {
  const saves = new Autosave();
  const files = [];
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  saves.queue('one', 0, async () => {
    started.resolve();
    await release.promise;
    files.push('first');
  }, assert.fail);
  await started.promise;
  const closing = saves.flush();
  saves.queue('one', 300, async () => files.push('newer'), assert.fail);
  saves.queue('two', 300, async () => files.push('second'), assert.fail);
  assert.equal(saves.dirty, true);
  release.resolve();
  await closing;
  assert.deepEqual(files, ['first', 'newer', 'second']);
  assert.equal(saves.dirty, false);
});

test('failed close retains only failed revisions for retry', async () => {
  const saves = new Autosave();
  let attempts = 0;
  let other = 0;
  saves.queue('one', 300, async () => {
    if (++attempts === 1) throw new Error('disk full');
  }, assert.fail);
  saves.queue('two', 300, async () => other++, assert.fail);
  await assert.rejects(saves.flush(), /disk full/);
  assert.equal(saves.dirty, true);
  await saves.flush();
  assert.equal(attempts, 2);
  assert.equal(other, 1);
  assert.equal(saves.dirty, false);
});

test('deletion can wait out a running write without replaying a canceled revision', async () => {
  const saves = new Autosave();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const events = [];
  saves.queue('one', 0, async () => {
    started.resolve();
    await release.promise;
    events.push('saved');
  }, assert.fail);
  await started.promise;
  saves.queue('one', 300, async () => events.push('stale'), assert.fail);
  const pending = saves.cancel('one');
  saves.queue('delete:one', 0, async () => {
    await pending;
    events.push('deleted');
  }, assert.fail);
  const closing = saves.flush();
  release.resolve();
  await closing;
  assert.deepEqual(events, ['saved', 'deleted']);
});

test('a held deletion keeps the latest draft dirty on refusal and makes an explicit discard safe', async () => {
  const saves = new Autosave();
  const files = [];
  const queue = (key, version) => saves.queue(key, 0, async () => files.push(version), assert.fail);
  queue('one', 'old draft');
  const hold = saves.hold('one');
  queue('one', 'latest draft');
  const closing = saves.flush();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(files, []);
  assert.equal(saves.dirty, true);
  hold.finish(false);
  await closing;
  assert.deepEqual(files, ['latest draft']);
  queue('new', 'never written');
  const discard = saves.hold('new');
  discard.finish(true);
  await saves.flush();
  assert.deepEqual(files, ['latest draft']);
  assert.equal(saves.dirty, false);
});
