import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isCompositionKey } from '../lib/keyboard';
import { FileText, MessageSquare, Search, X } from 'lucide-react';
import type { Note } from '../types';
import type { ChatMessage } from '../lib/agent';
import { searchEverything, type SearchHit } from '../lib/search';

interface Props {
  notes: Note[];
  agentLogs: Record<string, ChatMessage[]>;
  onPick: (hit: SearchHit) => void;
  onClose: () => void;
}

export default function SearchOverlay({ notes, agentLogs, onPick, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const hits = useMemo(
    () => searchEverything(notes, agentLogs, query),
    [notes, agentLogs, query]
  );

  // Let Chromium contain Tab focus and return to the editor on dismissal.
  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const previous = document.activeElement;
    // Chromium can reset the selection when closing a modal.
    const editor = previous instanceof HTMLTextAreaElement || previous instanceof HTMLInputElement
      ? previous
      : null;
    const start = editor?.selectionStart;
    const end = editor?.selectionEnd;
    const direction = editor?.selectionDirection;
    dialog.showModal();
    return () => {
      dialog.close();
      if (editor && document.activeElement === editor && start != null && end != null) {
        editor.setSelectionRange(start, end, direction ?? undefined);
      }
    };
  }, []);

  useLayoutEffect(() => {
    // Section headings are not search results.
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, hits]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isCompositionKey(e.nativeEvent)) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, Math.max(0, hits.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hits[selected]) {
        onPick(hits[selected]);
        onClose();
      }
    }
  };

  const noteHits = hits.filter((h) => h.field !== 'agent');
  const agentHits = hits.filter((h) => h.field === 'agent');

  return (
    <dialog
      ref={dialogRef}
      aria-label="Search"
      className="fixed inset-0 m-0 w-full h-full max-w-none max-h-none p-0 border-0 flex items-start justify-center pt-16 bg-transparent backdrop:bg-black/40 no-drag"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        className="w-[620px] max-w-[92vw] bg-ink-800 border border-ink-600 rounded-md shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3 py-2 border-b border-ink-700">
          <Search size={14} className="text-paper-200/60" />
          <input
            role="combobox"
            aria-label="Search notes and agent history"
            aria-autocomplete="list"
            aria-controls="search-results"
            aria-expanded={hits.length > 0}
            aria-activedescendant={hits[selected] ? `search-hit-${selected}` : undefined}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search notes + agent history…"
            className="flex-1 bg-transparent text-paper-50 outline-none text-sm placeholder:text-paper-200/40"
          />
          <span role="status" className="text-[10px] font-mono text-paper-200/50">
            {query
              ? `${hits.length} hit${hits.length === 1 ? '' : 's'}${agentHits.length ? ` · ${agentHits.length} agent` : ''}`
              : 'esc to close'}
          </span>
          <button
            type="button"
            aria-label="Close search"
            onClick={onClose}
            className="text-paper-200/60 hover:text-paper-50 transition-colors"
          >
            <X size={14} />
          </button>
        </div>

        {query && hits.length === 0 && (
          <div className="px-4 py-6 text-center text-xs text-paper-200/50 font-mono">
            no matches
          </div>
        )}
        <div
          ref={listRef}
          id="search-results"
          role="listbox"
          aria-label="Search results"
          hidden={!hits.length}
          className="max-h-[60vh] overflow-y-auto"
        >
          {noteHits.length > 0 && (
            <GroupHeader label="NOTES" />
          )}
          {hits
            .map((h, i) => ({ hit: h, origIdx: i }))
            .filter(({ hit }) => hit.field !== 'agent')
            .map(({ hit, origIdx }) => (
              <HitRow
                key={`${hit.noteId}-${hit.position}-${hit.field}-${hit.agentIndex ?? ''}`}
                index={origIdx}
                hit={hit}
                active={origIdx === selected}
                onHover={() => setSelected(origIdx)}
                onClick={() => {
                  onPick(hit);
                  onClose();
                }}
              />
            ))}
          {agentHits.length > 0 && <GroupHeader label="AGENT CONVERSATIONS" />}
          {hits
            .map((h, i) => ({ hit: h, origIdx: i }))
            .filter(({ hit }) => hit.field === 'agent')
            .map(({ hit, origIdx }) => (
              <HitRow
                key={`${hit.noteId}-${hit.position}-${hit.field}-${hit.agentIndex ?? ''}`}
                index={origIdx}
                hit={hit}
                active={origIdx === selected}
                onHover={() => setSelected(origIdx)}
                onClick={() => {
                  onPick(hit);
                  onClose();
                }}
              />
            ))}
        </div>
      </div>
    </dialog>
  );
}

function GroupHeader({ label }: { label: string }) {
  return (
    <div className="px-3 py-1.5 bg-ink-900 border-b border-ink-700/50 text-[10px] font-mono tracking-[0.18em] text-paper-300">
      {label}
    </div>
  );
}

function HitRow({
  index,
  hit,
  active,
  onHover,
  onClick
}: {
  index: number;
  hit: SearchHit;
  active: boolean;
  onHover: () => void;
  onClick: () => void;
}) {
  const Icon = hit.field === 'agent' ? MessageSquare : FileText;
  return (
    <button
      type="button"
      onClick={onClick}
      id={`search-hit-${index}`}
      role="option"
      aria-selected={active}
      tabIndex={-1}
      onMouseMove={onHover}
      className={
        'w-full text-left px-3 py-2 border-b border-ink-700/50 transition-colors block ' +
        (active ? 'bg-ink-700' : 'hover:bg-ink-700/50')
      }
    >
      <div className="flex items-center justify-between mb-1 gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon size={11} className={hit.field === 'agent' ? 'text-amber-400/80' : 'text-paper-300'} />
          <span className="text-xs text-paper-50 font-medium truncate">{hit.noteTitle}</span>
        </div>
        <span className="text-[10px] font-mono text-paper-200/60 flex-shrink-0">
          {hit.field === 'title' ? 'title' : hit.field === 'agent' ? 'agent' : `@${hit.position}`}
        </span>
      </div>
      <div className="text-[12px] text-paper-200 font-mono leading-snug flex whitespace-nowrap overflow-hidden">
        {renderSnippet(hit)}
      </div>
    </button>
  );
}

function renderSnippet(hit: SearchHit) {
  const { snippet, matchStart, matchLength } = hit;
  const before = snippet.slice(0, matchStart).replace(/\s+/g, ' ');
  const match = snippet.slice(matchStart, matchStart + matchLength);
  const after = snippet.slice(matchStart + matchLength).replace(/\s+/g, ' ');
  return (
    <>
      {/* Keep the match visible first, then show the closest context on each side. */}
      <span className="flex justify-end overflow-hidden">
        <span className="shrink-0 whitespace-pre">{before}</span>
      </span>
      <span className="shrink-0 max-w-full truncate bg-amber-500/40 text-paper-50 px-0.5 rounded-sm">{match}</span>
      <span className="overflow-hidden text-ellipsis whitespace-pre">{after}</span>
    </>
  );
}
