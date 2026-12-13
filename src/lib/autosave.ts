interface Entry {
  write: () => Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
}

// A key stays dirty until its latest revision has reached disk. A failed
// revision has no timer but is still available to retry on the next close.
export class Autosave {
  private entries = new Map<string, Entry>();

  get dirty() {
    return this.entries.size > 0;
  }

  queue(key: string, delay: number, write: Entry['write'], onError: (error: unknown) => void) {
    const entry = this.entries.get(key) ?? { write };
    clearTimeout(entry.timer);
    entry.write = write;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      this.save(key, entry).catch(onError);
    }, delay);
    this.entries.set(key, entry);
  }

  cancel(key: string) {
    const entry = this.entries.get(key);
    clearTimeout(entry?.timer);
    this.entries.delete(key);
    return entry?.running;
  }

  private async save(key: string, entry: Entry) {
    // The timer and the close handler may both be waiting on the same write.
    // Serialize revisions per key without blocking writes to other notes.
    while (this.entries.get(key) === entry && !entry.timer) {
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
