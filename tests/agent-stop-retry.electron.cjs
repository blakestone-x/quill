// Tested built main/preload/renderer, entirely local with controlled fetch.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const electron = require('electron');

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'quill-agent-stop-'));
  try {
    mkdirSync(join(profile, 'notes'));
    writeFileSync(join(profile, 'notes/fixture.md'), '---\nid: fixture\ntitle: Local fixture\n---\nFictional note');
    writeFileSync(join(profile, 'notes/other.md'), '---\nid: other\ntitle: Other example\n---\nAnother fictional note');
    writeFileSync(join(profile, 'settings.json'), JSON.stringify({ apiKey: 'offline-fixture' }));
    const child = spawnSync(electron, [`--user-data-dir=${profile}`, ...process.argv.slice(2), __filename],
      { stdio: 'inherit', timeout: 20000, env: { ...process.env, ELECTRON_RENDERER_URL: '' } });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 2 });
  }
} else {
  const { app, BrowserWindow, session } = electron;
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
        const result = await win.webContents.executeJavaScript(`(${exercise})()`, true);
        assert.deepEqual(result, { busyAfterOldAbort: true, prompts: ['First synthetic turn', 'Second synthetic turn'], reply: true, partialRetained: true, otherTurn: ['Fourth synthetic turn'], closedAbort: true });
        assert.deepEqual(network, [], 'no external network requests');
        win.close();
        if (process.platform === 'darwin') app.quit();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../out/main/index.js');
}

function stubFetch() {
  window.fixture = [];
  window.fetch = (url, options) => new Promise((resolve, reject) => {
    window.fixture.push({ body: JSON.parse(options.body), signal: options.signal, resolve, reject });
  });
}

async function exercise() {
  const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(read, stage) {
    for (let i = 0; i < 180; i++) {
      const value = await read();
      if (value) return value;
      await pause(25);
    }
    throw new Error('Quill stopped at ' + stage + '; ' + document.body.innerText.slice(-550));
  }
  (await waitFor(() => document.querySelector('button[data-tab-id="fixture"]'), 'note tab')).click();
  await waitFor(() => document.querySelector('[data-quill-title-for="fixture"]'), 'note');
  document.querySelector('[title^="Agent panel"]').click();
  async function submit(text, expectedRequests) {
    const input = await waitFor(() => document.querySelector('textarea[placeholder^="Ask about"]:not(:disabled)'), 'enabled input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const send = await waitFor(() => document.querySelector('button[title="Send (Enter)"]:not(:disabled)'), 'enabled send');
    send.click();
    await waitFor(() => window.fixture.length === expectedRequests, 'transport gate');
  }

  await submit('First synthetic turn', 1);
  document.querySelector('button[title="Stop"]').click();
  await submit('Second synthetic turn', 2);
  if (!window.fixture[0].signal.aborted) throw new Error('first transport was not aborted');
  window.fixture[0].reject(new DOMException('Synthetic delayed abort', 'AbortError'));
  await pause(120);
  const busyAfterOldAbort = !!document.querySelector('button[title="Stop"]');
  const reply = 'Only the second reply';
  const pieces = [
    {type: 'message_start', message: {id: 'fixture-message', type: 'message', role: 'assistant', content: [], model: 'offline-fixture', stop_reason: null, stop_sequence: null, usage: {input_tokens: 1, output_tokens: 0}}},
    {type: 'content_block_start', index: 0, content_block: {type: 'text', text: ''}},
    {type: 'content_block_delta', index: 0, delta: {type: 'text_delta', text: reply}},
    {type: 'content_block_stop', index: 0},
    {type: 'message_delta', delta: {stop_reason: 'end_turn', stop_sequence: null}, usage: {output_tokens: 1}},
    {type: 'message_stop'},
  ];
  const wire = (events) => events.map(piece => 'event: ' + piece.type + '\ndata: ' + JSON.stringify(piece) + '\n\n').join('');
  const headers = { 'content-type': 'text/event-stream' };
  window.fixture[1].resolve(new Response(wire(pieces), { headers }));
  await waitFor(async () => (await window.quill.readAgentLog('fixture'))?.includes(reply), 'saved second reply');
  const replyShown = document.body.textContent.includes(reply);
  await submit('Third synthetic turn', 3);
  const partial = 'Keep this partial reply';
  const opening = [...pieces.slice(0, 2), { ...pieces[2], delta: { type: 'text_delta', text: partial } }, { type: 'ping' }];
  let partialStream;
  window.fixture[2].resolve(new Response(new ReadableStream({
    start(controller) {
      partialStream = controller;
      controller.enqueue(new TextEncoder().encode(wire(opening)));
    }
  }), { headers }));
  await waitFor(() => document.body.textContent.includes(partial), 'partial reply');
  document.querySelector('button[data-tab-id="other"]').click();
  await waitFor(() => document.querySelector('button[title="Waiting for a reply in another note"]:disabled'), 'other note protected');
  document.querySelector('button[data-tab-id="fixture"]').click();
  (await waitFor(() => document.querySelector('button[title="Stop"]'), 'stop partial')).click();
  // Let the stopped transport finish independently of the later request.
  try { partialStream.close(); } catch { /* The abort may have closed it. */ }
  const partialRetained = await waitFor(async () =>
    (await window.quill.readAgentLog('fixture'))?.includes(partial), 'saved stopped partial');

  document.querySelector('button[data-tab-id="other"]').click();
  await waitFor(() => document.querySelector('[data-quill-title-for="other"]'), 'other note');
  await submit('Fourth synthetic turn', 4);
  const otherTurn = window.fixture[3].body.messages.map(turn => turn.content);
  document.querySelector('[title^="Agent panel"]').click();
  const closedAbort = await waitFor(() => window.fixture[3].signal.aborted, 'closed pane aborted');
  window.fixture[3].reject(new DOMException('Synthetic delayed close', 'AbortError'));
  return {
    busyAfterOldAbort,
    prompts: window.fixture[1].body.messages.map(turn => turn.content),
    reply: replyShown,
    partialRetained,
    otherTurn,
    closedAbort,
  };
}
