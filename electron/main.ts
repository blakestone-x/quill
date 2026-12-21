import { app, BrowserWindow, globalShortcut, ipcMain, Menu, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type Stats
} from 'fs';
import { join, dirname } from 'path';
import { buildMarkdown } from '../src/lib/frontmatter';
import type { WorkspaceSettings } from '../src/types';

const isDev = !app.isPackaged;
let mainWindow: BrowserWindow | null = null;

autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;

const userDataDir = app.getPath('userData');
const notesDir = join(userDataDir, 'notes');
// Last exact on-disk bytes loaded or saved by this session, by note path.
const noteRevisions = new Map<string, string>();
const agentLogRevisions = new Map<string, string>();
const deletedNoteIds = new Set<string>();

function fileRevision(contents: Buffer | string): string {
  return createHash('sha256').update(contents).digest('hex');
}

const agentLogDir = join(userDataDir, 'agent-log');
const settingsPath = join(userDataDir, 'settings.json');
const legacyDataPath = join(userDataDir, 'quill-data.json');
const legacyBackupPath = join(userDataDir, 'quill-data.json.pre-v1.backup');

mkdirSync(notesDir, { recursive: true });
mkdirSync(agentLogDir, { recursive: true });

interface Settings {
  schemaVersion?: number;
  panes?: unknown;
  layout?: unknown;
  vRatio?: number;
  hRatio?: number;
  agentWidth?: number;
  apiKey?: string;
  windowBounds?: { x?: number; y?: number; width?: number; height?: number };
  knowledgeBasePath?: string | null;
  pinnedWindow?: boolean;
  [k: string]: unknown;
}

let settingsLoadFailed = false;
let settings: Settings = loadSettings();

function loadSettings(): Settings {
  try {
    const bytes = readFileSync(settingsPath);
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected a settings object');
    }
    settingsLoadFailed = false;
    return parsed as Settings;
  } catch (error) {
    // A genuinely new profile may start with defaults. An unreadable
    // existing file must not be replaced by those defaults.
    settingsLoadFailed = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    return { schemaVersion: 1 };
  }
}

function requireLoadedSettings() {
  if (settingsLoadFailed) throw new Error('Workspace settings could not be loaded');
}

let saveTimer: NodeJS.Timeout | null = null;
function flushSettings() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    writeSettings(settings);
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
}

function queueSaveSettings() {
  if (settingsLoadFailed) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSettings, 200);
}

function writeSettings(next: Settings) {
  requireLoadedSettings();
  const prior = lstatSync(settingsPath, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isFile() || prior.nlink > 1) throw new Error('Settings must be a regular unlinked file');
    accessSync(settingsPath, constants.W_OK);
  }
  replaceFile(settingsPath, JSON.stringify(next, null, 2), prior, 0o600);
}

function safeId(id: string): string {
  return /^[a-zA-Z0-9_-]+$/.test(id) ? id : '';
}

function notePath(id: string): string | null {
  const s = safeId(id);
  return s ? join(notesDir, `${s}.md`) : null;
}

function agentLogPath(id: string): string | null {
  const s = safeId(id);
  return s ? join(agentLogDir, `${s}.md`) : null;
}

// One-time migration from legacy quill-data.json to v1 layout.
function migrateFromLegacyIfNeeded() {
  if (settingsLoadFailed || !existsSync(legacyDataPath)) return;
  // If notes dir already has .md files, assume migration already happened.
  try {
    const existing = readdirSync(notesDir).filter((f) => f.endsWith('.md'));
    if (existing.length > 0) return;
  } catch {
    // ignore
  }

  let legacy: Record<string, unknown>;
  try {
    legacy = JSON.parse(readFileSync(legacyDataPath, 'utf-8'));
  } catch (e) {
    console.error('Failed to read legacy data for migration:', e);
    return;
  }

  const notes = Array.isArray(legacy['notes']) ? (legacy['notes'] as Array<Record<string, unknown>>) : [];
  for (const n of notes) {
    const id = typeof n['id'] === 'string' ? n['id'] : null;
    if (!id || !safeId(id)) continue;
    const front: Record<string, unknown> = {
      id,
      title: n['title'] ?? 'Untitled',
      created: iso(n['createdAt']),
      updated: iso(n['updatedAt'])
    };
    if (n['color']) front['color'] = n['color'];
    if (n['pinned']) front['pinned'] = true;
    front['source'] = 'quill';
    front['kind'] = 'note';
    const body = typeof n['content'] === 'string' ? n['content'] : '';
    const p = notePath(id);
    if (p) writeFileSync(p, buildMarkdown(front, body));
  }

  // Move the rest into settings
  const copyKeys = ['panes', 'layout', 'splitMode', 'vRatio', 'hRatio', 'agentWidth', 'apiKey', 'windowBounds'];
  for (const k of copyKeys) {
    if (k in legacy) (settings as Record<string, unknown>)[k] = legacy[k];
  }
  settings.schemaVersion = 1;
  queueSaveSettings();

  try {
    renameSync(legacyDataPath, legacyBackupPath);
  } catch (e) {
    console.error('Failed to rename legacy file:', e);
  }
}

function iso(v: unknown): string {
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v === 'string') return v;
  return new Date().toISOString();
}

// Optional knowledge-base export. Off unless the user sets `knowledgeBasePath`
// in settings.json to a directory containing a `memory/` folder.
// Legacy settings key from v1, assembled at runtime. Read-only fallback; never written.
const LEGACY_KB_PATH_KEY = ['carto', 'graph', 'Path'].join('');

function knowledgeBaseRoot(): string {
  for (const configured of [settings.knowledgeBasePath, settings[LEGACY_KB_PATH_KEY]]) {
    if (typeof configured === 'string' && configured.length > 0) return configured;
  }
  return '';
}

function knowledgeBaseAvailable(): boolean {
  const root = knowledgeBaseRoot();
  return root.length > 0 && existsSync(root) && existsSync(join(root, 'memory'));
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'untitled'
  );
}

function createWindow() {
  const bounds = settings.windowBounds ?? {};

  mainWindow = new BrowserWindow({
    width: bounds.width ?? 920,
    height: bounds.height ?? 680,
    x: bounds.x,
    y: bounds.y,
    minWidth: 440,
    minHeight: 300,
    frame: false,
    backgroundColor: '#13100d',
    title: 'Quill',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.on('close', () => {
    if (!mainWindow) return;
    settings.windowBounds = mainWindow.getBounds();
    queueSaveSettings();
  });

  // Workspace autosave has its own disk acknowledgment. Flush other
  // pending settings (such as window bounds) when the window closes.
  mainWindow.on('closed', flushSettings);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const currentUrl = mainWindow?.webContents.getURL() ?? '';
    if (url !== currentUrl) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') {
      mainWindow?.webContents.toggleDevTools();
    }
  });

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
  } else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
}

// ── Window IPC ──
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize-toggle', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:close', () => mainWindow?.close());
ipcMain.handle('window:set-always-on-top', (_e, flag: boolean) => {
  mainWindow?.setAlwaysOnTop(flag, 'screen-saver');
  return !!mainWindow?.isAlwaysOnTop();
});
ipcMain.handle('window:is-always-on-top', () => !!mainWindow?.isAlwaysOnTop());

// ── Settings IPC (key/value) ──
ipcMain.handle('settings:get', (_e, key: string) => settings[key]);
ipcMain.handle('settings:set', (_e, key: string, value: unknown) => {
  settings[key] = value;
  queueSaveSettings();
  return value;
});
ipcMain.handle('settings:delete', (_e, key: string) => {
  delete settings[key];
  queueSaveSettings();
});
ipcMain.handle('settings:save-workspace', (_e, workspace: WorkspaceSettings) => {
  const { panes, layout, vRatio, hRatio, agentWidth } = workspace;
  const next = { ...settings, panes, layout, vRatio, hRatio, agentWidth };
  try {
    writeSettings(next);
  } catch {
    // The renderer keeps this revision dirty and can retry. Do not expose
    // config paths or the underlying error (settings may contain secrets).
    throw new Error('Workspace settings could not be saved');
  }
  settings = next;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
});
ipcMain.handle('settings:all', () => {
  // Only retry after a startup read failure. Normal callers still see
  // the current in-memory settings, including pending healthy writes.
  if (settingsLoadFailed) {
    settings = loadSettings();
    requireLoadedSettings();
    migrateFromLegacyIfNeeded();
  }
  return { ...settings };
});

// ── Notes IPC ──
ipcMain.handle('notes:list', () => {
  if (!existsSync(notesDir)) return [];
  return readdirSync(notesDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.replace(/\.md$/, ''));
});

ipcMain.handle('notes:read', (_e, id: string) => {
  const p = notePath(id);
  if (!p || !existsSync(p)) return null;
  const bytes = readFileSync(p);
  // Do not let a replacement character from lossy decoding reach autosave.
  // TextDecoder accepts an optional UTF-8 BOM without making it note content.
  let content: string;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('A note is not valid UTF-8');
  }
  noteRevisions.set(p, fileRevision(bytes));
  return content;
});

function replaceNote(path: string, content: string) {
  const prior = lstatSync(path, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isFile() || prior.nlink > 1) throw new Error('Cannot save a linked or non-regular note file');
    // Atomic replacement still respects the existing file's write permissions.
    accessSync(path, constants.W_OK);
  }
  const currentRevision = prior ? fileRevision(readFileSync(path)) : undefined;
  if (currentRevision !== noteRevisions.get(path)) {
    throw new Error('This note changed on disk. Quill did not save your edit; you can copy it from this window.');
  }
  // This detects a changed starting revision, not a lock against other writers
  // between this check and the atomic replacement.
  replaceFile(path, content, prior);
}

function replaceFile(path: string, content: string, prior?: Stats, mode = 0o666) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  // Open exclusively; do not remove a temp entry we did not create.
  const fd = openSync(temporary, 'wx', prior ? 0o600 : mode);
  let replaced = false;
  try {
    try {
      writeFileSync(fd, content, 'utf8');
      if (prior && process.platform !== 'win32') fchmodSync(fd, prior.mode & 0o777);
    } finally {
      closeSync(fd);
    }
    // Only a fully written, closed file may replace the last saved note.
    renameSync(temporary, path);
    replaced = true;
  } finally {
    if (!replaced) {
      try { unlinkSync(temporary); } catch { /* Keep the original save error. */ }
    }
  }
}

ipcMain.handle('notes:write', (_e, id: string, content: string) => {
  const p = notePath(id);
  if (!p || deletedNoteIds.has(id)) return false;
  mkdirSync(dirname(p), { recursive: true });
  replaceNote(p, content);
  noteRevisions.set(p, fileRevision(content));
  return true;
});

ipcMain.handle('notes:delete', (_e, id: string) => {
  const p = notePath(id);
  if (!p) throw new Error('Note deletion rejected');
  const prior = lstatSync(p, { throwIfNoEntry: false });
  if (prior && (!prior.isFile() || prior.nlink > 1)) {
    throw new Error('Cannot delete a linked or non-regular note file');
  }
  const currentRevision = prior ? fileRevision(readFileSync(p)) : undefined;
  if (currentRevision !== noteRevisions.get(p)) {
    throw new Error('This note changed on disk. Quill did not delete it.');
  }
  // Like autosave, this detects a changed starting revision, not a lock
  // against another writer replacing the file between compare and unlink.
  if (prior) unlinkSync(p);
  noteRevisions.delete(p);
  // A queued renderer callback cannot recreate the note or its local log.
  deletedNoteIds.add(id);

  const ap = agentLogPath(id);
  try {
    if (ap && existsSync(ap)) unlinkSync(ap);
    if (ap) agentLogRevisions.delete(ap);
    return { logCleanupFailed: false };
  } catch {
    // The note is already gone. Do not report a failed note deletion and
    // leave its tab open as if its Markdown could still be saved.
    return { logCleanupFailed: true };
  }
});

// ── Agent log IPC ──
ipcMain.handle('agent-log:read', (_e, id: string) => {
  const p = agentLogPath(id);
  if (!p) return null;
  try {
    const bytes = readFileSync(p);
    agentLogRevisions.set(p, fileRevision(bytes));
    return bytes.toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    agentLogRevisions.delete(p);
    return null;
  }
});

ipcMain.handle('agent-log:write', (_e, id: string, content: string) => {
  const p = agentLogPath(id);
  if (!p || deletedNoteIds.has(id)) return false;
  const prior = lstatSync(p, { throwIfNoEntry: false });
  if (prior) {
    if (!prior.isFile() || prior.nlink > 1) {
      throw new Error('Cannot save a linked or non-regular agent log');
    }
    accessSync(p, constants.W_OK);
  }
  const currentRevision = prior ? fileRevision(readFileSync(p)) : undefined;
  if (currentRevision !== agentLogRevisions.get(p)) {
    throw new Error('Agent conversation changed on disk. Quill did not replace it. Copy any unsaved text from the Agent panel.');
  }
  mkdirSync(dirname(p), { recursive: true });
  // Compare the original bytes, then stage/replace. Like notes, this does
  // not lock out an external writer between the comparison and replacement.
  replaceFile(p, content, prior, 0o600);
  agentLogRevisions.set(p, fileRevision(content));
  return true;
});

// ── Knowledge base IPC ──
ipcMain.handle('kb:available', () => knowledgeBaseAvailable());
ipcMain.handle('kb:root', () => knowledgeBaseRoot());

ipcMain.handle(
  'kb:push',
  (
    _e,
    payload: {
      tier: 'working' | 'episodic' | 'semantic' | 'procedural';
      kind: 'session_log' | 'template' | 'reference' | 'decision';
      title: string;
      body: string;
      frontmatter?: Record<string, unknown>;
    }
  ) => {
    if (!knowledgeBaseAvailable()) {
      return {
        ok: false,
        reason: knowledgeBaseRoot()
          ? 'Knowledge base not found at ' + knowledgeBaseRoot()
          : 'No knowledgeBasePath configured in settings.json'
      };
    }
    try {
      const root = knowledgeBaseRoot();
      const tierDir = join(root, 'memory', payload.tier);
      mkdirSync(tierDir, { recursive: true });
      const slug = slugify(payload.title);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `${stamp}-quill-${slug}.md`;
      const filepath = join(tierDir, filename);
      const front: Record<string, unknown> = {
        source: 'quill',
        kind: payload.kind,
        tier: payload.tier,
        created: new Date().toISOString(),
        ...(payload.frontmatter ?? {})
      };
      writeFileSync(filepath, buildMarkdown(front, payload.body));
      return { ok: true, path: filepath };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
);

ipcMain.handle(
  'kb:push-live',
  (
    _e,
    payload: {
      noteId: string;
      tier: 'working' | 'procedural';
      kind: 'session_log' | 'template';
      title: string;
      body: string;
      frontmatter?: Record<string, unknown>;
    }
  ) => {
    if (!knowledgeBaseAvailable()) {
      return {
        ok: false,
        reason: knowledgeBaseRoot()
          ? 'Knowledge base not found at ' + knowledgeBaseRoot()
          : 'No knowledgeBasePath configured in settings.json'
      };
    }
    if (!safeId(payload.noteId)) return { ok: false, reason: 'bad id' };
    try {
      const root = knowledgeBaseRoot();
      const tierDir = join(root, 'memory', payload.tier);
      mkdirSync(tierDir, { recursive: true });
      const prefix = payload.kind === 'template' ? 'quill-template' : 'quill-live';
      const filepath = join(tierDir, `${prefix}-${payload.noteId}.md`);
      const front: Record<string, unknown> = {
        source: 'quill',
        kind: payload.kind,
        tier: payload.tier,
        sync: 'live',
        updated: new Date().toISOString(),
        ...(payload.frontmatter ?? {})
      };
      writeFileSync(filepath, buildMarkdown(front, payload.body));
      // Only one live-sync mode is active per note. Retire the previous
      // mode after its replacement is written, leaving one-shot exports alone.
      const previous =
        payload.kind === 'template' && payload.tier === 'procedural'
          ? join(root, 'memory', 'working', `quill-live-${payload.noteId}.md`)
          : payload.kind === 'session_log' && payload.tier === 'working'
            ? join(root, 'memory', 'procedural', `quill-template-${payload.noteId}.md`)
            : null;
      if (previous && existsSync(previous)) {
        try {
          unlinkSync(previous);
        } catch (e) {
          return {
            ok: false,
            reason: `New live export saved, but the previous live copy could not be removed: ${e instanceof Error ? e.message : String(e)}`
          };
        }
      }
      return { ok: true, path: filepath };
    } catch (e) {
      return { ok: false, reason: `Could not write the live export: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
);

ipcMain.handle('kb:unlink-live', (_e, noteId: string) => {
  if (!safeId(noteId)) return { ok: false };
  if (!knowledgeBaseAvailable()) return { ok: true };
  try {
    const root = knowledgeBaseRoot();
    for (const tier of ['working', 'procedural']) {
      for (const prefix of ['quill-live', 'quill-template']) {
        const p = join(root, 'memory', tier, `${prefix}-${noteId}.md`);
        if (existsSync(p)) unlinkSync(p);
      }
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
});

// ── Shell IPC ──
ipcMain.handle('shell:open-external', (_e, url: string) => {
  if (typeof url !== 'string') return;
  if (!/^https?:\/\//i.test(url)) return;
  shell.openExternal(url);
});

ipcMain.handle('shell:reveal-user-data', () => {
  shell.openPath(userDataDir);
});

// ── Updater IPC ──
ipcMain.handle('updater:check', async () => {
  if (isDev) return { ok: false, reason: 'dev' };
  try {
    const result = await autoUpdater.checkForUpdates();
    return { ok: true, version: result?.updateInfo.version ?? null };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle('updater:restart', () => {
  autoUpdater.quitAndInstall();
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  migrateFromLegacyIfNeeded();
  createWindow();

  const registered = globalShortcut.register('CommandOrControl+Shift+Q', toggleMainWindow);
  if (!registered) console.warn('Failed to register global shortcut Ctrl+Shift+Q');

  if (!isDev) {
    autoUpdater.on('update-available', (info) => {
      mainWindow?.webContents.send('updater:status', { kind: 'available', version: info.version });
    });
    autoUpdater.on('download-progress', (progress) => {
      mainWindow?.webContents.send('updater:status', {
        kind: 'downloading',
        percent: Math.round(progress.percent)
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      mainWindow?.webContents.send('updater:status', { kind: 'ready', version: info.version });
    });
    autoUpdater.on('error', (err) => {
      mainWindow?.webContents.send('updater:status', { kind: 'error', message: err.message });
    });
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => undefined);
    }, 4000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
