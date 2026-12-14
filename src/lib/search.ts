import type { Note } from '../types';
import type { ChatMessage } from './agent';

export interface SearchHit {
  noteId: string;
  noteTitle: string;
  position: number;
  snippet: string;
  matchStart: number;
  matchLength: number;
  field: 'title' | 'content' | 'agent';
  agentIndex?: number;
}

export function searchEverything(
  notes: Note[],
  agentLogs: Record<string, ChatMessage[]>,
  query: string,
  maxResults = 80
): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  // Match the original string: lowercasing can expand characters like İ
  // and shift every subsequent editor offset. Search terms are literal.
  const needle = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const hits: SearchHit[] = [];

  for (const note of notes) {
    const title = note.title || 'Untitled';
    const titleIdx = title.search(needle);
    if (titleIdx !== -1) {
      hits.push({
        noteId: note.id,
        noteTitle: title,
        position: titleIdx,
        snippet: title,
        matchStart: titleIdx,
        matchLength: q.length,
        field: 'title'
      });
    }
    pushHitsInText(hits, note.id, title, note.content, needle, 'content');
    if (hits.length >= maxResults) return hits.slice(0, maxResults);
  }

  for (const note of notes) {
    const msgs = agentLogs[note.id] ?? [];
    msgs.forEach((m, i) => {
      pushHitsInText(hits, note.id, note.title || 'Untitled', m.content, needle, 'agent', i);
      if (hits.length >= maxResults) return;
    });
    if (hits.length >= maxResults) return hits.slice(0, maxResults);
  }

  return hits.slice(0, maxResults);
}

function pushHitsInText(
  hits: SearchHit[],
  noteId: string,
  noteTitle: string,
  text: string,
  needle: RegExp,
  field: 'content' | 'agent',
  agentIndex?: number
): void {
  let count = 0;
  for (const match of text.matchAll(needle)) {
    const idx = match.index;
    const needleLen = match[0].length;
    const sniff = extractSnippet(text, idx, needleLen);
    hits.push({
      noteId,
      noteTitle,
      position: idx,
      snippet: sniff.text,
      matchStart: sniff.matchStart,
      matchLength: needleLen,
      field,
      agentIndex
    });
    if (++count === 5) break;
  }
}

function extractSnippet(content: string, matchIdx: number, matchLen: number) {
  const window = 40;
  const start = Math.max(0, matchIdx - window);
  const end = Math.min(content.length, matchIdx + matchLen + window);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < content.length ? '…' : '';
  // The result row collapses whitespace visually; keep source offsets intact.
  const slice = content.slice(start, end);
  const matchStart = prefix.length + (matchIdx - start);
  return { text: prefix + slice + suffix, matchStart };
}
