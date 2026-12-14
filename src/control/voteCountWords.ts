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
  one: string;
  many: string;
  open: string;
  closed: string;
}

const ENGLISH: Words = { one: 'vote', many: 'votes', open: 'voting open', closed: 'voting closed' };

/** By primary language subtag. Norwegian `no`, `nb` and `nn` share the Bokmål words. */
const WORDS: Readonly<Record<string, Words>> = {
  da: { one: 'stemme', many: 'stemmer', open: 'afstemning åben', closed: 'afstemning lukket' },
  de: { one: 'Stimme', many: 'Stimmen', open: 'Abstimmung offen', closed: 'Abstimmung geschlossen' },
  es: { one: 'voto', many: 'votos', open: 'votación abierta', closed: 'votación cerrada' },
  et: { one: 'hääl', many: 'häält', open: 'hääletus avatud', closed: 'hääletus suletud' },
  fi: { one: 'ääni', many: 'ääntä', open: 'äänestys auki', closed: 'äänestys suljettu' },
  fr: { one: 'vote', many: 'votes', open: 'vote ouvert', closed: 'vote clos' },
  it: { one: 'voto', many: 'voti', open: 'votazione aperta', closed: 'votazione chiusa' },
  nb: { one: 'stemme', many: 'stemmer', open: 'avstemning åpen', closed: 'avstemning stengt' },
  nl: { one: 'stem', many: 'stemmen', open: 'stemming open', closed: 'stemming gesloten' },
  pt: { one: 'voto', many: 'votos', open: 'votação aberta', closed: 'votação encerrada' },
  sv: { one: 'röst', many: 'röster', open: 'röstning öppen', closed: 'röstning stängd' },
};
const ALIAS: Readonly<Record<string, string>> = { no: 'nb', nn: 'nb' };

/** The graphic's declared language: its document's `<html lang>` as written, lowercased (`fi-fi`),
 *  or '' when it declares none. Comments are skipped, and so are `data-lang` and `xml:lang`. */
export function graphicLanguage(html: string | undefined): string {
  // The first root tag outside a comment: comments are matched and passed over, not cut out.
  let root = '';
  for (const tag of (html ?? '').matchAll(/<!--[\s\S]*?(?:-->|$)|<html\b[^>]*>/gi)) {
    if (!tag[0].startsWith('<!--')) { root = tag[0]; break; }
  }
  const m = /\slang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(root);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim().toLowerCase();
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
  const primary = lang.split(/[-_]/)[0] ?? '';
  const code = ALIAS[primary] ?? primary;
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
