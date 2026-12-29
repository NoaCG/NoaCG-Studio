// GET /api/render/downloads — the hourly count of downloads per released version (vercel.json crons;
// Bearer CRON_SECRET). GitHub counts every download of a release's file but keeps only today's total, and
// deletes the count with the file. This keeps the last count of each day, so growth per day shows and a
// withdrawn version keeps its number. Nothing about a person is read: the list is public and holds totals.
//
// It shares this function because every table the /api/data routes use counts as live path
// (supabase/AGENTS.md), and this one must never be near a show.

import { adminConfigured, adminDb } from '../adminAuth.js';
import { cronAuthorized } from '../dataTick.js';
import { apiError, json, methodGuard } from '../http.js';

const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases?per_page=100';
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
          published_at,
          read_at: now.toISOString(),
        })),
    );
}

export default {
  async fetch(req: Request): Promise<Response> {
    const guard = methodGuard(req, 'GET');
    if (guard) return guard;
    if (!cronAuthorized(req)) return apiError('unauthorized', 'bad cron secret', 401);
    if (!adminConfigured()) return apiError('unavailable', 'No database is configured on this deployment.', 503);
    try {
      const answer = await fetch(RELEASES, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'noacg-release-downloads' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
      const rows = downloadRows((await answer.json()) as GitHubRelease[], new Date());
      const { error } = await (await adminDb()).from('release_downloads').upsert(rows, { onConflict: 'day,tag,file' });
      if (error) throw new Error(error.message);
      return json({ ok: true, files: rows.length });
    } catch (error) {
      // The next hour reads the totals again, so nothing is lost but the hour.
      console.error('Release downloads were not counted:', error instanceof Error ? error.message : error);
      return apiError('unavailable', 'The downloads could not be counted.', 502);
    }
  },
};
