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

// The first indentation is required when pasting this list continuation
// back into Markdown. Include edge blank lines and a literal escaped marker.
const reply = '    1. Keep the nested item.  \n## 2025-01-03 — user\n\tIndented continuation.  \n';
const nextPrompt = 'Repeat the continuation.';
const expected = [['AGENT', legacy], ['YOU', prompt], ['AGENT', reply]];

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-agent-roundtrip-'));
  try {
    mkdirSync(join(profile, 'notes'));
    mkdirSync(join(profile, 'agent-log'));
    writeFileSync(join(profile, 'agent-log/fixture.md'), '## 2025-01-02 — agent\n\n' + legacy);
    writeFileSync(join(profile, 'notes/fixture.md'), '---\nid: fixture\ntitle: Diary\n---\nSynthetic note');
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ apiKey: 'offline-fixture' }));
    for (const phase of ['save', 'reopen', 'verify']) {
      const child = spawnSync(electron, [
        `--user-data-dir=${profile}`, ...process.argv.slice(2), __filename, phase
      ], { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, phase);
    }
    console.log('Legacy backslashes, literal headings and message whitespace survive restart and reuse.');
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
    await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${stubFetch})(${JSON.stringify(reply)})` });
    return loadFile.apply(this, args);
  };
  app.once('browser-window-created', (_, win) => {
    win.webContents.on('did-finish-load', async () => {
      if (win.webContents.getURL() === 'about:blank') return;
      try {
        const { before, after, sent } = await win.webContents.executeJavaScript(
          `(${exercise})(${JSON.stringify(phase)}, ${JSON.stringify(prompt)}, ${JSON.stringify(nextPrompt)})`, true);
        const reused = [...expected, ['YOU', nextPrompt], ['AGENT', reply]];
        assert.deepEqual(before, phase === 'save' ? [['AGENT', legacy]] : phase === 'reopen' ? expected : reused);
        assert.deepEqual(after, phase === 'save' ? expected : reused);
        if (phase === 'reopen') assert.equal(sent.at(-2).content, reply, 'next request lost historical reply whitespace');
        assert.deepEqual(network, [], 'test must never attempt a network request');
        win.close();
        if (process.platform === 'darwin') app.quit();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../out/main/index.js');
}

async function exercise(phase, prompt, nextPrompt) {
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
  const rows = () => Array.from(document.querySelectorAll('.whitespace-pre-wrap.leading-relaxed.selectable'),
    row => [row.previousElementSibling.textContent, row.textContent]);
  const before = rows();
  if (phase !== 'verify') {
    const message = phase === 'save' ? prompt : nextPrompt;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, message);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const send = await waitFor(() => {
      const button = document.querySelector('[title="Send (Enter)"]');
      return button && !button.disabled ? button : null;
    }, 'enabled Send button');
    send.click();
    await waitFor(() => document.querySelector('[title="Send (Enter)"]'), 'completed stub request');
    await waitFor(async () => {
      const log = await window.quill.readAgentLog('fixture');
      return log?.includes(phase === 'save' ? 'End of excerpt.' : message) && (log.match(/Keep the nested item/g) ?? []).length === (phase === 'save' ? 1 : 2);
    }, 'saved log');
  }
  return { before, after: rows(), sent: window.__sent };
}

function stubFetch(reply) {
  window.fetch = async (_input, init) => {
    window.__sent = JSON.parse(init.body).messages;
    const pieces = [
      {type: 'message_start', message: {id: 'fixture', type: 'message', role: 'assistant',
        model: 'fixture', content: [], stop_reason: null, stop_sequence: null, usage: {input_tokens: 1, output_tokens: 0}}},
      {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}},
      {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: reply}},
      {type: 'content_block_stop', index: 0},
      {type: 'message_delta', delta: {stop_reason: 'end_turn', stop_sequence: null}, usage: {output_tokens: 1}},
      {type: 'message_stop'},
    ];
    return new Response(pieces.map(piece =>
      `event: ${piece.type}\ndata: ${JSON.stringify(piece)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } });
  };
}
