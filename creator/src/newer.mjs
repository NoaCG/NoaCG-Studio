// Whether a newer Creator is out, and whether this one was withdrawn. Both stand in the public list of
// releases on GitHub, the same list that the download page reads. Nothing about the person is sent.

export const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases?per_page=100';
/** Where a person gets Creator and its guide, how to report a fault, and what changed in every version. */
const PAGES = { get: 'https://noacg.studio/creator', guide: 'https://noacg.studio/creator', report: 'https://noacg.studio/creator#report', changes: 'https://noacg.studio/changelog#creator' };

/** For the time before those pages are there. */
const MEANWHILE = { report: 'https://github.com/NoaCG/NoaCG-Studio/issues/new?template=bug.yml', get: 'https://github.com/NoaCG/NoaCG-Studio/releases', guide: 'https://github.com/NoaCG/NoaCG-Studio/tree/main/creator#readme', changes: 'https://github.com/NoaCG/NoaCG-Studio/blob/main/creator/CHANGELOG.md' };
/** @param {'report'|'get'|'guide'|'changes'} why */
export async function whereTo(why, get = fetch) {
  const there = await get(PAGES[why], { method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(5_000) }).then(({ ok }) => ok, () => false);
  return there ? PAGES[why] : MEANWHILE[why];
}

const TAG = /^creator-v(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/;
// 0.1.0 comes after 0.1.0-alpha.9.
const parts = (tag) => TAG.exec(tag)?.slice(1).map((part) => (part === undefined ? Infinity : Number(part))) ?? null;
const after = (one, other) => { const at = one.findIndex((part, index) => part !== other[index]); return at !== -1 && one[at] > other[at]; };

/** The file of a release for this computer. A system without one hears of no newer version. */
const forThis = (platform, processor) => ({ win32: /-Setup\.exe$/, darwin: new RegExp(`-mac-(${processor}|universal)\\.(dmg|zip)$`), linux: /-amd64\.deb$/ })[platform] ?? /^$/;

/** A release is withdrawn by the word in its title. Its files are deleted then, and the page stays to say why.
 *  @param {string} version the one that runs
 *  @param {{ tag_name: string, name: string, draft: boolean, assets: { name: string }[] }[]} releases */
export function compare(version, releases, { platform = process.platform, arch = process.arch } = {}) {
  const mine = `creator-v${version}`;
  const known = parts(mine);
  const own = releases.filter(({ tag_name, draft }) => !draft && parts(tag_name));
  const withdrawn = own.some(({ tag_name, name }) => tag_name === mine && /withdrawn/i.test(name ?? ''));
  const offered = own.filter(({ name, assets }) => !/withdrawn/i.test(name ?? '') && assets?.some((asset) => forThis(platform, arch).test(asset.name)))
    .map(({ tag_name }) => tag_name).sort((one, other) => (after(parts(one), parts(other)) ? -1 : 1))[0];
  const newer = known && offered && after(parts(offered), known) ? offered.slice('creator-v'.length) : null;
  return { newer, withdrawn };
}

/** What a Creator for Windows fetches of a version to install it by itself: the installer and the proof that it is
 *  ours. Null for a version that is withdrawn, is not in the list, or lacks one of them. */
export function filesOf(version, releases) {
  const release = releases.find(({ tag_name, draft }) => !draft && tag_name === `creator-v${version}`);
  if (!release || /withdrawn/i.test(release.name ?? '')) return null;
  const [setup, proof] = ['', PROOF].map((end) => release.assets?.find(({ name }) => name === `${setupOf(version)}${end}`));
  return setup && proof ? { name: setup.name, from: setup.browser_download_url, size: setup.size, proof: proof.browser_download_url } : null;
}
export const setupOf = (version) => `NoaCG-Creator-${version}-Setup.exe`;
export const PROOF = '.sigstore.json';

/** The public list, or null without the internet and when GitHub does not answer. */
export async function releasesOf(get = fetch) {
  try {
    const answer = await get(RELEASES, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    const list = answer.ok ? await answer.json() : null;
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}
