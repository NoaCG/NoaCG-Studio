// MEDIA NAMES AND SIZES CASPARCG PLAYS BADLY (GOALS outcome 5). After three live streams the
// owner's CasparCG server threw errors on files whose names held spaces or Nordic letters, so the
// playout server picker warns on such a name and suggests a safe one, and flags a clip whose data
// rate is so high that it would play more reliably transcoded. Both are advice: nothing is renamed
// or converted here.
//
// A safe name keeps to plain ASCII letters, digits, `_`, `-` and `.` in every folder and file
// name. CasparCG names a file by its path under the media folder with `/` between folders, so a
// folder's name is checked as well.
//
// Pure and Node-importable: scripts/media-name.test.mjs drives it.

const SAFE_PART = /^[A-Za-z0-9_.-]+$/;

/** Letters that do not split into a base letter and a mark, spelled the way a Nordic or German
 *  speaker would type them in ASCII. */
const SPELLED: Record<string, string> = { æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'OE', ß: 'ss', þ: 'th', Þ: 'TH', ð: 'd', Ð: 'D', đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', ı: 'i' };

/** Whether CasparCG can be trusted with this name as it is. */
export function mediaNameSafe(name: string): boolean {
  return name.split('/').every((part) => SAFE_PART.test(part));
}

function safePart(part: string, fallback: string): string {
  const ascii = [...part.normalize('NFKD')].map((c) => SPELLED[c] ?? c).join('').replace(/[̀-ͯ]/g, '');
  const safe = ascii.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/_+/g, '_').replace(/\.{2,}/g, '.').replace(/^[_.]+|[_.]+$/g, '');
  // Windows refuses these as a file or folder name, whatever follows the first dot.
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(safe.split('.')[0])) return `${safe}_`;
  return safe || fallback;
}

/**
 * A name CasparCG can be trusted with for `name`: accents dropped (`ä` -> `a`), `æ` and `ß`
 * spelled out, spaces and anything else replaced by `_`. When `taken` (the names already on the
 * server) holds it, `_2`, `_3` and so on are added, compared without letter case as CasparCG does.
 */
export function safeMediaName(name: string, taken: Iterable<string> = []): string {
  const parts = name.split('/').filter(Boolean);
  const safe = parts.map((part, i) => safePart(part, i === parts.length - 1 ? 'clip' : 'folder')).join('/');
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  used.delete(name.toLowerCase());
  if (!used.has(safe.toLowerCase())) return safe;
  for (let n = 2; ; n++) if (!used.has(`${safe}_${n}`.toLowerCase())) return `${safe}_${n}`;
}

/**
 * The safe name for the FILE's own name in `name` (`KVÄLL/goal replay` -> `goal_replay`), free among
 * the files beside it in the folder it is in now. Only the file is renamed, so it is compared with
 * the names of its siblings, never with names under a renamed parent.
 */
export function safeLeafName(name: string, taken: Iterable<string> = []): string {
  const cut = name.lastIndexOf('/');
  const parent = name.slice(0, cut + 1).toLowerCase();
  const siblings = [...taken].filter((n) => n.toLowerCase().startsWith(parent) && !n.slice(parent.length).includes('/')).map((n) => n.slice(parent.length));
  return safeMediaName(name.slice(cut + 1), siblings);
}

/**
 * The average data rate above which a clip is flagged, in bits per second. Edit codecs CasparCG
 * plays routinely stay below it even at 1080p50 (ProRes 422 HQ about 367 Mbit/s, DNxHD 365), while
 * uncompressed video (8-bit 4:2:2 1080p25 is about 830 Mbit/s) and most alpha video stored as PNG
 * or QuickTime Animation are above it.
 */
export const HEAVY_BITS_PER_SECOND = 500_000_000;

/** A clip's average data rate in bits per second, or undefined when its size or length is unknown. */
export function mediaBitRate(item: { bytes?: number; frames?: number; fps?: number }): number | undefined {
  if (!item.bytes || !item.frames || !item.fps || item.bytes <= 0 || item.frames <= 0 || item.fps <= 0) return undefined;
  return (item.bytes * 8) / (item.frames / item.fps);
}

/** Whether a listed clip is heavy enough that transcoding it would help playout. Only a movie with
 *  a known size and length is judged: a still or an audio file never is. */
export function mediaHeavy(item: { kind?: string; bytes?: number; frames?: number; fps?: number }): boolean {
  if (item.kind?.toLowerCase() !== 'movie') return false;
  const rate = mediaBitRate(item);
  return rate !== undefined && rate > HEAVY_BITS_PER_SECOND;
}
