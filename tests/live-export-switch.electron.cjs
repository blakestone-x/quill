// npm run build && node tests/live-export-switch.electron.cjs
// Run the real main window, preload, and live-export IPC against a temporary profile.
const assert = require('node:assert/strict');
const electron = require('electron');
const { spawnSync } = require('node:child_process');
const { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-live-export-'));
  try {
    mkdirSync(join(profile, 'notes'));
    mkdirSync(join(profile, 'kb', 'memory'), { recursive: true });
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ knowledgeBasePath: join(profile, 'kb') }));
    writeFileSync(join(profile, 'notes', 'noteA.md'), '---\ntitle: Demo note\n---\nSynthetic text.\n');
    const child = spawnSync(electron, [`--user-data-dir=${profile}`, ...process.argv.slice(2), __filename],
      { stdio: 'inherit', timeout: 30000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, session } = electron;
  if (!app.commandLine.hasSwitch('user-data-dir')) throw new Error('Run this test with Node');
  const profile = app.commandLine.getSwitchValue('user-data-dir');
  app.setPath('userData', profile);
  const root = join(profile, 'kb', 'memory');
  const working = join(root, 'working');
  const sessionPath = join(working, 'quill-live-noteA.md');
  const templatePath = join(root, 'procedural', 'quill-template-noteA.md');

  async function waitFor(condition, label) {
    for (let i = 0; i < 250; i++) {
      if (await condition()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out waiting for ' + label);
  }

  async function exercise(win) {
    const run = (source) => win.webContents.executeJavaScript(source);
    const status = () => run("document.querySelector('[role=status]')?.textContent.trim() || ''");
    await run(`new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (document.querySelector('[title^="Knowledge base"]')) {
          clearInterval(timer);
          resolve();
        }
      }, 20);
      setTimeout(() => { clearInterval(timer); reject(new Error('No knowledge base menu')); }, 5000);
    })`);
    async function choose(label) {
      await run(`(async () => {
        document.querySelector('[title^="Knowledge base"]').click();
        await new Promise(resolve => setTimeout(resolve, 20));
        const row = [...document.querySelectorAll('button')]
          .find(el => el.innerText.trim().startsWith(${JSON.stringify(label)}));
        if (!row) throw new Error('Missing menu command');
        row.click();
      })()`);
    }
    await choose('Push as session');
    await waitFor(() => existsSync(working) && readdirSync(working).some(name => name.endsWith('-demo-note.md')), 'one-shot push');
    const snapshot = join(working, readdirSync(working).find(name => name.endsWith('-demo-note.md')));
    const originalSnapshot = readFileSync(snapshot, 'utf8');
    const another = join(working, 'quill-live-noteB.md');
    writeFileSync(another, 'Another note’s live export.');

    await choose('Live as session');
    await waitFor(() => existsSync(sessionPath), 'live session');
    assert.match(readFileSync(sessionPath, 'utf8'), /## Note body[\s\S]*Synthetic text/);

    mkdirSync(templatePath, { recursive: true });
    const failure = await run(`window.quill.knowledgeBasePushLive({
      noteId: 'noteA', tier: 'procedural', kind: 'template', title: 'Demo note',
      body: 'This write must fail.'
    })`);
    assert.equal(failure.ok, false);
    assert.ok(existsSync(sessionPath), 'A failed replacement must leave the previous export');
    rmSync(templatePath, { recursive: true });

    if (process.getuid?.() > 0 && process.platform !== 'win32') {
      // Keep the old file readable while its parent forbids unlink. The
      // procedural tier remains writable, so the replacement really succeeds.
      const previous = readFileSync(sessionPath, 'utf8');
      chmodSync(working, 0o555);
      try {
        await choose('Live as template');
        await waitFor(() => existsSync(templatePath), 'live template');
        assert.match(readFileSync(templatePath, 'utf8'), /Synthetic text/);
        assert.equal(readFileSync(sessionPath, 'utf8'), previous);
        await waitFor(async () => (await status()).includes('previous live copy could not be removed'),
          'accessible cleanup warning after successful replacement');
        assert.match(await status(), /New live export saved/);
        assert.equal(await run("document.querySelector('[title^=\"Knowledge base\"]').title"),
          'Knowledge base: live-syncing as template');
      } finally {
        chmodSync(working, 0o755);
      }

      // An ordinary edit retries the selected mode and clears its warning
      // without requiring another mode switch.
      await run(`(() => {
        const editor = document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(
          editor, 'Updated synthetic text.'
        );
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await waitFor(() => !existsSync(sessionPath) &&
        readFileSync(templatePath, 'utf8').includes('Updated synthetic text.'), 'successful live retry');
      await waitFor(async () => !(await status()).includes('previous live copy could not be removed'),
        'cleanup warning cleared after retry');
    } else {
      await choose('Live as template');
      await waitFor(() => existsSync(templatePath), 'live template');
      assert.match(readFileSync(templatePath, 'utf8'), /Synthetic text/);
      assert.equal(existsSync(sessionPath), false, 'Stale live session remains after switching to template');
    }

    await choose('Live as session');
    await waitFor(() => existsSync(sessionPath), 'replacement live session');
    assert.equal(existsSync(templatePath), false, 'Stale live template remains after switching to session');

    const previousSession = readFileSync(sessionPath, 'utf8');
    mkdirSync(templatePath);
    try {
      await choose('Live as template');
      await waitFor(async () => (await status()).includes('Could not write the live export'),
        'accessible replacement-write error');
      assert.ok(!(await status()).includes('New live export saved'));
      assert.equal(readFileSync(sessionPath, 'utf8'), previousSession);
    } finally {
      rmSync(templatePath, { recursive: true });
    }

    await choose('Off');
    await waitFor(() => !existsSync(sessionPath), 'live export removed');
    assert.equal(readFileSync(snapshot, 'utf8'), originalSnapshot, 'One-shot snapshots must never change');
    assert.equal(readFileSync(another, 'utf8'), 'Another note’s live export.');
    console.log('Live mode switches, failed writes, cleanup warnings, and successful retries preserve the intended exports.');
  }

  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_, done) => done({ cancel: true }));
  });
  app.on('browser-window-created', (_, win) => {
    win.webContents.once('did-finish-load', () => {
      exercise(win).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
    });
  });
  require(resolve(__dirname, '../out/main/index.js'));
}
