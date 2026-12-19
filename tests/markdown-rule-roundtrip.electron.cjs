// Run against the built desktop app: npm run build && node tests/markdown-rule-roundtrip.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const fixtures = {
  'opening-rule': '----\n\nOpening section must survive.\n\n---\n\nFinal section.\n',
  'plain-rules': '---\n\nKeep this paragraph too.\n\n---\n\nMore Markdown.\n',
  'heading-rules': '---\n# A Markdown heading\n---\nParagraph below.\n',
  'adjacent-rules': '---\n---\nTwo thematic breaks.\n',
  'blank-rules': '---\n\n---\nA blank line between rules.\n',
  'closing-prefix': '---\n\nA thematic break follows.\n\n-----\n\nMore Markdown.\n'
};

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-md-rules-'));
  try {
    const notes = join(profile, 'notes');
    fs.mkdirSync(notes);
    for (const [id, body] of Object.entries(fixtures)) fs.writeFileSync(join(notes, id + '.md'), body);
    fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({
      panes: [{ id: 'notes', noteIds: Object.keys(fixtures), activeNoteId: 'opening-rule', mode: 'edit' }],
      layout: 'single'
    }));
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 25000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    for (const [id, body] of Object.entries(fixtures)) {
      const saved = fs.readFileSync(join(notes, id + '.md'), 'utf8');
      assert.match(saved, /title: "Preserved Markdown"/);
      assert.ok(saved.endsWith('\n---\n' + body), `${id}: retain all original body bytes`);
    }
    console.log('Markdown thematic breaks survived a desktop title edit and save.');
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
} else {
  const { app, session } = electron;
  const timer = setTimeout(() => app.exit(1), 15000);
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    win.once('closed', () => { clearTimeout(timer); if (process.platform === 'darwin') app.quit(); });
    win.webContents.once('did-finish-load', async () => {
      try {
        const displayed = await win.webContents.executeJavaScript(`(${edit})(${JSON.stringify(Object.keys(fixtures))})`);
        assert.deepEqual(displayed, fixtures, 'ordinary Markdown must first open untruncated');
        await win.webContents.executeJavaScript('document.querySelector(\'button[title="Close"]\').click()');
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}

async function edit(ids) {
  const deadline = Date.now() + 5000;
  const result = {};
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  for (const id of ids) {
    while (!document.querySelector(`[data-tab-id="${id}"]`)) {
      if (Date.now() > deadline) throw new Error('No tab for: ' + id);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    document.querySelector(`[data-tab-id="${id}"]`).click();
    let title;
    while (!(title = document.querySelector(`[data-quill-title-for="${id}"]`))) {
      if (Date.now() > deadline) throw new Error('Note did not open: ' + id);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const pane = title.closest('[data-quill-pane]');
    if (!pane) throw new Error('No pane for: ' + id);
    result[id] = pane.querySelector('textarea').value;
    title.focus();
    set.call(title, 'Preserved Markdown');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return result;
}
