// From the repo root: npm run build && node tests/note-save-recovery.electron.cjs
// Run built Quill with a disposable disk profile and an injected short write.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const original = '---\nid: fixture\ntitle: Fixture note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n\nSynthetic note body.\n';
const newTitle = 'Recovered fixture edit';

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-note-save-'));
  try {
    fs.mkdirSync(join(profile, 'notes'));
    const notePath = join(profile, 'notes', 'fixture.md');
    fs.writeFileSync(notePath, original);
    if (process.platform !== 'win32') fs.chmodSync(notePath, 0o640);
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    const saved = fs.readFileSync(notePath, 'utf8');
    assert.match(saved, /title: "Recovered fixture edit"/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(notePath).mode & 0o777, 0o640);
    assert.ok(saved.endsWith('Synthetic note body.\n'));
    assert.deepEqual(fs.readdirSync(join(profile, 'notes')), ['fixture.md']);
    console.log('Failed note save kept the previous bytes; closing retried the edit successfully.');
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, session } = electron;
  const notes = join(app.getPath('userData'), 'notes');
  const write = fs.writeFileSync;
  let failWrite = true;
  let failures = 0;
  fs.writeFileSync = (target, data, ...opts) => {
    if (failWrite && typeof data === 'string' && data.includes(newTitle)) {
      failures++;
      write(target, data.slice(0, 12), ...opts);
      throw Object.assign(new Error('synthetic partial note write'), { code: 'ENOSPC' });
    }
    return write(target, data, ...opts);
  };

  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    const deadline = setTimeout(() => { console.error('Quill did not close after retry'); app.exit(1); }, 10000);
    win.once('closed', () => { clearTimeout(deadline); if (process.platform === 'darwin') app.quit(); });
    win.webContents.once('did-finish-load', async () => {
      try {
        await win.webContents.executeJavaScript(`(${exercise})(${JSON.stringify(newTitle)})`, true);
        assert.equal(failures, 1, 'the real note save should have attempted the faulty write');
        assert.equal(fs.readFileSync(join(notes, 'fixture.md'), 'utf8'), original,
          'a failed autosave must retain the last saved note');
        assert.deepEqual(fs.readdirSync(notes), ['fixture.md'], 'discard the failed temporary write');
        failWrite = false;
        // A linked note is not silently split into divergent versions.
        const fixture = join(notes, 'fixture.md');
        const linkedCopy = join(app.getPath('userData'), 'linked-fixture.md');
        fs.linkSync(fixture, linkedCopy);
        try {
          await win.webContents.executeJavaScript(`(${closeAndWaitForError})()`, true);
          assert.equal(fs.readFileSync(fixture, 'utf8'), original);
          assert.equal(fs.readFileSync(linkedCopy, 'utf8'), original);
          assert.deepEqual(fs.readdirSync(notes), ['fixture.md']);
        } finally {
          fs.unlinkSync(linkedCopy);
        }
        await win.webContents.executeJavaScript('document.querySelector(\'button[title="Close"]\').click()', true);
      } catch (error) {
        if (!win.isDestroyed()) { console.error(error); app.exit(1); }
      }
    });
  });
  require('../out/main/index.js');
}

async function exercise(title) {
  async function waitFor(read) {
    for (let attempt = 0; attempt < 120; attempt++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Quill did not render the expected note state');
  }
  const input = await waitFor(() => document.querySelector('[data-quill-title-for="fixture"]'));
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  input.focus();
  set.call(input, title);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(() => document.body.innerText.includes('Autosave failed'));
}

async function closeAndWaitForError() {
  document.querySelector('button[title="Close"]').click();
  for (let attempt = 0; attempt < 120; attempt++) {
    if (document.body.innerText.includes('Cannot save a linked or non-regular note file')) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('Quill did not report the linked-note save failure');
}
