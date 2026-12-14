// THE ON-AIR VOTE COUNT LINE IN THE GRAPHIC'S OWN LANGUAGE (issue #3419).
//
// A result graphic's Vote count field gets one human line, "1096 votes · voting closed". It airs as
// written, so it follows the language the GRAPHIC declares (the owner's ruling: the graphic's, not a
// studio setting), read from its document's `<html lang>`. Every graphic NoaCG makes already says
// `lang="en"` (templates/shared/base.ts `documentHtml`), so nobody has to set anything, and a graphic
// with no language, English, or a language not in the table below keeps exactly today's text:
// English words and the number ungrouped. A listed language gets its own words, one or many chosen
// by `Intl.PluralRules`, and the number grouped by `Intl.NumberFormat` ("1 096 ääntä").
//
// Only the count line is localized. The Options lines stay `Label | 1096`: the boards read those
// figures with parseFloat (templates/poll/pollMotion.ts, importedDesign/behaviourRuntime.ts), and a
// grouped "1.096" would read as one.
//
// Pure and Node-importable.

interface Words {
  /** The language's own name for itself, as the graphic's Language choice lists it. */
  name: string;
  one: string;
  many: string;
  open: string;
  closed: string;
}

const ENGLISH: Words = { name: 'English', one: 'vote', many: 'votes', open: 'voting open', closed: 'voting closed' };

/** By primary language subtag. Norwegian `no`, `nb` and `nn` share the Bokmål words. */
const WORDS: Readonly<Record<string, Words>> = {
  da: { name: 'Dansk', one: 'stemme', many: 'stemmer', open: 'afstemning åben', closed: 'afstemning lukket' },
  de: { name: 'Deutsch', one: 'Stimme', many: 'Stimmen', open: 'Abstimmung offen', closed: 'Abstimmung geschlossen' },
  es: { name: 'Español', one: 'voto', many: 'votos', open: 'votación abierta', closed: 'votación cerrada' },
  et: { name: 'Eesti', one: 'hääl', many: 'häält', open: 'hääletus avatud', closed: 'hääletus suletud' },
  fi: { name: 'Suomi', one: 'ääni', many: 'ääntä', open: 'äänestys auki', closed: 'äänestys suljettu' },
  fr: { name: 'Français', one: 'vote', many: 'votes', open: 'vote ouvert', closed: 'vote clos' },
  it: { name: 'Italiano', one: 'voto', many: 'voti', open: 'votazione aperta', closed: 'votazione chiusa' },
  nb: { name: 'Norsk bokmål', one: 'stemme', many: 'stemmer', open: 'avstemning åpen', closed: 'avstemning stengt' },
  nl: { name: 'Nederlands', one: 'stem', many: 'stemmen', open: 'stemming open', closed: 'stemming gesloten' },
  pt: { name: 'Português', one: 'voto', many: 'votos', open: 'votação aberta', closed: 'votação encerrada' },
  sv: { name: 'Svenska', one: 'röst', many: 'röster', open: 'röstning öppen', closed: 'röstning stängd' },
};
const ALIAS: Readonly<Record<string, string>> = { no: 'nb', nn: 'nb' };

/** A language tag's key into WORDS: its primary subtag, Norwegian folded to `nb`. */
function wordsCode(lang: string): string {
  const primary = lang.split(/[-_]/)[0] ?? '';
  return ALIAS[primary] ?? primary;
}

/** The document's root tag, the first `<html ...>` outside a comment (comments are matched and
 *  passed over, not cut out), with where it starts; null when there is none. */
function rootTag(html: string): { tag: string; at: number } | null {
  for (const tag of html.matchAll(/<!--[\s\S]*?(?:-->|$)|<html\b[^>]*>/gi)) {
    if (!tag[0].startsWith('<!--')) return { tag: tag[0], at: tag.index };
  }
  return null;
}

const LANG_ATTR = /\slang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;

/** The graphic's declared language: its document's `<html lang>` as written, lowercased (`fi-fi`),
 *  or '' when it declares none. Comments are skipped, and so are `data-lang` and `xml:lang`. */
export function graphicLanguage(html: string | undefined): string {
  const m = LANG_ATTR.exec(rootTag(html ?? '')?.tag ?? '');
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim().toLowerCase();
}

/** The languages a graphic can be set to without the code view (issue #3489): English, then every
 *  language the count line has words for, by their own names. */
export const GRAPHIC_LANGUAGES: readonly { code: string; name: string }[] = [
  { code: 'en', name: ENGLISH.name },
  ...Object.entries(WORDS).map(([code, w]) => ({ code, name: w.name })).sort((a, b) => a.name.localeCompare(b.name)),
];

/** Which of GRAPHIC_LANGUAGES a graphic's document says, by primary subtag (`fi-FI` is `fi`, `no`
 *  and `nn` are `nb`); none or English is `en`. A language not listed comes back as written, so a
 *  choice can show what the document holds rather than claim English. Null when the document has
 *  no root tag to carry a language. */
export function languageChoice(html: string | undefined): string | null {
  if (!rootTag(html ?? '')) return null;
  const lang = graphicLanguage(html);
  const code = wordsCode(lang);
  if (!code || code === 'en') return 'en';
  return WORDS[code] ? code : lang;
}

/** `html` with its root tag's `lang` set to `code`, and every other byte as it was: an existing
 *  `lang` has its value replaced, a root tag without one gains ` lang="<code>"`. A document with no
 *  root tag comes back unchanged. */
export function setGraphicLanguage(html: string, code: string): string {
  const root = rootTag(html);
  if (!root) return html;
  const m = LANG_ATTR.exec(root.tag);
  const tag = m
    ? `${root.tag.slice(0, m.index)}${m[0][0]}lang="${code}"${root.tag.slice(m.index + m[0].length)}`
    : root.tag.replace(/^<html\b/i, (open) => `${open} lang="${code}"`);
  return html.slice(0, root.at) + tag + html.slice(root.at + root.tag.length);
}

/** A language tag Intl accepts (`pt-pt` keeps Portugal's grouping and plurals), else its primary
 *  subtag. */
function intlTag(lang: string, code: string): string {
  try {
    return Intl.getCanonicalLocales(lang.replace(/_/g, '-'))[0] ?? code;
  } catch {
    return code;
  }
}

/** The vote count line for `total` votes in `lang`: with "· voting open/closed" after it, or the
 *  count alone for `state` null (a question that has never gone live). */
export function voteCountLine(total: number, lang: string, state: 'open' | 'closed' | null): string {
  const code = wordsCode(lang);
  const words = WORDS[code];
  let votes: string;
  if (!words) votes = `${total} ${total === 1 ? ENGLISH.one : ENGLISH.many}`;
  else {
    const tag = intlTag(lang, code);
    votes = `${new Intl.NumberFormat(tag).format(total)} ${new Intl.PluralRules(tag).select(total) === 'one' ? words.one : words.many}`;
  }
  return state ? `${votes} · ${(words ?? ENGLISH)[state]}` : votes;
}

/** Whether a count line says its vote is `state`, in any language this module writes. */
export function countSays(line: string, state: 'open' | 'closed'): boolean {
  return line.endsWith(ENGLISH[state]) || Object.values(WORDS).some((w) => line.endsWith(` · ${w[state]}`));
}
