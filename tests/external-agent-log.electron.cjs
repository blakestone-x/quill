// Real desktop/Agent panel; only disposable fictional notes and a local fetch stub.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

const oldTurn = 'Saved ceramic sample question.';
const newTurn = 'Fictional local follow-up.';
const anotherTurn = 'Another fictional local follow-up.';
const previous = '## 2025-01-02 — user\n\n' + oldTurn + '\n';
const edited = previous + '\n## 2025-01-02 — agent\n\nPreserve the separate editor reply.\n';

if (!process.versions.electron) {
  for (const fixture of ['changed', 'removed', 'removed directory', 'first collision', 'clear']) {
    const profile = fs.mkdtempSync(join(tmpdir(), 'quill-log-conflict-'));
    try {
      fs.mkdirSync(join(profile, 'notes'));
      fs.mkdirSync(join(profile, 'agent-log'));
      if (fixture !== 'first collision') fs.writeFileSync(join(profile, 'agent-log/fixture.md'), previous);
      fs.writeFileSync(join(profile, 'notes/fixture.md'), '---\nid: fixture\ntitle: Workshop\n---\nSynthetic note.');
      fs.writeFileSync(join(profile, 'settings.json'), JSON.stringify({ apiKey: 'offline-fixture' }));
      const child = spawnSync(electron, [
        `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename, fixture,
      ], { stdio: 'inherit', timeout: 22000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, fixture);
      const saved = fs.readFileSync(join(profile, 'agent-log/fixture.md'), 'utf8');
      if (fixture === 'clear') {
        assert.ok(!saved.includes(oldTurn), 'confirmed explicit clear after restoring original revision');
      } else {
        assert.equal(saved.split(newTurn).length, 2, 'recover the queued draft without a resend');
        if (fixture === 'changed') assert.equal(saved.split(anotherTurn).length, 2);
      }
    } finally {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
    }
  }
  console.log('A replaced, removed, or newly appeared transcript is protected; local repair needs no resend.');
} else {
  const { app, BrowserWindow, session } = electron;
  const fixture = process.argv.at(-1);
  const logs = join(app.getPath('userData'), 'agent-log');
  const log = join(logs, 'fixture.md');
  const attempted = [];
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      ({ url }, done) => { attempted.push(url); done({ cancel: true }); });
  });
  const loadFile = BrowserWindow.prototype.loadFile;
  BrowserWindow.prototype.loadFile = async function (...args) {
    await this.loadURL('about:blank');
    const debug = this.webContents.debugger;
    debug.attach();
    await debug.sendCommand('Page.enable');
    await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${fixtureFetch})()` });
    return loadFile.apply(this, args);
  };
  app.once('browser-window-created', (_, win) => {
    const deadline = setTimeout(() => app.exit(1), 15000);
    let calls = 0;
    win.webContents.on('console-message', (_, _level, msg) => {
      if (msg === 'local fictional fetch invoked') calls++;
    });
    win.once('closed', () => {
      clearTimeout(deadline);
      const expectedCalls = fixture === 'changed' ? 2 : fixture === 'clear' ? 0 : 1;
      if (calls !== expectedCalls || attempted.length) {
        console.error('Unexpected fixture/provider request count', calls, attempted);
        app.exit(1);
      } else if (process.platform === 'darwin') app.quit();
    });
    win.webContents.on('did-finish-load', async () => {
      if (win.webContents.getURL() === 'about:blank') return;
      try {
        await win.webContents.executeJavaScript(`(${openPanel})(${JSON.stringify({ fixture, oldTurn })})`, true);
        if (fixture === 'removed directory') fs.rmSync(logs, { recursive: true });
        else if (fixture === 'removed') fs.unlinkSync(log);
        else fs.writeFileSync(log, edited);
        if (fixture === 'clear') {
          await win.webContents.executeJavaScript(`document.querySelector('button[title="Clear conversation"]').click()`, true);
        } else {
          await win.webContents.executeJavaScript(`(${send})(${JSON.stringify(newTurn)})`, true);
        }
        // A normal debounce has fired after the synthetic UI action.
        await new Promise(resolve => setTimeout(resolve, 700));
        if (fixture === 'removed directory') assert.equal(fs.existsSync(logs), false, 'removed directory was recreated');
        else if (fixture === 'removed') assert.equal(fs.existsSync(log), false, 'removed log was recreated');
        else assert.equal(fs.readFileSync(log, 'utf8'), edited, 'external log update was replaced');
        await win.webContents.executeJavaScript(`(${copyable})(${JSON.stringify(fixture === 'clear' ? null : newTurn)})`, true);
        if (fixture === 'changed') {
          await win.webContents.executeJavaScript(`(${send})(${JSON.stringify(anotherTurn)})`, true);
          await new Promise(resolve => setTimeout(resolve, 700));
          await win.webContents.executeJavaScript(`(${copyable})(${JSON.stringify(anotherTurn)})`, true);
          assert.equal(fs.readFileSync(log, 'utf8'), edited, 'another attempted write still cannot replace it');
          await win.webContents.executeJavaScript(`(${refusedClose})(${JSON.stringify([newTurn, anotherTurn])})`, true);
          assert.equal(fs.readFileSync(log, 'utf8'), edited, 'refused close must preserve newer disk bytes');
        }
        if (fixture === 'removed directory') fs.mkdirSync(logs);
        else assert.deepEqual(fs.readdirSync(logs), fixture === 'removed' ? [] : ['fixture.md']);
        if (fixture === 'first collision') fs.unlinkSync(log);
        else fs.writeFileSync(log, previous);
        await win.webContents.executeJavaScript('document.querySelector(\'button[title="Close"]\').click()', true);
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../out/main/index.js');
}

async function openPanel({ fixture, oldTurn }) {
  async function wait(read) {
    for (let i = 0; i < 150; i++) {
      const value = read();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Agent panel not ready');
  }
  await wait(() => document.querySelector('[data-quill-title-for="fixture"]'));
  document.querySelector('[title^="Agent panel"]').click();
  await wait(() => document.querySelector('[placeholder^="Ask about"]'));
  if (fixture !== 'first collision') await wait(() => document.body.innerText.includes(oldTurn));
}

async function send(turn) {
  const input = document.querySelector('[placeholder^="Ask about"]');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, turn);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  for (let i = 0; i < 150; i++) {
    const button = document.querySelector('[title="Send (Enter)"]');
    if (button && !button.disabled) { button.click(); return; }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Send was not enabled');
}

function copyable(turn) {
  if (!document.body.innerText.includes('Agent conversation changed on disk') ||
      (turn !== null && !document.querySelector('[aria-label="Agent conversation"]').innerText.includes(turn))) {
    throw new Error('Save conflict and unsaved text must stay visible.');
  }
}

async function refusedClose(turns) {
  document.querySelector('button[title="Close"]').click();
  for (let i = 0; i < 150; i++) {
    if (document.body.innerText.includes('Could not close.')) {
      const history = document.querySelector('[aria-label="Agent conversation"]')?.innerText ?? '';
      if (!turns.every(turn => history.includes(turn))) throw new Error('Unsaved turns disappeared after blocked close.');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Unsaved transcript conflict did not block normal Close');
}

function fixtureFetch() {
  window.fetch = async () => {
    console.info('local fictional fetch invoked');
    return new Response(JSON.stringify({
      type: 'error', error: { type: 'invalid_request_error', message: 'local fixture response' }
    }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
}
