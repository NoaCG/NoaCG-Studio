// Whether a newer Creator is out, and whether this one was withdrawn. Both stand in the public list of
// releases on GitHub, the same list that the download page reads. Nothing about the person is sent.

export const RELEASES = 'https://api.github.com/repos/NoaCG/NoaCG-Studio/releases?per_page=100';
/** Where a person gets Creator, and how to report a fault. */
export const PAGE = 'https://noacg.studio/creator';

/** For the time before that page is there. */
const REPORT = 'https://github.com/NoaCG/NoaCG-Studio/issues/new?template=bug.yml';
/** Where a fault can be reported now. */
export async function whereToReport(get = fetch) {
  const there = await get(PAGE, { method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(5_000) }).then(({ ok }) => ok, () => false);
  return there ? `${PAGE}#report` : REPORT;
}

const TAG = /^creator-v(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/;
// 0.1.0 comes after 0.1.0-alpha.9.
const parts = (tag) => TAG.exec(tag)?.slice(1).map((part) => (part === undefined ? Infinity : Number(part))) ?? null;
const after = (one, other) => { const at = one.findIndex((part, index) => part !== other[index]); return at !== -1 && one[at] > other[at]; };

/** The file of a release for this computer. A system without one hears of no newer version. */
const forThis = (platform, processor) => ({ win32: /\.exe$/, darwin: new RegExp(`-mac-(${processor}|universal)\\.(dmg|zip)$`), linux: /-amd64\.deb$/ })[platform] ?? /^$/;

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

/** Without the internet, or when GitHub does not answer, there is no news. */
export async function askForNewer(version, get = fetch) {
  try {
    const answer = await get(RELEASES, { credentials: 'omit', signal: AbortSignal.timeout(10_000) });
    if (answer.ok) return compare(version, await answer.json());
  } catch { /* the next start asks again */ }
  return { newer: null, withdrawn: false };
}
