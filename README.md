# Quill

A sharper notepad for Windows. Quill is a small Electron app for working on several notes at once: split or grid panes with independent tabs per pane, an inline calculator that resolves math as you type, an optional agent panel that streams Claude answers about the active note, and auto-update from GitHub releases. It stays out of the way: frameless, always-on-top when pinned, and summonable from any app with a global shortcut.

![Quill with a vertical split and the inline calculator](docs/screenshot.png)

## Features

- **Split panes.** Vertical, horizontal, or a 2x2 grid, all resizable. Drag a tab to a pane edge to split in that direction.
- **Tabs per pane.** Each pane keeps its own tabs and active note. Right-click a tab for colors and pinning; pinned tabs stick left.
- **Always-on-top pin.** Hover Quill over any app. The pin rotates and glows amber when active.
- **Global summon.** `Ctrl+Shift+Q` shows or hides the window from anywhere in Windows.
- **Inline calculator.** Type `150+200+50=` and it resolves in place to `150+200+50= 400`. Backed by mathjs: parentheses, `%`, `^`, decimals, comma-grouped amounts (`1,200+50= 1250`) and scientific notation. Pasted math symbols work too: `36÷3−2×4= 4`. Continue from a result like `1e-7` by typing `*2=` to get `2e-7`.
- **Autocorrect.** Local and dictionary-based, fires on word boundaries. It skips capitalized words, codes, address and path fragments (after `@`, `www.`, `/`, or `\` in the same token), and any word you've spelled the same way elsewhere in the note. `Ctrl+Z` within 5 seconds undoes just the correction if you haven’t edited the text or switched notes since.
- **Markdown preview.** Toggle any pane between edit and rendered view. Returning from Preview on the same note preserves native editor undo and redo. Output is sanitized with DOMPurify before rendering.
- **Search.** `Ctrl+F` searches all notes and agent conversations together and jumps to the match.
- **Agent panel.** Read and search saved conversations without an API key. To send messages, paste your Anthropic API key and ask about the active note; replies stream in token by token. The key is stored locally and requests go only to the Anthropic API. The only context sent is the active note and your conversation. Stop or close the agent pane to end the local stream while keeping reply text already received.
- **Autosave.** Every keystroke, debounced, one Markdown file per note. An edit replaces the last saved Markdown only after the new file has been written. If saving fails, Quill keeps the last saved file and shows a toast; fix the write problem and retry closing while the editor still has your edit. Quill refuses to save symbolic links, hard-linked notes, and non-regular files. If the note changed or disappeared on disk after Quill loaded it, autosave won't replace or recreate it. Your edit stays open so you can copy it to a separate note or file. Closing remains blocked while the conflicting edit is unsaved. Quill does not merge edits or lock out other editors. Delete also rejects a changed or externally removed note and keeps its tab and unsaved draft. A never-saved draft can still be discarded. If only agent-log cleanup fails after the note is removed, Quill reports that separately. The revision comparison is not an atomic lock against another process replacing the file immediately before deletion.
- **Auto-update.** Packaged builds check GitHub releases, download in the background, and offer a one-click restart.
- **Optional knowledge-base export.** Set `knowledgeBasePath` in `settings.json` to a folder containing a `memory/` directory and a title-bar menu appears for pushing or live-syncing notes into it as Markdown. Off by default. Switching live-sync modes replaces the previous live export after the new one is written; one-time exports are kept.

## Keyboard

| Shortcut | Action |
|----------|--------|
| `Ctrl+N` | New note in the focused pane, with its title ready to type |
| `Enter` in a note title | Move to the body in the same pane when the editor is visible |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab in the focused pane, wrapping in visible order (pinned first) |
| `Ctrl+W` | Close the focused tab only if the same note is open in another pane. To delete a note, click × on its last tab. |
| `Ctrl+\` | Toggle vertical split |
| `Ctrl+-` | Toggle horizontal split |
| `Ctrl+G` | Toggle 2x2 grid |
| `Ctrl+F` / `Ctrl+Shift+F` | Search notes and agent history. Use ↑/↓ to navigate, Enter to open a result, or Esc to return to your selection. |
| `Ctrl+K` | Toggle agent panel |
| `Ctrl+P` | Toggle pin (always-on-top) |
| `Ctrl+Shift+Q` | Summon or hide Quill (global) |

## Run

Requires Node 22 (the version CI uses) and npm.

```bash
npm install
npm run dev         # hot-reload dev mode
```

Checks:

```bash
npm run typecheck   # tsc --noEmit
node --test         # in-memory note storage and search
npm run build       # bundle main, preload, and renderer
```

## Build the Windows installer

```bash
npm run dist:win
```

This produces the NSIS installer at `release/Quill-Setup-<version>.exe`, plus an unpacked build at `release/win-unpacked/Quill.exe`. electron-builder needs symlink privileges to unpack its signing tooling, so run this with Windows Developer Mode enabled or from an elevated shell. Without that privilege the unpacked `Quill.exe` still builds; only the installer step fails.

## Storage

Everything lives in `%APPDATA%\Quill`:

- `notes/<id>.md`: one UTF-8 Markdown file per note, with optional UTF-8 BOM
  and YAML frontmatter (title, timestamps, color). If a note has invalid UTF-8,
  Quill leaves the original bytes alone; repair its encoding outside Quill,
  then select **Retry**. Edits preserve unrecognized flat frontmatter fields
  (their source lines and relative order) in the local note.
- `agent-log/<id>.md`: the agent conversation for each note, timestamped per message.
  Saved Quill logs escape message lines that look like transcript headings and preserve message indentation, line breaks, and trailing spaces on reopen. Legacy logs are read as before and use Quill’s versioned format the next time Quill saves them.
  A failed transcript write leaves the last on-disk log intact. Autosave and **Clear conversation** refuse to replace an externally changed log, recreate a removed one, or overwrite a file that appeared where no log existed at load time.
  If an appended turn cannot be saved, select and copy the unsaved text from the open Agent panel before reconciling the files. Normal Close retries the pending save without resending, and stays blocked if the conflict persists. If you have the original version and want to restore it to retry, first keep the external version in a separate file. Unsaved text remains in memory only; a forced exit can lose it. Quill does not merge transcripts or lock out other editors between comparing and replacing the file.
- `settings.json`: window bounds, layout, and the Anthropic API key. The key is stored in plaintext, so treat the folder as sensitive.

If a saved note cannot be read on startup, Quill shows a recovery screen
instead of opening an empty workspace. Check that the data folder and note
files are available, then choose **Retry** to reopen the saved workspace.
If Quill cannot load `settings.json` at startup, it leaves the file intact
and waits for you to repair or restore it before **Retry** opens the workspace.
A missing settings file is treated as a new workspace.
If Quill cannot save changes to the layout or open tabs, it keeps the
window open on a normal close. Make the data folder and regular
`settings.json` file writable, then close again to retry.

Delete the folder to reset the app. Versions before 1.0 used a single `quill-data.json`; it migrates automatically on first launch.

## Privacy

The editor uses installed fonts and does not download UI fonts. The optional
agent sends the active note and conversation to Anthropic under your key.
Packaged builds check GitHub for updates. Previewing Markdown can fetch
images linked in the note; opening an external link uses your browser.
The editor and built-in tools otherwise work offline.

## Status

Maintained personal tool. Windows is the packaged and tested target; macOS and Linux are untested.

## Stack

Electron 33, electron-vite, React 18, TypeScript, Tailwind, mathjs, marked + DOMPurify, @anthropic-ai/sdk, electron-updater.

## License

MIT. See [LICENSE](LICENSE).
