import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isCompositionKey } from './lib/keyboard';
import { nanoid } from 'nanoid';
import TitleBar from './components/TitleBar';
import SplitLayout from './components/SplitLayout';
import AgentPanel from './components/AgentPanel';
import SearchOverlay from './components/SearchOverlay';
import UpdateBanner from './components/UpdateBanner';
import type {
  DragPayload,
  DropEdge,
  Layout,
  Note,
  Pane,
  PaneMode,
  ScrollSignal,
  SplitMode
} from './types';
import type { ChatMessage } from './lib/agent';
import type { SearchHit } from './lib/search';
import { Autosave } from './lib/autosave';
import * as storage from './lib/storage';
import { pushNoteAsSessionLog, pushNoteAsTemplate, pushNoteLive, unlinkLive } from './lib/knowledge-base';

const WELCOME = `Welcome to Quill.

Every note is stored as a standalone .md file in %APPDATA%\\Quill\\notes.

Quick tour:
  · Pin (top bar) keeps Quill floating over other apps. Ctrl+Shift+Q summons it from anywhere.
  · Three layouts: vertical, horizontal, 2x2 grid. Drag tabs to edges to split.
  · Right-click a tab for colors + pin. Pinned tabs stick left.
  · Inline math: type "150+200+50=" and it resolves to "= 400".
  · Ctrl+F searches notes and agent history together.
  · Agent panel (Ctrl+K): paste your own Anthropic API key, then ask about the active note.

Shortcuts:
  Ctrl+N new note   Ctrl+W close duplicate tab   Ctrl+\\ vsplit   Ctrl+- hsplit   Ctrl+G grid
  Ctrl+F search     Ctrl+K agent   Ctrl+P pin       Ctrl+Shift+Q summon

Delete this note to start fresh.`;

const MAX_PANES: Record<Layout, number> = { single: 1, v: 2, h: 2, grid: 4 };

export default function App() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [panes, setPanes] = useState<Pane[]>([
    { id: nanoid(), noteIds: [], activeNoteId: null, mode: 'edit' }
  ]);
  const [layout, setLayout] = useState<Layout>('single');
  const [vRatio, setVRatio] = useState(0.5);
  const [hRatio, setHRatio] = useState(0.5);
  const [pinned, setPinned] = useState(false);
  const [agentHit, setAgentHit] = useState<SearchHit | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentWidth, setAgentWidth] = useState(340);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState<'settings' | 'notes' | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const nextScrollToken = useRef(0);
  const [scrollSignal, setScrollSignal] = useState<(ScrollSignal & { paneId: string; noteId: string }) | undefined>();
  const [titleFocusRequest, setTitleFocusRequest] = useState<{ paneId: string; noteId: string }>();
  const [agentHistory, setAgentHistory] = useState<Record<string, ChatMessage[]>>({});
  const [knowledgeBaseAvailable, setKnowledgeBaseAvailable] = useState(false);
  const [toast, setToast] = useState<{ message: string; liveNoteId?: string } | null>(null);

  const [focusedPaneId, setFocusedPaneId] = useState<string | null>(null);
  const layoutRef = useRef(layout);
  const notesRef = useRef(notes);
  const agentHistoryRef = useRef(agentHistory);
  const [autosave] = useState(() => new Autosave());
  const closing = useRef(false);
  const deletingNotes = useRef(new Set<string>());
  const deletedNotes = useRef(new Set<string>());
  const liveSyncQueueRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    agentHistoryRef.current = agentHistory;
  }, [agentHistory]);

  useEffect(() => {
    let current = true;
    const initialize = async () => {
      let settings;
      try {
        settings = await window.quill.allSettings();
      } catch {
        if (current) setLoadFailed('settings');
        return;
      }
      if (!current) return;
      const [pinState, kbAvail] = await Promise.all([
        window.quill.isAlwaysOnTop(),
        window.quill.knowledgeBaseAvailable()
      ]);
      if (!current) return;
      const loadedNotes = await storage.loadAllNotes();
      const loadedAgentHistory: Record<string, ChatMessage[]> = {};
      for (const n of loadedNotes) {
        const log = await storage.readAgentLog(n.id);
        if (log.length > 0) loadedAgentHistory[n.id] = log;
      }

      if (!current) return;
      let initialNotes = loadedNotes;
      let initialPanes: Pane[] = [];

      const savedPanes = settings['panes'] as Pane[] | undefined;
      const savedLayout = settings['layout'] as Layout | undefined;
      const savedSplit = settings['splitMode'] as SplitMode | undefined;
      const savedV = settings['vRatio'] as number | undefined;
      const savedH = settings['hRatio'] as number | undefined;
      const savedAgentWidth = settings['agentWidth'] as number | undefined;

      if (loadedNotes.length === 0) {
        const welcomeNote: Note = {
          id: nanoid(10),
          title: 'Welcome',
          content: WELCOME,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          kind: 'note'
        };
        await storage.writeNote(welcomeNote);
        initialNotes = [welcomeNote];
        initialPanes = [
          { id: nanoid(), noteIds: [welcomeNote.id], activeNoteId: welcomeNote.id, mode: 'edit' }
        ];
      } else if (savedPanes && savedPanes.length > 0) {
        initialPanes = migratePanes(savedPanes, loadedNotes);
      } else {
        initialPanes = [
          {
            id: nanoid(),
            noteIds: loadedNotes.map((n) => n.id),
            activeNoteId: loadedNotes[0].id,
            mode: 'edit'
          }
        ];
      }

      if (!current) return;
      const resolvedLayout = migrateLayout(savedLayout, savedSplit, initialPanes.length);

      setKnowledgeBaseAvailable(kbAvail);
      setNotes(initialNotes);
      setPanes(initialPanes);
      setAgentHistory(loadedAgentHistory);
      setLayout(resolvedLayout);
      if (typeof savedV === 'number') setVRatio(savedV);
      if (typeof savedH === 'number') setHRatio(savedH);
      if (typeof savedAgentWidth === 'number') setAgentWidth(savedAgentWidth);
      setPinned(pinState);
      setLoaded(true);
    };
    void initialize().catch(() => {
      if (current) setLoadFailed('notes');
    });
    return () => { current = false; };
  }, [loadAttempt]);

  const flashToast = useCallback((message: string, liveNoteId?: string) => {
    const next = { message, liveNoteId };
    setToast(next);
    setTimeout(() => setToast((current) => current === next ? null : current), 3500);
  }, []);

  useLayoutEffect(() => {
    if (!loaded) return;
    // Queue workspace state before another UI action can close the window.
    // The same flush used for note writes can then drain it on close.
    autosave.queue('workspace:settings', 250,
      () => window.quill.saveWorkspace({ panes, layout, vRatio, hRatio, agentWidth }),
      (error) => flashToast(`Could not save workspace: ${String(error)}`));
  }, [loaded, panes, layout, vRatio, hRatio, agentWidth, autosave, flashToast]);

  const finish = useCallback(async (action: () => Promise<unknown>) => {
    if (closing.current) return;
    closing.current = true;
    try {
      await autosave.flush();
      await action();
    } catch (error) {
      flashToast(`Could not close. Check your files and retry: ${String(error)}`);
    } finally {
      closing.current = false;
    }
  }, [autosave, flashToast]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!autosave.dirty) return;
      event.preventDefault();
      event.returnValue = false;
      void finish(() => window.quill.close());
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [autosave, finish]);

  const queueWriteNote = useCallback(
    (note: Note) => {
      autosave.queue(note.id, 300, () => storage.writeNote(note),
        (error) => flashToast(`Autosave failed: ${String(error)}`));
    },
    [autosave, flashToast]
  );

  const queueWriteAgentLog = useCallback(
    (noteId: string, noteTitle: string, messages: ChatMessage[]) => {
      autosave.queue(`log:${noteId}`, 400, () => storage.writeAgentLog(noteId, noteTitle, messages),
        (error) => flashToast(`Agent log save failed: ${String(error)}`));
    },
    [autosave, flashToast]
  );

  const queueLiveSync = useCallback((noteId: string) => {
    const queue = liveSyncQueueRef.current;
    const existing = queue.get(noteId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(async () => {
      const note = notesRef.current.find((n) => n.id === noteId);
      if (!note) return;
      if (!note.knowledgeBaseSync || note.knowledgeBaseSync === 'off') return;
      const history = agentHistoryRef.current[noteId] ?? [];
      try {
        const result = await pushNoteLive(note, history);
        if (!result.ok) {
          flashToast(`Knowledge base: ${result.reason ?? 'Could not sync the live export.'}`, noteId);
        } else {
          setToast((current) => current?.liveNoteId === noteId ? null : current);
        }
      } catch (error) {
        flashToast(`Knowledge base: Could not sync the live export: ${String(error)}`, noteId);
      }
      queue.delete(noteId);
    }, 1200);
    queue.set(noteId, timer);
  }, [flashToast]);

  const createNote = useCallback(
    (paneId?: string) => {
      const note: Note = {
        id: nanoid(10),
        title: '',
        content: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        kind: 'note'
      };
      setNotes((prev) => {
        queueWriteNote(note);
        return [...prev, note];
      });
      const targetId = paneId ?? panes[0]?.id ?? nanoid();
      setPanes((prev) => {
        if (prev.length === 0) {
          return [{ id: targetId, noteIds: [note.id], activeNoteId: note.id, mode: 'edit' }];
        }
        return prev.map((p) =>
          p.id === targetId
            ? { ...p, noteIds: [...p.noteIds, note.id], activeNoteId: note.id, mode: 'edit' }
            : p
        );
      });
      setTitleFocusRequest({ paneId: targetId, noteId: note.id });
    },
    [panes, queueWriteNote]
  );

  const onTitleFocusHandled = useCallback((noteId: string) => {
    setTitleFocusRequest((current) => current?.noteId === noteId ? undefined : current);
  }, []);

  const updateNote = useCallback(
    (id: string, updates: Partial<Note>) => {
      setNotes((prev) => {
        const next = prev.map((n) =>
          n.id === id ? { ...n, ...updates, updatedAt: Date.now() } : n
        );
        const updated = next.find((n) => n.id === id);
        if (updated) {
          queueWriteNote(updated);
          if (updated.knowledgeBaseSync && updated.knowledgeBaseSync !== 'off') queueLiveSync(id);
        }
        return next;
      });
    },
    [queueWriteNote, queueLiveSync]
  );

  const colorNote = useCallback(
    (id: string, color: string | undefined) => {
      setNotes((prev) => {
        const next = prev.map((n) => (n.id === id ? { ...n, color } : n));
        const updated = next.find((n) => n.id === id);
        if (updated) queueWriteNote(updated);
        return next;
      });
    },
    [queueWriteNote]
  );

  const togglePinNote = useCallback(
    (id: string) => {
      setNotes((prev) => {
        const next = prev.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n));
        const updated = next.find((n) => n.id === id);
        if (updated) queueWriteNote(updated);
        return next;
      });
    },
    [queueWriteNote]
  );

  const shortcutPane = useCallback(() => {
    if (panes.length === 1) return panes[0];
    return panes.find((pane) => pane.id === focusedPaneId);
  }, [panes, focusedPaneId]);

  // The agent and knowledge-base menu must act on the same visible note.
  const activePane = shortcutPane() ?? panes[0];
  const activeNote = notes.find((n) => n.id === activePane?.activeNoteId);
  const activeNoteId = activeNote?.id;

  const setLiveSync = useCallback(
    (mode: 'off' | 'session' | 'template') => {
      const noteId = activeNoteId;
      if (!noteId) return;
      setNotes((prev) => {
        const next = prev.map((n) =>
          n.id === noteId ? { ...n, knowledgeBaseSync: mode } : n
        );
        const updated = next.find((n) => n.id === noteId);
        if (updated) queueWriteNote(updated);
        return next;
      });
      if (mode === 'off') {
        unlinkLive(noteId).catch(() => undefined);
        flashToast('Knowledge base live-sync disabled for this note');
      } else {
        queueLiveSync(noteId);
        flashToast(`Live-syncing as ${mode} → knowledge base`);
      }
    },
    [activeNoteId, queueWriteNote, queueLiveSync, flashToast]
  );

  const deleteNoteGlobal = useCallback(async (noteId: string) => {
    if (deletingNotes.current.has(noteId)) return;
    deletingNotes.current.add(noteId);
    const held = [autosave.hold(noteId), autosave.hold(`log:${noteId}`)];
    let removed = false;
    let logCleanupFailed = false;
    try {
      await Promise.allSettled(held.map(item => item.running));
      ({ logCleanupFailed } = await storage.deleteNote(noteId));
      removed = true;
      deletedNotes.current.add(noteId);
    } catch (error) {
      flashToast(`Delete failed: ${String(error)}`);
    } finally {
      for (const item of held) item.finish(removed);
      deletingNotes.current.delete(noteId);
    }
    if (!removed) return;

    const liveTimer = liveSyncQueueRef.current.get(noteId);
    clearTimeout(liveTimer);
    liveSyncQueueRef.current.delete(noteId);
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== noteId);
      setPanes((ps) => {
        let updated = ps.map((p) => ({
          ...p,
          noteIds: p.noteIds.filter((id) => id !== noteId),
          activeNoteId:
            p.activeNoteId === noteId
              ? p.noteIds.filter((id) => id !== noteId)[0] ?? null
              : p.activeNoteId
        }));
        if (next.length === 0) {
          const replacement: Note = {
            id: nanoid(10),
            title: '',
            content: '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
            kind: 'note'
          };
          queueWriteNote(replacement);
          updated = updated.map((p, i) =>
            i === 0 ? { ...p, noteIds: [replacement.id], activeNoteId: replacement.id } : p
          );
          queueMicrotask(() => setNotes([replacement]));
          return updated;
        }
        return updated;
      });
      return next;
    });
    if (logCleanupFailed) flashToast('Note deleted, but Quill could not remove its agent log.');
    unlinkLive(noteId).catch(() => undefined);
    setAgentHistory((prev) => {
      if (!prev[noteId]) return prev;
      const { [noteId]: _, ...rest } = prev;
      return rest;
    });
  }, [autosave, queueWriteNote, flashToast]);

  const deleteFromPane = useCallback(
    (paneId: string, noteId: string, options?: { keepLastTab: boolean }) => {
      const others = panes.filter((p) => p.id !== paneId);
      const existsElsewhere = others.some((p) => p.noteIds.includes(noteId));
      if (options?.keepLastTab && !existsElsewhere) {
        flashToast('Last tab kept open. To delete this note, use the × on its tab.');
        return;
      }
      if (!existsElsewhere) {
        void deleteNoteGlobal(noteId);
        return;
      }
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id !== paneId) return p;
          const newIds = p.noteIds.filter((id) => id !== noteId);
          return {
            ...p,
            noteIds: newIds,
            activeNoteId: p.activeNoteId === noteId ? newIds[0] ?? null : p.activeNoteId
          };
        })
      );
    },
    [panes, deleteNoteGlobal, flashToast]
  );

  const selectNoteInPane = useCallback((paneId: string, noteId: string) => {
    setPanes((prev) => prev.map((p) => (p.id === paneId ? { ...p, activeNoteId: noteId } : p)));
  }, []);

  const setPaneMode = useCallback((paneId: string, mode: PaneMode) => {
    setPanes((prev) => prev.map((p) => (p.id === paneId ? { ...p, mode } : p)));
  }, []);

  const reorderInPane = useCallback(
    (
      paneId: string,
      fromNoteId: string,
      toNoteId: string | null,
      side: 'before' | 'after' | 'end'
    ) => {
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id !== paneId) return p;
          const filtered = p.noteIds.filter((id) => id !== fromNoteId);
          let insertAt: number;
          if (side === 'end' || toNoteId === null) insertAt = filtered.length;
          else {
            const targetIdx = filtered.indexOf(toNoteId);
            insertAt =
              targetIdx === -1 ? filtered.length : side === 'before' ? targetIdx : targetIdx + 1;
          }
          const next = [...filtered];
          next.splice(insertAt, 0, fromNoteId);
          return { ...p, noteIds: next };
        })
      );
    },
    []
  );

  const moveBetweenPanes = useCallback(
    (
      payload: DragPayload,
      toPaneId: string,
      toNoteId: string | null,
      side: 'before' | 'after' | 'end'
    ) => {
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id === payload.fromPaneId && p.id !== toPaneId) {
            const newIds = p.noteIds.filter((id) => id !== payload.noteId);
            return {
              ...p,
              noteIds: newIds,
              activeNoteId: p.activeNoteId === payload.noteId ? newIds[0] ?? null : p.activeNoteId
            };
          }
          if (p.id === toPaneId) {
            const filtered = p.noteIds.filter((id) => id !== payload.noteId);
            let insertAt: number;
            if (side === 'end' || toNoteId === null) insertAt = filtered.length;
            else {
              const targetIdx = filtered.indexOf(toNoteId);
              insertAt =
                targetIdx === -1 ? filtered.length : side === 'before' ? targetIdx : targetIdx + 1;
            }
            const next = [...filtered];
            next.splice(insertAt, 0, payload.noteId);
            return { ...p, noteIds: next, activeNoteId: payload.noteId };
          }
          return p;
        })
      );
    },
    []
  );

  const applyLayout = useCallback((target: Layout) => {
    setPanes((currentPanes) => {
      const max = MAX_PANES[target];
      const current = currentPanes.length;
      if (current === max) return currentPanes;

      if (current < max) {
        const extra: Pane[] = [];
        for (let i = current; i < max; i++) {
          extra.push({
            id: nanoid(),
            noteIds: [...(currentPanes[0]?.noteIds ?? [])],
            activeNoteId: currentPanes[0]?.activeNoteId ?? null,
            mode: 'edit'
          });
        }
        return [...currentPanes, ...extra];
      }

      if (target === 'single') {
        // Keep the workspace's tab order, but continue reading the focused
        // pane's note (and preview) even if every tab was already shared.
        const noteIds = [...new Set(currentPanes.flatMap((p) => p.noteIds))];
        const active = currentPanes.find((p) => p.id === focusedPaneId && p.activeNoteId)
          ?? currentPanes[0];
        return [{ ...active, noteIds, activeNoteId: active.activeNoteId ?? noteIds[0] ?? null }];
      }

      const kept = currentPanes.slice(0, max);
      const dropped = currentPanes.slice(max);
      const covered = new Set(kept.flatMap((p) => p.noteIds));
      const orphans: string[] = [];
      for (const p of dropped)
        for (const id of p.noteIds) if (!covered.has(id) && !orphans.includes(id)) orphans.push(id);
      if (orphans.length === 0) return kept;
      const firstPane = kept[0];
      kept[0] = {
        ...firstPane,
        noteIds: [...firstPane.noteIds, ...orphans],
        activeNoteId: firstPane.activeNoteId ?? orphans[0]
      };
      return kept;
    });
    setLayout(target);
  }, [focusedPaneId]);

  const toggleLayout = useCallback(
    (target: Layout) => {
      if (target === 'single') {
        applyLayout('single');
        return;
      }
      setLayout((current) => {
        if (current === target) {
          applyLayout('single');
          return 'single';
        }
        applyLayout(target);
        return target;
      });
    },
    [applyLayout]
  );

  const dropOnEdge = useCallback(
    (payload: DragPayload, targetPaneIdx: number, edge: DropEdge) => {
      if (edge === 'center') return;
      setPanes((prev) => {
        const working = prev.map((p) =>
          p.id === payload.fromPaneId
            ? {
                ...p,
                noteIds: p.noteIds.filter((id) => id !== payload.noteId),
                activeNoteId:
                  p.activeNoteId === payload.noteId
                    ? p.noteIds.filter((id) => id !== payload.noteId)[0] ?? null
                    : p.activeNoteId
              }
            : p
        );
        const newPane: Pane = {
          id: nanoid(),
          noteIds: [payload.noteId],
          activeNoteId: payload.noteId,
          mode: 'edit'
        };
        const currentLayout = layoutRef.current;
        let nextLayout: Layout = currentLayout;
        let nextPanes: Pane[] = working;

        if (currentLayout === 'single') {
          nextLayout = edge === 'left' || edge === 'right' ? 'v' : 'h';
          nextPanes =
            edge === 'left' || edge === 'top' ? [newPane, working[0]] : [working[0], newPane];
        } else if (currentLayout === 'v' && (edge === 'top' || edge === 'bottom')) {
          nextLayout = 'grid';
          if (targetPaneIdx === 0) {
            nextPanes =
              edge === 'top'
                ? [newPane, working[1], working[0], emptyPane()]
                : [working[0], working[1], newPane, emptyPane()];
          } else {
            nextPanes =
              edge === 'top'
                ? [working[0], newPane, emptyPane(), working[1]]
                : [working[0], working[1], emptyPane(), newPane];
          }
        } else if (currentLayout === 'h' && (edge === 'left' || edge === 'right')) {
          nextLayout = 'grid';
          if (targetPaneIdx === 0) {
            nextPanes =
              edge === 'left'
                ? [newPane, working[0], working[1], emptyPane()]
                : [working[0], newPane, working[1], emptyPane()];
          } else {
            nextPanes =
              edge === 'left'
                ? [working[0], emptyPane(), newPane, working[1]]
                : [working[0], emptyPane(), working[1], newPane];
          }
        } else {
          return working.map((p, i) =>
            i === targetPaneIdx
              ? {
                  ...p,
                  noteIds: [...p.noteIds.filter((id) => id !== payload.noteId), payload.noteId],
                  activeNoteId: payload.noteId
                }
              : p
          );
        }

        if (nextLayout !== currentLayout) queueMicrotask(() => setLayout(nextLayout));
        return nextPanes;
      });
    },
    []
  );

  const togglePin = useCallback(async () => {
    const next = !pinned;
    const actual = await window.quill.setAlwaysOnTop(next);
    setPinned(actual);
  }, [pinned]);

  const toggleAgent = useCallback(() => setAgentOpen((o) => !o), []);

  const jumpToHit = useCallback((noteId: string, field: ScrollSignal['field'], position: number) => {
    const focused = shortcutPane();
    const target = (focused?.noteIds.includes(noteId) ? focused : undefined)
      ?? panes.find((p) => p.activeNoteId === noteId)
      ?? panes.find((p) => p.noteIds.includes(noteId))
      ?? focused
      ?? panes[0];
    if (!target) return;
    setPanes((prev) => prev.map((p) => p.id === target.id ? {
      ...p,
      noteIds: p.noteIds.includes(noteId) ? p.noteIds : [...p.noteIds, noteId],
      activeNoteId: noteId,
      mode: 'edit'
    } : p));
    // Multiple panes can show the same note. Only the destination should
    // switch modes, focus the matching field, or change its scroll/selection.
    setScrollSignal({ paneId: target.id, noteId, field, position, token: ++nextScrollToken.current });
  }, [panes, shortcutPane]);

  const onScrollHandled = useCallback((token: number) => {
    setScrollSignal((current) => current?.token === token ? undefined : current);
  }, []);

  const updateAgentMessages = useCallback(
    (noteId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      setAgentHistory((prev) => {
        const note = notesRef.current.find((n) => n.id === noteId);
        if (!note || deletedNotes.current.has(noteId)) return prev;
        const next = updater(prev[noteId] ?? []);
        queueWriteAgentLog(noteId, note.title, next);
        if (note.knowledgeBaseSync && note.knowledgeBaseSync !== 'off') queueLiveSync(noteId);
        return { ...prev, [noteId]: next };
      });
    },
    [queueWriteAgentLog, queueLiveSync]
  );

  const clearAgentMessages = useCallback(
    (noteId: string) => {
      setAgentHit(null);
      setAgentHistory((prev) => {
        const { [noteId]: _, ...rest } = prev;
        return rest;
      });
      const note = notesRef.current.find((n) => n.id === noteId);
      queueWriteAgentLog(noteId, note?.title ?? 'Untitled', []);
    },
    [queueWriteAgentLog]
  );

  const pushSession = useCallback(async () => {
    const note = activeNote;
    if (!note) return;
    const result = await pushNoteAsSessionLog(note, agentHistory[note.id] ?? []);
    flashToast(result.ok ? `Pushed to knowledge base working tier` : `Push failed: ${result.reason}`);
  }, [activeNote, agentHistory, flashToast]);

  const pushTemplate = useCallback(async () => {
    const note = activeNote;
    if (!note) return;
    const result = await pushNoteAsTemplate(note);
    flashToast(result.ok ? `Saved template to procedural tier` : `Save failed: ${result.reason}`);
  }, [activeNote, flashToast]);

  useLayoutEffect(() => {
    // Shortcuts should be available as soon as the loaded editor is visible.
    if (!loaded) return;
    const onKey = (e: KeyboardEvent) => {
      if (isCompositionKey(e)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      // Modal focus doesn't stop keydown bubbling to window. Leave editing
      // shortcuts to the search field, but don't let Ctrl/Cmd+W close Quill.
      if (searchOpen) {
        if (e.key.toLowerCase() === 'w') e.preventDefault();
        return;
      }
      // AltGr can arrive as Ctrl+Alt (e.g. typing a literal backslash).
      if (e.altKey || e.getModifierState('AltGraph')) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && key !== 'f') return;

      // Consume repeats of workspace commands without running them again.
      // Unrelated editing shortcuts still get their normal repeat behavior.
      const once = (action: () => void) => {
        e.preventDefault();
        if (!e.repeat) action();
      };
      switch (key) {
        case 'n': return once(() => {
          // A key from a pane should not depend on a prior focus event
          // having reached React before the key press.
          const pane = e.target instanceof Element
            ? e.target.closest<HTMLElement>('[data-quill-pane]')?.dataset.quillPane
            : undefined;
          createNote(pane ?? shortcutPane()?.id);
        });
        case 'w': return once(() => {
          const pane = shortcutPane();
          if (pane?.activeNoteId) {
            deleteFromPane(pane.id, pane.activeNoteId, { keepLastTab: true });
          }
        });
        case 'p': return once(togglePin);
        case 'k': return once(toggleAgent);
        case 'f': return once(() => setSearchOpen(true));
        case '\\': return once(() => toggleLayout('v'));
        case '-': return once(() => toggleLayout('h'));
        case 'g': return once(() => toggleLayout('grid'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loaded, createNote, shortcutPane, deleteFromPane, searchOpen, togglePin, toggleAgent, toggleLayout]);

  useEffect(() => {
    if (!agentOpen || agentHit?.noteId !== activeNote?.id) setAgentHit(null);
  }, [agentOpen, activeNote?.id, agentHit]);

  const activeLiveSync = activeNote?.knowledgeBaseSync ?? 'off';

  const selectAnyNote = useCallback((noteId: string) => {
    // Agent history results open in the first pane, even if another had focus.
    setFocusedPaneId(panes[0]?.id ?? null);
    setPanes((prev) => {
      if (prev.length === 0) return prev;
      const first = prev[0];
      const noteIds = first.noteIds.includes(noteId) ? first.noteIds : [...first.noteIds, noteId];
      return prev.map((p, i) => (i === 0 ? { ...p, noteIds, activeNoteId: noteId } : p));
    });
  }, [panes]);

  if (!loaded) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-ink-900 text-paper-200 text-sm font-mono">
        {loadFailed ? (
          <div className="max-w-md px-6 text-center">
            <div role="alert">
              <p className="font-bold">{loadFailed === 'settings' ? 'Could not load workspace settings' : 'Could not load notes'}</p>
              <p className="mt-2">{loadFailed === 'settings'
                ? 'Repair or restore settings.json in your Quill data folder, then retry. Quill has not replaced it.'
                : 'Check that your Quill data folder is readable and its notes use valid UTF-8, then retry.'}</p>
            </div>
            <div className="mt-4 flex justify-center gap-3">
              <button
                type="button"
                className="rounded border border-amber-500/60 px-3 py-1.5 hover:bg-ink-800"
                onClick={() => { setLoadFailed(null); setLoadAttempt((attempt) => attempt + 1); }}
              >
                Retry
              </button>
              <button
                type="button"
                className="rounded border border-ink-700 px-3 py-1.5 hover:bg-ink-800"
                onClick={() => void finish(() => window.quill.close())}
              >
                Close Quill
              </button>
            </div>
          </div>
        ) : 'loading notes…'}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-screen bg-ink-900 text-paper-100 overflow-hidden">
      <UpdateBanner onRestart={() => void finish(() => window.quill.restartToUpdate())} />
      <TitleBar
        pinned={pinned}
        onTogglePin={togglePin}
        onClose={() => void finish(() => window.quill.close())}
        layout={layout}
        onToggleLayout={toggleLayout}
        agentOpen={agentOpen}
        onToggleAgent={toggleAgent}
        onSearch={() => setSearchOpen(true)}
        onPushSession={pushSession}
        onPushTemplate={pushTemplate}
        onSetLiveSync={setLiveSync}
        liveSyncMode={activeLiveSync}
        knowledgeBaseAvailable={knowledgeBaseAvailable}
      />
      <div className="flex-1 flex overflow-hidden relative">
        <div className="flex-1 min-w-0 overflow-hidden">
          <SplitLayout
            layout={layout}
            panes={panes}
            notes={notes}
            vRatio={vRatio}
            hRatio={hRatio}
            onSetVRatio={setVRatio}
            onSetHRatio={setHRatio}
            onActivatePane={setFocusedPaneId}
            onSelectNote={selectNoteInPane}
            onUpdateNote={updateNote}
            onCreateNote={createNote}
            onDeleteNote={deleteFromPane}
            onColorNote={colorNote}
            onTogglePinNote={togglePinNote}
            onReorderInPane={reorderInPane}
            onMoveBetweenPanes={moveBetweenPanes}
            onSetPaneMode={setPaneMode}
            onDropOnEdge={dropOnEdge}
            onSearch={() => setSearchOpen(true)}
            scrollSignal={scrollSignal}
            onScrollHandled={onScrollHandled}
            titleFocusRequest={titleFocusRequest}
            onTitleFocusHandled={onTitleFocusHandled}
            knowledgeBaseAvailable={knowledgeBaseAvailable}
          />
        </div>
        {agentOpen && activeNote && (
          <AgentPanel
            width={agentWidth}
            onResize={setAgentWidth}
            noteId={activeNote.id}
            context={activeNote.content}
            contextTitle={activeNote.title}
            onResumeChat={() => setAgentHit(null)}
            searchHit={agentHit?.noteId === activeNote.id ? agentHit : null}
            messages={agentHistory[activeNote.id] ?? []}
            onChangeMessages={(updater) => updateAgentMessages(activeNote.id, updater)}
            onClearMessages={() => clearAgentMessages(activeNote.id)}
            onClose={toggleAgent}
          />
        )}
      </div>

      {searchOpen && (
        <SearchOverlay
          notes={notes}
          agentLogs={agentHistory}
          onPick={(hit) => {
            if (hit.field === 'agent') {
              setAgentHit(hit);
              selectAnyNote(hit.noteId);
              setAgentOpen(true);
            } else {
              setAgentHit(null);
              jumpToHit(hit.noteId, hit.field, hit.position);
            }
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}

      <div role="status" className="fixed bottom-4 right-4 z-50 no-drag">
        {toast && (
          <div className="px-4 py-2 bg-ink-800 border border-amber-500/50 rounded-md text-sm text-paper-100 shadow-2xl">
            {toast.message}
          </div>
        )}
      </div>
    </div>
  );
}

function emptyPane(): Pane {
  return { id: nanoid(), noteIds: [], activeNoteId: null, mode: 'edit' };
}

function migrateLayout(
  savedLayout: Layout | undefined,
  savedSplit: SplitMode | undefined,
  paneCount: number
): Layout {
  if (savedLayout) {
    if (savedLayout === 'grid' && paneCount < 4) return 'single';
    if ((savedLayout === 'v' || savedLayout === 'h') && paneCount < 2) return 'single';
    return savedLayout;
  }
  if (savedSplit === 'vertical' && paneCount >= 2) return 'v';
  if (savedSplit === 'horizontal' && paneCount >= 2) return 'h';
  return 'single';
}

function migratePanes(savedPanes: Pane[], savedNotes: Note[]): Pane[] {
  const allIds = savedNotes.map((n) => n.id);
  const allIdSet = new Set(allIds);
  const anyHasNoteIds = savedPanes.some((p) => Array.isArray(p.noteIds));
  if (!anyHasNoteIds) {
    return [
      {
        id: savedPanes[0]?.id ?? nanoid(),
        noteIds: allIds,
        activeNoteId: savedPanes[0]?.activeNoteId ?? allIds[0] ?? null,
        mode: 'edit'
      }
    ];
  }
  const cleaned = savedPanes.map((p) => {
    const noteIds = (p.noteIds ?? []).filter((id) => allIdSet.has(id));
    return {
      id: p.id,
      noteIds,
      activeNoteId:
        p.activeNoteId && noteIds.includes(p.activeNoteId) ? p.activeNoteId : noteIds[0] ?? null,
      mode: p.mode ?? ('edit' as PaneMode)
    };
  });
  const covered = new Set(cleaned.flatMap((p) => p.noteIds));
  const orphans = allIds.filter((id) => !covered.has(id));
  if (orphans.length > 0 && cleaned[0]) {
    cleaned[0] = {
      ...cleaned[0],
      noteIds: [...cleaned[0].noteIds, ...orphans],
      activeNoteId: cleaned[0].activeNoteId ?? orphans[0] ?? null
    };
  }
  return cleaned;
}
