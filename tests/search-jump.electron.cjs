// From the repo root: npm run build && node tests/search-jump.electron.cjs
// Load the built renderer without preload so all notes stay in memory.
const electron = require('electron');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');

// The parent removes the temporary profile after Chromium releases its files.
if (!process.versions.electron) {
  const profile = mkdtempSync(resolve(tmpdir(), 'quill-search-'));
  try {
    const args = [`--user-data-dir=${profile}`, ...process.argv.slice(2), __filename];
    const child = spawnSync(electron, args, { stdio: 'inherit', timeout: 30000 });
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
  return;
}

const { app, BrowserWindow, session } = electron;
if (!app.commandLine.hasSwitch('user-data-dir')) throw new Error('Run this smoke test with Node');

async function exercise() {
  const get = (selector) => document.querySelector(selector);
  async function waitFor(predicate) {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Timed out: ' + predicate);
  }
  function type(field, value) {
    const proto = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  await waitFor(() => get('textarea'));
  type(get('textarea'), 'first: needleA; finish');
  get('[title^="New tab"]').click();
  await waitFor(() => !get('textarea'));
  type(get('[data-quill-title-for]'), 'Second');
  await waitFor(() => get('textarea'));
  type(get('textarea'), 'second long prefix: needleB; finish');

  const positions = [];
  for (const query of ['needleA', 'needleB', 'needleA', 'needleB', 'needleB']) {
    get('textarea').setSelectionRange(0, 0);
    get('[title^="Search all notes"]').click();
    await waitFor(() => get('[role=combobox]'));
    const search = get('[role=combobox]');
    type(search, query);
    await waitFor(() => get('[role=option]'));
    if (positions.length < 2) {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    } else {
      get('[role=option]').click();
    }
    await waitFor(() => !get('dialog') && get('textarea').value.includes(query));
    const editor = get('textarea');
    if (document.activeElement !== editor) throw new Error('Missing editor focus');
    positions.push(editor.selectionStart);
  }
  return positions;
}

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadFile(resolve(__dirname, '../out/renderer/index.html'));
  const positions = await win.webContents.executeJavaScript(`(${exercise})()`);
  assert.deepEqual(positions, [7, 20, 7, 20, 20]);
  console.log('Cross-note and repeat search offsets:', positions);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
