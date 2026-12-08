// A Google font picked before #3080 gets its licence at export (issue #3104).
//
// WHY: since #3080 the font picker writes a Google family's copyright line and licence into the
// face's @font-face rule (model/fonts.ts customFontFaceCss), and every export copies it into
// fonts/FONT_LICENSES.md. A graphic or saved look made with the picker before that has a plain
// `/* Imported font */` rule and no licence, so it still redistributes the font without the
// notice OFL 1.1 §2 requires. This adds the licence to such a rule as the package is built, like
// `upgradeFontCss` and the sound runtime upgrade: the saved record is left as it is.
//
// WHICH RULES: only a rule that looks exactly like one the old picker wrote. Its family is in the
// Google index, its file is at the picker's path (`fonts/<family-slug>-<weight>.woff2`, with the
// `-N` a name clash adds), and it carries no licence of its own or from the stylesheet. Anything
// else, a real upload above all, is left byte for byte. An upload that happens to be a Google
// family saved under that same file name gets the licence too, which is what its licence asks.
//
// NETWORK: the licence comes from google/fonts, the same check the picker runs
// (model/googleFontLicence.ts). The export never waits on it for long and never fails for it:
// offline it asks nothing, every family is asked at once under one short deadline, and when the
// answer does not come the package is built as before with one plain line for the user. A family
// google/fonts answers but does not confirm is left silently, as the picker would refuse it.

import { fontLicenceCss, fontLicencesInCss, ruleFamily } from '../model/fonts';
import { fetchGoogleFontLicence, type FontLicence, type LicenceFetch } from '../model/googleFontLicence';
import { googleFontFileStem, loadGoogleFontIndex } from '../model/googleFonts';
import { matchesOf } from '../model/regexMatches';
import type { SpxTemplate } from '../model/types';

const IMPORTED_RULE_RE = /(\/\* Imported font[^*]*\*\/\s*)(@font-face\s*\{[^}]*\})/g;

/** How long one export waits for google/fonts, all families together. */
const DEADLINE_MS = 5000;
/** How long a failed network answer is remembered, so a production of many graphics asks once. */
const RETRY_AFTER_MS = 60_000;

/** What google/fonts said per family (lowercased): a licence, `null` for a confirmed refusal (kept
 *  for the session), or the time a network failure happened. */
/** The Google index's family names, lowercased, built once. */
let googleFamilies: Promise<Set<string>> | null = null;

const answers = new Map<string, FontLicence | null | { failedAt: number }>();

const ruleUrls = (rule: string) => matchesOf(rule, /url\(\s*["']?([^"')\s]+)["']?\s*\)/g).map((m) => m[1]);

/** Whether an `Imported font` rule is one the old picker wrote with no licence: its file is at the
 *  picker's path for its family. Returns that family, else undefined. */
function pickerFamily(rule: string, licensed: Set<string>): string | undefined {
  const family = ruleFamily(rule);
  if (!family || licensed.has(family.toLowerCase()) || fontLicencesInCss(rule).length) return undefined;
  const stem = googleFontFileStem(family);
  const pickerPath = new RegExp(`^fonts/${stem}-\\d+(?:-\\d+)?\\.woff2$`);
  return stem && ruleUrls(rule).some((u) => pickerPath.test(u)) ? family : undefined;
}

/** The families whose rules look like the old picker's and carry no licence, by lowercase key. */
function candidates(css: string, licensed: Set<string>): Map<string, string> {
  const found = new Map<string, string>();
  for (const m of matchesOf(css, IMPORTED_RULE_RE)) {
    const family = pickerFamily(m[2], licensed);
    if (family) found.set(family.toLowerCase(), family);
  }
  return found;
}

/** The licence of each family, asked at once under one deadline. `offline` is true when a family
 *  went unanswered because the network did not answer (never for a refusal). */
async function licencesFor(families: string[]): Promise<{ licences: Map<string, FontLicence>; offline: string[] }> {
  const licences = new Map<string, FontLicence>();
  const offline: string[] = [];
  const ask: string[] = [];
  for (const family of families) {
    const key = family.toLowerCase();
    const known = answers.get(key);
    if (known === null) continue;
    if (known && 'text' in known) licences.set(key, known);
    else if (known && Date.now() - known.failedAt < RETRY_AFTER_MS) offline.push(family);
    else ask.push(family);
  }
  if (!ask.length) return { licences, offline };
  if (globalThis.navigator?.onLine === false) return { licences, offline: [...offline, ...ask] };
  const signal = AbortSignal.timeout(DEADLINE_MS);
  await Promise.all(
    ask.map(async (family) => {
      const key = family.toLowerCase();
      let unreachable = false;
      // A 404 is google/fonts' answer (the family is not in that folder). Any other failure, a
      // network error, a 403/429/5xx or a body cut off after the headers, is the network's, so it
      // is tried again on a later export.
      const lost = (err: unknown) => {
        unreachable = true;
        throw err;
      };
      const fetchFn: LicenceFetch = (url) =>
        fetch(url, { signal }).then((res) => {
          if (!res.ok && res.status !== 404) unreachable = true;
          return { ok: res.ok, text: () => res.text().catch(lost) };
        }, lost);
      try {
        const licence = await fetchGoogleFontLicence(family, fetchFn);
        answers.set(key, licence);
        licences.set(key, licence);
      } catch {
        if (unreachable || signal.aborted) {
          answers.set(key, { failedAt: Date.now() });
          offline.push(family);
        } else answers.set(key, null);
      }
    }),
  );
  return { licences, offline };
}

/** The one line a user sees when a licence could not be fetched. */
export function licenceOfflineNotice(families: string[]): string {
  const names = families.map((f) => `“${f}”`).join(', ');
  return `The licence for ${names} was not added because Google Fonts could not be reached. Export again when you are online.`;
}

/**
 * The template with the licence added to every old picker rule that lacks one. The SAME object
 * when there is nothing to add, so a template without such a rule exports exactly as before.
 * `onUnreached` gets the families whose licence could not be fetched (offline or no answer).
 */
export async function withGoogleFontLicences(template: SpxTemplate, onUnreached?: (families: string[]) => void): Promise<SpxTemplate> {
  if (!template.css.includes('Imported font')) return template;
  const licensed = new Set(fontLicencesInCss(template.css).map((l) => l.family.toLowerCase()));
  const found = candidates(template.css, licensed);
  if (!found.size) return template;
  let index: Set<string>;
  try {
    googleFamilies ??= loadGoogleFontIndex().then((all) => new Set(all.map((f) => f.family.toLowerCase())));
    index = await googleFamilies;
  } catch {
    googleFamilies = null;
    // The index is a separate file the studio loads on first use; offline it may not load.
    onUnreached?.([...found.values()]);
    return template;
  }
  const families = [...found].filter(([key]) => index.has(key)).map(([, family]) => family);
  if (!families.length) return template;
  const { licences, offline } = await licencesFor(families);
  if (offline.length) onUnreached?.(offline);
  if (!licences.size) return template;
  const css = template.css.replace(IMPORTED_RULE_RE, (whole, comment: string, rule: string) => {
    const licence = licences.get(pickerFamily(rule, licensed)?.toLowerCase() ?? '');
    return licence ? `${comment}${rule.slice(0, -1).trimEnd()}\n${fontLicenceCss(licence)}\n}` : whole;
  });
  return css === template.css ? template : { ...template, css };
}

/** Forget every answer (tests). */
export function resetGoogleFontLicenceAnswers(): void {
  answers.clear();
}
