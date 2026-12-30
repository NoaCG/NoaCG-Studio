// What the public list of releases on GitHub says about a newer Bridge. Nothing about the person or the studio is sent.
import { TEST } from './test.js';

const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases?per_page=100';
export const PROOF = '.sigstore.json';
export const fileOf = (version: string) => `NoaCG-Bridge-${version}.exe`;

export interface GitHubRelease {
  tag_name: string;
  name: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: { name: string; size: number; browser_download_url: string }[];
}
/** What a Bridge fetches of a version. */
export interface UpdateFiles {
  version: string;
  from: string;
  size: number;
  proof: string;
}
export interface Newest {
  version: string;
  /** Null when the release has no proof: then it can only be downloaded by hand. */
  files: UpdateFiles | null;
  published: number;
}

const parts = (version: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number) ?? null;
/** Whether a version comes after another. A text that is no version comes after nothing. */
export function after(one: string, other: string): boolean {
  const [a, b] = [parts(one), parts(other)];
  if (!a || !b) return false;
  const at = a.findIndex((part, i) => part !== b[i]);
  return at !== -1 && a[at] > b[at];
}

const versionOf = ({ tag_name }: GitHubRelease) => (tag_name.startsWith('bridge-v') && parts(tag_name.slice(8)) ? tag_name.slice(8) : null);
/** Withdrawn by the word in its title. Not to be in the list says nothing: it holds the last hundred releases of
 *  everything that NoaCG makes. */
const isWithdrawn = ({ name }: GitHubRelease) => /withdrawn/i.test(name ?? '');

/** The newest version after this one, and every one that was withdrawn. */
export function read(list: GitHubRelease[], version: string): { newest: Newest | null; withdrawn: string[]; known: string[] } {
  let newest: Newest | null = null;
  const withdrawn: string[] = [];
  const known: string[] = [];
  for (const release of list) {
    const its = versionOf(release);
    if (!its || release.draft) continue;
    known.push(its);
    if (isWithdrawn(release)) withdrawn.push(its);
    else if (!release.prerelease && after(its, newest?.version ?? version)) {
      const [exe, proof] = ['', PROOF].map((end) => release.assets.find(({ name }) => name === fileOf(its) + end));
      if (exe) newest = { version: its, published: Date.parse(release.published_at ?? '') || Date.now(), files: proof ? { version: its, from: exe.browser_download_url, size: exe.size, proof: proof.browser_download_url } : null };
    }
  }
  return { newest, withdrawn, known };
}

/** The list, or null without the internet and when GitHub does not answer. It names no version of GitHub's API: GitHub
 *  refuses the ones that it retired, and an exe of today still asks in years. */
export async function releases(stop: AbortSignal): Promise<GitHubRelease[] | null> {
  try {
    const answer = await fetch(TEST?.releases ?? RELEASES, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.any([stop, AbortSignal.timeout(10_000)]) });
    const list: unknown = answer.ok ? await answer.json() : null;
    return Array.isArray(list) ? (list as GitHubRelease[]) : null;
  } catch {
    return null;
  }
}
