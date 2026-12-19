// Exercise note encoding recovery in the built desktop app with synthetic files.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const header = '---\nid: fixture\ntitle: Fixture note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n';
const malformed = Buffer.concat([Buffer.from(header + 'Caf'), Buffer.from([0xe9]), Buffer.from(' note.\n')]);
const validBody = 'Café note. Literal \ufffd is valid.\n';
const repaired = Buffer.from('\ufeff' + header + validBody);

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-note-encoding-'));
  try {
    mkdirSync(join(profile, 'notes'));
    writeFileSync(join(profile, 'notes', 'fixture.md'), malformed);
    for (const action of ['close', 'retry']) {
      const child = spawnSync(electron, [`--user-data-dir=${profile}`, ...process.argv.slice(2), __filename], {
        stdio: 'inherit', timeout: 20000,
        env: { ...process.env, ELECTRON_RENDERER_URL: '', QUILL_ENCODING_TEST_ACTION: action }
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0);
      assert.deepEqual(readdirSync(join(profile, 'notes')), ['fixture.md']);
      assert.deepEqual(readFileSync(join(profile, 'notes', 'fixture.md')), action === 'close' ? malformed : repaired,
        action === 'close' ? 'Closing recovery must not write notes' : 'Retry must not rewrite the repaired note');
    }
    console.log('Malformed note bytes stayed untouched; Retry loaded the repaired UTF-8 note and optional BOM.');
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
    if (process.platform === 'darwin') win.once('closed', () => app.quit());
    win.webContents.once('did-finish-load', async () => {
      try {
        const directory = join(app.getPath('userData'), 'notes');
        const note = join(directory, 'fixture.md');
        const seen = await win.webContents.executeJavaScript(`(${observe})()`);
        if (seen.opened) {
          const now = readFileSync(note);
          assert.fail('Malformed bytes opened as an editable note; after a title edit, replacement persisted: ' +
            now.includes(Buffer.from('Caf\ufffd note.')));
        }
        assert.match(seen.alert, /Could not load notes/);
        assert.match(seen.alert, /UTF-8/);
        assert.doesNotMatch(seen.alert, /fixture\.md|notes:read/);
        assert.deepEqual(readFileSync(note), malformed);
        assert.deepEqual(readdirSync(directory), ['fixture.md']);
        if (process.env.QUILL_ENCODING_TEST_ACTION === 'close') {
          await win.webContents.executeJavaScript(`setTimeout(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Close Quill').click(), 0)`);
          return;
        }
        writeFileSync(note, repaired);
        const state = await win.webContents.executeJavaScript(`(${retry})()`);
        assert.deepEqual(state, { title: 'Fixture note', body: validBody });
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}

async function observe() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 100; i++) {
    const alert = document.querySelector('[role="alert"]');
    if (alert) {
      await wait(400);
      return { alert: alert.innerText };
    }
    const title = document.querySelector('[data-quill-title-for="fixture"]');
    if (title) {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      title.focus();
      set.call(title, 'Edited title');
      title.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(500);
      return { opened: true };
    }
    await wait(25);
  }
  throw new Error('No load or retry outcome');
}

async function retry() {
  [...document.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Retry').click();
  for (let i = 0; i < 100; i++) {
    const title = document.querySelector('[data-quill-title-for="fixture"]');
    if (title) return { title: title.value, body: title.closest('[data-quill-pane]').querySelector('textarea').value };
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Quill did not load the repaired note');
}
