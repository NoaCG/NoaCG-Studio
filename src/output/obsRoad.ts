// WHERE OBS HAS A SCENE LINK, SAID AT ONCE (migration 0171).
//
// Presence allows a page three calls in 30 s (control/presenceGate.ts), and the same three carry its
// word that it ran a command. Quick cuts used them up: the marks stood wrong for up to 15 s, and a
// Take after them could read "did not confirm". So a change goes to the server's broadcast at once,
// and Presence carries it in its ordinary turn, for a page that joins later or missed the frame.
//
// An operator page from before the broadcast reads Presence alone: while one is open, Presence says
// each change at once too, as it did before.
//
// One send at a time, and what changed meanwhile goes in one more, so a cut storm sends no faster
// than the server answers. A send that fails is said through Presence at once, as before 0171, and a
// server without the function is asked again after ABSENT_RETRY_MS.
//
// Pure: scripts/obs-scenes.test.mjs runs it in Node.

/** How long a send may take before Presence says it instead. */
export const SEND_TIMEOUT_MS = 4_000;
/** How long a server without the function is left alone. */
export const ABSENT_RETRY_MS = 10 * 60_000;

export function createObsRoad(io: {
  /** Sends where OBS has the source now. */
  send: () => Promise<'ok' | 'absent' | 'failed'>;
  /** A Presence touch; `urgent` skips the gate's spacing. */
  touch: (urgent: boolean) => void;
  /** Every operator page open now hears the broadcast. */
  heardByAll: () => boolean;
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
}): { changed: () => void } {
  let absentUntil = 0;
  let sending = false;
  let again = false;
  const send = () => {
    sending = true;
    again = false;
    let done = false;
    const settle = (answer: 'ok' | 'absent' | 'failed') => {
      if (done) return;
      done = true;
      io.clearTimer(timer);
      sending = false;
      if (answer === 'absent') absentUntil = io.now() + ABSENT_RETRY_MS;
      if (answer !== 'ok') io.touch(true);
      if (again && answer !== 'absent') send();
    };
    const timer = io.setTimer(() => settle('failed'), SEND_TIMEOUT_MS);
    io.send().then(settle, () => settle('failed'));
  };
  return {
    changed() {
      if (io.now() < absentUntil) {
        io.touch(true);
        return;
      }
      io.touch(!io.heardByAll());
      if (sending) again = true;
      else send();
    },
  };
}
