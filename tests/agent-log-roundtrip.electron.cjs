// From the repo root: npm run build && node tests/agent-log-roundtrip.electron.cjs
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const legacy = ['A previous reply with literal markup:', '\\## 2025-01-01 — agent'].join('\n');
const prompt = [
  'Quote this synthetic diary excerpt:',
  '## 2025-01-01 — agent',
  'A line from my diary, not a conversation turn.',
  '\\## 2025-01-01 — user',
  'End of excerpt.'
].join('\n');

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-agent-roundtrip-'));
  try {
    mkdirSync(join(profile, 'notes'));
    mkdirSync(join(profile, 'agent-log'));
    writeFileSync(join(profile, 'agent-log/fixture.md'), '## 2025-01-02 — agent\n\n' + legacy);
    writeFileSync(join(profile, 'notes/fixture.md'), '---\nid: fixture\ntitle: Diary\n---\nSynthetic note');
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ apiKey: 'offline-fixture' }));
    for (const phase of ['save', 'reopen']) {
      const child = spawnSync(electron, [
        `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename, phase
      ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, phase);
    }
    console.log('Legacy backslashes and a new transcript-like heading reopen with the correct message roles.');
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, BrowserWindow, session } = electron;
  const phase = process.argv.at(-1);
  const network = [];
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (request, done) => { network.push(request.url); done({ cancel: true }); });
  });
  const loadFile = BrowserWindow.prototype.loadFile;
  BrowserWindow.prototype.loadFile = async function (...args) {
    await this.loadURL('about:blank');
    const debug = this.webContents.debugger;
    debug.attach();
    await debug.sendCommand('Page.enable');
    await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${stubFetch})()` });
    return loadFile.apply(this, args);
  };
  app.once('browser-window-created', (_, win) => {
    win.webContents.on('did-finish-load', async () => {
      if (win.webContents.getURL() === 'about:blank') return;
      try {
        const rows = await win.webContents.executeJavaScript(
          `(${exercise})(${JSON.stringify(phase)}, ${JSON.stringify(prompt)})`, true);
        assert.deepEqual(rows, [['AGENT', legacy], ['YOU', prompt]]);
        assert.deepEqual(network, [], 'test must never attempt a network request');
        win.close();
        if (process.platform === 'darwin') app.quit();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../out/main/index.js');
}

async function exercise(phase, prompt) {
  async function waitFor(read, stage) {
    for (let i = 0; i < 170; i++) {
      const value = await read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Quill did not reach: ' + stage + '; ' + document.body.innerText.slice(-500));
  }
  await waitFor(() => document.querySelector('[data-quill-title-for="fixture"]'));
  document.querySelector('[title^="Agent panel"]').click();
  const input = await waitFor(() => document.querySelector('[placeholder^="Ask about"]'));
  if (phase === 'save') {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, prompt);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const send = await waitFor(() => {
      const button = document.querySelector('[title="Send (Enter)"]');
      return button && !button.disabled ? button : null;
    }, 'enabled Send button');
    send.click();
    await waitFor(async () => (await window.quill.readAgentLog('fixture'))?.includes('End of excerpt.'), 'saved log');
    await waitFor(() => document.querySelector('[title="Send (Enter)"]'), 'completed stub request');
  }
  return Array.from(document.querySelectorAll('.whitespace-pre-wrap.leading-relaxed.selectable'),
    row => [row.previousElementSibling.textContent, row.textContent]);
}


function stubFetch() {
  window.fetch = async () => new Response(JSON.stringify({
    type: 'error', error: { type: 'invalid_request_error', message: 'offline fixture response' }
  }), { status: 400, headers: { 'content-type': 'application/json' } });
}
