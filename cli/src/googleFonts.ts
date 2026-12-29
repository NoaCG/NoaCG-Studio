// `noacg fonts add` - one Google Fonts family into a package's `fonts/`, with its licence.
//
// The package contract (skill references/package.md) says a font is COPIED into `fonts/` and
// declared with `@font-face`, never linked, and that it is bundled only when its licence allows
// it, with the licence text beside it (SKILL.md "The user's brand"). In the trials agents did
// this by hand and left the licence out, so this module does all of it or none of it:
//
//   1. The licence is checked FIRST, against Google's own font repository (google/fonts): the
//      family's METADATA.pb must sit under `ofl/` or `apache/` and name that licence, and the
//      licence file must download. Anything else is refused before a byte is written - a family
//      we cannot license-check is not one we can redistribute.
//   2. The files come from the css2 API, the same door the studio's font picker uses
//      (src/model/googleFonts.ts), asked as a modern browser so it answers with woff2. The
//      latin and latin-ext blocks are kept: the coverage every bundled face ships.
//   3. The licence lands twice. Beside the bytes as `fonts/<slug>-OFL.txt`, for the folder; and
//      in full as a comment above the family's @font-face blocks in template.css, because the
//      studio keeps only a package's binary assets (model/importTemplate.ts ASSET_MIME), so the
//      .txt never reaches a save or an export, while the CSS does (OFL 1.1 §2 allows the
//      licence as a human-readable header). Each block then carries an `Imported font` comment,
//      the form the studio reads back as an imported face (model/fonts.ts importedFontFamilies).
//
// Network goes through `fetch` passed in, so the tests run against a local fixture.

export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> }>;

const REPO = 'https://raw.githubusercontent.com/google/fonts/main';

/** The licences a family may come under, by google/fonts directory: the METADATA.pb value, the
 *  licence file's name in the repo, and how the CSS comment names it. Other directories (`ufl/`)
 *  are refused: their terms are not ones this command has checked. */
const LICENCES = [
  { dir: 'ofl', metadata: 'OFL', file: 'OFL.txt', name: 'SIL Open Font License 1.1' },
  { dir: 'apache', metadata: 'APACHE2', file: 'LICENSE.txt', name: 'Apache License 2.0' },
] as const;

/** Subsets kept, in the order written. Latin covers ASCII and Western European accents;
 *  latin-ext the rest of Europe's Latin letters - what the bundled faces ship. */
const SUBSETS = ['latin', 'latin-ext'] as const;

/** Google serves woff2 only to a browser it recognises; Node's own user agent gets TTF. */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/** google/fonts names a family's folder by its lowercase letters and digits ("Source Serif 4" -> sourceserif4). */
export function repoSlug(family: string): string {
  return family.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The file-name stem in the package ("Source Serif 4" -> source-serif-4). */
export function fileSlug(family: string): string {
  return family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export interface FamilyMetadata {
  name: string;
  /** The first font's `copyright:` line. */
  copyright: string;
  license: string;
  category: string;
  /** The `wght` axis, when the family is variable. */
  wght?: [number, number];
  /** Upright static weights, ascending. */
  weights: number[];
  /** The weights it has a slanted face for, ascending; a variable family lists one or none. */
  italics: number[];
}

/** The weights the drawn texts of a package's page want `family` SLANTED in, inherited values
 *  included. A slant that only a class gives is not seen, and is tilted as before. */
export function slantedWeights(html: string, family: string): number[] {
  const found = new Set<number>();
  type Look = { tag: string; family: string; weight: number; italic: boolean };
  const open: Look[] = [];
  for (const [, close, name, attrs, single] of html.matchAll(/<!--[\s\S]*?-->|<(\/?)(svg|g|a|text|tspan|textPath)\b((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>/gi)) {
    if (!name) continue; // a comment, read whole so that nothing inside it counts
    const tag = name.toLowerCase();
    if (close) {
      const at = open.map((look) => look.tag).lastIndexOf(tag);
      if (at >= 0) open.length = at;
      continue;
    }
    const attr = (key: string) => new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs)?.slice(1).find((v) => v !== undefined)?.replace(/&quot;|&#39;|&apos;/g, "'");
    const style = attr('style') ?? '';
    const say = (key: string) => (new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`, 'i').exec(style)?.[1] ?? attr(key))?.trim();
    const up = open[open.length - 1];
    const [face, weight, slant] = [say('font-family'), say('font-weight'), say('font-style')];
    const look: Look = {
      tag,
      family: face === undefined ? (up?.family ?? '') : face.split(',')[0].replace(/["']/g, '').trim().toLowerCase(),
      weight: weight === undefined ? (up?.weight ?? 400) : weight === 'bold' ? 700 : Number(weight) || 400,
      italic: slant === undefined ? (up?.italic ?? false) : /^(?:italic|oblique)/.test(slant),
    };
    if (look.italic && look.family === family.trim().toLowerCase() && /^t/.test(tag)) found.add(look.weight);
    if (!single) open.push(look);
  }
  return [...found].sort((a, b) => a - b);
}

/** The weight a browser would take for `wanted` (CSS Fonts, "font style matching"). */
function nearest(weights: number[], wanted: number): number {
  const above = weights.filter((w) => w >= wanted);
  const below = weights.filter((w) => w < wanted).reverse();
  if (above[0] === wanted) return wanted;
  if (wanted >= 400 && wanted <= 500) return [...above.filter((w) => w <= 500), ...below, ...above][0];
  return (wanted < 400 ? [...below, ...above] : [...above, ...below])[0];
}

/** The fields of a METADATA.pb (protobuf text format) this command reads. */
export function parseMetadata(text: string): FamilyMetadata {
  const top = (key: string) => new RegExp(`^${key}: "([^"]*)"`, 'm').exec(text)?.[1] ?? '';
  const [weights, italics] = [new Set<number>(), new Set<number>()];
  for (const m of text.matchAll(/fonts \{([^}]*)\}/g)) {
    const w = /weight: (\d+)/.exec(m[1]);
    if (w && /style: "normal"/.test(m[1])) weights.add(Number(w[1]));
    if (w && /style: "italic"/.test(m[1])) italics.add(Number(w[1]));
  }
  const axis = /axes \{\s*tag: "wght"\s*min_value: ([\d.]+)\s*max_value: ([\d.]+)/.exec(text);
  return {
    name: top('name'),
    copyright: /^\s+copyright: "([^"]*)"/m.exec(text)?.[1] ?? '',
    license: top('license'),
    category: top('category'),
    wght: axis ? [Math.round(Number(axis[1])), Math.round(Number(axis[2]))] : undefined,
    weights: [...weights].sort((a, b) => a - b),
    italics: [...italics].sort((a, b) => a - b),
  };
}

export interface CssFace {
  subset: string;
  weight: string;
  style: 'normal' | 'italic';
  url: string;
  unicodeRange: string;
}

/** The @font-face blocks of a css2 response, with the subset label Google writes above each. */
export function parseCss2(css: string): CssFace[] {
  const faces: CssFace[] = [];
  for (const m of css.matchAll(/(?:\/\*\s*([^*]*?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g)) {
    const body = m[2];
    const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s'"]+\.woff2)\)/.exec(body)?.[1];
    if (!url) continue;
    faces.push({
      subset: m[1] ?? '',
      weight: /font-weight:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? '400',
      style: /font-style:\s*italic/.test(body) ? 'italic' : 'normal',
      url,
      unicodeRange: /unicode-range:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? '',
    });
  }
  return faces;
}

/** A fallback stack for the family's category, so text before the font loads keeps its shape. */
function fallbackFor(category: string): string {
  if (category === 'SERIF') return 'Georgia, "Times New Roman", serif';
  if (category === 'MONOSPACE') return 'Consolas, "Courier New", monospace';
  return 'Arial, sans-serif';
}

export interface FontPlan {
  family: string;
  licence: string;
  copyright: string;
  /** Files to write, relative to the package: the font files and the licence text. */
  files: Array<{ path: string; bytes: Uint8Array }>;
  /** The licence comment and @font-face blocks to append to the stylesheet. */
  css: string;
  /** What to set `--font-heading` (or any font-family) to. */
  stack: string;
}

/** A refusal: the family could not be license-checked or fetched. Exit 1, nothing written. */
export class FontRefused extends Error {}

/** One request, with a deadline. A network that fails or stalls is a refusal naming the host,
 *  not a crash: nothing has been written yet when any request is made. */
async function get(fetchFn: Fetch, url: string, headers?: Record<string, string>): ReturnType<Fetch> {
  try {
    return await fetchFn(url, { headers, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new FontRefused(`${new URL(url).host} could not be reached (${e instanceof Error ? e.message : String(e)}), so nothing was added.`);
  }
}

async function getText(fetchFn: Fetch, url: string): Promise<string | null> {
  const res = await get(fetchFn, url);
  return res.ok ? res.text() : null;
}

/** Find, license-check and download one Google family. Writes nothing; the caller does. */
/** `refPrefix` is the way from the stylesheet to the package root: `../` for the contract's
 *  `css/template.css`, '' for a stylesheet at the root. `slanted`: the weights the artwork uses
 *  slanted, whose files come beside every upright one. */
export async function planGoogleFont(family: string, fetchFn: Fetch, refPrefix = '', slanted: number[] = []): Promise<FontPlan> {
  const slug = repoSlug(family);
  if (!slug) throw new FontRefused(`"${family}" is not a font family name.`);
  // 1. The licence, before anything else.
  let found: { licence: (typeof LICENCES)[number]; meta: FamilyMetadata } | null = null;
  for (const licence of LICENCES) {
    const text = await getText(fetchFn, `${REPO}/${licence.dir}/${slug}/METADATA.pb`);
    if (text) {
      found = { licence, meta: parseMetadata(text) };
      break;
    }
  }
  if (!found) {
    throw new FontRefused(
      `Google Fonts has no "${family}" under the OFL or Apache licence that this command can find, so its licence cannot be ` +
        'checked and it is not added. Check the spelling against fonts.google.com; a family under another licence, or one ' +
        'filed under a different name, is bundled by hand with its files and licence text.',
    );
  }
  const { licence, meta } = found;
  if (meta.license !== licence.metadata) {
    throw new FontRefused(`"${meta.name || family}" says its licence is "${meta.license}", not ${licence.name}, so it is not added.`);
  }
  if (meta.name.toLowerCase() !== family.trim().toLowerCase()) {
    throw new FontRefused(`Google's family is called "${meta.name}", not "${family}". Run it again with that name.`);
  }
  const licenceText = await getText(fetchFn, `${REPO}/${licence.dir}/${slug}/${licence.file}`);
  if (!licenceText || licenceText.trim().length < 200) {
    throw new FontRefused(`The licence file for "${meta.name}" could not be downloaded, so it is not added.`);
  }
  const copyright = meta.copyright || (licenceText.split('\n').map((l) => l.trim()).find((l) => /^copyright/i.test(l)) ?? '');

  // 2. The files: one variable file per subset, or one per static weight, and the slanted ones the artwork uses.
  const range = meta.wght && `${meta.wght[0]}..${meta.wght[1]}`;
  const uprights: Array<number | string> = range ? [range] : meta.weights.length ? meta.weights : [400];
  const wanted = meta.italics.length ? slanted : [];
  const italics: Array<number | string> = range && wanted.length ? [range] : [...new Set(wanted.map((w) => nearest(meta.italics, w)))].sort((a, b) => a - b);
  const axis = italics.length ? `ital,wght@${[...uprights.map((w) => `0,${w}`), ...italics.map((w) => `1,${w}`)].join(';')}` : `wght@${uprights.join(';')}`;
  const name = encodeURIComponent(meta.name).replace(/%20/g, '+');
  const cssRes = await get(fetchFn, `https://fonts.googleapis.com/css2?family=${name}:${axis}&display=swap`, { 'User-Agent': BROWSER_UA });
  if (!cssRes.ok) throw new FontRefused(`Google Fonts answered ${cssRes.status} for "${meta.name}".`);
  const faces = parseCss2(await cssRes.text()).filter((f) => (SUBSETS as readonly string[]).includes(f.subset));
  if (!faces.length) throw new FontRefused(`Google Fonts offered no latin woff2 file for "${meta.name}".`);

  const stem = fileSlug(meta.name);
  const licencePath = `fonts/${stem}-${licence.file}`;
  // A `*/` or `*` would end or confuse the comment the studio reads the face back by.
  const note = `${meta.name} from Google Fonts, ${licence.name}: ${licencePath}. ${copyright}`.replace(/\*/g, '').trim();
  const files: FontPlan['files'] = [];
  const blocks: string[] = [];
  for (const subset of SUBSETS) {
    for (const face of faces.filter((f) => f.subset === subset)) {
      const weightPart = `${meta.wght ? '' : `-${face.weight}`}${face.style === 'italic' ? '-italic' : ''}`;
      const path = `fonts/${stem}${weightPart}-${subset}.woff2`;
      const res = await get(fetchFn, face.url);
      if (!res.ok) throw new FontRefused(`The ${subset} file of "${meta.name}" answered ${res.status}.`);
      files.push({ path, bytes: new Uint8Array(await res.arrayBuffer()) });
      blocks.push(
        `/* Imported font (${note}) */\n@font-face {\n  font-family: "${meta.name}";\n  font-style: ${face.style};\n  font-weight: ${face.weight};\n` +
          `  font-display: swap;\n  src: url("${refPrefix}${path}") format("woff2");\n${face.unicodeRange ? `  unicode-range: ${face.unicodeRange};\n` : ''}}`,
      );
    }
  }
  files.push({ path: licencePath, bytes: new TextEncoder().encode(licenceText) });
  return {
    family: meta.name,
    licence: licence.name,
    copyright,
    files,
    // A comment cannot hold its own terminator.
    css: `/* ${meta.name}: font licence (${licence.name}). It travels with these @font-face rules.\n\n${licenceText.trim().replace(/\*\//g, '* /')}\n*/\n\n${blocks.join('\n\n')}`,
    stack: `"${meta.name}", ${fallbackFor(meta.category)}`,
  };
}

/** Whether a stylesheet already declares an @font-face for this family. */
export function declaresFamily(css: string, family: string): boolean {
  const want = family.toLowerCase();
  return [...css.matchAll(/@font-face\s*\{[^}]*?font-family:\s*["']?([^"';]+)["']?/g)].some((m) => m[1].trim().toLowerCase() === want);
}
