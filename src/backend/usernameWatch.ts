// How a surface keeps teammates' usernames current (#3283): ask now, again every couple of minutes
// so a name changed or cleared elsewhere arrives, and soon after a read that failed, keeping the
// last answer on screen meanwhile. A page held open through a show asks every two minutes, not on
// every team poll. Pure apart from the timers, so scripts/username.test.mjs drives it.

export type UsernameRead = () => Promise<Map<string, string> | null>;

/** How long after an answer, and after a failed read (null), the next read is asked. */
export const USERNAMES_EVERY_MS = 120_000;
export const USERNAMES_RETRY_MS = 15_000;

const same = (a: Map<string, string>, b: Map<string, string>) =>
  a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** Ask `read` now and keep asking; each answer that differs from the last goes to `onAnswer`.
 *  Returns the stop. */
export function watchUsernames(
  read: UsernameRead,
  onAnswer: (names: Map<string, string>) => void,
  { every = USERNAMES_EVERY_MS, retry = USERNAMES_RETRY_MS } = {},
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: Map<string, string> | null = null;
  const ask = async () => {
    const answer = await read().catch(() => null);
    if (stopped) return;
    if (answer && !(last && same(last, answer))) {
      last = answer;
      onAnswer(answer);
    }
    timer = setTimeout(() => void ask(), answer ? every : retry);
  };
  void ask();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
