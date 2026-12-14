// How a surface keeps teammates' usernames current (#3283): ask now, again every couple of minutes
// so a name changed or cleared elsewhere arrives, and soon after a read that failed, keeping the
// last answer on screen meanwhile. A page held open through a show asks every two minutes, not on
// every team poll, and failures in a row wait twice as long each time, up to the two minutes. Pure apart from the timers, so scripts/username.test.mjs drives it.

export type UsernameRead = () => Promise<Map<string, string> | null>;

/** How long after an answer, and after a first failed read (null), the next read is asked. */
export const USERNAMES_EVERY_MS = 120_000;
export const USERNAMES_RETRY_MS = 15_000;

const same = (a: Map<string, string>, b: Map<string, string>) =>
  a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

export interface UsernameWatch {
  /** Ask now, outside the schedule: a surface's own refresh. During a read it asks once more when
   *  that read answers (it may have left before the change the refresh is about); while reads are
   *  failing it is ignored, so it never undoes the backoff. */
  poke(): void;
  stop(): void;
}

/** Ask `read` now and keep asking; each answer that differs from the last goes to `onAnswer`. */
export function watchUsernames(
  read: UsernameRead,
  onAnswer: (names: Map<string, string>) => void,
  { every = USERNAMES_EVERY_MS, retry = USERNAMES_RETRY_MS } = {},
): UsernameWatch {
  let stopped = false;
  let busy = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: Map<string, string> | null = null;
  let failures = 0;
  const ask = async () => {
    busy = true;
    const answer = await read().catch(() => null);
    busy = false;
    if (stopped) return;
    failures = answer ? 0 : failures + 1;
    if (answer && !(last && same(last, answer))) {
      last = answer;
      onAnswer(answer);
    }
    if (again && answer) {
      again = false;
      void ask();
      return;
    }
    again = false;
    timer = setTimeout(() => void ask(), answer ? every : Math.min(every, retry * 2 ** (failures - 1)));
  };
  void ask();
  return {
    poke() {
      if (stopped || failures) return;
      if (busy) {
        again = true;
        return;
      }
      clearTimeout(timer);
      void ask();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
