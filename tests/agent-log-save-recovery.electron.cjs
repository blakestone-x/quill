// From the repo root: npm run build && node tests/agent-log-save-recovery.electron.cjs
// Real Agent-panel send and on-disk log, with no transport or account access.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const priorTurn = 'Previous fictional conversation';
const newTurn = 'Next workshop draft';
const original = '## 2025-01-02 — user\n\n' + priorTurn + '\n';

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'quill-log-save-'));
  try {
    const logs = join(profile, 'agent-log');
    const log = join(logs, 'fixture.md');
    fs.mkdirSync(logs);
    fs.mkdirSync(join(profile, 'notes'));
    fs.writeFileSync(log, original);
    if (process.platform !== 'win32') fs.chmodSync(log, 0o640);
    fs.writeFileSync(join(profile, 'notes/fixture.md'), '---\nid: fixture\ntitle: Workshop\n---\nSynthetic note');
    fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({ apiKey: 'offline-fixture' }));
    for (const phase of ['save', 'reopen', 'fresh']) {
      if (phase === 'fresh') {
        const saved = fs.readFileSync(log, 'utf8');
        assert.equal(saved.split(priorTurn).length, 2);
        assert.equal(saved.split(newTurn).length, 2);
        assert.deepEqual(fs.readdirSync(logs), ['fixture.md']);
        if (process.platform !== 'win32') assert.equal(fs.statSync(log).mode & 0o777, 0o640);
        fs.unlinkSync(log);
      }
      const child = spawnSync(electron, [
        `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename, phase
      ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, phase);
    }
    const fresh = fs.readFileSync(log, 'utf8');
    assert.equal(fresh.split(priorTurn).length, 1);
    assert.equal(fresh.split(newTurn).length, 2);
    assert.deepEqual(fs.readdirSync(logs), ['fixture.md']);
    if (process.platform !== 'win32') assert.equal(fs.statSync(log).mode & 0o777, 0o600);
    console.log('Failed log write preserved earlier messages; closing retried and reopening loaded both turns.');
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, BrowserWindow, session } = electron;
  const phase = process.argv.at(-1);
  const logs = join(app.getPath('userData'), 'agent-log');
  const network = [];
  const write = fs.writeFileSync;
  let failWrite = phase === 'save';
  let failures = 0;
  fs.writeFileSync = (target, data, ...opts) => {
    if (failWrite && typeof data === 'string' && data.includes('agent_log_format:') && data.includes(newTurn)) {
      failures++;
      write(target, data.slice(0, 12), ...opts);
      throw Object.assign(new Error('synthetic partial log write'), { code: 'ENOSPC' });
    }
    return write(target, data, ...opts);
  };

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
    const deadline = setTimeout(() => { console.error('Quill did not close after retry'); app.exit(1); }, 12000);
    let attempted = 0;
    win.webContents.on('console-message', (_event, _level, message) => {
      if (message === 'fixture stub fetch') attempted++;
    });
    win.once('closed', () => {
      clearTimeout(deadline);
      if (attempted !== (phase === 'reopen' ? 0 : 1)) {
        console.error('Unexpected number of calls to the offline fetch fixture:', attempted);
        app.exit(1);
      } else if (process.platform === 'darwin') app.quit();
    });
    win.webContents.on('did-finish-load', async () => {
      if (win.webContents.getURL() === 'about:blank') return;
      try {
        await win.webContents.executeJavaScript(
          `(${exercise})(${JSON.stringify({ phase, priorTurn, newTurn })})`, true);
        if (phase === 'save') {
          assert.equal(failures, 1);
          assert.equal(fs.readFileSync(join(logs, 'fixture.md'), 'utf8'), original,
            'failed conversation save must not replace the previous transcript');
          assert.deepEqual(fs.readdirSync(logs), ['fixture.md'], 'discard the failed temporary write');
          failWrite = false;
        }
        assert.deepEqual(network, [], 'no provider or other network requests');
        await win.webContents.executeJavaScript('document.querySelector(\'button[title="Close"]\').click()', true);
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../out/main/index.js');
}

async function exercise({ phase, priorTurn, newTurn }) {
  async function waitFor(check, name) {
    for (let i = 0; i < 175; i++) {
      const value = check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Missing ' + name);
  }
  await waitFor(() => document.querySelector('[data-quill-title-for="fixture"]'), 'fixture note');
  document.querySelector('[title^="Agent panel"]').click();
  const input = await waitFor(() => document.querySelector('[placeholder^="Ask about"]'), 'Agent composer');
  const visibleTurn = text => Array.from(document.querySelectorAll('.whitespace-pre-wrap.leading-relaxed.selectable'))
    .some(row => row.textContent === text);
  if (phase !== 'fresh') await waitFor(() => visibleTurn(priorTurn), 'previous conversation');
  if (phase !== 'reopen') {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, newTurn);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const send = await waitFor(() => {
      const button = document.querySelector('[title="Send (Enter)"]');
      return button && !button.disabled ? button : null;
    }, 'enabled Send');
    send.click();
    if (phase === 'save') {
      await waitFor(() => document.body.innerText.includes('Agent log save failed'), 'log failure notice');
    } else {
      await waitFor(() => document.querySelector('[title="Send (Enter)"]'), 'completed fixture request');
    }
  }
  await waitFor(() => visibleTurn(newTurn), 'new user turn');
}

function stubFetch() {
  window.fetch = async () => {
    console.info('fixture stub fetch');
    return new Response(JSON.stringify({
      type: 'error', error: { type: 'invalid_request_error', message: 'offline fixture response' }
    }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
}
