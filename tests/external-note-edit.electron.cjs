// From the repo root: npm run build && node tests/external-note-edit.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const note = '---\nid: fixture\ntitle: Fixture note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n\nFictional old body.\n';
const editedElsewhere = note.replace('old body', 'new body');
const localTitle = 'In-memory title edit';

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-editor-conflict-'));
  try {
    const notes = join(profile, 'notes');
    fs.mkdirSync(notes);
    fs.writeFileSync(join(notes, 'fixture.md'), note);
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    const saved = fs.readFileSync(join(notes, 'fixture.md'), 'utf8');
    assert.match(saved, /title: "In-memory title edit"/);
    assert.match(saved, /Fictional old body/);
    assert.deepEqual(fs.readdirSync(notes), ['fixture.md']);
    console.log('External revision survived autosave and close; the retained edit saved after conflict resolution.');
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, clipboard, session } = electron;
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    const notePath = join(app.getPath('userData'), 'notes', 'fixture.md');
    win.webContents.once('did-finish-load', async () => {
      try {
        await win.webContents.executeJavaScript(`(${waitLoaded})()`, true);
        // Same-size edits are still real edits. Quill has already loaded the old bytes.
        assert.equal(Buffer.byteLength(editedElsewhere), Buffer.byteLength(note));
        fs.writeFileSync(notePath, editedElsewhere);
        await win.webContents.executeJavaScript(`(${editTitle})(${JSON.stringify(localTitle)})`, true);
        await new Promise(resolve => setTimeout(resolve, 650));
        assert.equal(fs.readFileSync(notePath, 'utf8'), editedElsewhere, 'autosave replaced the external revision');
        await win.webContents.executeJavaScript(`(${verifyConflict})(${JSON.stringify(localTitle)})`, true);
        assert.equal(win.isDestroyed(), false, 'closing must not discard the unsaved edit');
        win.webContents.copy();
        for (let i = 0; i < 30 && clipboard.readText() !== localTitle; i++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.equal(clipboard.readText(), localTitle, 'the local edit should be copyable to the clipboard');
        assert.equal(fs.readFileSync(notePath, 'utf8'), editedElsewhere, 'close must not replace the external revision');

        fs.unlinkSync(notePath);
        await win.webContents.executeJavaScript(`(${editTitle})('Draft after external deletion')`, true);
        await new Promise(resolve => setTimeout(resolve, 650));
        assert.equal(fs.existsSync(notePath), false, 'autosave must not resurrect a removed note');
        await win.webContents.executeJavaScript(`(${editTitle})(${JSON.stringify(localTitle)})`, true);

        // Only for this synthetic test: resolve the conflict by returning the exact
        // original bytes to disk, so a normal close can persist the pending edit.
        fs.writeFileSync(notePath, note);
        win.once('closed', () => { if (process.platform === 'darwin') app.quit(); });
        await win.webContents.executeJavaScript(`document.querySelector('button[title="Close"]').click()`, true);
      } catch (error) {
        if (!win.isDestroyed()) { console.error(error); app.exit(1); }
      }
    });
  });
  require('../out/main/index.js');
}

async function waitLoaded() {
  for (let i = 0; i < 150; i++) {
    if (document.querySelector('[data-quill-title-for="fixture"]')?.value === 'Fixture note') return;
    await new Promise(r => setTimeout(r, 25));
  }
  throw Error('Quill did not load synthetic note');
}

function editTitle(title) {
  const input = document.querySelector('[data-quill-title-for="fixture"]');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  input.focus();
  set.call(input, title);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}


async function verifyConflict(title) {
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(r => setTimeout(r, 30));
    }
    throw Error('Quill did not display the expected conflict notice');
  }
  await waitFor(() => document.body.innerText.includes('Autosave failed') &&
    document.body.innerText.includes('changed on disk'));
  document.querySelector('button[title="Close"]').click();
  await waitFor(() => document.body.innerText.includes('Could not close'));
  const input = document.querySelector('[data-quill-title-for="fixture"]');
  if (input.value !== title) throw Error('Quill lost the editable local draft');
  input.select();
  if (input.value.slice(input.selectionStart, input.selectionEnd) !== title) {
    throw Error('The retained title cannot be selected for copying');
  }
}
