// Load the real main, preload and renderer with a disposable disk profile.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const note = '---\nid: fixture\ntitle: Fixture note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n\nSynthetic pottery note.\n';
const settings = JSON.stringify({
  layout: 'v',
  panes: ['left', 'right'].map(id => ({
    id, activeNoteId: 'fixture', noteIds: ['fixture'], mode: id === 'left' ? 'preview' : 'edit'
  }))
});

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-startup-retry-'));
  try {
    mkdirSync(join(profile, 'notes', 'cannot-read.md'), { recursive: true });
    writeFileSync(join(profile, 'notes', 'fixture.md'), note);
    writeFileSync(join(profile, 'settings.json'), settings);
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 15000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    assert.equal(readFileSync(join(profile, 'notes', 'fixture.md'), 'utf8'), note);
    assert.deepEqual(readdirSync(join(profile, 'notes')), ['fixture.md']);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, session } = electron;
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    win.webContents.once('did-finish-load', async () => {
      try {
        const profile = app.getPath('userData');
        const failed = await win.webContents.executeJavaScript(`(${failure})()`);
        assert.match(failed, /Could not load notes/);
        assert.doesNotMatch(failed, /cannot-read\.md|EISDIR|notes:read/);
        assert.ok(!failed.includes(profile));
        assert.deepEqual(readdirSync(join(profile, 'notes')).sort(), ['cannot-read.md', 'fixture.md']);
        assert.equal(readFileSync(join(profile, 'notes', 'fixture.md'), 'utf8'), note);
        assert.equal(readFileSync(join(profile, 'settings.json'), 'utf8'), settings);
        rmdirSync(join(profile, 'notes', 'cannot-read.md'));
        const recovered = await win.webContents.executeJavaScript(`(${retry})()`);
        assert.deepEqual(recovered, { panes: 2, preview: 'Synthetic pottery note.', title: 'Fixture note' });
        console.log('Unreadable startup leaves workspace and files intact; Retry restores the split and preview.');
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}

async function failure() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  let alert;
  for (let n = 0; n < 100 && !alert; n++) {
    alert = document.querySelector('[role="alert"]');
    if (!alert) await wait(20);
  }
  if (!alert) throw new Error('No startup recovery screen: ' + document.body.innerText);
  // A workspace shortcut must not create a note behind the recovery screen.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }));
  await wait(650);
  return alert.innerText;
}

async function retry() {
  const button = [...document.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Retry');
  button.click();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let n = 0; n < 100; n++) {
    const panes = [...document.querySelectorAll('[data-quill-pane]')];
    const preview = document.querySelector('[aria-label="Markdown preview"] .markdown-body');
    const title = document.querySelector('[data-quill-title-for="fixture"]');
    if (panes.length === 2 && preview && title) {
      return { panes: panes.length, preview: preview.textContent.trim(), title: title.value };
    }
    await wait(20);
  }
  throw new Error('Quill did not recover after retry: ' + document.body.innerText);
}
