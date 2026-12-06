#!/usr/bin/env node
// IS STAGING HEALTHY ENOUGH TO SOAK? (issue #2684, fix plan step 4)
//
//   node scripts/staging-health.mjs            # reads VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
//
// Two phase 9 soaks knocked hosted staging over on 2026-11-22, and afterwards nobody could tell
// whether the soak did it or staging was already sick: both runs were the last of a heavy evening,
// and staging was slow during set-up already (publish 53.6 s against 11.5 s, minute 0's median
// 533 ms against 181 ms). A soak now asks first. It times a small read of `team_productions` (the
// table whose reads timed out during those set-ups) a few times over one connection, and refuses
// to start when the median is above HEALTHY_MEDIAN_MS. A healthy staging answers the pages in about
// 130 to 220 ms from a GitHub runner, so 400 ms is roughly twice healthy and below the sick 533 ms.
//
// The soak instrument calls requireHealthyStaging twice: before it changes any switch, and again
// after set-up (the publish), right before the timed run. See the phase 9 section of
// docs/work-specs/live-publishing/runbook.md.

export const HEALTHY_MEDIAN_MS = 400;
const PROBE_PATH = '/rest/v1/team_productions?select=id&limit=1';

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/** Times `tries` small reads, after one untimed read that opens the connection. A read that takes
 *  longer than `timeoutMs`, a server error (a sick staging answers 503) or a dropped connection
 *  counts as `timeoutMs`. A 4xx throws: that is a wrong key or URL, and its time would be the time
 *  of a refusal, not of work. */
export async function measureStaging({ url, key, tries = 15, timeoutMs = 10_000 }) {
  if (!url || !key) throw new Error('staging health: the Supabase URL and service key are not set');
  const probe = `${url.replace(/\/$/, '')}${PROBE_PATH}`;
  const headers = { apikey: key, authorization: `Bearer ${key}` };
  const once = async () => {
    const t0 = performance.now();
    let r, body;
    try {
      r = await fetch(probe, { headers, signal: AbortSignal.timeout(timeoutMs) });
      body = await r.text();
    } catch {
      return timeoutMs;
    }
    if (r.status >= 500) return timeoutMs;
    if (!r.ok) throw new Error(`staging health: the probe was refused (${r.status}): ${body.slice(0, 200)}`);
    return Math.round(performance.now() - t0);
  };
  await once();
  const samples = [];
  for (let i = 0; i < tries; i++) samples.push(await once());
  return { median: median(samples), samples };
}

/** The plain-words refusal for a median, or null when staging is healthy enough. */
export function verdict(medianMs, tries, limitMs = HEALTHY_MEDIAN_MS) {
  if (medianMs <= limitMs) return null;
  return (
    `Staging is not healthy enough to soak: a small request took ${medianMs} ms (the median of ${tries}), ` +
    `above ${limitMs} ms. A healthy staging answers in about 130 to 220 ms. Stopped before the soak, so it ` +
    `does not measure a sick project or knock it over. Let staging rest (at least an hour after heavy runs ` +
    `such as 60-graphic steps) and start again.`
  );
}

/** Measures, and throws the refusal when staging is too slow. */
export async function requireHealthyStaging(opts) {
  const result = await measureStaging(opts);
  const refusal = verdict(result.median, result.samples.length, opts.limitMs);
  if (refusal) throw new Error(refusal);
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  requireHealthyStaging({ url, key }).then(
    (r) => console.log(`Staging is healthy: median ${r.median} ms over ${r.samples.length} small requests.`),
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
