// GET /api/render/downloads — the hourly count of downloads per released version (vercel.json crons;
// Bearer CRON_SECRET). GitHub counts every download of a release's file but keeps only today's total, and
// deletes the count with the file; npm keeps the count of one version for seven days. This keeps the last
// count of each day, so growth per day shows and a withdrawn version keeps its number. Nothing about a
// person is read: both sources are public and hold totals.
//
// It shares this function because every table the /api/data routes use counts as live path
// (supabase/AGENTS.md), and this one must never be near a show.

import { adminConfigured, adminDb } from '../adminAuth.js';
import { cronAuthorized } from '../dataTick.js';
import { apiError, json, methodGuard } from '../http.js';

const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases';
const PAGE = 100;
/** The command line tool: every version over the last seven days, and all of them together per day. */
const NPM_VERSIONS = 'https://api.npmjs.org/versions/@noacg%2Fcli/last-week';
const NPM_DAYS = 'https://api.npmjs.org/downloads/range/last-month/@noacg/cli';
/** NoaCG Creator and NoaCG Bridge: not the speech model, which Creator fetches by itself. */
const PRODUCT = /^(creator|bridge)-v\d/;
/** The programs, without the checksums, licences and sources beside them. */
const PROGRAM = /\.(exe|dmg|pkg|zip|deb|AppImage)$/;

export interface GitHubRelease {
  tag_name: string;
  draft: boolean;
  published_at: string | null;
  assets: { name: string; download_count: number }[];
}

export interface DownloadRow {
  day: string;
  tag: string;
  file: string;
  downloads: number;
  /** What the number covers: everything so far, the last seven days, or that one day. */
  period: 'total' | 'week' | 'day';
  published_at: string | null;
  read_at: string;
}

const helsinkiDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' });

/** One row per program file, under the owner's calendar day. */
export function downloadRows(releases: GitHubRelease[], now: Date): DownloadRow[] {
  return releases
    .filter(({ tag_name, draft }) => !draft && PRODUCT.test(tag_name))
    .flatMap(({ tag_name, published_at, assets }) =>
      assets
        .filter(({ name }) => PROGRAM.test(name))
        .map(({ name, download_count }) => ({
          day: helsinkiDay.format(now),
          tag: tag_name,
          file: name,
          downloads: download_count,
          period: 'total' as const,
          published_at,
          read_at: now.toISOString(),
        })),
    );
}

/** One row per version of the command line tool, and one per day npm has counted. */
export function npmRows(versions: Record<string, number>, days: { day: string; downloads: number }[], now: Date): DownloadRow[] {
  const row = { file: 'npm', published_at: null, read_at: now.toISOString() };
  return [
    ...Object.entries(versions).map(([version, downloads]) => ({ ...row, day: helsinkiDay.format(now), tag: `cli-v${version}`, downloads, period: 'week' as const })),
    ...days.map(({ day, downloads }) => ({ ...row, day, tag: 'cli', downloads, period: 'day' as const })),
  ];
}

async function read<T>(url: string): Promise<T> {
  const answer = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'noacg-release-downloads' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!answer.ok) throw new Error(`${new URL(url).host} answered ${answer.status}`);
  return (await answer.json()) as T;
}

async function fromGitHub(now: Date): Promise<DownloadRow[]> {
  const releases: GitHubRelease[] = [];
  for (let page = 1; releases.length === (page - 1) * PAGE; page++) releases.push(...(await read<GitHubRelease[]>(`${RELEASES}?per_page=${PAGE}&page=${page}`)));
  return downloadRows(releases, now);
}

async function fromNpm(now: Date): Promise<DownloadRow[]> {
  const [versions, days] = await Promise.all([
    read<{ downloads: Record<string, number> }>(NPM_VERSIONS),
    read<{ downloads: { day: string; downloads: number }[] }>(NPM_DAYS),
  ]);
  return npmRows(versions.downloads, days.downloads, now);
}

export default {
  async fetch(req: Request): Promise<Response> {
    const guard = methodGuard(req, 'GET');
    if (guard) return guard;
    if (!cronAuthorized(req)) return apiError('unauthorized', 'bad cron secret', 401);
    if (!adminConfigured()) return apiError('unavailable', 'No database is configured on this deployment.', 503);
    const now = new Date();
    // Each source is stored by itself: one that does not answer never holds back the other.
    const stored = await Promise.allSettled(
      [fromGitHub, fromNpm].map(async (source) => {
        const rows = await source(now);
        const { error } = await (await adminDb()).from('release_downloads').upsert(rows, { onConflict: 'day,tag,file' });
        if (error) throw new Error(error.message);
        return rows.length;
      }),
    );
    const failed = stored.filter((one) => one.status === 'rejected');
    // The next hour reads the totals again, so nothing is lost but the hour.
    for (const { reason } of failed) console.error('Release downloads were not counted:', reason instanceof Error ? reason.message : reason);
    if (failed.length) return apiError('unavailable', 'Not all downloads could be counted.', 502);
    return json({ ok: true, files: stored.reduce((sum, one) => sum + (one.status === 'fulfilled' ? one.value : 0), 0) });
  },
};
