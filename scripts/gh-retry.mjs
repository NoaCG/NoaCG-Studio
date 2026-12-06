// RETRYING A GITHUB READ THAT FAILED FOR NO REASON OF ITS OWN - a 5xx answer or a dropped
// connection. Shared by growth-report.mjs and e2e-durations.mjs. Synchronous, like the CLIs that
// use it. This is a network retry for data collection, never a test retry.

/**
 * TRANSIENT GITHUB ERRORS are retried, never counted as data. A 5xx answer or a dropped
 * connection says nothing about the runs it was asked for, so the read is made again, at most
 * RETRY.attempts times in all, after RETRY.delaysMs. GitHub's 5xx answers clear in seconds, so
 * two retries 2 s and 8 s apart cover a blip and add at most 10 s to a call; a longer outage is
 * not waited out here: the read fails, the report says so (partial), and the report is re-run
 * (`health`). A 4xx (rate limit, permission, not found) is never retried: asking again changes
 * nothing and spends the budget. This is a network retry for data collection, not a test retry.
 */
export const RETRY = { attempts: 3, delaysMs: [2000, 8000], perReader: 20 };
const TRANSIENT = /HTTP 5\d\d|\b50[0-4] (?:Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|socket hang up|connection reset|i\/o timeout|TLS handshake timeout|unexpected EOF/i;
/** Whether a failed `gh` call is worth asking again: a server error or a dropped connection. Pure. */
export function transient(error) {
  return TRANSIENT.test(`${error?.message ?? ''}\n${error?.stderr ?? ''}`);
}
/** A blocking wait between retries (the CLIs here are synchronous). */
export const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * `run` with transient errors retried (RETRY). `budget` is shared across calls: it caps the
 * retries one reader or one fetch may spend, so an outage cannot burn the API budget.
 */
export function withRetries(run, { sleep = sleepSync, budget = { left: RETRY.perReader }, onAttempt = () => true } = {}) {
  return (args) => {
    for (let attempt = 1; ; attempt++) {
      try { return run(args); } catch (e) {
        if (attempt >= RETRY.attempts || !transient(e) || budget.left <= 0 || !onAttempt()) throw e;
        budget.left -= 1;
        sleep(RETRY.delaysMs[attempt - 1] ?? RETRY.delaysMs.at(-1));
      }
    }
  };
}
