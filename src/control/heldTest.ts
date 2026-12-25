// SEND TEST OF A LOCKED CUE (docs/work-specs/agent-whole-show/spec.md L2, L3): the one way a locked
// device cue's message leaves. What the editor shows is saved, then sent once, and when the Bridge says it
// was sent the test is written, which unlocks the cue if it is still what was sent.
//
// The save comes first and can be slow or refused, so two things are asked again after it. An edit that
// was not saved sends nothing: the store holds the message from before it, which is not what the operator
// typed. And a page whose production was left meanwhile sends nothing (the page's `pageCanDispatch`).
//
// No React, so a Node test runs it (scripts/held-cue.test.mjs).

/** A locked cue as stored at one moment. */
export interface LockedNow {
  /** Why it cannot be tested, or null. */
  blocked: () => string | null;
  /** Send its message, once. */
  send: () => Promise<{ ok: boolean; note: string }>;
  /** Write that this message was sent. */
  record: () => Promise<unknown>;
}

export interface HeldTestIo {
  /** The cue as stored now, or null when it is gone or not locked. */
  locked: () => LockedNow | null;
  /** Hand the editor's unsaved typing to its save. */
  flush: () => void;
  /** Every write of the rundown handed over so far has landed or failed. */
  settled: () => Promise<unknown>;
  /** The page still operates this production. */
  alive: () => boolean;
  note: (text: string) => void;
}

export const TEST_NOT_SAVED = 'Send test was not sent: the change to this cue was not saved.';

export interface HeldTests {
  /** Follow a save of a cue's editor until it lands or fails. */
  saving: (cueId: string, save: Promise<boolean>) => Promise<boolean>;
  /** One Send test. False when the cue is not locked, so the press is an ordinary send. */
  run: (cueId: string, io: HeldTestIo) => Promise<boolean>;
}

export function heldTests(): HeldTests {
  const testing = new Set<string>();
  const saves = new Map<string, Set<Promise<boolean>>>();
  /** Cues whose last save failed, until a press has said so or a later save landed: the save starts when
   *  the box is left, so it can fail before the press that left it arrives. */
  const lost = new Set<string>();
  return {
    saving: (cueId, save) => {
      const open = saves.get(cueId) ?? new Set();
      saves.set(cueId, open);
      const settled: Promise<boolean> = save.catch(() => false).then((landed) => {
        open.delete(settled);
        if (landed) lost.delete(cueId);
        else lost.add(cueId);
        return landed;
      });
      open.add(settled);
      return save;
    },
    run: async (cueId, io) => {
      if (!io.locked()) return false;
      // One at a time: a second press would send again, to be told the cue is open by now.
      if (testing.has(cueId)) return true;
      testing.add(cueId);
      try {
        io.flush();
        const landed = await Promise.all(saves.get(cueId) ?? []);
        await io.settled();
        if (!io.alive()) return true;
        if (lost.delete(cueId) || landed.includes(false)) {
          io.note(TEST_NOT_SAVED);
          return true;
        }
        const now = io.locked();
        if (!now) return true;
        const blocked = now.blocked();
        if (blocked) {
          io.note(`Send test was not sent: ${blocked}`);
          return true;
        }
        const { ok, note } = await now.send();
        // Left while it was on its way: the cue stays locked, and the next page tests it again.
        if (!io.alive()) return true;
        io.note(note);
        if (!ok) return true;
        // Typed since the press: saved before the test is written, so the cue it changed stays locked.
        io.flush();
        await now.record();
        return true;
      } finally {
        testing.delete(cueId);
      }
    },
  };
}
