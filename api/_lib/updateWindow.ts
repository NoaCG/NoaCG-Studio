// THE DAILY UPDATE WINDOW'S TRIGGER (docs/work-specs/live-safe-migrations/spec.md, "The daily
// update window"). Held live-path migrations get a daily 5-minute window at 04:45 Europe/Helsinki.
// GitHub drops most scheduled runs, so the window's run is started from here: Vercel's cron calls
// /api/data/update-window at 01:45 and 02:45 UTC (vercel.json), and this dispatches
// held-retry.yml on main only when it is 04:45 to 04:49 in Helsinki, so the one call that matches
// the season acts and the other does nothing. db-push decides what the window allows when it reads
// it; this only makes sure a run exists at that minute.
//
// The same window is computed in scripts/db-push.mjs (updateWindow), which runs with no install
// and so cannot import this; scripts/update-window.test.mjs proves the two agree.

export const WINDOW_ZONE = 'Europe/Helsinki';
/** Minutes after local midnight the window opens: 04:45. */
export const WINDOW_START_MINUTE = 4 * 60 + 45;
export const WINDOW_MINUTES = 5;
export const WINDOW_WORKFLOW = 'held-retry.yml';
const DEFAULT_REPO = 'NoaCG/NoaCG-Studio';

const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: WINDOW_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Whether `now` (ms) falls inside the window, in Helsinki time. */
export function inUpdateWindow(now: number): boolean {
  const parts = Object.fromEntries(clock.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return minute >= WINDOW_START_MINUTE && minute < WINDOW_START_MINUTE + WINDOW_MINUTES;
}

/** owner/repo from Vercel's system variables, or this repository. */
export function windowRepo(env: Record<string, string | undefined> = process.env): string {
  const owner = env.VERCEL_GIT_REPO_OWNER?.trim();
  const slug = env.VERCEL_GIT_REPO_SLUG?.trim();
  return owner && slug ? `${owner}/${slug}` : DEFAULT_REPO;
}

/** Start held-retry.yml on main. GitHub answers 204 with no body when the run is queued. */
export async function dispatchWindowRun(
  token: string,
  repo: string,
  doFetch: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number }> {
  const response = await doFetch(`https://api.github.com/repos/${repo}/actions/workflows/${WINDOW_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'noacg-update-window',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(10_000),
  });
  return { ok: response.status === 204, status: response.status };
}
