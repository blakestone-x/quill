// Load the built renderer without preload so all notes stay in memory.
const electron = require('electron');
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');

module.exports = function run(entry, exercise, check, beforeLoad) {
  // The parent removes the temporary profile after Chromium releases its files.
  if (!process.versions.electron) {
    const profile = mkdtempSync(resolve(tmpdir(), 'quill-renderer-'));
    try {
      const args = [`--user-data-dir=${profile}`, ...process.argv.slice(2), entry];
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

  app.whenReady().then(async () => {
    const blockedRequests = [];
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      ({ url }, done) => {
        blockedRequests.push(url);
        done({ cancel: true });
      });
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    if (beforeLoad) {
      // Initialize the page target before installing a fixture for the next navigation.
      await win.loadURL('about:blank');
      const debug = win.webContents.debugger;
      debug.attach();
      await debug.sendCommand('Page.enable');
      await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(${beforeLoad})()` });
    }
    await win.loadFile(resolve(__dirname, '../out/renderer/index.html'));
    const result = await win.webContents.executeJavaScript(`(${exercise})()`);
    check(result, blockedRequests);
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
};
