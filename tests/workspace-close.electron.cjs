// From the repo root: npm run build && node tests/workspace-close.electron.cjs
// Exercise the built main, preload, and renderer against a disposable disk profile.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const note = '---\nid: fixture\ntitle: Fixture note\ncreated: 2025-01-01T00:00:00Z\nupdated: 2025-01-01T00:00:00Z\n---\n\nSynthetic note.\n';

if (!process.versions.electron) {
  for (const closeAction of ['title-bar', 'native']) {
    const profile = mkdtempSync(join(tmpdir(), 'quill-workspace-close-'));
    try {
      mkdirSync(join(profile, 'notes'));
      const notePath = join(profile, 'notes', 'fixture.md');
      writeFileSync(notePath, note);
      writeFileSync(join(profile, 'settings.json'), JSON.stringify({ layout: 'single', vRatio: 0.38 }));
      for (const phase of [closeAction, 'reopen']) {
        const child = spawnSync(electron, [
          `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename, phase
        ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
        if (child.error) throw child.error;
        assert.equal(child.status, 0, `Quill workspace phase failed after ${closeAction}: ${phase}`);
      }
      assert.equal(readFileSync(notePath, 'utf8'), note, 'closing a layout change does not rewrite note data');
    } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
    }
  }
  console.log('Split layout and preview restored after title-bar and native window close.');
} else {
  const { app, session } = electron;
  const phase = process.argv.at(-1);
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.once('browser-window-created', (_, win) => {
    const fallback = setTimeout(() => { console.error('Quill window did not close'); app.exit(1); }, 10000);
    win.once('closed', () => { clearTimeout(fallback); if (process.platform === 'darwin') app.quit(); });
    win.webContents.once('did-finish-load', async () => {
      try {
        const result = await win.webContents.executeJavaScript(`(${exercise})(${JSON.stringify(phase)})`, true);
        if (phase === 'reopen') {
          assert.deepEqual(result, { panes: 2, previews: ['Preview (markdown)', 'Edit'], ratio: 0.38 });
        }
        if (phase !== 'title-bar') win.close();
      } catch (error) {
        // WebContents may be destroyed before executeJavaScript resolves on success.
        if (!win.isDestroyed()) { console.error(error); app.exit(1); }
      }
    });
  });
  require('../out/main/index.js');
}

async function exercise(phase) {
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function waitFor(read) {
    for (let frame = 0; frame < 150; frame++) {
      const value = read();
      if (value) return value;
      await nextFrame();
    }
    throw new Error('Quill workspace did not render');
  }
  const panes = () => [...document.querySelectorAll('[data-quill-pane]')];
  const previewButtons = () => panes().map(pane => pane.querySelector('button[title="Preview (markdown)"], button[title="Edit"]'));
  await waitFor(() => document.querySelector('[data-quill-title-for="fixture"]'));
  if (phase !== 'reopen') {
    document.querySelector('button[title^="Vertical split"]').click();
    const rightPreview = await waitFor(() => previewButtons()[1]);
    rightPreview.click();
    await waitFor(() => previewButtons()[1]?.title === 'Edit');
    if (phase === 'title-bar') document.querySelector('button[title="Close"]').click();
    return;
  }
  return {
    panes: panes().length,
    previews: previewButtons().map(b => b.title),
    ratio: await window.quill.getStore('vRatio')
  };
}
