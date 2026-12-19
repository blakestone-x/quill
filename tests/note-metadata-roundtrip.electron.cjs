// Run against the built desktop app: npm run build && node tests/note-metadata-roundtrip.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const fields = [
  'project: "Ceramics index"',
  'review_batch: 007 # custom catalog spelling',
  'review_labels: ["air dry", "fired"]',
  'inspection_pending: false',
  'optional_review: null',
  'blank_review:   '
];
const body = 'A synthetic pottery handoff.\n';
const legacySyncKey = ['carto', 'graph', '_sync'].join('');
const input = [
  '---', 'id: fixture', 'title: Draft', 'tags: [work, home]', `${legacySyncKey}: off`,
  'created: 2025-01-01T00:00:00Z', 'updated: 2025-01-02T00:00:00Z', ...fields,
  '---', body
].join('\n');

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-note-metadata-'));
  try {
    const notes = join(profile, 'notes');
    fs.mkdirSync(notes);
    const file = join(notes, 'fixture.md');
    fs.writeFileSync(file, input);
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename
    ], { stdio: 'inherit', timeout: 25000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
    const saved = fs.readFileSync(file, 'utf8');
    assert.match(saved, /title: "Edited title"/);
    assert.match(saved, /tags: \["work","home"\]/);
    const savedHeader = saved.split('\n---\n', 1)[0].split('\n');
    assert.deepEqual(savedHeader.filter(line => fields.includes(line)), fields, 'Title edit lost or reordered metadata');
    assert.equal(savedHeader.filter(line => line.startsWith('title:')).length, 1);
    assert.equal(savedHeader.filter(line => line.startsWith('tags:')).length, 1);
    assert.ok(!savedHeader.some(line => line.startsWith(legacySyncKey + ':')));
    assert.ok(saved.endsWith('\n---\n' + body), 'title edit changed the note body');
    console.log('Quill title edit preserves custom flat metadata and note body.');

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
        const displayed = await win.webContents.executeJavaScript(`(${edit})()`);
        assert.deepEqual(displayed, { title: 'Draft', body });
        await win.webContents.executeJavaScript('document.querySelector(\'button[title="Close"]\').click()');
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}

async function edit() {
  for (let i = 0; i < 100; i++) {
    const title = document.querySelector('[data-quill-title-for="fixture"]');
    if (title) {
      const before = { title: title.value, body: title.closest('[data-quill-pane]').querySelector('textarea').value };
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      title.focus();
      set.call(title, 'Edited title');
      title.dispatchEvent(new Event('input', { bubbles: true }));
      return before;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Note did not load');
}
