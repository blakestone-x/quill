// npm run build && node tests/agent-offline-history.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const fixture = [
  '## 2026-01-01 — user', '', 'Workshop question.', '',
  '## 2026-01-01 — agent', '', ...Array(90).fill('Synthetic preceding line.'),
  'A thread with the cobalt-kite passage.', ...Array(80).fill('Synthetic following line.'), '',
].join('\n');

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-offline-history-'));
  const history = join(profile, 'agent-log', 'workshop.md');
  try {
    mkdirSync(join(profile, 'agent-log'));
    mkdirSync(join(profile, 'notes'));
    for (const [id, body] of [['draft', 'A blank conversation.'], ['workshop', 'Synthetic source note.']]) {
      writeFileSync(join(profile, 'notes', id + '.md'), ['---', `id: ${id}`, `title: ${id}`, '---', body].join('\n'));
    }
    writeFileSync(history, fixture, 'utf8');
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({
      panes: [{ id: 'fixture', noteIds: ['draft', 'workshop'], activeNoteId: 'draft', mode: 'edit' }],
      layout: 'single',
    }));
    const child = spawnSync(electron, [
      `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename,
    ], { stdio: 'inherit', timeout: 25000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'offline history must open without a key');
    assert.equal(readFileSync(history, 'utf8'), fixture, 'viewing changed the original transcript');
    const saved = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));
    assert.equal(saved.apiKey, undefined, 'viewing created a key setting');
    console.log('Saved Agent conversation is searchable and readable offline without changing history.');
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, session } = electron;
  const network = [];
  app.on('ready', () => session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    ({ url }, done) => { network.push(url); done({ cancel: true }); }));
  app.once('browser-window-created', (_, win) => {
    win.webContents.once('did-finish-load', async () => {
      try {
        const result = await win.webContents.executeJavaScript(`(${exercise})()`, true);
        assert.deepEqual(result, { mark: 'cobalt-kite', role: 'AGENT', visible: true, focused: true, workspace: 'workshop' });
        assert.deepEqual(network, [], 'reading and searching history must not attempt network');
        win.close();
        if (process.platform === 'darwin') app.quit();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../out/main/index.js');
}

async function exercise() {
  async function waitFor(read, label) {
    for (let i = 0; i < 150; i++) {
      const found = read();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Could not find ' + label + ': ' + document.body.innerText.slice(-400));
  }

  await waitFor(() => document.querySelector('[data-quill-title-for="draft"]'), 'active draft note');
  document.querySelector('[title^="Agent panel"]').click();
  await waitFor(() => document.querySelector('input[type=password]'), 'existing setup on a note with no history');
  async function findPassage() {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
    const search = await waitFor(() => document.querySelector('[role=combobox]'), 'search');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, 'cobalt-kite');
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => document.querySelector('[role=option]')?.textContent.includes('cobalt-kite'), 'saved history result');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    return waitFor(() => document.querySelector('[aria-label="Agent conversation"] mark'), 'stored conversation highlight');
  }
  const mark = await findPassage();
  const panel = mark.closest('[aria-label="Agent conversation"]');
  const bounds = panel.getBoundingClientRect();
  const hit = mark.getBoundingClientRect();
  const result = {
    mark: mark.textContent,
    role: mark.closest('.selectable').previousElementSibling.textContent,
    visible: hit.top >= bounds.top && hit.bottom <= bounds.bottom && panel.scrollTop > 0,
    focused: document.activeElement === panel,
    workspace: document.querySelector('[data-quill-title-for="workshop"]')?.value,
  };
  if (!panel.innerText.includes('Workshop question.')) throw new Error('Missing earlier message');
  if (document.querySelector('[title="Send (Enter)"]')) throw new Error('Missing key must not enable sending');
  const setup = document.querySelector('summary');
  if (!setup?.textContent.includes('API key') || document.querySelector('details')?.open) {
    throw new Error('Local history must not be hidden behind the key setup');
  }
  setup.click();
  await waitFor(() => document.querySelector('details[open] input[type=password]'), 'optional setup');
  if (!panel.contains(mark)) throw new Error('Opening setup replaced the saved history.');
  document.querySelector('[data-tab-id="draft"]').click();
  await waitFor(() => document.querySelector('[data-quill-title-for="draft"]'), 'returned to original note');
  if (document.body.innerText.includes('Workshop question.')) throw new Error('History leaked into a different note.');
  document.querySelector('[title^="Agent panel"]').click();
  const coldMark = await findPassage();
  const coldPanel = coldMark.closest('[aria-label="Agent conversation"]');
  if (document.activeElement !== coldPanel || coldPanel.scrollTop <= 0) {
    throw new Error('Search did not land at the passage when opening a closed keyless panel.');
  }
  return result;
}
