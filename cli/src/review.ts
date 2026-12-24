// The look before a hand-in, made a gate (docs/work-specs/harness-ladder/spec.md D1). `noacg
// coverage` writes `review.json` beside `coverage.json`: every frame it produced, with an empty
// verdict, and the digest of the sources it shot. The agent opens each frame and writes its
// verdict there. `noacg record --review <review.json>` then hands in only a review that is
// complete for the graphic as it is now: every frame of the coverage beside it has a verdict, no
// verdict is left open, and the digest is the current one. A gate cannot prove the frames were
// looked at; a host that keeps the agent's trace counts the frames it opened.
//
// Pure, so the refusals are tested without a browser (cli/test/coverage.test.mjs).

export const REVIEW_FORMAT = 'noacg-review-v1';
export const REVIEW_FILE = 'review.json';

/** What review.json says to whoever opens it. */
export const REVIEW_HOW = 'Open each frame and set its verdict: "ok", or "fixed: <what>" for a frame you fixed and covered again. Anything else is open, and record --review refuses it. A frame with standsFor is one picture for all the states it names: open it once and judge it as each of them. A frame marked carried looks exactly as it did when you closed it in the last review, and keeps that verdict.';

export interface ReviewFrame {
  file: string;
  verdict: string;
  /** The sha256 of the frame's picture when coverage wrote this review: the next coverage keeps a
   *  closed verdict only for a picture drawn again byte for byte as this one. */
  sha256?: string;
  /** The frame's picture is byte for byte the one the last review in this folder closed. */
  carried?: boolean;
  /** How many coverage runs in a row before this one drew this same picture. */
  sameSince?: number;
  /** Every state this one picture is the frame of, its own first, when coverage drew it more than
   *  once byte for byte. The copies are not listed on their own. */
  standsFor?: StoodFor[];
  /** The other names earlier reviews listed this same picture under, for a host that counts looks:
   *  a name holds the picture only for the run it was listed in, `ago` coverage runs back. */
  seenAs?: SeenAs[];
}

export interface SeenAs {
  file: string;
  ago: number;
}

export interface StoodFor {
  file: string;
  shows: string;
}

export interface Review {
  format: string;
  digest: string;
  coverage: string;
  how: string;
  frames: ReviewFrame[];
}

export interface CoverageManifest {
  digest?: string;
  /** `sameAs`: the frame this one is a byte for byte copy of, which holds the verdict for both. */
  frames?: Array<{ file: string; sameAs?: string }>;
  failures?: string[];
  tickerLabelProblems?: string[];
  sponsorStripProblems?: string[];
  standingsProblems?: string[];
}

/** A frame drawn again exactly as the coverage before drew it: the verdict that closed it then
 *  (empty when it was left open), and how many coverage runs in a row have now drawn this same
 *  picture before this one. */
export interface SameFrame {
  verdict: string;
  sameSince: number;
  seenAs?: SeenAs[];
}

/** The frames whose picture an earlier frame already is, byte for byte: the copy's file, then the
 *  file of the first. A frame with no hash is never a copy. */
export function copies(frames: Array<{ file: string; sha256?: string | null }>): Map<string, string> {
  const first = new Map<string, string>();
  const of = new Map<string, string>();
  for (const { file, sha256 } of frames) {
    if (!sha256) continue;
    if (first.has(sha256)) of.set(file, first.get(sha256)!);
    else first.set(sha256, file);
  }
  return of;
}

/**
 * A fresh review of `frames`: every verdict empty, except a frame in `same` that the last review
 * closed, whose picture is the very one it closed (coverage run again after a fix: the frames the
 * fix did not touch). Those keep the verdict that closed them (`ok` or `fixed: <what>`), marked
 * carried, so the look after a fix is the frames that changed. Every frame in `same` says for how
 * many runs its picture has not changed, so a host that keeps the agent's trace can count a look
 * at that same picture after an earlier run. Each frame keeps its picture's sha256, when given,
 * for the next run to compare against.
 */
export function reviewFor(digest: string, frames: Array<{ file: string; sha256?: string; shows?: string }>, same: ReadonlyMap<string, SameFrame> = new Map()): Review {
  const copyOf = copies(frames);
  return {
    format: REVIEW_FORMAT,
    digest,
    coverage: 'coverage.json',
    how: REVIEW_HOW,
    frames: frames.filter((f) => !copyOf.has(f.file)).map((f) => {
      const all = [f, ...frames.filter((c) => copyOf.get(c.file) === f.file)];
      const base = {
        file: f.file,
        ...(f.sha256 ? { sha256: f.sha256 } : {}),
        ...(all.length > 1 ? { standsFor: all.map((c) => ({ file: c.file, shows: c.shows ?? '' })) } : {}),
      };
      // The old verdict was for the states the picture stood for then. A state that only now looks
      // like this (a button that stopped drawing) was never judged, so the picture is open again.
      const before = all.map((c) => same.get(c.file));
      if (!before.every((s) => s !== undefined)) return { ...base, verdict: '' };
      const verdict = before.every((s) => s.verdict) ? before[0].verdict : '';
      const seenAs = before.flatMap((s) => s.seenAs ?? []).filter((n, i, names) => !all.some((c) => c.file === n.file) && names.findIndex((m) => m.file === n.file && m.ago === n.ago) === i);
      return { ...base, verdict, ...(verdict ? { carried: true } : {}), sameSince: Math.min(...before.map((s) => s.sameSince)), ...(seenAs.length ? { seenAs } : {}) };
    }),
  };
}

/** Each frame a review lists, with the sha256 of the picture it recorded, the verdict that closed
 *  it (`ok` or `fixed: <what>`; empty when open), and for how many coverage runs its picture had
 *  been the same. A picture that stood for several frames is one entry for each of them. None for
 *  anything that is not a review. */
export function earlierFrames(review: unknown): Array<{ file: string; sha256: string | null; verdict: string; sameSince: number; seenAs: SeenAs[] }> {
  const r = review as Partial<Review> | null;
  if (!r || typeof r !== 'object' || r.format !== REVIEW_FORMAT || !Array.isArray(r.frames)) return [];
  return r.frames.filter((f) => typeof f?.file === 'string').flatMap((f) => {
    const stoodFor = Array.isArray(f.standsFor) ? f.standsFor.map((c) => c?.file).filter((file) => typeof file === 'string') : [];
    const names = [...new Set([f.file, ...stoodFor])];
    // As the next run will count them: this review is one run back from it.
    const seenAs = [...names.map((file) => ({ file, ago: 1 })), ...(Array.isArray(f.seenAs) ? f.seenAs : []).filter((n) => typeof n?.file === 'string' && Number.isInteger(n.ago)).map((n) => ({ file: n.file, ago: n.ago + 1 }))];
    return names.map((file) => ({
      file,
      sha256: typeof f.sha256 === 'string' && /^[a-f0-9]{64}$/.test(f.sha256) ? f.sha256 : null,
      verdict: verdictState(f.verdict) === 'open' ? '' : String(f.verdict).trim(),
      sameSince: Number.isInteger(f.sameSince) ? Number(f.sameSince) : 0,
      seenAs,
    }));
  });
}

/** `ok`, `fixed: <what>`, or open (empty, or anything else: a note of a problem still there). */
export function verdictState(verdict: unknown): 'ok' | 'fixed' | 'open' {
  const v = typeof verdict === 'string' ? verdict.trim() : '';
  if (/^ok\.?$/i.test(v)) return 'ok';
  if (/^fixed:\s*\S/i.test(v)) return 'fixed';
  return 'open';
}

const short = (digest: string | undefined) => (digest ? digest.replace(/^sha256:/, '').slice(0, 12) : 'none');
const listed = (files: string[]) => (files.length > 6 ? `${files.slice(0, 6).join(', ')} and ${files.length - 6} more` : files.join(', '));

/**
 * What keeps a review from being handed in, or nothing. `coverage` is the coverage.json the review
 * names; `digest` is the graphic's digest now, when known (record knows it once the bridge read
 * the package).
 */
export function reviewProblems({ review, coverage, digest }: { review: unknown; coverage: CoverageManifest | null; digest?: string }): string[] {
  const r = review as Partial<Review> | null;
  if (!r || typeof r !== 'object' || r.format !== REVIEW_FORMAT || !Array.isArray(r.frames)) return [`not a ${REVIEW_FORMAT} file: run \`noacg coverage\` and review the frames it lists`];
  if (!coverage || !Array.isArray(coverage.frames)) return [`no coverage.json beside the review: run \`noacg coverage\` again`];
  if (!coverage.frames.length) return ['the coverage beside the review holds no frame: run `noacg coverage` again'];
  // Renders that could not be shot are frames nobody can look at: that coverage is not complete.
  if (coverage.failures?.length) return [`the coverage could not shoot ${coverage.failures.length} render(s) (${listed(coverage.failures.map((f) => f.split(':')[0]))}): run \`noacg coverage\` again`];
  const problems: string[] = [];
  if (coverage.tickerLabelProblems?.length) problems.push(...coverage.tickerLabelProblems);
  if (coverage.sponsorStripProblems?.length) problems.push(...coverage.sponsorStripProblems);
  if (coverage.standingsProblems?.length) problems.push(...coverage.standingsProblems);
  if (r.digest !== coverage.digest) problems.push(`the review (${short(r.digest)}) is not of the coverage beside it (${short(coverage.digest)})`);
  if (digest && r.digest !== digest) problems.push(`stale: the review is of ${short(r.digest)}, the graphic is now ${short(digest)}. Run \`noacg coverage\` again and review its frames`);
  const verdicts = new Map(r.frames.map((f) => [f?.file, f?.verdict]));
  // A copy is judged by the verdict of the frame it copies, which has to be a listed one itself.
  const originals = new Set(coverage.frames.filter((f) => !f.sameAs).map((f) => f.file));
  const missing = coverage.frames.filter((f) => !(f.sameAs && originals.has(f.sameAs))).map((f) => f.file).filter((file) => !verdicts.has(file));
  if (missing.length) problems.push(`no verdict for ${missing.length} frame(s): ${listed(missing)}`);
  const made = new Set(coverage.frames.map((f) => f.file));
  const foreign = r.frames.map((f) => f?.file).filter((file) => !made.has(file));
  if (foreign.length) problems.push(`${foreign.length} verdict(s) for frames the coverage did not make: ${listed(foreign.map(String))}`);
  const open = r.frames.filter((f) => made.has(f?.file) && verdictState(f?.verdict) === 'open').map((f) => f.file);
  if (open.length) problems.push(`${open.length} frame(s) left open: ${listed(open)}`);
  return problems;
}

/** What a record carries of the review it was handed in with. */
export function reviewSummary(review: Review) {
  const count = (state: 'ok' | 'fixed') => review.frames.filter((f) => verdictState(f.verdict) === state).length;
  return { digest: review.digest, frames: review.frames.length, ok: count('ok'), fixed: count('fixed'), verdicts: review.frames.map((f) => ({ file: f.file, verdict: f.verdict.trim(), ...(f.carried ? { carried: true } : {}), ...(f.sameSince ? { sameSince: f.sameSince } : {}), ...(f.standsFor?.length ? { standsFor: f.standsFor.map((c) => c.file) } : {}), ...(f.seenAs?.length ? { seenAs: f.seenAs } : {}) })) };
}
