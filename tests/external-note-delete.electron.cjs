// npm run build && node tests/external-note-delete.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');
const original = '---\nid: fixture\ntitle: Fictional note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n\nOriginal fictional body.\n';
const external = original.replace('Original', 'External');
const draft = 'Local fictional draft';
if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-delete-conflict-'));
  try {
    fs.mkdirSync(join(profile, 'notes'));
    fs.writeFileSync(join(profile, 'notes', 'fixture.md'), original);
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, ipcMain, session } = electron;
  let beforeDelete = () => {};
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => handle(channel, channel === 'notes:delete'
    ? (...args) => { beforeDelete(); return handler(...args); }
    : handler);
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    const file = join(app.getPath('userData'), 'notes', 'fixture.md');
    const log = join(app.getPath('userData'), 'agent-log', 'fixture.md');
    const play = (fn, ...args) => win.webContents.executeJavaScript(
      `(${fn})(...${JSON.stringify(args)})`, true);
    win.webContents.once('did-finish-load', async () => {
      try {
        await play(waitForUI, 'start');
        assert.equal(Buffer.byteLength(external), Buffer.byteLength(original));
        fs.writeFileSync(log, 'Fictional saved log.');
        beforeDelete = () => {
          fs.writeFileSync(file, external);
          beforeDelete = () => {};
        };
        await play(clickDelete, draft);
        await play(waitForUI, 'blocked', draft).catch(error => {
          assert.equal(fs.existsSync(file), true, 'Delete removed an external revision');
          throw error;
        });
        assert.equal(fs.readFileSync(file, 'utf8'), external);
        assert.equal(fs.readFileSync(log, 'utf8'), 'Fictional saved log.');
        fs.unlinkSync(file);
        await play(clickDelete);
        await play(waitForUI, 'blocked', draft);
        assert.equal(fs.readFileSync(log, 'utf8'), 'Fictional saved log.');

        // An uncreated draft is discardable without first writing Markdown.
        assert.deepEqual(await win.webContents.executeJavaScript(
          "window.quill.deleteNote('never-saved')", true), { logCleanupFailed: false });

        // Restore the fixture revision and block only the separate log unlink.
        fs.writeFileSync(file, original);
        fs.unlinkSync(log);
        fs.mkdirSync(log);
        await play(clickDelete);
        await play(waitForUI, 'partial');
        assert.equal(fs.existsSync(file), false);
        assert.equal(fs.statSync(log).isDirectory(), true);
        fs.rmdirSync(log);
        for (const method of ['writeNote', 'writeAgentLog']) {
          const accepted = await win.webContents.executeJavaScript(
            `window.quill[${JSON.stringify(method)}]('fixture', 'Late fictional callback')`, true);
          assert.equal(accepted, false);
        }
        assert.equal(fs.existsSync(file), false);
        assert.equal(fs.existsSync(log), false);
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}
function clickDelete(draftTitle) {
  if (draftTitle) {
    const input = document.querySelector('[data-quill-title-for="fixture"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(input, draftTitle);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const button = document.querySelector('[role="button"][aria-label="Delete note"]');
  if (!button) throw Error('Missing Delete note button');
  button.focus();
  button.click();
}
async function waitForUI(stage, draftTitle) {
  for (let i = 0; i < 80; i++) {
    const title = document.querySelector('[data-quill-title-for="fixture"]');
    const button = document.querySelector('[role="button"][aria-label="Delete note"]');
    if (stage === 'start' && title?.value === 'Fictional note' && button) return;
    if (stage === 'blocked' && title?.value === draftTitle && document.activeElement === button
        && document.body.innerText.includes('Delete failed') && document.body.innerText.includes('changed on disk')) return;
    if (stage === 'partial' && !title
        && document.body.innerText.includes('Note deleted, but Quill could not remove its agent log.')) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(`Quill did not reach ${stage}`);
}
