import { buildMarkdown, parseMarkdown } from './frontmatter';
import type { ChatMessage } from './agent';
import type { Note } from '../types';

export async function loadAllNotes(): Promise<Note[]> {
  const ids = await window.quill.listNotes();
  const notes: Note[] = [];
  for (const id of ids) {
    const note = await readNote(id);
    // A listed note that cannot be opened is not an empty workspace.
    if (!note) throw new Error('A listed note could not be read');
    notes.push(note);
  }
  notes.sort((a, b) => b.updatedAt - a.updatedAt);
  return notes;
}

export async function readNote(id: string): Promise<Note | null> {
  const raw = await window.quill.readNote(id);
  if (raw === null) return null;
  const { meta, body, flatFields } = parseMarkdown(raw);
  const created = toMillis(meta['created']);
  const updated = toMillis(meta['updated']);
  const extraFlatFields = flatFields?.filter(({ key }) => !OWNED_NOTE_FIELDS.has(key)).map(({ line }) => line);
  return {
    id,
    ...(extraFlatFields?.length ? { extraFlatFields } : {}),
    title: String(meta['title'] ?? 'Untitled'),
    content: body,
    createdAt: created,
    updatedAt: updated,
    color: typeof meta['color'] === 'string' ? (meta['color'] as string) : undefined,
    pinned: meta['pinned'] === true,
    kind: typeof meta['kind'] === 'string' ? (meta['kind'] as 'note' | 'template') : 'note',
    tags: Array.isArray(meta['tags']) ? (meta['tags'] as string[]) : [],
    knowledgeBaseSync: readSyncMode(meta)
  };
}

// Legacy note meta key from v1, assembled at runtime. Read-only fallback; never written.
const LEGACY_SYNC_META_KEY = ['carto', 'graph', '_sync'].join('');
const OWNED_NOTE_FIELDS = new Set([
  'id', 'title', 'created', 'updated', 'kind', 'source', 'color',
  'pinned', 'tags', 'kb_sync', LEGACY_SYNC_META_KEY
]);

function readSyncMode(meta: Record<string, unknown>): 'off' | 'session' | 'template' {
  const value = meta['kb_sync'] ?? meta[LEGACY_SYNC_META_KEY];
  return value === 'session' || value === 'template' ? value : 'off';
}

export async function writeNote(note: Note): Promise<void> {
  const meta: Record<string, unknown> = {
    id: note.id,
    title: note.title,
    created: new Date(note.createdAt).toISOString(),
    updated: new Date(note.updatedAt).toISOString(),
    kind: note.kind ?? 'note',
    source: 'quill'
  };
  if (note.color) meta.color = note.color;
  if (note.pinned) meta.pinned = true;
  if (note.tags && note.tags.length > 0) meta.tags = note.tags;
  if (note.knowledgeBaseSync && note.knowledgeBaseSync !== 'off') meta.kb_sync = note.knowledgeBaseSync;
  if (!await window.quill.writeNote(note.id, buildMarkdown(meta, note.content, note.extraFlatFields))) {
    throw new Error('Note write rejected');
  }
}

export async function deleteNote(id: string): Promise<{ logCleanupFailed: boolean }> {
  return window.quill.deleteNote(id);
}

export async function readAgentLog(noteId: string): Promise<ChatMessage[]> {
  const raw = await window.quill.readAgentLog(noteId);
  if (!raw) return [];
  const { meta, body } = parseMarkdown(raw);
  return parseAgentLog(body, meta.agent_log_format === ESCAPED_AGENT_LOG);
}

export async function writeAgentLog(
  noteId: string,
  noteTitle: string,
  messages: ChatMessage[]
): Promise<void> {
  const meta: Record<string, unknown> = {
    note_id: noteId,
    note_title: noteTitle,
    source: 'quill',
    kind: 'agent_log',
    agent_log_format: ESCAPED_AGENT_LOG,
    updated: new Date().toISOString()
  };
  const body = serializeAgentLog(messages);
  if (!await window.quill.writeAgentLog(noteId, buildMarkdown(meta, body))) {
    throw new Error('Agent log write rejected');
  }
}

const ESCAPED_AGENT_LOG = 'escaped-markdown-v1';
const MSG_HEADING = /^## (.+?) — (user|agent)(?:\s*\(([^)]+)\))?$/;

function needsHeadingEscape(line: string): boolean {
  return line.startsWith('\\') || MSG_HEADING.test(line);
}

export function parseAgentLog(body: string, escaped = false): ChatMessage[] {
  const lines = body.split('\n');
  const messages: ChatMessage[] = [];
  let current: { role: 'user' | 'assistant'; content: string[]; ts?: number } | null = null;
  for (const line of lines) {
    const m = line.match(MSG_HEADING);
    if (m) {
      if (current) messages.push(finishMessage(current, escaped));
      const parsed = Date.parse(m[1]);
      current = {
        role: m[2] === 'user' ? 'user' : 'assistant',
        content: [],
        ts: isNaN(parsed) ? undefined : parsed
      };
    } else if (current) {
      // Only versioned logs interpret a backslash as framing.
      const bodyLine = escaped && line.startsWith('\\') && needsHeadingEscape(line.slice(1))
        ? line.slice(1) : line;
      current.content.push(bodyLine);
    }
  }
  if (current) messages.push(finishMessage(current, escaped));
  // Whitespace-only turns are not usable conversation entries.
  return messages.filter((m) => m.content.trim().length > 0);
}

function finishMessage(current: {
  role: 'user' | 'assistant';
  content: string[];
  ts?: number;
}, escaped: boolean): ChatMessage {
  const lines = current.content;
  // The versioned writer inserts exactly one empty line after the heading
  // and one at the end of each record (also for the final record). Remove
  // only that framing; edge whitespace can be part of the message Markdown.
  // Keep the historical interpretation of legacy/noncanonical records.
  const content = escaped && lines.length >= 2 && lines[0] === '' && lines.at(-1) === ''
    ? lines.slice(1, -1).join('\n')
    : lines.join('\n').trim();
  return { role: current.role, content, ts: current.ts };
}

export function serializeAgentLog(messages: ChatMessage[]): string {
  const parts: string[] = [];
  for (const m of messages) {
    // Preserve each message's own timestamp so on-disk headers reflect when
    // the message was sent, not when the log was last rewritten.
    const stamp = new Date(m.ts ?? Date.now()).toISOString();
    const header = m.role === 'user' ? `## ${stamp} — user` : `## ${stamp} — agent`;
    const content = m.content.replace(/\r\n?/g, '\n').split('\n')
      .map(line => needsHeadingEscape(line) ? '\\' + line : line).join('\n');
    parts.push(header, '', content, '');
  }
  return parts.join('\n');
}

function toMillis(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const d = Date.parse(v);
    if (!isNaN(d)) return d;
  }
  return Date.now();
}
