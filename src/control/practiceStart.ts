// STARTING A PRACTICE (docs/work-specs/practice-run/spec.md Q8, Q9, Q12): the page is replaced by another, so
// nothing may be up on it, nothing may still be on its way out, and what was typed must be saved. Each is asked
// again after every wait, since the page is in use meanwhile. One press at a time, and a copy made for a start
// that did not come about is the one the next press opens, unless the show was changed since.

export interface PracticeStartIo {
  /** The names of what must come off first. */
  up: () => readonly string[];
  /** Everything typed, saved: the sentence when it was not. */
  save: () => Promise<string | null>;
  /** For a published production: makes the copy, stored. Absent, the production itself is practised. */
  copy?: { of: () => string; make: () => Promise<{ id: string; error: string | null }> };
  note: (text: string) => void;
  open: (copy: string | null) => void;
}

export function createPracticeStart(): (io: PracticeStartIo) => Promise<void> {
  let busy = false;
  let made: { of: string; id: string } | null = null;
  const start = async (io: PracticeStartIo): Promise<void> => {
    const held = () => {
      const names = io.up();
      if (names.length) io.note(`Take these off first: ${names.join(', ')}`);
      return names.length > 0;
    };
    const failed = (error: string) => io.note(`Practice did not open: ${error}`);
    if (held()) return;
    const unsaved = await io.save();
    if (held()) return;
    if (unsaved) return failed(unsaved);
    if (!io.copy) return io.open(null);
    const of = io.copy.of();
    if (made?.of !== of) {
      const copy = await io.copy.make();
      if (copy.error) return failed(copy.error);
      made = { of, id: copy.id };
      if (held()) return;
    }
    io.open(made.id);
  };
  return async (io) => {
    if (busy) return;
    busy = true;
    try { await start(io); } finally { busy = false; }
  };
}
