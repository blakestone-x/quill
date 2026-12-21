import { useCallback, useEffect, useRef, useState } from 'react';
import { isCompositionKey } from '../lib/keyboard';
import { Key, Send, Sparkles, StopCircle, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { buildSystemPrompt, streamChat, DEFAULT_MODEL, type ChatMessage } from '../lib/agent';
import type { SearchHit } from '../lib/search';

interface Props {
  searchHit: SearchHit | null;
  onResumeChat: () => void;
  noteId: string;
  context: string;
  contextTitle: string;
  messages: ChatMessage[];
  onChangeMessages: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onClearMessages: () => void;
  width: number;
  onResize: (w: number) => void;
  onClose: () => void;
}

export default function AgentPanel({
  searchHit,
  onResumeChat,
  noteId,
  context,
  contextTitle,
  messages,
  onChangeMessages,
  onClearMessages,
  width,
  onResize,
  onClose
}: Props) {
  const [apiKey, setApiKey] = useState('');
  const [keyLoaded, setKeyLoaded] = useState(false);
  // Drafts belong to notes, not the shared panel. Never persist or sync them.
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const input = drafts.get(noteId) ?? '';
  const setInput = (text: string) => {
    setDrafts((prev) => {
      const next = new Map(prev);
      if (text) next.set(noteId, text);
      else next.delete(noteId);
      return next;
    });
  };
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null);
  const busy = pendingNoteId !== null;
  const [error, setError] = useState<{ noteId: string; message: string } | null>(null);
  const draggingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const matchRef = useRef<HTMLElement>(null);
  const activeRequest = useRef<{ controller: AbortController; dropBlank: () => void } | null>(null);

  const stopRequest = useCallback(() => {
    const request = activeRequest.current;
    if (!request) return;
    // Disown the request before abort: its callbacks may run after a new send.
    activeRequest.current = null;
    request.controller.abort();
    request.dropBlank();
  }, []);

  useEffect(() => stopRequest, [stopRequest]);

  useEffect(() => {
    (async () => {
      const k = await window.quill.getStore<string>('apiKey');
      if (k) setApiKey(k);
      setKeyLoaded(true);
    })();
  }, []);

  useEffect(() => {
    const onUp = () => {
      draggingRef.current = false;
    };
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const w = window.innerWidth - e.clientX;
      onResize(Math.max(280, Math.min(720, w)));
    };
    window.addEventListener('mouseup', onUp);
    window.addEventListener('mousemove', onMove);
    return () => {
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('mousemove', onMove);
    };
  }, [onResize]);

  useEffect(() => {
    // A search may open the panel before its saved settings have loaded.
    // Don't let incoming tokens pull the selected passage out of view.
    if (searchHit) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy, searchHit, keyLoaded]);

  useEffect(() => {
    const match = matchRef.current;
    if (!match) return;
    scrollRef.current?.focus({ preventScroll: true });
    match.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [searchHit, keyLoaded]);

  const saveKey = async (k: string) => {
    const trimmed = k.trim();
    setApiKey(trimmed);
    if (trimmed) await window.quill.setStore('apiKey', trimmed);
    else await window.quill.deleteStore('apiKey');
  };

  const cancel = () => {
    stopRequest();
    setPendingNoteId(null);
  };

  const send = async () => {
    const prompt = input.trim();
    if (!prompt || !apiKey || activeRequest.current) return;
    const controller = new AbortController();
    const placeholder: ChatMessage = { role: 'assistant', content: '', ts: Date.now() };
    // Once text arrives the reducer replaces the placeholder with a new
    // message. Removing only the original object keeps any partial reply.
    let hasText = false;
    const dropBlank = () => {
      if (!hasText) onChangeMessages((prev) => prev.filter((turn) => turn !== placeholder));
    };
    const request = { controller, dropBlank };
    activeRequest.current = request;
    const isCurrent = () => activeRequest.current === request;
    const finish = () => {
      activeRequest.current = null;
      setPendingNoteId(null);
      dropBlank();
    };

    onResumeChat();
    const userMsg: ChatMessage = { role: 'user', content: prompt, ts: Date.now() };
    onChangeMessages((prev) => [...prev, userMsg, placeholder]);
    setInput('');
    setPendingNoteId(noteId);
    setError(null);
    const priorMessages = [...messages, userMsg];
    const system = buildSystemPrompt(contextTitle, context);

    await streamChat(apiKey, priorMessages, system, {
      signal: controller.signal,
      onDelta: (text) => {
        if (!isCurrent() || !text) return;
        hasText = true;
        onChangeMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, content: last.content + text };
          }
          return next;
        });
      },
      onDone: () => {
        if (isCurrent()) finish();
      },
      onError: (e) => {
        if (!isCurrent()) return;
        setError({ noteId, message: e.message });
        finish();
      }
    });
  };

  if (!keyLoaded) return null;

  return (
    <div className="border-l border-ink-700 bg-ink-800 flex flex-shrink-0" style={{ width }}>
      <div
        onMouseDown={() => {
          draggingRef.current = true;
        }}
        className="w-[3px] cursor-col-resize bg-ink-700 hover:bg-amber-500 active:bg-amber-400 transition-colors no-drag"
      />
      <div className="flex-1 flex flex-col min-w-0">
        <div className="h-9 border-b border-ink-700 flex items-center justify-between px-3 no-drag">
          <div className="flex items-center gap-2 text-[11px]">
            <Sparkles
              size={12}
              className={clsx('transition-colors', busy ? 'text-amber-400 animate-pulse' : 'text-amber-400')}
            />
            <span className="font-mono text-paper-200 tracking-[0.18em]">AGENT</span>
            <span className="text-paper-300 font-mono text-[10px]">{DEFAULT_MODEL}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-paper-200 hover:text-paper-50 transition-colors"
            title="Close"
          >
            <X size={14} />
          </button>
        </div>

        {(apiKey || messages.length > 0) && (
          <>
            <div
              ref={scrollRef}
              role="region"
              aria-label="Agent conversation"
              tabIndex={0}
              className="flex-1 overflow-y-auto px-3 py-3 space-y-3 text-[13px] min-h-0 selectable"
            >
              {messages.length === 0 && (
                <div className="text-paper-200/60 text-xs leading-relaxed">
                  Ask about <span className="text-amber-400">"{contextTitle || 'this note'}"</span>{' '}
                  — summarize, extract action items, draft a follow-up, spot contradictions.
                  Conversation persists with this note.
                </div>
              )}
              {messages.map((m, i) => (
                <div key={i} className="space-y-1">
                  <div
                    className={clsx(
                      'text-[10px] font-mono tracking-[0.18em]',
                      m.role === 'user' ? 'text-amber-400' : 'text-paper-300'
                    )}
                  >
                    {m.role === 'user' ? 'YOU' : 'AGENT'}
                  </div>
                  <div className="whitespace-pre-wrap leading-relaxed text-paper-100 selectable">
                    {searchHit?.agentIndex === i ? (
                      <>
                        {m.content.slice(0, searchHit.position)}
                        <mark ref={matchRef} className="bg-amber-500/40 text-paper-50">
                          {m.content.slice(searchHit.position, searchHit.position + searchHit.matchLength)}
                        </mark>
                        {m.content.slice(searchHit.position + searchHit.matchLength)}
                      </>
                    ) : m.content}
                    {pendingNoteId === noteId && i === messages.length - 1 && m.role === 'assistant' && (
                      <span className="inline-block w-1.5 h-3.5 bg-amber-400 ml-0.5 align-middle animate-pulse" />
                    )}
                  </div>
                </div>
              ))}
              {error?.noteId === noteId && (
                <div className="text-red-400 text-xs font-mono whitespace-pre-wrap">{error.message}</div>
              )}
            </div>

            <div
              className="border-t border-ink-700 px-2 pt-2 text-xs text-paper-200 truncate"
              title={contextTitle || 'Untitled'}
            >
              Note: <span className="text-amber-400">{contextTitle || 'Untitled'}</span>
            </div>
          </>
        )}

        {apiKey ? (
          <>
            <div className="p-2 flex gap-2 no-drag">
              <textarea
                key={noteId}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  // Enter may confirm an IME candidate, not submit the note and draft.
                  if (isCompositionKey(e.nativeEvent)) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Ask about this note…"
                rows={2}
                disabled={busy}
                className="flex-1 bg-ink-900 border border-ink-700 rounded px-2 py-1.5 text-[13px] text-paper-100 resize-none outline-none focus:border-amber-500 transition-colors font-sans disabled:opacity-50"
              />
              {busy ? (
                <button
                  type="button"
                  onClick={cancel}
                  disabled={pendingNoteId !== noteId}
                  className="px-3 h-[38px] self-end bg-red-600 text-white rounded hover:bg-red-500 disabled:opacity-30 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                  title={pendingNoteId === noteId ? 'Stop' : 'Waiting for a reply in another note'}
                >
                  <StopCircle size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={send}
                  disabled={!input.trim()}
                  className="px-3 h-[38px] self-end bg-amber-500 text-ink-950 rounded hover:bg-amber-400 disabled:opacity-30 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                  title="Send (Enter)"
                >
                  <Send size={14} />
                </button>
              )}
            </div>
            <div className="px-3 py-2 border-t border-ink-700 flex items-center justify-between no-drag">
              <button
                type="button"
                onClick={onClearMessages}
                className="flex items-center gap-1 text-[10px] text-paper-200/60 hover:text-paper-100 transition-colors font-mono"
                title="Clear conversation"
              >
                <Trash2 size={10} /> clear
              </button>
              <button
                type="button"
                onClick={() => saveKey('')}
                className="text-[10px] text-paper-200/60 hover:text-paper-100 transition-colors font-mono"
              >
                remove key
              </button>
            </div>
          </>
        ) : messages.length > 0 ? (
          <details key={noteId} className="shrink-0 max-h-[45%] overflow-y-auto border-t border-ink-700 no-drag">
            <summary className="cursor-pointer px-3 py-2 text-[11px] text-paper-200">
              Set up an API key to send messages
            </summary>
            <ApiKeyPrompt onSave={saveKey} />
          </details>
        ) : (
          <ApiKeyPrompt onSave={saveKey} />
        )}
      </div>
    </div>
  );
}

function ApiKeyPrompt({ onSave }: { onSave: (k: string) => void }) {
  const [key, setKey] = useState('');
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-6 text-center no-drag">
      <Key size={22} className="text-amber-400 mb-3" />
      <div className="text-sm text-paper-50 mb-1">Anthropic API key</div>
      <div className="text-[11px] text-paper-200/60 mb-4 leading-relaxed max-w-[220px]">
        Stored in <span className="font-mono text-paper-200">%APPDATA%\Quill</span>. Get one at
        console.anthropic.com → API keys.
      </div>
      <input
        type="password"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => {
          if (isCompositionKey(e.nativeEvent)) return;
          if (e.key === 'Enter' && key.trim()) onSave(key.trim());
        }}
        placeholder="sk-ant-…"
        className="w-full max-w-[240px] bg-ink-900 border border-ink-700 rounded px-3 py-2 text-sm text-paper-100 outline-none focus:border-amber-500 transition-colors font-mono"
      />
      <button
        type="button"
        onClick={() => key.trim() && onSave(key.trim())}
        disabled={!key.trim()}
        className="mt-3 px-4 py-1.5 bg-amber-500 text-ink-950 rounded text-sm font-medium hover:bg-amber-400 disabled:opacity-40 transition-colors"
      >
        Save
      </button>
    </div>
  );
}
