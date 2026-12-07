// The licence of a Google Fonts family, checked before the studio embeds it (issue #3080).
//
// WHY: a family picked in the font picker is embedded in the graphic and REDISTRIBUTED by every
// export, and OFL 1.1 §2 (like the Apache and Ubuntu licences) requires each redistributed copy
// to contain the copyright notice and the licence. The css2 API that serves the file says nothing
// about its licence, so the licence comes from Google's own font repository (google/fonts): the
// family's METADATA.pb names the licence and the folder it sits in, and the licence file beside
// it is the text that has to travel. A family whose licence cannot be confirmed this way is
// refused, never embedded without one.
//
// THE SAME CHECK AS `noacg fonts add` (cli/src/googleFonts.ts planGoogleFont, step 1). Neither
// side can import the other (the studio imports nothing outside src/, the CLI is a published
// package rooted at cli/src), so scripts/google-font-licence.test.mjs runs both against the same
// fixtures and fails when they disagree. The one deliberate difference is `ufl/`: the CLI refuses
// it, the picker has always offered Ubuntu, and the Ubuntu Font Licence allows embedding and
// redistribution with the licence included, which is what this does.

/** The licence a family is under, carried with its `CustomFont` into the @font-face it writes. */
export interface FontLicence {
  /** Google's name for the family the licence belongs to (the face may be re-labelled). */
  family: string;
  /** "SIL Open Font License 1.1", "Apache License 2.0" or "Ubuntu Font Licence 1.0". */
  name: string;
  /** The family's copyright line. */
  copyright: string;
  /** The full licence file, as google/fonts ships it. */
  text: string;
}

export type LicenceFetch = (url: string) => Promise<{ ok: boolean; text(): Promise<string> }>;

const REPO = 'https://raw.githubusercontent.com/google/fonts/main';

/** The longest licence text and copyright line a saved look keeps (api/_lib/me/packageShape.ts). */
export const LICENCE_TEXT_MAX = 40_000;
export const LICENCE_COPYRIGHT_MAX = 2_000;

/** By google/fonts directory: the METADATA.pb value, the licence file's name, its display name. */
export const GOOGLE_FONT_LICENCES = [
  { dir: 'ofl', metadata: 'OFL', file: 'OFL.txt', name: 'SIL Open Font License 1.1' },
  { dir: 'apache', metadata: 'APACHE2', file: 'LICENSE.txt', name: 'Apache License 2.0' },
  { dir: 'ufl', metadata: 'UFL', file: 'UFL.txt', name: 'Ubuntu Font Licence 1.0' },
] as const;

/** google/fonts names a family's folder by its lowercase letters and digits (model/fonts.ts
 *  `fontNameKey`, restated so this module imports nothing and api/ can read its limits). */
const repoSlug = (family: string) => family.toLowerCase().replace(/[^a-z0-9]/g, '');

const top = (text: string, key: string) => new RegExp(`^${key}: "([^"]*)"`, 'm').exec(text)?.[1] ?? '';

/** A licence file's own copyright line, for when METADATA.pb names none. */
export function firstCopyrightLine(text: string): string {
  return (text.split('\n').map((l) => l.trim()).find((l) => /^copyright/i.test(l)) ?? '').slice(0, LICENCE_COPYRIGHT_MAX);
}

async function getText(fetchFn: LicenceFetch, url: string): Promise<string | null> {
  try {
    const res = await fetchFn(url);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

/**
 * Find and check one family's licence. Throws, in words a user can act on, when the licence
 * cannot be confirmed: the caller then embeds nothing.
 */
export async function fetchGoogleFontLicence(family: string, fetchFn: LicenceFetch = (url) => fetch(url)): Promise<FontLicence> {
  const slug = repoSlug(family);
  const refused = `The licence of “${family}” could not be checked, so it was not added.`;
  if (!slug) throw new Error(refused);
  // A family sits in one directory: ask all three at once.
  const metas = await Promise.all(GOOGLE_FONT_LICENCES.map((l) => getText(fetchFn, `${REPO}/${l.dir}/${slug}/METADATA.pb`)));
  for (const [i, licence] of GOOGLE_FONT_LICENCES.entries()) {
    const meta = metas[i];
    if (meta === null) continue;
    const name = top(meta, 'name');
    if (top(meta, 'license') !== licence.metadata || name.toLowerCase() !== family.trim().toLowerCase()) throw new Error(refused);
    const text = await getText(fetchFn, `${REPO}/${licence.dir}/${slug}/${licence.file}`);
    // A `}` would end the @font-face rule the licence is written into (model/fonts.ts); none of
    // google/fonts' licence files has one. The length cap is the one a saved look keeps
    // (api/_lib/me/packageShape.ts), so a licence is never accepted here and dropped there.
    if (!text || text.trim().length < 200 || text.length > LICENCE_TEXT_MAX || text.includes('}')) throw new Error(refused);
    // A protobuf text string may escape a quote (\"); read past it, then unescape.
    const quoted = /^\s+copyright: "((?:[^"\\]|\\.)*)"/m.exec(meta)?.[1]?.replace(/\\(.)/g, '$1');
    const copyright = quoted ? quoted.slice(0, LICENCE_COPYRIGHT_MAX) : firstCopyrightLine(text);
    return { family: name, name: licence.name, copyright, text: text.trim() };
  }
  throw new Error(refused);
}
