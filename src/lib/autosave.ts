interface Entry {
  write: () => Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
}

// A key stays dirty until its latest revision has reached disk. A failed
// revision has no timer but is still available to retry on the next close.
export class Autosave {
  private entries = new Map<string, Entry>();
  private held = new Map<string, Promise<void>>();

  get dirty() {
    return this.entries.size > 0 || this.held.size > 0;
  }

  queue(key: string, delay: number, write: Entry['write'], onError: (error: unknown) => void) {
    const entry = this.entries.get(key) ?? { write };
    clearTimeout(entry.timer);
    entry.write = write;
    entry.timer = undefined;
    if (!this.held.has(key)) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        this.save(key, entry).catch(onError);
      }, delay);
    }
    this.entries.set(key, entry);
  }

  cancel(key: string) {
    const entry = this.entries.get(key);
    clearTimeout(entry?.timer);
    this.entries.delete(key);
    return entry?.running;
  }

  // A destructive action waits for in-flight writes without flushing a
  // pending draft. Keep its latest write dirty unless deletion succeeds.
  hold(key: string) {
    if (this.held.has(key)) throw new Error('Autosave is already held');
    const entry = this.entries.get(key);
    clearTimeout(entry?.timer);
    if (entry) entry.timer = undefined;
    let release!: () => void;
    this.held.set(key, new Promise<void>(resolve => { release = resolve; }));
    return {
      running: entry?.running,
      finish: (discard: boolean) => {
        if (discard) this.cancel(key);
        this.held.delete(key);
        release();
      },
    };
  }

  private async save(key: string, entry: Entry) {
    // The timer and the close handler may both be waiting on the same write.
    // Serialize revisions per key without blocking writes to other notes.
    while (this.entries.get(key) === entry && !entry.timer && !this.held.has(key)) {
      if (!entry.running) {
        const write = entry.write;
        const current = () => this.entries.get(key) === entry && entry.write === write;
        entry.running = write().then(
          () => { if (current()) this.entries.delete(key); },
          (error) => { if (current()) throw error; }
        ).finally(() => {
          entry.running = undefined;
        });
      }
      await entry.running;
    }
  }

  async flush() {
    // Catch edits to other notes made during an in-flight save, too.
    while (this.dirty) {
      if (this.held.size) {
        await Promise.all(this.held.values());
        continue;
      }
      const results = await Promise.allSettled(Array.from(this.entries, ([key, entry]) => {
        clearTimeout(entry.timer);
        entry.timer = undefined;
        return this.save(key, entry);
      }));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
  }
}
