import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isCompositionKey } from '../lib/keyboard';
import clsx from 'clsx';
import type { Note, ScrollSignal } from '../types';
import { findExpressionBeforeCursor, tryEvaluate } from '../lib/calculator';
import {
  autoCorrectBeforeBoundary,
  isWordBoundary,
  undoAutoCorrection,
  type CorrectionUndo
} from '../lib/autocorrect';

interface Props {
  note: Note;
  onChange: (updates: Partial<Note>) => void;
  scrollSignal?: ScrollSignal;
  bodyOverride?: React.ReactNode;
  focusTitleSignal?: number;
}

export default function Editor({
  note,
  onChange,
  scrollSignal,
  bodyOverride,
  focusTitleSignal
}: Props) {
  const counts = useMemo(() => {
    if (bodyOverride) return null;
    const chars = characterCount(note.content);
    const words = wordCount(note.content);
    return `${chars} ${chars === 1 ? 'char' : 'chars'} · ${words} ${words === 1 ? 'word' : 'words'}`;
  }, [note.content, bodyOverride]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const readingPlace = useRef<{
    id: string;
    text: string;
    start: number;
    end: number;
    direction: HTMLTextAreaElement['selectionDirection'];
    top: number;
  } | null>(null);

  // React detaches the ref before removing the textarea for preview. Capture
  // the live selection and scroll then, not after the element is offscreen.
  const attachEditor = useCallback((editor: HTMLTextAreaElement | null) => {
    const previous = textareaRef.current;
    textareaRef.current = editor;
    // Blank notes can also unmount the body to show the start screen. Don't
    // steal focus from the title field when the user starts naming one.
    if (!editor && previous && previous.value.trim()) {
      readingPlace.current = {
        id: note.id,
        text: previous.value,
        start: previous.selectionStart,
        end: previous.selectionEnd,
        direction: previous.selectionDirection,
        top: previous.scrollTop
      };
      return;
    }
    const place = readingPlace.current;
    readingPlace.current = null;
    // A tab switch or an edit in another pane invalidates those offsets.
    if (!editor || !place || place.id !== note.id || place.text !== editor.value) return;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(place.start, place.end, place.direction);
    editor.scrollTop = place.top;
  }, [note.id]);

  const titleRef = useRef<HTMLInputElement>(null);
  const [flash, setFlash] = useState(false);
  const lastSignalToken = useRef<number | undefined>(undefined);
  const lastFocusToken = useRef<number | undefined>(undefined);
  const lastNoteIdRef = useRef(note.id);
  const lastCorrectionRef = useRef<CorrectionUndo | null>(null);

  useEffect(() => {
    const last = lastCorrectionRef.current;
    if (last && (last.noteId !== note.id || last.correctedText !== note.content)) {
      lastCorrectionRef.current = null;
    }
  }, [note.id, note.content]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 650);
    return () => clearTimeout(t);
  }, [flash]);

  // When switching to a different note that's empty, focus the title input.
  useEffect(() => {
    if (lastNoteIdRef.current === note.id) return;
    lastNoteIdRef.current = note.id;
    if (!note.title && !note.content) {
      requestAnimationFrame(() => titleRef.current?.focus());
    }
  }, [note.id, note.title, note.content]);

  // Explicit focus-title request (from double-click on tab, etc.)
  useEffect(() => {
    if (focusTitleSignal === undefined) return;
    if (focusTitleSignal === lastFocusToken.current) return;
    lastFocusToken.current = focusTitleSignal;
    const el = titleRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [focusTitleSignal]);

  useEffect(() => {
    if (!scrollSignal || scrollSignal.token === lastSignalToken.current) return;
    lastSignalToken.current = scrollSignal.token;
    if (scrollSignal.field === 'title') {
      const title = titleRef.current;
      title?.focus();
      title?.setSelectionRange(scrollSignal.position, scrollSignal.position);
      return;
    }
    const ta = textareaRef.current;
    if (!ta) return;
    ta.focus();
    ta.selectionStart = scrollSignal.position;
    ta.selectionEnd = scrollSignal.position;
    if (ta.scrollHeight <= ta.clientHeight) return;

    // Count visual rows, not just newlines. Measure the prefix in an
    // offscreen copy with the same font, pane width and scrollbar gutter.
    const probe = ta.cloneNode(false) as HTMLTextAreaElement;
    probe.style.cssText = 'visibility: hidden; height: 0; overflow-y: scroll';
    probe.spellcheck = false;
    probe.value = ta.value.slice(0, scrollSignal.position + 1);
    ta.after(probe);
    try {
      const style = getComputedStyle(ta);
      const rowCenter = probe.scrollHeight - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight) / 2;
      ta.scrollTop = rowCenter - ta.clientHeight / 2;
    } finally {
      probe.remove();
    }
  }, [scrollSignal]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (isCompositionKey(e.nativeEvent)) return;

      // Ctrl+Z within 5s of an autocorrect → undo just the correction.
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === 'z' || e.key === 'Z')
      ) {
        const last = lastCorrectionRef.current;
        lastCorrectionRef.current = null;
        if (!last) return;
        const undo = undoAutoCorrection(last, note.id, e.currentTarget.value, Date.now());
        if (!undo) return;

        e.preventDefault();
        onChange({ content: undo.newText });
        requestAnimationFrame(() => {
          textareaRef.current?.setSelectionRange(undo.newCursor, undo.newCursor);
        });
        return;
      }

      // Inline calculator: 4+5+6=  →  4+5+6= 15
      if (e.key === '=' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        const ta = e.currentTarget;
        const cursor = ta.selectionStart;
        if (cursor !== ta.selectionEnd) return;

        const found = findExpressionBeforeCursor(ta.value, cursor);
        if (!found) return;
        const result = tryEvaluate(found.expr);
        if (result === null) return;

        e.preventDefault();
        const before = ta.value.slice(0, cursor);
        const after = ta.value.slice(cursor);
        const insertion = `= ${result}`;
        const newValue = before + insertion + after;
        onChange({ content: newValue });
        const newCursor = cursor + insertion.length;
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = newCursor;
            textareaRef.current.selectionEnd = newCursor;
            textareaRef.current.focus();
          }
        });
        setFlash(true);
        return;
      }

      // Autocorrect on word boundary
      const isBoundaryKey =
        (e.key.length === 1 && isWordBoundary(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) ||
        (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
      if (isBoundaryKey) {
        const ta = e.currentTarget;
        const cursor = ta.selectionStart;
        if (cursor !== ta.selectionEnd) return;
        const correction = autoCorrectBeforeBoundary(ta.value, cursor);
        if (!correction) return;

        e.preventDefault();
        const inserted = e.key === 'Enter' ? '\n' : e.key;
        const next =
          correction.newText.slice(0, correction.newCursor) +
          inserted +
          correction.newText.slice(correction.newCursor);
        onChange({ content: next });
        const finalCursor = correction.newCursor + inserted.length;
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = finalCursor;
            textareaRef.current.selectionEnd = finalCursor;
            textareaRef.current.focus();
          }
        });
        lastCorrectionRef.current = {
          from: correction.from,
          to: correction.to,
          start: correction.start,
          noteId: note.id,
          correctedText: next,
          time: Date.now()
        };
      }
    },
    [note.id, onChange]
  );

  return (
    <div className="flex flex-col h-full min-h-0 bg-ink-900 relative">
      <div className="px-4 py-2 border-b border-ink-800 bg-ink-900 no-drag">
        <input
          ref={titleRef}
          type="text"
          value={note.title}
          onChange={(e) => onChange({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || isCompositionKey(e.nativeEvent) ||
                e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
            const editor = textareaRef.current;
            if (!editor) return; // Start screen or Markdown preview
            e.preventDefault();
            editor.focus();
          }}
          placeholder="Title this note…"
          spellCheck
          data-quill-title-for={note.id}
          className="w-full bg-transparent text-paper-50 text-sm font-medium outline-none placeholder:text-paper-200/40 tracking-tight"
        />
      </div>
      <div className="flex-1 min-h-0 relative">
        {bodyOverride ?? (
          <textarea
            ref={attachEditor}
            value={note.content}
            onChange={(e) => onChange({ content: e.target.value })}
            onKeyDown={handleKeyDown}
            placeholder="Start typing. Try 4+5= inline."
            spellCheck
            className={clsx(
              'absolute inset-0 w-full h-full px-4 py-3 bg-transparent text-paper-100 resize-none outline-none font-mono text-[13px] leading-[1.6] placeholder:text-paper-200/30 transition-colors duration-500',
              flash && 'bg-amber-500/10'
            )}
          />
        )}
      </div>
      {!bodyOverride && (
        <div className="px-4 py-1 border-t border-ink-800 flex items-center justify-between text-[10px] text-paper-200/60 font-mono no-drag">
          <span>{counts}</span>
          <span>edited {formatTime(note.updatedAt)}</span>
        </div>
      )}
    </div>
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Display user-perceived characters; textarea offsets still use UTF-16.
function characterCount(text: string): number {
  if (!/[^\x00-\x7f]|\r\n/.test(text)) return text.length;
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
